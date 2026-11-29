// Document catalog: maps each data path the app reads (src/data/loaders.ts) to its storage and back.
// Records live in PostgreSQL tables (db/schema.ts), time series in InfluxDB. The API rebuilds the
// exact document the generator wrote, so the screens and the calculation functions do not change.
import { config } from './config.ts';
import type { Point } from './db/influx.ts';
import { tsRead } from './db/timeseries.ts';
import { tableByName, type TableSpec } from './db/schema.ts';
import { run, selectRecords, type Pool } from './db/sql.ts';

type Json = Record<string, unknown>;

const table = (name: string): TableSpec => {
  const t = tableByName.get(name);
  if (!t) throw new Error(`unknown table ${name}`);
  return t;
};

// ---- record documents ---------------------------------------------------------------------------

interface RecordDoc {
  kind: 'records';
  pattern: RegExp;
  table: string;
  /** Rows of this document: a SQL condition on the table and its parameters. */
  where?: (m: RegExpMatchArray) => { sql: string; params: Json };
  /** Wrapped document: the list sits under this key; other keys are kept in app_document. */
  itemsKey?: string;
  /** Columnar document {fields, rows}: rows are arrays in `fields` order. */
  columnar?: boolean;
}

const bySite = (m: RegExpMatchArray) => ({ sql: '"site_id" = @site', params: { site: m[1] } });

const quarterRange = (year: number, q: number) => {
  const from = `${year}-${String((q - 1) * 3 + 1).padStart(2, '0')}-01`;
  const to = q === 4 ? `${year + 1}-01-01` : `${year}-${String(q * 3 + 1).padStart(2, '0')}-01`;
  return { from, to };
};

const RECORD_DOCS: RecordDoc[] = [
  { kind: 'records', pattern: /^master\/sites\.json$/, table: 'site' },
  { kind: 'records', pattern: /^master\/lines\.json$/, table: 'line' },
  { kind: 'records', pattern: /^master\/equipment\.json$/, table: 'equipment' },
  { kind: 'records', pattern: /^master\/sensors\.json$/, table: 'sensor' },
  { kind: 'records', pattern: /^master\/products\.json$/, table: 'product' },
  { kind: 'records', pattern: /^master\/molds\.json$/, table: 'mold' },
  { kind: 'records', pattern: /^master\/customers\.json$/, table: 'customer' },
  { kind: 'records', pattern: /^master\/collectors\.json$/, table: 'collector' },
  { kind: 'records', pattern: /^master\/users\.json$/, table: 'app_user' },
  { kind: 'records', pattern: /^master\/unit-costs\.json$/, table: 'unit_cost', itemsKey: 'items' },
  { kind: 'records', pattern: /^production\/(\w+)\.json$/, table: 'production_shift', where: bySite, columnar: true },
  { kind: 'records', pattern: /^events\/downtime-(\w+)\.json$/, table: 'downtime_event', where: bySite },
  {
    kind: 'records',
    pattern: /^lots\/(\w+)-(\d{4})Q([1-4])\.json$/,
    table: 'lot',
    where: (m) => {
      const { from, to } = quarterRange(Number(m[2]), Number(m[3]));
      return { sql: '"site_id" = @site AND "work_date" >= @from::date AND "work_date" < @to::date', params: { site: m[1], from, to } };
    }
  },
  { kind: 'records', pattern: /^maintenance\/work-orders\.json$/, table: 'work_order' },
  { kind: 'records', pattern: /^quality\/claims\.json$/, table: 'claim' },
  { kind: 'records', pattern: /^quality\/deliveries\.json$/, table: 'delivery' },
  { kind: 'records', pattern: /^events\/alerts\.json$/, table: 'alert' },
  { kind: 'records', pattern: /^events\/collection\.json$/, table: 'collector_status' },
  { kind: 'records', pattern: /^master\/comm-nodes\.json$/, table: 'comm_node' },
  { kind: 'records', pattern: /^events\/comm-events\.json$/, table: 'comm_event' },
  { kind: 'records', pattern: /^ai\/results\.json$/, table: 'ai_result' },
  // Demo plant calender line (D-82).
  { kind: 'records', pattern: /^demo\/cal1-lots\.json$/, table: 'demo_lot' },
  { kind: 'records', pattern: /^demo\/cal1-stops\.json$/, table: 'demo_stop' }
];

