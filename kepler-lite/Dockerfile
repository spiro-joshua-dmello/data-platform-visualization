# ── kepler-lite/Dockerfile ───────────────────────────────────────────────────
# Target: linux/amd64 | Strategy: multi-stage, build with bun, serve with bunx serve

# ── Stage 1: Build ────────────────────────────────────────────────────────────
FROM --platform=linux/amd64 oven/bun:1-slim AS builder
WORKDIR /app

ENV NODE_TLS_REJECT_UNAUTHORIZED=0

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY . .

ARG VITE_API_URL=http://geo-platform-upload-service.orb.local
ENV VITE_API_URL=$VITE_API_URL

RUN bunx vite build

# ── Stage 2: Serve ────────────────────────────────────────────────────────────
FROM --platform=linux/amd64 oven/bun:1-slim AS runner
WORKDIR /app

ENV NODE_TLS_REJECT_UNAUTHORIZED=0

# Pre-install serve so it doesn't download at runtime
RUN bun add serve

COPY --from=builder /app/dist ./dist

EXPOSE 5173

CMD ["bun", "run", "node_modules/.bin/serve", "dist", "-p", "5173", "-s", "--no-request-logging"]