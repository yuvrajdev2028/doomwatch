FROM node:20-alpine AS builder

WORKDIR /app

COPY package*.json ./
COPY packages/core/package*.json ./packages/core/
COPY packages/dashboard/package*.json ./packages/dashboard/
COPY packages/collector/package*.json ./packages/collector/
COPY packages/sdk-node/package*.json ./packages/sdk-node/
COPY packages/sdk-react/package*.json ./packages/sdk-react/
COPY examples/service-a/package*.json ./examples/service-a/
COPY examples/service-b/package*.json ./examples/service-b/
COPY examples/sample-react-app/package*.json ./examples/sample-react-app/

RUN npm install

COPY tsconfig.json ./
COPY packages/core ./packages/core
COPY packages/sdk-node ./packages/sdk-node
COPY packages/sdk-react ./packages/sdk-react
COPY examples/service-a ./examples/service-a
COPY examples/service-b ./examples/service-b
COPY examples/sample-react-app ./examples/sample-react-app

RUN npm run build --workspace=@doomwatch/core
RUN npm run build --workspace=@doomwatch/sdk-node
RUN npm run build --workspace=@doomwatch/sdk-react
RUN npm run build --workspace=example-service-b
RUN npm run build --workspace=example-service-a
RUN npm run build --workspace=example-sample-react-app

FROM node:20-alpine AS runner

WORKDIR /app
ENV NODE_ENV=production

COPY package*.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/core/dist ./packages/core/dist
COPY --from=builder /app/packages/core/package.json ./packages/core/
COPY --from=builder /app/packages/sdk-node/dist ./packages/sdk-node/dist
COPY --from=builder /app/packages/sdk-node/package.json ./packages/sdk-node/
COPY --from=builder /app/packages/sdk-react/dist ./packages/sdk-react/dist
COPY --from=builder /app/packages/sdk-react/package.json ./packages/sdk-react/
COPY --from=builder /app/examples/service-b/dist ./examples/service-b/dist
COPY --from=builder /app/examples/service-b/package.json ./examples/service-b/
COPY --from=builder /app/examples/service-a/dist ./examples/service-a/dist
COPY --from=builder /app/examples/service-a/package.json ./examples/service-a/
COPY --from=builder /app/examples/sample-react-app/dist ./examples/sample-react-app/dist
COPY --from=builder /app/examples/sample-react-app/package.json ./examples/sample-react-app/

EXPOSE 3001 3002 5173
