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

CODEX_CONFIG="${CODEX_HOME}/config.toml"
if [ ! -f "$CODEX_CONFIG" ]; then
  printf 'cli_auth_credentials_store = "file"\n' > "$CODEX_CONFIG"
fi

if [ "$(id -u)" = "0" ]; then
  getent group "$PGID" >/dev/null 2>&1 || groupadd -g "$PGID" ai-usage
  getent passwd "$PUID" >/dev/null 2>&1 || useradd -u "$PUID" -g "$PGID" -d "$HOME_DIR" -M -s /bin/bash ai-usage
  chown -R "${PUID}:${PGID}" "$CONFIG_DIR"
  exec gosu "${PUID}:${PGID}" "$@"
fi

exec "$@"
