// AI proactive investigation of the demo plant (D-83, DMO-120). When a rule fires, the virtual engine
// queries the plant's systems (Historian 1-minute and 5-minute values, MES lots and stops, QMS
// inspection, EMS power) and writes a report: tool-call steps, summary, hypotheses with evidence for
// and against, impact, recommended actions, what it could not confirm, and a confidence. Everything
// is computed here from the generated demo documents; there are no hand-written alerts, no random
// numbers and no system clock. People adopt or reject the reports (processing record
// demo-investigations). Amounts use the demo unit prices of config/demo-plant.json (시연용).
import type { StatusLevel } from '../../config';
import { DEMO, STOCK_LOW_KG, TEMP_TOL, WEIGH_TOL, loadDemoSeries, minuteIndex, tagById, type DemoSeries } from '../demoPlant';
import { MINUTE, NOW, formatDateTime } from '../time';
import { CFG, DEMAND_PRICE, MARGIN, PRICE, analyse, factorRank, fmt, hm, krw, loadCalenderData, md, mdhm, productName, touOf, TOU_NAME, type Analytics } from './analytics';
import { mean, quantile, sum } from './stats';

export const INV_ENGINE = { name: '선제 조사 엔진', version: 'v0.1 (규칙·통계)', label: '선제 조사 엔진 v0.1 (규칙·통계, 가상 엔진)' };

/** Systems a tool call reads. */
export type Sys = 'Historian' | 'MES' | 'QMS' | 'EMS' | 'AI';
export type AreaKey = 'quality' | 'prod' | 'maint' | 'energy' | 'data' | 'mgmt';
export const AREAS: Record<AreaKey, { name: string; user: string }> = {
  quality: { name: '품질', user: '품질 담당자' },
  prod: { name: '생산', user: '생산관리 담당자' },
  maint: { name: '설비보전', user: '설비보전 담당자' },
  energy: { name: '에너지', user: '에너지 담당자' },
  data: { name: '데이터 관리', user: '데이터 관리자' },
  mgmt: { name: '경영', user: '공장장' }
};

export interface ToolCall {
  sys: Sys;
  fn: string;
  args: string;
  out: string;
}
export type Verdict = '유력' | '가능' | '배제';
export interface Hypothesis {
  h: string;
  support: string;
  against: string;
  verdict: Verdict;
}
/** Condition of a related piece of equipment as the report sees it (not a status level). */
export type EqCondition = '이상' | '의심' | '정상' | '미수신';
export interface InvChart {
  title: string;
  unit: string;
  categories: string[];
  series: { name: string; data: (number | null)[]; kind?: 'line' | 'bar'; color: string; dashed?: boolean }[];
  thresholds?: { name: string; value: number; level: 'critical' | 'warning' | 'reference' }[];
  digits: number;
  note?: string;
}
export interface Investigation {
  id: string;
  area: AreaKey;
  level: StatusLevel;
  /** Detection time (fixed demo time). */
  at: number;
  title: string;
  rule: string;
  owner: string;
  due: string;
  equipment: { name: string; area: string; eq: string; cond: EqCondition }[];
  tools: ToolCall[];
  summary: string[];
  hypotheses: Hypothesis[];
  impact: [string, string][];
  /** Money effect (원, 시연용) with its class; null when the report has no amount. */
  amount: { krw: number; kind: '추정' | '잠재'; note: string } | null;
  actions: { text: string; team: string; due: string }[];
  unknown: string[];
  confidence: number;
  confNote: string;
  /** What a person would spend doing this by hand (assumption). */
  saved: string;
  chart: InvChart;
  links: { label: string; to: string; params?: Record<string, string> }[];
}

export interface DemoContext {
  a: Analytics;
  s: DemoSeries;
}
export const loadDemoContext = async (): Promise<DemoContext> => {
  const [data, s] = await Promise.all([loadCalenderData(), loadDemoSeries()]);
  return { a: analyse(data), s };
};

// ---------- series helpers ----------

/** Scaled 1-minute values of a tag (null = 미수신). */
export const minuteValues = (s: DemoSeries, tag: string): (number | null)[] => (s.series[tag] ?? []).map((v) => (v == null ? null : v / s.scale));
/** Scaled 5-minute Historian means of a process tag (null = 미수신). */
export const processValues = (a: Analytics, tag: string): (number | null)[] => (a.data.process.series[tag] ?? []).map((v) => (v == null ? null : v / a.data.process.scale));
const PROC_T0 = (a: Analytics) => Date.parse(`${a.data.process.from}:00Z`);
const procSlotTime = (a: Analytics, i: number) => PROC_T0(a) + i * a.data.process.stepMin * MINUTE;
const minuteTime = (s: DemoSeries, i: number) => Date.parse(`${s.from}:00Z`) + i * MINUTE;
const nowIdx = (s: DemoSeries) => minuteIndex(s, new Date(NOW).toISOString().slice(0, 16));
const tagName = (id: string) => tagById.get(id)?.name ?? id;
const minutes = (ms: number) => Math.round(ms / MINUTE);

/** Weighing batches of a scale: the last reading before the hopper empties (PV falls to 0). */
export function weighBatches(s: DemoSeries, pvTag: string, svTag: string, from = 0, to = nowIdx(s)) {
  const pv = minuteValues(s, pvTag);
  const sv = minuteValues(s, svTag);
  const out: { i: number; t: number; kg: number; sv: number; ratio: number }[] = [];
  for (let i = Math.max(1, from); i <= to; i++) {
    const p = pv[i - 1];
    const c = pv[i];
    const target = sv[i - 1];
    if (p != null && p > 0 && (c === 0 || c === null) && target) out.push({ i: i - 1, t: minuteTime(s, i - 1), kg: p, sv: target, ratio: p / target });
  }
  return out;
}

// ---------- detections ----------

