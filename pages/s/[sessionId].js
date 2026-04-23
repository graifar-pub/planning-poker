import { useEffect, useMemo, useRef, useState } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { io } from 'socket.io-client';

export default function VoterPage() {
  const router = useRouter();
  const { sessionId } = router.query;

  const [name, setName] = useState('');
  const [nameSubmitted, setNameSubmitted] = useState(false);
  const [socket, setSocket] = useState(null);
  const [voterId, setVoterId] = useState(null);
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const [myVote, setMyVote] = useState(null);
  const [sessionEnded, setSessionEnded] = useState(false);
  const [summary, setSummary] = useState(null);
  const didJoinRef = useRef(false);
  const voterIdRef = useRef(null);

  // Restore cached name (so a refresh doesn't kick voters back to the name screen)
  useEffect(() => {
    if (!sessionId) return;
    try {
      const cachedName = window.sessionStorage.getItem(`poker:voter-name:${sessionId}`);
      if (cachedName) {
        setName(cachedName);
      }
    } catch (_) { /* ignore */ }
  }, [sessionId]);

  // Connect after name submitted
  useEffect(() => {
    if (!sessionId || !nameSubmitted || didJoinRef.current) return;
    didJoinRef.current = true;
    const s = io({ path: '/socket.io', transports: ['websocket', 'polling'] });
    s.on('connect', () => {
      s.emit('join', { sessionId, name }, (resp) => {
        if (!resp?.ok) {
          setError(resp?.error || 'Failed to join');
          didJoinRef.current = false;
          return;
        }
        setVoterId(resp.voterId);
        voterIdRef.current = resp.voterId;
        setState(resp.state);
        try {
          window.sessionStorage.setItem(`poker:voter-name:${sessionId}`, name);
        } catch (_) { /* ignore */ }
      });
    });
    s.on('state', (st) => {
      setState(st);
      // Reconcile local "my pick" state with server truth:
      //   - ticket changed          → forget pick
      //   - admin triggered revote  → ticketId same but our id vanished from the voted list
      const newTicketId = st?.activeTicket?.id || null;
      const votedIds = new Set(st?.activeTicket?.voterIdsWhoVoted || []);
      setMyVote((prev) => {
        if (!prev) return null;
        if (prev.ticketId !== newTicketId) return null;
        if (voterIdRef.current && !votedIds.has(voterIdRef.current)) return null;
        return prev;
      });
    });
    s.on('session_ended', (sm) => {
      setSessionEnded(true);
      setSummary(sm);
    });
    setSocket(s);
    return () => s.disconnect();
  }, [sessionId, nameSubmitted, name]);

  function submitName(e) {
    e.preventDefault();
    if (!name.trim()) return;
    setNameSubmitted(true);
  }

  function cast(value) {
    if (!state?.activeTicket) return;
    const ticketId = state.activeTicket.id;
    socket.emit(
      'cast_vote',
      { sessionId, voterId, ticketId, value },
      (resp) => {
        if (resp?.ok) {
          setMyVote({ ticketId, value });
        } else {
          setError(resp?.error || 'Could not cast vote');
        }
      }
    );
  }

  function clearMyVote() {
    if (!state?.activeTicket) return;
    const ticketId = state.activeTicket.id;
    socket.emit('clear_vote', { sessionId, voterId, ticketId }, (resp) => {
      if (resp?.ok) setMyVote(null);
    });
  }

  const sessionName = state?.session?.name;

  // --- render: name prompt ---
  if (!nameSubmitted) {
    return (
      <>
        <Head><title>Join session — Planning Poker</title></Head>
        <main className="centered">
          <div className="card">
            <h1>Join the session</h1>
            <p className="muted">Pick a display name your team will recognise.</p>
            <form onSubmit={submitName} className="stack">
              <label>
                Your name
                <input
                  type="text"
                  autoFocus
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={40}
                  placeholder="Alex"
                />
              </label>
              <button type="submit" className="primary" disabled={!name.trim()}>
                Enter session
              </button>
            </form>
          </div>
        </main>
      </>
    );
  }

  if (error) {
    return (
      <main className="centered">
        <div className="card">
          <h1>Could not join</h1>
          <p className="error">{error}</p>
          <p className="muted">Ask the session admin to re-share the link.</p>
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

  const active = state.activeTicket;
  const revealed = active && active.status !== 'voting';
  const stats = active?.stats;
  const ended = sessionEnded || !!state.session.endedAt;

  return (
    <>
      <Head>
        <title>{sessionName || 'Planning Poker'}</title>
      </Head>
      <div className="page">
        <header className="topbar">
          <div>
            <h1>{sessionName || 'Planning Poker'}</h1>
            <p className="muted small">You are voting as <strong>{name}</strong></p>
          </div>
          <div className="actions">
            <span className="pill">{state.voters.length} voter{state.voters.length === 1 ? '' : 's'}</span>
          </div>
        </header>

        {ended ? (
          <section className="card">
            <h2>Session ended</h2>
            <p>Thanks for voting! Here&apos;s how the session shook out.</p>
            {summary && (
              <>
                <div className="statrow">
                  <div>
                    <span className="muted">Tickets</span>
                    <strong>{summary.tickets.length}</strong>
                  </div>
                  <div>
                    <span className="muted">Total points</span>
                    <strong>{summary.grandTotal}</strong>
                  </div>
                </div>
                <ul className="voters">
                  {summary.tickets.map((t, i) => (
                    <li key={t.id}>
                      <span>{i + 1}. {t.title}</span>
                      <span className="pill voted">{t.finalValue ?? '—'}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        ) : !active ? (
          <section className="card">
            <h2>Waiting for the admin…</h2>
            <p className="muted">The session admin hasn&apos;t started a ticket yet. Hang tight.</p>
          </section>
        ) : (
          <section className="card">
            <h2>Current ticket</h2>
            <p className="ticket-title">{active.title}</p>
            {!revealed ? (
              <>
                <p className="muted">
                  {myVote
                    ? `You picked ${myVote.value}. You can change your pick before the reveal.`
                    : 'Pick a card:'}
                </p>
                <div className="cards">
                  {state.scale.map((c) => (
                    <button
                      key={c}
                      className={`card-btn ${myVote?.value === c ? 'selected' : ''}`}
                      onClick={() => cast(c)}
                    >
                      {c}
                    </button>
                  ))}
                </div>
                {myVote && (
                  <div className="actions">
                    <button className="secondary" onClick={clearMyVote}>Clear my vote</button>
                  </div>
                )}
                <p className="muted small">
                  {active.voterIdsWhoVoted.length} / {state.voters.length} have voted.
                </p>
              </>
            ) : (
              <div className="reveal">
                <div className="statrow">
                  <div>
                    <span className="muted">Average</span>
                    <strong>{stats?.average !== null ? stats.average.toFixed(1) : '—'}</strong>
                  </div>
                  <div>
                    <span className="muted">Suggested</span>
                    <strong>{stats?.suggested ?? '—'}</strong>
                  </div>
                  {active.finalValue && (
                    <div>
                      <span className="muted">Final</span>
                      <strong>{active.finalValue}</strong>
                    </div>
                  )}
                </div>
                <div className="votes-list">
                  {active.votes.map((v) => (
                    <div key={v.voterId} className="vote-chip">
                      <span>{v.name}</span>
                      <strong>{v.value}</strong>
                    </div>
                  ))}
                </div>
                <p className="muted">Waiting for the admin to start the next ticket…</p>
              </div>
            )}
          </section>
        )}

        <section className="card">
          <h2>In the room</h2>
          <ul className="voters">
            {state.voters.map((v) => (
              <li key={v.id}>
                <span>{v.name}{v.id === voterId ? ' (you)' : ''}</span>
                {active?.status === 'voting' && (
                  <span className={`pill ${active.voterIdsWhoVoted.includes(v.id) ? 'voted' : 'waiting'}`}>
                    {active.voterIdsWhoVoted.includes(v.id) ? 'voted' : 'waiting'}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
