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
