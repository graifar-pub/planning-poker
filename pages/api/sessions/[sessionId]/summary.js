// GET /api/sessions/:sessionId/summary?adminToken=...
// Returns the full ticket history with per-ticket stats and a grand total.

import { getSession, listTickets, listVotes } from '../../../../lib/db';
import { computeStats } from '../../../../lib/scale';

export default function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'method_not_allowed' });
  }
  const { sessionId } = req.query;
  const { adminToken } = req.query;
  const session = getSession(sessionId);
  if (!session) return res.status(404).json({ error: 'session_not_found' });
  if (!adminToken || session.admin_token !== adminToken) {
    return res.status(403).json({ error: 'forbidden' });
  }
  const tickets = listTickets(sessionId).map((t) => {
    const votes = listVotes(t.id);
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
  const grandTotal = tickets.reduce((acc, r) => {
    const n = Number(r.finalValue);
    return Number.isFinite(n) ? acc + n : acc;
  }, 0);
  res.status(200).json({
    session: { id: session.id, name: session.name, endedAt: session.ended_at },
    tickets,
    grandTotal,
  });
}
