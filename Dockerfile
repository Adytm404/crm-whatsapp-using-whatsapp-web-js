# syntax=docker/dockerfile:1.6

# ---------- Stage 1: build the React client ----------
FROM node:22-bookworm AS frontend-build

WORKDIR /build/client

COPY client/package.json client/package-lock.json ./
RUN npm ci

COPY client/ ./
RUN npm run build


# ---------- Stage 2: server runtime ----------
# WhatsApp goes through the official Cloud API over HTTPS, so no browser is
# needed. The database is PostgreSQL (separate service); better-sqlite3 stays
# only to import a legacy app.db once. python3/make/g++ are there in case it
# has no prebuilt binary for this platform and must compile from source.
FROM node:22-bookworm-slim AS runtime

RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production

# Match the monorepo layout so server/index.js path `../client/dist` resolves
# naturally: /app/server/index.js → /app/client/dist/
WORKDIR /app/server

# Install server deps first for better layer caching
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Server source
COPY server/ ./

# Built client from stage 1
COPY --from=frontend-build /build/client/dist /app/client/dist

# Create dirs that will be volume-mounted so the container has something to
# chown even when the host dir is empty
RUN mkdir -p /app/server/data \
             /app/server/uploads \
             /app/server/media

EXPOSE 3001

# Run directly (not via `npm start`) so SIGTERM reaches node without shell
# forwarding — graceful shutdown in index.js depends on this.
CMD ["node", "index.js"]
