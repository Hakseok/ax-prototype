// Integrated analytics of the demo plant calender line CAL1 (D-82, DMO-030~110). One place for every
// number those screens show: lot table, daily aggregates, OEE and losses, factor ranking (η², Pearson),
// golden-lot operating ranges, energy baseline (OLS) and waste, and the recommendation engine R1–R8.
// The inputs are the generated documents (MES lots and stops, QMS inspection, Historian process values,
// EMS power); nothing here uses random numbers or the system clock. Amounts use the demo unit prices
// of config/demo-plant.json (시연용).
import { demoPlant } from '../../config';
import { formatNumber } from '../../components/format';
import { loadFile } from '../loaders';
import { DAY, MINUTE, NOW, parseTime } from '../time';
import { mean, ols, pearson, quantile, sdev, sum } from './stats';

// ---------- configuration ----------

export interface AnalyticsConfig {
  area: string;
  from: string;
  days: number;
  files: { lots: string; stops: string; process: string; energy: string };
  products: { id: string; name: string; thicknessMm: number; widthM: number; speed: number }[];
  densityKgM3: number;
  designSpeedMargin: number;
  shifts: { id: string; name: string; from: number; to: number }[];
  stopReasons: string[];
  energyCircuits: { id: string; name: string; meter: string }[];
  tou: { names: Record<Tou, string>; light: [number, number]; peakHours: number[] };
  prices: { touKrwPerKwh: Record<Tou, number>; demandKrwPerKw: number; defectLossKrwPerKg: number; marginKrwPerKg: number; batchKg: number };
  change: { at: string; feature: string; title: string };
  nextPlannedStop: string;
  processTags: Record<string, string>;
  limits: Record<string, [number, number]>;
}
export type Tou = 'L' | 'M' | 'P';

export const CFG = (demoPlant as unknown as { analytics: AnalyticsConfig }).analytics;
export const ENGINE = '분석 엔진 v0.1 (규칙·통계, 가상 엔진)';
export const ENGINE_MODEL = { name: '분석 엔진', version: 'v0.1 (규칙·통계)' };
export const T0 = parseTime(CFG.from);
export const DAYS = CFG.days;
/** End of the analysis period (exclusive): 30 production days. Today's lots are listed but not analysed. */
export const T_END = T0 + DAYS * DAY;
export const ADOPT = parseTime(CFG.change.at);
export const ADOPT_D = Math.round((ADOPT - T0) / DAY);
export const PRICE = CFG.prices.touKrwPerKwh;
export const LOSS_PRICE = CFG.prices.defectLossKrwPerKg;
export const MARGIN = CFG.prices.marginKrwPerKg;
export const DEMAND_PRICE = CFG.prices.demandKrwPerKw;
export const BATCH_KG = CFG.prices.batchKg;

export interface Product {
  id: string;
  name: string;
  speed: number;
  /** kg per metre of sheet. */
  kgm: number;
  /** Design top speed for the OEE performance rate. */
  vmax: number;
}
export const PRODUCTS: Product[] = CFG.products.map((p) => ({
  id: p.id,
  name: p.name,
  speed: p.speed,
  kgm: ((p.widthM * p.thicknessMm) / 1000) * CFG.densityKgM3,
  vmax: p.speed + CFG.designSpeedMargin
}));
export const PROD = new Map(PRODUCTS.map((p) => [p.id, p]));
export const PKEYS = PRODUCTS.map((p) => p.id);
export const productName = (id: string) => (id === 'all' ? '전체 제품' : PROD.get(id)?.name ?? id);
export const SHIFT_NAME: Record<string, string> = Object.fromEntries(CFG.shifts.map((s) => [s.id, s.name]));
export const COMP = CFG.energyCircuits.map((c) => [c.id, c.name] as [string, string]);
export const TOU_NAME = CFG.tou.names;
export const touOf = (t: number): Tou => {
  const h = new Date(t).getUTCHours();
  return h >= CFG.tou.light[0] || h < CFG.tou.light[1] ? 'L' : CFG.tou.peakHours.includes(h) ? 'P' : 'M';
};

// ---------- text helpers (Korean display strings built here so screens and the PDF agree) ----------

export const fmt = (v: number | null | undefined, d = 0) => (v == null || !Number.isFinite(v) ? '—' : formatNumber(v, d));
export const sgn = (v: number, d = 1) => (v > 0 ? '+' : '') + fmt(v, d);
/** Won as 천 원 (detail text and tables, guide 9). */
export const krw = (v: number) => `${fmt(Math.round(v / 1000))}천 원`;
const pad2 = (n: number) => String(n).padStart(2, '0');
export const md = (t: number) => {
  const d = new Date(t);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
};
export const hm = (t: number) => {
  const d = new Date(t);
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
};
export const mdhm = (t: number) => `${md(t)} ${hm(t)}`;

// ---------- documents ----------

export interface LotRecord {
  id: string;
  workOrder: string;
  productId: string;
  start: string;
  end: string | null;
  status: 'done' | 'running';
  shift: string;
  materialLot: string;
  moisturePct: number;
  kg: number;
  runMin: number;
  microStops: number;
  microStopMin: number;
  batches: number;
  kwhPerBatch: number;
  params: { crRet: number; coolT: number; speed: number; bbT: number; mixTime: number; mxF: number; wmF: number };
  quality: { thicknessSigmaUm: number; defects: { thickness: number; bubble: number; surface: number; width: number } } | null;
  energy: { kwh: Record<string, number>; costKrw: number };
}
export interface StopRecord {
  id: string;
  start: string;
  end: string | null;
  reason: string;
  planned: boolean;
  source: 'MES' | 'Historian';
  lotId: string | null;
}
export interface SeriesFile {
  plantId: string;
  areaId: string;
  from: string;
  slots: number;
  stepMin: number;
  scale: number;
  series: Record<string, (number | null)[]>;
}
export interface CalenderData {
  lots: LotRecord[];
  stops: StopRecord[];
  process: SeriesFile;
  energy: SeriesFile;
}

export const loadCalenderData = async (): Promise<CalenderData> => {
  const [lots, stops, process, energy] = await Promise.all([
    loadFile<LotRecord[]>(CFG.files.lots),
    loadFile<StopRecord[]>(CFG.files.stops),
    loadFile<SeriesFile>(CFG.files.process),
    loadFile<SeriesFile>(CFG.files.energy)
  ]);
  return { lots, stops, process, energy };
};

// ---------- the analysis lot table (one row per lot, Historian · MES · QMS · EMS joined) ----------

export interface Lot {
  i: number;
  id: string;
  workOrder: string;
  prod: string;
  materialLot: string;
  t0: number;
  t1: number;
  m0: number;
  m1: number;
  day: number;
  shift: string;
  running: boolean;
  crRet: number;
  coolT: number;
  spd: number;
  speedDev: number;
  bbT: number;
  mixTime: number;
  mxF: number;
  wmF: number;
  moisture: number;
  micro: number;
  microMin: number;
  runMin: number;
  dur: number;
  kg: number;
  thk: number;
  pThk: number;
  pBub: number;
  pSurf: number;
  pWid: number;
  defect: number;
  defKg: number;
  batches: number;
  kwhBatch: number;
  kwhC: Record<string, number>;
  kwh: number;
  cost: number;
  /** kWh per tonne. */
  sec: number;
  chillPerH: number;
  /** First lot after a product change. */
  afterChange: boolean;
}

export interface Stop {
  id: string;
  reason: string;
  planned: boolean;
  source: 'MES' | 'Historian';
  m0: number;
  m1: number;
  t0: number;
  t1: number;
  ongoing: boolean;
  lotId: string | null;
}

export interface DayAgg {
  d: number;
  t: number;
  kwh: number;
  cost: number;
  tou: Record<Tou, number>;
  touCost: Record<Tou, number>;
  comp: Record<string, number>;
  idleKwh: number;
  idleCost: number;
  peak: number;
  peakAt: number;
  kg: number;
  defKg: number;
  run: number;
  ideal: number;
  actual: number;
  planned: number;
  micro: number;
  stopMin: number;
  stopBy: Record<string, number>;
  avail: number;
  perf: number;
  qual: number;
  oee: number;
  defRate: number;
  sec: number;
}

export interface Agg {
  kwh: number;
  cost: number;
  kg: number;
  defKg: number;
  run: number;
  ideal: number;
  actual: number;
  planned: number;
  idleCost: number;
  idleKwh: number;
  peak: number;
  micro: number;
  stopMin: number;
  avail: number;
  perf: number;
  qual: number;
  oee: number;
  defRate: number;
  sec: number;
  costT: number;
  loss: number;
}

