# syntax=docker/dockerfile:1.6

# ---------- Stage 1: build the React client ----------
FROM node:22-bookworm AS frontend-build

WORKDIR /build/client

COPY client/package.json client/package-lock.json ./
RUN npm ci

COPY client/ ./
RUN npm run build


# ---------- Stage 2: server runtime (Node + Chromium for Puppeteer) ----------
FROM node:22-bookworm AS runtime

# Chromium + system libs for WhatsApp Web rendering.
# `git` is required because server/package.json pins whatsapp-web.js to a
# github branch (github:pedroslopez/whatsapp-web.js#main).
RUN apt-get update && apt-get install -y --no-install-recommends \
      chromium \
      git \
      ca-certificates \
      fonts-liberation \
      fonts-noto-color-emoji \
      libatk-bridge2.0-0 \
      libatk1.0-0 \
      libasound2 \
      libcairo2 \
      libcups2 \
      libdrm2 \
      libgbm1 \
      libnss3 \
      libpango-1.0-0 \
      libxcomposite1 \
      libxdamage1 \
      libxfixes3 \
      libxkbcommon0 \
      libxrandr2 \
    && rm -rf /var/lib/apt/lists/*

# Tell Puppeteer (bundled inside whatsapp-web.js) to use system Chromium and
# skip its own ~170MB Chromium download during `npm install`.
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium \
    PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true \
    NODE_ENV=production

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
             /app/server/media \
             /app/server/.wwebjs_auth

EXPOSE 3001

# Run directly (not via `npm start`) so SIGTERM reaches node without shell
# forwarding — graceful shutdown in index.js depends on this.
CMD ["node", "index.js"]
