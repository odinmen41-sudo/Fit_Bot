FROM node:24-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci --omit=dev
COPY *.sql *.mjs ./
COPY future/contracts.mjs future/contracts.mjs
COPY ops/health.mjs ops/health.mjs
USER node
CMD ["node","main.mjs"]
