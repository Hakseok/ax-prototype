// Processing records made on screens (D-77): adoptions, alert and claim actions, master edits,
// designer drafts. The app keeps each record set as one overlay document (D-04), stored here with a
// version for optimistic concurrency and a full history of every save. Views read the overlays as
// tables, merged with the seeded records where there is one, so the current state can be queried in SQL.
// OPENJSON keys come back in a binary collation, so the views cast them to the database collation.
import type sql from 'mssql';

export const STATE_KEY = /^[\w.-]{1,120}$/;

const logCols = `[at] NVARCHAR(16) '$.at', [user_id] NVARCHAR(24) '$.userId', [action] NVARCHAR(40) '$.action', [note] NVARCHAR(MAX) '$.note'`;

export const stateDdl = (): string[] => [
  `IF OBJECT_ID(N'dbo.assistant_log', N'U') IS NOT NULL DROP TABLE dbo.[assistant_log];`,
  `CREATE TABLE dbo.[assistant_log] (
  [id] BIGINT IDENTITY(1, 1) NOT NULL,
  [asked_at] DATETIME2(0) NOT NULL CONSTRAINT [DF_assistant_log_asked_at] DEFAULT SYSDATETIME(),
  [user_id] NVARCHAR(24) NULL,
  [site_ids] NVARCHAR(60) NULL,
  [question] NVARCHAR(400) NOT NULL,
  [route] NVARCHAR(12) NOT NULL,
  [tools] NVARCHAR(MAX) NULL CHECK ([tools] IS NULL OR ISJSON([tools]) = 1),
  [verified] BIT NULL,
  [failures] NVARCHAR(MAX) NULL CHECK ([failures] IS NULL OR ISJSON([failures]) = 1),
  [answer] NVARCHAR(MAX) NULL,
  [model] NVARCHAR(60) NULL,
  [ms_total] INT NULL,
  [ms_llm] INT NULL,
  CONSTRAINT [PK_assistant_log] PRIMARY KEY ([id])
);`,
  `EXEC sp_addextendedproperty N'MS_Description', N'AI 도우미 질문 기록(D-78): 처리 경로(rule 규칙·llm 로컬 LLM·table 검증 실패로 표·guide 지원 범위 안내·scope 권한 거절·error), 호출한 도구와 인자, 응답 검증 결과, 응답 시간. asked_at은 실제 시각', N'SCHEMA', N'dbo', N'TABLE', N'assistant_log';`,
  `IF OBJECT_ID(N'dbo.app_state_history', N'U') IS NOT NULL DROP TABLE dbo.[app_state_history];`,
  `IF OBJECT_ID(N'dbo.app_state', N'U') IS NOT NULL DROP TABLE dbo.[app_state];`,
  `CREATE TABLE dbo.[app_state] (
  [state_key] NVARCHAR(120) NOT NULL,
  [body] NVARCHAR(MAX) NOT NULL CHECK (ISJSON([body]) = 1),
  [version] INT NOT NULL,
  [saved_by] NVARCHAR(24) NULL,
  [saved_at] DATETIME2(0) NOT NULL CONSTRAINT [DF_app_state_saved_at] DEFAULT SYSDATETIME(),
  CONSTRAINT [PK_app_state] PRIMARY KEY ([state_key])
);`,
  `EXEC sp_addextendedproperty N'MS_Description', N'화면 처리 기록(덧씌우기 문서, D-77). saved_at은 실제 저장 시각, 기록 안의 시각은 시연 현재(D-12)', N'SCHEMA', N'dbo', N'TABLE', N'app_state';`,
  `CREATE TABLE dbo.[app_state_history] (
  [id] BIGINT IDENTITY(1, 1) NOT NULL,
  [state_key] NVARCHAR(120) NOT NULL,
  [version] INT NOT NULL,
  [body] NVARCHAR(MAX) NULL,
  [saved_by] NVARCHAR(24) NULL,
  [saved_at] DATETIME2(0) NOT NULL CONSTRAINT [DF_app_state_history_saved_at] DEFAULT SYSDATETIME(),
  CONSTRAINT [PK_app_state_history] PRIMARY KEY ([id])
);`,
  `EXEC sp_addextendedproperty N'MS_Description', N'화면 처리 기록의 저장 이력. body가 NULL이면 초기화', N'SCHEMA', N'dbo', N'TABLE', N'app_state_history';`,
  `CREATE OR ALTER VIEW dbo.v_ai_decision AS
SELECT d.[key] COLLATE DATABASE_DEFAULT AS ai_result_id, JSON_VALUE(d.value, '$.value') AS decision, JSON_VALUE(d.value, '$.reason') AS reason,
       JSON_VALUE(d.value, '$.by') AS decided_by, JSON_VALUE(d.value, '$.at') AS decided_at
FROM dbo.app_state s CROSS APPLY OPENJSON(s.body) d
WHERE s.state_key = N'ai-decisions';`,
  `CREATE OR ALTER VIEW dbo.v_alert_current AS
SELECT a.id, a.site_id, a.line_id, a.grade, a.title, a.occurred_at,
       COALESCE(JSON_VALUE(c.value, '$.state'), a.state) AS state,
       COALESCE(JSON_VALUE(c.value, '$.assignee'), a.assignee) AS assignee,
       COALESCE(JSON_VALUE(c.value, '$.ackAt'), CONVERT(NVARCHAR(16), a.ack_at, 126)) AS ack_at,
       COALESCE(JSON_VALUE(c.value, '$.closedAt'), CONVERT(NVARCHAR(16), a.closed_at, 126)) AS closed_at,
       CASE WHEN c.[key] IS NULL THEN 0 ELSE 1 END AS changed_on_screen
FROM dbo.alert a
LEFT JOIN (SELECT o.[key] COLLATE DATABASE_DEFAULT AS [key], o.value FROM dbo.app_state s CROSS APPLY OPENJSON(s.body) o WHERE s.state_key = N'alert-changes') c ON c.[key] = a.id;`,
  `CREATE OR ALTER VIEW dbo.v_work_order_current AS
SELECT w.id, w.site_id, w.line_id, w.equipment_id, w.wo_type, w.title,
       COALESCE(JSON_VALUE(u.value, '$.stage'), w.stage) AS stage,
       COALESCE(JSON_VALUE(u.value, '$.completedAt'), CONVERT(NVARCHAR(16), w.completed_at, 126)) AS completed_at,
       w.ai_result_id, CASE WHEN u.[key] IS NULL THEN 0 ELSE 1 END AS changed_on_screen, 0 AS added_on_screen
FROM dbo.work_order w
LEFT JOIN (SELECT o.[key] COLLATE DATABASE_DEFAULT AS [key], o.value FROM dbo.app_state s CROSS APPLY OPENJSON(s.body, '$.updated') o WHERE s.state_key = N'work-orders') u ON u.[key] = w.id
UNION ALL
SELECT a.id, a.site_id, a.line_id, a.equipment_id, a.wo_type, a.title, COALESCE(JSON_VALUE(u.value, '$.stage'), a.stage), a.completed_at,
       a.ai_result_id, CASE WHEN u.[key] IS NULL THEN 0 ELSE 1 END, 1
FROM dbo.app_state s
CROSS APPLY OPENJSON(s.body, '$.added') WITH (id NVARCHAR(24) '$.id', site_id NVARCHAR(8) '$.siteId', line_id NVARCHAR(16) '$.lineId',
  equipment_id NVARCHAR(24) '$.equipmentId', wo_type NVARCHAR(8) '$.type', title NVARCHAR(80) '$.title', stage NVARCHAR(16) '$.stage',
  completed_at NVARCHAR(16) '$.completedAt', ai_result_id NVARCHAR(32) '$.aiResultId') a
LEFT JOIN (SELECT o.[key] COLLATE DATABASE_DEFAULT AS [key], o.value FROM dbo.app_state s2 CROSS APPLY OPENJSON(s2.body, '$.updated') o WHERE s2.state_key = N'work-orders') u ON u.[key] = a.id
WHERE s.state_key = N'work-orders';`,
  `CREATE OR ALTER VIEW dbo.v_claim_current AS
SELECT c.id, c.site_id, c.customer_id, c.product_id, c.title, c.received_at,
       COALESCE(JSON_VALUE(u.value, '$.stage'), c.stage) AS stage, CASE WHEN u.[key] IS NULL THEN 0 ELSE 1 END AS changed_on_screen
FROM dbo.claim c
LEFT JOIN (SELECT o.[key] COLLATE DATABASE_DEFAULT AS [key], o.value FROM dbo.app_state s CROSS APPLY OPENJSON(s.body, '$.updated') o WHERE s.state_key = N'claims') u ON u.[key] = c.id;`,
  `CREATE OR ALTER VIEW dbo.v_processing_log AS
SELECT N'알림' AS target_type, c.[key] COLLATE DATABASE_DEFAULT AS target_id, l.*
FROM dbo.app_state s CROSS APPLY OPENJSON(s.body) c CROSS APPLY OPENJSON(c.value, '$.log') WITH (${logCols}) l
WHERE s.state_key = N'alert-changes'
UNION ALL
SELECT N'정비 오더', u.[key] COLLATE DATABASE_DEFAULT, l.*
FROM dbo.app_state s CROSS APPLY OPENJSON(s.body, '$.updated') u CROSS APPLY OPENJSON(u.value, '$.log') WITH (${logCols}) l
WHERE s.state_key = N'work-orders'
UNION ALL
SELECT N'정비 오더', JSON_VALUE(a.value, '$.id'), l.*
FROM dbo.app_state s CROSS APPLY OPENJSON(s.body, '$.added') a CROSS APPLY OPENJSON(a.value, '$.log') WITH (${logCols}) l
WHERE s.state_key = N'work-orders'
UNION ALL
SELECT N'클레임', u.[key] COLLATE DATABASE_DEFAULT, l.*
FROM dbo.app_state s CROSS APPLY OPENJSON(s.body, '$.updated') u CROSS APPLY OPENJSON(u.value, '$.log') WITH (${logCols}) l
WHERE s.state_key = N'claims'
UNION ALL
SELECT N'AI 결과', d.[key] COLLATE DATABASE_DEFAULT, JSON_VALUE(d.value, '$.at'), JSON_VALUE(d.value, '$.by'), JSON_VALUE(d.value, '$.value'), JSON_VALUE(d.value, '$.reason')
FROM dbo.app_state s CROSS APPLY OPENJSON(s.body) d
WHERE s.state_key = N'ai-decisions';`,
  `CREATE OR ALTER VIEW dbo.v_change_log AS
SELECT e.* FROM dbo.app_state s
CROSS APPLY OPENJSON(s.body) WITH (id NVARCHAR(40) '$.id', [at] NVARCHAR(16) '$.at', user_id NVARCHAR(24) '$.userId',
  data_source NVARCHAR(60) '$.dataSource', target_id NVARCHAR(60) '$.targetId', field NVARCHAR(60) '$.field',
  before_value NVARCHAR(MAX) '$.before', after_value NVARCHAR(MAX) '$.after') e
WHERE s.state_key = N'change-log';`,
  `CREATE OR ALTER VIEW dbo.v_audit_log AS
SELECT e.* FROM dbo.app_state s
CROSS APPLY OPENJSON(s.body) WITH (id NVARCHAR(40) '$.id', [at] NVARCHAR(16) '$.at', user_id NVARCHAR(24) '$.userId',
  [action] NVARCHAR(10) '$.action', screen_id NVARCHAR(16) '$.screenId', [target] NVARCHAR(200) '$.target', detail NVARCHAR(MAX) '$.detail') e
WHERE s.state_key = N'audit-log';`
];

