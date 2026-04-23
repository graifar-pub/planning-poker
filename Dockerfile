# Multi-stage Dockerfile for Planning Poker.
#   Stage 1 (builder): install full deps and build Next.js.
#   Stage 2 (runner):  fresh prod install + built artefacts only.
# Using a clean prod install in the runner (instead of cherry-picking from
# Next's standalone output) keeps this simple and guarantees native bindings
# for better-sqlite3 exist.

# --- Stage 1: build ---
FROM node:20-bookworm-slim AS builder
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
        python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package.json ./
RUN npm install --no-audit --no-fund

COPY . .
RUN npm run build

# --- Stage 2: runtime ---
FROM node:20-bookworm-slim AS runner
WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    POKER_DATA_DIR=/data

# better-sqlite3 needs its prebuilt (or rebuilt) bindings; install build tools
# only while we resolve prod deps, then strip them out to keep the image small.
RUN apt-get update && apt-get install -y --no-install-recommends \
        python3 make g++ \
    && useradd --system --uid 1001 poker \
    && mkdir -p /data && chown -R poker:poker /data

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund \
    && apt-get purge -y python3 make g++ \
    && apt-get autoremove -y \
    && rm -rf /var/lib/apt/lists/* /root/.npm

COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
COPY server.js ./server.js
COPY next.config.js ./next.config.js
COPY lib ./lib
COPY pages ./pages
COPY styles ./styles

RUN chown -R poker:poker /app
USER poker

EXPOSE 3000
VOLUME ["/data"]

CMD ["node", "server.js"]
