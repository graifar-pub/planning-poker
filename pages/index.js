import { useState } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';

export default function Home() {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const router = useRouter();

  async function createSession(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim() || null }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { sessionId, adminToken } = await res.json();
      // Store the admin token in sessionStorage keyed per session so a hard refresh keeps admin.
      try {
        window.sessionStorage.setItem(`poker:admin:${sessionId}`, adminToken);
      } catch (_) {
        /* private mode — token also lives in URL hash below */
      }
      router.push(`/admin/${sessionId}#t=${adminToken}`);
    } catch (err) {
      setError(err.message || 'Failed to create session');
      setBusy(false);
    }
  }

  return (
    <>
      <Head>
        <title>Planning Poker</title>
      </Head>
      <main className="centered">
        <div className="card">
          <h1>Planning Poker</h1>
          <p className="muted">
            Spin up a session, share the link with your team, and vote story points together.
          </p>
          <form onSubmit={createSession} className="stack">
            <label>
              Session name <span className="muted">(optional)</span>
              <input
                type="text"
                placeholder="Sprint 42 refinement"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
              />
            </label>
            <button type="submit" disabled={busy} className="primary">
              {busy ? 'Creating…' : 'Create session'}
            </button>
            {error && <p className="error">{error}</p>}
          </form>
        </div>
      </main>
    </>
  );
}
