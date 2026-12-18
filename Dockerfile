FROM node:22-bookworm-slim

ARG INSTALL_CODEX=true
ARG INSTALL_CLAUDE=true
ARG INSTALL_AGY=true

RUN apt-get update && apt-get install -y --no-install-recommends \
    bash \
    ca-certificates \
    curl \
    dbus \
    git \
    gosu \
    libsecret-1-0 \
    python3 \
    tzdata \
  && rm -rf /var/lib/apt/lists/*

# Install provider CLIs outside /config so mounting an empty /config volume never shadows them.
RUN if [ "$INSTALL_CODEX" = "true" ]; then \
      npm install -g @openai/codex && npm cache clean --force; \
    fi

RUN if [ "$INSTALL_CLAUDE" = "true" ]; then \
      mkdir -p /opt/cli-home && \
      HOME=/opt/cli-home bash -o pipefail -c 'curl -fsSL https://claude.ai/install.sh | bash' && \
      chmod -R a+rX /opt/cli-home && \
      ln -sf /opt/cli-home/.local/bin/claude /usr/local/bin/claude; \
    fi

RUN if [ "$INSTALL_AGY" = "true" ]; then \
      mkdir -p /opt/cli-home && \
      HOME=/opt/cli-home bash -o pipefail -c 'curl -fsSL https://antigravity.google/cli/install.sh | bash' && \
      chmod -R a+rX /opt/cli-home && \
      ln -sf /opt/cli-home/.local/bin/agy /usr/local/bin/agy; \
    fi

WORKDIR /app

COPY package.json config.example.json ./
COPY src/ ./src/
COPY dashboard/ ./dashboard/
COPY scripts/claude-usage-pty.py scripts/claude-statusline.mjs scripts/claude-setup.mjs scripts/open-dashboard.mjs scripts/stop-server.mjs ./scripts/
COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
COPY docker/ai-usage-auth.sh /usr/local/bin/ai-usage-auth

RUN sed -i 's/\r$//' /usr/local/bin/entrypoint.sh /usr/local/bin/ai-usage-auth && \
    chmod +x /usr/local/bin/entrypoint.sh /usr/local/bin/ai-usage-auth /app/scripts/claude-usage-pty.py

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4310 \
    TZ=UTC \
    PUID=1000 \
    PGID=1000 \
    SYNC_INTERVAL_MINUTES=5 \
    AI_USAGE_CONFIG_DIR=/config \
    AI_USAGE_DATA_DIR=/config/data \
    HOME=/config/home \
    CLAUDE_CONFIG_DIR=/config/home/.claude \
    CODEX_HOME=/config/home/.codex \
    XDG_CONFIG_HOME=/config/home/.config \
    XDG_DATA_HOME=/config/home/.local/share \
    XDG_CACHE_HOME=/config/home/.cache \
    DISABLE_AUTOUPDATER=1 \
    AGY_CLI_DISABLE_AUTO_UPDATE=true

VOLUME ["/config"]

EXPOSE 4310

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 4310) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["node", "src/server.js"]
