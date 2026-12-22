# One image for the Atomes server (ADR 0007). Settings come from the environment;
# saved state goes in /data, meant for a persistent volume.
ARG NODE_VERSION=22.23.4
ARG BUN_VERSION=1.4.4

FROM oven/bun:${BUN_VERSION}-alpine AS bun

FROM node:${NODE_VERSION}-alpine AS build
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build

FROM node:${NODE_VERSION}-alpine AS deps
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

FROM node:${NODE_VERSION}-alpine
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4321 \
    DATA_DIR=/data
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/scripts/check-settings.ts /app/scripts/reset-env.ts /app/scripts/repair-shared-works.ts /app/scripts/invite.ts /app/scripts/role.ts /app/scripts/watch.ts /app/scripts/push-keys.ts ./scripts/
COPY --from=build /app/src/lib/server/settings.ts /app/src/lib/server/reset.ts /app/src/lib/server/repair-shared-works.ts /app/src/lib/server/library-store.ts /app/src/lib/server/invites.ts /app/src/lib/server/roles.ts /app/src/lib/server/sign-in-codes.ts /app/src/lib/server/admin-log.ts /app/src/lib/server/migrate.ts /app/src/lib/server/web-push.ts /app/src/lib/server/push.ts /app/src/lib/server/new-volumes-api.ts ./src/lib/server/
# The nightly watch (scripts/watch.ts) and every file it imports, with the New rule of its pushes.
COPY --from=build /app/src/lib/catalog/catalog.ts /app/src/lib/catalog/client.ts /app/src/lib/catalog/correction-sends.ts /app/src/lib/catalog/release.ts /app/src/lib/catalog/facts.ts /app/src/lib/catalog/languages.ts /app/src/lib/catalog/lines.ts /app/src/lib/catalog/migrations.ts /app/src/lib/catalog/release-reports.ts /app/src/lib/catalog/search.ts /app/src/lib/catalog/shared-works.ts /app/src/lib/catalog/shown.ts /app/src/lib/catalog/sources.ts /app/src/lib/catalog/unimarc.ts /app/src/lib/catalog/watch.ts ./src/lib/catalog/
COPY --from=build /app/src/lib/library/ids.ts /app/src/lib/library/day.ts /app/src/lib/library/model.ts /app/src/lib/library/new-volumes.ts /app/src/lib/library/note-join.ts /app/src/lib/library/reads.ts /app/src/lib/library/release-reports.ts /app/src/lib/library/series.ts /app/src/lib/library/statuses.ts ./src/lib/library/
COPY --from=build /app/src/lib/i18n/i18n.ts /app/src/lib/i18n/en.ts /app/src/lib/i18n/fr.ts ./src/lib/i18n/
COPY --from=build /app/src/lib/source-code.ts ./src/lib/
COPY package.json ./
RUN mkdir -p /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 4321
# wget comes with Alpine (BusyBox); shell form so PORT is read at run time.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/health" || exit 1
# A missing or wrong setting stops the start with a message (scripts/check-settings.ts).
CMD ["sh", "-c", "node scripts/check-settings.ts && exec node dist/server/entry.mjs"]
