import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { getDataDir, getProjectRoot } from './cli-resolve.js';
import { loadConfig, resolveProviderEnabled, saveConfig, sortByProviderOrder } from './config.js';
import { getProviderPlugins } from './providers/registry.js';
import { loadSnapshot, writeSnapshotOnly } from './store.js';
import { runSync } from './sync.js';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

/**
 * Resolves a request path inside baseDir and guards against directory traversal.
 * @param {string} baseDir
 * @param {string} reqPath
 * @returns {{ status: number, filePath?: string }}
 */
function resolveSafeFile(baseDir, reqPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(reqPath);
  } catch {
    return { status: 400 };
  }
  if (decoded.includes('\0')) {
    return { status: 400 };
  }

  const normalizedRoot = path.resolve(baseDir);
  const relative = decoded.replace(/^\/+/, '');
  const candidate = path.resolve(normalizedRoot, relative);

  if (candidate !== normalizedRoot && !candidate.startsWith(normalizedRoot + path.sep)) {
    return { status: 403 };
  }
  return { status: 200, filePath: candidate };
}

/**
 * Sends a JSON response.
 * @param {http.ServerResponse} res
 * @param {number} statusCode
 * @param {unknown} payload
 */
function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

/**
 * Serves a static file from disk.
 * @param {http.ServerResponse} res
 * @param {string} filePath
 * @param {string} [cacheControl]
 */
function sendFile(res, filePath, cacheControl = 'no-cache') {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': cacheControl
  });
  fs.createReadStream(filePath).pipe(res);
}

/**
 * Reads and parses a size-capped JSON request body.
 * @param {http.IncomingMessage} req
 * @param {number} [maxBytes=16384]
 * @returns {Promise<unknown>}
 */
function readJsonBody(req, maxBytes = 16384) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;

    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > maxBytes) {
        settled = true;
        const err = new Error('Request-Body zu groß');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        const text = Buffer.concat(chunks).toString('utf8').trim();
        resolve(text ? JSON.parse(text) : {});
      } catch {
        const err = new Error('Ungültiges JSON im Request-Body');
        err.statusCode = 400;
        reject(err);
      }
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      err.statusCode = 400;
      reject(err);
    });
  });
}

/**
 * Parses a positive background sync interval in minutes, returning 0 when disabled or invalid.
 * @param {unknown} raw
 * @returns {number}
 */
export function parseSyncIntervalMinutes(raw) {
  if (typeof raw !== 'number' && typeof raw !== 'string') return 0;
  if (typeof raw === 'string' && raw.trim() === '') return 0;
  const parsed = typeof raw === 'number' ? raw : Number(raw.trim());
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return parsed;
}

/**
 * Creates the HTTP server for the live dashboard, API endpoints, and optional background sync.
 * @param {{ port?: number, host?: string, dataDir?: string, plugins?: Array<object>, syncIntervalMinutes?: number }} [options]
 * @returns {http.Server}
 */
