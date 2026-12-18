import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  findExecutableInPath,
  resolveCodexLaunch,
  resolveCodexNativeBinary
} from '../src/cli-resolve.js';
import { collectAntigravity } from '../src/collectors/antigravity.js';
import { collectClaude } from '../src/collectors/claude.js';
import { loadConfig, normalizeProviderMode, normalizeProviderOrder, resolveProviderEnabled, saveConfig, sortByProviderOrder } from '../src/config.js';
import { createNotInstalledResult, getProviderPlugins } from '../src/providers/registry.js';
import { createProviderResult } from '../src/schema.js';
import { createServer } from '../src/server.js';
import { runSync } from '../src/sync.js';

function createMockPlugins({ installedMap = {}, collectMap = {} } = {}) {
  return [
    {
      id: 'antigravity',
      name: 'Antigravity',
      subtitle: 'Google AI',
      cliName: 'agy',
      webLink: { href: 'https://antigravity.example', label: 'Antigravity' },
      detectInstalled: () => Boolean(installedMap.antigravity),
      collect: collectMap.antigravity || (() => createProviderResult({
        id: 'antigravity',
        name: 'Antigravity',
        subtitle: 'Google AI Pro',
        status: 'ok',
        planTier: 'Google AI Pro',
        groups: []
      }))
    },
    {
      id: 'codex',
      name: 'Codex',
      subtitle: 'OpenAI',
      cliName: 'codex',
      webLink: { href: 'https://codex.example', label: 'Codex' },
      detectInstalled: () => Boolean(installedMap.codex),
      collect: collectMap.codex || (() => createProviderResult({
        id: 'codex',
        name: 'Codex',
        subtitle: 'OpenAI · Free',
        status: 'ok',
        planTier: 'Free',
        groups: []
      }))
    }
  ];
}

