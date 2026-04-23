import { useEffect, useMemo, useRef, useState } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { io } from 'socket.io-client';

function useAdminToken(sessionId) {
  const [token, setToken] = useState(null);
  useEffect(() => {
    if (!sessionId) return;
    // URL hash survives redirects and is never sent to the server in request logs.
    const hashMatch = typeof window !== 'undefined'
      ? window.location.hash.match(/(?:^#|&)t=([^&]+)/)
      : null;
    let t = hashMatch ? decodeURIComponent(hashMatch[1]) : null;
    if (!t) {
      try {
        t = window.sessionStorage.getItem(`poker:admin:${sessionId}`);
      } catch (_) { /* ignore */ }
    } else {
      try {
        window.sessionStorage.setItem(`poker:admin:${sessionId}`, t);
      } catch (_) { /* ignore */ }
    }
    setToken(t);
  }, [sessionId]);
  return token;
}

export default function AdminPage() {
  const router = useRouter();
  const { sessionId } = router.query;
  const adminToken = useAdminToken(sessionId);

  const [socket, setSocket] = useState(null);
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const [newTitle, setNewTitle] = useState('');
  const [copied, setCopied] = useState(false);
  const [summary, setSummary] = useState(null);
  const [showSummary, setShowSummary] = useState(false);
  const titleInputRef = useRef(null);

  // Connect once we know the token
  useEffect(() => {
    if (!sessionId || !adminToken) return;
    const s = io({ path: '/socket.io', transports: ['websocket', 'polling'] });
    s.on('connect', () => {
      s.emit('join', { sessionId, adminToken }, (resp) => {
        if (!resp?.ok) {
          setError(resp?.error || 'Failed to join');
          return;
        }
        setState(resp.state);
      });
    });
    s.on('state', (st) => setState(st));
    s.on('session_ended', (sm) => {
      setSummary(sm);
      setShowSummary(true);
    });
    setSocket(s);
    return () => s.disconnect();
  }, [sessionId, adminToken]);

  const voterUrl = useMemo(() => {
    if (!sessionId || typeof window === 'undefined') return '';
    return `${window.location.origin}/s/${sessionId}`;
  }, [sessionId]);

  function startTicket(e) {
    e.preventDefault();
    if (!newTitle.trim()) return;
    socket.emit(
      'start_ticket',
      { sessionId, adminToken, title: newTitle.trim() },
      (resp) => {
        if (!resp?.ok) {
          setError(resp?.error || 'Failed to start ticket');
          return;
        }
        setNewTitle('');
        setTimeout(() => titleInputRef.current?.focus(), 50);
      }
    );
  }

  function reveal() {
    if (!state?.activeTicket) return;
    socket.emit('reveal', { sessionId, adminToken, ticketId: state.activeTicket.id });
  }

  function revote() {
    if (!state?.activeTicket) return;
    if (!confirm('Clear votes and re-open this ticket for voting?')) return;
    socket.emit('revote', { sessionId, adminToken, ticketId: state.activeTicket.id });
  }

  function setFinal(value) {
    if (!state?.activeTicket) return;
    socket.emit('set_final', {
      sessionId,
      adminToken,
      ticketId: state.activeTicket.id,
      value,
    });
  }

  function endSession() {
    if (!confirm('End the session? Voters will see the final summary and voting closes.')) return;
    socket.emit('end_session', { sessionId, adminToken }, (resp) => {
      if (resp?.ok) {
        setSummary(resp.summary);
        setShowSummary(true);
      }
    });
  }

  function openSummary() {
    socket.emit('get_summary', { sessionId, adminToken }, (resp) => {
      if (resp?.ok) {
        setSummary(resp.summary);
        setShowSummary(true);
      }
    });
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(voterUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (_) {
      // Fallback: select-and-hint
      window.prompt('Copy this link:', voterUrl);
    }
  }

  if (error) {
    return (
      <main className="centered">
        <div className="card">
          <h1>Couldn&apos;t open admin view</h1>
          <p className="error">{error}</p>
          <p className="muted">
            Make sure you opened this page with the original admin link. Admin access is tied to
            the token in the URL.
          </p>
        </div>
      </main>
    );
  }

  if (!state) {
    return (
      <main className="centered">
        <div className="card">
          <p className="muted">Connecting…</p>
        </div>
      </main>
    );
  }

  const ended = !!state.session.endedAt;
  const active = state.activeTicket;
  const votedSet = new Set(active?.voterIdsWhoVoted || []);
  const stats = active?.stats;

  return (
    <>
      <Head>
        <title>Admin — Planning Poker</title>
      </Head>
      <div className="page">
        <header className="topbar">
          <div>
            <h1>{state.session.name || 'Planning Poker'}</h1>
            <p className="muted small">Session {state.session.id} · admin view</p>
          </div>
          <div className="actions">
            <button onClick={copyLink} className="secondary">
              {copied ? 'Link copied ✓' : 'Copy voter link'}
            </button>
            <button onClick={openSummary} className="secondary">Session summary</button>
            {!ended && (
              <button onClick={endSession} className="danger">End session</button>
            )}
          </div>
        </header>

        <section className="share">
          <span className="muted">Share with your team:</span>
          <code>{voterUrl}</code>
        </section>

        <div className="grid">
          <section className="card">
            <h2>Current ticket</h2>
            {ended ? (
              <p className="muted">Session has ended.</p>
            ) : !active ? (
              <form onSubmit={startTicket} className="stack">
                <label>
                  Ticket title or ID
                  <input
                    ref={titleInputRef}
                    type="text"
                    placeholder="PROJ-123 — Improve onboarding flow"
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    maxLength={200}
                    autoFocus
                  />
                </label>
                <button type="submit" className="primary" disabled={!newTitle.trim()}>
                  Start voting
                </button>
              </form>
            ) : (
              <>
                <p className="ticket-title">{active.title}</p>
                <p className="small muted">
                  Status: <span className={`pill ${active.status}`}>{active.status}</span>
                </p>

                {active.status === 'voting' && (
                  <>
                    <p>
                      {votedSet.size} / {state.voters.length} voter
                      {state.voters.length === 1 ? '' : 's'} have cast a vote.
                    </p>
                    <div className="actions">
                      <button className="primary" onClick={reveal} disabled={votedSet.size === 0}>
                        Reveal votes
                      </button>
                    </div>
                  </>
                )}

                {(active.status === 'revealed' || active.status === 'closed') && stats && (
                  <div className="reveal">
                    <div className="statrow">
                      <div>
                        <span className="muted">Average</span>
                        <strong>
                          {stats.average !== null ? stats.average.toFixed(1) : '—'}
                        </strong>
                      </div>
                      <div>
                        <span className="muted">Suggested</span>
                        <strong>{stats.suggested ?? '—'}</strong>
                      </div>
                      <div>
                        <span className="muted">Numeric votes</span>
                        <strong>{stats.numericCount} / {stats.count}</strong>
                      </div>
                    </div>
                    <div className="votes-list">
                      {active.votes.map((v) => (
                        <div key={v.voterId} className="vote-chip">
                          <span>{v.name}</span>
                          <strong>{v.value}</strong>
                        </div>
                      ))}
                    </div>
                    <div className="stack">
                      <p className="muted small">Set the final story point value:</p>
                      <div className="cards small">
                        {state.scale.filter((c) => !Number.isNaN(Number(c))).map((c) => (
                          <button
                            key={c}
                            className={`card-btn ${active.finalValue === c ? 'selected' : ''}`}
                            onClick={() => setFinal(c)}
                          >
                            {c}
                          </button>
                        ))}
                      </div>
                      <div className="actions">
                        <button className="secondary" onClick={revote}>Re-vote</button>
                        <form
                          onSubmit={startTicket}
                          className="inline-form"
                          style={{ flex: 1 }}
                        >
                          <input
                            ref={titleInputRef}
                            type="text"
                            placeholder="Next ticket title…"
                            value={newTitle}
                            onChange={(e) => setNewTitle(e.target.value)}
                            maxLength={200}
                          />
                          <button type="submit" className="primary" disabled={!newTitle.trim()}>
                            Next ticket →
                          </button>
                        </form>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </section>

          <section className="card">
            <h2>Voters ({state.voters.length})</h2>
            {state.voters.length === 0 ? (
              <p className="muted">No one has joined yet. Share the link above.</p>
            ) : (
              <ul className="voters">
                {state.voters.map((v) => (
                  <li key={v.id}>
                    <span>{v.name}</span>
                    {active?.status === 'voting' && (
                      <span className={`pill ${votedSet.has(v.id) ? 'voted' : 'waiting'}`}>
                        {votedSet.has(v.id) ? 'voted' : 'waiting'}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <section className="card">
          <h2>Tickets so far ({state.ticketCount})</h2>
          <p className="muted small">Open &ldquo;Session summary&rdquo; to see full history.</p>
        </section>
      </div>

      {showSummary && summary && (
        <SummaryModal summary={summary} onClose={() => setShowSummary(false)} />
      )}
    </>
  );
}

function SummaryModal({ summary, onClose }) {
  const total = summary.grandTotal;
  const numericFinals = summary.tickets
    .map((t) => Number(t.finalValue))
    .filter((n) => Number.isFinite(n));
  const avgFinal =
    numericFinals.length > 0
      ? numericFinals.reduce((a, b) => a + b, 0) / numericFinals.length
      : null;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Session summary</h2>
          <button className="secondary" onClick={onClose}>Close</button>
        </div>
        <div className="statrow">
          <div>
            <span className="muted">Tickets</span>
            <strong>{summary.tickets.length}</strong>
          </div>
          <div>
            <span className="muted">Total story points</span>
            <strong>{total}</strong>
          </div>
          <div>
            <span className="muted">Avg / ticket</span>
            <strong>{avgFinal !== null ? avgFinal.toFixed(1) : '—'}</strong>
          </div>
        </div>
        <table className="summary-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Title</th>
              <th>Final</th>
              <th>Avg</th>
              <th>Votes</th>
            </tr>
          </thead>
          <tbody>
            {summary.tickets.map((t, i) => (
              <tr key={t.id}>
                <td>{i + 1}</td>
                <td>{t.title}</td>
                <td><strong>{t.finalValue ?? '—'}</strong></td>
                <td>{t.stats.average !== null ? t.stats.average.toFixed(1) : '—'}</td>
                <td>
                  {t.votes.length === 0
                    ? <span className="muted">—</span>
                    : t.votes.map((v, j) => (
                        <span key={j} className="vote-pill">
                          {v.name}: <strong>{v.value}</strong>
                        </span>
                      ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
