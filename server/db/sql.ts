// PostgreSQL access (D-79): connection pool, named parameters, value conversion and bulk load driven
// by the schema spec. Every connection works in the configured schema (search_path), so the demo
// tables stay apart from other applications on a shared server.
import pg from 'pg';
import { config } from '../config.ts';
import { colName, type Col, type TableSpec, physical } from './schema.ts';

// Keep dates, times and JSON as text, as the documents carry them; BIGINT values fit in a number.
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v);
pg.types.setTypeParser(pg.types.builtins.TIMESTAMP, (v) => v);
pg.types.setTypeParser(pg.types.builtins.JSON, (v) => v);
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));

export type Pool = pg.Pool;
export type Params = Record<string, unknown>;

export const quoteIdent = (name: string) => `"${name.replace(/"/g, '""')}"`;

export const connect = (database = config.pg.database, withSchema = true): Pool => {
  const pool = new pg.Pool({
    host: config.pg.host,
    port: config.pg.port,
    user: config.pg.user,
    password: config.pg.password,
    database,
    max: 8,
    statement_timeout: 120_000,
    ...(withSchema ? { options: `-c search_path=${config.pg.schema}` } : {})
  });
  // An idle connection dropped by the server must not crash the API.
  pool.on('error', (e) => console.error(`PostgreSQL 연결 오류: ${e.message}`));
  return pool;
};

let pool: Pool | null = null;
export const db = (): Pool => (pool ??= connect());

/** Run SQL with @name parameters (turned into $1, $2 … in order of first use). */
export async function run<T = Record<string, unknown>>(client: Pool | pg.PoolClient, text: string, params: Params = {}): Promise<T[]> {
  const names: string[] = [];
  const sqlText = text.replace(/@(\w+)/g, (_, name: string) => {
    if (!(name in params)) throw new Error(`parameter @${name} missing`);
    let i = names.indexOf(name);
    if (i < 0) i = names.push(name) - 1;
    return `$${i + 1}`;
  });
  const res = await client.query(sqlText, names.map((n) => params[n]));
  return res.rows as T[];
}

