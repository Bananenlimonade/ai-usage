import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

const PACKAGING_FILES = [
  'Dockerfile',
  '.dockerignore',
  '.gitattributes',
  'docker/entrypoint.sh',
  'docker/ai-usage-auth.sh',
  'docker-compose.yml',
  '.github/workflows/docker.yml'
];

/**
 * Reads a repository-relative file as UTF-8 text.
 * @param {string} relPath
 * @returns {string}
 */
function readRepoFile(relPath) {
  return fs.readFileSync(path.join(PROJECT_ROOT, relPath), 'utf8');
}

/**
 * Escapes special regular-expression characters in a literal string.
 * @param {string} value
 * @returns {string}
 */
function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

test('all Docker packaging files and .gitignore docker-config entry exist', () => {
  for (const relPath of PACKAGING_FILES) {
    const absPath = path.join(PROJECT_ROOT, relPath);
    assert.ok(fs.existsSync(absPath), `Expected packaging file to exist: ${relPath}`);
    assert.ok(fs.statSync(absPath).isFile(), `Expected regular file: ${relPath}`);
  }

  const gitignore = readRepoFile('.gitignore');
  const lines = gitignore.split(/\r?\n/).map((line) => line.trim());
  assert.ok(lines.includes('docker-config/'), 'Expected .gitignore to contain docker-config/');
});

test('shell scripts use strict LF line endings with zero CR bytes and .gitattributes enforces LF', () => {
  for (const relPath of ['docker/entrypoint.sh', 'docker/ai-usage-auth.sh']) {
    const raw = fs.readFileSync(path.join(PROJECT_ROOT, relPath));
    assert.equal(raw.includes(0x0d), false, `${relPath} must not contain CR (\\r) bytes`);
    const text = raw.toString('utf8');
    assert.equal(text.includes('\r'), false, `${relPath} must use LF line endings only`);
    assert.ok(text.startsWith('#!/usr/bin/env bash\n'), `${relPath} must start with bash shebang`);
  }

  const gitattributes = readRepoFile('.gitattributes');
  assert.match(gitattributes, /^\*\.sh\s+text\s+eol=lf$/m);
  assert.match(gitattributes, /^\*\.py\s+text\s+eol=lf$/m);
});

test('.dockerignore excludes local state, VCS metadata, Windows scripts, and tests', () => {
  const lines = readRepoFile('.dockerignore')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));

  for (const entry of [
    '.git',
    '.github',
    '.idea',
    'data',
    'docker-config',
    'node_modules',
    '*.bat',
    'scripts/*.vbs',
    'scripts/*.ps1',
    'test',
    '.DS_Store'
  ]) {
    assert.ok(lines.includes(entry), `Expected .dockerignore to include ${entry}`);
  }
});

test('Dockerfile configures Node 22 slim, /config volume, /opt/cli-home, env defaults, and healthcheck', () => {
  const dockerfile = readRepoFile('Dockerfile');

  for (const token of [
    'FROM node:22-bookworm-slim',
    'ARG INSTALL_CODEX=true',
    'ARG INSTALL_CLAUDE=true',
    'ARG INSTALL_AGY=true',
    'VOLUME ["/config"]',
    'EXPOSE 4310',
    'AI_USAGE_DATA_DIR=/config/data',
    'HOME=/config/home',
    '/opt/cli-home',
    'HOST=0.0.0.0',
    'SYNC_INTERVAL_MINUTES=5',
    'HEALTHCHECK',
    '/api/health',
    'DISABLE_AUTOUPDATER=1',
    'AGY_CLI_DISABLE_AUTO_UPDATE=true',
    'scripts/claude-usage-pty.py',
    '/usr/local/bin/entrypoint.sh',
    '/usr/local/bin/ai-usage-auth',
    'ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]',
    'CMD ["node", "src/server.js"]'
  ]) {
    assert.ok(dockerfile.includes(token), `Expected Dockerfile to include ${token}`);
  }
});