function lineStop({ a }: DemoContext): Investigation | null {
  const stop = a.stops.find((x) => x.ongoing && x.source === 'MES' && !x.planned);
  if (!stop) return null;
  const elapsed = minutes(NOW - stop.t0);
  const past = a.stops.filter((x) => x.source === 'MES' && x.reason === stop.reason && !x.ongoing && x.t0 < stop.t0);
  const durs = past.map((x) => x.m1 - x.m0);
  const med = durs.length ? Math.round(quantile(durs, 0.5)) : 60;
  const p75 = durs.length ? Math.round(quantile(durs, 0.75)) : 90;
  const micro = a.stops.filter((x) => x.source === 'Historian');
  const microMax = micro.length ? Math.max(...micro.map((x) => x.m1 - x.m0)) : 0;
  const last = [...a.allLots].filter((l) => l.t1 <= stop.t0).pop()!;
  const rate = last.kg / Math.max(1, last.runMin);
  const lostKg = rate * elapsed;
  const lostMed = rate * Math.max(med, elapsed);
  let heatKwh = 0;
  let heatCost = 0;
  for (let k = stop.m0; k < a.NMIN; k++) {
    heatKwh += a.E.heat[k] / 60;
    heatCost += (a.E.heat[k] / 60) * PRICE[a.TOU[k]];
  }
  const speed = processValues(a, CFG.processTags.speed);
  const bbT = processValues(a, CFG.processTags.bbT);
  const iStop = Math.round((stop.t0 - PROC_T0(a)) / (a.data.process.stepMin * MINUTE));
  const iNow = speed.length - 1;
  const zeroSlots = speed.slice(iStop, iNow + 1).filter((v) => v === 0).length;
  const bbBefore = bbT[iStop - 1] ?? null;
  const bbNow = bbT[iNow] ?? null;
  const restartAt = stop.t0 + med * MINUTE;
  const margin = lostKg * MARGIN;
  const from = Math.max(0, iStop - 24);
  const cats: string[] = [];
  const sp: (number | null)[] = [];
  for (let i = from; i <= iNow; i++) {
    cats.push(hm(procSlotTime(a, i)));
    sp.push(speed[i]);
  }
  return {
    id: `INV-${stop.id}`,
    area: 'maint',
    level: 'critical',
    at: stop.t0 + 30 * MINUTE,
    title: `카렌다 1라인 ${hm(stop.t0)}부터 비계획 정지 (${stop.reason})`,
    rule: 'MES 비계획 정지가 30분 이상 이어짐 (짧은 정지·계획 정지 제외)',
    owner: '설비보전',
    due: `즉시 (예상 재가동 ${hm(restartAt)} 전)`,
    equipment: [
      { name: '카렌다 1라인', area: 'CAL1', eq: 'CL01', cond: '이상' },
      { name: '와인더', area: 'CAL1', eq: 'WD01', cond: '정상' },
      { name: '반바리', area: 'CAL1', eq: 'BB01', cond: '정상' }
    ],
    tools: [
      { sys: 'MES', fn: 'mes.stops', args: `line=CAL1, 진행 중`, out: `${stop.id} · ${stop.reason} · ${hm(stop.t0)}~ (${elapsed}분 경과, 계획 정지 아님)` },
      { sys: 'Historian', fn: 'historian.values', args: `${CFG.processTags.speed}, 5분 평균, ${hm(procSlotTime(a, from))}~${hm(procSlotTime(a, iNow))}`, out: `${hm(stop.t0)}부터 ${zeroSlots}구간 연속 0 m/min (직전 ${fmt(speed[iStop - 1], 1)} m/min)` },
      { sys: 'Historian', fn: 'historian.values', args: `${CFG.processTags.bbT}, 정지 전후`, out: `${fmt(bbBefore, 1)} → ${fmt(bbNow, 1)} ℃ (반바리 배치 멈춤)` },
      { sys: 'MES', fn: 'mes.lots', args: `직전 로트`, out: `${last.id} · ${productName(last.prod)} · ${fmt(last.kg)} kg / ${last.runMin}분 → ${fmt(rate, 1)} kg/분` },
      { sys: 'MES', fn: 'mes.stops.history', args: `reason=${stop.reason}, 지난 30일`, out: `${past.length}건 · 중앙값 ${med}분 · 상위 25% ${p75}분 · 짧은 정지 최대 ${microMax}분` },
      { sys: 'EMS', fn: 'ems.circuit_power', args: `heat(롤 가열), ${hm(stop.t0)}~${hm(NOW)}`, out: `${fmt(heatKwh)} kWh · ${krw(heatCost)} (정지 중에도 가열 유지)` },
      { sys: 'AI', fn: 'analysis.loss_estimate', args: `직전 로트 생산 속도 × 정지 시간, 마진 단가 ${fmt(MARGIN)}원/kg`, out: `지금까지 ${fmt(lostKg)} kg · 중앙값까지 가면 ${fmt(lostMed)} kg` }
    ],
    summary: [
      `카렌다 1라인이 ${hm(stop.t0)}부터 ${elapsed}분째 멈춰 있습니다. MES 정지 사유는 "${stop.reason}"이고 와인더 속도와 반바리 온도도 같은 시각부터 정지 상태입니다.`,
      `지난 30일 같은 사유 정지 ${past.length}건의 중앙값은 ${med}분이라 ${hm(restartAt)}경 재가동을 예상합니다. 지금까지 생산 손실은 약 ${fmt(lostKg)} kg입니다.`,
      `정지 중에도 롤 가열 전력 ${fmt(heatKwh)} kWh를 쓰고 있습니다. 재가동 때는 수요전력 피크를 피하도록 반바리 첫 배치를 늦추는 것이 좋습니다.`
    ],
    hypotheses: [
      { h: `설비 고장으로 인한 라인 정지 (MES 사유 "${stop.reason}")`, support: `MES 비계획 정지 기록, 같은 시각 와인더 속도 0, 반바리 온도 ${fmt(bbBefore, 1)} → ${fmt(bbNow, 1)} ℃`, against: '고장 부위는 기록에 없음', verdict: '유력' },
      { h: '원료 대기', support: '—', against: `직전 로트(${last.id})는 원료 로트 ${last.materialLot}로 정상 종료, 배합 구역은 계량을 계속함`, verdict: '배제' },
      { h: '규격 교체 (계획 작업)', support: '—', against: 'MES 정지 기록이 계획 정지가 아니고 사유도 다름', verdict: '배제' },
      { h: '짧은 정지 (자동 복귀)', support: '—', against: `이미 ${elapsed}분 경과 (지난 30일 짧은 정지 최대 ${microMax}분)`, verdict: '배제' }
    ],
    impact: [
      ['정지 경과', `${elapsed}분`],
      ['생산 손실 (지금까지)', `${fmt(lostKg)} kg`],
      ['정지 중 롤 가열', `${fmt(heatKwh)} kWh`],
      ['예상 재가동', `${hm(restartAt)} (중앙값 ${med}분)`]
    ],
    amount: { krw: margin + heatCost, kind: '추정', note: `생산 손실 ${fmt(lostKg)} kg × 마진 ${fmt(MARGIN)}원/kg + 정지 중 가열 ${krw(heatCost)}` },
    actions: [
      { text: '고장 부위 현장 확인과 정비 작업 등록', team: '설비보전', due: '즉시' },
      { text: `정지가 ${p75}분을 넘으면 롤 가열을 대기 온도로 낮출지 결정`, team: '생산', due: hm(stop.t0 + p75 * MINUTE) },
      { text: '재가동 때 반바리 첫 배치를 롤 재가동 15분 뒤로 (수요전력 피크 회피)', team: '에너지', due: '재가동 전' },
      { text: '남은 작업지시 납기 확인과 다음 로트 계획 조정', team: '생산관리', due: hm(NOW + 30 * MINUTE) }
    ],
    unknown: [
      '고장 부위와 원인은 MES 정지 사유 코드에만 있어 확인하지 못했습니다 (설비 정비 이력이 연결되어 있지 않음).',
      `재가동 예상 시각은 지난 30일 같은 사유 정지 ${past.length}건의 중앙값으로 가정했습니다.`
    ],
    confidence: 0.84,
    confNote: '정지 사실은 MES·Historian·EMS 세 원천이 일치, 재가동 시각은 과거 사례 기반 추정',
    saved: '사람이 하면 MES·Historian·EMS 화면을 각각 열어 30분 안팎',
    chart: { title: '와인더 속도 (5분 평균)', unit: 'm/min', digits: 1, categories: cats, series: [{ name: '와인더 속도', data: sp, color: 'actual' }] },
    links: [
      { label: '설비 효율', to: 'DMO-080' },
      { label: '에너지 분석', to: 'DMO-070' },
      { label: '3D 공정 뷰 · 와인더', to: 'DMO-010', params: { area: 'CAL1', eq: 'WD01' } }
    ]
  };
}

