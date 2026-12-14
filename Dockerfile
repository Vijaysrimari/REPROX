FROM mcr.microsoft.com/playwright:v1.66.0-noble

RUN npm install -g pnpm@10.28.0

WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY packages/replay/package.json packages/replay/package.json
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/cli/package.json apps/cli/package.json
COPY apps/demo-shop/package.json apps/demo-shop/package.json
COPY apps/extension/package.json apps/extension/package.json

RUN pnpm install --frozen-lockfile --config.onlyBuiltDependencies=better-sqlite3

COPY fixtures/golden/checkout.repro ./fixtures/golden/checkout.repro
COPY packages ./packages
COPY apps/server ./apps/server
COPY apps/web ./apps/web
COPY apps/demo-shop ./apps/demo-shop
COPY apps/extension ./apps/extension

RUN pnpm --filter @reprobox/web build && pnpm --filter @reprobox/server build && pnpm --filter demo-shop build && pnpm --filter extension package

RUN mkdir -p /data && chown -R pwuser:pwuser /data /app

USER pwuser

ENV NODE_ENV=production
ENV PORT=8787
ENV DATA_DIR=/data
ENV ALLOW_PRIVATE_TARGETS=false
ENV TTL_DAYS=14
ENV MAX_CONCURRENCY=1

EXPOSE 8787

HEALTHCHECK --interval=10s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8787/healthz').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "apps/server/dist/index.js"]
