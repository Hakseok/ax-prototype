// Tools the local language model may call (D-78, docs/ai-assistant-onprem.md 3). Each tool wraps
// the calculation functions the screens use, so an answer shows the same values as the screens.
// Values reach the model already formatted for display ("77.3 %"); the answer checker accepts only
// numbers that appear in these results. Sites are checked against the user's permission here, not
// by the model.
import kpiDictionary from '../../docs/kpi-dictionary.md?raw';
import { company } from '../config';
import { fmt, mwon } from './assistant';
import type { AnswerLink } from './assistant';
import { energyWaste, healthOverview, rootCause } from './aiEngine';
import { riskFeed } from './executive';
import { lineBoard } from './lineMonitor';
import { loadLines, loadProducts } from './loaders';
import { LOSS_LABELS, totalsOf } from './metrics/oee';
import { METRICS, metric } from './metrics/catalog';
import { comparisonOf, periodOf, recentWindow, type PeriodKey } from './period';
import { getShifts, lineMap } from './production';
import { causeTarget } from './qualityAnalysis';
import { buildLedger } from './roi/ledger';
import { DAY, NOW, formatDateTime } from './time';
import type { Grade } from './types';
import { allClaims } from './workflows';

/** What the user may see and what is selected now. */
export interface ToolContext {
  allowedSites: string[];
  selectedSites: string[];
}

export type AnswerKind = 'money' | 'candidate' | 'forecast';

export interface ToolOutput {
  ok: boolean;
  /** Title of the evidence block, e.g. "OEE · 이번 달 · 4개 사업장". */
  title: string;
  /** What the model reads. Display strings only. */
  data: Record<string, unknown>;
  rows: { label: string; value: string }[];
  links: AnswerLink[];
  /** Set when a site outside the user's permission was asked for. */
  denied?: string;
  /** Marks the screen shows next to the answer: 시연용 amounts, cause candidates, forecasts. */
  kinds: AnswerKind[];
}

// ---------- arguments ----------

const PERIODS = ['today', 'thisWeek', 'last7', 'thisMonth', 'last30days', 'thisYear'] as const;
type ToolPeriod = (typeof PERIODS)[number];

const periodArg = (v: unknown, fallback: ToolPeriod) => {
  const key = (PERIODS as readonly string[]).includes(String(v)) ? (v as ToolPeriod) : fallback;
  if (key === 'last7') return { key, label: '최근 7일', from: NOW - 7 * DAY, to: NOW };
  const p = periodOf(key as PeriodKey);
  return { key, label: p.label, from: p.from, to: p.to };
};

class ScopeDenied extends Error {}
class BadArgument extends Error {}

const short = (name: string) => name.replace(/공장$/, '');

/** "아산공장", "아산", "ASN", "전사" or nothing → site ids, checked against the permission. */
export const resolveSites = (v: unknown, ctx: ToolContext): string[] => {
  const s = String(v ?? '').trim();
  if (!s) return ctx.selectedSites;
  if (/^(전사|전체|모든|all|company)/i.test(s)) return ctx.allowedSites;
  const site = company.sites.find((x) => s === x.id || s.includes(x.name) || s.includes(short(x.name)));
  if (!site) throw new BadArgument(`사업장 "${s}"을(를) 모릅니다. 사업장: ${company.sites.map((x) => x.name).join(', ')}, 또는 전사`);
  if (!ctx.allowedSites.includes(site.id)) {
    const names = company.sites.filter((x) => ctx.allowedSites.includes(x.id)).map((x) => x.name).join(', ');
    throw new ScopeDenied(`${site.name}은(는) 이 사용자의 조회 범위가 아니어서 답하지 않습니다. 조회할 수 있는 사업장: ${names}.`);
  }
  return [site.id];
};

const sitesText = (ids: string[]) => (ids.length > 1 ? `${ids.length}개 사업장` : company.sites.find((s) => s.id === ids[0])?.name ?? ids[0]);
const siteParam = (ids: string[]) => (ids.length > 1 ? 'ALL' : ids[0]);
const pct = (v: number) => `${Math.round(v * 100)}%`;
const GRADE: Record<Grade, string> = { critical: '긴급', warning: '주의', info: '참고' };
const AGGREGATION: Record<string, string> = { sum: '합', time: '시간 가중', qty: '수량 가중', ratio: '분자·분모 합', min: '최솟값', max: '최댓값' };

