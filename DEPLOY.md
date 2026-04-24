# Deploying to Render (free tier)

The repo is already initialised with git and has a `render.yaml` blueprint. Follow the four steps below.

## 1. Create an empty GitHub repo

Go to https://github.com/new and create a repo called `planning-poker` (or any name you want). **Do not** add a README, .gitignore, or license — we already have those locally. Make it private if you prefer; Render works with private repos too.

After creating, GitHub will show you a "push an existing repository" section. Copy the URL — it looks like `git@github.com:<your-user>/planning-poker.git` or `https://github.com/<your-user>/planning-poker.git`.

## 2. Push this repo to GitHub

From the project folder:

```bash
cd /Users/michelefabris/labs/planning-poker
git remote add origin git@github.com:<your-user>/planning-poker.git
git push -u origin main
```

(Use the `https://` URL if you don't have SSH keys set up.)

## 3. Deploy on Render

1. Go to https://dashboard.render.com/ (sign up with GitHub if you haven't — it'll request read-only access to your repos).
2. Click **New +** → **Blueprint**.
3. Pick the `planning-poker` repo from the list. (If it's private, you may need to "Configure account" and grant Render access to that repo specifically.)
4. Render reads `render.yaml`, shows a preview ("1 service: planning-poker, runtime Docker, plan Free"). Click **Apply**.
5. First build takes ~5–8 minutes (native `better-sqlite3` compile + Next.js build). Watch the log panel; you're looking for `> Planning Poker ready on http://0.0.0.0:3000`.
6. Once it's live, Render shows the URL — something like `https://planning-poker.onrender.com`. Open it.

## 4. Confirm it works

- Hit the URL → landing page should render.
- Click **Create session** → you should be redirected to the admin page.
- Open the voter link in a second browser / incognito window → enter a name → start a ticket from the admin view → vote → reveal.

If the first request is slow (~30s), that's the Render free-tier cold start. Subsequent requests are fast.

## Free-tier reminders

- **Cold starts.** Service spins down after 15 minutes of idle. Warm it up before a planning meeting by opening the URL a minute early.
- **No persistence.** SQLite is wiped on every deploy or container restart. Fine for one-shot sessions. If you want history to survive deploys, in `render.yaml` change `plan: free` to `plan: starter` and uncomment the `disks:` block. That's ~$8/mo.

## Future pushes

`autoDeploy: true` is set in the blueprint, so any `git push` to `main` triggers a new deploy automatically. No Render UI needed after the initial setup.

## Troubleshooting

- **Build fails on `better-sqlite3`.** Render's build container is Linux/AMD64 with build tools available, and our Dockerfile installs `python3 make g++` explicitly in the builder stage, so this should just work. If it doesn't, check the build log — most likely cause is npm registry flakiness; hit **Manual Deploy → Clear build cache & deploy** in the Render UI.
- **App starts but voter page shows "Connecting…" forever.** WebSocket upgrade is being blocked. Render supports WebSockets on all plans for web services, but confirm you're hitting `https://` (not `http://`) — the Socket.IO client will use `wss://` automatically.
- **Session "ended" but comes back empty.** That's the ephemeral disk — free plan has no persistence. Upgrade or start a new session.
