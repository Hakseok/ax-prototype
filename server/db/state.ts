// Processing records made on screens (D-77): adoptions, alert and claim actions, master edits,
// designer drafts. The app keeps each record set as one overlay document (D-04), stored here with a
// version for optimistic concurrency and a full history of every save. Views read the overlays as
// tables, merged with the seeded records where there is one, so the current state can be queried in SQL.
// Also the AI assistant's question log (D-78). PostgreSQL since D-79.
import { run, transaction, type Pool } from './sql.ts';

export const STATE_KEY = /^[\w.-]{1,120}$/;

/** Local wall-clock text of a TIMESTAMP column, as the documents write it. */
const hm = (col: string) => `to_char(${col}, 'YYYY-MM-DD"T"HH24:MI')`;
/** Log entries [{at, userId, action, note}] of a JSON array. */
const logOf = (arr: string) =>
  `json_array_elements(${arr}) l(e)`;
const logCols = `l.e->>'at' AS at, l.e->>'userId' AS user_id, l.e->>'action' AS action, l.e->>'note' AS note`;
/** Entries of a JSON object member of app_state.body: (key, value). */
const entries = (stateKey: string, path = '') =>
  `(SELECT o.key, o.value FROM app_state s, json_each(s.body${path ? `->'${path}'` : ''}) o WHERE s.state_key = '${stateKey}')`;

