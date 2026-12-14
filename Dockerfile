FROM node:22-alpine
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3020 DB_PATH=/app/data/eventi.db
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --chown=root:root . .
RUN mkdir -p /app/data && chown node:node /app/data
USER node
EXPOSE 3020
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:3020/login >/dev/null || exit 1
CMD ["node", "--no-warnings", "server.js"]