/** Factor (feature) of the lot table. */
export interface Feature {
  id: keyof Lot & string;
  label: string;
  unit: string;
  src: string;
  tag: string;
  d: number;
  ctrl: boolean;
  cat?: boolean;
}
export const FEATS: Feature[] = [
  { id: 'crRet', label: '카렌다 2번 롤 리턴 온도', unit: '℃', src: 'Historian', tag: CFG.processTags.crRet, d: 1, ctrl: true },
  { id: 'coolT', label: '냉각롤 온도', unit: '℃', src: 'Historian', tag: CFG.processTags.coolT, d: 1, ctrl: true },
  { id: 'speedDev', label: '라인 속도(제품 기준 대비)', unit: 'm/min', src: 'Historian', tag: CFG.processTags.speed, d: 1, ctrl: true },
  { id: 'bbT', label: '반바리 내부 온도', unit: '℃', src: 'Historian', tag: CFG.processTags.bbT, d: 1, ctrl: true },
  { id: 'mixTime', label: '반바리 혼련 시간', unit: '초', src: 'Historian', tag: CFG.processTags.mixTime, d: 0, ctrl: true },
  { id: 'mxF', label: '믹싱롤 전단 온도', unit: '℃', src: 'Historian', tag: CFG.processTags.mxF, d: 1, ctrl: true },
  { id: 'wmF', label: '워밍롤 전단 온도', unit: '℃', src: 'Historian', tag: CFG.processTags.wmF, d: 1, ctrl: true },
  { id: 'moisture', label: '원료 수분', unit: '%', src: 'QMS', tag: '원료 수입검사 결과', d: 2, ctrl: false },
  { id: 'micro', label: '짧은 정지 횟수', unit: '회', src: 'Historian', tag: '속도 0 구간 자동 검출', d: 0, ctrl: false },
  { id: 'shift', label: '작업 조', unit: '', src: 'MES', tag: '작업 실적', d: 0, ctrl: false, cat: true }
];
export const FM = Object.fromEntries(FEATS.map((f) => [f.id, f])) as Record<string, Feature>;

export type TargetKey = 'defect' | 'pThk' | 'pBub' | 'pSurf' | 'thk' | 'sec';
export const TARGETS: Record<TargetKey, { label: string; unit: string; d: number; src: string }> = {
  defect: { label: '불량률', unit: '%', d: 2, src: 'QMS' },
  pThk: { label: '두께 불량', unit: '%', d: 2, src: 'QMS' },
  pBub: { label: '기포 불량', unit: '%', d: 2, src: 'QMS' },
  pSurf: { label: '표면 흠', unit: '%', d: 2, src: 'QMS' },
  thk: { label: '두께 편차(σ)', unit: 'μm', d: 1, src: 'QMS' },
  sec: { label: '에너지 원단위', unit: 'kWh/t', d: 0, src: 'EMS' }
};
export const DEF_TYPES: Record<string, string> = { pThk: '두께 불량', pBub: '기포 불량', pSurf: '표면 흠', pWid: '폭 불량' };

const num = (lot: Lot, k: string) => lot[k as keyof Lot] as number;
export const val = (lot: Lot, k: string): number | string => lot[k as keyof Lot] as number | string;

export interface Bin {
  key: string | number;
  lots: Lot[];
  lo: number | null;
  hi: number | null;
  label: string;
  n: number;
  mean: number;
}

/** Five quantile bins of a numeric factor (or the categories of a categorical one). */
export function bins(lots: Lot[], f: Feature, target?: string): Bin[] {
  const xs = lots.map((l) => val(l, f.id));
  let idx: number[];
  let keys: (string | number)[];
  if (f.cat) {
    keys = [...new Set(xs as string[])].sort();
    idx = xs.map((v) => keys.indexOf(v));
  } else {
    const nx = xs as number[];
    const edges = [...new Set([0.2, 0.4, 0.6, 0.8].map((q) => +quantile(nx, q).toFixed(6)))];
    idx = nx.map((v) => {
      let i = 0;
      while (i < edges.length && v > edges[i]) i++;
      return i;
    });
    keys = edges.concat([Infinity]).map((_, i) => i);
  }
  return keys
    .map((k, i) => ({ key: k, lots: lots.filter((_, j) => idx[j] === i) }))
    .filter((b) => b.lots.length)
    .map((b) => {
      const v = b.lots.map((l) => num(l, f.id));
      const lo = f.cat ? null : Math.min(...v);
      const hi = f.cat ? null : Math.max(...v);
      return {
        ...b,
        lo,
        hi,
        label: f.cat ? SHIFT_NAME[String(b.key)] : `${fmt(lo, f.d)}~${fmt(hi, f.d)}`,
        n: b.lots.length,
        mean: target ? mean(b.lots.map((l) => num(l, target))) : NaN
      };
    });
}

export interface FactorResult {
  f: Feature;
  r: number | null;
  eta: number;
  B: Bin[];
  worst: Bin;
  best: Bin;
  ushape: boolean;
  my: number;
}

/** Factors ranked by η² (share of the target's variance explained by the 5 bins), with Pearson r. */
export function factorRank(lots: Lot[], tk: string): FactorResult[] {
  const y = lots.map((l) => num(l, tk));
  const my = mean(y);
  const sst = sum(y.map((v) => (v - my) ** 2)) || 1;
  return FEATS.map((f) => {
    const B = bins(lots, f, tk);
    const ssb = sum(B.map((b) => b.n * (b.mean - my) ** 2));
    const eta = ssb / sst;
    const r = f.cat ? null : pearson(lots.map((l) => num(l, f.id)), y);
    const worst = B.reduce((a, b) => (b.mean > a.mean ? b : a), B[0]);
    const best = B.reduce((a, b) => (b.mean < a.mean ? b : a), B[0]);
    const ushape = !f.cat && B.length >= 4 && B[0].mean > my && B[B.length - 1].mean > my && Math.min(...B.slice(1, -1).map((b) => b.mean)) < my;
    return { f, r, eta, B, worst, best, ushape, my };
  }).sort((a, b) => b.eta - a.eta);
}
export const strength = (e: number) => (e >= 0.25 ? '강함' : e >= 0.1 ? '보통' : e >= 0.04 ? '약함' : '거의 없음');

// ---------- golden lots ----------

export const KEYF = ['crRet', 'coolT', 'speedDev'];
export interface GoldenRow {
  f: Feature;
  min: number;
  max: number;
  a10: number;
  a90: number;
  g10: number;
  g90: number;
  gmed: number;
  rec: number | null;
  recN: number;
  /** Recent 7-day mean outside the golden range → warning; no recent production → missing. */
  st: 'warning' | 'normal' | 'none';
}
export interface GoldenSet {
  pk: string;
  L: Lot[];
  G: Lot[];
  rows: GoldenRow[];
  RM: Record<string, GoldenRow>;
  IN: Lot[];
  OUT: Lot[];
  inR: (l: Lot) => boolean;
}

export interface Recommendation {
  id: string;
  cat: '품질' | '에너지' | '효율' | '설비';
  src: string[];
  title: string;
  finding: string;
  ev: [string, string][];
  action: string;
  /** Monthly effect in won (시연용 estimate). */
  benefit: number;
  bnote: string;
  conf: '높음' | '보통' | '낮음';
  confidence: number;
  /** Effect class (guide 9): measured after adoption, estimated, or potential (avoided cost). */
  effect: '확정' | '추정' | '잠재';
  link: { to: string; params?: Record<string, string> };
  preset?: '효과 확인';
  mv?: { sb: number; sa: number; cb: number; ca: number };
  trend?: boolean;
}

export interface Waste {
  key: 'idle' | 'peak' | 'tou' | 'excess';
  name: string;
  amount: number;
  desc: string;
}

export interface Analytics {
  data: CalenderData;
  /** All lots, today's included (lot trace). */
  allLots: Lot[];
  /** Completed lots of the 30-day analysis period. */
  lots: Lot[];
  stops: Stop[];
  NMIN: number;
  ST: Int16Array;
  MICRO: Uint8Array;
  PW: Float32Array;
  E: Record<string, Float32Array>;
  TOU: Tou[];
  Q15: Float32Array;
  Q15S: Uint8Array;
  days: DayAgg[];
  ALL: Agg;
  AVG_PRICE: number;
  agg: (d0: number, d1: number) => Agg;
  SECMED: Record<string, number>;
  GDQ: number;
  GOLDEN: Lot[];
  GOLD: Record<string, GoldenSet>;
  recs: Recommendation[];
  energy: EnergyReview;
}

export interface EnergyReview {
  xs: number[];
  ys: number[];
  co: number[];
  pred: number[];
  res: number[];
  r2: number;
  rs: number;
  idleCost: number;
  idleKwh: number;
  idleMin: number;
  byR: Record<string, { n: number; min: number; cost: number }>;
  maxAll: number;
  maxNo: number;
  top: number[];
  touKwh: number;
  touN: number;
  touSave: number;
  waitCost: number;
  waitMin: number;
  excess: number;
  cusum: number[];
  wastes: Waste[];
}

const cache = new WeakMap<CalenderData, Analytics>();

