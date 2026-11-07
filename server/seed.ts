// npm run db:seed — load the generated demo data (public/mock, from npm run gen:data) into
// SQL Server and InfluxDB. Drops and recreates the demo tables and buckets, so the result is the
// same every time. Every file must map to a storage rule in documents.ts.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.ts';
import { RECORD_DOCS, SERIES_DOCS, WHOLE_DOCS, BUCKETS, seriesPoints } from './documents.ts';
import { resetBucket, writePoints } from './db/influx.ts';
import { ddl, tableByName } from './db/schema.ts';
import { connect, insertRecords } from './db/sql.ts';
import { stateDdl } from './db/state.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MOCK = path.join(root, 'public/mock');

const listFiles = (dir: string, base = ''): string[] =>
  fs
    .readdirSync(path.join(dir, base), { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((e) => (e.isDirectory() ? listFiles(dir, path.posix.join(base, e.name)) : e.name.endsWith('.json') ? [path.posix.join(base, e.name)] : []));

async function waitForSql() {
  for (let i = 0; ; i++) {
    try {
      return await connect('master');
    } catch (e) {
      if (i >= 30) throw e;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

const t0 = Date.now();
const master = await waitForSql();
await master.request().query(
  `IF DB_ID(N'${config.sql.database}') IS NULL CREATE DATABASE [${config.sql.database}] COLLATE Korean_100_CI_AS;`
);
await master.close();

const pool = await connect();
// Re-seeding also clears the screen processing records (app_state): a full demo reset.
for (const stmt of [...ddl(), ...stateDdl()]) await pool.request().batch(stmt);
for (const b of BUCKETS) await resetBucket(b);

const seq = new Map<string, number>();
const nextSeq = (table: string, n: number) => {
  const s = seq.get(table) ?? 0;
  seq.set(table, s + n);
  return s;
};
const insert = async (table: string, records: Record<string, unknown>[]) => {
  const spec = tableByName.get(table)!;
  await insertRecords(pool, spec, records, nextSeq(table, records.length));
};

let points = 0;
const files = listFiles(MOCK);
for (const p of files) {
  const doc = JSON.parse(fs.readFileSync(path.join(MOCK, p), 'utf8'));
  const rec = RECORD_DOCS.find((d) => d.pattern.test(p));
  if (rec) {
    if (rec.columnar) {
      const { rows, ...meta } = doc as { fields: string[]; rows: unknown[][] };
      await insert('app_document', [{ path: p, body: meta }]);
      await insert(rec.table, rows.map((r) => Object.fromEntries(meta.fields.map((f, i) => [f, r[i]]))));
    } else if (rec.itemsKey) {
      const { [rec.itemsKey]: items, ...meta } = doc;
      await insert('app_document', [{ path: p, body: meta }]);
      await insert(rec.table, items);
    } else await insert(rec.table, doc);
    continue;
  }
  const ser = SERIES_DOCS.find((d) => d.pattern.test(p));
  if (ser) {
    const { series, ...header } = doc as { series: Record<string, unknown[]>; from: string };
    await insert('ts_file', [{
      path: p, bucket: ser.bucket, measurement: ser.measurement, scopeTag: ser.scopeTag, scope: String(doc[ser.scopeKey]),
      from: header.from, length: doc[ser.lengthKey], stepMin: ser.stepMin, header
    }]);
    await insert('ts_series', Object.keys(series).map((key) => {
      const tags = Object.fromEntries(ser.keyTags.map((t, i) => [t, key.split('|')[i]]));
      return { path: p, key, tags, scale: ser.scaleOf(doc, tags) };
    }));
    const batch = [...seriesPoints(ser, doc)];
    await writePoints(ser.bucket, batch);
    points += batch.length;
    continue;
  }
  if (WHOLE_DOCS.some((w) => w.test(p))) {
    await insert('app_document', [{ path: p, body: doc }]);
    continue;
  }
  throw new Error(`${p}: no storage rule in server/documents.ts`);
}
await pool.close();

const rows = [...seq.entries()].map(([t, n]) => `${t} ${n}`).join(', ');
console.log(`db:seed 완료 — 파일 ${files.length}개, SQL Server 행: ${rows}`);
console.log(`InfluxDB 점 ${points.toLocaleString()}개 (${BUCKETS.join(', ')}) · ${((Date.now() - t0) / 1000).toFixed(1)}초`);
