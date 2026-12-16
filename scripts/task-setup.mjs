import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { getProjectRoot } from '../src/cli-resolve.js';

const TASK_NAME = 'AI-Usage-Dashboard-Sync';

/**
 * Parses --minutes N from CLI args (default 5).
 * @param {string[]} args
 * @returns {number}
 */
function parseMinutes(args) {
  const idx = args.indexOf('--minutes');
  if (idx === -1) return 5;
  const val = Number(args[idx + 1]);
  if (!Number.isInteger(val) || val < 1 || val > 1439) {
    throw new Error('--minutes muss eine ganze Zahl zwischen 1 und 1439 sein.');
  }
  return val;
}

function installTask(minutes) {
  const vbsPath = path.join(getProjectRoot(), 'scripts', 'run-sync-hidden.vbs');
  const tr = `wscript.exe "${vbsPath}"`;
  const output = execFileSync(
    'schtasks.exe',
    ['/Create', '/F', '/SC', 'MINUTE', '/MO', String(minutes), '/TN', TASK_NAME, '/TR', tr],
    { encoding: 'utf8', windowsHide: true }
  );
  console.log(output.trim());
  console.log(`Task "${TASK_NAME}" installiert (alle ${minutes} Minuten, versteckt via wscript.exe).`);
}

function queryTask() {
  try {
    const output = execFileSync(
      'schtasks.exe',
      ['/Query', '/TN', TASK_NAME, '/V', '/FO', 'LIST'],
      { encoding: 'utf8', windowsHide: true }
    );
    console.log(output.trim());
  } catch (err) {
    const msg = err?.stderr || err?.stdout || err?.message || '';
    console.log(`Task "${TASK_NAME}" ist nicht installiert oder nicht abfragbar.\n${msg}`.trim());
    process.exitCode = 1;
  }
}

function removeTask() {
  try {
    const output = execFileSync(
      'schtasks.exe',
      ['/Delete', '/F', '/TN', TASK_NAME],
      { encoding: 'utf8', windowsHide: true }
    );
    console.log(output.trim());
  } catch (err) {
    const msg = err?.stderr || err?.stdout || err?.message || '';
    console.error(`Konnte Task "${TASK_NAME}" nicht entfernen:\n${msg}`.trim());
    process.exitCode = 1;
  }
}

const args = process.argv.slice(2);
const action = args[0] || 'status';

if (action === 'install') {
  installTask(parseMinutes(args));
} else if (action === 'remove') {
  removeTask();
} else if (action === 'status') {
  queryTask();
} else {
  console.error('Verwendung: node scripts/task-setup.mjs <install|status|remove> [--minutes 5]');
  process.exitCode = 1;
}
