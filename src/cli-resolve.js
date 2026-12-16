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
 * Safely checks whether a filesystem path points to an existing regular file.
 * @param {string|null|undefined} candidate
 * @returns {boolean}
 */
function isExistingFile(candidate) {
  if (!candidate) return false;
  try {
    return fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

/**
 * Returns the first existing path from candidates, or fallback if none exist.
 * @param {string[]} candidates
 * @param {string} fallback
 * @returns {string}
 */
function resolveFirstExisting(candidates, fallback) {
  for (const candidate of candidates) {
    if (isExistingFile(candidate)) {
      return candidate;
    }
  }
  return fallback;
}

/**
 * Searches PATH directories for an executable without spawning external processes.
 * @param {string[]} commandNames
 * @param {{ pathEnv?: string, pathextEnv?: string, platform?: string }} [options]
 * @returns {string|null}
 */
export function findExecutableInPath(
  commandNames,
  {
    pathEnv = process.env.PATH,
    pathextEnv = process.env.PATHEXT,
    platform = process.platform
  } = {}
) {
  if (!pathEnv || !Array.isArray(commandNames) || commandNames.length === 0) {
    return null;
  }

  const dirs = String(pathEnv)
    .split(path.delimiter)
    .map((d) => d.replace(/^"+|"+$/g, '').trim())
    .filter(Boolean);

  const isWin = platform === 'win32';
  const extensions = isWin
    ? String(pathextEnv || '.EXE;.CMD;.BAT;.COM')
      .split(';')
      .map((ext) => ext.trim())
      .filter(Boolean)
    : [''];

  for (const dir of dirs) {
    for (const rawName of commandNames) {
      const name = String(rawName || '').trim();
      if (!name) continue;

      if (!isWin || path.extname(name)) {
        const direct = path.join(dir, name);
        if (isExistingFile(direct)) return direct;
        continue;
      }

      for (const ext of extensions) {
        const cleanExt = ext.toLowerCase();
        const normalizedExt = cleanExt.startsWith('.') ? cleanExt : `.${cleanExt}`;
        const candidate = path.join(dir, `${name}${normalizedExt}`);
        if (isExistingFile(candidate)) return candidate;
      }
    }
  }

  return null;
}

/**
 * Resolves the Antigravity CLI executable path.
 * @returns {string}
 */
export function resolveAgy() {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const candidates = process.platform === 'win32'
    ? [path.join(localAppData, 'agy', 'bin', 'agy.exe')]
    : [];
  const inPath = findExecutableInPath(['agy']);
  if (inPath) candidates.push(inPath);
  return resolveFirstExisting(candidates, 'agy');
}

/**
 * Returns true if the Antigravity CLI appears to be installed locally.
 * @returns {boolean}
 */
export function isAgyInstalled() {
  const resolved = resolveAgy();
  if (resolved !== 'agy' && isExistingFile(resolved)) return true;
  return Boolean(findExecutableInPath(['agy']));
}

/**
 * Resolves the Claude Code CLI executable path.
 * @returns {string}
 */
export function resolveClaude() {
  const userProfile = process.env.USERPROFILE || os.homedir();
  const candidates = process.platform === 'win32'
    ? [path.join(userProfile, '.local', 'bin', 'claude.exe')]
    : [path.join(userProfile, '.local', 'bin', 'claude')];
  const inPath = findExecutableInPath(['claude']);
  if (inPath) candidates.push(inPath);
  return resolveFirstExisting(candidates, 'claude');
}

/**
 * Returns true if the Claude Code CLI appears to be installed locally.
 * @returns {boolean}
 */
export function isClaudeInstalled() {
  const resolved = resolveClaude();
  if (resolved !== 'claude' && isExistingFile(resolved)) return true;
  return Boolean(findExecutableInPath(['claude']));
}

/**
 * Resolves the command and argument prefix for launching Codex CLI cleanly.
 * Prefers invoking codex.js directly via Node.js to avoid cmd.exe wrapper processes.
 * @returns {{ command: string, argsPrefix: string[] }}
 */
export function resolveCodexLaunch() {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const codexJs = path.join(appData, 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
  if (isExistingFile(codexJs)) {
    return {
      command: process.execPath,
      argsPrefix: [codexJs]
    };
  }
  if (process.platform !== 'win32') {
    return {
      command: findExecutableInPath(['codex']) || 'codex',
      argsPrefix: []
    };
  }
  return {
    command: 'cmd.exe',
    argsPrefix: ['/d', '/s', '/c', 'codex']
  };
}

/**
 * Returns true if the Codex CLI appears to be installed locally.
 * @returns {boolean}
 */
export function isCodexInstalled() {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const codexJs = path.join(appData, 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
  if (isExistingFile(codexJs)) return true;
  return Boolean(findExecutableInPath(['codex']));
}
