import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { getDataDir, getProjectRoot } from './cli-resolve.js';
import { loadSnapshot } from './store.js';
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
 * Creates the optional localhost HTTP server for live browser refreshes.
 * @param {{ port?: number, dataDir?: string }} [options]
 * @returns {http.Server}
 */
export function createServer({ port = Number(process.env.PORT) || 4310, dataDir = getDataDir() } = {}) {
  const dashboardDir = path.join(getProjectRoot(), 'dashboard');
  let activeSyncPromise = null;

  const triggerSync = ({ forceClaude = false } = {}) => {
    if (!activeSyncPromise) {
      activeSyncPromise = runSync({ dataDir, quiet: false, forceClaude }).finally(() => {
        activeSyncPromise = null;
      });
    }
    return activeSyncPromise;
  };

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    const pathname = reqUrl.pathname;
    const method = (req.method || 'GET').toUpperCase();

    if (method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, { ok: true, mode: 'server', port, pid: process.pid });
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

  return server;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const port = Number(process.env.PORT) || 4310;
  const dataDir = getDataDir();
  const pidPath = path.join(dataDir, 'server.pid');
  const server = createServer({ port, dataDir });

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

  server.listen(port, '127.0.0.1', () => {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(pidPath, String(process.pid), 'utf8');
    } catch { /* ignore */ }
    console.log(`AI Usage Server läuft auf http://127.0.0.1:${port}`);
  });
}
