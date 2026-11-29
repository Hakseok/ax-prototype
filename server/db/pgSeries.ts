// Time series in PostgreSQL (D-85): the same points the InfluxDB store keeps, for servers without
// InfluxDB (AX_TS_STORE=postgres). One row per point; tags as sorted "k=v,…" text, the document's
// scope tag also in its own column so a read touches only its scope.
import type { Point, Row } from './influx.ts';
import { db, run } from './sql.ts';

export const pgSeriesDdl = (): string[] => [
  `DROP TABLE IF EXISTS ts_point;`,
  `CREATE TABLE ts_point (
  bucket VARCHAR(40) NOT NULL,
  measurement VARCHAR(40) NOT NULL,
  scope VARCHAR(40) NOT NULL,
  tags VARCHAR(200) NOT NULL,
  at TIMESTAMPTZ NOT NULL,
  value DOUBLE PRECISION NOT NULL
);`,
  `CREATE INDEX ix_ts_point_read ON ts_point (measurement, scope, at);`,
  `COMMENT ON TABLE ts_point IS '시계열 점(D-85): InfluxDB 대신 PostgreSQL에 둘 때(AX_TS_STORE=postgres). 빈 칸은 점이 없음(미수신)';`
];

const tagText = (tags: Record<string, string>) =>
  Object.entries(tags)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join(',');

export async function pgResetBucket(bucket: string) {
  await run(db(), 'DELETE FROM ts_point WHERE bucket = @bucket', { bucket });
}

/** Bulk insert through arrays: a few parameters per 50,000 points. */
export async function pgWritePoints(bucket: string, points: Iterable<Point>, scopeTag: string) {
  const CHUNK = 50_000;
  let m: string[] = [], sc: string[] = [], tg: string[] = [], t: number[] = [], v: number[] = [];
  const flush = async () => {
    if (!m.length) return;
    await run(
      db(),
      `INSERT INTO ts_point (bucket, measurement, scope, tags, at, value)
       SELECT @bucket, x.m, x.s, x.g, to_timestamp(x.t), x.v
       FROM unnest(@m::text[], @s::text[], @g::text[], @t::double precision[], @v::double precision[]) AS x(m, s, g, t, v)`,
      { bucket, m, s: sc, g: tg, t, v }
    );
    m = []; sc = []; tg = []; t = []; v = [];
  };
  for (const p of points) {
    m.push(p.measurement);
    sc.push(p.tags[scopeTag] ?? '');
    tg.push(tagText(p.tags));
    t.push(p.time);
    v.push(p.value);
    if (m.length >= CHUNK) await flush();
  }
  await flush();
}

export async function pgReadPoints(bucket: string, measurement: string, _scopeTag: string, scope: string, tagKeys: string[], start: number, stop: number): Promise<Row[]> {
  const rows = await run<{ tags: string; t: number; value: number }>(
    db(),
    `SELECT tags, extract(epoch FROM at)::double precision AS t, value FROM ts_point
     WHERE bucket = @bucket AND measurement = @measurement AND scope = @scope AND at >= to_timestamp(@start) AND at < to_timestamp(@stop)`,
    { bucket, measurement, scope, start, stop }
  );
  return rows.map((r) => {
    const all = Object.fromEntries(r.tags.split(',').map((kv) => kv.split('=') as [string, string]));
    return { time: r.t, value: r.value, tags: Object.fromEntries(tagKeys.map((k) => [k, all[k]])) };
  });
}
