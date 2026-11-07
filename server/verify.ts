// npm run db:verify — rebuild every data document from the databases and compare it with the
// generated file. Values, nulls, list order and series order must match exactly; key order inside
// a record does not matter (the app reads records by key).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readDocument } from './documents.ts';
import { connect } from './db/sql.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MOCK = path.join(root, 'public/mock');

const listFiles = (base = ''): string[] =>
  fs
    .readdirSync(path.join(MOCK, base), { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((e) => (e.isDirectory() ? listFiles(path.posix.join(base, e.name)) : e.name.endsWith('.json') ? [path.posix.join(base, e.name)] : []));

/** First difference between two JSON values, or null. */
function diff(a: unknown, b: unknown, at: string): string | null {
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return `${at}: list expected`;
    if (a.length !== b.length) return `${at}: length ${b.length} ≠ ${a.length}`;
    for (let i = 0; i < a.length; i++) {
      const d = diff(a[i], b[i], `${at}[${i}]`);
      if (d) return d;
    }
    return null;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length || ka.some((k) => !(k in b))) return `${at}: keys [${kb.join(',')}] ≠ [${ka.join(',')}]`;
    // Series maps are iterated in order by the charts, so their key order must match too.
    if (at.endsWith('.series') && ka.join('|') !== kb.join('|')) return `${at}: series order differs`;
    for (const k of ka) {
      const d = diff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${at}.${k}`);
      if (d) return d;
    }
    return null;
  }
  return Object.is(a, b) ? null : `${at}: ${JSON.stringify(b)} ≠ ${JSON.stringify(a)}`;
}

const pool = await connect();
let failed = 0;
for (const p of listFiles()) {
  const expected = JSON.parse(fs.readFileSync(path.join(MOCK, p), 'utf8'));
  const t0 = Date.now();
  const actual = await readDocument(pool, p);
  const d = diff(expected, actual, p);
  const ms = Date.now() - t0;
  if (d) failed++;
  console.log(`${d ? '불일치' : '일치  '} ${p} (${ms} ms)${d ? `\n  ${d}` : ''}`);
}
await pool.close();
if (failed) {
  console.error(`db:verify 실패 — ${failed}개 파일이 원본과 다릅니다`);
  process.exit(1);
}
console.log('db:verify 통과 — DB에서 다시 만든 문서가 생성 파일과 모두 같습니다');
