FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# Runs the same checks as a developer machine: docker compose run --rm --build tests
FROM build AS test
CMD ["sh", "-c", "npm run typecheck && npm run lint && npm run test:coverage"]

# One image for both programs: docker-compose.yml starts the guest device with its own command.
FROM node:24-alpine AS runtime
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATA_DIR=/app/data
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force && mkdir data && chown node:node data
COPY --from=build /app/dist ./dist
USER node
VOLUME /app/data
EXPOSE 3000
HEALTHCHECK --interval=5s --timeout=3s --start-period=5s \
  CMD wget -q -O /dev/null http://127.0.0.1:$PORT/health || exit 1
CMD ["node", "dist/main.js"]