const metricArg = (v: unknown, allowed: readonly string[]) => {
  const id = String(v ?? '');
  if (!allowed.includes(id)) throw new BadArgument(`지표 "${id}"는 지원하지 않습니다. 지원: ${allowed.join(', ')}`);
  return id;
};

// ---------- definitions given to the model ----------

const VALUE_METRICS = [
  'oee', 'oee.availability', 'oee.performance', 'oee.quality', 'plan.attainment', 'quality.fpy', 'quality.ppmInternal', 'quality.ppmCustomer',
  'quality.cost', 'loss.downtimeCost', 'mnt.mtbf', 'mnt.mttr', 'delivery.otd', 'energy.electricity', 'energy.compressedAir', 'energy.kwhPerUnit',
  'energy.cost', 'production.good', 'ax.saving', 'ax.effect'
] as const;
const LINE_METRICS = ['oee', 'oee.availability', 'oee.performance', 'plan.attainment', 'quality.fpy', 'quality.ppmInternal'] as const;
const KPI_IDS = VALUE_METRICS;

// Kept short: the definitions are part of every prompt, and this PC reads about 70 prompt tokens a second.
const SITE = { type: 'string', description: '사업장 이름 또는 전사. 질문에 없으면 생략' };
const PERIOD = { type: 'string', enum: [...PERIODS] };
const metricEnum = (ids: readonly string[]) => ({ type: 'string', enum: [...ids] });
const fn = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties, required } }
});

/** Words people use for a metric besides its name (company usage, D-67). */
const SYNONYMS: Record<string, string> = {
  oee: '종합설비효율, 설비 효율', 'quality.fpy': '종합수율, 수율', 'quality.ppmInternal': '불량률, 공정 불량', 'quality.ppmCustomer': '고객 불량, 반품',
  'loss.downtimeCost': '정지 손실 금액', 'delivery.otd': '납기율', 'ax.saving': '이번 달 절감액, 절감액'
};
/** Metric names → ids, once, in the system prompt instead of in every tool. */
export const METRIC_GLOSSARY = VALUE_METRICS.map((id) => `${METRICS[id].label}${SYNONYMS[id] ? `(${SYNONYMS[id]})` : ''} → ${id}`).join('; ');

export const TOOL_DEFINITIONS = [
  fn('get_metric', '지표 값과 비교 기간 값', { metric: metricEnum(VALUE_METRICS), site: SITE, period: PERIOD }, ['metric']),
  fn('rank_lines', '지표가 가장 낮은·높은 라인과 손실 항목. 지표가 왜 낮은지 물을 때도', { metric: metricEnum(LINE_METRICS), site: SITE, period: PERIOD, order: { type: 'string', enum: ['low', 'high'] } }, ['metric', 'order']),
  fn('list_risks', '주요 리스크·급한 일과 영향 금액', { site: SITE }),
  fn('line_status', '지금 가동·정지·미수신 설비 대수와 멈춘 설비', { site: SITE }),
  fn('equipment_health', '특정 설비의 상태·건전성·고장 위험·잔여수명, 정비가 필요한 설비', { site: SITE }),
  fn('defect_cause', '불량(PPM)이 늘어난 제품과 원인 후보', { site: SITE, period: PERIOD }),
  fn('claim_lots', '처리 중인 고객 클레임과 로트', { site: SITE }),
  fn('energy_waste', '비생산 시간 에너지 낭비', { site: SITE }),
  fn('ax_effect', 'AX 효과 금액과 회수 시점', { site: SITE, period: PERIOD }),
  fn('explain_kpi', '지표의 뜻·정의·계산 방법. "OEE가 뭐야", "PPM은 어떻게 계산해"처럼 값이 아니라 의미를 물을 때', { metric: metricEnum(KPI_IDS) }, ['metric'])
];

