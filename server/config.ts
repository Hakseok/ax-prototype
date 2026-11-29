// Connection settings for DB mode. Defaults match db/docker-compose.yml (local demo values, not secrets).
const env = (name: string, fallback: string) => process.env[name] ?? fallback;

export const config = {
  port: Number(env('AX_API_PORT', '8787')),
  /** PostgreSQL (D-79): records, master data, processing records. Shared server, own database and schema. */
  pg: {
    host: env('AX_PG_HOST', 'localhost'),
    port: Number(env('AX_PG_PORT', '5432')),
    user: env('AX_PG_USER', 'ax_app'),
    password: env('AX_PG_PASSWORD', 'AxDemo!2026'),
    database: env('AX_PG_DATABASE', 'ax_demo'),
    /** All ax-prototype tables live in this schema, so a shared server keeps them apart. */
    schema: env('AX_PG_SCHEMA', 'ax'),
    /** Maintenance database used only to create `database` when it does not exist yet. */
    adminDatabase: env('AX_PG_ADMIN_DATABASE', 'postgres')
  },
  /** Time-series store (D-85): influx (default) or postgres for servers without InfluxDB. */
  tsStore: env('AX_TS_STORE', 'influx'),
  influx: {
    url: env('AX_INFLUX_URL', 'http://localhost:8086'),
    token: env('AX_INFLUX_TOKEN', 'ax-demo-token'),
    org: env('AX_INFLUX_ORG', 'ax-demo')
  },
  /** Local language model for the AI assistant (D-78). Ollama runs on the same PC. */
  llm: {
    url: env('AX_OLLAMA_URL', 'http://localhost:11434'),
    model: env('AX_LLM_MODEL', 'qwen3:4b-instruct'),
    keepAlive: env('AX_LLM_KEEP_ALIVE', '60m'),
    timeoutMs: Number(env('AX_LLM_TIMEOUT_MS', '120000'))
  },
  /** Site wall-clock offset. Source timestamps are local times without an offset (KST). */
  utcOffsetMin: 9 * 60
};
