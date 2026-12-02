FROM node:22-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src/ ./src/
RUN npm exec -- tsc --project tsconfig.json --rootDir src --outDir server-dist

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && mkdir logs && chown node:node logs
COPY --from=build /app/server-dist/ ./server-dist/

USER node
EXPOSE 3001
CMD ["node", "server-dist/index.js"]