/** Run `fn` in one transaction on one connection. */
export async function transaction<T>(p: Pool, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await p.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** JSON value → SQL parameter value. Local wall-clock times are stored as is (no offset). */
export function toSql(c: Col, v: unknown, where: string): unknown {
  if (v === null || v === undefined) return null;
  switch (c.type) {
    case 'date':
      if (typeof v !== 'string' || !DATE.test(v)) throw new Error(`${where}.${c.key}: date expected, got ${String(v)}`);
      return v;
    case 'datetime':
      if (typeof v !== 'string' || !DATETIME.test(v)) throw new Error(`${where}.${c.key}: YYYY-MM-DDTHH:mm expected, got ${String(v)}`);
      return `${v}:00`;
    case 'json':
      return JSON.stringify(v);
    case 'bigint':
      return Number(v);
    default:
      return v;
  }
}

/** SQL value → JSON value (inverse of toSql). */
export function fromSql(c: Col, v: unknown): unknown {
  if (v === null || v === undefined) return null;
  switch (c.type) {
    case 'date':
      return String(v).slice(0, 10);
    case 'datetime':
      // TIMESTAMP comes back as "YYYY-MM-DD HH:mm:ss".
      return String(v).slice(0, 16).replace(' ', 'T');
    case 'json':
      return JSON.parse(v as string);
    case 'bigint':
    case 'float':
      return Number(v);
    default:
      return v;
  }
}

const SQL_TYPE: Record<Col['type'], string> = {
  str: 'varchar', text: 'text', int: 'integer', bigint: 'bigint', float: 'double precision', bool: 'boolean',
  date: 'date', datetime: 'timestamp(0)', json: 'json'
};

/** Multi-row INSERT in chunks (PostgreSQL allows 65,535 parameters per statement). */
async function bulk(p: Pool, table: string, cols: { name: string; col: Col }[], rows: unknown[][]) {
  if (!rows.length) return;
  const per = Math.max(1, Math.floor(60_000 / cols.length));
  const names = cols.map((c) => quoteIdent(c.name)).join(', ');
  for (let start = 0; start < rows.length; start += per) {
    const chunk = rows.slice(start, start + per);
    const values: unknown[] = [];
    const tuples = chunk.map((r) => `(${r.map((v, i) => `$${values.push(v)}::${SQL_TYPE[cols[i].col.type]}`).join(', ')})`);
    await p.query(`INSERT INTO ${quoteIdent(table)} (${names}) VALUES ${tuples.join(', ')}`, values);
  }
}

const SEQ: Col = { key: 'seq', type: 'int' };
const POS: Col = { key: 'pos', type: 'int' };

/** Insert records with their children. `seqStart` keeps order across documents sharing a table. */
export async function insertRecords(p: Pool, t: TableSpec, records: Record<string, unknown>[], seqStart: number) {
  const where = t.table;
  const cols = [{ name: 'seq', col: SEQ }];
  for (const c of t.cols) for (const ph of physical(c)) cols.push({ name: ph.name, col: c });
  const rows = records.map((r, i) => {
    const row: unknown[] = [seqStart + i];
    for (const c of t.cols) {
      if (c.pair) {
        const pair = (r[c.key] as unknown[] | null) ?? [null, null];
        row.push(toSql(c, pair[0], where), toSql(c, pair[1], where));
      } else row.push(toSql(c, r[c.key], where));
    }
    return row;
  });
  await bulk(p, t.table, cols, rows);

  const pk = t.cols.find((c) => c.pk);
  for (const ch of t.children ?? []) {
    if (!pk) continue;
    const itemCols = ch.value ? [ch.value] : ch.cols ?? [];
    const chCols = [{ name: `${t.table}_${colName(pk)}`, col: pk }, { name: 'pos', col: POS }];
    for (const c of itemCols) for (const ph of physical(c)) chCols.push({ name: ph.name, col: c });
    const chRows: unknown[][] = [];
    for (const r of records) {
      const list = (r[ch.key] as unknown[]) ?? [];
      list.forEach((item, pos) => {
        const row: unknown[] = [r[pk.key], pos];
        if (ch.value) row.push(toSql(ch.value, item, ch.table));
        else for (const c of itemCols) row.push(toSql(c, (item as Record<string, unknown>)[c.key], ch.table));
        chRows.push(row);
      });
    }
    await bulk(p, ch.table, chCols, chRows);
  }
}

/** Read records (with children) in source order. `where` is a condition on the parent table,
 *  with quoted column names ("site_id") and @name parameters. */
export async function selectRecords(p: Pool, t: TableSpec, where = 'TRUE', params: Params = {}): Promise<Record<string, unknown>[]> {
  const rows = await run(p, `SELECT * FROM ${quoteIdent(t.table)} WHERE ${where} ORDER BY seq`, params);
  const records = rows.map((row) => {
    const r: Record<string, unknown> = {};
    for (const c of t.cols) {
      const name = colName(c);
      const v = c.pair ? [fromSql(c, row[`${name}_min`]), fromSql(c, row[`${name}_max`])] : fromSql(c, row[name]);
      if (c.omitNull && v === null) continue;
      r[c.key] = v;
    }
    return r;
  });

  const pk = t.cols.find((c) => c.pk);
  for (const ch of t.children ?? []) {
    if (!pk) continue;
    const fk = `${t.table}_${colName(pk)}`;
    const chRows = await run(
      p,
      `SELECT c.* FROM ${quoteIdent(ch.table)} c JOIN ${quoteIdent(t.table)} p ON p.${quoteIdent(colName(pk))} = c.${quoteIdent(fk)}
       WHERE ${where.replace(/"(\w+)"/g, 'p."$1"')} ORDER BY c.${quoteIdent(fk)}, c.pos`,
      params
    );
    const byParent = new Map<unknown, unknown[]>();
    for (const row of chRows) {
      const item = ch.value
        ? fromSql(ch.value, row[colName(ch.value)])
        : Object.fromEntries((ch.cols ?? []).map((c) => [c.key, fromSql(c, row[colName(c)])]));
      const list = byParent.get(row[fk]) ?? [];
      list.push(item);
      byParent.set(row[fk], list);
    }
    for (const r of records) r[ch.key] = byParent.get(r[pk.key]) ?? [];
  }
  return records;
}
