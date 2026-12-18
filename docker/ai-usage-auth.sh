#!/usr/bin/env bash
set -euo pipefail

CONFIG_DIR="${AI_USAGE_CONFIG_DIR:-/config}"
DATA_DIR="${AI_USAGE_DATA_DIR:-${CONFIG_DIR}/data}"
HOME_DIR="${HOME:-${CONFIG_DIR}/home}"
PUID="${PUID:-1000}"
PGID="${PGID:-1000}"

export AI_USAGE_CONFIG_DIR="$CONFIG_DIR"
export AI_USAGE_DATA_DIR="$DATA_DIR"
export HOME="$HOME_DIR"
export CLAUDE_CONFIG_DIR="${CLAUDE_CONFIG_DIR:-${HOME_DIR}/.claude}"
export CODEX_HOME="${CODEX_HOME:-${HOME_DIR}/.codex}"
export XDG_CONFIG_HOME="${XDG_CONFIG_HOME:-${HOME_DIR}/.config}"
export XDG_DATA_HOME="${XDG_DATA_HOME:-${HOME_DIR}/.local/share}"
export XDG_CACHE_HOME="${XDG_CACHE_HOME:-${HOME_DIR}/.cache}"

usage() {
  cat <<'EOF'
Usage: ai-usage-auth <command>

Commands:
  codex         Log in to OpenAI Codex CLI (--device-auth)
  claude        Log in to Claude Code CLI (claude auth login)
  claude-trust  Start Claude Code in /app to confirm folder trust (/exit when done)
  agy           Log in to Antigravity CLI (--no-browser)
  status        Check authentication status for Codex, Claude Code, and Antigravity
  shell         Open an interactive bash shell in /app as the configured app user
  help          Show this help message
EOF
}

ensure_app_env() {
  mkdir -p \
    "$CONFIG_DIR" \
    "$DATA_DIR" \
    "$HOME_DIR" \
    "$CLAUDE_CONFIG_DIR" \
    "$CODEX_HOME" \
    "$HOME_DIR/.gemini" \
    "$XDG_CONFIG_HOME" \
    "$XDG_DATA_HOME" \
    "$XDG_CACHE_HOME"

  if [ "$(id -u)" = "0" ]; then
    getent group "$PGID" >/dev/null 2>&1 || groupadd -g "$PGID" ai-usage
    getent passwd "$PUID" >/dev/null 2>&1 || useradd -u "$PUID" -g "$PGID" -d "$HOME_DIR" -M -s /bin/bash ai-usage
    chown -R "${PUID}:${PGID}" "$CONFIG_DIR"
  fi
}

ensure_codex_config() {
  local codex_config="${CODEX_HOME}/config.toml"
  if [ ! -f "$codex_config" ]; then
    printf 'cli_auth_credentials_store = "file"\n' > "$codex_config"
  elif ! grep -qE '^[[:space:]]*cli_auth_credentials_store[[:space:]]*=' "$codex_config"; then
    printf '\ncli_auth_credentials_store = "file"\n' >> "$codex_config"
  fi
  if [ "$(id -u)" = "0" ]; then
    chown "${PUID}:${PGID}" "$codex_config"
  fi
}

run_cmd() {
  if [ "$(id -u)" = "0" ]; then
    gosu "${PUID}:${PGID}" "$@"
  else
    "$@"
  fi
}

run_as_app() {
  if [ "$(id -u)" = "0" ]; then
    exec gosu "${PUID}:${PGID}" "$@"
  else
    exec "$@"
  fi
}

require_cli() {
  local cli="$1"
  if ! command -v "$cli" >/dev/null 2>&1; then
    echo "Error: '${cli}' CLI is not installed in this container." >&2
    exit 1
  fi
}

cmd="${1:-help}"
if [ "$#" -gt 0 ]; then
  shift
fi

case "$cmd" in
  codex)
    require_cli codex
    ensure_app_env
    ensure_codex_config
    cd /app
    run_as_app codex login --device-auth
    ;;
  claude)
    require_cli claude
    ensure_app_env
    cd /app
    run_cmd claude auth login
    echo ""
    echo "Next step: run 'ai-usage-auth claude-trust' once to confirm trust for /app, then exit with /exit."
    ;;
  claude-trust)
    require_cli claude
    ensure_app_env
    cd /app
    echo "Starting Claude Code in /app. Confirm 'Yes, I trust this folder', then exit with /exit."
    run_as_app claude
    ;;
  agy)
    require_cli agy
    ensure_app_env
    cd /app
    run_as_app agy login --no-browser
    ;;
  status)
    ensure_app_env
    cd /app
    echo "=== Codex ==="
    if command -v codex >/dev/null 2>&1; then
      run_cmd codex login status || echo "Codex: not logged in"
    else
      echo "Codex: not installed"
    fi
    echo ""
    echo "=== Claude Code ==="
    if command -v claude >/dev/null 2>&1; then
      run_cmd claude auth status || echo "Claude Code: not logged in"
    else
      echo "Claude Code: not installed"
    fi
    echo ""
    echo "=== Antigravity (agy) ==="
    if command -v agy >/dev/null 2>&1; then
      run_cmd agy login --status || echo "Antigravity: not logged in"
    else
      echo "Antigravity: not installed"
    fi
    ;;
  shell)
    ensure_app_env
    cd /app
    if [ "$#" -gt 0 ]; then
      run_as_app bash "$@"
    else
      run_as_app bash
    fi
    ;;
  help|--help|-h)
    usage
    ;;
  *)
    echo "Unknown command: $cmd" >&2
    echo "" >&2
    usage >&2
    exit 1
    ;;
esac
