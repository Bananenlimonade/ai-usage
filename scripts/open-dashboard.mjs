import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getDataDir, getProjectRoot } from '../src/cli-resolve.js';
import { runSync } from '../src/sync.js';

const PORT = Number(process.env.PORT) || 4310;
const SERVER_URL = `http://127.0.0.1:${PORT}`;

/**
 * Checks whether the local AI Usage server is currently listening.
 * @returns {Promise<boolean>}
 */
async function isServerRunning() {
  try {
    const res = await fetch(`${SERVER_URL}/api/health`, {
      signal: AbortSignal.timeout(300)
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Opens a URL or local file path in the default Windows browser.
 * @param {string} target
 */
function openInBrowser(target) {
  const child = spawn('cmd.exe', ['/c', 'start', '', target], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true
  });
  child.unref();
}

async function main() {
  if (await isServerRunning()) {
    console.log(`Öffne Live-Dashboard: ${SERVER_URL}`);
    openInBrowser(SERVER_URL);
    return;
  }

  const snapshotJs = path.join(getDataDir(), 'snapshot.js');
  if (!fs.existsSync(snapshotJs)) {
    console.log('Noch kein Snapshot vorhanden – führe ersten Sync aus...');
    await runSync({ quiet: false });
  }

  const indexPath = path.join(getProjectRoot(), 'dashboard', 'index.html');
  console.log(`Öffne statisches Dashboard: ${indexPath}`);
  openInBrowser(indexPath);
}

await main();
