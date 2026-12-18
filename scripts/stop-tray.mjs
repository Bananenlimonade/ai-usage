import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { getDataDir } from '../src/cli-resolve.js';

/**
 * Reads the persisted PID from `tray.pid` if valid.
 * @param {string} pidPath
 * @returns {number|null}
 */
function readPidFromFile(pidPath) {
  try {
    if (!fs.existsSync(pidPath)) return null;
    const raw = fs.readFileSync(pidPath, 'utf8').trim();
    const pid = Number(raw);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

/**
 * Removes `tray.pid` if present.
 * @param {string} pidPath
 */
function removePidFile(pidPath) {
  try {
    if (fs.existsSync(pidPath)) {
      fs.unlinkSync(pidPath);
    }
  } catch { /* ignore */ }
}

/**
 * Stops the running Windows tray companion process tracked in `tray.pid` and removes the PID file.
 * @param {string} [dataDir]
 * @returns {Promise<{ stopped: boolean, pid: number|null, wasAlive: boolean }>}
 */
export async function stopTray(dataDir = getDataDir()) {
  const pidPath = path.join(dataDir, 'tray.pid');
  const pid = readPidFromFile(pidPath);
  if (!pid) {
    removePidFile(pidPath);
    return { stopped: false, pid: null, wasAlive: false };
  }

  let wasAlive = true;
  try {
    process.kill(pid);
  } catch (err) {
    if (err?.code === 'ESRCH') {
      wasAlive = false;
    } else {
      throw err;
    }
  }

  removePidFile(pidPath);
  return { stopped: wasAlive, pid, wasAlive };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const result = await stopTray();
  if (!result.pid) {
    console.log('Kein laufendes AI Usage Tray gefunden.');
  } else if (result.wasAlive) {
    console.log(`AI Usage Tray (PID ${result.pid}) beendet.`);
  } else {
    console.log(`Veraltete tray.pid (PID ${result.pid}) bereinigt – Tray lief nicht mehr.`);
  }
}