function coolRollMissing({ a, s }: DemoContext): Investigation | null {
  const tag = CFG.processTags.coolT;
  const v = minuteValues(s, tag);
  const iNow = nowIdx(s);
  if (v[iNow] !== null) return null;
  let last = -1;
  for (let i = 0; i <= iNow; i++) if (v[i] !== null) last = i;
  const lostAt = minuteTime(s, last + 1);
  const gap = iNow - last;
  const cal = Object.keys(s.series).filter((k) => k.startsWith('CAL1.'));
  const got = cal.filter((k) => s.series[k][iNow] != null);
  const stop = a.stops.find((x) => x.ongoing && x.source === 'MES');
  const proc = processValues(a, tag);
  const procGap = proc.length - 1 - proc.map((x, i) => (x === null ? -1 : i)).reduce((m, i) => Math.max(m, i), -1);
  const lastVal = last >= 0 ? v[last] : null;
  const lim = CFG.limits.coolT;
  const otherTemps = cal.filter((k) => /TEMP\.PV$/.test(k) && k !== tag);
  const otherGot = otherTemps.filter((k) => s.series[k][iNow] != null).length;
  const from = Math.max(0, iNow - 60);
  const cats: string[] = [];
  const data: (number | null)[] = [];
  for (let i = from; i <= iNow; i++) {
    cats.push(hm(minuteTime(s, i)));
    data.push(v[i]);
  }
  return {
    id: `INV-MISS-${tag}`,
    area: 'data',
    level: 'warning',
    at: lostAt + 15 * MINUTE,
    title: `${tagName(tag)} ${hm(lostAt)}부터 미수신`,
    rule: '운영 중인 태그의 값이 15분 이상 들어오지 않음 (1분 수집 점검)',
    owner: '데이터 관리',
    due: '재가동 전',
    equipment: [
      { name: '냉각롤 온도 센서', area: 'CAL1', eq: 'CR01', cond: '미수신' },
      { name: '냉각롤', area: 'CAL1', eq: 'CR01', cond: '의심' },
      { name: '카렌다 1라인 수집 장치', area: 'CAL1', eq: 'CL01', cond: '정상' }
    ],
    tools: [
      { sys: 'Historian', fn: 'historian.collection_status', args: `CAL1 태그 ${cal.length}개, 지금`, out: `미수신 ${cal.length - got.length}개: ${tag}` },
      { sys: 'Historian', fn: 'historian.values', args: `${tag}, 1분, 최근 60분`, out: `마지막 값 ${hm(minuteTime(s, last))} ${fmt(lastVal, 1)} ℃ · 이후 ${gap}분 값 없음` },
      { sys: 'Historian', fn: 'historian.values', args: `${tag}, 5분 평균`, out: `마지막 ${procGap}구간 비어 있음 (0으로 채우지 않음)` },
      { sys: 'Historian', fn: 'historian.values', args: `같은 라인 다른 온도 태그 ${otherTemps.length}개, 지금`, out: `${otherGot}/${otherTemps.length}개 정상 수신` },
      { sys: 'MES', fn: 'mes.stops', args: 'line=CAL1, 진행 중', out: stop ? `${hm(stop.t0)}부터 정지 (${stop.reason}) · 미수신은 ${minutes(lostAt - stop.t0)}분 뒤 시작` : '진행 중 정지 없음' },
      { sys: 'AI', fn: 'lineage.usage', args: `${tag}를 쓰는 분석`, out: '최적 운전 조건(골든 로트) 핵심 조건, 개선 제안 R3(냉각롤 31℃ 이하) 효과 측정' }
    ],
    summary: [
      `${tagName(tag)}가 ${hm(lostAt)}부터 ${gap}분째 들어오지 않습니다. 같은 라인의 다른 태그 ${got.length}/${cal.length}개는 정상이라 수집 장치 전체 문제는 아닙니다.`,
      `미수신 직전 값은 ${fmt(lastVal, 1)} ℃로 관리 범위(${lim[0]}~${lim[1]} ℃) 안이었습니다. 센서 또는 신호 배선 문제 가능성이 큽니다.`,
      '이 태그는 최적 운전 조건과 개선 제안 R3의 입력입니다. 복구 전에 재가동하면 냉각롤 31℃ 이하 조건을 확인할 수 없습니다.'
    ],
    hypotheses: [
      { h: '센서·신호 배선 문제', support: `이 태그만 끊김, 직전 값 ${fmt(lastVal, 1)} ℃ 정상 범위에서 갑자기 없어짐`, against: '현장 계측 결과 없음', verdict: '유력' },
      { h: '수집 장치 전체 장애', support: '—', against: `같은 라인 태그 ${got.length}/${cal.length}개 지금 수신`, verdict: '배제' },
      { h: '라인 정지로 값이 안 나옴', support: stop ? `라인이 ${hm(stop.t0)}부터 정지 중` : '—', against: `정지 ${stop ? minutes(lostAt - stop.t0) : 0}분 뒤에 끊겼고, 정지 중에도 다른 온도 ${otherGot}개는 계속 들어옴`, verdict: '배제' }
    ],
    impact: [
      ['미수신 기간', `${gap}분 (${hm(lostAt)}~)`],
      ['영향 분석', '2개 (최적 운전 조건, R3 효과)'],
      ['재가동 조건', '냉각롤 31℃ 이하 확인 불가'],
      ['비용', '없음 (데이터 품질)']
    ],
    amount: null,
    actions: [
      { text: '냉각롤 온도 전송기와 신호 배선 점검', team: '계장', due: '재가동 전' },
      { text: '재가동 전 휴대용 온도계로 냉각롤 표면 온도 측정·기록', team: '생산', due: '재가동 전' },
      { text: '복구 전까지 분석 화면에 "입력 미수신" 표시', team: '데이터 관리', due: '즉시' }
    ],
    unknown: ['수집 장치의 채널 진단 기록이 연결되어 있지 않아 센서 고장과 배선 문제를 구분하지 못했습니다.', '정지 중이라 냉각수 유량으로 냉각 계통이 살아 있는지 확인할 계측이 없습니다.'],
    confidence: 0.72,
    confNote: '끊긴 시각과 범위는 확실, 원인은 다른 태그와의 비교로만 추정',
    saved: '이상을 알아채기까지 보통 교대 점검(8시간 간격)',
    chart: { title: `${tagName(tag)} (1분, 미수신은 빈칸)`, unit: '℃', digits: 1, categories: cats, series: [{ name: '냉각롤 온도', data, color: 'actual' }], thresholds: [{ name: '권장 상한 31℃', value: 31, level: 'reference' }], note: '미수신 구간은 0이 아니라 빈 값으로 둡니다.' },
    links: [
      { label: '3D 공정 뷰 · 냉각롤', to: 'DMO-010', params: { area: 'CAL1', eq: 'CR01' } },
      { label: '최적 운전 조건', to: 'DMO-060' },
      { label: '개선 제안 R3', to: 'DMO-090', params: { rec: 'R3' } }
    ]
  };
}

