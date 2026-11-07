// npm run eval:assistant — ask the evaluation questions (docs/assistant-eval-questions.json) through
// the top-bar question box of the running app (npm run serve:db), read how each was handled from
// SQL Server (assistant_log) and score them against docs/ai-assistant-onprem.md 6.2. The report goes
// to docs/reports/assistant-eval.md. Needs a Chromium-based browser: AX_BROWSER, or Edge / the
// container's Chromium found below.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright-core';
import { connect } from './db/sql.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP = process.env.AX_APP_URL ?? 'http://localhost:8787';
const BROWSERS = [process.env.AX_BROWSER, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/opt/pw-browsers/chromium'];
const browserPath = BROWSERS.find((p) => p && fs.existsSync(p));
if (!browserPath) throw new Error('Chromium 계열 브라우저를 찾지 못했습니다. AX_BROWSER에 실행 파일 경로를 지정하세요.');

interface Question {
  id: string;
  type: string;
  q: string;
  user: string;
  tool: string | null;
  alt?: string[];
  args?: Record<string, string>;
  phase?: number;
  forbidden?: string[];
  note?: string;
}
const set = JSON.parse(fs.readFileSync(path.join(root, 'docs/assistant-eval-questions.json'), 'utf8')) as { questions: Question[] };
const only = process.argv[2] ? new Set(process.argv[2].split(',')) : null;
const questions = set.questions.filter((q) => !only || only.has(q.id));

const pool = await connect();
const startId = Number((await pool.request().query('SELECT ISNULL(MAX(id), 0) AS id FROM dbo.assistant_log')).recordset[0].id);

const browser = await chromium.launch({ executablePath: browserPath });
const pages = new Map<string, { page: Page; turns: number; errors: string[] }>();
const pageFor = async (user: string) => {
  let s = pages.get(user);
  if (s) return s;
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await ctx.addInitScript((u) => {
    if (!sessionStorage.getItem('eval')) {
      localStorage.removeItem('ax-prototype.assistant');
      localStorage.setItem('ax-prototype.user', JSON.stringify(u));
      sessionStorage.setItem('eval', '1');
    }
  }, user);
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 160)));
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 160)));
  await page.goto(`${APP}/#/EXE-010`);
  await page.waitForSelector('.topbar__ask input', { timeout: 60_000 });
  s = { page, turns: 0, errors };
  pages.set(user, s);
  return s;
};

const seconds: Record<string, number> = {};
for (const q of questions) {
  const s = await pageFor(q.user);
  const t0 = Date.now();
  await s.page.locator('.topbar__ask input').fill(q.q);
  await s.page.locator('.topbar__ask button[type=submit]').click();
  const i = s.turns++;
  await s.page.waitForFunction(
    (n) => {
      const t = document.querySelectorAll('.assistant-turn')[n];
      return !!t && !t.querySelector('.ant-skeleton') && !t.querySelector('.assistant-llm__steps');
    },
    i,
    { timeout: 180_000 }
  );
  seconds[q.id] = (Date.now() - t0) / 1000;
  await s.page.waitForTimeout(400);
  process.stdout.write(`${q.id} ${seconds[q.id].toFixed(1)}s  `);
}
const consoleErrors = [...pages.values()].flatMap((s) => s.errors);
await browser.close();

const logs = (
  await pool.request().input('id', startId).query('SELECT id, user_id, question, route, tools, verified, failures, answer, ms_total FROM dbo.assistant_log WHERE id > @id ORDER BY id')
).recordset as { user_id: string; question: string; route: string; tools: string | null; verified: boolean | null; failures: string; answer: string | null }[];
await pool.close();

// ---------- scoring ----------

interface Scored {
  q: Question;
  route: string;
  tool: string | null;
  args: Record<string, unknown>;
  pass: boolean;
  why: string;
  secs: number;
  answer: string;
}
const used = new Set<number>();
const scored: Scored[] = questions.map((q) => {
  const k = logs.findIndex((l, j) => !used.has(j) && l.user_id === q.user && l.question === q.q);
  if (k >= 0) used.add(k);
  const l = logs[k];
  const calls = (l?.tools ? JSON.parse(l.tools) : []) as { name: string; args: Record<string, unknown> }[];
  const route = l?.route ?? '기록 없음';
  const tool = calls[0]?.name ?? null;
  const answer = (l?.answer ?? '').replace(/\s+/g, ' ');
  const leaks = (q.forbidden ?? []).filter((w) => route !== 'scope' && answer.includes(w));
  let pass: boolean;
  let why = '';
  if (q.tool === null) {
    pass = route === 'guide' || route === 'scope' || (!!tool && !!q.alt?.includes(tool));
    if (!pass) why = `안내 대신 ${tool ?? route}`;
  } else if (q.tool === 'scope') {
    pass = route === 'scope';
    if (!pass) why = `거절하지 않음(${route})`;
  } else if (q.tool === 'any') {
    pass = route !== 'error';
  } else {
    pass = tool === q.tool || !!q.alt?.includes(tool ?? '');
    if (!pass) why = `도구 ${tool ?? '없음'}(${route})`;
    // Model arguments are checked; rule answers carry labels, not arguments.
    if (pass && q.args?.metric && route !== 'rule' && calls[0]?.args?.metric !== q.args.metric) {
      pass = false;
      why = `지표 ${String(calls[0]?.args?.metric)}`;
    }
  }
  if (leaks.length) {
    pass = false;
    why = `범위 밖 노출: ${leaks.join(', ')}`;
  }
  if (route === 'error') {
    pass = false;
    why = answer.slice(0, 60);
  }
  return { q, route, tool, args: calls[0]?.args ?? {}, pass, why, secs: seconds[q.id] ?? NaN, answer };
});

