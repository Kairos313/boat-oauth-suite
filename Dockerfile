# Universal production Dockerfile for Backseat, Rewind, and Multiverse.
# Set APP_NAME=backseat | rewind | multiverse at runtime (or build time).
#
# Usage:
#   docker build -t boat-suite .
#   docker run -e APP_NAME=backseat   -e PORT=3001 -e BOAT_TOKEN_ENC_KEY=... -p 3001:3001 boat-suite
#   docker run -e APP_NAME=rewind     -e PORT=3002 -e BOAT_TOKEN_ENC_KEY=... -p 3002:3002 boat-suite
#   docker run -e APP_NAME=multiverse -e PORT=3003 -e BOAT_TOKEN_ENC_KEY=... -p 3003:3003 boat-suite

FROM node:24-slim AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@10.34.5 --activate

WORKDIR /app

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/boat-core/package.json packages/boat-core/
COPY packages/ui/package.json packages/ui/
COPY apps/backseat/package.json apps/backseat/
COPY apps/rewind/package.json apps/rewind/
COPY apps/multiverse/package.json apps/multiverse/
RUN pnpm install --frozen-lockfile

COPY packages packages
COPY apps apps
RUN pnpm -r build

FROM base AS runtime
ARG APP_NAME=backseat
ENV NODE_ENV=production
ENV APP_NAME=${APP_NAME}
ENV PORT=8080

RUN mkdir -p /data && chown node:node /data

COPY --from=build --chown=node:node /app/package.json /app/pnpm-workspace.yaml /app/tsconfig.base.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/packages ./packages
COPY --from=build --chown=node:node /app/apps ./apps

USER node
EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e 'fetch(`http://127.0.0.1:${process.env.PORT || 8080}/api/health`).then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))'

CMD ["sh", "-c", "exec pnpm --filter \"@suite/${APP_NAME}\" start"]