test('docker/entrypoint.sh initializes /config/data & /config/home, Codex config, and PUID/PGID gosu', () => {
  const entrypoint = readRepoFile('docker/entrypoint.sh');

  for (const token of [
    'set -euo pipefail',
    '${AI_USAGE_CONFIG_DIR:-/config}',
    '${AI_USAGE_DATA_DIR:-${CONFIG_DIR}/data}',
    '${HOME:-${CONFIG_DIR}/home}',
    'AI_USAGE_DATA_DIR="$DATA_DIR"',
    'CLAUDE_CONFIG_DIR',
    'CODEX_HOME',
    'XDG_CONFIG_HOME',
    'XDG_DATA_HOME',
    'XDG_CACHE_HOME',
    'cli_auth_credentials_store = "file"',
    'getent group',
    'getent passwd',
    'PUID',
    'PGID',
    'gosu'
  ]) {
    assert.ok(entrypoint.includes(token), `Expected docker/entrypoint.sh to include ${token}`);
  }
});

test('docker/ai-usage-auth.sh supports all auth subcommands and runs via gosu', () => {
  const authScript = readRepoFile('docker/ai-usage-auth.sh');

  for (const token of [
    'set -euo pipefail',
    'run_as_app()',
    'codex)',
    'claude)',
    'claude-trust)',
    'agy)',
    'status)',
    'shell)',
    'codex login --device-auth',
    'claude auth login',
    'agy login --no-browser',
    'codex login status',
    'claude auth status',
    'agy login --status',
    'cli_auth_credentials_store = "file"',
    'gosu'
  ]) {
    assert.ok(authScript.includes(token), `Expected docker/ai-usage-auth.sh to include ${token}`);
  }
});

test('docker-compose.yml and GitHub Actions GHCR workflow have expected configuration', () => {
  const compose = readRepoFile('docker-compose.yml');
  assert.ok(compose.includes(':/config'), 'Expected docker-compose.yml to mount :/config');
  assert.ok(compose.includes('4310:4310'), 'Expected docker-compose.yml to expose 4310:4310');
  assert.ok(compose.includes('PUID=1000'), 'Expected docker-compose.yml to define PUID=1000');
  assert.ok(compose.includes('PGID=1000'), 'Expected docker-compose.yml to define PGID=1000');

  const workflow = readRepoFile('.github/workflows/docker.yml');
  for (const token of [
    'packages: write',
    'ghcr.io',
    'docker/setup-buildx-action@v3',
    'docker/login-action@v3',
    'docker/metadata-action@v5',
    'docker/build-push-action@v6',
    'platforms: linux/amd64'
  ]) {
    assert.ok(workflow.includes(token), `Expected .github/workflows/docker.yml to include ${token}`);
  }
});

test('Docker packaging files contain no personal usernames or host paths', () => {
  const filesToCheck = [...PACKAGING_FILES, '.gitignore', 'test/docker-packaging.test.js'];
  const currentUser = os.userInfo().username;
  const genericUsers = new Set(['root', 'node', 'runner', 'runneradmin', 'admin', 'docker', 'ubuntu', 'vscode', 'codespace']);
  const checkCurrentUser =
    Boolean(currentUser) && currentUser.length >= 4 && !genericUsers.has(currentUser.toLowerCase());
  const userRegex = checkCurrentUser ? new RegExp(`\\b${escapeRegExp(currentUser)}\\b`, 'i') : null;

  for (const relPath of filesToCheck) {
    const content = readRepoFile(relPath);
    assert.equal(
      /[A-Za-z]:[\\/]Users[\\/]/i.test(content),
      false,
      `${relPath} must not contain Windows host user paths`
    );
    assert.equal(
      /\/Users\/[A-Za-z0-9._-]+/.test(content),
      false,
      `${relPath} must not contain macOS host user paths`
    );
    if (userRegex) {
      assert.equal(userRegex.test(content), false, `${relPath} must not contain personal username`);
    }
  }
});

test('shell scripts pass bash syntax validation on Linux hosts', { skip: process.platform !== 'linux' }, () => {
  for (const relPath of ['docker/entrypoint.sh', 'docker/ai-usage-auth.sh']) {
    execFileSync('bash', ['-n', path.join(PROJECT_ROOT, relPath)], { stdio: 'pipe' });
  }
});
