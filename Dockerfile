FROM node:22-alpine AS deps

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci


FROM node:22-alpine AS prod-deps

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev


FROM node:22-alpine AS builder

WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1

COPY --from=deps /app/node_modules ./node_modules
COPY . .

RUN DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build npm run build


FROM node:22-alpine AS runner

ARG COMIC_DIARY_BUILD_SHA=unversioned
ARG COMIC_DIARY_BUILD_CREATED=unknown

LABEL org.opencontainers.image.source="https://github.com/Flawden/comic-diary" \
      org.opencontainers.image.revision="${COMIC_DIARY_BUILD_SHA}" \
      org.opencontainers.image.version="${COMIC_DIARY_BUILD_SHA}" \
      org.opencontainers.image.created="${COMIC_DIARY_BUILD_CREATED}"

WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=3000
ENV COMIC_DIARY_BUILD_SHA=${COMIC_DIARY_BUILD_SHA}

RUN addgroup --system --gid 1001 nodejs \
    && adduser --system --uid 1001 nextjs

COPY --from=prod-deps \
    --chown=nextjs:nodejs \
    /app/node_modules \
    ./node_modules

COPY --from=builder \
    --chown=nextjs:nodejs \
    /app/public \
    ./public

COPY --from=builder \
    --chown=nextjs:nodejs \
    /app/.next/standalone \
    ./

COPY --from=builder \
    --chown=nextjs:nodejs \
    /app/.next/static \
    ./.next/static

COPY --from=builder \
    --chown=nextjs:nodejs \
    /app/drizzle \
    ./drizzle

COPY --from=builder \
    --chown=nextjs:nodejs \
    /app/scripts/migrate-production.mjs \
    ./scripts/migrate-production.mjs

COPY --from=builder \
    --chown=nextjs:nodejs \
    /app/scripts/admin-bootstrap.mjs \
    ./scripts/admin-bootstrap.mjs

COPY --from=builder \
    --chown=nextjs:nodejs \
    /app/scripts/auth-recovery-control.mjs \
    ./scripts/auth-recovery-control.mjs

COPY --from=builder --chown=nextjs:nodejs /app/scripts/auth-activation-pilot-control.mjs ./scripts/auth-activation-pilot-control.mjs

USER nextjs

EXPOSE 3000

CMD ["node", "server.js"]

COPY --from=builder --chown=nextjs:nodejs /app/scripts/reader-stage-fixture.mjs ./scripts/reader-stage-fixture.mjs
