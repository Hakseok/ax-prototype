// npm run api — data API for DB mode (D-75). GET /api/data/<path> returns the document the app
// would read from public/mock/<path>, rebuilt from SQL Server and InfluxDB. GET /api/health reports
// both databases. With dist-db/ present (npm run build:db) it also serves the app on the same port.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { config } from './config.ts';
import { NotFound, readDocument } from './documents.ts';
import { influxHealth } from './db/influx.ts';
import { db } from './db/sql.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATIC = path.join(root, 'dist-db');
const DATA_PATH = /^[\w-]+(\/[\w-]+)*\.json$/;
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png'
};

const send = (req: http.IncomingMessage, res: http.ServerResponse, status: number, body: string | Buffer, type: string) => {
  const gzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? '')) && body.length > 1024;
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...(gzip ? { 'Content-Encoding': 'gzip' } : {}) });
  res.end(gzip ? zlib.gzipSync(body) : body);
};
const json = (req: http.IncomingMessage, res: http.ServerResponse, status: number, value: unknown) =>
  send(req, res, status, JSON.stringify(value), 'application/json; charset=utf-8');

async function health() {
  const sqlServer = await db()
    .then((p) => p.request().query('SELECT 1 AS ok'))
    .then(() => true)
    .catch(() => false);
  return { mode: 'db', sqlServer, influxdb: await influxHealth() };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  try {
    if (req.method !== 'GET') return json(req, res, 405, { error: '읽기 전용 API입니다' });
    if (url.pathname === '/api/health') {
      const h = await health();
      return json(req, res, h.sqlServer && h.influxdb ? 200 : 503, h);
    }
    if (url.pathname.startsWith('/api/data/')) {
      const p = decodeURIComponent(url.pathname.slice('/api/data/'.length));
      if (!DATA_PATH.test(p)) return json(req, res, 400, { error: `잘못된 경로: ${p}` });
      const t0 = Date.now();
      const doc = await readDocument(await db(), p);
      console.log(`GET ${p} ${Date.now() - t0} ms`);
      return json(req, res, 200, doc);
    }
    // The app itself (built with npm run build:db).
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    const file = path.resolve(STATIC, rel);
    if (file.startsWith(STATIC + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
      return send(req, res, 200, fs.readFileSync(file), TYPES[path.extname(file)] ?? 'application/octet-stream');
    }
    return json(req, res, 404, { error: '없는 경로입니다' });
  } catch (e) {
    if (e instanceof NotFound) return json(req, res, 404, { error: `데이터 없음: ${e.message}` });
    console.error(e);
    return json(req, res, 503, { error: `데이터베이스 조회 실패: ${e instanceof Error ? e.message : String(e)}` });
  }
});

server.listen(config.port, () => {
  console.log(`데이터 API: http://localhost:${config.port}/api/health${fs.existsSync(STATIC) ? ` · 앱: http://localhost:${config.port}/` : ''}`);
});