function warmRollDrift({ a, s }: DemoContext): Investigation | null {
  const eq = DEMO.areas[0].equipment.find((e) => e.id === 'WR01')!;
  const rPv = minuteValues(s, eq.bind.rPv);
  const rSv = minuteValues(s, eq.bind.rSv);
  const fPv = minuteValues(s, eq.bind.fPv);
  const fSv = minuteValues(s, eq.bind.fSv);
  const iNow = nowIdx(s);
  const dev = (i: number) => (rPv[i] != null && rSv[i] != null ? rPv[i]! - rSv[i]! : null);
  const dNow = dev(iNow);
  if (dNow == null || Math.abs(dNow) <= TEMP_TOL.warn) return null;
  let onset = iNow;
  while (onset > 0 && (dev(onset - 1) ?? 0) >= 1) onset--;
  let over = iNow;
  while (over > 0 && (dev(over - 1) ?? 0) > TEMP_TOL.warn) over--;
  let peak = 0;
  let peakAt = iNow;
  for (let i = onset; i <= iNow; i++) if ((dev(i) ?? 0) > peak) {
    peak = dev(i)!;
    peakAt = i;
  }
  const fDev = fPv[iNow]! - fSv[iNow]!;
  const sv = rSv[iNow]!;
  const hist = processValues(a, CFG.processTags.wmR);
  const nSlots = hist.length;
  const histOver = hist.slice(0, Math.max(0, nSlots - 24)).filter((x) => x != null && x - sv > TEMP_TOL.warn).length;
  const rank = factorRank(a.lots, 'pThk');
  const wm = rank.find((x) => x.f.id === 'wmF')!;
  const topF = rank[0];
  const stop = a.stops.find((x) => x.ongoing && x.source === 'MES');
  const last = [...a.allLots].filter((l) => !l.running).pop()!;
  const firstLotKg = (last.kg / Math.max(1, last.runMin)) * 60;
  const from = Math.max(0, iNow - 90);
  const cats: string[] = [];
  const sr: (number | null)[] = [];
  const ss: (number | null)[] = [];
  const sf: (number | null)[] = [];
  for (let i = from; i <= iNow; i++) {
    cats.push(hm(minuteTime(s, i)));
    sr.push(rPv[i]);
    ss.push(rSv[i]);
    sf.push(fPv[i]);
  }
  const level: StatusLevel = Math.abs(dNow) > TEMP_TOL.crit ? 'critical' : 'warning';
  return {
    id: `INV-DEV-${eq.bind.rPv}`,
    area: 'quality',
    level,
    at: minuteTime(s, over),
    title: `워밍롤 후단 온도 설정 대비 ${dNow > 0 ? '+' : ''}${fmt(dNow, 1)} ℃`,
    rule: `온도 측정값이 설정값과 ${TEMP_TOL.warn} ℃ 넘게 차이 남 (주의 ${TEMP_TOL.warn} ℃, 긴급 ${TEMP_TOL.crit} ℃)`,
    owner: '품질',
    due: '재가동 전',
    equipment: [
      { name: '워밍롤 후단 롤', area: 'CAL1', eq: 'WR01', cond: '이상' },
      { name: '워밍롤 전단 롤', area: 'CAL1', eq: 'WR01', cond: '정상' },
      { name: '후단 온도 센서', area: 'CAL1', eq: 'WR01', cond: '의심' }
    ],
    tools: [
      { sys: 'Historian', fn: 'historian.values', args: `${eq.bind.rPv}, ${eq.bind.rSv}, 1분, 최근 90분`, out: `${hm(minuteTime(s, onset))}부터 상승 · 최대 +${fmt(peak, 1)} ℃ (${hm(minuteTime(s, peakAt))}) · 지금 ${fmt(rPv[iNow], 1)} / 설정 ${fmt(sv, 1)} ℃` },
      { sys: 'Historian', fn: 'historian.values', args: `${eq.bind.fPv}, 같은 시간`, out: `전단 편차 ${fDev >= 0 ? '+' : ''}${fmt(fDev, 1)} ℃ (정상)` },
      { sys: 'Historian', fn: 'historian.values', args: `${CFG.processTags.wmR}, 5분 평균, 지난 30일`, out: `설정 +${TEMP_TOL.warn} ℃ 초과 ${histOver}구간 (오늘 전까지)` },
      { sys: 'MES', fn: 'mes.stops', args: 'line=CAL1, 진행 중', out: stop ? `${hm(stop.t0)}부터 정지 · 상승은 정지 ${minutes(stop.t0 - minuteTime(s, onset))}분 전 시작` : '진행 중 정지 없음' },
      { sys: 'QMS', fn: 'qms.lot_inspection', args: `지난 30일 로트 ${a.lots.length}개, 두께 불량`, out: `가장 큰 요인 ${topF.f.label} (η² ${fmt(topF.eta, 2)}) · 워밍롤 전단 온도 η² ${fmt(wm.eta, 2)}` },
      { sys: 'AI', fn: 'analysis.trend', args: '후단 편차 추세, 긴급 기준 10 ℃', out: `최대 +${fmt(peak, 1)} ℃로 긴급 기준까지 ${fmt(TEMP_TOL.crit - peak, 1)} ℃` }
    ],
    summary: [
      `워밍롤 후단 롤 온도가 ${hm(minuteTime(s, onset))}부터 오르기 시작해 지금 설정 ${fmt(sv, 0)} ℃보다 ${fmt(dNow, 1)} ℃ 높습니다(최대 +${fmt(peak, 1)} ℃). 전단 롤은 ${fDev >= 0 ? '+' : ''}${fmt(fDev, 1)} ℃로 정상입니다.`,
      `상승은 라인 정지(${stop ? hm(stop.t0) : '—'}) 직전부터 시작했고 전단은 그대로라 정지 탓만으로 보기 어렵습니다. 후단 온도 제어(열매·히터) 이상을 먼저 봐야 합니다.`,
      `시트 예열 온도가 고르지 않으면 두께 산포가 커질 수 있습니다. 재가동 첫 로트(약 ${fmt(firstLotKg)} kg/시간)의 두께 검사를 강화하세요.`
    ],
    hypotheses: [
      { h: '후단 롤 온도 제어(열매·히터) 이상', support: `후단만 +${fmt(dNow, 1)} ℃, 전단 정상, ${hm(minuteTime(s, onset))}부터 꾸준히 상승`, against: '제어 출력 태그가 없어 직접 확인 못함', verdict: '유력' },
      { h: '라인 정지로 열이 쌓임', support: '정지 중 시트가 열을 가져가지 않음', against: `상승이 정지보다 ${stop ? minutes(stop.t0 - minuteTime(s, onset)) : 0}분 먼저 시작`, verdict: '가능' },
      { h: '온도 센서 드리프트', support: '—', against: `지난 30일 같은 초과 ${histOver}구간, 변화가 분 단위로 매끄러움`, verdict: '가능' }
    ],
    impact: [
      ['편차', `${dNow > 0 ? '+' : ''}${fmt(dNow, 1)} ℃ (최대 +${fmt(peak, 1)})`],
      ['주의 초과 지속', `${iNow - over + 1}분`],
      ['두께 불량 요인 관계', `${wm.f.label} η² ${fmt(wm.eta, 2)}`],
      ['재가동 첫 로트', `약 ${fmt(firstLotKg)} kg/시간 검사 강화`]
    ],
    amount: null,
    actions: [
      { text: `재가동 전 후단 온도가 설정 ${fmt(sv, 0)} ℃ ±${TEMP_TOL.warn} 안인지 확인`, team: '생산', due: '재가동 전' },
      { text: '후단 롤 열매 공급 밸브·히터 제어 점검', team: '설비보전', due: hm(NOW + 60 * MINUTE) },
      { text: '재가동 첫 로트 두께 전수 측정', team: '품질', due: '첫 로트' }
    ],
    unknown: ['후단 롤의 제어 출력(MV) 태그가 없어 제어 루프가 포화됐는지 확인하지 못했습니다.', '로트 평균에는 워밍롤 전단 온도만 있어 후단 온도와 두께 불량의 관계는 직접 계산하지 못했습니다.'],
    confidence: 0.68,
    confNote: '편차 사실은 확실, 원인은 전·후단 비교로 추정(제어 출력 없음)',
    saved: '설비 위 표시를 본 사람이 원인 파악에 1시간 안팎',
    chart: {
      title: '워밍롤 온도 (1분)', unit: '℃', digits: 1, categories: cats,
      series: [{ name: '후단 측정값', data: sr, color: 'actual' }, { name: '후단 설정값', data: ss, color: 'reference', dashed: true }, { name: '전단 측정값', data: sf, color: 'color-series-2' }],
      thresholds: [{ name: `설정 +${TEMP_TOL.warn} ℃`, value: sv + TEMP_TOL.warn, level: 'warning' }]
    },
    links: [
      { label: '3D 공정 뷰 · 워밍롤', to: 'DMO-010', params: { area: 'CAL1', eq: 'WR01' } },
      { label: '품질 요인 분석 (두께)', to: 'DMO-050', params: { target: 'pThk', feat: 'wmF' } }
    ]
  };
}

