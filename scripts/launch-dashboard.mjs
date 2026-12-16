import { spawn } from 'node:child_process';
import path from 'node:path';
import { getProjectRoot } from '../src/cli-resolve.js';

const PORT = Number(process.env.PORT) || 4310;
const DASH_URL = `http://127.0.0.1:${PORT}`;
const HEALTH_URL = `${DASH_URL}/api/health`;

/**
 * Checks whether the local AI Usage HTTP server is responding.
 * @returns {Promise<boolean>}
 */
async function isServerUp() {
  try {
    const res = await fetch(HEALTH_URL, { signal: AbortSignal.timeout(400) });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Opens the dashboard URL in the user's default Windows browser.
 */
function openBrowser() {
  const child = spawn('cmd.exe', ['/c', 'start', '', DASH_URL], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true
  });
  child.unref();
}

async function main() {
  if (!(await isServerUp())) {
    const projectRoot = getProjectRoot();
    const serverScript = path.join(projectRoot, 'src', 'server.js');
    const child = spawn(process.execPath, [serverScript], {
      cwd: projectRoot,
      env: process.env,
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    });
    child.unref();

    for (let i = 0; i < 30; i++) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      if (await isServerUp()) {
        break;
      }
    }
  }

  if (process.env.AI_USAGE_NO_BROWSER !== '1') {
    openBrowser();
  }
}

await main();
