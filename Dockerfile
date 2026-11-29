# Stage 1: Build
FROM node:24-slim AS builder
WORKDIR /app

# Install pnpm and native build tools (required for oniguruma, better-sqlite3, etc.)
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 make g++ gcc \
    && rm -rf /var/lib/apt/lists/*

RUN npm install -g pnpm

# Copy workspace configuration and lockfile
# We copy the lockfile to ensure reproducible builds
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/web/package.json ./apps/web/
COPY apps/mcp/package.json ./apps/mcp/
COPY apps/publish/package.json ./apps/publish/
COPY packages/core/package.json ./packages/core/
COPY packages/cli/package.json ./packages/cli/
COPY packages/reranker-model/package.json ./packages/reranker-model/
COPY packages/relay/package.json ./packages/relay/

# Install dependencies
RUN pnpm install --frozen-lockfile

# Rebuild native bindings (better-sqlite3, re2) for this exact Node version.
# pnpm's content-addressable store may contain a binary built for a different
# Node ABI; running node-gyp directly in the package dir forces a full
# recompile from source. `pnpm rebuild` is avoided here because it can pick
# up a cached prebuilt and skip compilation, leaving the wrong ABI binary.
RUN cd node_modules/.pnpm/better-sqlite3@12.10.0/node_modules/better-sqlite3 \
    && npx node-gyp rebuild -j max

# Rebuild re2 native binding for this exact Node version.
RUN cd node_modules/.pnpm/re2@1.24.1/node_modules/re2 \
    && npx node-gyp rebuild -j max

# Copy the rest of the source code
COPY . .

# Reranker weights are git-ignored; fetch and verify them so the image reranks offline.
RUN pnpm -C packages/reranker-model run fetch-weights

# Skip manifest generation during Docker builds — gen:manifest spawns the MCP
# binary which calls listProjects() → SQLite at startup, but no DB exists at
# build time. The manifest is only used by the web UI to list available tools.
ENV KONTEXTA_SKIP_MANIFEST=1

# Build everything
RUN pnpm build

# Deploy MCP server with its production dependencies
# This creates a standalone directory with its own node_modules.
# --legacy: pnpm v10 now requires inject-workspace-packages by default;
# this flag restores the pre-v10 copy behaviour for deployment bundles.
RUN pnpm --filter kontexta-mcp deploy --legacy /app/mcp-deploy

# Stage 2: Runner
FROM node:24-slim AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV KONTEXTA_DATA_DIR=/app/data
ENV KONTEXTA_DB_PATH=/app/data/kontexta.db
ENV HOSTNAME=0.0.0.0

# Install runtime dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    && rm -rf /var/lib/apt/lists/*

# Fix "dubious ownership" errors for mounted volumes
RUN git config --global --add safe.directory '*'

# Create data directory and switch to non-root user for the runtime.
# The `node` user ships with the official image (uid/gid 1000); chown ensures
# the data dir is writable for it.
RUN mkdir -p /app/data && chown -R node:node /app/data

# Copy built standalone web app
COPY --from=builder /app/apps/web/next.config.ts ./
COPY --from=builder /app/apps/web/public ./apps/web/public
COPY --from=builder /app/apps/web/.next/standalone ./
COPY --from=builder /app/apps/web/.next/static ./apps/web/.next/static

# Explicitly copy migration SQL files and agent-rules to a predictable path
# that resolveMigrationsDir() can always find, regardless of how Next.js
# file-tracing resolves __dirname at runtime.
COPY --from=builder /app/packages/core/src/db/migrations ./packages/core/src/db/migrations
COPY --from=builder /app/packages/core/src/agent-rules/rules-block.md ./packages/core/src/agent-rules/rules-block.md
COPY --from=builder /app/packages/core/src/agent-rules/rules-reference.md ./packages/core/src/agent-rules/rules-reference.md
COPY --from=builder /app/packages/core/src/hooks/emit.mjs ./packages/core/src/hooks/emit.mjs

# Copy deployed MCP server
COPY --from=builder /app/mcp-deploy ./apps/mcp

# Bundled reranker weights, resolvable from both the web server and the MCP server via /app/node_modules.
COPY --from=builder /app/packages/reranker-model ./node_modules/kontexta-reranker-model
COPY --chmod=755 docker-entrypoint.sh /app/docker-entrypoint.sh

# Strip non-Linux ONNX binaries (darwin/win32) and browser-only onnxruntime-web WASM assets
# from the Linux server image (~350MB+ savings) while keeping Linux onnxruntime-node intact.
RUN find /app -type d \( -path '*/onnxruntime-node/bin/napi-*/darwin' -o -path '*/onnxruntime-node/bin/napi-*/win32' -o -path '*/onnxruntime-web/dist' \) -prune -exec rm -rf {} +

# Web UI on 23002. The file-watcher WebSocket shares this same port
# (upgrade path /_kontexta_ws), so no separate port is exposed.
EXPOSE 23002

# Drop privileges. Anything bind-mounted in must be readable by uid 1000.
USER node

# We use the built standalone server
ENTRYPOINT ["/app/docker-entrypoint.sh"]
CMD []
