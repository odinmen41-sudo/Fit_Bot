FROM node:26.7.0-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY 001.sql core.mjs intent.mjs main.mjs ./
USER node
CMD ["node","main.mjs"]
