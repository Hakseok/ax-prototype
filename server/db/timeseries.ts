// Time-series store chosen by AX_TS_STORE (D-85): "influx" (InfluxDB 2.7, default, D-75) or
// "postgres" (table ts_point, for servers without InfluxDB). Same documents either way.
import { config } from '../config.ts';
import { influxHealth, readPoints, resetBucket, writePoints, type Point, type Row } from './influx.ts';
import { pgReadPoints, pgResetBucket, pgWritePoints } from './pgSeries.ts';

export const TS_STORE: 'influx' | 'postgres' = config.tsStore === 'postgres' ? 'postgres' : 'influx';

export const tsReset = (bucket: string) => (TS_STORE === 'postgres' ? pgResetBucket(bucket) : resetBucket(bucket));

export const tsWrite = (bucket: string, points: Point[], scopeTag: string) =>
  TS_STORE === 'postgres' ? pgWritePoints(bucket, points, scopeTag) : writePoints(bucket, points);

export const tsRead = (bucket: string, measurement: string, scopeTag: string, scope: string, tagKeys: string[], start: number, stop: number): Promise<Row[]> =>
  TS_STORE === 'postgres' ? pgReadPoints(bucket, measurement, scopeTag, scope, tagKeys, start, stop) : readPoints(bucket, measurement, scopeTag, scope, tagKeys, start, stop);

/** InfluxDB reachability, or true when the series live in PostgreSQL (checked with it). */
export const tsHealth = () => (TS_STORE === 'postgres' ? Promise.resolve(true) : influxHealth());
