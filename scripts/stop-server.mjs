import fs from 'node:fs';
import path from 'node:path';
import { getDataDir } from '../src/cli-resolve.js';

const PORT = Number(process.env.PORT) || 4310;
const HEALTH_URL = `http://127.0.0.1:${PORT}/api/health`;
const pidPath = path.join(getDataDir(), 'server.pid');

/**
 * Queries `/api/health` for the running server's PID.
 * @returns {Promise<number|null>}
 */
async function readPidFromHealth() {
  try {
    const res = await fetch(HEALTH_URL, { signal: AbortSignal.timeout(400) });
    if (!res.ok) return null;
    const data = await res.json();
    const pid = Number(data?.pid);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

/**
 * Reads the persisted PID from `data/server.pid` if valid.
 * @returns {number|null}
 */
function readPidFromFile() {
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
 * Removes `data/server.pid` if present.
 */
function removePidFile() {
  try {
    if (fs.existsSync(pidPath)) {
      fs.unlinkSync(pidPath);
    }
  } catch { /* ignore */ }
}

async function main() {
  const pid = (await readPidFromHealth()) ?? readPidFromFile();
  if (!pid) {
    removePidFile();
    console.log('Kein laufender AI Usage Server gefunden.');
    return;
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

  removePidFile();
  if (wasAlive) {
    console.log(`AI Usage Server (PID ${pid}) beendet.`);
  } else {
    console.log(`Veraltete server.pid (PID ${pid}) bereinigt – Server lief nicht mehr.`);
  }
}

await main();
