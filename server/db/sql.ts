// SQL Server access: connection pool, value conversion and bulk load driven by the schema spec.
import sql from 'mssql';
import { config } from '../config.ts';
import { colName, type Col, type TableSpec, physical } from './schema.ts';

let pool: Promise<sql.ConnectionPool> | null = null;

export const connect = (database = config.sql.database): Promise<sql.ConnectionPool> =>
  new sql.ConnectionPool({
    server: config.sql.server,
    port: config.sql.port,
    user: config.sql.user,
    password: config.sql.password,
    database,
    options: { encrypt: false, trustServerCertificate: true },
    pool: { max: 8 },
    requestTimeout: 120_000
  }).connect();

export const db = (): Promise<sql.ConnectionPool> => (pool ??= connect().catch((e) => ((pool = null), Promise.reject(e))));

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** JSON value → SQL parameter value. Local wall-clock times are stored as is (no offset). */
export function toSql(c: Col, v: unknown, where: string): unknown {
  if (v === null || v === undefined) return null;
  switch (c.type) {
    case 'date':
      if (typeof v !== 'string' || !DATE.test(v)) throw new Error(`${where}.${c.key}: date expected, got ${String(v)}`);
      return new Date(`${v}T00:00:00Z`);
    case 'datetime':
      if (typeof v !== 'string' || !DATETIME.test(v)) throw new Error(`${where}.${c.key}: YYYY-MM-DDTHH:mm expected, got ${String(v)}`);
      return new Date(`${v}:00Z`);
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
      return (v as Date).toISOString().slice(0, 10);
    case 'datetime':
      return (v as Date).toISOString().slice(0, 16);
    case 'json':
      return JSON.parse(v as string);
    case 'bigint':
      return Number(v);
    default:
      return v;
  }
}

const driverType = (c: Col) => {
  switch (c.type) {
    case 'str': return sql.NVarChar(c.len ?? 100);
    case 'text':
    case 'json': return sql.NVarChar(sql.MAX);
    case 'int': return sql.Int;
    case 'bigint': return sql.BigInt;
    case 'float': return sql.Float;
    case 'bool': return sql.Bit;
    case 'date': return sql.Date;
    case 'datetime': return sql.DateTime2(0);
  }
};

interface BulkCol { name: string; col: Col; nullable: boolean }

async function bulk(pool: sql.ConnectionPool, table: string, cols: BulkCol[], rows: unknown[][]) {
  if (!rows.length) return;
  const t = new sql.Table(`dbo.${table}`);
  for (const c of cols) t.columns.add(c.name, driverType(c.col), { nullable: c.nullable });
  for (const r of rows) t.rows.add(...(r as never[]));
  await pool.request().bulk(t);
}

const SEQ: Col = { key: 'seq', type: 'int' };
const POS: Col = { key: 'pos', type: 'int' };

/** Insert records with their children. `seqStart` keeps order across documents sharing a table. */
export async function insertRecords(pool: sql.ConnectionPool, t: TableSpec, records: Record<string, unknown>[], seqStart: number) {
  const where = t.table;
  const cols: BulkCol[] = [{ name: 'seq', col: SEQ, nullable: false }];
  for (const c of t.cols) for (const p of physical(c)) cols.push({ name: p.name, col: c, nullable: !c.pk });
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
  await bulk(pool, t.table, cols, rows);

  const pk = t.cols.find((c) => c.pk);
  for (const ch of t.children ?? []) {
    if (!pk) continue;
    const parent: BulkCol = { name: `${t.table}_${colName(pk)}`, col: pk, nullable: false };
    const itemCols = ch.value ? [ch.value] : ch.cols ?? [];
    const chCols: BulkCol[] = [parent, { name: 'pos', col: POS, nullable: false }];
    for (const c of itemCols) for (const p of physical(c)) chCols.push({ name: p.name, col: c, nullable: true });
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
    await bulk(pool, ch.table, chCols, chRows);
  }
}

/** Read records (with children) in source order. `where` is a SQL condition on the parent table. */
export async function selectRecords(
  pool: sql.ConnectionPool,
  t: TableSpec,
  where = '1 = 1',
  params: Record<string, unknown> = {}
): Promise<Record<string, unknown>[]> {
  const bind = (req: sql.Request) => {
    for (const [k, v] of Object.entries(params)) req.input(k, v);
    return req;
  };
  const res = await bind(pool.request()).query(`SELECT * FROM dbo.[${t.table}] WHERE ${where} ORDER BY [seq]`);
  const records = res.recordset.map((row: Record<string, unknown>) => {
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
    const chRes = await bind(pool.request()).query(
      `SELECT c.* FROM dbo.[${ch.table}] c JOIN dbo.[${t.table}] p ON p.[${colName(pk)}] = c.[${fk}] WHERE ${where.replace(/\[(\w+)\]/g, 'p.[$1]')} ORDER BY c.[${fk}], c.[pos]`
    );
    const byParent = new Map<unknown, unknown[]>();
    for (const row of chRes.recordset as Record<string, unknown>[]) {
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
