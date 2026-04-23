// POST /api/sessions  — create a new voting session.
// Returns { sessionId, adminToken } so the admin's browser can build both URLs.

import { nanoid } from 'nanoid';
import { createSession } from '../../../lib/db';

export default function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'method_not_allowed' });
  }
  const name = (req.body && req.body.name) || null;
  const sessionId = nanoid(8);
  const adminToken = nanoid(24);
  createSession({ id: sessionId, adminToken, name });
  return res.status(201).json({ sessionId, adminToken });
}