export const stateDdl = (): string[] => [
  `DROP TABLE IF EXISTS assistant_log;`,
  `CREATE TABLE assistant_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  asked_at TIMESTAMP(0) NOT NULL DEFAULT LOCALTIMESTAMP(0),
  user_id VARCHAR(24) NULL,
  site_ids VARCHAR(60) NULL,
  question VARCHAR(400) NOT NULL,
  route VARCHAR(12) NOT NULL,
  tools JSON NULL,
  verified BOOLEAN NULL,
  failures JSON NULL,
  answer TEXT NULL,
  model VARCHAR(60) NULL,
  ms_total INTEGER NULL,
  ms_llm INTEGER NULL
);`,
  `COMMENT ON TABLE assistant_log IS 'AI 도우미 질문 기록(D-78): 처리 경로(rule 규칙·llm 로컬 LLM·table 검증 실패로 표·guide 지원 범위 안내·scope 권한 거절·error), 호출한 도구와 인자, 응답 검증 결과, 응답 시간. asked_at은 실제 시각';`,
  `DROP TABLE IF EXISTS app_state_history;`,
  `DROP TABLE IF EXISTS app_state CASCADE;`,
  `CREATE TABLE app_state (
  state_key VARCHAR(120) PRIMARY KEY,
  body JSON NOT NULL,
  version INTEGER NOT NULL,
  saved_by VARCHAR(24) NULL,
  saved_at TIMESTAMP(0) NOT NULL DEFAULT LOCALTIMESTAMP(0)
);`,
  `COMMENT ON TABLE app_state IS '화면 처리 기록(덧씌우기 문서, D-77). saved_at은 실제 저장 시각, 기록 안의 시각은 시연 현재(D-12)';`,
  `CREATE TABLE app_state_history (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  state_key VARCHAR(120) NOT NULL,
  version INTEGER NOT NULL,
  body JSON NULL,
  saved_by VARCHAR(24) NULL,
  saved_at TIMESTAMP(0) NOT NULL DEFAULT LOCALTIMESTAMP(0)
);`,
  `COMMENT ON TABLE app_state_history IS '화면 처리 기록의 저장 이력. body가 NULL이면 초기화';`,
  `CREATE OR REPLACE VIEW v_ai_decision AS
SELECT d.key AS ai_result_id, d.value->>'value' AS decision, d.value->>'reason' AS reason,
       d.value->>'by' AS decided_by, d.value->>'at' AS decided_at
FROM ${entries('ai-decisions')} d;`,
  `CREATE OR REPLACE VIEW v_alert_current AS
SELECT a.id, a.site_id, a.line_id, a.grade, a.title, a.occurred_at,
       COALESCE(c.value->>'state', a.state) AS state,
       COALESCE(c.value->>'assignee', a.assignee) AS assignee,
       COALESCE(c.value->>'ackAt', ${hm('a.ack_at')}) AS ack_at,
       COALESCE(c.value->>'closedAt', ${hm('a.closed_at')}) AS closed_at,
       (c.key IS NOT NULL) AS changed_on_screen
FROM alert a LEFT JOIN ${entries('alert-changes')} c ON c.key = a.id;`,
  `CREATE OR REPLACE VIEW v_work_order_current AS
SELECT w.id, w.site_id, w.line_id, w.equipment_id, w.wo_type, w.title,
       COALESCE(u.value->>'stage', w.stage) AS stage,
       COALESCE(u.value->>'completedAt', ${hm('w.completed_at')}) AS completed_at,
       w.ai_result_id, (u.key IS NOT NULL) AS changed_on_screen, FALSE AS added_on_screen
FROM work_order w LEFT JOIN ${entries('work-orders', 'updated')} u ON u.key = w.id
UNION ALL
SELECT a.e->>'id', a.e->>'siteId', a.e->>'lineId', a.e->>'equipmentId', a.e->>'type', a.e->>'title',
       COALESCE(u.value->>'stage', a.e->>'stage'), COALESCE(u.value->>'completedAt', a.e->>'completedAt'),
       a.e->>'aiResultId', (u.key IS NOT NULL), TRUE
FROM app_state s CROSS JOIN json_array_elements(s.body->'added') a(e)
LEFT JOIN ${entries('work-orders', 'updated')} u ON u.key = a.e->>'id'
WHERE s.state_key = 'work-orders';`,
  `CREATE OR REPLACE VIEW v_claim_current AS
SELECT c.id, c.site_id, c.customer_id, c.product_id, c.title, c.received_at,
       COALESCE(u.value->>'stage', c.stage) AS stage, (u.key IS NOT NULL) AS changed_on_screen
FROM claim c LEFT JOIN ${entries('claims', 'updated')} u ON u.key = c.id;`,
  `CREATE OR REPLACE VIEW v_processing_log AS
SELECT '알림'::text AS target_type, c.key AS target_id, ${logCols}
FROM ${entries('alert-changes')} c CROSS JOIN ${logOf("c.value->'log'")}
UNION ALL
SELECT '정비 오더', u.key, ${logCols}
FROM ${entries('work-orders', 'updated')} u CROSS JOIN ${logOf("u.value->'log'")}
UNION ALL
SELECT '정비 오더', a.e->>'id', ${logCols}
FROM app_state s CROSS JOIN json_array_elements(s.body->'added') a(e) CROSS JOIN ${logOf("a.e->'log'")}
WHERE s.state_key = 'work-orders'
UNION ALL
SELECT '클레임', u.key, ${logCols}
FROM ${entries('claims', 'updated')} u CROSS JOIN ${logOf("u.value->'log'")}
UNION ALL
SELECT 'AI 결과', d.key, d.value->>'at', d.value->>'by', d.value->>'value', d.value->>'reason'
FROM ${entries('ai-decisions')} d;`,
  `CREATE OR REPLACE VIEW v_change_log AS
SELECT e->>'id' AS id, e->>'at' AS at, e->>'userId' AS user_id, e->>'dataSource' AS data_source, e->>'targetId' AS target_id,
       e->>'field' AS field, e->>'before' AS before_value, e->>'after' AS after_value
FROM app_state s CROSS JOIN json_array_elements(s.body) x(e)
WHERE s.state_key = 'change-log';`,
  `CREATE OR REPLACE VIEW v_audit_log AS
SELECT e->>'id' AS id, e->>'at' AS at, e->>'userId' AS user_id, e->>'action' AS action, e->>'screenId' AS screen_id,
       e->>'target' AS target, e->>'detail' AS detail
FROM app_state s CROSS JOIN json_array_elements(s.body) x(e)
WHERE s.state_key = 'audit-log';`
];

