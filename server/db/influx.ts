// InfluxDB 2 access: buckets, line-protocol writes and Flux reads for the time-series documents.
import { InfluxDB } from '@influxdata/influxdb-client';
import { config } from '../config.ts';

const client = new InfluxDB({ url: config.influx.url, token: config.influx.token, timeout: 120_000 });

const api = async (path: string, init: RequestInit = {}) => {
  const res = await fetch(`${config.influx.url}/api/v2${path}`, {
    ...init,
    headers: { Authorization: `Token ${config.influx.token}`, 'Content-Type': 'application/json', ...init.headers }
  });
  if (!res.ok) throw new Error(`InfluxDB ${init.method ?? 'GET'} ${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
};

export const influxHealth = async (): Promise<boolean> => {
  const res = await fetch(`${config.influx.url}/health`).catch(() => null);
  return Boolean(res?.ok);
};

/** Drop and recreate a bucket with infinite retention (demo seed only). */
export async function resetBucket(name: string) {
  const orgs = (await api(`/orgs?org=${encodeURIComponent(config.influx.org)}`)) as { orgs: { id: string }[] };
  const orgID = orgs.orgs[0]?.id;
  if (!orgID) throw new Error(`InfluxDB org ${config.influx.org} not found`);
  // A name filter answers 404 when the bucket does not exist, so list the org's buckets instead.
  const all = (await api(`/buckets?orgID=${orgID}&limit=100`)) as { buckets: { id: string; name: string }[] };
  for (const b of all.buckets.filter((x) => x.name === name)) await api(`/buckets/${b.id}`, { method: 'DELETE' });
  await api('/buckets', { method: 'POST', body: JSON.stringify({ orgID, name, retentionRules: [] }) });
}

const escTag = (v: string) => v.replace(/[,= ]/g, (c) => `\\${c}`);

export interface Point {
  measurement: string;
  tags: Record<string, string>;
  value: number;
  /** Epoch seconds. */
  time: number;
}

export async function writePoints(bucket: string, points: Iterable<Point>) {
  const w = client.getWriteApi(config.influx.org, bucket, 's', { batchSize: 20_000, flushInterval: 0, maxRetries: 2 });
  for (const p of points) {
    const tags = Object.entries(p.tags)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${escTag(v)}`)
      .join(',');
    w.writeRecord(`${p.measurement},${tags} value=${p.value} ${p.time}`);
  }
  await w.close();
}

export interface Row {
  time: number;
  value: number;
  tags: Record<string, string>;
}

/** All points of one measurement and scope in [start, stop) (epoch seconds). */
export async function readPoints(bucket: string, measurement: string, scopeTag: string, scope: string, tagKeys: string[], start: number, stop: number) {
  const flux = `from(bucket: ${JSON.stringify(bucket)})
  |> range(start: ${start}, stop: ${stop})
  |> filter(fn: (r) => r._measurement == ${JSON.stringify(measurement)} and r.${scopeTag} == ${JSON.stringify(scope)} and r._field == "value")
  |> keep(columns: ${JSON.stringify(['_time', '_value', ...tagKeys])})`;
  const rows: Row[] = [];
  for await (const { values, tableMeta } of client.getQueryApi(config.influx.org).iterateRows(flux)) {
    const o = tableMeta.toObject(values);
    rows.push({
      time: Date.parse(o._time as string) / 1000,
      value: o._value as number,
      tags: Object.fromEntries(tagKeys.map((k) => [k, String(o[k])]))
    });
  }
  return rows;
}
