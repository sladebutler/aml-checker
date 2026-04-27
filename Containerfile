# Stage 1 — build
FROM node:20-slim AS builder

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci

COPY tsconfig.json ./
COPY src/ ./src/

RUN npm run build

# Stage 2 — runtime
FROM node:20-slim AS runtime

WORKDIR /app

# Create non-root user
RUN useradd --uid 1001 --create-home appuser

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist

# skills/ directory is mounted at runtime via compose volume
RUN mkdir -p skills

RUN chown -R appuser:appuser /app
USER appuser

EXPOSE 3000

CMD ["node", "dist/index.js"]
