FROM node:22-bookworm-slim

USER node
WORKDIR /home/node
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci
COPY --chown=node:node index.html vite.config.js ./
COPY --chown=node:node src/ ./src/

CMD ["./node_modules/.bin/vite", "--host", "0.0.0.0"]