/** Build (once per loaded data) every aggregate the screens need. */
export function analyse(data: CalenderData): Analytics {
  const hit = cache.get(data);
  if (hit) return hit;
  const NMIN = Math.round((NOW - T0) / MINUTE);
  const mOf = (s: string) => Math.round((parseTime(s) - T0) / MINUTE);
  const ST = new Int16Array(NMIN);
  const MICRO = new Uint8Array(NMIN);

  const stops: Stop[] = data.stops.map((s) => {
    const m0 = mOf(s.start);
    const m1 = s.end ? mOf(s.end) : NMIN;
    return { id: s.id, reason: s.reason, planned: s.planned, source: s.source, m0, m1, t0: T0 + m0 * MINUTE, t1: T0 + m1 * MINUTE, ongoing: !s.end, lotId: s.lotId };
  });
  const SR: string[] = new Array(NMIN);
  for (const s of stops)
    if (s.source === 'MES')
      for (let k = s.m0; k < s.m1; k++) {
        ST[k] = s.planned ? -1 : 0;
        SR[k] = s.reason;
      }

  const allLots: Lot[] = data.lots.map((r, i) => {
    const m0 = mOf(r.start);
    const m1 = r.end ? mOf(r.end) : NMIN;
    const P = PROD.get(r.productId)!;
    const q = r.quality;
    const pThk = q?.defects.thickness ?? NaN;
    const pBub = q?.defects.bubble ?? NaN;
    const pSurf = q?.defects.surface ?? NaN;
    const pWid = q?.defects.width ?? NaN;
    const defect = pThk + pBub + pSurf + pWid;
    const kwh = sum(Object.values(r.energy.kwh));
    for (let k = m0; k < m1; k++) ST[k] = i + 1;
    return {
      i, id: r.id, workOrder: r.workOrder, prod: r.productId, materialLot: r.materialLot, t0: T0 + m0 * MINUTE, t1: T0 + m1 * MINUTE, m0, m1,
      day: Math.floor(m0 / 1440), shift: r.shift, running: r.status === 'running',
      crRet: r.params.crRet, coolT: r.params.coolT, spd: r.params.speed, speedDev: r.params.speed - P.speed, bbT: r.params.bbT, mixTime: r.params.mixTime,
      mxF: r.params.mxF, wmF: r.params.wmF, moisture: r.moisturePct, micro: r.microStops, microMin: r.microStopMin, runMin: r.runMin, dur: m1 - m0, kg: r.kg,
      thk: q?.thicknessSigmaUm ?? NaN, pThk, pBub, pSurf, pWid, defect, defKg: (r.kg * defect) / 100, batches: r.batches, kwhBatch: r.kwhPerBatch,
      kwhC: r.energy.kwh, kwh, cost: r.energy.costKrw, sec: kwh / (r.kg / 1000), chillPerH: (r.energy.kwh.chill ?? 0) / ((m1 - m0) / 60), afterChange: false
    };
  });
  for (const s of stops) if (s.source === 'Historian') for (let k = s.m0; k < s.m1; k++) MICRO[k] = 1;
  for (const l of allLots) l.afterChange = stops.some((s) => s.reason === '규격 교체' && s.m1 === l.m0);
  const lots = allLots.filter((l) => !l.running && l.t0 < T_END);

  // Minute power from the 15-minute EMS means.
  const circuits = COMP.map((c) => c[0]);
  const E: Record<string, Float32Array> = {};
  const scaleE = data.energy.scale;
  for (const c of circuits) {
    const src = data.energy.series[c];
    const arr = new Float32Array(NMIN);
    for (let k = 0; k < NMIN; k++) arr[k] = (src[Math.floor(k / 15)] ?? 0) / scaleE;
    E[c] = arr;
  }
  const PW = new Float32Array(NMIN);
  const TOU: Tou[] = new Array(NMIN);
  for (let k = 0; k < NMIN; k++) {
    let p = 0;
    for (const c of circuits) p += E[c][k];
    PW[k] = p;
    TOU[k] = touOf(T0 + k * MINUTE);
  }
  const nQ = Math.floor(NMIN / 15);
  const Q15 = new Float32Array(nQ);
  for (let b = 0; b < nQ; b++) Q15[b] = PW[b * 15];
  // Restart flags: the first 15 running minutes after 30 or more minutes of stop.
  const Q15S = new Uint8Array(nQ);
  {
    let len = 0;
    for (let k = 0; k < NMIN; k++) {
      if (ST[k] <= 0) len++;
      else {
        if (len >= 30) for (let q = k; q < Math.min(NMIN, k + 15); q++) Q15S[Math.floor(q / 15)] = 1;
        len = 0;
      }
    }
  }

  const zero = () => ({ L: 0, M: 0, P: 0 });
  const days: DayAgg[] = Array.from({ length: DAYS }, (_, d) => ({
    d, t: T0 + d * DAY, kwh: 0, cost: 0, tou: zero(), touCost: zero(), comp: Object.fromEntries(circuits.map((c) => [c, 0])), idleKwh: 0, idleCost: 0,
    peak: 0, peakAt: 0, kg: 0, defKg: 0, run: 0, ideal: 0, actual: 0, planned: 1440, micro: 0, stopMin: 0, stopBy: {}, avail: 0, perf: 0, qual: 0, oee: 0, defRate: 0, sec: 0
  }));
  const lastM = DAYS * 1440;
  for (let k = 0; k < Math.min(NMIN, lastM); k++) {
    const D = days[Math.floor(k / 1440)];
    const kwh = PW[k] / 60;
    const s = ST[k];
    const tu = TOU[k];
    D.kwh += kwh;
    D.cost += kwh * PRICE[tu];
    D.tou[tu] += kwh;
    D.touCost[tu] += kwh * PRICE[tu];
    for (const c of circuits) D.comp[c] += E[c][k] / 60;
    if (s <= 0) {
      D.idleKwh += kwh;
      D.idleCost += kwh * PRICE[tu];
    }
    if (s === -1) D.planned--;
    else if (s === 0) {
      D.stopMin++;
      const r = SR[k] ?? '기타';
      D.stopBy[r] = (D.stopBy[r] || 0) + 1;
    } else if (MICRO[k]) D.micro++;
    else {
      const l = allLots[s - 1];
      const P = PROD.get(l.prod)!;
      const kg = l.spd * P.kgm;
      D.run++;
      D.ideal += P.vmax;
      D.actual += l.spd;
      D.kg += kg;
      D.defKg += (kg * (Number.isFinite(l.defect) ? l.defect : 0)) / 100;
    }
  }
  for (let b = 0; b < Math.min(nQ, DAYS * 96); b++) {
    const D = days[Math.floor(b / 96)];
    if (Q15[b] > D.peak) {
      D.peak = Q15[b];
      D.peakAt = T0 + b * 15 * MINUTE;
    }
  }
  const agg = (d0: number, d1: number): Agg => {
    const a = { kwh: 0, cost: 0, kg: 0, defKg: 0, run: 0, ideal: 0, actual: 0, planned: 0, idleCost: 0, idleKwh: 0, peak: 0, micro: 0, stopMin: 0 };
    for (let d = d0; d <= d1; d++) {
      const D = days[d];
      for (const k of Object.keys(a) as (keyof typeof a)[]) a[k] = k === 'peak' ? Math.max(a.peak, D.peak) : a[k] + D[k];
    }
    const avail = a.run / a.planned;
    const perf = a.actual / a.ideal;
    const qual = 1 - a.defKg / a.kg;
    return { ...a, avail, perf, qual, oee: avail * perf * qual, defRate: (a.defKg / a.kg) * 100, sec: a.kwh / (a.kg / 1000), costT: a.cost / (a.kg / 1000), loss: a.defKg * LOSS_PRICE };
  };
  days.forEach((D) => {
    const a = agg(D.d, D.d);
    Object.assign(D, { avail: a.avail, perf: a.perf, qual: a.qual, oee: a.oee, defRate: a.defRate, sec: a.sec });
  });
  const ALL = agg(0, DAYS - 1);
  const AVG_PRICE = ALL.cost / ALL.kwh;

  // Golden lots are pooled over products (speed relative to the product standard, energy to the product median).
  const SECMED = Object.fromEntries(PKEYS.map((k) => [k, quantile(lots.filter((l) => l.prod === k).map((l) => l.sec), 0.5)]));
  const GDQ = quantile(lots.map((l) => l.defect), 0.4);
  const GOLDEN = lots.filter((l) => l.defect <= GDQ && l.sec <= SECMED[l.prod]);
  const goldenOf = (pk: string): GoldenSet => {
    const L = lots.filter((l) => pk === 'all' || l.prod === pk);
    const G = GOLDEN.filter((l) => pk === 'all' || l.prod === pk);
    const recent = L.filter((l) => l.day >= DAYS - 7);
    const rows: GoldenRow[] = FEATS.filter((f) => !f.cat && f.id !== 'micro').map((f) => {
      const all = L.map((l) => num(l, f.id));
      const gv = GOLDEN.map((l) => num(l, f.id));
      const rv = recent.map((l) => num(l, f.id));
      const r = {
        f, min: Math.min(...all), max: Math.max(...all), a10: quantile(all, 0.1), a90: quantile(all, 0.9), g10: quantile(gv, 0.1), g90: quantile(gv, 0.9),
        gmed: quantile(gv, 0.5), rec: rv.length ? mean(rv) : null, recN: rv.length
      };
      const st: GoldenRow['st'] = r.rec == null ? 'none' : r.rec < r.g10 || r.rec > r.g90 ? 'warning' : 'normal';
      return { ...r, st };
    });
    const RM = Object.fromEntries(rows.map((r) => [r.f.id, r]));
    const inR = (l: Lot) => KEYF.every((k) => num(l, k) >= RM[k].g10 && num(l, k) <= RM[k].g90);
    return { pk, L, G, rows, RM, IN: L.filter(inR), OUT: L.filter((l) => !inR(l)), inR };
  };
  const GOLD = Object.fromEntries(['all', ...PKEYS].map((k) => [k, goldenOf(k)]));

  const base = { data, allLots, lots, stops, NMIN, ST, MICRO, PW, E, TOU, Q15, Q15S, days, ALL, AVG_PRICE, agg, SECMED, GDQ, GOLDEN, GOLD };
  const energy = energyReview(base);
  const out: Analytics = { ...base, energy, recs: [] };
  out.recs = buildRecs(out);
  cache.set(data, out);
  return out;
}