/** Documents kept whole in app_document (settings and the data list). */
const WHOLE_DOCS = [/^master\/ax-settings\.json$/, /^manifest\.json$/, /^demo\/tag-list-sample\.json$/];

// ---- time-series documents ----------------------------------------------------------------------

export interface SeriesDoc {
  kind: 'series';
  pattern: RegExp;
  bucket: string;
  measurement: string;
  stepMin: number;
  /** Header key holding the slot count. */
  lengthKey: 'hours' | 'slots' | 'minutes';
  /** Tag that scopes the document, and the header key holding its value. */
  scopeTag: string;
  scopeKey: string;
  /** Series key "a|b" split into these tags. */
  keyTags: string[];
  scaleOf: (header: Json, tags: Record<string, string>) => number;
}

export const SERIES_DOCS: SeriesDoc[] = [
  {
    kind: 'series', pattern: /^energy\/hourly-(\w+)\.json$/, bucket: 'ax_energy', measurement: 'energy_hourly', stepMin: 60, lengthKey: 'hours',
    scopeTag: 'site', scopeKey: 'siteId', keyTags: ['line', 'carrier'], scaleOf: (h, t) => (h.scale as Record<string, number>)[t.carrier]
  },
  {
    kind: 'series', pattern: /^energy\/quarter-(\w+)\.json$/, bucket: 'ax_energy', measurement: 'energy_15m', stepMin: 15, lengthKey: 'slots',
    scopeTag: 'site', scopeKey: 'siteId', keyTags: ['line', 'carrier'], scaleOf: (h, t) => (h.scale as Record<string, number>)[t.carrier]
  },
  {
    kind: 'series', pattern: /^sensors\/hourly-(\w+)\.json$/, bucket: 'ax_sensor', measurement: 'sensor_hourly', stepMin: 60, lengthKey: 'hours',
    scopeTag: 'site', scopeKey: 'siteId', keyTags: ['equipment', 'signal'], scaleOf: (h) => h.scale as number
  },
  {
    kind: 'series', pattern: /^sensors\/minute-([\w-]+)\.json$/, bucket: 'ax_sensor', measurement: 'sensor_minute', stepMin: 1, lengthKey: 'minutes',
    scopeTag: 'equipment', scopeKey: 'equipmentId', keyTags: ['signal'], scaleOf: (h) => h.scale as number
  },
  {
    // Demo plant tags (D-80), one series per virtual tag.
    kind: 'series', pattern: /^demo\/tags-minute\.json$/, bucket: 'ax_sensor', measurement: 'demo_tag_minute', stepMin: 1, lengthKey: 'minutes',
    scopeTag: 'plant', scopeKey: 'plantId', keyTags: ['tag'], scaleOf: (h) => h.scale as number
  },
  {
    // Communication metrics (D-84): 5-minute values of nodes (WAN latency/loss, PC rate/backlog/CPU, equipment response time).
    kind: 'series', pattern: /^events\/comm-metrics\.json$/, bucket: 'ax_sensor', measurement: 'comm_5m', stepMin: 5, lengthKey: 'slots',
    scopeTag: 'scope', scopeKey: 'scope', keyTags: ['node', 'metric'], scaleOf: (h) => h.scale as number
  },
  {
    // Demo plant calender line (D-82): process tags as 5-minute means, line power by circuit as 15-minute means (kW).
    kind: 'series', pattern: /^demo\/cal1-process-5m\.json$/, bucket: 'ax_sensor', measurement: 'demo_process_5m', stepMin: 5, lengthKey: 'slots',
    scopeTag: 'plant', scopeKey: 'plantId', keyTags: ['tag'], scaleOf: (h) => h.scale as number
  },
  {
    kind: 'series', pattern: /^demo\/cal1-energy-15m\.json$/, bucket: 'ax_energy', measurement: 'demo_energy_15m', stepMin: 15, lengthKey: 'slots',
    scopeTag: 'plant', scopeKey: 'plantId', keyTags: ['circuit'], scaleOf: (h) => h.scale as number
  }
];

