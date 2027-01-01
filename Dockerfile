# PulseDNS Production Dockerfile
FROM node:24-alpine AS base
WORKDIR /app
RUN apk add --no-cache libc6-compat openssl curl su-exec sqlite
ENV DATABASE_URL="file:/app/data/pulsedns.db"

# Stage 1: Dependencies
FROM base AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci

# Stage 2: Builder
FROM base AS builder
WORKDIR /app
ENV DATABASE_URL="file:/app/data/pulsedns.db"
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build
# Only what runs in production stays: the server, the Prisma CLI for migrations, and scripts/
RUN rm -rf .next/cache && npm prune --omit=dev && npx prisma generate

# Stage 3: Runner
FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"
ENV DATABASE_URL="file:/app/data/pulsedns.db"
ENV ENABLE_WORKER="true"

RUN mkdir -p /app/data && chown -R node:node /app

COPY --chown=node:node --from=builder /app/public ./public
COPY --chown=node:node --from=builder /app/.next ./.next
COPY --chown=node:node --from=builder /app/node_modules ./node_modules
COPY --chown=node:node --from=builder /app/package.json ./package.json
# `next start` reads the security headers from here
COPY --chown=node:node --from=builder /app/next.config.js ./next.config.js
COPY --chown=node:node --from=builder /app/prisma ./prisma
COPY --chown=node:node --from=builder /app/scripts ./scripts

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -f http://localhost:3000/api/health || exit 1

ENTRYPOINT ["/app/scripts/docker-entrypoint.sh"]
CMD ["npm", "run", "start"]
