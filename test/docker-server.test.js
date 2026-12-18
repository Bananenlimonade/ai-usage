import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { resolveAgy } from '../src/cli-resolve.js';
import { createProviderResult } from '../src/schema.js';
import { createServer, parseSyncIntervalMinutes } from '../src/server.js';
import { runSync } from '../src/sync.js';

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, timeoutMs = 4000, pollMs = 25) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await delay(pollMs);
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`);
}

function listenServer(server, host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, resolve);
  });
}

function closeServer(server) {
  if (!server.listening) return Promise.resolve();
  return new Promise((resolve) => server.close(resolve));
}

function createMockPlugins(onCollect) {
  return [
    {
      id: 'antigravity',
      name: 'Antigravity',
      subtitle: 'Google AI',
      cliName: 'agy',
      webLink: { href: 'https://antigravity.example', label: 'Antigravity' },
      detectInstalled: () => true,
      collect: () => {
        onCollect();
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
  ];
}

test('parseSyncIntervalMinutes parses positive numbers and rejects disabled or invalid inputs', () => {
  assert.equal(parseSyncIntervalMinutes(undefined), 0);
  assert.equal(parseSyncIntervalMinutes(null), 0);
  assert.equal(parseSyncIntervalMinutes(''), 0);
  assert.equal(parseSyncIntervalMinutes('   '), 0);
  assert.equal(parseSyncIntervalMinutes('0'), 0);
  assert.equal(parseSyncIntervalMinutes('-5'), 0);
  assert.equal(parseSyncIntervalMinutes('abc'), 0);
  assert.equal(parseSyncIntervalMinutes(NaN), 0);
  assert.equal(parseSyncIntervalMinutes(Infinity), 0);
  assert.equal(parseSyncIntervalMinutes(true), 0);
  assert.equal(parseSyncIntervalMinutes('5'), 5);
  assert.equal(parseSyncIntervalMinutes('0.5'), 0.5);
  assert.equal(parseSyncIntervalMinutes(0.002), 0.002);
});

test('resolveAgy checks ~/.local/bin/agy before PATH on non-win32 platforms', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-usage-agy-linux-'));
  try {
    const homeDir = path.join(tmpDir, 'home');
    const pathBinDir = path.join(tmpDir, 'bin');
    const localBinAgy = path.join(homeDir, '.local', 'bin', 'agy');
    const pathAgy = path.join(pathBinDir, 'agy');

    assert.equal(
      resolveAgy({ platform: 'linux', homeDir, pathEnv: pathBinDir }),
      'agy'
    );

    fs.mkdirSync(pathBinDir, { recursive: true });
    fs.writeFileSync(pathAgy, '#!/bin/sh\n', 'utf8');
    assert.equal(
      resolveAgy({ platform: 'linux', homeDir, pathEnv: pathBinDir }),
      pathAgy
    );

    fs.mkdirSync(path.dirname(localBinAgy), { recursive: true });
    fs.writeFileSync(localBinAgy, '#!/bin/sh\n', 'utf8');
    assert.equal(
      resolveAgy({ platform: 'linux', homeDir, pathEnv: pathBinDir }),
      localBinAgy
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('createServer exposes host/syncIntervalMinutes on /api/health and runs background sync until closed', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-usage-docker-srv-'));
  let collectCalls = 0;
  const plugins = createMockPlugins(() => {
    collectCalls++;
  });
  const server = createServer({
    port: 0,
    host: '127.0.0.1',
    dataDir: tmpDir,
    plugins,
    syncIntervalMinutes: 0.002
  });

  try {
    await listenServer(server, '127.0.0.1');
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.deepEqual(health, {
      ok: true,
      mode: 'server',
      host: '127.0.0.1',
      port,
      syncIntervalMinutes: 0.002,
      pid: process.pid
    });

    await waitFor(() => collectCalls >= 3, 4000, 25);
    assert.ok(fs.existsSync(path.join(tmpDir, 'snapshot.json')));

    await closeServer(server);
    const countAtClose = collectCalls;
    await delay(260);
    assert.equal(collectCalls, countAtClose);
  } finally {
    await closeServer(server);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('createServer with syncIntervalMinutes: 0 does not run automatic background sync for missing or existing snapshots', async () => {
  const tmpMissingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-usage-nosync-missing-'));
  const tmpExistingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-usage-nosync-existing-'));
  let missingCollectCalls = 0;
  let existingCollectCalls = 0;

  const missingServer = createServer({
    port: 0,
    host: '127.0.0.1',
    dataDir: tmpMissingDir,
    plugins: createMockPlugins(() => {
      missingCollectCalls++;
    }),
    syncIntervalMinutes: 0
  });

  const existingPlugins = createMockPlugins(() => {
    existingCollectCalls++;
  });
  let existingServer;

  try {
    await listenServer(missingServer, '127.0.0.1');
    const missingPort = missingServer.address().port;
    const missingBaseUrl = `http://127.0.0.1:${missingPort}`;

    await delay(220);
    assert.equal(missingCollectCalls, 0);

    const healthRes = await fetch(`${missingBaseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.syncIntervalMinutes, 0);
    assert.equal(missingCollectCalls, 0);

    const snapRes = await fetch(`${missingBaseUrl}/api/snapshot`);
    assert.equal(snapRes.status, 200);
    assert.equal(missingCollectCalls, 1);

    await delay(220);
    assert.equal(missingCollectCalls, 1);

    await runSync({ dataDir: tmpExistingDir, quiet: true, plugins: existingPlugins });
    assert.equal(existingCollectCalls, 1);
    existingCollectCalls = 0;

    existingServer = createServer({
      port: 0,
      host: '127.0.0.1',
      dataDir: tmpExistingDir,
      plugins: existingPlugins,
      syncIntervalMinutes: 0
    });

    await listenServer(existingServer, '127.0.0.1');
    const existingPort = existingServer.address().port;
    const existingBaseUrl = `http://127.0.0.1:${existingPort}`;

    await delay(220);
    assert.equal(existingCollectCalls, 0);

    const existingSnapRes = await fetch(`${existingBaseUrl}/api/snapshot`);
    assert.equal(existingSnapRes.status, 200);
    assert.equal(existingCollectCalls, 0);

    const refreshRes = await fetch(`${existingBaseUrl}/api/refresh`, { method: 'POST' });
    assert.equal(refreshRes.status, 200);
    assert.equal(existingCollectCalls, 1);
  } finally {
    await closeServer(missingServer);
    if (existingServer) {
      await closeServer(existingServer);
    }
    fs.rmSync(tmpMissingDir, { recursive: true, force: true });
    fs.rmSync(tmpExistingDir, { recursive: true, force: true });
  }
});
