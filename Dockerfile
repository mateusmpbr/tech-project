# Imagem única para os 4 serviços (monorepo com npm workspaces).
#   docker build --build-arg SERVICE=command-service -t tech-project/command-service .
ARG NODE_VERSION=22-alpine

FROM node:${NODE_VERSION} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY libs/shared/package.json libs/shared/
COPY services/command-service/package.json services/command-service/
COPY services/query-service/package.json services/query-service/
COPY services/projector-service/package.json services/projector-service/
COPY services/notification-service/package.json services/notification-service/
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

FROM node:${NODE_VERSION}
ARG SERVICE
ENV NODE_ENV=production \
    SERVICE=${SERVICE} \
    PROTO_PATH=/app/proto/order.proto
WORKDIR /app
COPY --from=deps --chown=node:node /app ./
COPY --chown=node:node proto ./proto
COPY --chown=node:node libs/shared/src ./libs/shared/src
COPY --chown=node:node services/${SERVICE}/src ./services/${SERVICE}/src
RUN mkdir -p /var/log/app && chown node:node /var/log/app
USER node
WORKDIR /app/services/${SERVICE}
# O OpenTelemetry precisa ser carregado ANTES do código da aplicação.
CMD ["node", "--require", "@tech/shared/telemetry", "src/index.js"]
