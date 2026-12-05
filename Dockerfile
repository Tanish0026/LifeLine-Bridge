# syntax=docker/dockerfile:1
FROM oven/bun:1 AS base
WORKDIR /app

# --- Install dependencies ---
FROM base AS deps
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production=false

# --- Build client ---
FROM deps AS build
COPY . .
RUN bun run build

# --- Production image ---
FROM oven/bun:1 AS production
WORKDIR /app

# Copy built client assets
COPY --from=build /app/dist ./dist

# Copy server source and shared code
COPY --from=build /app/src ./src
COPY --from=build /app/shared ./shared
COPY --from=build /app/scripts ./scripts

# Copy dependencies (production only)
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json

# Create data directory for SQLite
RUN mkdir -p /app/data && chown -R bun:bun /app/data

# Ensure the data volume is writable
VOLUME ["/app/data"]

# Expose the default port
EXPOSE 8787

# Health check
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD bun -e "fetch('http://localhost:8787/api/health').then(r => r.ok ? process.exit(0) : process.exit(1)).catch(() => process.exit(1))"

# Run as non-root
USER bun

# Start the server
CMD ["bun", "run", "src/server/index.ts"]