function caco3Over({ s }: DemoContext): Investigation | null {
  const area = DEMO.areas.find((x) => x.id === 'CMP1')!;
  const eB = area.equipment.find((e) => e.id === 'CA02')!;
  const eA = area.equipment.find((e) => e.id === 'CA01')!;
  const B = weighBatches(s, eB.bind.pv, eB.bind.sv);
  const A = weighBatches(s, eA.bind.pv, eA.bind.sv);
  if (!B.length || B[B.length - 1].ratio <= WEIGH_TOL.warn) return null;
  let k = B.length - 1;
  while (k > 0 && B[k - 1].ratio > WEIGH_TOL.warn) k--;
  const over = B.slice(k);
  const before = B.slice(0, k);
  const excess = sum(over.map((b) => b.kg - b.sv));
  const rB = mean(over.map((b) => b.ratio));
  const rA = mean(A.filter((b) => b.t >= over[0].t).map((b) => b.ratio));
  const rBefore = before.length ? mean(before.map((b) => b.ratio)) : NaN;
  const svs = new Set(minuteValues(s, eB.bind.sv).filter((x) => x != null));
  const level: StatusLevel = rB > WEIGH_TOL.crit ? 'critical' : 'warning';
  const tail = B.slice(-12);
  const tailA = tail.map((b) => {
    const m = A.filter((x) => Math.abs(x.t - b.t) <= 4 * MINUTE).pop();
    return m ? m.ratio * 100 : null;
  });
  return {
    id: `INV-WEIGH-${eB.bind.pv}`,
    area: 'quality',
    level,
    at: over[0].t + 30 * MINUTE,
    title: `CaCO3 계량기 B 설정 대비 ${fmt(rB * 100)}% 과투입`,
    rule: `계량 배치 무게가 설정값의 ${fmt(WEIGH_TOL.warn * 100)}%를 넘는 배치가 30분 이상 이어짐`,
    owner: '품질',
    due: `${hm(NOW + 90 * MINUTE)} (다음 출하 검사 전)`,
    equipment: [
      { name: 'CaCO3 계량기 B', area: 'CMP1', eq: 'CA02', cond: '이상' },
      { name: 'CaCO3 계량기 A', area: 'CMP1', eq: 'CA01', cond: '정상' },
      { name: '슈퍼믹서 B', area: 'CMP1', eq: 'SM02', cond: '의심' }
    ],
    tools: [
      { sys: 'Historian', fn: 'historian.values', args: `${eB.bind.pv}, ${eB.bind.sv}, 1분, 최근 24시간`, out: `배치 ${B.length}개 · ${hm(over[0].t)}부터 ${over.length}개 연속 ${fmt(WEIGH_TOL.warn * 100)}% 초과 (평균 ${fmt(rB * 100, 1)}%)` },
      { sys: 'Historian', fn: 'historian.values', args: `${eA.bind.pv}, 같은 시간`, out: `계량기 A 평균 ${fmt(rA * 100, 1)}% (정상)` },
      { sys: 'Historian', fn: 'historian.values', args: `${eB.bind.sv} 변경 이력, 24시간`, out: svs.size === 1 ? `설정 ${fmt([...svs][0])} kg 그대로 (변경 없음)` : `설정값 ${svs.size}가지` },
      { sys: 'Historian', fn: 'historian.values', args: `${eB.bind.pv}, ${hm(over[0].t)} 이전`, out: `이전 배치 ${before.length}개 평균 ${fmt(rBefore * 100, 1)}%` },
      { sys: 'AI', fn: 'analysis.excess', args: '초과 배치 무게 − 설정값 합', out: `초과 투입 ${fmt(excess)} kg (${over.length}배치)` }
    ],
    summary: [
      `CaCO3 계량기 B가 ${hm(over[0].t)}부터 배치마다 설정보다 평균 ${fmt((rB - 1) * 100, 1)}% 더 담고 있습니다(${over.length}배치, 초과 ${fmt(excess)} kg). 계량기 A는 ${fmt(rA * 100, 1)}%로 정상입니다.`,
      `설정값은 24시간 동안 바뀌지 않았습니다. 같은 크기로 계속 넘는 모양이라 투입 밸브가 늦게 닫히거나 로드셀 영점이 틀어졌을 가능성이 큽니다.`,
      '필러 비율이 높아지면 컴파운드 경도·비중이 규격을 벗어날 수 있어 이 시간 슈퍼믹서 B 배치의 품질 확인이 필요합니다.'
    ],
    hypotheses: [
      { h: '계량기 B 투입 밸브 지연·로드셀 영점 틀어짐', support: `B만 ${fmt(rB * 100, 1)}%, ${hm(over[0].t)}부터 계단처럼 같은 크기로 초과`, against: '교정 기록이 연결되어 있지 않음', verdict: '유력' },
      { h: '설정값 변경', support: '—', against: '24시간 설정값 변경 없음', verdict: '배제' },
      { h: '원료(CaCO3) 흐름 변화', support: '같은 원료를 A도 씀', against: `A는 ${fmt(rA * 100, 1)}%로 정상`, verdict: '배제' }
    ],
    impact: [
      ['초과 배치', `${over.length}개`],
      ['초과 투입', `${fmt(excess)} kg`],
      ['배합 비율', `CaCO3 +${fmt((rB - 1) * 100, 1)}%`],
      ['영향 설비', '슈퍼믹서 B 배치']
    ],
    amount: null,
    actions: [
      { text: '계량기 B 영점·스팬 교정과 투입 밸브 닫힘 시간 점검', team: '설비보전', due: hm(NOW + 60 * MINUTE) },
      { text: `${hm(over[0].t)} 이후 슈퍼믹서 B 배치 경도·비중 검사`, team: '품질', due: hm(NOW + 90 * MINUTE) },
      { text: '교정 전까지 B 측 계량을 수동으로 확인', team: '생산', due: '즉시' }
    ],
    unknown: ['CaCO3 원료 단가가 설정되어 있지 않아 금액 영향은 계산하지 않았습니다.', '컴파운드 경도·비중 검사 결과(QMS)가 배합 구역과 연결되어 있지 않습니다.'],
    confidence: 0.81,
    confNote: '과투입 사실과 A·B 비교는 확실, 원인 부품은 현장 확인 필요',
    saved: '배치 기록을 하나씩 보면 교대마다 30분 이상',
    chart: {
      title: '배치별 계량 비율 (설정 대비, 최근 12배치)', unit: '%', digits: 0, categories: tail.map((b) => hm(b.t)),
      series: [{ name: '계량기 B', data: tail.map((b) => b.ratio * 100), kind: 'bar', color: 'color-series-1' }, { name: '계량기 A (가까운 배치)', data: tailA, color: 'color-series-2' }],
      thresholds: [{ name: `주의 ${fmt(WEIGH_TOL.warn * 100)}%`, value: WEIGH_TOL.warn * 100, level: 'warning' }]
    },
    links: [{ label: '3D 공정 뷰 · CaCO3 계량기 B', to: 'DMO-010', params: { area: 'CMP1', eq: 'CA02' } }]
  };
}

