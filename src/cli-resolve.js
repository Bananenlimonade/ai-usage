import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

/**
 * Returns the root directory of the ai-usage project.
 * @returns {string}
 */
export function getProjectRoot() {
  return PROJECT_ROOT;
}

/**
 * Returns the active data directory, allowing test overrides via AI_USAGE_DATA_DIR.
 * @returns {string}
 */
export function getDataDir() {
  if (process.env.AI_USAGE_DATA_DIR) {
    return path.resolve(process.env.AI_USAGE_DATA_DIR);
  }
  return path.join(PROJECT_ROOT, 'data');
}

/**
 * Returns the first existing path from candidates, or fallback if none exist.
 * @param {string[]} candidates
 * @param {string} fallback
 * @returns {string}
 */
function resolveFirstExisting(candidates, fallback) {
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return fallback;
}

/**
 * Resolves the Antigravity CLI executable path.
 * @returns {string}
 */
export function resolveAgy() {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return resolveFirstExisting(
    [path.join(localAppData, 'agy', 'bin', 'agy.exe')],
    'agy'
  );
}

/**
 * Resolves the Claude Code CLI executable path.
 * @returns {string}
 */
export function resolveClaude() {
  const userProfile = process.env.USERPROFILE || os.homedir();
  return resolveFirstExisting(
    [path.join(userProfile, '.local', 'bin', 'claude.exe')],
    'claude'
  );
}

/**
 * Resolves the command and argument prefix for launching Codex CLI cleanly.
 * Prefers invoking codex.js directly via Node.js to avoid cmd.exe wrapper processes.
 * @returns {{ command: string, argsPrefix: string[] }}
 */
export function resolveCodexLaunch() {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const codexJs = path.join(appData, 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
  if (fs.existsSync(codexJs)) {
    return {
      command: process.execPath,
      argsPrefix: [codexJs]
    };
  }
  return {
    command: 'cmd.exe',
    argsPrefix: ['/d', '/s', '/c', 'codex']
  };
}