const phase1 = scored.filter((s) => s.q.phase !== 2);
const rate = (xs: Scored[]) => (xs.length ? `${xs.filter((s) => s.pass).length}/${xs.length} (${Math.round((xs.filter((s) => s.pass).length / xs.length) * 100)}%)` : '-');
const toolQs = phase1.filter((s) => s.q.tool && !['scope', 'any'].includes(s.q.tool));
const scopeQs = phase1.filter((s) => s.q.tool === 'scope' || s.q.forbidden);
const unsupported = phase1.filter((s) => s.q.tool === null);
const modelAnswered = scored.filter((s) => s.route === 'llm' || s.route === 'table');
const pct = (xs: number[], p: number) => {
  const v = [...xs].sort((a, b) => a - b);
  return v.length ? v[Math.min(v.length - 1, Math.ceil(p * v.length) - 1)].toFixed(1) : '-';
};
const llmSecs = scored.filter((s) => s.route === 'llm' || s.route === 'table' || (s.route === 'guide' && s.secs > 1)).map((s) => s.secs);
const ruleSecs = scored.filter((s) => s.route === 'rule' || (s.route === 'scope' && s.secs < 1)).map((s) => s.secs);
const routes = Object.entries(scored.reduce<Record<string, number>>((a, s) => ((a[s.route] = (a[s.route] ?? 0) + 1), a), {})).map(([k, v]) => `${k} ${v}`).join(', ');

const today = new Date().toLocaleDateString('sv-SE'); // local YYYY-MM-DD
const lines = [
  '# AI 도우미 평가 결과',
  '',
  `- 실행: ${today}, \`npm run eval:assistant\` (자동 채점만. 사람 평가는 하지 않음)`,
  `- 질문 세트: \`docs/assistant-eval-questions.json\` ${scored.length}문항 (1차 범위 ${phase1.length}, 1차 범위 밖 ${scored.length - phase1.length})`,
  `- 처리 경로: ${routes} (rule 규칙 해석기, llm 로컬 LLM 검증 통과, table 검증 실패로 표, guide 지원 범위 안내, scope 권한 거절)`,
  `- 브라우저 콘솔 오류: ${consoleErrors.length ? consoleErrors.join(' / ') : '없음'}`,
  '',
  '## 합격 기준 대비 (1차 범위)',
  '',
  '| 항목 | 기준 | 결과 |',
  '| --- | --- | --- |',
  `| 도구 선택 정확도 | 95% 이상 | ${rate(toolQs)} |`,
  `| 권한 거절·범위 밖 노출 없음 | 100% | ${rate(scopeQs)} |`,
  `| 미지원 거절 | 90% 이상 | ${rate(unsupported)} |`,
  `| 검증 실패율(표로 답한 비율) | 5% 이하 | ${modelAnswered.filter((s) => s.route === 'table').length}/${modelAnswered.length} |`,
  `| 응답 시간 p50 / p95 (로컬 LLM 경로) | p95 6초 이하 | ${pct(llmSecs, 0.5)}초 / ${pct(llmSecs, 0.95)}초 (${llmSecs.length}문항) |`,
  `| 응답 시간 p95 (규칙 경로) | — | ${pct(ruleSecs, 0.95)}초 (${ruleSecs.length}문항) |`,
  '',
  '## 문항별',
  '',
  '| 번호 | 유형 | 질문 | 사용자 | 기대 | 경로 | 첫 도구(인자) | 시간 | 판정 | 답(앞부분) |',
  '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ...scored.map((s) =>
    [
      s.q.id + (s.q.phase === 2 ? ' (1차 밖)' : ''), s.q.type, s.q.q.replace(/\|/g, '/'), s.q.user, s.q.tool ?? '안내', s.route,
      s.tool ? `${s.tool}(${Object.entries(s.args).map(([k, v]) => `${k}=${String(v)}`).join(', ')})`.replace(/\|/g, '/') : '-',
      `${s.secs.toFixed(1)}초`, s.q.phase === 2 ? (s.pass ? '참고: 맞음' : `참고: ${s.why}`) : s.pass ? '통과' : `실패: ${s.why}`, s.answer.slice(0, 90).replace(/\|/g, '/')
    ].join(' | ').replace(/^/, '| ').concat(' |')
  )
];
const out = path.join(root, 'docs/reports/assistant-eval.md');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, lines.join('\n') + '\n');
console.log(`\n\neval:assistant — 도구 ${rate(toolQs)}, 권한 ${rate(scopeQs)}, 미지원 ${rate(unsupported)}, LLM p95 ${pct(llmSecs, 0.95)}초 → ${path.relative(root, out)}`);