export const BUCKETS = [...new Set(SERIES_DOCS.map((d) => d.bucket))];

/** Local wall-clock "YYYY-MM-DDTHH:mm" (site time) → epoch seconds. */
export const localToEpoch = (s: string) => (Date.parse(`${s}:00Z`) - config.utcOffsetMin * 60_000) / 1000;

/** Influx points of one series document; a null slot is left out (= 미수신). */
export function* seriesPoints(def: SeriesDoc, doc: Json): Generator<Point> {
  const start = localToEpoch(doc.from as string);
  const scope = String(doc[def.scopeKey]);
  for (const [key, values] of Object.entries(doc.series as Record<string, (number | null)[]>)) {
    const parts = key.split('|');
    const tags: Record<string, string> = { [def.scopeTag]: scope };
    def.keyTags.forEach((t, i) => (tags[t] = parts[i]));
    const scale = def.scaleOf(doc, tags);
    for (let i = 0; i < values.length; i++) {
      const v = values[i];
      if (v === null) continue;
      yield { measurement: def.measurement, tags, value: v / scale, time: start + i * def.stepMin * 60 };
    }
  }
}

// ---- reading ------------------------------------------------------------------------------------

export class NotFound extends Error {}

const readWhole = async (pool: Pool, path: string) => {
  const [row] = await run<{ body: string }>(pool, 'SELECT body FROM app_document WHERE path = @path', { path });
  if (!row) throw new NotFound(path);
  return JSON.parse(row.body) as Json;
};

async function readRecords(pool: Pool, def: RecordDoc, path: string, m: RegExpMatchArray) {
  const w = def.where?.(m);
  const records = await selectRecords(pool, table(def.table), w?.sql, w?.params);
  if (def.columnar) {
    const meta = await readWhole(pool, path);
    const fields = meta.fields as string[];
    return { ...meta, rows: records.map((r) => fields.map((f) => r[f])) };
  }
  if (def.itemsKey) return { ...(await readWhole(pool, path)), [def.itemsKey]: records };
  return records;
}

async function readSeries(pool: Pool, def: SeriesDoc, path: string) {
  const [f] = await run<{ header: string; from_at: string; slot_count: number; step_min: number; scope: string }>(
    pool, 'SELECT * FROM ts_file WHERE path = @path', { path });
  if (!f) throw new NotFound(path);
  const header = JSON.parse(f.header) as Json;
  const series = await run<{ series_key: string; scale: number }>(pool, 'SELECT series_key, scale FROM ts_series WHERE path = @path ORDER BY seq', { path });
  const length = f.slot_count;
  const out: Record<string, (number | null)[]> = {};
  const scales = new Map<string, number>();
  for (const s of series) {
    out[s.series_key] = new Array(length).fill(null);
    scales.set(s.series_key, s.scale);
  }
  // TIMESTAMP text "YYYY-MM-DD HH:mm:ss" → "YYYY-MM-DDTHH:mm".
  const start = localToEpoch(f.from_at.slice(0, 16).replace(' ', 'T'));
  const step = f.step_min * 60;
  const rows = await tsRead(def.bucket, def.measurement, def.scopeTag, f.scope, def.keyTags, start, start + length * step);
  for (const r of rows) {
    const key = def.keyTags.map((t) => r.tags[t]).join('|');
    const arr = out[key];
    const i = (r.time - start) / step;
    if (!arr || !Number.isInteger(i) || i < 0 || i >= length) continue;
    arr[i] = Math.round(r.value * (scales.get(key) ?? 1));
  }
  return { ...header, series: out };
}

/** Rebuild one data document from the databases. */
export async function readDocument(pool: Pool, path: string): Promise<unknown> {
  for (const def of RECORD_DOCS) {
    const m = path.match(def.pattern);
    if (m) return readRecords(pool, def, path, m);
  }
  for (const def of SERIES_DOCS) if (def.pattern.test(path)) return readSeries(pool, def, path);
  if (WHOLE_DOCS.some((p) => p.test(path))) return readWhole(pool, path);
  throw new NotFound(path);
}

export { RECORD_DOCS, WHOLE_DOCS, type RecordDoc };
