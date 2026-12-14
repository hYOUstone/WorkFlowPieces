FROM node:22-bookworm-slim

USER node
WORKDIR /home/node
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --chown=node:node src/ ./src/
COPY --chown=node:node scripts/ ./scripts/

CMD ["node", "src/server.js"]
