# Образът на KOLEGA: сървърът поднася и приложението, всичко е на един порт.
# Събира се от корена на репото: docker compose build

FROM node:24-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
WORKDIR /app
# Само списъците със зависимости: слоят с node_modules се преизползва, докато те не се сменят.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY packages/panel/package.json packages/panel/

# Събира приложението за браузъра (apps/web/dist).
FROM base AS build
RUN pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN pnpm --filter @kolega/web build

# Крайният образ: само зависимостите на сървъра, кодът му и събраното приложение.
FROM base AS runtime
ENV NODE_ENV=production
RUN pnpm install --frozen-lockfile --prod --filter @kolega/server...
COPY packages/shared packages/shared
# Общият вход на панелите: сървърът събира с него панела на всеки колега.
COPY packages/panel packages/panel
COPY apps/server/src apps/server/src
COPY apps/server/drizzle apps/server/drizzle
COPY --from=build /app/apps/web/dist apps/web/dist

ENV PORT=3000
ENV KOLEGA_WEB_DIR=/app/apps/web/dist
ENV KOLEGA_DOCUMENTS_DIR=/data/documents
# Папката за документите е на потребителя node, за да я наследи и томът, който се закача върху нея.
RUN mkdir -p /data/documents && chown node:node /data/documents
USER node
WORKDIR /app/apps/server
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=6 \
  CMD ["node", "-e", "fetch(`http://localhost:${process.env.PORT}/api/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# Migrations се прилагат при всяко пускане, преди сървърът да започне да слуша.
CMD ["node", "src/main.ts"]
