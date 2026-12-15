FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
COPY public ./public
ARG APP_VERSION=dev
ENV APP_VERSION=$APP_VERSION PORT=8080
# Kontiner runs workloads without capabilities: start as the unprivileged
# user directly instead of dropping privileges at runtime.
USER node
EXPOSE 8080
CMD ["node", "src/server.js"]
