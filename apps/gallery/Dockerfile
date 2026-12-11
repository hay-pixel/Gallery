# Gallery Node API production image (matches gallery-web.service: dist/index.mjs).
# Build from apps/gallery: docker build -t gallery-web:latest .
# Repo-root compose uses this file via context apps/gallery.

FROM node:22-alpine AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable && corepack prepare pnpm@9.12.0 --activate
WORKDIR /app

COPY package.json pnpm-lock.yaml ./
RUN --mount=type=cache,id=gallery-pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

COPY . .
RUN pnpm build \
 && pnpm prune --prod \
 && rm -rf server app components features hooks lib shared tests scripts drizzle docs assets

FROM node:22-alpine AS runtime
ENV NODE_ENV=production \
    PORT=3000
WORKDIR /app

RUN addgroup -S gallery && adduser -S -G gallery gallery
COPY --from=build --chown=gallery:gallery /app/package.json /app/pnpm-lock.yaml ./
COPY --from=build --chown=gallery:gallery /app/node_modules ./node_modules
COPY --from=build --chown=gallery:gallery /app/dist ./dist

USER gallery
EXPOSE 3000
CMD ["node", "dist/index.mjs"]