type Base = Omit<Analytics, 'recs' | 'energy'>;

// ---------- energy review (baseline, idle heating, peaks, time-of-use) ----------

function energyReview(a: Base): EnergyReview {
  const { days, stops, E, TOU, PW, Q15, Q15S, ALL, AVG_PRICE } = a;
  const xs = days.map((D) => D.kg / 1000);
  const ys = days.map((D) => D.kwh);
  const co = ols(xs.map((v) => [v]), ys);
  const pred = xs.map((x) => co[0] + co[1] * x);
  const res = ys.map((y, i) => y - pred[i]);
  const my = mean(ys);
  const r2 = 1 - sum(res.map((r) => r * r)) / sum(ys.map((y) => (y - my) ** 2));
  const rs = sdev(res);
  const lastM = DAYS * 1440;
  let idleCost = 0;
  let idleKwh = 0;
  let idleMin = 0;
  const byR: EnergyReview['byR'] = {};
  stops
    .filter((s) => s.source === 'MES' && !s.planned && s.m1 - s.m0 >= 30 && s.m0 < lastM)
    .forEach((s) => {
      let c = 0;
      let k2 = 0;
      for (let k = s.m0; k < Math.min(s.m1, lastM); k++) {
        c += (E.heat[k] / 60) * PRICE[TOU[k]];
        k2 += E.heat[k] / 60;
      }
      idleCost += c;
      idleKwh += k2;
      idleMin += Math.min(s.m1, lastM) - s.m0;
      const b = (byR[s.reason] ??= { n: 0, min: 0, cost: 0 });
      b.n++;
      b.min += Math.min(s.m1, lastM) - s.m0;
      b.cost += c;
    });
  let maxAll = 0;
  let maxNo = 0;
  const nQ = Math.min(Q15.length, DAYS * 96);
  const blocks: number[] = [];
  for (let b = 0; b < nQ; b++) {
    maxAll = Math.max(maxAll, Q15[b]);
    if (!Q15S[b]) maxNo = Math.max(maxNo, Q15[b]);
    blocks.push(b);
  }
  blocks.sort((x, y) => Q15[y] - Q15[x]);
  const top = blocks.slice(0, 10);
  let touKwh = 0;
  let touN = 0;
  stops
    .filter((s) => s.reason === '규격 교체' && s.m0 < lastM)
    .forEach((s) => {
      let hit = false;
      for (let k = s.m0; k < Math.min(lastM, s.m1 + 15); k++)
        if (TOU[k] === 'P') {
          touKwh += PW[k] / 60;
          hit = true;
        }
      if (hit) touN++;
    });
  let waitCost = 0;
  let waitMin = 0;
  stops
    .filter((s) => s.reason === '원료 대기' && s.m0 < lastM)
    .forEach((s) => {
      waitMin += Math.min(s.m1, lastM) - s.m0;
      for (let k = s.m0; k < Math.min(s.m1, lastM); k++) waitCost += (PW[k] / 60) * PRICE[TOU[k]];
    });
  const excess = sum(res.filter((r) => r > 0)) * AVG_PRICE;
  const cusum: number[] = [];
  res.reduce((acc, r, i) => (cusum[i] = acc + r), 0);
  const touSave = touKwh * (PRICE.P - PRICE.L);
  const wastes: Waste[] = [
    { key: 'idle', name: '멈췄을 때 새는 전력', amount: idleCost, desc: `30분 이상 비계획 정지 중 롤 가열 ${fmt(idleKwh / 1000, 1)} MWh (${fmt(idleMin / 60, 1)} h)` },
    { key: 'peak', name: '최대수요 피크', amount: (maxAll - maxNo) * DEMAND_PRICE, desc: `재가동 직후 피크 ${fmt(maxAll)} kW, 재가동 제외 시 ${fmt(maxNo)} kW` },
    { key: 'tou', name: '비싼 시간대 작업', amount: touSave, desc: `최대부하 시간대에 걸친 규격 교체·재승온 ${touN}회, ${fmt(touKwh)} kWh` },
    { key: 'excess', name: '기준선을 넘긴 날', amount: excess, desc: `생산량 대비 기준선보다 많이 쓴 날 ${res.filter((r) => r > 0).length}일 합계` }
  ];
  void ALL;
  return { xs, ys, co, pred, res, r2, rs, idleCost, idleKwh, idleMin, byR, maxAll, maxNo, top, touKwh, touN, touSave, waitCost, waitMin, excess, cusum, wastes };
}

// ---------- recommendation engine R1–R8 (rules + statistics, deterministic) ----------

const confLabel = (n: number, e: number): Recommendation['conf'] => (n >= 30 && e >= 0.2 ? '높음' : n >= 12 && e >= 0.08 ? '보통' : '낮음');
/** Numeric confidence inside the band of its label (terms.json: 높음 ≥ 0.8, 보통 ≥ 0.6). */
const confValue = (label: Recommendation['conf'], strengthOf: number) => {
  const s = Math.max(0, Math.min(1, strengthOf));
  return label === '높음' ? 0.8 + 0.12 * s : label === '보통' ? 0.6 + 0.15 * s : 0.42 + 0.15 * s;
};

/** Daily mean of banbury kWh per batch (null on days without lots). */
export const dailyKwhPerBatch = (a: Pick<Analytics, 'days' | 'lots'>) =>
  a.days.map((d) => {
    const L = a.lots.filter((l) => l.day === d.d);
    return L.length ? mean(L.map((l) => l.kwhBatch)) : null;
  });

/** Banbury energy model: kWh/batch ~ temperature + mixing time + day (OLS). */
export const banburyModel = (lots: Lot[]) => ols(lots.map((l) => [l.bbT, l.mixTime, l.day]), lots.map((l) => l.kwhBatch));

