FROM node:20-alpine

WORKDIR /app

# Required to compile better-sqlite3 from source
RUN apk add --no-cache python3 make g++ sqlite

# Install dependencies first (better Docker cache)
COPY package*.json ./
RUN npm ci

# Copy all source files
COPY . .

# Build the Vite frontend (outputs to /app/dist)
RUN npm run build

EXPOSE 3000

ENV NODE_ENV=production

CMD ["npx", "tsx", "server.ts"]
