# itslearning-mcp – Streamable HTTP on port 3000
# No bundling: unpdf (pdf.js) and mammoth are imported dynamically at runtime.
# Build context: repository root (Bun workspace), e.g. `docker build -f packages/itslearning-mcp/Dockerfile .`

FROM oven/bun:1.4.5-alpine AS deps
WORKDIR /app
COPY package.json bun.lock bunfig.toml ./
COPY packages/untis-mcp/package.json packages/untis-mcp/
COPY packages/itslearning-mcp/package.json packages/itslearning-mcp/
COPY packages/schul-mcp/package.json packages/schul-mcp/
RUN bun install --frozen-lockfile --production --filter itslearning-mcp

FROM oven/bun:1.4.5-alpine
WORKDIR /app
ENV NODE_ENV=production \
    MCP_TRANSPORT=http \
    MCP_HOST=0.0.0.0 \
    MCP_PORT=3000 \
    DATA_DIR=/data
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY packages/itslearning-mcp/package.json packages/itslearning-mcp/tsconfig.json packages/itslearning-mcp/
COPY packages/itslearning-mcp/src packages/itslearning-mcp/src
WORKDIR /app/packages/itslearning-mcp
RUN mkdir -p /data && chown bun:bun /data
USER bun
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:3000/healthz || exit 1
CMD ["bun", "src/server.ts"]