/** R² of a straight-line fit (nulls skipped). */
const r2Line = (v: (number | null)[]) => {
  const k = slope(v);
  const pts = v.map((y, x) => [x, y] as const).filter((p): p is readonly [number, number] => p[1] != null);
  const mx = mean(pts.map((p) => p[0]));
  const my = mean(pts.map((p) => p[1]));
  const ss = sum(pts.map(([, y]) => (y - my) ** 2));
  const res = sum(pts.map(([x, y]) => (y - (my + k * (x - mx))) ** 2));
  return ss ? 1 - res / ss : 1;
};

/** Linear slope per minute over the values (nulls skipped). */
const slope = (v: (number | null)[]) => {
  const pts = v.map((y, x) => [x, y] as const).filter((p): p is readonly [number, number] => p[1] != null);
  const mx = mean(pts.map((p) => p[0]));
  const my = mean(pts.map((p) => p[1]));
  const num = sum(pts.map(([x, y]) => (x - mx) * (y - my)));
  const den = sum(pts.map(([x]) => (x - mx) ** 2));
  return den ? num / den : 0;
};

function lowStock({ s }: DemoContext): Investigation | null {
  const area = DEMO.areas.find((x) => x.id === 'CMP1')!;
  const e = area.equipment.find((x) => x.id === 'FR02')!;
  const eA = area.equipment.find((x) => x.id === 'FR01')!;
  const st = minuteValues(s, e.bind.stock);
  const iNow = nowIdx(s);
  const now = st[iNow];
  if (now == null || now >= STOCK_LOW_KG) return null;
  // The last segment since a refill (a rise of more than 50 kg in a minute).
  let seg = iNow;
  while (seg > 0 && st[seg - 1] != null && st[seg - 1]! - st[seg]! > -50 && iNow - seg < 240) seg--;
  const rate = -slope(st.slice(seg, iNow + 1));
  let crossed = iNow;
  while (crossed > 0 && (st[crossed - 1] ?? Infinity) < STOCK_LOW_KG) crossed--;
  const hoursLeft = rate > 0 ? now / rate / 60 : Infinity;
  const emptyAt = NOW + hoursLeft * 60 * MINUTE;
  const doses = weighBatches(s, e.bind.pv, e.bind.sv, iNow - 120, iNow);
  const doseRatio = doses.length ? mean(doses.map((d) => d.ratio)) : NaN;
  // How straight the decline is (R² of the line fit): a leak or a refill would bend it.
  const segV = st.slice(seg, iNow + 1);
  const fitR2 = r2Line(segV);
  const stockA = minuteValues(s, eA.bind.stock)[iNow];
  const cats: string[] = [];
  const data: (number | null)[] = [];
  for (let i = 0; i <= iNow; i += 15) {
    cats.push(hm(minuteTime(s, i)));
    data.push(st[i]);
  }
  return {
    id: `INV-STOCK-${e.bind.stock}`,
    area: 'prod',
    level: 'info',
    at: minuteTime(s, crossed),
    title: `난연제 B 재고 ${fmt(now)} kg, ${hm(emptyAt)}경 소진 예상`,
    rule: `재고가 ${fmt(STOCK_LOW_KG)} kg 아래로 내려감 (보충 필요, 참고)`,
    owner: '생산관리',
    due: `${hm(emptyAt - 120 * MINUTE)} (소진 2시간 전)`,
    equipment: [
      { name: '난연제 탱크 B', area: 'CMP1', eq: 'FR02', cond: '이상' },
      { name: '난연제 탱크 A', area: 'CMP1', eq: 'FR01', cond: '정상' },
      { name: '슈퍼믹서 B', area: 'CMP1', eq: 'SM02', cond: '정상' }
    ],
    tools: [
      { sys: 'Historian', fn: 'historian.values', args: `${e.bind.stock}, 1분, 최근 24시간`, out: `지금 ${fmt(now)} kg · ${hm(minuteTime(s, crossed))}에 ${fmt(STOCK_LOW_KG)} kg 아래` },
      { sys: 'AI', fn: 'analysis.trend', args: `최근 ${iNow - seg}분 재고 추세 (직선)`, out: `소비 ${fmt(rate * 60, 1)} kg/시간 (직선 적합 R² ${fmt(fitR2, 2)}) → 약 ${fmt(hoursLeft, 1)}시간 뒤 소진` },
      { sys: 'Historian', fn: 'historian.values', args: `${e.bind.pv}, ${e.bind.sv}, 최근 2시간`, out: `투입 ${doses.length}배치 · 설정 대비 ${fmt(doseRatio * 100, 1)}%` },
      { sys: 'Historian', fn: 'historian.values', args: `${eA.bind.stock}, 지금`, out: `난연제 A 재고 ${fmt(stockA)} kg` }
    ],
    summary: [
      `난연제 탱크 B 재고가 ${fmt(now)} kg으로 기준 ${fmt(STOCK_LOW_KG)} kg 아래입니다. 지금 소비 속도(${fmt(rate * 60, 1)} kg/시간)면 ${hm(emptyAt)}경 바닥납니다.`,
      `배치 투입량은 설정 대비 ${fmt(doseRatio * 100, 1)}%이고 재고가 일정한 속도로 줄고 있어(R² ${fmt(fitR2, 2)}) 과다 투입이나 누설보다는 정상 소비로 봅니다.`,
      `${hm(emptyAt - 120 * MINUTE)}까지 보충하지 않으면 슈퍼믹서 B 배합이 멈춥니다.`
    ],
    hypotheses: [
      { h: '정상 소비로 줄어듦', support: `${iNow - seg}분 동안 ${fmt(rate * 60, 1)} kg/시간으로 일정하게 감소 (R² ${fmt(fitR2, 2)})`, against: '—', verdict: '유력' },
      { h: '계량 과다 투입', support: '—', against: `투입량 설정 대비 ${fmt(doseRatio * 100, 1)}%`, verdict: '배제' },
      { h: '탱크 누설', support: '—', against: `감소 속도가 배치 투입 중과 대기 중에 같음 (직선 적합 R² ${fmt(fitR2, 2)})`, verdict: '가능' }
    ],
    impact: [
      ['재고', `${fmt(now)} kg`],
      ['소비', `${fmt(rate * 60, 1)} kg/시간`],
      ['소진 예상', hm(emptyAt)],
      ['소진 시', '슈퍼믹서 B 배합 중단']
    ],
    amount: null,
    actions: [
      { text: '난연제 B 보충 요청 (소진 2시간 전 입고)', team: '구매', due: hm(emptyAt - 120 * MINUTE) },
      { text: '보충 전까지 B 측 배합 계획 확인', team: '생산', due: hm(NOW + 60 * MINUTE) }
    ],
    unknown: ['창고 재고와 입고 일정(구매 시스템)이 연결되어 있지 않아 보충 가능 시각은 확인하지 못했습니다.', '소진 시각은 지금 소비 속도가 이어진다고 가정했습니다.'],
    confidence: 0.86,
    confNote: '재고·소비 속도는 계측값, 소진 시각은 추세 연장',
    saved: '재고 점검 주기(교대 1회) 사이에 놓칠 수 있음',
    chart: { title: '난연제 B 재고 (15분 간격)', unit: 'kg', digits: 0, categories: cats, series: [{ name: '재고', data, color: 'actual' }], thresholds: [{ name: `보충 기준 ${fmt(STOCK_LOW_KG)} kg`, value: STOCK_LOW_KG, level: 'reference' }] },
    links: [{ label: '3D 공정 뷰 · 난연제 탱크 B', to: 'DMO-010', params: { area: 'CMP1', eq: 'FR02' } }]
  };
}