test('findExecutableInPath locates executables across PATH and skips missing binaries', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-usage-path-'));
  try {
    const winExe = path.join(tmpDir, 'mycli.exe');
    const posixBin = path.join(tmpDir, 'posixcli');
    fs.writeFileSync(winExe, 'stub', 'utf8');
    fs.writeFileSync(posixBin, 'stub', 'utf8');

    assert.equal(
      findExecutableInPath(['mycli'], {
        pathEnv: tmpDir,
        pathextEnv: '.EXE;.CMD',
        platform: 'win32'
      }),
      winExe
    );
    assert.equal(
      findExecutableInPath(['posixcli'], {
        pathEnv: tmpDir,
        platform: 'linux'
      }),
      posixBin
    );
    assert.equal(
      findExecutableInPath(['nonexistent-bin'], {
        pathEnv: tmpDir,
        pathextEnv: '.EXE;.CMD',
        platform: 'win32'
      }),
      null
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('resolveCodexNativeBinary and resolveCodexLaunch prefer direct native executable before codex.js or cmd.exe', () => {
  const baseTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-usage-codex-resolve-'));
  try {
    // 1. Nested @openai/codex/node_modules/@openai/codex-win32-x64 layout
    const nestedAppData = path.join(baseTmp, 'case1-appdata');
    const nestedExe = path.join(
      nestedAppData,
      'npm', 'node_modules', '@openai', 'codex', 'node_modules', '@openai',
      'codex-win32-x64', 'vendor', 'x86_64-pc-windows-msvc', 'bin', 'codex.exe'
    );
    const nestedJs = path.join(nestedAppData, 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    fs.mkdirSync(path.dirname(nestedExe), { recursive: true });
    fs.mkdirSync(path.dirname(nestedJs), { recursive: true });
    fs.writeFileSync(nestedExe, 'stub', 'utf8');
    fs.writeFileSync(nestedJs, 'stub', 'utf8');

    assert.equal(
      resolveCodexNativeBinary({ appData: nestedAppData, pathEnv: '', platform: 'win32', arch: 'x64' }),
      nestedExe
    );
    assert.deepEqual(
      resolveCodexLaunch({ appData: nestedAppData, pathEnv: '', platform: 'win32', arch: 'x64', execPath: 'node.exe' }),
      { command: nestedExe, argsPrefix: [] }
    );

    // 2. Hoisted @openai/codex-win32-x64 layout
    const hoistedAppData = path.join(baseTmp, 'case2-appdata');
    const hoistedExe = path.join(
      hoistedAppData,
      'npm', 'node_modules', '@openai', 'codex-win32-x64', 'vendor', 'x86_64-pc-windows-msvc', 'bin', 'codex.exe'
    );
    fs.mkdirSync(path.dirname(hoistedExe), { recursive: true });
    fs.writeFileSync(hoistedExe, 'stub', 'utf8');

    assert.equal(
      resolveCodexNativeBinary({ appData: hoistedAppData, pathEnv: '', platform: 'win32', arch: 'x64' }),
      hoistedExe
    );
    assert.deepEqual(
      resolveCodexLaunch({ appData: hoistedAppData, pathEnv: '', platform: 'win32', arch: 'x64', execPath: 'node.exe' }),
      { command: hoistedExe, argsPrefix: [] }
    );

    // 3. Custom PATH directory with codex.cmd + sibling node_modules native binary
    const emptyAppData = path.join(baseTmp, 'case3-empty-appdata');
    const pathBinDir = path.join(baseTmp, 'case3-pathbin');
    const pathCmd = path.join(pathBinDir, 'codex.cmd');
    const pathNativeExe = path.join(
      pathBinDir,
      'node_modules', '@openai', 'codex', 'node_modules', '@openai',
      'codex-win32-x64', 'vendor', 'x86_64-pc-windows-msvc', 'bin', 'codex.exe'
    );
    fs.mkdirSync(pathBinDir, { recursive: true });
    fs.mkdirSync(path.dirname(pathNativeExe), { recursive: true });
    fs.writeFileSync(pathCmd, '@echo off', 'utf8');
    fs.writeFileSync(pathNativeExe, 'stub', 'utf8');

    assert.deepEqual(
      resolveCodexLaunch({
        appData: emptyAppData,
        pathEnv: pathBinDir,
        pathextEnv: '.COM;.EXE;.BAT;.CMD',
        platform: 'win32',
        arch: 'x64',
        execPath: 'node.exe'
      }),
      { command: pathNativeExe, argsPrefix: [] }
    );

    // 4. Fallback to node + codex.js when no native binary exists, and cmd.exe when neither exists
    const jsOnlyAppData = path.join(baseTmp, 'case4-jsonly-appdata');
    const fallbackJs = path.join(jsOnlyAppData, 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    fs.mkdirSync(path.dirname(fallbackJs), { recursive: true });
    fs.writeFileSync(fallbackJs, 'stub', 'utf8');

    assert.deepEqual(
      resolveCodexLaunch({ appData: jsOnlyAppData, pathEnv: '', platform: 'win32', arch: 'x64', execPath: 'C:\\node\\node.exe' }),
      { command: 'C:\\node\\node.exe', argsPrefix: [fallbackJs] }
    );
    assert.deepEqual(
      resolveCodexLaunch({ appData: emptyAppData, pathEnv: '', platform: 'win32', arch: 'x64', execPath: 'C:\\node\\node.exe' }),
      { command: 'cmd.exe', argsPrefix: ['/d', '/s', '/c', 'codex'] }
    );
  } finally {
    fs.rmSync(baseTmp, { recursive: true, force: true });
  }
});

test('config helpers normalize modes, filter unknown IDs, and persist data/config.json', () => {
  assert.equal(normalizeProviderMode('auto'), 'enabled');
  assert.equal(normalizeProviderMode('ENABLED'), 'enabled');
  assert.equal(normalizeProviderMode(true), 'enabled');
  assert.equal(normalizeProviderMode(false), 'disabled');
  assert.equal(normalizeProviderMode('off'), 'disabled');
  assert.equal(normalizeProviderMode('disabled'), 'disabled');
  assert.equal(normalizeProviderMode('bogus'), 'enabled');

  assert.equal(resolveProviderEnabled('enabled', false), true);
  assert.equal(resolveProviderEnabled('auto', false), true);
  assert.equal(resolveProviderEnabled('disabled', true), false);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-usage-cfg-'));
  try {
    const known = ['antigravity', 'codex', 'claude'];
    const initial = loadConfig(tmpDir, known);
    assert.deepEqual(initial, {
      version: 1,
      providerOrder: ['antigravity', 'codex', 'claude'],
      providers: { antigravity: 'enabled', codex: 'enabled', claude: 'enabled' }
    });

    // Legacy 'auto' entries in existing config.json upgrade seamlessly to 'enabled'
    fs.writeFileSync(
      path.join(tmpDir, 'config.json'),
      JSON.stringify({ version: 1, providers: { antigravity: 'auto', codex: 'disabled' } }),
      'utf8'
    );
    const upgraded = loadConfig(tmpDir, known);
    assert.deepEqual(upgraded.providers, {
      antigravity: 'enabled',
      codex: 'disabled',
      claude: 'enabled'
    });
    fs.unlinkSync(path.join(tmpDir, 'config.json'));

    assert.deepEqual(
      normalizeProviderOrder(['claude', 'claude', 'unknown', 'antigravity'], known),
      ['claude', 'antigravity', 'codex']
    );

    const sortedItems = sortByProviderOrder(
      [{ id: 'antigravity' }, { id: 'codex' }, { id: 'claude' }],
      ['codex', 'claude', 'antigravity']
    );
    assert.deepEqual(sortedItems.map((i) => i.id), ['codex', 'claude', 'antigravity']);

    const saved = saveConfig({
      providerOrder: ['claude', 'antigravity', 'bogus', 'antigravity'],
      providers: {
        codex: 'disabled',
        claude: true,
        unknown_plugin: 'enabled'
      }
    }, tmpDir, known);

    assert.deepEqual(saved, {
      version: 1,
      providerOrder: ['claude', 'antigravity', 'codex'],
      providers: { antigravity: 'enabled', codex: 'disabled', claude: 'enabled' }
    });

    const reloaded = loadConfig(tmpDir, known);
    assert.deepEqual(reloaded, saved);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('collectClaude and registry helpers report not_installed cleanly when CLI is missing', async () => {
  const res = await collectClaude({ isInstalled: () => false });
  assert.equal(res.status, 'not_installed');
  assert.equal(res.planTier, null);
  assert.match(res.statusMessage, /CLI "claude" nicht gefunden/);

  const plugin = getProviderPlugins()[0];
  const missing = createNotInstalledResult(plugin);
  assert.equal(missing.status, 'not_installed');
  assert.equal(missing.meta.installed, false);
  assert.equal(typeof collectAntigravity, 'function');
});

test('runSync shows all enabled providers by default, honors disabled mode, and avoids sync.log error spam', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-usage-sync-'));
  try {
    let codexCollectCalls = 0;
    const plugins = createMockPlugins({
      installedMap: { antigravity: true, codex: false },
      collectMap: {
        codex: () => {
          codexCollectCalls++;
          return createProviderResult({ id: 'codex', name: 'Codex', status: 'ok', groups: [] });
        }
      }
    });

    // 1. Default enabled shows both installed antigravity and uninstalled codex (not_installed)
    const defaultSnap = await runSync({ dataDir: tmpDir, quiet: false, plugins });
    assert.deepEqual(defaultSnap.providers.map((p) => [p.id, p.status]), [
      ['antigravity', 'ok'],
      ['codex', 'not_installed']
    ]);
    assert.equal(codexCollectCalls, 0);
    assert.equal(fs.existsSync(path.join(tmpDir, 'sync.log')), false);

    // 2. Disabling codex hides it cleanly
    saveConfig({ providers: { codex: 'disabled' } }, tmpDir, ['antigravity', 'codex']);
    const hiddenSnap = await runSync({ dataDir: tmpDir, quiet: false, plugins });
    assert.equal(hiddenSnap.providers.map((p) => p.id).join(','), 'antigravity');

    // 3. Disabling antigravity + enabling missing codex shows only not_installed codex
    saveConfig({ providers: { antigravity: 'disabled', codex: 'enabled' } }, tmpDir, ['antigravity', 'codex']);
    const overrideSnap = await runSync({ dataDir: tmpDir, quiet: false, plugins });
    assert.equal(overrideSnap.providers.length, 1);
    assert.equal(overrideSnap.providers[0].id, 'codex');
    assert.equal(overrideSnap.providers[0].status, 'not_installed');
    assert.equal(codexCollectCalls, 0);
    // not_installed must not pollute sync.log with errors
    assert.equal(fs.existsSync(path.join(tmpDir, 'sync.log')), false);

    const metaById = Object.fromEntries(overrideSnap.providerPlugins.map((p) => [p.id, p]));
    assert.equal(metaById.antigravity.mode, 'disabled');
    assert.equal(metaById.antigravity.enabled, false);
    assert.equal(metaById.codex.mode, 'enabled');
    assert.equal(metaById.codex.enabled, true);
    assert.equal(metaById.codex.installed, false);
    // 4. Reorder via config.providerOrder updates both providers and providerPlugins order in sync
    saveConfig({
      providerOrder: ['codex', 'antigravity'],
      providers: { antigravity: 'enabled', codex: 'enabled' }
    }, tmpDir, ['antigravity', 'codex']);
    const reorderedSnap = await runSync({ dataDir: tmpDir, quiet: false, plugins });
    assert.deepEqual(reorderedSnap.providers.map((p) => p.id), ['codex', 'antigravity']);
    assert.deepEqual(reorderedSnap.providerPlugins.map((p) => p.id), ['codex', 'antigravity']);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('createServer exposes GET /api/config and POST /api/config round-trip with fast providerOrder updates', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-usage-srv-'));
  let collectCalls = 0;
  const plugins = createMockPlugins({
    installedMap: { antigravity: true, codex: false },
    collectMap: {
      antigravity: () => {
        collectCalls++;
        return createProviderResult({
          id: 'antigravity',
          name: 'Antigravity',
          subtitle: 'Google AI Pro',
          status: 'ok',
          planTier: 'Google AI Pro',
          groups: []
        });
      }
    }
  });
  const server = createServer({ port: 0, dataDir: tmpDir, plugins });

  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    const getRes = await fetch(`${baseUrl}/api/config`);
    assert.equal(getRes.status, 200);
    const getBody = await getRes.json();
    assert.equal(getBody.config.providers.antigravity, 'enabled');
    assert.equal(getBody.config.providers.codex, 'enabled');
    assert.deepEqual(getBody.config.providerOrder, ['antigravity', 'codex']);
    assert.equal(getBody.providerPlugins.length, 2);

    const disableRes = await fetch(`${baseUrl}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providers: { codex: 'disabled' } })
    });
    assert.equal(disableRes.status, 200);
    const snap = await disableRes.json();
    assert.equal(snap.providers.length, 1);
    assert.equal(snap.providers[0].id, 'antigravity');
    assert.equal(collectCalls, 1);

    const enableRes = await fetch(`${baseUrl}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providers: { codex: 'enabled' } })
    });
    assert.equal(enableRes.status, 200);
    const snap2 = await enableRes.json();
    assert.equal(snap2.providers.length, 2);
    assert.equal(snap2.providers[1].status, 'not_installed');
    assert.equal(collectCalls, 2);

    // Reorder only: must reorder providers & providerPlugins without re-running collectors
    const orderRes = await fetch(`${baseUrl}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providerOrder: ['codex', 'antigravity'] })
    });
    assert.equal(orderRes.status, 200);
    const reorderedSnap = await orderRes.json();
    assert.deepEqual(reorderedSnap.providers.map((p) => p.id), ['codex', 'antigravity']);
    assert.deepEqual(reorderedSnap.providerPlugins.map((p) => p.id), ['codex', 'antigravity']);
    assert.equal(collectCalls, 2);

    const persisted = loadConfig(tmpDir, ['antigravity', 'codex']);
    assert.equal(persisted.providers.codex, 'enabled');
    assert.deepEqual(persisted.providerOrder, ['codex', 'antigravity']);

    const badRes = await fetch(`${baseUrl}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nope: true })
    });
    assert.equal(badRes.status, 400);
  } finally {
    if (server.listening) {
      await new Promise((resolve) => server.close(resolve));
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
