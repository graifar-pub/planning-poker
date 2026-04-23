# Planning Poker

A lightweight, deployable story-point voting web app for Agile planning sessions.

- **One admin, many voters.** Admin creates a session, shares a link, drives the flow.
- **Anonymous until reveal.** Voters pick a Fibonacci card; nobody sees anyone else's choice until the admin reveals.
- **Session-scoped.** All state — voters, tickets, votes, final decisions — is persisted in SQLite for the duration of the session. When the session ends, the admin gets a summary with per-ticket results and the grand total.
- **Zero auth.** Voters just open the link and pick a display name.

## User flow

1. **Admin opens `/`** → clicks *Create session* → lands on `/admin/<sessionId>#t=<token>`.
2. **Admin copies the voter link** (`/s/<sessionId>`) and shares it with the team.
3. **Voters open the link**, enter a display name, and wait.
4. **Admin types a ticket title** and clicks *Start voting*.
5. **Voters pick a Fibonacci card** (0, 1, 2, 3, 5, 8, 13, 21, ?, ☕). Choices are hidden from everyone including the admin until reveal.
6. **Admin clicks *Reveal votes***. Everyone sees the full vote breakdown, average, and a suggested card (nearest Fibonacci ≥ average).
7. **Admin picks the final value**, then types the next ticket title and continues — or clicks *Re-vote* to wipe the round and try again.
8. **Admin clicks *End session***. Every voter sees the final summary: all tickets, final values, total points. The admin sees the same summary plus per-ticket vote breakdowns.

## Run locally (no Docker)

Requires Node 18.17+.

```bash
npm install
npm run build
npm start
# → http://localhost:3000
```

For development with auto-reload of the custom server, run `npm run dev` (note: Next.js hot-reload applies to pages; changes to `server.js` require a restart).

SQLite data lives in `./data/poker.db` by default. Override with `POKER_DATA_DIR`.

## Run with Docker

```bash
docker compose up --build
# → http://localhost:3000
```

The `poker-data` named volume keeps session data across restarts. Remove the volume (`docker compose down -v`) to wipe history.

To deploy on any Docker-capable host (Fly.io, Railway, Render, a plain VPS):

```bash
docker build -t planning-poker .
docker run -d -p 3000:3000 -v poker-data:/data --restart unless-stopped planning-poker
```

Place it behind a reverse proxy (Caddy, Nginx, Traefik) with TLS + WebSocket passthrough for production.

## Architecture

```
browser ─┬─ HTTP  (Next.js pages + /api/*)
         └─ WebSocket (Socket.IO)  ← same Node process (server.js)
                   │
                   ▼
              SQLite (better-sqlite3)
```

- **`server.js`** — Custom Node server that hosts Next.js and Socket.IO on the same port. All voting events flow through Socket.IO; the DB is the source of truth and every state change triggers a room-wide `state` broadcast.
- **`lib/db.js`** — SQLite schema + query helpers. Tables: `sessions`, `tickets`, `voters`, `votes`.
- **`lib/scale.js`** — Fibonacci scale + stats calculator shared by client and server.
- **`pages/index.js`** — Landing page; POSTs to `/api/sessions` and redirects to admin view.
- **`pages/admin/[sessionId].js`** — Admin dashboard. Admin auth = token in URL hash (also cached in `sessionStorage`). Enforced server-side on every privileged socket event.
- **`pages/s/[sessionId].js`** — Voter view. Prompts for display name on join.

## Security notes

- The admin token is a 24-char `nanoid`, delivered to the admin's browser in the URL fragment (never sent to the server as a query param) and cached in `sessionStorage`. Every admin-only Socket.IO event re-validates this token server-side.
- Voters only need the session ID to join. There is deliberately no auth — the session link is the credential. Anyone with the link can vote.
- Socket events are validated against the DB state (ticket exists, status allows voting, voter id matches socket) before writing.

## Extending

- **Different scales:** edit `lib/scale.js` (`FIBONACCI` array).
- **Multiple admins:** add a second admin token when another client joins with the same admin token, or generalise `admin_token` to a table.
- **Export to CSV:** hit `GET /api/sessions/:id/summary?adminToken=...` and transform the JSON.

## License

MIT
