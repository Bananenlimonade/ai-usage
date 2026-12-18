import { spawn } from 'node:child_process';

/**
 * Builds the platform-specific command and arguments to open a URL or file in the default browser.
 * @param {string} target
 * @param {string} [platform]
 * @returns {{ command: string, args: string[] }}
 */
export function buildOpenBrowserCommand(target, platform = process.platform) {
  if (platform === 'win32') {
    return {
      command: 'cmd.exe',
      args: ['/c', 'start', '', target]
    };
  }
  if (platform === 'darwin') {
    return {
      command: 'open',
      args: [target]
    };
  }
  return {
    command: 'xdg-open',
    args: [target]
  };
}

/**
 * Opens a URL or local file path in the user's default browser without blocking the caller.
 * @param {string} target
 * @param {string} [platform]
 * @returns {import('node:child_process').ChildProcess}
 */
export function openInBrowser(target, platform = process.platform) {
  const { command, args } = buildOpenBrowserCommand(target, platform);
  const child = spawn(command, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: platform === 'win32'
  });
  child.on('error', () => {});
  child.unref();
  return child;
}
