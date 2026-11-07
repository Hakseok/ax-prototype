// Connection settings for DB mode. Defaults match db/docker-compose.yml (local demo values, not secrets).
const env = (name: string, fallback: string) => process.env[name] ?? fallback;

export const config = {
  port: Number(env('AX_API_PORT', '8787')),
  sql: {
    server: env('AX_SQL_HOST', 'localhost'),
    port: Number(env('AX_SQL_PORT', '1433')),
    user: env('AX_SQL_USER', 'sa'),
    password: env('AX_SQL_PASSWORD', 'AxDemo!2026'),
    database: env('AX_SQL_DATABASE', 'ax_demo')
  },
  influx: {
    url: env('AX_INFLUX_URL', 'http://localhost:8086'),
    token: env('AX_INFLUX_TOKEN', 'ax-demo-token'),
    org: env('AX_INFLUX_ORG', 'ax-demo')
  },
  /** Site wall-clock offset. Source timestamps are local times without an offset (KST). */
  utcOffsetMin: 9 * 60
};
