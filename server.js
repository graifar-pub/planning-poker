// Custom Next.js server with Socket.IO attached to the same HTTP server.
// All session state lives in SQLite (see lib/db.js); Socket.IO is only used
// for fan-out of state changes — every room reads its current state from the DB.

const http = require('http');
const next = require('next');
const { Server } = require('socket.io');
const { nanoid } = require('nanoid');

const db = require('./lib/db');
const { FIBONACCI, computeStats } = require('./lib/scale');

const dev = process.env.NODE_ENV !== 'production';
const port = parseInt(process.env.PORT || '3000', 10);
const hostname = process.env.HOSTNAME || '0.0.0.0';

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

// In-memory mapping of socket.id -> { sessionId, voterId, isAdmin }.
// The DB is the source of truth; this just lets us clean up on disconnect.
const socketMeta = new Map();

function roomName(sessionId) {
  return `session:${sessionId}`;
}

function adminRoomName(sessionId) {
  return `admin:${sessionId}`;
}

// Build the state snapshot that voters are allowed to see.
// Votes are redacted until the ticket has been revealed.
function buildPublicState(sessionId) {
  const session = db.getSession(sessionId);
  if (!session) return null;
  const activeTicket = db.getActiveTicket(sessionId);
  const voters = db.listVoters(sessionId);

  let ticketPayload = null;
  if (activeTicket) {
    const allVotes = db.listVotes(activeTicket.id);
    const revealed = activeTicket.status !== 'voting';
    ticketPayload = {
      id: activeTicket.id,
      title: activeTicket.title,
      status: activeTicket.status,
      finalValue: activeTicket.final_value,
      voterIdsWhoVoted: allVotes.map((v) => v.voter_id),
      votes: revealed
        ? allVotes.map((v) => ({ voterId: v.voter_id, name: v.name, value: v.value }))
        : [],
      stats: revealed ? computeStats(allVotes.map((v) => v.value)) : null,
    };
  }

  return {
    session: {
      id: session.id,
      name: session.name,
      endedAt: session.ended_at,
    },
    scale: FIBONACCI,
    voters: voters.map((v) => ({ id: v.id, name: v.name })),
    activeTicket: ticketPayload,
    ticketCount: db.listTickets(sessionId).length,
  };
}

function buildSummary(sessionId) {
  const tickets = db.listTickets(sessionId);
  const results = tickets.map((t) => {
    const votes = db.listVotes(t.id);
    const stats = computeStats(votes.map((v) => v.value));
    return {
      id: t.id,
      title: t.title,
      status: t.status,
      finalValue: t.final_value,
      votes: votes.map((v) => ({ name: v.name, value: v.value })),
      stats,
    };
  });
  const grandTotal = results.reduce((acc, r) => {
    const n = Number(r.finalValue);
    return Number.isFinite(n) ? acc + n : acc;
  }, 0);
  return { tickets: results, grandTotal };
}

function broadcastState(io, sessionId) {
  const state = buildPublicState(sessionId);
  if (!state) return;
  io.to(roomName(sessionId)).emit('state', state);
}

function assertAdmin(sessionId, adminToken) {
  const s = db.getSession(sessionId);
  if (!s) return { ok: false, reason: 'session_not_found' };
  if (s.admin_token !== adminToken) return { ok: false, reason: 'forbidden' };
  return { ok: true, session: s };
}

// --- HTTP + Socket.IO bootstrap -----------------------------------------

