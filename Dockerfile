FROM node:24-alpine AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY prisma ./prisma
RUN pnpm install --frozen-lockfile
COPY src ./src

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8080 TRUST_PROXY=1
COPY --from=build --chown=node:node /app ./
USER node
EXPOSE 8080
CMD ["node", "src/server.js"]
