FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY web/ web/
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=build /app/node_modules node_modules/
COPY --from=build /app/web/dist web/dist/
COPY package.json ./
COPY scripts/ scripts/
COPY server/ server/
COPY python/ python/
ENV HOST=0.0.0.0 NODE_ENV=production PORT=4100
USER node
EXPOSE 4100
CMD ["node", "server/index.js"]
