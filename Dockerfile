# Production Dockerfile for the Krikbuzz Live always-on TypeScript worker
# Deploy as a single Railway service with Serverless disabled.
# Minimal build context enforced by `.dockerignore` (no .env files, no Next.js build).

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:22-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.worker.json ./
COPY src/lib ./src/lib
COPY src/worker ./src/worker
RUN npm run worker:build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

# Non-root user for container hardening
RUN addgroup -S krikbuzz && adduser -S krikbuzz -G krikbuzz

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY --from=builder /app/dist/worker ./dist/worker

USER krikbuzz

# Worker needs SESSION_DATABASE_URL (and optionally REDIS_URL) injected via Railway env vars.
CMD ["node", "dist/worker/worker/index.js"]
