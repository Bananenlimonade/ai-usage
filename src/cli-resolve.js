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
 * @param {{ platform?: string, homeDir?: string, localAppData?: string, pathEnv?: string, pathextEnv?: string }} [options]
 * @returns {string}
 */
export function resolveAgy({
  platform = process.platform,
  homeDir = os.homedir(),
  localAppData = process.env.LOCALAPPDATA,
  pathEnv = process.env.PATH,
  pathextEnv = process.env.PATHEXT
} = {}) {
  const resolvedLocalAppData = localAppData || path.join(homeDir, 'AppData', 'Local');
  const candidates = platform === 'win32'
    ? [path.join(resolvedLocalAppData, 'agy', 'bin', 'agy.exe')]
    : [path.join(homeDir, '.local', 'bin', 'agy')];
  const inPath = findExecutableInPath(['agy'], { pathEnv, pathextEnv, platform });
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

const CODEX_NATIVE_TARGETS = {
  'win32:x64': { targetTriple: 'x86_64-pc-windows-msvc', pkgName: 'codex-win32-x64', exeName: 'codex.exe' },
  'win32:arm64': { targetTriple: 'aarch64-pc-windows-msvc', pkgName: 'codex-win32-arm64', exeName: 'codex.exe' },
  'darwin:x64': { targetTriple: 'x86_64-apple-darwin', pkgName: 'codex-darwin-x64', exeName: 'codex' },
  'darwin:arm64': { targetTriple: 'aarch64-apple-darwin', pkgName: 'codex-darwin-arm64', exeName: 'codex' },
  'linux:x64': { targetTriple: 'x86_64-unknown-linux-musl', pkgName: 'codex-linux-x64', exeName: 'codex' },
  'linux:arm64': { targetTriple: 'aarch64-unknown-linux-musl', pkgName: 'codex-linux-arm64', exeName: 'codex' }
};

/**
 * Locates the native Codex Rust binary directly so background probes avoid node/cmd wrappers
 * that could spawn without `windowsHide: true` on Windows.
 * @param {{ appData?: string, pathEnv?: string, pathextEnv?: string, platform?: string, arch?: string }} [options]
 * @returns {string|null}
 */
export function resolveCodexNativeBinary({
  appData,
  pathEnv = process.env.PATH,
  pathextEnv = process.env.PATHEXT,
  platform = process.platform,
  arch = process.arch
} = {}) {
  const inPath = findExecutableInPath(['codex'], { pathEnv, pathextEnv, platform });
  if (platform === 'win32' && inPath && /\.exe$/i.test(inPath)) {
    return inPath;
  }

  const target = CODEX_NATIVE_TARGETS[`${platform}:${arch}`];
  if (!target) {
    return null;
  }

  const nodeModulesRoots = [];
  const seenRoots = new Set();
  const addRoot = (rootDir) => {
    if (!rootDir) return;
    const resolved = path.resolve(rootDir);
    const key = platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (!seenRoots.has(key)) {
      seenRoots.add(key);
      nodeModulesRoots.push(resolved);
    }
  };

  if (platform === 'win32') {
    const resolvedAppData = appData ?? process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming');
    addRoot(path.join(resolvedAppData, 'npm', 'node_modules'));
  }

  if (inPath) {
    const binDir = path.dirname(inPath);
    addRoot(path.join(binDir, 'node_modules'));
    addRoot(path.join(binDir, '..', 'lib', 'node_modules'));
  }

  const { targetTriple, pkgName, exeName } = target;
  for (const root of nodeModulesRoots) {
    const candidates = [
      path.join(root, '@openai', 'codex', 'node_modules', '@openai', pkgName, 'vendor', targetTriple, 'bin', exeName),
      path.join(root, '@openai', pkgName, 'vendor', targetTriple, 'bin', exeName),
      path.join(root, '@openai', 'codex', 'vendor', targetTriple, 'bin', exeName)
    ];
    for (const candidate of candidates) {
      if (isExistingFile(candidate)) {
        return candidate;
      }
    }
  }

  return null;
}

/**
 * Resolves the command and argument prefix for launching Codex CLI cleanly.
 * Prefers the native binary directly, falling back to codex.js via Node.js or PATH.
 * @param {{ appData?: string, pathEnv?: string, pathextEnv?: string, platform?: string, arch?: string, execPath?: string }} [options]
 * @returns {{ command: string, argsPrefix: string[] }}
 */
export function resolveCodexLaunch({
  appData,
  pathEnv = process.env.PATH,
  pathextEnv = process.env.PATHEXT,
  platform = process.platform,
  arch = process.arch,
  execPath = process.execPath
} = {}) {
  const nativeBinary = resolveCodexNativeBinary({ appData, pathEnv, pathextEnv, platform, arch });
  if (nativeBinary) {
    return {
      command: nativeBinary,
      argsPrefix: []
    };
  }

  if (platform === 'win32') {
    const resolvedAppData = appData ?? process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming');
    const codexJs = path.join(resolvedAppData, 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    if (isExistingFile(codexJs)) {
      return {
        command: execPath,
        argsPrefix: [codexJs]
      };
    }
    return {
      command: 'cmd.exe',
      argsPrefix: ['/d', '/s', '/c', 'codex']
    };
  }

  return {
    command: findExecutableInPath(['codex'], { pathEnv, pathextEnv, platform }) || 'codex',
    argsPrefix: []
  };
}

/**
 * Returns true if the Codex CLI appears to be installed locally.
 * @returns {boolean}
 */
export function isCodexInstalled() {
  if (resolveCodexNativeBinary()) return true;
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const codexJs = path.join(appData, 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
  if (isExistingFile(codexJs)) return true;
  return Boolean(findExecutableInPath(['codex']));
}