function buildRecs(a: Analytics): Recommendation[] {
  const { lots, GOLD, stops, E, TOU, Q15, Q15S, AVG_PRICE } = a;
  const out: Recommendation[] = [];
  const monthKg = sum(lots.map((l) => l.kg));
  const lastM = DAYS * 1440;
  /* R1: calender roll return temperature band */
  {
    const g = GOLD.all.RM.crRet;
    const c = g.gmed;
    const half = Math.round(((g.g90 - g.g10) / 2) * 2) / 2;
    const inn = lots.filter((l) => Math.abs(l.crRet - c) <= half + 1);
    const out1 = lots.filter((l) => Math.abs(l.crRet - c) > half + 1);
    const base = mean(inn.map((l) => l.pThk));
    const exKg = sum(out1.map((l) => (Math.max(0, l.pThk - base) / 100) * l.kg));
    const fr = factorRank(lots, 'pThk').find((x) => x.f.id === 'crRet')!;
    const conf = confLabel(out1.length, fr.eta);
    const mo = mean(out1.map((l) => l.pThk));
    out.push({
      id: 'R1', cat: '품질', src: ['Historian', 'QMS'], title: `카렌다 2번 롤 리턴 온도 관리 폭을 ${fmt(c, 1)}±${fmt(half + 1, 1)}℃로 좁히고 이탈 경보 추가`,
      finding: `리턴 온도가 ${fmt(c - half - 1, 1)}~${fmt(c + half + 1, 1)}℃를 벗어난 로트(${out1.length}개, 전체의 ${fmt((out1.length / lots.length) * 100)}%)는 두께 불량이 ${fmt(mo, 2)}%로, 범위 안 로트 ${fmt(base, 2)}%의 ${fmt(mo / base, 1)}배입니다. 양쪽으로 벗어날 때 모두 나빠지는 U자 관계입니다.`,
      ev: [['영향도(η²) · 두께 불량', fmt(fr.eta, 2)], ['이탈 로트', `${out1.length} / ${lots.length}`], ['이탈 로트 두께 편차', `${fmt(mean(out1.map((l) => l.thk)), 1)} μm`], ['초과 불량량(30일)', `${fmt(exKg / 1000, 1)} t`]],
      action: `롤 리턴 온도에는 설정값 태그가 없습니다. 기준 범위를 등록하고 ±${fmt(half + 1, 1)}℃ 이탈이 5분 지속되면 주의 알림을 냅니다. 이탈이 잦은 로트의 온조기(오일 히터) 제어 상태를 점검합니다.`,
      benefit: exKg * LOSS_PRICE * 0.7, bnote: `초과 불량량 × 불량 손실 단가 ${fmt(LOSS_PRICE)}원/kg × 회수 가능 70%(가정)`, conf, confidence: confValue(conf, fr.eta / 0.5),
      effect: '추정', link: { to: 'DMO-050', params: { 'f.target': 'pThk', feat: 'crRet' } }
    });
  }
  /* R2: raw-material moisture limit (QMS incoming inspection) */
  {
    const fr = factorRank(lots, 'pBub').find((x) => x.f.id === 'moisture')!;
    const th = Math.round((fr.worst.lo ?? 0.6) * 20) / 20;
    const hi = lots.filter((l) => l.moisture > th);
    const lo = lots.filter((l) => l.moisture <= th);
    const base = mean(lo.map((l) => l.pBub));
    const exKg = sum(hi.map((l) => (Math.max(0, l.pBub - base) / 100) * l.kg));
    const nDays = new Set(hi.map((l) => l.day)).size;
    const conf = confLabel(hi.length, fr.eta);
    const mh = mean(hi.map((l) => l.pBub));
    out.push({
      id: 'R2', cat: '품질', src: ['QMS', 'MES'], title: `원료 수분 수입검사 상한 ${fmt(th, 2)}% 추가, 초과 원료는 예비 건조 후 투입`,
      finding: `수분 ${fmt(th, 2)}% 초과 원료로 만든 로트(${hi.length}개)의 기포 불량은 ${fmt(mh, 2)}%로 나머지 ${fmt(base, 2)}%의 ${fmt(mh / base, 1)}배입니다. 초과 로트는 ${nDays}일에 몰려 있어 같은 날 입고된 원료의 영향으로 보입니다(입고 조건 확인 필요).`,
      ev: [['영향도(η²) · 기포 불량', fmt(fr.eta, 2)], ['초과 로트', `${hi.length}개`], ['초과 불량량(30일)', `${fmt(exKg / 1000, 1)} t`], ['현재 수입검사 기준', '수분 항목 없음(가정)']],
      action: 'QMS 수입검사 항목에 원료 수분 상한을 추가하고, 초과 원료는 MES 작업지시 투입 전에 예비 건조 공정을 거치게 합니다. 습도가 높은 날은 건조 원료를 먼저 씁니다.',
      benefit: exKg * LOSS_PRICE * 0.6, bnote: `초과 불량량 × ${fmt(LOSS_PRICE)}원/kg × 회수 가능 60%(가정, 건조 비용 미반영)`, conf, confidence: confValue(conf, fr.eta / 0.5),
      effect: '추정', link: { to: 'DMO-050', params: { 'f.target': 'pBub', feat: 'moisture' } }
    });
  }
  /* R3: cool-roll set point (already changed) — measurement and verification */
  {
    const before = lots.filter((l) => l.t0 >= ADOPT - 14 * DAY && l.t0 < ADOPT);
    const after = lots.filter((l) => l.t0 >= ADOPT);
    const sb = mean(before.map((l) => l.pSurf));
    const sa = mean(after.map((l) => l.pSurf));
    const cb = mean(before.map((l) => l.chillPerH));
    const ca = mean(after.map((l) => l.chillPerH));
    const runH = sum(lots.map((l) => l.dur)) / 60;
    const gain = ((sb - sa) / 100) * monthKg * LOSS_PRICE;
    const extra = (ca - cb) * runH * AVG_PRICE;
    const mix = (p: Lot[]) => PKEYS.map((k) => `${PROD.get(k)!.name.split(' ')[0]}${PROD.get(k)!.name.split(' ')[2] ?? ''} ${fmt((p.filter((l) => l.prod === k).length / p.length) * 100)}%`).join(' · ');
    out.push({
      id: 'R3', cat: '품질', src: ['Historian', 'QMS', 'EMS'], title: `${CFG.change.title} (${md(ADOPT)} 적용, 효과 확인 중)`,
      finding: `적용 전 14일 표면 흠 ${fmt(sb, 2)}% → 적용 후 ${fmt(sa, 2)}%로 줄었습니다. 칠러 전력은 운전 시간당 ${fmt(cb, 1)} → ${fmt(ca, 1)} kWh로 늘었지만 불량 감소 효과가 더 큽니다.`,
      ev: [['냉각롤 평균 온도', `${fmt(mean(before.map((l) => l.coolT)), 1)} → ${fmt(mean(after.map((l) => l.coolT)), 1)} ℃`], ['표면 흠', `${fmt(sb, 2)} → ${fmt(sa, 2)} %`], ['칠러 전력 증가(월)', krw(extra)], ['비교 로트 수', `전 ${before.length} · 후 ${after.length}`]],
      action: `적용 전후 단순 비교입니다. 제품 구성이 달라 효과가 섞였을 수 있습니다(전 ${mix(before)} / 후 ${mix(after)}). 4주 더 유지한 뒤 제품별로 다시 확인합니다.`,
      benefit: gain - extra, bnote: `표면 흠 감소 × 월 생산량 × ${fmt(LOSS_PRICE)}원/kg − 칠러 전력 증가분`, conf: '보통', confidence: confValue('보통', 0.4),
      effect: '확정', link: { to: 'DMO-050', params: { 'f.target': 'pSurf', feat: 'coolT' } }, mv: { sb, sa, cb, ca }, preset: '효과 확인'
    });
  }
  /* R4: idle roll heating during unplanned stops of 30 minutes or more */
  {
    let kwh = 0;
    let cost = 0;
    let n = 0;
    let mins = 0;
    stops
      .filter((s) => s.source === 'MES' && !s.planned && s.m1 - s.m0 >= 30 && s.m0 < lastM)
      .forEach((s) => {
        n++;
        const e = Math.min(s.m1, lastM);
        mins += e - s.m0;
        for (let k = s.m0; k < e; k++) {
          kwh += E.heat[k] / 60;
          cost += (E.heat[k] / 60) * PRICE[TOU[k]];
        }
      });
    out.push({
      id: 'R4', cat: '에너지', src: ['EMS', 'MES', 'Historian'], title: '30분 이상 정지가 예상되면 롤 가열을 대기 모드(설정의 60%)로 낮춤',
      finding: `30일 동안 30분 이상 비계획 정지가 ${n}회(${fmt(mins / 60, 1)}시간) 있었고, 그동안 롤 가열이 ${fmt(kwh)} kWh(${krw(cost)})를 썼습니다. 라인 속도가 0인데도 가열 전력은 운전 때와 거의 같습니다.`,
      ev: [['정지 중 롤 가열 전력', `${fmt((kwh / mins) * 60)} kW`], ['운전 중 롤 가열 전력', `${fmt(mean(lots.map((l) => l.kwhC.heat / (l.dur / 60))))} kW`], ['대상 정지', `${n}회 · ${fmt(mins / 60, 1)} h`], ['주요 사유', '규격 교체 · 설비 고장']],
      action: 'MES에 규격 교체·설비 고장이 등록되면 예상 정지 시간을 받아, 30분 이상이면 가열 설정을 낮추라는 알림을 냅니다. 재가동 전 승온 시간을 고려해 복귀 20분 전 원래 설정으로 돌립니다.',
      benefit: cost * 0.4, bnote: '정지 중 롤 가열 비용 × 절감률 40%(가정, 재승온 추가 전력 미반영)', conf: '보통', confidence: confValue('보통', 0.5),
      effect: '추정', link: { to: 'DMO-070' }
    });
  }
  /* R5: demand peaks right after restarts */
  {
    const { maxAll, maxNo, top } = a.energy;
    const nS = top.filter((b) => Q15S[b]).length;
    const dk = maxAll - maxNo;
    void Q15;
    const conf = nS >= 5 ? '높음' : '보통';
    out.push({
      id: 'R5', cat: '에너지', src: ['EMS', 'MES'], title: '재가동 순서를 나눠 최대수요 전력 낮추기 (롤 승온 먼저, 반바리 15분 뒤)',
      finding: `30일 최대수요 상위 10개 구간(15분) 중 ${nS}개가 30분 이상 정지 후 재가동 직후였습니다. 롤 재승온과 반바리 기동이 겹치기 때문입니다. 재가동 구간을 빼면 최대수요는 ${fmt(maxAll)} → ${fmt(maxNo)} kW입니다.`,
      ev: [['최대수요(15분)', `${fmt(maxAll)} kW`], ['재가동 구간 제외 시', `${fmt(maxNo)} kW`], ['낮출 수 있는 폭', `${fmt(dk)} kW`], ['상위 10개 중 재가동', `${nS}개`]],
      action: 'MES 재가동 등록 시 순서 안내를 냅니다: 롤 가열 승온 → 15분 뒤 반바리 기동. 최대부하 시간대(11시, 13~18시)에는 규격 교체 시작을 피하도록 생산 계획에 표시합니다.',
      benefit: dk * DEMAND_PRICE, bnote: `낮출 수 있는 최대수요 × 기본요금 ${fmt(DEMAND_PRICE)}원/kW·월(가상)`, conf, confidence: confValue(conf, nS / 10),
      effect: '추정', link: { to: 'DMO-070' }
    });
  }
  /* R6: short stops the MES does not record */
  {
    const n = sum(lots.map((l) => l.micro));
    const mins = sum(lots.map((l) => l.microMin));
    const kg = sum(lots.map((l) => l.microMin * l.spd * PROD.get(l.prod)!.kgm));
    const byP = PKEYS.map((k) => {
      const L = lots.filter((l) => l.prod === k);
      return [k, sum(L.map((l) => l.micro)) / L.length] as [string, number];
    }).sort((x, y) => y[1] - x[1]);
    const hiSp = lots.filter((l) => l.speedDev > 0.6);
    const loSp = lots.filter((l) => l.speedDev <= 0.6);
    const mesStops = stops.filter((s) => s.source === 'MES' && !s.planned && s.m0 < lastM).length;
    out.push({
      id: 'R6', cat: '효율', src: ['Historian', 'MES'], title: 'Historian이 찾은 짧은 정지를 MES 비가동 이력에 자동 등록하고 사유 입력 받기',
      finding: `라인 속도가 0으로 떨어진 1~4분 정지가 ${fmt(n)}회(${fmt(mins / 60, 1)}시간) 있었지만 MES에는 기록되지 않았습니다. ${productName(byP[0][0])}에서 로트당 ${fmt(byP[0][1], 1)}회로 가장 많고, 기준보다 0.6 m/min 넘게 빨리 돌린 로트는 로트당 ${fmt(mean(hiSp.map((l) => l.micro)), 1)}회로 나머지 ${fmt(mean(loSp.map((l) => l.micro)), 1)}회보다 많습니다.`,
      ev: [['짧은 정지(30일)', `${fmt(n)}회 · ${fmt(mins / 60, 1)} h`], ['MES 비가동 기록', `${mesStops}건 (짧은 정지 0건)`], ['놓친 생산량', `${fmt(kg / 1000, 1)} t`], ['가장 잦은 제품', productName(byP[0][0])]],
      action: `속도 태그(${CFG.processTags.speed})가 0.5 m/min 아래로 1분 이상 머물면 MES에 비가동 후보로 올리고 작업자에게 사유를 묻습니다. 사유가 쌓이면 와인더 장력·시트 끊김 등 원인별로 다시 분석합니다.`,
      benefit: kg * 0.5 * MARGIN, bnote: `놓친 생산량 × 회복 50%(가정) × 공헌이익 ${fmt(MARGIN)}원/kg(가상)`, conf: '보통', confidence: confValue('보통', 0.5),
      effect: '추정', link: { to: 'DMO-080' }
    });
  }
  /* R7 + R8: banbury energy model */
  const co = banburyModel(lots);
  {
    const night = lots.filter((l) => l.shift === 'C');
    const dayL = lots.filter((l) => l.shift !== 'C');
    const dm = mean(night.map((l) => l.mixTime)) - mean(dayL.map((l) => l.mixTime));
    const nb = sum(night.map((l) => l.batches));
    const cost = dm * co[2] * nb * AVG_PRICE;
    const qN = mean(night.map((l) => l.pBub));
    const qD = mean(dayL.map((l) => l.pBub));
    out.push({
      id: 'R7', cat: '효율', src: ['Historian', 'MES', 'EMS'], title: `야간 조 반바리 혼련 시간을 주간 수준(${fmt(mean(dayL.map((l) => l.mixTime)))}초)으로 맞춤`,
      finding: `야간 조 배치당 혼련 시간이 ${fmt(dm)}초 깁니다. 혼련 시간 1초당 배치 전력이 ${fmt(co[2], 3)} kWh 늘어나는 것으로 추정되어, 야간 조 ${fmt(nb)}배치에서 ${fmt(dm * co[2] * nb)} kWh를 더 썼습니다. 기포 불량은 야간 ${fmt(qN, 2)}% · 주간 ${fmt(qD, 2)}%로 긴 혼련이 품질을 높이지는 않았습니다.`,
      ev: [['혼련 시간 차이', `+${fmt(dm)}초/배치`], ['1초당 배치 전력', `${fmt(co[2], 3)} kWh`], ['야간 조 배치 수', fmt(nb)], ['추가 전력(30일)', `${fmt(dm * co[2] * nb)} kWh`]],
      action: '혼련 종료를 시간 대신 배출 온도 기준으로 통일하고, 야간 조 작업 표준을 재교육합니다. MES 작업지시에 레시피별 혼련 시간 상한을 넣습니다.',
      benefit: cost, bnote: '추가 전력 × 평균 전력 단가(시간대 가중)', conf: '보통', confidence: confValue('보통', 0.4), effect: '추정', link: { to: 'DMO-080' }
    });
  }
  {
    const slope = co[3];
    const first = lots.filter((l) => l.day < 7);
    const last = lots.filter((l) => l.day >= DAYS - 7);
    const adj = (l: Lot) => l.kwhBatch - co[1] * (l.bbT - 118) - co[2] * (l.mixTime - 268);
    const d = mean(last.map(adj)) - mean(first.map(adj));
    const nb = sum(lots.map((l) => l.batches));
    out.push({
      id: 'R8', cat: '설비', src: ['EMS', 'Historian'], title: `반바리 배치당 전력이 꾸준히 오름: 다음 계획 정비(${md(parseTime(CFG.nextPlannedStop))})에 로터·냉각수 점검`,
      finding: `온도와 혼련 시간의 영향을 빼고 보면 배치당 전력이 하루 ${fmt(slope, 3)} kWh씩 올라, 첫 주보다 마지막 주가 ${fmt(d, 2)} kWh(${fmt((d / mean(first.map(adj))) * 100, 1)}%) 높습니다. 로터 마모나 챔버 냉각 저하일 수 있으나 원인은 확정하지 않았습니다.`,
      ev: [['배치당 전력 증가', `${fmt(slope, 3)} kWh/일`], ['첫 주 → 마지막 주', `${fmt(mean(first.map(adj)), 1)} → ${fmt(mean(last.map(adj)), 1)} kWh`], ['모델 설명 변수', '내부 온도·혼련 시간·날짜'], ['분석 배치 수', fmt(nb)]],
      action: `${md(parseTime(CFG.nextPlannedStop))} 계획 정비 때 로터 팁 간극과 챔버 냉각수 유량을 점검합니다. 점검 결과를 설비 이력에 남기고, 같은 지표를 예지 보전 감시 항목으로 등록합니다.`,
      benefit: d * nb * AVG_PRICE, bnote: '증가분 × 월 배치 수 × 평균 전력 단가 (방치 시 추가 비용)', conf: '보통', confidence: confValue('보통', 0.3),
      effect: '잠재', link: { to: 'DMO-080' }, trend: true
    });
  }
  return out.sort((x, y) => y.benefit - x.benefit);
}