export function createServer({
  port = Number(process.env.PORT) || 4310,
  host = process.env.HOST || '127.0.0.1',
  dataDir = getDataDir(),
  plugins = getProviderPlugins(),
  syncIntervalMinutes = parseSyncIntervalMinutes(process.env.SYNC_INTERVAL_MINUTES)
} = {}) {
  const dashboardDir = path.join(getProjectRoot(), 'dashboard');
  const pluginList = Array.isArray(plugins) ? plugins : getProviderPlugins();
  const pluginIds = pluginList.map((p) => p.id);
  const normalizedSyncInterval = parseSyncIntervalMinutes(syncIntervalMinutes);
  let activeSyncPromise = null;
  let syncTimer = null;

  const triggerSync = ({ forceClaude = false } = {}) => {
    if (!activeSyncPromise) {
      activeSyncPromise = runSync({ dataDir, quiet: false, forceClaude, plugins: pluginList }).finally(() => {
        activeSyncPromise = null;
      });
    }
    return activeSyncPromise;
  };

  const buildConfigPayload = () => {
    const config = loadConfig(dataDir, pluginIds);
    const orderedPlugins = sortByProviderOrder(pluginList, config.providerOrder);
    const providerPlugins = orderedPlugins.map((plugin) => {
      const installed = Boolean(plugin.detectInstalled?.());
      const mode = config.providers[plugin.id] || 'enabled';
      return {
        id: plugin.id,
        name: plugin.name,
        subtitle: plugin.subtitle || '',
        cliName: plugin.cliName || plugin.id,
        webLink: plugin.webLink || null,
        installed,
        mode,
        enabled: resolveProviderEnabled(mode, installed)
      };
    });
    return { config, providerPlugins };
  };

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    const pathname = reqUrl.pathname;
    const method = (req.method || 'GET').toUpperCase();

    if (method === 'GET' && pathname === '/api/health') {
      const addr = server.address();
      const listeningPort = addr && typeof addr === 'object' && Number.isInteger(addr.port) ? addr.port : port;
      sendJson(res, 200, {
        ok: true,
        mode: 'server',
        host,
        port: listeningPort,
        syncIntervalMinutes: normalizedSyncInterval,
        pid: process.pid
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/snapshot') {
      try {
        let snapshot = loadSnapshot(dataDir);
        if (!snapshot) {
          snapshot = await triggerSync();
        }
        sendJson(res, 200, snapshot);
      } catch (err) {
        sendJson(res, 500, { error: err?.message || 'Fehler beim Laden des Snapshots' });
      }
      return;
    }

    if (method === 'GET' && pathname === '/api/config') {
      try {
        sendJson(res, 200, buildConfigPayload());
      } catch (err) {
        sendJson(res, 500, { error: err?.message || 'Fehler beim Laden der Konfiguration' });
      }
      return;
    }

    if (method === 'POST' && pathname === '/api/config') {
      try {
        const body = await readJsonBody(req);
        const hasProviders = Boolean(
          body && typeof body === 'object' && body.providers &&
          typeof body.providers === 'object' && !Array.isArray(body.providers)
        );
        const hasOrder = Boolean(
          body && typeof body === 'object' && Array.isArray(body.providerOrder)
        );
        if (!hasProviders && !hasOrder) {
          sendJson(res, 400, { error: 'Feld "providers" oder "providerOrder" erforderlich' });
          return;
        }
        if (activeSyncPromise) {
          try {
            await activeSyncPromise;
          } catch { /* ignore */ }
        }
        const savedConfig = saveConfig(body, dataDir, pluginIds);
        if (!hasProviders) {
          const existingSnapshot = loadSnapshot(dataDir);
          if (existingSnapshot) {
            existingSnapshot.providers = sortByProviderOrder(existingSnapshot.providers || [], savedConfig.providerOrder);
            if (Array.isArray(existingSnapshot.providerPlugins)) {
              existingSnapshot.providerPlugins = sortByProviderOrder(existingSnapshot.providerPlugins, savedConfig.providerOrder);
            }
            existingSnapshot.config = savedConfig;
            writeSnapshotOnly(existingSnapshot, dataDir);
            sendJson(res, 200, existingSnapshot);
            return;
          }
        }
        const snapshot = await triggerSync({ forceClaude: false });
        sendJson(res, 200, snapshot);
      } catch (err) {
        const statusCode = err?.statusCode || 500;
        sendJson(res, statusCode, { error: err?.message || 'Konfiguration konnte nicht gespeichert werden' });
      }
      return;
    }

    if (method === 'POST' && pathname === '/api/refresh') {
      try {
        const snapshot = await triggerSync({ forceClaude: true });
        sendJson(res, 200, snapshot);
      } catch (err) {
        sendJson(res, 500, { error: err?.message || 'Sync fehlgeschlagen' });
      }
      return;
    }

    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    if (pathname === '/data/snapshot.js' || pathname === '/data/snapshot.json') {
      const target = path.join(dataDir, path.basename(pathname));
      if (!fs.existsSync(target)) {
        try {
          await triggerSync();
        } catch { /* fall through to 404 */ }
      }
      sendFile(res, target, 'no-store');
      return;
    }

    if (pathname === '/' || pathname === '/dashboard' || pathname === '/dashboard/') {
      sendFile(res, path.join(dashboardDir, 'index.html'));
      return;
    }

    const strippedPath = pathname.startsWith('/dashboard/')
      ? pathname.slice('/dashboard'.length)
      : pathname;
    const resolved = resolveSafeFile(dashboardDir, strippedPath);
    if (resolved.status !== 200) {
      res.writeHead(resolved.status, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(resolved.status === 403 ? 'Forbidden' : 'Bad Request');
      return;
    }

    sendFile(res, resolved.filePath);
  });

  if (normalizedSyncInterval > 0) {
    const intervalMs = Math.max(50, Math.round(normalizedSyncInterval * 60_000));
    server.on('listening', () => {
      if (!loadSnapshot(dataDir)) {
        triggerSync({ forceClaude: false }).catch(() => {});
      }
      if (syncTimer) {
        clearInterval(syncTimer);
      }
      syncTimer = setInterval(() => {
        if (!server.listening) return;
        triggerSync({ forceClaude: false }).catch(() => {});
      }, intervalMs);
      syncTimer.unref();
    });
  }

  server.on('close', () => {
    if (syncTimer) {
      clearInterval(syncTimer);
      syncTimer = null;
    }
  });

  return server;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const port = Number(process.env.PORT) || 4310;
  const host = process.env.HOST || '127.0.0.1';
  const dataDir = getDataDir();
  const syncIntervalMinutes = parseSyncIntervalMinutes(process.env.SYNC_INTERVAL_MINUTES);
  const pidPath = path.join(dataDir, 'server.pid');
  const server = createServer({ port, host, dataDir, syncIntervalMinutes });

  const cleanupPid = () => {
    try {
      if (fs.existsSync(pidPath) && fs.readFileSync(pidPath, 'utf8').trim() === String(process.pid)) {
        fs.unlinkSync(pidPath);
      }
    } catch { /* ignore */ }
  };

  server.on('error', (err) => {
    if (err?.code === 'EADDRINUSE') {
      process.exit(0);
    }
    console.error('Server-Fehler:', err?.message || err);
    process.exit(1);
  });

  process.on('exit', cleanupPid);
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => {
      cleanupPid();
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 500).unref();
    });
  }

  server.listen(port, host, () => {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(pidPath, String(process.pid), 'utf8');
    } catch { /* ignore */ }
    console.log(`AI Usage Server läuft auf http://${host}:${port}${syncIntervalMinutes > 0 ? ` (Auto-Sync alle ${syncIntervalMinutes} Min)` : ''}`);
  });
}
