// SQLite-backed persistence for planning poker sessions.
// A single DB file lives under ./data/poker.db (mounted as a volume in Docker).

const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const DATA_DIR = process.env.POKER_DATA_DIR || path.join(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'poker.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS sessions (
    id            TEXT PRIMARY KEY,
    admin_token   TEXT NOT NULL,
    name          TEXT,
    created_at    INTEGER NOT NULL,
    ended_at      INTEGER
  );

  CREATE TABLE IF NOT EXISTS tickets (
    id            TEXT PRIMARY KEY,
    session_id    TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    title         TEXT NOT NULL,
    status        TEXT NOT NULL DEFAULT 'voting',  -- voting | revealed | closed
    final_value   TEXT,
    position      INTEGER NOT NULL,
    created_at    INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_tickets_session ON tickets(session_id, position);

  CREATE TABLE IF NOT EXISTS voters (
    id            TEXT PRIMARY KEY,
    session_id    TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    name          TEXT NOT NULL,
    joined_at     INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_voters_session ON voters(session_id);

  CREATE TABLE IF NOT EXISTS votes (
    ticket_id     TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
    voter_id      TEXT NOT NULL REFERENCES voters(id) ON DELETE CASCADE,
    value         TEXT NOT NULL,
    updated_at    INTEGER NOT NULL,
    PRIMARY KEY (ticket_id, voter_id)
  );
`);

// --- sessions ------------------------------------------------------------

function createSession({ id, adminToken, name }) {
  db.prepare(
    `INSERT INTO sessions (id, admin_token, name, created_at) VALUES (?, ?, ?, ?)`
  ).run(id, adminToken, name || null, Date.now());
}

function getSession(id) {
  return db.prepare(`SELECT * FROM sessions WHERE id = ?`).get(id);
}

function endSession(id) {
  db.prepare(`UPDATE sessions SET ended_at = ? WHERE id = ?`).run(Date.now(), id);
}

// --- tickets -------------------------------------------------------------

function nextTicketPosition(sessionId) {
  const row = db
    .prepare(`SELECT COALESCE(MAX(position), 0) + 1 AS pos FROM tickets WHERE session_id = ?`)
    .get(sessionId);
  return row.pos;
}

function createTicket({ id, sessionId, title }) {
  const position = nextTicketPosition(sessionId);
  db.prepare(
    `INSERT INTO tickets (id, session_id, title, status, position, created_at)
     VALUES (?, ?, ?, 'voting', ?, ?)`
  ).run(id, sessionId, title, position, Date.now());
  return getTicket(id);
}

function getTicket(id) {
  return db.prepare(`SELECT * FROM tickets WHERE id = ?`).get(id);
}

function setTicketStatus(id, status) {
  db.prepare(`UPDATE tickets SET status = ? WHERE id = ?`).run(status, id);
}

function setTicketFinal(id, finalValue) {
  db.prepare(`UPDATE tickets SET final_value = ?, status = 'closed' WHERE id = ?`).run(
    finalValue,
    id
  );
}

function listTickets(sessionId) {
  return db
    .prepare(`SELECT * FROM tickets WHERE session_id = ? ORDER BY position ASC`)
    .all(sessionId);
}

function getActiveTicket(sessionId) {
  return db
    .prepare(
      `SELECT * FROM tickets
       WHERE session_id = ? AND status IN ('voting', 'revealed')
       ORDER BY position DESC LIMIT 1`
    )
    .get(sessionId);
}

// --- voters --------------------------------------------------------------

function upsertVoter({ id, sessionId, name }) {
  const existing = db.prepare(`SELECT * FROM voters WHERE id = ?`).get(id);
  if (existing) {
    db.prepare(`UPDATE voters SET name = ? WHERE id = ?`).run(name, id);
  } else {
    db.prepare(
      `INSERT INTO voters (id, session_id, name, joined_at) VALUES (?, ?, ?, ?)`
    ).run(id, sessionId, name, Date.now());
  }
  return db.prepare(`SELECT * FROM voters WHERE id = ?`).get(id);
}

function listVoters(sessionId) {
  return db
    .prepare(`SELECT * FROM voters WHERE session_id = ? ORDER BY joined_at ASC`)
    .all(sessionId);
}

// --- votes ---------------------------------------------------------------

function castVote({ ticketId, voterId, value }) {
  db.prepare(
    `INSERT INTO votes (ticket_id, voter_id, value, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(ticket_id, voter_id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(ticketId, voterId, value, Date.now());
}

function clearVote({ ticketId, voterId }) {
  db.prepare(`DELETE FROM votes WHERE ticket_id = ? AND voter_id = ?`).run(
    ticketId,
    voterId
  );
}

function listVotes(ticketId) {
  return db
    .prepare(
      `SELECT v.ticket_id, v.voter_id, v.value, vo.name
       FROM votes v JOIN voters vo ON vo.id = v.voter_id
       WHERE v.ticket_id = ?
       ORDER BY vo.name ASC`
    )
    .all(ticketId);
}

module.exports = {
  db,
  createSession,
  getSession,
  endSession,
  createTicket,
  getTicket,
  setTicketStatus,
  setTicketFinal,
  listTickets,
  getActiveTicket,
  upsertVoter,
  listVoters,
  castVote,
  clearVote,
  listVotes,
};