// ---------- recommendation status (people decide: 채택 · 보류 · 기각) ----------

export type RecStatus = '신규' | '채택' | '보류' | '기각' | '효과 확인';
export interface RecDecision {
  status: '채택' | '보류' | '기각';
  reason: string;
  by: string;
  at: string;
}
export const REC_STEPS: RecStatus[] = ['신규', '채택', '효과 확인'];
export const recStatus = (r: Recommendation, decisions: Record<string, RecDecision>): RecStatus => decisions[r.id]?.status ?? r.preset ?? '신규';
/** Open recommendations: not rejected and not yet verified. */
export const openRecs = (recs: Recommendation[], decisions: Record<string, RecDecision>) => recs.filter((r) => !['기각', '효과 확인'].includes(recStatus(r, decisions)));

// ---------- overview, lot detail and live check ----------

export interface Kpi {
  id: string;
  label: string;
  value: number;
  unit: string;
  digits: number;
  prev: number;
  lowerBetter: boolean;
  src: string;
  change: string;
}
const changeText = (now: number, prev: number, d: number, unit: string, lowerBetter: boolean) => {
  const dv = now - prev;
  if (Math.abs(dv) < 10 ** -d / 2) return '전 7일과 같음';
  return `전 7일 대비 ${sgn(dv, d)}${unit} · ${(lowerBetter ? dv < 0 : dv > 0) ? '개선' : '악화'}`;
};

/** KPI cards of the overview: last 7 production days against the 7 days before. */
export function overviewKpis(a: Analytics, decisions: Record<string, RecDecision>): { kpis: Kpi[]; opportunity: number; openCount: number; w1: Agg; w0: Agg; period: string } {
  const w1 = a.agg(DAYS - 7, DAYS - 1);
  const w0 = a.agg(DAYS - 14, DAYS - 8);
  const open = openRecs(a.recs, decisions);
  const k = (id: string, label: string, v1: number, v0: number, unit: string, digits: number, lowerBetter: boolean, src: string, cu = unit, scale = 1): Kpi => ({
    id, label, value: v1, prev: v0, unit, digits, lowerBetter, src, change: changeText(v1 / scale, v0 / scale, digits, cu, lowerBetter)
  });
  return {
    kpis: [
      k('oee', '설비종합효율(OEE)', w1.oee * 100, w0.oee * 100, '%', 1, false, 'MES·Historian·QMS', '%p'),
      k('defectRate', '불량률', w1.defRate, w0.defRate, '%', 2, true, 'QMS', '%p'),
      k('sec', '에너지 원단위', w1.sec, w0.sec, 'kWh/t', 0, true, 'EMS÷MES', ''),
      k('costT', '톤당 에너지 비용', w1.costT, w0.costT, '원/t', 0, true, 'EMS', '원'),
      k('loss', '불량 손실(7일)', w1.loss, w0.loss, '원', 0, true, 'QMS', '천 원', 1000)
    ],
    opportunity: sum(open.map((r) => r.benefit)),
    openCount: open.length,
    w1,
    w0,
    period: `${md(a.days[DAYS - 7].t)}~${md(a.days[DAYS - 1].t)}`
  };
}

