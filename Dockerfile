FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DB_PATH=/data/relay.sqlite \
    ENABLE_EVAL_API=true \
    TMS_BASE_URL=https://d2fx6o52qv8n2b.cloudfront.net
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/main.mjs /app/sqlite.mjs ./
COPY --from=build /app/server ./server
COPY --from=build /app/domain ./domain
COPY --from=build /app/drizzle ./drizzle
RUN mkdir -p /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "main.mjs"]