app.prepare().then(() => {
  const server = http.createServer((req, res) => handle(req, res));
  const io = new Server(server, {
    cors: { origin: true, credentials: true },
  });

  io.on('connection', (socket) => {
    // --- voter / admin join -------------------------------------------------
    socket.on('join', (payload, cb) => {
      try {
        const { sessionId, name, adminToken } = payload || {};
        const session = db.getSession(sessionId);
        if (!session) return cb?.({ ok: false, error: 'session_not_found' });

        const isAdmin = !!adminToken && session.admin_token === adminToken;
        let voterId = null;

        if (!isAdmin) {
          if (!name || !String(name).trim()) {
            return cb?.({ ok: false, error: 'name_required' });
          }
          voterId = nanoid(10);
          db.upsertVoter({ id: voterId, sessionId, name: String(name).trim().slice(0, 40) });
        }

        socketMeta.set(socket.id, { sessionId, voterId, isAdmin });
        socket.join(roomName(sessionId));
        if (isAdmin) socket.join(adminRoomName(sessionId));

        cb?.({
          ok: true,
          voterId,
          isAdmin,
          state: buildPublicState(sessionId),
        });

        broadcastState(io, sessionId);
      } catch (err) {
        console.error('join error', err);
        cb?.({ ok: false, error: 'internal_error' });
      }
    });

    // --- admin: start a new ticket ----------------------------------------
    socket.on('start_ticket', ({ sessionId, adminToken, title }, cb) => {
      const check = assertAdmin(sessionId, adminToken);
      if (!check.ok) return cb?.({ ok: false, error: check.reason });
      const trimmed = String(title || '').trim();
      if (!trimmed) return cb?.({ ok: false, error: 'title_required' });

      // Auto-close the currently active ticket (if revealed but not yet closed)
      // to keep history consistent when admin moves on without picking a final.
      const active = db.getActiveTicket(sessionId);
      if (active && active.status === 'revealed' && !active.final_value) {
        // Use suggested (rounded-up avg) as the final value.
        const votes = db.listVotes(active.id);
        const stats = computeStats(votes.map((v) => v.value));
        db.setTicketFinal(active.id, stats.suggested || null);
      } else if (active && active.status === 'voting') {
        // Force-close an in-flight ticket with no final decision.
        db.setTicketStatus(active.id, 'closed');
      }

      const ticket = db.createTicket({
        id: nanoid(12),
        sessionId,
        title: trimmed.slice(0, 200),
      });
      cb?.({ ok: true, ticketId: ticket.id });
      broadcastState(io, sessionId);
    });

    // --- voter: cast or change a vote -------------------------------------
    socket.on('cast_vote', ({ sessionId, voterId, ticketId, value }, cb) => {
      if (!FIBONACCI.includes(value)) return cb?.({ ok: false, error: 'invalid_value' });
      const ticket = db.getTicket(ticketId);
      if (!ticket || ticket.session_id !== sessionId) {
        return cb?.({ ok: false, error: 'ticket_not_found' });
      }
      if (ticket.status !== 'voting') {
        return cb?.({ ok: false, error: 'voting_closed' });
      }
      const meta = socketMeta.get(socket.id);
      if (!meta || meta.sessionId !== sessionId || meta.voterId !== voterId) {
        return cb?.({ ok: false, error: 'forbidden' });
      }
      db.castVote({ ticketId, voterId, value });
      cb?.({ ok: true });
      broadcastState(io, sessionId);
    });

    socket.on('clear_vote', ({ sessionId, voterId, ticketId }, cb) => {
      const meta = socketMeta.get(socket.id);
      if (!meta || meta.sessionId !== sessionId || meta.voterId !== voterId) {
        return cb?.({ ok: false, error: 'forbidden' });
      }
      const ticket = db.getTicket(ticketId);
      if (!ticket || ticket.status !== 'voting') return cb?.({ ok: false, error: 'voting_closed' });
      db.clearVote({ ticketId, voterId });
      cb?.({ ok: true });
      broadcastState(io, sessionId);
    });

    // --- admin: reveal votes for the active ticket ------------------------
    socket.on('reveal', ({ sessionId, adminToken, ticketId }, cb) => {
      const check = assertAdmin(sessionId, adminToken);
      if (!check.ok) return cb?.({ ok: false, error: check.reason });
      const ticket = db.getTicket(ticketId);
      if (!ticket || ticket.session_id !== sessionId) {
        return cb?.({ ok: false, error: 'ticket_not_found' });
      }
      db.setTicketStatus(ticketId, 'revealed');
      cb?.({ ok: true });
      broadcastState(io, sessionId);
    });

    // --- admin: set final story point value & close ticket ----------------
    socket.on('set_final', ({ sessionId, adminToken, ticketId, value }, cb) => {
      const check = assertAdmin(sessionId, adminToken);
      if (!check.ok) return cb?.({ ok: false, error: check.reason });
      if (!FIBONACCI.includes(value)) return cb?.({ ok: false, error: 'invalid_value' });
      const ticket = db.getTicket(ticketId);
      if (!ticket || ticket.session_id !== sessionId) {
        return cb?.({ ok: false, error: 'ticket_not_found' });
      }
      db.setTicketFinal(ticketId, value);
      cb?.({ ok: true });
      broadcastState(io, sessionId);
    });

    // --- admin: re-open a ticket for re-voting ----------------------------
    socket.on('revote', ({ sessionId, adminToken, ticketId }, cb) => {
      const check = assertAdmin(sessionId, adminToken);
      if (!check.ok) return cb?.({ ok: false, error: check.reason });
      const ticket = db.getTicket(ticketId);
      if (!ticket || ticket.session_id !== sessionId) {
        return cb?.({ ok: false, error: 'ticket_not_found' });
      }
      // Wipe existing votes and move back to 'voting'.
      db.db.prepare(`DELETE FROM votes WHERE ticket_id = ?`).run(ticketId);
      db.db.prepare(`UPDATE tickets SET status = 'voting', final_value = NULL WHERE id = ?`).run(
        ticketId
      );
      cb?.({ ok: true });
      broadcastState(io, sessionId);
    });

    // --- admin: end session -----------------------------------------------
    socket.on('end_session', ({ sessionId, adminToken }, cb) => {
      const check = assertAdmin(sessionId, adminToken);
      if (!check.ok) return cb?.({ ok: false, error: check.reason });
      // Force-close any trailing ticket.
      const active = db.getActiveTicket(sessionId);
      if (active) {
        if (active.status === 'revealed' && !active.final_value) {
          const votes = db.listVotes(active.id);
          const stats = computeStats(votes.map((v) => v.value));
          db.setTicketFinal(active.id, stats.suggested || null);
        } else if (active.status === 'voting') {
          db.setTicketStatus(active.id, 'closed');
        }
      }
      db.endSession(sessionId);
      const summary = buildSummary(sessionId);
      io.to(roomName(sessionId)).emit('session_ended', summary);
      cb?.({ ok: true, summary });
      broadcastState(io, sessionId);
    });

    // --- admin: request current summary -----------------------------------
    socket.on('get_summary', ({ sessionId, adminToken }, cb) => {
      const check = assertAdmin(sessionId, adminToken);
      if (!check.ok) return cb?.({ ok: false, error: check.reason });
      cb?.({ ok: true, summary: buildSummary(sessionId) });
    });

    socket.on('disconnect', () => {
      const meta = socketMeta.get(socket.id);
      socketMeta.delete(socket.id);
      // We intentionally keep voters in the DB so their votes survive reconnect.
      // If every socket for a given voterId is gone, we just don't show them as "online"
      // — but the current voter list in buildPublicState lists everyone who joined.
      if (meta) broadcastState(io, meta.sessionId);
    });
  });

  server.listen(port, hostname, () => {
    console.log(`> Planning Poker ready on http://${hostname}:${port}`);
  });
});