export interface StateRow {
  key: string;
  value: unknown;
  version: number;
}

export async function readState(pool: Pool): Promise<StateRow[]> {
  const rows = await run<{ state_key: string; body: string; version: number }>(pool, 'SELECT state_key, body, version FROM app_state ORDER BY state_key');
  return rows.map((r) => ({ key: r.state_key, value: JSON.parse(r.body), version: r.version }));
}

/** Save when the stored version is still `version`; otherwise return the newer row (conflict). */
export async function writeState(pool: Pool, key: string, value: unknown, version: number, userId: string | null) {
  return transaction(pool, async (c) => {
    const [cur] = await run<{ version: number; body: string }>(c, 'SELECT version, body FROM app_state WHERE state_key = @key FOR UPDATE', { key });
    const conflict = (row?: { version: number; body: string }) =>
      ({ ok: false as const, version: row?.version ?? 0, value: row ? JSON.parse(row.body) : null });
    if ((cur?.version ?? 0) !== version) return conflict(cur);
    const body = JSON.stringify(value);
    const next = version + 1;
    if (cur) {
      await run(c, 'UPDATE app_state SET body = @body, version = @next, saved_by = @by, saved_at = LOCALTIMESTAMP(0) WHERE state_key = @key', { key, body, next, by: userId });
    } else {
      // Two first saves of a new key at once: the second finds the row and reports a conflict.
      const inserted = await run(c, 'INSERT INTO app_state (state_key, body, version, saved_by) VALUES (@key, @body, 1, @by) ON CONFLICT (state_key) DO NOTHING RETURNING version', { key, body, by: userId });
      if (!inserted.length) {
        const [now] = await run<{ version: number; body: string }>(c, 'SELECT version, body FROM app_state WHERE state_key = @key', { key });
        return conflict(now);
      }
    }
    await run(c, 'INSERT INTO app_state_history (state_key, version, body, saved_by) VALUES (@key, @next, @body, @by)', { key, next, body, by: userId });
    return { ok: true as const, version: next };
  });
}

export interface AssistantLog {
  userId: string | null;
  siteIds: string[];
  question: string;
  route: 'rule' | 'llm' | 'table' | 'guide' | 'scope' | 'error';
  tools: unknown;
  verified: boolean | null;
  failures: string[];
  answer: string;
  model: string | null;
  msTotal: number | null;
  msLlm: number | null;
}

const ROUTES = new Set(['rule', 'llm', 'table', 'guide', 'scope', 'error']);

export async function writeAssistantLog(pool: Pool, l: AssistantLog) {
  if (!ROUTES.has(l.route) || typeof l.question !== 'string' || !l.question.trim()) throw new Error('잘못된 기록입니다');
  await run(
    pool,
    `INSERT INTO assistant_log (user_id, site_ids, question, route, tools, verified, failures, answer, model, ms_total, ms_llm)
VALUES (@user, @sites, @q, @route, @tools, @verified, @failures, @answer, @model, @total, @llm)`,
    {
      user: l.userId,
      sites: (l.siteIds ?? []).join(',').slice(0, 60),
      q: l.question.slice(0, 400),
      route: l.route,
      tools: l.tools === undefined || l.tools === null ? null : JSON.stringify(l.tools),
      verified: l.verified,
      failures: JSON.stringify(l.failures ?? []),
      answer: l.answer ?? null,
      model: l.model,
      total: l.msTotal,
      llm: l.msLlm
    }
  );
}

/** Reset one record set (the screen's 초기화); the history keeps a NULL row. */
export async function deleteState(pool: Pool, key: string, userId: string | null) {
  await transaction(pool, async (c) => {
    const [cur] = await run(c, 'DELETE FROM app_state WHERE state_key = @key RETURNING version', { key });
    if (cur) await run(c, 'INSERT INTO app_state_history (state_key, version, body, saved_by) VALUES (@key, 0, NULL, @by)', { key, by: userId });
  });
}