export const lotLevel = (l: Lot): 'critical' | 'warning' | 'normal' => (l.defect >= 4 ? 'critical' : l.defect >= 2.5 ? 'warning' : 'normal');

export interface LotDeviation {
  r: GoldenRow;
  v: number;
  gap: number;
}
/** Conditions of a lot outside the golden range, largest relative gap first. */
export function lotDiag(a: Analytics, l: Lot): LotDeviation[] {
  const out: LotDeviation[] = [];
  a.GOLD[l.prod].rows.forEach((r) => {
    const v = num(l, r.f.id);
    if (v < r.g10 || v > r.g90) out.push({ r, v, gap: v < r.g10 ? v - r.g10 : v - r.g90 });
  });
  return out.sort((x, y) => Math.abs(y.gap) / (y.r.g90 - y.r.g10 || 1) - Math.abs(x.gap) / (x.r.g90 - x.r.g10 || 1));
}

/** One-paragraph interpretation of a lot (virtual engine; a person confirms it). */
export function lotSummary(a: Analytics, l: Lot): { text: string; topType: string | null; confidence: number } {
  if (l.running) return { text: '진행 중인 로트입니다. 검사(QMS) 결과는 로트가 끝난 뒤에 들어옵니다.', topType: null, confidence: 0 };
  const dg = lotDiag(a, l);
  const types: [string, string][] = [['pThk', '두께 불량'], ['pBub', '기포'], ['pSurf', '표면 흠'], ['pWid', '폭 불량']];
  const topType = types.reduce((x, y) => (num(l, y[0]) > num(l, x[0]) ? y : x));
  const cause: Record<string, string[]> = { pThk: ['crRet', 'speedDev'], pBub: ['moisture', 'bbT'], pSurf: ['coolT'], pWid: [] };
  const hit = dg.filter((d) => cause[topType[0]].includes(d.r.f.id) && !(d.r.f.id === 'speedDev' && d.gap < 0) && !(d.r.f.id === 'moisture' && d.gap < 0));
  const text =
    l.defect < 2
      ? `불량률 ${fmt(l.defect, 2)}%로 양호한 로트입니다.${dg.length ? ` 다만 ${dg.map((d) => d.r.f.label).join(', ')}이(가) 최적 범위 밖이었습니다.` : ' 주요 조건이 모두 최적 범위 안이었습니다.'}`
      : `가장 큰 불량은 ${topType[1]} ${fmt(num(l, topType[0]), 2)}%입니다. ${
          hit.length
            ? hit.map((d) => `${d.r.f.label}이(가) ${fmt(d.v, d.r.f.d)}${d.r.f.unit}로 최적 범위(${fmt(d.r.g10, d.r.f.d)}~${fmt(d.r.g90, d.r.f.d)})보다 ${fmt(Math.abs(d.gap), d.r.f.d)}${d.r.f.unit} ${d.gap > 0 ? '높았습니다' : '낮았습니다'}`).join('. ') +
              '. 품질 요인 분석에서 이 신호가 해당 불량과 관련이 큰 것으로 나왔습니다.'
            : '관련 신호는 범위 안이어서 다른 원인(원료 로트, 설비 상태)을 확인해야 합니다.'
        }`;
  return { text, topType: topType[0], confidence: hit.length ? 0.72 : l.defect < 2 ? 0.8 : 0.55 };
}

/** Default lot of the trace screen: the latest completed lot with a key condition outside the golden range. */
export const defaultLot = (a: Analytics): Lot => [...a.lots].reverse().find((l) => !a.GOLD.all.inR(l) && l.defect >= 2.5) ?? a.lots[a.lots.length - 1];

export interface Lane {
  key: string;
  label: string;
  unit: string;
  src: string;
  color: string;
  band: [number, number] | null;
  times: number[];
  values: (number | null)[];
}

/** Process values of one lot on the same time axis (5-minute Historian means, 15-minute EMS power). */
export function lotLanes(a: Analytics, l: Lot): { lanes: Lane[]; micro: Stop[] } {
  const p = a.data.process;
  const step = p.stepMin;
  const pFrom = parseTime(p.from);
  const s0 = Math.max(0, Math.ceil((l.t0 - pFrom) / (step * MINUTE)));
  const s1 = Math.min(p.slots, Math.floor((l.t1 - pFrom) / (step * MINUTE)));
  const times: number[] = [];
  for (let s = s0; s < s1; s++) times.push(pFrom + s * step * MINUTE);
  const tag = CFG.processTags;
  const G = a.GOLD[l.prod].RM;
  const P = PROD.get(l.prod)!;
  const read = (key: string) => times.map((_, i) => {
    const v = p.series[tag[key]][s0 + i];
    return v == null ? null : v / p.scale;
  });
  const power = times.map((t) => {
    const b = Math.floor((t - T0) / (15 * MINUTE));
    return b < a.Q15.length ? Math.round(a.Q15[b]) : null;
  });
  const lanes: Lane[] = [
    { key: 'crRet', label: '2번 롤 리턴 온도', unit: '℃', src: 'Historian', color: 'color-series-1', band: [G.crRet.g10, G.crRet.g90], times, values: read('crRet') },
    { key: 'coolT', label: '냉각롤 온도', unit: '℃', src: 'Historian', color: 'color-series-4', band: [G.coolT.g10, G.coolT.g90], times, values: read('coolT') },
    { key: 'bbT', label: '반바리 내부 온도', unit: '℃', src: 'Historian', color: 'color-series-2', band: [G.bbT.g10, G.bbT.g90], times, values: read('bbT') },
    { key: 'speed', label: '라인 속도', unit: 'm/min', src: 'Historian', color: 'color-series-3', band: [P.speed + G.speedDev.g10, P.speed + G.speedDev.g90], times, values: read('speed') },
    { key: 'power', label: '라인 전력', unit: 'kW', src: 'EMS', color: 'color-series-5', band: null, times, values: power }
  ];
  const micro = a.stops.filter((s) => s.source === 'Historian' && s.lotId === l.id);
  return { lanes, micro };
}

export interface LiveRow {
  f: Feature;
  value: number | null;
  range: [number, number];
  level: 'critical' | 'warning' | 'normal' | 'missing';
  stopped: boolean;
}

/** Current operating conditions (last 5-minute values at "now") against the golden range of the current product. */
export function liveCheck(a: Analytics): { product: string; at: number; running: boolean; rows: LiveRow[]; stopNote: string | null } {
  const p = a.data.process;
  const last = p.slots - 1;
  const at = parseTime(p.from) + (last + 1) * p.stepMin * MINUTE;
  const cur = a.allLots[a.allLots.length - 1];
  const pk = cur.prod;
  const G = a.GOLD[pk];
  const v = (key: string) => {
    const x = p.series[CFG.processTags[key]][last];
    return x == null ? null : x / p.scale;
  };
  const speed = v('speed');
  const stopped = speed != null && speed < 0.5;
  const values: Record<string, number | null> = { crRet: v('crRet'), coolT: v('coolT'), speedDev: speed == null ? null : speed - PROD.get(pk)!.speed, bbT: v('bbT'), mxF: v('mxF'), wmF: v('wmF') };
  const rows = ['crRet', 'coolT', 'speedDev', 'bbT', 'mxF', 'wmF'].map((id) => {
    const r = G.RM[id];
    const x = values[id];
    const w = r.g90 - r.g10;
    const level: LiveRow['level'] = x == null ? 'missing' : x < r.g10 - w || x > r.g90 + w ? 'critical' : x < r.g10 || x > r.g90 ? 'warning' : 'normal';
    return { f: FM[id], value: x, range: [r.g10, r.g90] as [number, number], level, stopped: stopped && (id === 'speedDev' || id === 'bbT') };
  });
  const ongoing = a.stops.find((s) => s.ongoing && s.source === 'MES');
  const stopNote = ongoing ? `${hm(ongoing.t0)}부터 정지 중 · 사유 ${ongoing.reason} (${fmt((NOW - ongoing.t0) / MINUTE)}분)` : null;
  return { product: pk, at, running: !stopped, rows, stopNote };
}

/** Data sources joined by the analytics (overview "데이터 연결 상태"). */
export function sourceRows(a: Analytics) {
  const tags = Object.keys(CFG.processTags).length;
  const mesStops = a.stops.filter((s) => s.source === 'MES').length;
  return [
    { id: 'Historian', use: `공정 신호 ${tags}개 태그 (온도·속도·혼련 시간), 5분 평균`, count: `${fmt(a.data.process.slots * tags)}점`, key: '시각 → 로트 시간 구간', rate: 1 },
    { id: 'MES', use: '작업지시·로트 실적·비가동 이력', count: `${fmt(a.allLots.length)}로트 · ${fmt(mesStops)}정지`, key: '로트 번호, 시작·종료 시각', rate: 1 },
    { id: 'QMS', use: '로트 검사(불량 유형·두께), 원료 수입검사', count: `${fmt(a.allLots.filter((l) => !l.running).length * 2)}건`, key: '로트 번호, 원료 입고 번호', rate: 1 },
    { id: 'EMS', use: `계통별 전력 15분 값(${COMP.length}개 계통), 요금 시간대`, count: `${fmt(a.data.energy.slots * COMP.length)}점`, key: '시각 → 로트·정지 구간', rate: 1 }
  ];
}

