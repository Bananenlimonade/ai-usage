import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildOpenBrowserCommand } from '../src/open-url.js';
import {
  buildMacLaunchAgentPlist,
  removeCrontabEntry,
  upsertCrontabEntry
} from '../scripts/task-setup.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

/**
 * Finds a working Python 3 executable on the current host, skipping unusable aliases.
 * @returns {string|null}
 */
function findWorkingPython3() {
  for (const candidate of ['python3', 'python']) {
    try {
      const out = execFileSync(candidate, ['--version'], {
        encoding: 'utf8',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      if (/Python\s+3\./i.test(out)) {
        return candidate;
      }
    } catch {
      // Ignore missing executable or Windows Store alias stub
    }
  }
  return null;
}

test('buildOpenBrowserCommand selects platform-appropriate browser launcher', () => {
  assert.deepEqual(
    buildOpenBrowserCommand('http://127.0.0.1:4310', 'win32'),
    { command: 'cmd.exe', args: ['/c', 'start', '', 'http://127.0.0.1:4310'] }
  );

  assert.deepEqual(
    buildOpenBrowserCommand('http://127.0.0.1:4310', 'darwin'),
    { command: 'open', args: ['http://127.0.0.1:4310'] }
  );

  assert.deepEqual(
    buildOpenBrowserCommand('/tmp/dashboard/index.html', 'linux'),
    { command: 'xdg-open', args: ['/tmp/dashboard/index.html'] }
  );
});

test('buildMacLaunchAgentPlist generates valid plist XML with interval, --quiet, and escaping', () => {
  const plist = buildMacLaunchAgentPlist({
    label: 'com.ai-usage.sync',
    nodePath: '/usr/local/bin/node',
    syncScript: '/Users/dev/O&M <apps>/src/sync.js',
    projectRoot: '/Users/dev/O&M <apps>/"quoted"\'proj\'',
    minutes: 10
  });

  assert.ok(plist.includes('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(plist.includes('<key>Label</key>'));
  assert.ok(plist.includes('<string>com.ai-usage.sync</string>'));
  assert.ok(plist.includes('<string>/usr/local/bin/node</string>'));
  assert.ok(plist.includes('<string>/Users/dev/O&amp;M &lt;apps&gt;/src/sync.js</string>'));
  assert.ok(plist.includes('<string>--quiet</string>'));
  assert.ok(plist.includes('<key>WorkingDirectory</key>'));
  assert.ok(
    plist.includes('<string>/Users/dev/O&amp;M &lt;apps&gt;/&quot;quoted&quot;&apos;proj&apos;</string>')
  );
  assert.ok(plist.includes('<key>StartInterval</key>'));
  assert.ok(plist.includes('<integer>600</integer>'));
  assert.ok(plist.includes('<key>RunAtLoad</key>'));
  assert.ok(plist.includes('<true/>'));
});

test('upsertCrontabEntry handles fresh install, interval updates, and preserves unrelated entries', () => {
  const opts = {
    nodePath: '/usr/bin/node',
    syncScript: '/opt/ai-usage/src/sync.js'
  };

  const fresh = upsertCrontabEntry('', { ...opts, minutes: 5 });
  assert.equal(
    fresh,
    '*/5 * * * * "/usr/bin/node" "/opt/ai-usage/src/sync.js" --quiet # ai-usage-dashboard-sync\n'
  );

  const everyMinute = upsertCrontabEntry('', { ...opts, minutes: 1 });
  assert.equal(
    everyMinute,
    '* * * * * "/usr/bin/node" "/opt/ai-usage/src/sync.js" --quiet # ai-usage-dashboard-sync\n'
  );

  const existing = [
    '# existing user jobs',
    '0 3 * * * /usr/local/bin/backup.sh',
    '*/5 * * * * "/usr/bin/node" "/opt/ai-usage/src/sync.js" --quiet # ai-usage-dashboard-sync',
    '30 * * * * /usr/local/bin/other-task'
  ].join('\n');

  const updated = upsertCrontabEntry(existing, { ...opts, minutes: 15 });
  assert.equal(
    updated,
    [
      '# existing user jobs',
      '0 3 * * * /usr/local/bin/backup.sh',
      '*/15 * * * * "/usr/bin/node" "/opt/ai-usage/src/sync.js" --quiet # ai-usage-dashboard-sync',
      '30 * * * * /usr/local/bin/other-task',
      ''
    ].join('\n')
  );
});

test('removeCrontabEntry cleanly removes only managed entries and preserves unrelated entries', () => {
  const withOther = [
    '0 3 * * * /usr/local/bin/backup.sh',
    '*/15 * * * * "/usr/bin/node" "/opt/ai-usage/src/sync.js" --quiet # ai-usage-dashboard-sync',
    '30 * * * * /usr/local/bin/other-task'
  ].join('\n');

  assert.equal(
    removeCrontabEntry(withOther),
    ['0 3 * * * /usr/local/bin/backup.sh', '30 * * * * /usr/local/bin/other-task', ''].join('\n')
  );

  const onlyManaged =
    '*/5 * * * * "/usr/bin/node" "/opt/ai-usage/src/sync.js" --quiet # ai-usage-dashboard-sync\n';
  assert.equal(removeCrontabEntry(onlyManaged), '');
  assert.equal(removeCrontabEntry(''), '');
});

test('scripts/claude-usage-pty.py has valid Python 3 syntax and required PTY tokens', () => {
  const pyScript = path.join(PROJECT_ROOT, 'scripts', 'claude-usage-pty.py');
  const source = fs.readFileSync(pyScript, 'utf8');

  for (const token of ['pty', '/usage', '/model', 'TIOCSWINSZ']) {
    assert.ok(source.includes(token), `Expected token ${token} in claude-usage-pty.py`);
  }

  const pythonCmd = findWorkingPython3();
  if (pythonCmd) {
    const tmpPrefix = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-usage-pycache-'));
    try {
      execFileSync(pythonCmd, ['-m', 'py_compile', pyScript], {
        encoding: 'utf8',
        windowsHide: true,
        env: { ...process.env, PYTHONPYCACHEPREFIX: tmpPrefix }
      });
    } finally {
      fs.rmSync(tmpPrefix, { recursive: true, force: true });
    }
  }
});

test('Windows ConPTY probe scripts use hidden window, Job Object containment, and cached DLL compilation', () => {
  const ps1Path = path.join(PROJECT_ROOT, 'scripts', 'claude-usage-pty.ps1');
  const collectorPath = path.join(PROJECT_ROOT, 'src', 'collectors', 'claude.js');

  const ps1 = fs.readFileSync(ps1Path, 'utf8');
  const collector = fs.readFileSync(collectorPath, 'utf8');

  for (const token of [
    'STARTF_USESHOWWINDOW',
    'SW_HIDE',
    'JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE',
    'AssignProcessToJobObject',
    'OutputAssembly'
  ]) {
    assert.ok(ps1.includes(token), `Expected token ${token} in claude-usage-pty.ps1`);
  }
  assert.doesNotMatch(ps1, /CREATE_NO_WINDOW/);

  assert.match(collector, /'-WindowStyle',\s*'Hidden'/);
});

test('claude-usage-pty.ps1 compiles cleanly, caches its helper DLL, and exposes StripAnsi', { skip: process.platform !== 'win32' }, () => {
  const ps1Path = path.join(PROJECT_ROOT, 'scripts', 'claude-usage-pty.ps1');
  const ps1Literal = ps1Path.replace(/'/g, "''");
  const tmpTempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-usage-pty-dll-'));

  const runDotSource = () => {
    const script = `
$ErrorActionPreference = 'Stop'
. '${ps1Literal}'
[ClaudeUsagePty]::StripAnsi([char]0x1b + '[32m50% used' + [char]0x1b + '[0m')
`;
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    return execFileSync(
      'powershell.exe',
      ['-NoProfile', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
      {
        encoding: 'utf8',
        windowsHide: true,
        env: { ...process.env, TMP: tmpTempDir, TEMP: tmpTempDir }
      }
    ).trim();
  };

  try {
    const firstOut = runDotSource();
    assert.equal(firstOut, '50% used');

    const dllsAfterFirst = fs.readdirSync(tmpTempDir).filter((f) => /^ai-usage-claude-pty-[a-f0-9]+\.dll$/i.test(f));
    assert.equal(dllsAfterFirst.length, 1);
    const dllPath = path.join(tmpTempDir, dllsAfterFirst[0]);
    const firstMtimeMs = fs.statSync(dllPath).mtimeMs;

    const secondOut = runDotSource();
    assert.equal(secondOut, '50% used');

    const dllsAfterSecond = fs.readdirSync(tmpTempDir).filter((f) => /^ai-usage-claude-pty-[a-f0-9]+\.dll$/i.test(f));
    assert.deepEqual(dllsAfterSecond, dllsAfterFirst);
    assert.equal(fs.statSync(dllPath).mtimeMs, firstMtimeMs);
  } finally {
    fs.rmSync(tmpTempDir, { recursive: true, force: true });
  }
});
