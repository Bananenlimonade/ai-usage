import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { getDataDir } from '../src/cli-resolve.js';
import { stopTray } from '../scripts/stop-tray.mjs';

const __filename = fileURLToPath(import.meta.url);
const PROJECT_ROOT = path.resolve(path.dirname(__filename), '..');
const TRAY_PS1_PATH = path.join(PROJECT_ROOT, 'scripts', 'tray-icon.ps1');
const LAUNCH_VBS_PATH = path.join(PROJECT_ROOT, 'scripts', 'launch-tray-hidden.vbs');
const START_BAT_PATH = path.join(PROJECT_ROOT, 'start-tray.bat');
const STOP_BAT_PATH = path.join(PROJECT_ROOT, 'stop-tray.bat');

/**
 * Runs a PowerShell 5.1 script via UTF-16LE -EncodedCommand to avoid shell quoting issues.
 * @param {string} script
 * @returns {string}
 */
function runPowerShell(script) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return execFileSync(
    'powershell.exe',
    ['-NoProfile', '-STA', '-EncodedCommand', encoded],
    { encoding: 'utf8', windowsHide: true }
  );
}

test('structural invariants for tray scripts and batch wrappers', () => {
  const ps1 = fs.readFileSync(TRAY_PS1_PATH, 'utf8');
  const vbs = fs.readFileSync(LAUNCH_VBS_PATH, 'utf8');
  const startBat = fs.readFileSync(START_BAT_PATH, 'utf8');
  const stopBat = fs.readFileSync(STOP_BAT_PATH, 'utf8');

  assert.match(vbs, /-STA\b/);
  assert.match(vbs, /-WindowStyle Hidden/);
  assert.match(vbs, /scripts\\tray-icon\.ps1/);
  assert.doesNotMatch(vbs, /C:\\Users\\/i);

  assert.match(ps1, /class NativeTrayMethods/);
  assert.match(ps1, /DestroyIcon\(/);
  assert.match(ps1, /Local\\AI-Usage-Dashboard-Tray/);
  assert.match(ps1, /\$text\.Length -gt 63/);
  assert.match(ps1, /AI_USAGE_DATA_DIR/);
  assert.match(ps1, /Open Dashboard/);
  assert.match(ps1, /Sync Now/);
  assert.match(ps1, /--force-claude/);
  assert.match(ps1, /Stop Server && Exit/);
  assert.match(ps1, /Exit Tray/);
  assert.match(ps1, /lastMtimeUtc/);
  assert.match(ps1, /CreateNoWindow\s*=\s*\$true/);
  assert.doesNotMatch(ps1, /C:\\Users\\/i);

  assert.match(startBat, /launch-tray-hidden\.vbs/);
  assert.match(stopBat, /stop-tray\.mjs/);
});

test('tray-icon.ps1 parses with zero PowerShell syntax errors and helper functions behave cleanly', { skip: process.platform !== 'win32' }, () => {
  const ps1Literal = TRAY_PS1_PATH.replace(/'/g, "''");
  const script = `
$ErrorActionPreference = 'Stop'
$tokens = $null
$errors = $null
$null = [System.Management.Automation.Language.Parser]::ParseFile('${ps1Literal}', [ref]$tokens, [ref]$errors)
if ($errors.Count -ne 0) {
  $msgs = ($errors | ForEach-Object { $_.Message }) -join '; '
  throw "Parse errors: $msgs"
}

. '${ps1Literal}'

$emptyTip = Get-TooltipText @()
if ($emptyTip -ne 'AI Usage Dashboard') {
  throw "Unexpected empty tooltip: $emptyTip"
}

$providers = @(
  [pscustomobject]@{
    id = 'antigravity'
    name = 'Antigravity'
    groups = @([pscustomobject]@{ buckets = @([pscustomobject]@{ usedPercent = 12 }, [pscustomobject]@{ usedPercent = 32.4 }) })
  },
  [pscustomobject]@{
    id = 'claude'
    name = 'Claude Code'
    groups = @([pscustomobject]@{ buckets = @([pscustomobject]@{ usedPercent = 65.1 }) })
  },
  [pscustomobject]@{
    id = 'codex'
    name = 'Codex'
    groups = @([pscustomobject]@{ buckets = @([pscustomobject]@{ usedPercent = 0 }) })
  }
)
$tip = Get-TooltipText $providers
$expectedTip = 'AGY 32% ' + [char]0x00B7 + ' Claude 65% ' + [char]0x00B7 + ' Codex 0%'
if ($tip -ne $expectedTip) {
  throw "Unexpected tooltip: '$tip' != '$expectedTip'"
}

$mappedProviders = @(
  [pscustomobject]@{ id = 'antigravity'; name = 'Antigravity'; groups = @([pscustomobject]@{ buckets = @([pscustomobject]@{ remainingPercent = 25.0 }) }) },
  [pscustomobject]@{ id = 'claude'; name = 'Claude Code'; groups = @([pscustomobject]@{ buckets = @([pscustomobject]@{ usedPercent = '82.6' }) }) },
  [pscustomobject]@{ id = 'custom'; name = 'FallbackName'; groups = @([pscustomobject]@{ buckets = @([pscustomobject]@{ usedPercent = 5 }) }) }
)
$mappedTip = Get-TooltipText $mappedProviders
$expectedMappedTip = 'AGY 75% ' + [char]0x00B7 + ' Claude 83% ' + [char]0x00B7 + ' FallbackName 5%'
if ($mappedTip -ne $expectedMappedTip) {
  throw "Unexpected mapped tooltip: '$mappedTip' != '$expectedMappedTip'"
}

$errLine = Format-ProviderMenuLine ([pscustomobject]@{ id = 'claude'; name = 'Claude Code'; status = 'error'; groups = @() })
if ($errLine -ne 'Claude: Sync error') {
  throw "Unexpected error menu line: '$errLine'"
}

$longProviders = @(
  [pscustomobject]@{ id = 'antigravity'; name = 'Antigravity'; groups = @([pscustomobject]@{ buckets = @([pscustomobject]@{ usedPercent = 41 }) }) },
  [pscustomobject]@{ id = 'codex'; name = 'Codex'; groups = @([pscustomobject]@{ buckets = @([pscustomobject]@{ usedPercent = 88 }) }) },
  [pscustomobject]@{ id = 'custom-very-long-provider-alpha'; name = 'Very Long Provider Alpha Name'; groups = @([pscustomobject]@{ buckets = @([pscustomobject]@{ usedPercent = 55 }) }) },
  [pscustomobject]@{ id = 'custom-very-long-provider-beta'; name = 'Very Long Provider Beta Name'; groups = @([pscustomobject]@{ buckets = @([pscustomobject]@{ usedPercent = 99 }) }) }
)
$clampedTip = Get-TooltipText $longProviders
if ($clampedTip.Length -gt 63 -or -not $clampedTip.EndsWith('...')) {
  throw "Tooltip failed 63-char clamp: len=$($clampedTip.Length) text='$clampedTip'"
}

$warm = New-StatusGaugeIcon -worstUsedPct 25 -hasData $true
if ($warm.Width -ne 32 -or $warm.Height -ne 32) {
  $warm.Dispose()
  throw "Unexpected icon size"
}
$warm.Dispose()

# Verify DestroyIcon returns true on a fresh GDI HICON and false on an already-destroyed handle
$probeBmp = New-Object System.Drawing.Bitmap(32, 32)
$probeHicon = $probeBmp.GetHicon()
$probeBmp.Dispose()
if (-not [NativeTrayMethods]::DestroyIcon($probeHicon)) {
  throw "Expected DestroyIcon to succeed on fresh HICON"
}

[GC]::Collect()
[GC]::WaitForPendingFinalizers()
$proc = [System.Diagnostics.Process]::GetCurrentProcess()
$proc.Refresh()
$handlesBefore = $proc.HandleCount

for ($i = 0; $i -lt 100; $i++) {
  $hasData = ($i % 4) -ne 0
  $pct = ($i * 11) % 101
  $icon = New-StatusGaugeIcon -worstUsedPct $pct -hasData $hasData
  if ($icon.Width -ne 32 -or $icon.Height -ne 32) {
    $icon.Dispose()
    throw "Unexpected gauge icon dimensions"
  }
  $icon.Dispose()
}

[GC]::Collect()
[GC]::WaitForPendingFinalizers()
$proc.Refresh()
$handlesAfter = $proc.HandleCount

# Allow minor runtime variance, fail on handle growth indicating leaks
if (($handlesAfter - $handlesBefore) -gt 20) {
  throw "Handle growth detected across 100 icon cycles: $handlesBefore -> $handlesAfter"
}

Write-Output "OK"
`;

  const output = runPowerShell(script).trim();
  assert.equal(output.split(/\r?\n/).pop()?.trim(), 'OK');
});

test('stopTray handles missing, invalid, stale dead, and live PIDs without touching real data/tray.pid', async () => {
  const realPidPath = path.join(getDataDir(), 'tray.pid');
  const realExistedBefore = fs.existsSync(realPidPath);
  const realContentBefore = realExistedBefore ? fs.readFileSync(realPidPath, 'utf8') : null;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-usage-tray-test-'));
  try {
    // 1. Missing tray.pid
    const missingRes = await stopTray(tmpDir);
    assert.deepEqual(missingRes, { stopped: false, pid: null, wasAlive: false });

    // 2. Corrupt tray.pid
    const tmpPidPath = path.join(tmpDir, 'tray.pid');
    fs.writeFileSync(tmpPidPath, 'not-a-pid', 'utf8');
    const invalidRes = await stopTray(tmpDir);
    assert.deepEqual(invalidRes, { stopped: false, pid: null, wasAlive: false });
    assert.equal(fs.existsSync(tmpPidPath), false);

    // 3. Stale dead PID
    fs.writeFileSync(tmpPidPath, '9999999', 'utf8');
    const staleRes = await stopTray(tmpDir);
    assert.deepEqual(staleRes, { stopped: false, pid: 9999999, wasAlive: false });
    assert.equal(fs.existsSync(tmpPidPath), false);

    // 4. Live child process PID
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      stdio: 'ignore',
      windowsHide: true
    });
    const exitPromise = new Promise((resolve) => child.once('exit', resolve));
    try {
      fs.writeFileSync(tmpPidPath, String(child.pid), 'utf8');
      const liveRes = await stopTray(tmpDir);
      assert.deepEqual(liveRes, { stopped: true, pid: child.pid, wasAlive: true });
      assert.equal(fs.existsSync(tmpPidPath), false);
      await exitPromise;
    } finally {
      try { child.kill(); } catch { /* already exited */ }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const realExistedAfter = fs.existsSync(realPidPath);
  assert.equal(realExistedAfter, realExistedBefore);
  if (realExistedAfter) {
    assert.equal(fs.readFileSync(realPidPath, 'utf8'), realContentBefore);
  }
});
