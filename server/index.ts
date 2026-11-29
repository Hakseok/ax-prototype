// npm run api — data API for DB mode (D-75). GET /api/data/<path> returns the document the app
// would read from public/mock/<path>, rebuilt from PostgreSQL and InfluxDB. /api/state keeps the
// processing records made on screens (D-77): GET all, PUT one with its version (stale version →
// ok false with the newer value), DELETE one.
// /api/llm relays the AI assistant to the local language model and /api/assistant/log records each
// question (D-78). GET /api/health reports PostgreSQL, InfluxDB and the model. With dist-db/ present
// (npm run build:db) it also serves the app on the same port.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { config } from './config.ts';
import { NotFound, readDocument } from './documents.ts';
import { TS_STORE, tsHealth } from './db/timeseries.ts';
import { db } from './db/sql.ts';
import { deleteState, readState, STATE_KEY, writeAssistantLog, writeState, type AssistantLog } from './db/state.ts';
import { llmStatus, relayChat, warmUp } from './llm.ts';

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

const MAX_BODY = 10 * 1024 * 1024;
const readBody = (req: http.IncomingMessage): Promise<unknown> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) reject(new Error('본문이 너무 큽니다'));
      else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('JSON 본문이 아닙니다'));
      }
    });
    req.on('error', reject);
  });

async function handleState(req: http.IncomingMessage, res: http.ServerResponse, key: string) {
  const pool = await db();
  if (!key) {
    if (req.method !== 'GET') return json(req, res, 405, { error: '허용하지 않는 요청입니다' });
    return json(req, res, 200, await readState(pool));
  }
  if (!STATE_KEY.test(key)) return json(req, res, 400, { error: `잘못된 키: ${key}` });
  if (req.method === 'PUT') {
    const body = (await readBody(req)) as { value?: unknown; version?: unknown; userId?: unknown };
    if (body.value === undefined || !Number.isInteger(body.version)) return json(req, res, 400, { error: 'value와 version이 필요합니다' });
    const userId = typeof body.userId === 'string' ? body.userId : null;
    const r = await writeState(pool, key, body.value, body.version as number, userId);
    console.log(`PUT state ${key} v${body.version} → ${r.ok ? `v${r.version}` : `충돌(v${r.version})`}${userId ? ` · ${userId}` : ''}`);
    // A version conflict is an expected answer, not an error: 200 with ok false and the newer record set.
    return json(req, res, 200, r.ok ? { ok: true, version: r.version } : { ok: false, value: r.value, version: r.version });
  }
  if (req.method === 'DELETE') {
    const userId = String(req.headers['x-user-id'] ?? '') || null;
    await deleteState(pool, key, userId);
    console.log(`DELETE state ${key}${userId ? ` · ${userId}` : ''}`);
    return json(req, res, 200, { version: 0 });
  }
  return json(req, res, 405, { error: '허용하지 않는 요청입니다' });
}

async function health() {
  const postgres = await db()
    .query('SELECT 1 AS ok')
    .then(() => true)
    .catch(() => false);
  return { mode: 'db', postgres, timeSeries: TS_STORE, influxdb: TS_STORE === 'influx' ? await tsHealth() : null, llm: await llmStatus() };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  try {
    if (url.pathname === '/api/state' || url.pathname.startsWith('/api/state/')) {
      return await handleState(req, res, decodeURIComponent(url.pathname.slice('/api/state'.length).replace(/^\//, '')));
    }
    if (url.pathname === '/api/llm/status') return json(req, res, 200, await llmStatus());
    if (url.pathname === '/api/llm/chat' && req.method === 'POST') {
      try {
        return await relayChat((await readBody(req)) as Record<string, unknown>, res);
      } catch (e) {
        if (res.headersSent) return res.end();
        return json(req, res, 503, { error: e instanceof Error ? e.message : String(e) });
      }
    }
    if (url.pathname === '/api/assistant/log' && req.method === 'POST') {
      await writeAssistantLog(await db(), (await readBody(req)) as AssistantLog);
      return json(req, res, 200, { ok: true });
    }
    if (req.method !== 'GET') return json(req, res, 405, { error: '읽기 전용 경로입니다' });
    if (url.pathname === '/api/health') {
      const h = await health();
      return json(req, res, h.postgres && (TS_STORE === 'postgres' || h.influxdb) ? 200 : 503, h);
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
  // Load the model now so the first question does not wait 20–30 s for it.
  void warmUp().then((s) => console.log(s.available ? `로컬 LLM ${s.model} 준비됨` : `로컬 LLM 없음: ${s.error} (규칙 기반으로만 답함)`));
});