// ---------- energy screen ----------

export function energyDay(a: Analytics, d: number) {
  const b0 = d * 96;
  const slots = Array.from({ length: 96 }, (_, j) => {
    const b = b0 + j;
    const t = T0 + b * 15 * MINUTE;
    const kind: 'run' | 'restart' | 'idle' = a.Q15S[b] ? 'restart' : a.ST[b * 15 + 7] <= 0 ? 'idle' : 'run';
    return { t, kw: a.Q15[b], kind, tou: touOf(t) };
  });
  return { day: a.days[d], slots };
}
export const peakDay = (a: Analytics) => a.days.reduce((x, y) => (y.peak > x.peak ? y : x));
export function touTotals(a: Analytics) {
  const tou: Record<Tou, number> = { L: 0, M: 0, P: 0 };
  const touC: Record<Tou, number> = { L: 0, M: 0, P: 0 };
  const idleT: Record<Tou, number> = { L: 0, M: 0, P: 0 };
  a.days.forEach((d) => {
    (Object.keys(tou) as Tou[]).forEach((k) => {
      tou[k] += d.tou[k];
      touC[k] += d.touCost[k];
    });
  });
  for (let k = 0; k < Math.min(a.NMIN, DAYS * 1440); k++) if (a.ST[k] <= 0) idleT[a.TOU[k]] += a.PW[k] / 60;
  return (['L', 'M', 'P'] as Tou[]).map((k) => ({ id: k, name: TOU_NAME[k], price: PRICE[k], kwh: tou[k], share: tou[k] / a.ALL.kwh, cost: touC[k], idleKwh: idleT[k] }));
}
export function flaggedDays(a: Analytics) {
  const { res, rs, ys } = a.energy;
  return a.days
    .filter((_, i) => res[i] > 1.2 * rs)
    .map((d) => {
      const top = Object.entries(d.stopBy).sort((x, y) => y[1] - x[1])[0];
      return { id: String(d.d), day: md(d.t), mwh: ys[d.d] / 1000, over: res[d.d] / 1000, stopH: d.stopMin / 60, top: top ? `${top[0]} ${fmt(top[1] / 60, 1)} h` : '—' };
    });
}

// ---------- equipment efficiency screen ----------

export function oeeLosses(a: Analytics) {
  const A = a.ALL;
  const cal = (DAYS * 1440) / 60;
  const plannedOff = cal - A.planned / 60;
  const stopH: Record<string, number> = {};
  const cnt: Record<string, number> = {};
  a.stops
    .filter((s) => s.source === 'MES' && !s.planned && s.m0 < DAYS * 1440)
    .forEach((s) => {
      stopH[s.reason] = (stopH[s.reason] || 0) + (Math.min(s.m1, DAYS * 1440) - s.m0) / 60;
      cnt[s.reason] = (cnt[s.reason] || 0) + 1;
    });
  const microH = A.micro / 60;
  const runH = A.run / 60;
  const speedLoss = runH * (1 - A.perf);
  const qualLoss = runH * A.perf * (1 - A.qual);
  const good = runH - speedLoss - qualLoss;
  const microN = sum(a.lots.map((l) => l.micro));
  const reasons = CFG.stopReasons.filter((r) => r !== '계획 정비');
  const structure: { name: string; hours: number; kind: 'calendar' | 'excluded' | 'stop' | 'micro' | 'speed' | 'quality' | 'good' }[] = [
    { name: '달력 시간', hours: cal, kind: 'calendar' },
    { name: '계획 정비 (제외)', hours: plannedOff, kind: 'excluded' },
    ...reasons.map((r) => ({ name: `정지: ${r}`, hours: stopH[r] || 0, kind: 'stop' as const })),
    { name: '짧은 정지 (Historian 검출)', hours: microH, kind: 'micro' },
    { name: '속도 손실', hours: speedLoss, kind: 'speed' },
    { name: '품질 손실', hours: qualLoss, kind: 'quality' },
    { name: '양품 생산 시간', hours: good, kind: 'good' }
  ];
  const pareto = [
    ...reasons.map((r) => ({ id: r, name: r, hours: stopH[r] || 0, count: cnt[r] || 0, src: 'MES' })),
    { id: 'micro', name: '짧은 정지(1~4분)', hours: microH, count: microN, src: 'Historian' }
  ].sort((x, y) => y.hours - x.hours);
  const shifts = CFG.shifts.map((s) => {
    const L = a.lots.filter((l) => l.shift === s.id);
    return {
      id: s.id, name: s.name, n: L.length, def: (sum(L.map((l) => l.defKg)) / sum(L.map((l) => l.kg))) * 100, bub: mean(L.map((l) => l.pBub)),
      mix: mean(L.map((l) => l.mixTime)), kb: mean(L.map((l) => l.kwhBatch)), micro: mean(L.map((l) => l.micro)), sp: mean(L.map((l) => l.speedDev))
    };
  });
  return { cal, runH, structure, pareto, shifts };
}

// ---------- golden screen summary ----------

export function goldenSummary(a: Analytics, pk: string) {
  const G = a.GOLD[pk];
  const mIn = mean(G.IN.map((l) => l.defect));
  const mOut = mean(G.OUT.map((l) => l.defect));
  const sIn = mean(G.IN.map((l) => l.sec));
  const sOut = mean(G.OUT.map((l) => l.sec));
  const outKg = sum(G.OUT.map((l) => l.kg));
  const bQ = (Math.max(0, mOut - mIn) / 100) * outKg * LOSS_PRICE;
  const bE = (Math.max(0, sOut - sIn) * outKg) / 1000 * a.AVG_PRICE;
  return { G, mIn, mOut, sIn, sOut, bQ, bE };
}

/** Lot rows of the analysis set filtered by product ('all' or a product id). */
export const lotsOf = (a: Analytics, pk: string) => a.lots.filter((l) => pk === 'all' || l.prod === pk);

// ---------- findings shown as judged engine results (DMO-050, DMO-060) ----------

/** Interpretation of one factor against one target: conclusion, confidence and evidence. */
export function factorFinding(rank: FactorResult[], target: TargetKey, featId: string, n: number) {
  const sel = rank.find((x) => x.f.id === featId) ?? rank[0];
  const T = TARGETS[target];
  const f = sel.f;
  const ratio = sel.worst.mean / sel.best.mean;
  const unit = f.unit ? ` ${f.unit}` : '';
  const text =
    `${f.label}이(가) ${sel.worst.label}${unit}인 로트(${sel.worst.n}개)의 ${T.label}은 평균 ${fmt(sel.worst.mean, T.d)}${T.unit}로, 가장 좋은 구간(${sel.best.label}${unit}) ${fmt(sel.best.mean, T.d)}${T.unit}의 ${fmt(ratio, 1)}배입니다. 영향도 ${fmt(sel.eta, 2)}(${strength(sel.eta)}).` +
    (sel.ushape ? ' 값이 너무 낮아도, 너무 높아도 나빠지므로 상한·하한을 함께 관리해야 합니다.' : '') +
    (f.ctrl ? ' 운전 중 조정할 수 있는 조건입니다 → 최적 운전 조건에서 권장 범위를 확인하세요.' : ' 운전으로 바로 조정할 수 없는 조건입니다 → 원료 기준·작업 관리 대상입니다.');
  const label = confLabel(n, sel.eta);
  return {
    sel,
    text,
    confidence: confValue(label, sel.eta / 0.5),
    evidence: [
      ['영향도(η²)', `${fmt(sel.eta, 2)} · ${strength(sel.eta)}`],
      ['상관(r)', sel.r == null ? '—' : fmt(sel.r, 2)],
      ['가장 나쁜 구간', `${sel.worst.label}${unit} · ${fmt(sel.worst.mean, T.d)}${T.unit}`],
      ['비교 로트 수', `${n}개`]
    ] as [string, string][]
  };
}

/** Recommended operating ranges of the golden lots as one judged result. */
export function goldenFinding(a: Analytics, pk: string) {
  const s = goldenSummary(a, pk);
  const key = KEYF.map((k) => s.G.RM[k]);
  const text = `${productName(pk)}: ${key.map((r) => `${r.f.label} ${fmt(r.g10, r.f.d)}~${fmt(r.g90, r.f.d)}${r.f.unit}`).join(', ')}를 함께 지킨 로트는 불량률 ${fmt(s.mIn, 2)}%로 벗어난 로트 ${fmt(s.mOut, 2)}%보다 낮았습니다.`;
  const label = confLabel(s.G.IN.length, s.mOut > 0 ? Math.max(0, 1 - s.mIn / s.mOut) / 2 : 0);
  return {
    text,
    confidence: confValue(label, s.G.IN.length / 60),
    evidence: [
      ['골든 로트', `${s.G.G.length}개 (전체 ${a.GOLDEN.length}개로 범위 산출)`],
      ['범위 안 / 밖 로트', `${s.G.IN.length} / ${s.G.OUT.length}`],
      ['불량률 안 / 밖', `${fmt(s.mIn, 2)} / ${fmt(s.mOut, 2)} %`],
      ['원단위 안 / 밖', `${fmt(s.sIn)} / ${fmt(s.sOut)} kWh/t`]
    ] as [string, string][],
    summary: s
  };
}