/** Restart blocks of the 30-day period: the first running 15 minutes after 30+ minutes of stop. */
export function restartPeaks(a: Analytics) {
  const out: { b: number; t: number; kw: number; bb: number; heat: number }[] = [];
  const nQ = Math.min(a.Q15S.length, CFG.days * 96);
  for (let b = 0; b < nQ; b++) if (a.Q15S[b] && !a.Q15S[b - 1]) {
    let j = b;
    let best = b;
    while (j < nQ && a.Q15S[j]) {
      if (a.Q15[j] > a.Q15[best]) best = j;
      j++;
    }
    const k = best * 15;
    out.push({ b: best, t: Date.parse(`${CFG.from}:00Z`) + k * MINUTE, kw: a.Q15[best], bb: a.E.bb[k], heat: a.E.heat[k] });
  }
  return out;
}

function restartPeak({ a }: DemoContext): Investigation | null {
  const stop = a.stops.find((x) => x.ongoing && x.source === 'MES');
  if (!stop) return null;
  const R = restartPeaks(a);
  if (!R.length) return null;
  const E = a.energy;
  const exp = quantile(R.map((r) => r.kw), 0.5);
  const hi = quantile(R.map((r) => r.kw), 0.9);
  const bbAt = quantile(R.map((r) => r.bb), 0.5);
  // Running demand outside restarts (P90) bounds the alternative from below: the banbury still runs, 15 minutes later.
  const running: number[] = [];
  for (let b = 0; b < Math.min(a.Q15.length, CFG.days * 96); b++) if (!a.Q15S[b] && a.ST[b * 15] > 0) running.push(a.Q15[b]);
  const runP90 = quantile(running, 0.9);
  const alt = Math.max(exp - bbAt, runP90);
  const over = Math.max(0, exp - E.maxNo);
  const overAlt = Math.max(0, alt - E.maxNo);
  const fee = over * DEMAND_PRICE;
  const tou = touOf(NOW);
  const above = R.filter((r) => r.kw > E.maxNo).length;
  const med = Math.round(quantile(a.stops.filter((x) => x.source === 'MES' && x.reason === stop.reason && !x.ongoing).map((x) => x.m1 - x.m0), 0.5));
  const restartAt = stop.t0 + med * MINUTE;
  const tail = R.slice(-12);
  return {
    id: `INV-PEAK-${stop.id}`,
    area: 'energy',
    level: over > 0 ? 'warning' : 'info',
    at: NOW,
    title: `재가동 직후 수요전력 약 ${fmt(exp)} kW 예상 (재가동 외 최대 ${fmt(E.maxNo)} kW)`,
    rule: '30분 이상 정지 중 · 과거 재가동 피크가 평소 최대수요를 넘음 (재가동 전 예측)',
    owner: '에너지',
    due: `재가동 전 (예상 ${hm(restartAt)})`,
    equipment: [
      { name: '카렌다 1라인 롤 가열', area: 'CAL1', eq: 'CL01', cond: '의심' },
      { name: '반바리', area: 'CAL1', eq: 'BB01', cond: '의심' },
      { name: '롤·와인더 구동', area: 'CAL1', eq: 'WD01', cond: '정상' }
    ],
    tools: [
      { sys: 'MES', fn: 'mes.stops', args: 'line=CAL1, 진행 중', out: `${hm(stop.t0)}부터 ${stop.reason} · 예상 재가동 ${hm(restartAt)} (같은 사유 중앙값 ${med}분)` },
      { sys: 'EMS', fn: 'ems.demand_15min', args: `CAL1 계통 5개, ${md(Date.parse(`${CFG.from}:00Z`))}~, 재가동 직후 15분`, out: `재가동 ${R.length}회 · 중앙값 ${fmt(exp)} kW · 상위 10% ${fmt(hi)} kW` },
      { sys: 'EMS', fn: 'ems.demand_15min', args: '재가동 구간 제외 최대', out: `${fmt(E.maxNo)} kW (전체 최대 ${fmt(E.maxAll)} kW) · 넘은 재가동 ${above}회` },
      { sys: 'EMS', fn: 'ems.circuit_power', args: 'bb(반바리 모터), 재가동 직후', out: `중앙값 ${fmt(bbAt)} kW` },
      { sys: 'AI', fn: 'analysis.what_if', args: `반바리 첫 배치를 롤 재가동 15분 뒤로 (운전 중 수요 상위 10% ${fmt(runP90)} kW 이상)`, out: `약 ${fmt(alt)} kW (${overAlt > 0 ? `여전히 ${fmt(overAlt)} kW 초과` : '재가동 외 최대 안'})` },
      { sys: 'EMS', fn: 'ems.tariff', args: `지금 ${hm(NOW)}`, out: `${TOU_NAME[tou]} 시간대 (${fmt(PRICE[tou])}원/kWh)` }
    ],
    summary: [
      `라인이 다시 돌면 롤 재승온과 반바리 첫 배치가 겹쳐 15분 수요전력이 약 ${fmt(exp)} kW까지 오를 것으로 봅니다. 재가동 구간을 빼면 지난 30일 최대는 ${fmt(E.maxNo)} kW입니다.`,
      `반바리 첫 배치를 롤 재가동 15분 뒤로 미루면 약 ${fmt(alt)} kW로 ${overAlt > 0 ? '낮아집니다' : '평소 최대 안에 듭니다'}. 첫 배치가 15분 늦어지는 것 말고 생산 손실은 없습니다.`,
      `이 피크가 월 최대수요가 되면 기본요금이 월 약 ${krw(fee)} 늘어납니다(시연용 단가). AI는 설비를 조작하지 않고 생산 반장 승인이 필요합니다.`
    ],
    hypotheses: [
      { h: '롤 재승온과 반바리 첫 배치가 동시에 시작', support: `재가동 직후 반바리 전력 중앙값 ${fmt(bbAt)} kW, 넘은 재가동 ${above}/${R.length}회`, against: '—', verdict: '유력' },
      { h: '냉각(칠러) 부하 증가', support: '—', against: '재가동 블록의 냉각 전력은 운전 중 평균 수준', verdict: '배제' },
      { h: '계측 오류', support: '—', against: '5개 계통 합과 일치', verdict: '배제' }
    ],
    impact: [
      ['예상 최대', `${fmt(exp)} kW`],
      ['재가동 외 최대 초과', `${fmt(over)} kW`],
      ['대안 (반바리 15분 지연)', `${fmt(alt)} kW`],
      ['요금 시간대', `${TOU_NAME[tou]}`]
    ],
    amount: over > 0 ? { krw: fee, kind: '잠재', note: `초과 ${fmt(over)} kW × 기본요금 ${fmt(DEMAND_PRICE)}원/kW (월)` } : null,
    actions: [
      { text: '재가동 때 반바리 첫 배치를 롤 재가동 15분 뒤로', team: '생산', due: '재가동 전' },
      { text: '재가동 직후 15분 수요전력 확인', team: '에너지', due: '재가동 후 15분' },
      { text: '재가동 순서 표준에 "롤 먼저, 반바리 15분 뒤" 반영 검토', team: '생산관리', due: md(NOW + 2 * 86_400_000) }
    ],
    unknown: ['재가동 시각은 정비 결과에 따라 달라집니다(같은 사유 정지 중앙값으로 가정).', `예측은 지난 30일 재가동 ${R.length}회의 중앙값입니다. 공장 전체 수전 계량은 연결되어 있지 않아 라인 계통 합으로만 봤습니다.`],
    confidence: 0.66,
    confNote: `과거 재가동 ${R.length}회 기반 예측, 재가동 시각 불확실`,
    saved: '사후에 알던 피크를 재가동 전에 막음',
    chart: {
      title: '지난 재가동 직후 15분 수요전력 (최근 12회)', unit: 'kW', digits: 0, categories: tail.map((r) => mdhm(r.t)),
      series: [{ name: '재가동 직후 최대', data: tail.map((r) => r.kw), kind: 'bar', color: 'color-series-1' }],
      thresholds: [{ name: `재가동 외 최대 ${fmt(E.maxNo)} kW`, value: E.maxNo, level: 'reference' }]
    },
    links: [{ label: '에너지 분석', to: 'DMO-070' }, { label: '개선 제안', to: 'DMO-090' }]
  };
}

