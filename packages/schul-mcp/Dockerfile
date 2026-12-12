# schul-mcp – one MCP server for WebUntis + itslearning, multi-user with OAuth (Streamable HTTP on port 3000)
# Build context: repository root (Bun workspace): docker build -f packages/schul-mcp/Dockerfile .

FROM oven/bun:1.4.4-alpine AS deps
WORKDIR /app
COPY package.json bun.lock bunfig.toml ./
COPY packages/untis-mcp/package.json packages/untis-mcp/
COPY packages/itslearning-mcp/package.json packages/itslearning-mcp/
COPY packages/schul-mcp/package.json packages/schul-mcp/
RUN bun install --frozen-lockfile --production --filter schul-mcp

FROM oven/bun:1.4.4-alpine
WORKDIR /app
ENV NODE_ENV=production \
    MCP_HOST=0.0.0.0 \
    MCP_PORT=3000 \
    DATA_DIR=/data \
    TZ=Europe/Berlin
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY packages/untis-mcp/package.json packages/untis-mcp/tsconfig.json packages/untis-mcp/
COPY packages/untis-mcp/src packages/untis-mcp/src
COPY packages/itslearning-mcp/package.json packages/itslearning-mcp/tsconfig.json packages/itslearning-mcp/
COPY packages/itslearning-mcp/src packages/itslearning-mcp/src
COPY packages/schul-mcp/package.json packages/schul-mcp/tsconfig.json packages/schul-mcp/
COPY packages/schul-mcp/src packages/schul-mcp/src
WORKDIR /app/packages/schul-mcp
RUN mkdir -p /data && chown bun:bun /data
USER bun
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:3000/healthz || exit 1
CMD ["bun", "src/server.ts"]