export interface StateRow {
  key: string;
  value: unknown;
  version: number;
}

export async function readState(pool: sql.ConnectionPool): Promise<StateRow[]> {
  const res = await pool.request().query('SELECT state_key, body, version FROM dbo.app_state ORDER BY state_key');
  return (res.recordset as { state_key: string; body: string; version: number }[]).map((r) => ({
    key: r.state_key,
    value: JSON.parse(r.body),
    version: r.version
  }));
}

/** Save when the stored version is still `version`; otherwise return the newer row (conflict). */
export async function writeState(pool: sql.ConnectionPool, key: string, value: unknown, version: number, userId: string | null) {
  const res = await pool
    .request()
    .input('key', key)
    .input('body', JSON.stringify(value))
    .input('version', version)
    .input('by', userId)
    .query(`SET XACT_ABORT ON;
BEGIN TRAN;
DECLARE @cur INT = (SELECT version FROM dbo.app_state WITH (UPDLOCK, HOLDLOCK) WHERE state_key = @key);
IF ISNULL(@cur, 0) <> @version
BEGIN
  SELECT CAST(0 AS BIT) AS ok, version, body FROM dbo.app_state WHERE state_key = @key;
  ROLLBACK;
END
ELSE
BEGIN
  IF @cur IS NULL
    INSERT dbo.app_state (state_key, body, version, saved_by) VALUES (@key, @body, 1, @by);
  ELSE
    UPDATE dbo.app_state SET body = @body, version = @version + 1, saved_by = @by, saved_at = SYSDATETIME() WHERE state_key = @key;
  INSERT dbo.app_state_history (state_key, version, body, saved_by) VALUES (@key, @version + 1, @body, @by);
  COMMIT;
  SELECT CAST(1 AS BIT) AS ok, @version + 1 AS version, NULL AS body;
END`);
  const row = res.recordset[0] as { ok: boolean; version: number; body: string | null };
  return row.ok ? { ok: true as const, version: row.version } : { ok: false as const, version: row.version, value: JSON.parse(row.body!) };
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

export async function writeAssistantLog(pool: sql.ConnectionPool, l: AssistantLog) {
  if (!ROUTES.has(l.route) || typeof l.question !== 'string' || !l.question.trim()) throw new Error('잘못된 기록입니다');
  await pool
    .request()
    .input('user', l.userId)
    .input('sites', (l.siteIds ?? []).join(',').slice(0, 60))
    .input('q', l.question.slice(0, 400))
    .input('route', l.route)
    .input('tools', l.tools === undefined || l.tools === null ? null : JSON.stringify(l.tools))
    .input('verified', l.verified)
    .input('failures', JSON.stringify(l.failures ?? []))
    .input('answer', l.answer ?? null)
    .input('model', l.model)
    .input('total', l.msTotal)
    .input('llm', l.msLlm)
    .query(`INSERT dbo.assistant_log (user_id, site_ids, question, route, tools, verified, failures, answer, model, ms_total, ms_llm)
VALUES (@user, @sites, @q, @route, @tools, @verified, @failures, @answer, @model, @total, @llm);`);
}

/** Reset one record set (the screen's 초기화); the history keeps a NULL row. */
export async function deleteState(pool: sql.ConnectionPool, key: string, userId: string | null) {
  await pool.request().input('key', key).input('by', userId).query(`SET XACT_ABORT ON;
BEGIN TRAN;
DECLARE @cur INT = (SELECT version FROM dbo.app_state WITH (UPDLOCK, HOLDLOCK) WHERE state_key = @key);
DELETE dbo.app_state WHERE state_key = @key;
IF @cur IS NOT NULL INSERT dbo.app_state_history (state_key, version, body, saved_by) VALUES (@key, 0, NULL, @by);
COMMIT;`);
}
