# ── Stage 1: Build the Vite frontend ──────────────────────────
FROM node:20-alpine AS builder

WORKDIR /app

# Install native build tools needed for better-sqlite3
RUN apk add --no-cache python3 make g++

# Copy package files first (better Docker layer caching)
COPY package*.json ./
RUN npm ci

# Copy all source files
COPY . .

# Build the Vite frontend → outputs to /app/dist
RUN npm run build

# ── Stage 2: Production image ─────────────────────────────────
FROM node:20-alpine

WORKDIR /app

# Install native build tools again for better-sqlite3 in production
RUN apk add --no-cache python3 make g++

# Copy package files and install ALL deps (including tsx for running TS directly)
COPY package*.json ./
RUN npm ci

# Copy built frontend and source
COPY --from=builder /app/dist ./dist
COPY . .

# Expose the port the server listens on
EXPOSE 3000

ENV NODE_ENV=production

# Run the server with tsx (compiles TypeScript on the fly)
CMD ["npx", "tsx", "server.ts"]