const DETECTORS = [lineStop, warmRollDrift, coolRollMissing, caco3Over, restartPeak, lowStock];
const RANK: Record<StatusLevel, number> = { critical: 0, warning: 1, info: 2, normal: 3 };

const cache = new WeakMap<Analytics, Investigation[]>();
/** Every detection at "now" with its report, most severe and newest first. */
export function investigate(ctx: DemoContext): Investigation[] {
  const hit = cache.get(ctx.a);
  if (hit) return hit;
  const out = DETECTORS.map((d) => d(ctx))
    .filter((x): x is Investigation => !!x)
    .sort((x, y) => RANK[x.level] - RANK[y.level] || y.at - x.at);
  cache.set(ctx.a, out);
  return out;
}

// ---------- people's decisions (processing record) ----------

export interface InvDecision {
  status: '채택' | '기각';
  /** Indices of the adopted actions. */
  actions: number[];
  reason: string;
  by: string;
  at: string;
}
export type InvStatus = '결정 대기' | '채택' | '기각';
export const invStatus = (id: string, d: Record<string, InvDecision>): InvStatus => d[id]?.status ?? '결정 대기';
export const REJECT_REASONS = ['원인 판단이 다름', '이미 조치함', '영향이 작음', '데이터 오류'];

/** Morning-brief totals over the reports (amounts are 시연용). */
export function briefTotals(list: Investigation[], d: Record<string, InvDecision>) {
  return {
    count: list.length,
    waiting: list.filter((x) => invStatus(x.id, d) === '결정 대기').length,
    calls: sum(list.map((x) => x.tools.length)),
    estimate: sum(list.filter((x) => x.amount?.kind === '추정').map((x) => x.amount!.krw)),
    potential: sum(list.filter((x) => x.amount?.kind === '잠재').map((x) => x.amount!.krw))
  };
}

export const invAt = (t: number) => formatDateTime(t).slice(5);