export const TOOL_TITLES: Record<string, string> = {
  get_metric: '지표 값', rank_lines: '라인 순위', list_risks: '주요 리스크', line_status: '라인·설비 상태', equipment_health: '정비가 필요한 설비',
  defect_cause: '불량 원인 후보', claim_lots: '클레임과 관련 로트', energy_waste: '에너지 낭비', ax_effect: 'AX 효과', explain_kpi: '지표 정의'
};

// ---------- executors ----------

type Args = Record<string, unknown>;
type Exec = (args: Args, ctx: ToolContext) => Promise<Omit<ToolOutput, 'ok'>>;

const out = (title: string, data: Record<string, unknown>, rows: ToolOutput['rows'], links: AnswerLink[], kinds: AnswerKind[] = []) => ({ title, data, rows, links, kinds });

const EXEC: Record<string, Exec> = {
  async get_metric(a, ctx) {
    const id = metricArg(a.metric, VALUE_METRICS);
    const sites = resolveSites(a.site, ctx);
    const p = periodArg(a.period, 'thisMonth');
    const scope = { siteIds: sites, from: p.from, to: p.to };
    const cmp = comparisonOf({ key: p.key === 'last7' ? 'custom' : (p.key as PeriodKey), label: p.label, from: p.from, to: p.to });
    const [cur, prev] = await Promise.all([metric(id, scope), metric(id, { ...scope, from: cmp.from, to: cmp.to })]);
    const def = METRICS[id];
    const money = def.unit === '원';
    return out(
      `${def.label} · ${p.label} · ${sitesText(sites)}`,
      { metric: def.label, value: fmt(id, cur), period: p.label, sites: sitesText(sites), compare: { basis: cmp.basis, value: fmt(id, prev) }, aggregation: AGGREGATION[def.aggregation], ...(money ? { note: '금액은 시연용 가상 단가' } : {}) },
      [{ label: `${p.label}`, value: fmt(id, cur) }, { label: cmp.basis, value: fmt(id, prev) }],
      [{ label: '경영 현황', to: `/EXE-010?site=${siteParam(sites)}` }],
      money ? ['money'] : []
    );
  },

  async rank_lines(a, ctx) {
    const id = metricArg(a.metric, LINE_METRICS);
    const sites = resolveSites(a.site, ctx);
    const p = periodArg(a.period, 'thisMonth');
    const def = METRICS[id];
    const low = (a.order ?? 'low') === 'low' ? def.higherIsBetter : !def.higherIsBetter;
    const lines = (await loadLines()).filter((l) => sites.includes(l.siteId));
    const vals = await Promise.all(lines.map(async (l) => ({ l, v: await metric(id, { siteIds: [l.siteId], lineIds: [l.id], from: p.from, to: p.to }) })));
    const valid = vals.filter((x): x is { l: (typeof lines)[number]; v: number } => x.v !== null).sort((x, y) => (low ? x.v - y.v : y.v - x.v));
    if (!valid.length) return out(`${def.label} 라인 순위`, { result: `${p.label} ${sitesText(sites)}에 생산 실적이 없습니다` }, [], []);
    const top = valid[0];
    const t = totalsOf(await getShifts({ siteIds: [top.l.siteId], lineIds: [top.l.id], from: p.from, to: p.to }), await lineMap());
    const losses = Object.entries(t.loss).sort((x, y) => y[1] - x[1]).slice(0, 2).map(([k, v]) => ({ loss: LOSS_LABELS[k as keyof typeof LOSS_LABELS], hours: `${(v / 60).toFixed(1)}시간` }));
    const ranked = valid.slice(0, 5).map((x, i) => ({ rank: `${i + 1}위`, line: x.l.name, value: fmt(id, x.v) }));
    return out(
      `${def.label} ${low ? '낮은' : '높은'} 라인 · ${p.label} · ${sitesText(sites)}`,
      { metric: def.label, order: low ? '낮은 순' : '높은 순', period: p.label, sites: sitesText(sites), lines: ranked, firstLineTopLosses: losses },
      [...ranked.map((r) => ({ label: `${r.rank} ${r.line}`, value: r.value })), ...losses.map((l) => ({ label: `${top.l.name} 손실 · ${l.loss}`, value: l.hours }))],
      [{ label: 'OEE·손실 분석', to: `/OPS-020?site=${top.l.siteId}&line=${top.l.id}` }, { label: '비가동 이력', to: `/OPS-050?site=${top.l.siteId}` }]
    );
  },

  async list_risks(a, ctx) {
    const sites = resolveSites(a.site, ctx);
    // Four risks and a short detail keep the prompt small (every prompt token costs time on a CPU).
    const risks = (await riskFeed(sites)).slice(0, 4);
    const impact = (r: (typeof risks)[number]) => (r.impactKrw ? `${mwon(r.impactKrw[0])}~${mwon(r.impactKrw[1])} 백만 원${r.impactNote ? ` · ${r.impactNote}` : ''}` : r.impactNote || '금액 산정 없음');
    const list = risks.map((r) => ({ level: GRADE[r.level], site: sitesText([r.siteId]), title: r.title, detail: r.detail.length > 70 ? `${r.detail.slice(0, 70)}…` : r.detail, impact: impact(r) }));
    return out(
      `주요 리스크 · ${sitesText(sites)}`,
      { sites: sitesText(sites), count: `${risks.length}건`, risks: list, note: '금액은 시연용 가상 단가' },
      list.map((r) => ({ label: `[${r.level}] ${r.title}`, value: r.impact })),
      risks.slice(0, 3).map((r) => r.link),
      risks.some((r) => r.impactKrw) ? ['money'] : []
    );
  },

  async line_status(a, ctx) {
    const sites = resolveSites(a.site, ctx);
    const boards = await Promise.all(sites.map(async (s) => ({ s, bands: await lineBoard(s) })));
    const count: Record<string, number> = { 가동: 0, 정지: 0, '계획 비가동': 0, 미수신: 0 };
    const notRunning: { site: string; line: string; machine: string; state: string; cause: string }[] = [];
    for (const { s, bands } of boards) {
      for (const b of bands) {
        for (const m of b.machines) {
          count[m.state]++;
          if (m.state === '정지' || m.state === '미수신') notRunning.push({ site: sitesText([s]), line: b.name, machine: m.name, state: m.state, cause: m.state === '정지' ? m.stop?.cause ?? '' : '수집 중단' });
        }
      }
    }
    const counts = Object.fromEntries(Object.entries(count).map(([k, v]) => [k, `${v}대`]));
    return out(
      `라인·설비 상태 · 현재 · ${sitesText(sites)}`,
      { at: `현재(${formatDateTime(NOW)})`, sites: sitesText(sites), counts, stoppedOrMissing: notRunning.slice(0, 12) },
      [...Object.entries(counts).map(([k, v]) => ({ label: k, value: v })), ...notRunning.slice(0, 8).map((m) => ({ label: `${m.state} · ${m.machine}`, value: `${m.line}${m.cause ? ` · ${m.cause}` : ''}` }))],
      [{ label: '라인 모니터링', to: `/OPS-030?site=${sites[0]}` }]
    );
  },

  async equipment_health(a, ctx) {
    const sites = resolveSites(a.site, ctx);
    const list = (await healthOverview(sites)).filter((h) => (h.level && h.level !== 'info') || h.payload.rul).slice(0, 5);
    const items = list.map((h) => ({
      equipment: h.target.label, site: sitesText([h.target.siteId]), level: h.level ? GRADE[h.level] : '정상', healthIndex: String(h.payload.index), failureMode: h.payload.failureMode,
      remainingLife: h.payload.rul ? `${h.payload.rul.p10}~${h.payload.rul.p90}일 (중앙값 ${h.payload.rul.p50}일, 예상)` : '추정 없음',
      conclusion: h.conclusion, confidence: pct(h.confidence)
    }));
    return out(
      `정비가 필요한 설비 · ${sitesText(sites)}`,
      { sites: sitesText(sites), count: `${list.length}대`, equipment: items, engine: '가상 엔진(설비 건전성)' },
      items.map((i) => ({ label: `${i.equipment} (${i.site})`, value: `건전성 ${i.healthIndex} · 잔여 ${i.remainingLife} · 신뢰도 ${i.confidence}` })),
      list.slice(0, 2).map((h) => ({ label: `${h.target.label} 진단`, to: `/MNT-011?site=${h.target.siteId}&id=${h.target.equipmentId}` })),
      ['forecast']
    );
  },

  async defect_cause(a, ctx) {
    const sites = resolveSites(a.site, ctx);
    const asked = periodArg(a.period, 'last30days');
    // Lot comparison needs the 14 days QUA-020 opens with; a shorter question widens to it.
    const w = recentWindow(14);
    const p = asked.from > w.from ? { ...asked, from: w.from, label: `최근 14일(로트 비교 최소 기간)` } : asked;
    const target = await causeTarget(sites, p.from, p.to);
    if (!target) return out('불량 원인 후보', { result: `${p.label} ${sitesText(sites)}에 생산 실적이 없습니다` }, [], []);
    const [products, lines] = await Promise.all([loadProducts(), loadLines()]);
    const pname = products.find((x) => x.id === target.productId)?.name ?? target.productId;
    const lname = lines.find((x) => x.id === target.lineId)?.name ?? target.lineId;
    const rc = await rootCause({ siteIds: [target.siteId], productId: target.productId, lineId: target.lineId, ...w });
    const cands = (rc?.payload.candidates ?? []).slice(0, 3).map((c, i) => ({ rank: `${i + 1}순위 후보`, cause: c.label, effectSize: Math.abs(c.effect).toFixed(2), confidence: pct(c.confidence) }));
    return out(
      `불량 원인 후보 · ${pname} · ${lname}`,
      {
        period: `${p.label}(변화) · 최근 14일(원인 비교)`, product: pname, line: lname, defectRateRise: `+${(target.rise * 100).toFixed(2)}%p`,
        candidates: cands.length ? cands : '원인 후보를 낼 만큼 로트 차이가 뚜렷하지 않음', caution: '원인 후보는 상관 분석 결과이며 인과는 현장 확인 필요', engine: '가상 엔진(원인 분석)'
      },
      [{ label: `${pname} · ${lname} 불량률 변화`, value: `+${(target.rise * 100).toFixed(2)}%p` }, ...cands.map((c) => ({ label: `${c.rank} ${c.cause}`, value: `영향 크기 ${c.effectSize} · 신뢰도 ${c.confidence}` }))],
      [{ label: '품질 원인 분석', to: `/QUA-020?site=${target.siteId}&f.productId=${target.productId}&f.lineId=${target.lineId}` }],
      ['candidate']
    );
  },

  async claim_lots(a, ctx) {
    const sites = resolveSites(a.site, ctx);
    const claims = (await allClaims()).filter((c) => sites.includes(c.siteId) && c.stage !== '종결').sort((x, y) => (x.receivedAt < y.receivedAt ? 1 : -1)).slice(0, 3);
    const list = claims.map((c) => ({ claim: c.id, title: c.title, qty: `${c.qty}개`, stage: c.stage, received: c.receivedAt.replace('T', ' '), lots: c.lotIds }));
    return out(
      `처리 중인 클레임 · ${sitesText(sites)}`,
      { sites: sitesText(sites), count: `${claims.length}건`, claims: list },
      list.map((c) => ({ label: `${c.title} (${c.stage})`, value: `${c.qty} · 로트 ${c.lots.length}개` })),
      claims.slice(0, 2).map((c) => ({ label: `${c.id} 추적`, to: `/QUA-030?site=${c.siteId}&id=${c.id}` }))
    );
  },

  async energy_waste(a, ctx) {
    const sites = resolveSites(a.site, ctx);
    const found = (await Promise.all(sites.map((s) => energyWaste(s)))).filter((x): x is NonNullable<typeof x> => !!x);
    const items = found.map((w) => ({ target: w.target.label, site: sitesText([w.target.siteId]), conclusion: w.conclusion, monthlyCost: `${(w.payload.monthlyCostKrw / 1e6).toFixed(1)} 백만 원`, confidence: pct(w.confidence) }));
    return out(
      `에너지 낭비 · ${sitesText(sites)}`,
      { sites: sitesText(sites), count: `${found.length}건`, findings: items, note: '금액은 시연용 가상 단가', engine: '가상 엔진(에너지 낭비 탐지)' },
      items.map((i) => ({ label: `${i.target} (${i.site})`, value: `월 ${i.monthlyCost} · 신뢰도 ${i.confidence}` })),
      found.slice(0, 2).map((w) => ({ label: '에너지 현황', to: `/ENG-010?site=${w.target.siteId}` })),
      found.length ? ['money'] : []
    );
  },

  async ax_effect(a, ctx) {
    const sites = resolveSites(a.site, ctx);
    const p = periodArg(a.period, 'thisYear');
    const l = await buildLedger(sites);
    const items = l.items.filter((i) => i.kind === '확정' || i.kind === '추정');
    const fromMonth = new Date(p.from).toISOString().slice(0, 7);
    const inPeriod = (i: (typeof items)[number]) => Object.entries(i.monthly).filter(([m]) => m >= fromMonth).reduce((x, [, v]) => x + v, 0);
    const total = items.reduce((x, i) => x + inPeriod(i), 0);
    const payback = l.payback.scope === 'site' ? '회수 시점은 전사 기준으로만 계산' : l.payback.month ? `${l.payback.month}${l.payback.projected ? '(예상)' : ''}` : '아직 예상 불가';
    const list = items.map((i) => ({ item: i.title, kind: i.kind, period: `${mwon(inPeriod(i))} 백만 원`, sinceGoLive: `${mwon(i.amount)} 백만 원` }));
    return out(
      `AX 효과 · ${p.label} · ${sitesText(sites)}`,
      { period: p.label, sites: sitesText(sites), effectInPeriod: `${mwon(total)} 백만 원(확정 + 추정)`, sinceGoLive: `${mwon(l.totals.counted)} 백만 원`, payback, items: list, note: '금액은 시연용 가상 단가' },
      [{ label: `${p.label} 합계`, value: `${mwon(total)} 백만 원` }, ...list.map((i) => ({ label: `${i.item} (${i.kind})`, value: i.period }))],
      [{ label: 'AX 성과·ROI', to: `/EXE-020?site=${siteParam(sites)}` }],
      ['money', ...(l.payback.projected ? (['forecast'] as AnswerKind[]) : [])]
    );
  },

  async explain_kpi(a) {
    const id = metricArg(a.metric, KPI_IDS);
    const row = kpiDictionary.split('\n').find((l) => l.startsWith(`| \`${id}\` |`));
    const cells = row ? row.split('|').slice(2, -1).map((c) => c.trim()) : [];
    const [name, formula, unit, aggregation, note] = cells;
    return out(
      `지표 정의 · ${METRICS[id].label}`,
      { metric: METRICS[id].label, name: name ?? METRICS[id].label, formula: formula ?? '사전에 없음', unit: unit ?? METRICS[id].unit, aggregation: aggregation ?? AGGREGATION[METRICS[id].aggregation], note: note ?? '', source: 'docs/kpi-dictionary.md' },
      [{ label: '이름', value: name ?? METRICS[id].label }, { label: '계산식', value: formula ?? '' }, { label: '합산', value: aggregation ?? '' }],
      []
    );
  }
};

/** Run one tool call. Argument and permission problems come back as ok false, never thrown. */
export async function runTool(name: string, args: Args, ctx: ToolContext): Promise<ToolOutput> {
  const exec = EXEC[name];
  const title = TOOL_TITLES[name] ?? name;
  if (!exec) return { ok: false, title, data: { error: `없는 도구: ${name}` }, rows: [], links: [], kinds: [] };
  try {
    return { ok: true, ...(await exec(args ?? {}, ctx)) };
  } catch (e) {
    if (e instanceof ScopeDenied) return { ok: false, title, data: { error: 'scope_denied', message: e.message }, rows: [], links: [], denied: e.message, kinds: [] };
    if (e instanceof BadArgument) return { ok: false, title, data: { error: 'bad_argument', message: e.message }, rows: [], links: [], kinds: [] };
    return { ok: false, title, data: { error: 'failed', message: e instanceof Error ? e.message : String(e) }, rows: [], links: [], kinds: [] };
  }
}
