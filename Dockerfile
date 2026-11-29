FROM node:22-bookworm

WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev --no-audit --no-fund || npm install --omit=dev --ignore-scripts --no-audit --no-fund

COPY . .

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

CMD ["node", "--experimental-sqlite", "server.js"]
