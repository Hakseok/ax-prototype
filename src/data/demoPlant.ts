// Demo plant (D-80): equipment types, tag values at a time and the status rules of the 3D process
// view. The plant is separate from the virtual company: it has its own fixed layout
// (config/demo-plant.json) and 1-minute tag history (demo/tags-minute.json, gen:data).
// Status follows the 4 levels (긴급·주의·참고·정상) plus 미수신; nothing here is computed on screen.
import { demoPlant } from '../config';
import type { StatusLevel } from '../config';
import { loadFile } from './loaders';

export type DemoState = StatusLevel | 'missing';

export interface DemoTag {
  id: string;
  name: string;
  unit: string;
  digits: number;
}
export interface DemoEquipment {
  id: string;
  type: string;
  name: string;
  x: number;
  y: number;
  bind: Record<string, string>;
}
export interface DemoArea {
  id: string;
  name: string;
  kind: 'calender' | 'compound';
  summary: string;
  equipment: DemoEquipment[];
  links: [string, string, string][];
}

export const DEMO = demoPlant as unknown as {
  id: string;
  name: string;
  displayName: string;
  industry: string;
  series: string;
  historyHours: number;
  areas: DemoArea[];
  tags: DemoTag[];
  scenario: { id: string; title: string; tag: string; from: string; to?: string; effect: string }[];
};
export const tagById = new Map(DEMO.tags.map((t) => [t.id, t]));

// ---------- equipment types: footprint (m), description and the tiles of the info card ----------

type TileKind = 'temp' | 'value' | 'time' | 'weigh' | 'speed' | 'stock';
export interface TileDef {
  kind: TileKind;
  label: string;
  pv: string;
  sv?: string;
}
export interface TypeDef {
  name: string;
  w: number;
  d: number;
  desc: string;
  tiles: TileDef[];
}

export const DEMO_TYPES: Record<string, TypeDef> = {
  banbury: { name: '반바리 믹서', w: 3, d: 4, desc: '밀폐식 혼련기. 램이 원료를 눌러 넣고 두 로터가 고무 배합을 반죽한 뒤 아래 도어로 배치를 떨어뜨린다.',
    tiles: [{ kind: 'value', label: '내부 온도', pv: 'temp' }, { kind: 'time', label: '혼련시간', pv: 'timePv', sv: 'timeSv' }] },
  mixRoll: { name: '믹싱롤', w: 3, d: 4, desc: '2롤 밀. 반바리에서 나온 배치를 두 롤 사이로 반복 통과시켜 고르게 섞고 시트로 만든다.',
    tiles: [{ kind: 'temp', label: '전단 롤', pv: 'fPv', sv: 'fSv' }, { kind: 'temp', label: '후단 롤', pv: 'rPv', sv: 'rSv' }] },
  warmRoll: { name: '워밍롤', w: 3, d: 4, desc: '예열용 2롤 밀. 카렌다에 들어가기 전에 시트 온도를 맞춘다.',
    tiles: [{ kind: 'temp', label: '전단 롤', pv: 'fPv', sv: 'fSv' }, { kind: 'temp', label: '후단 롤', pv: 'rPv', sv: 'rSv' }] },
  calender: { name: '카렌다', w: 4, d: 4, desc: '4롤 역L형 카렌다. 가열된 롤 사이 간격으로 시트 두께를 맞춘다.',
    tiles: [1, 2, 3, 4].map((n) => ({ kind: 'value' as const, label: `${n}번 롤`, pv: `r${n}` })) },
  coolRoll: { name: '냉각롤', w: 6, d: 4, desc: '냉각수가 흐르는 드럼 5단. 시트를 지그재그로 감아 식힌다.',
    tiles: [{ kind: 'value', label: '드럼 중앙 온도', pv: 'temp' }] },
  winder: { name: '와인더', w: 3, d: 4, desc: '식은 시트를 롤로 감는다. 라인 속도의 기준이 되는 메인 속도를 가진다.',
    tiles: [{ kind: 'value', label: '메인 속도', pv: 'speed' }] },
  silo: { name: '원료 사일로', w: 3, d: 3, desc: 'PVC 레진을 저장하는 사일로. 아래 서브 탱크 두 개가 정량을 달아 믹서 쪽으로 보낸다.',
    tiles: [{ kind: 'weigh', label: '서브탱크 1', pv: 't1Pv', sv: 't1Sv' }, { kind: 'weigh', label: '서브탱크 2', pv: 't2Pv', sv: 't2Sv' }] },
  caco3: { name: 'CaCO3 계량기', w: 2, d: 2, desc: '탄산칼슘(필러)을 로드셀 위 호퍼에서 정량 계량한다.',
    tiles: [{ kind: 'weigh', label: '계량', pv: 'pv', sv: 'sv' }] },
  filler: { name: '필러 투입구', w: 2, d: 2, desc: '필러 포대를 뜯어 붓는 투입 스테이션. 집진 필터가 분진을 잡는다.', tiles: [] },
  weigher: { name: '레진+필러 계량기', w: 2, d: 2, desc: '레진과 필러를 한 번에 모아 단 다음 슈퍼믹서로 떨어뜨린다.',
    tiles: [{ kind: 'value', label: '합산 중량', pv: 'pv' }] },
  frTank: { name: '난연제 탱크', w: 2, d: 2, desc: '난연제를 보관하고 배치마다 정량을 계량해 믹서로 공급한다.',
    tiles: [{ kind: 'stock', label: '재고', pv: 'stock' }, { kind: 'weigh', label: '계량', pv: 'pv', sv: 'sv' }] },
  plastStation: { name: '가소제 계량부', w: 4, d: 3, desc: '액상 가소제 세 종류를 각각 달아 한 번에 믹서로 투입한다.',
    tiles: [
      { kind: 'weigh', label: '가소제 1', pv: 'p1Pv', sv: 'p1Sv' },
      { kind: 'weigh', label: '가소제 2', pv: 'p2Pv', sv: 'p2Sv' },
      { kind: 'weigh', label: '가소제 3', pv: 'p3Pv', sv: 'p3Sv' },
      { kind: 'value', label: '투입', pv: 'feed' }
    ] },
  plastTank: { name: '가소제 저장탱크', w: 4, d: 2, desc: '가소제를 대량으로 보관하는 수평 탱크.', tiles: [] },
  mixer: { name: '슈퍼믹서', w: 6, d: 4, desc: '고속 날개의 마찰열로 레진·필러·가소제를 섞는 핫믹서.',
    tiles: [{ kind: 'speed', label: '주모터', pv: 'spdPv', sv: 'spdSv' }, { kind: 'time', label: '혼련시간', pv: 'timePv', sv: 'timeSv' }] }
};

// ---------- rules (thresholds) ----------

/** Temperature deviation from the set value: 주의 above 5 ℃, 긴급 above 10 ℃. */
export const TEMP_TOL = { warn: 5, crit: 10 };
/** Weighing: 주의 above 105 % of the set value, 긴급 above 110 %. */
export const WEIGH_TOL = { warn: 1.05, crit: 1.1 };
/** Stock below this is 참고 (refill soon). */
export const STOCK_LOW_KG = 300;

// ---------- values ----------

export interface DemoSeries {
  plantId: string;
  from: string;
  minutes: number;
  scale: number;
  series: Record<string, (number | null)[]>;
}
export const loadDemoSeries = () => loadFile<DemoSeries>(DEMO.series);

/** Minute index of a local time "YYYY-MM-DDTHH:mm" in the series (clamped). */
export const minuteIndex = (s: DemoSeries, at: string) => {
  const i = Math.round((Date.parse(`${at}:00Z`) - Date.parse(`${s.from}:00Z`)) / 60_000);
  return Math.max(0, Math.min(s.minutes - 1, i));
};
export const timeAt = (s: DemoSeries, i: number) => new Date(Date.parse(`${s.from}:00Z`) + i * 60_000).toISOString().slice(0, 16);

/** Tag values at minute `i` (null = 미수신). */
export const valuesAt = (s: DemoSeries, i: number): Map<string, number | null> =>
  new Map(Object.entries(s.series).map(([tag, arr]) => [tag, arr[i] === null || arr[i] === undefined ? null : arr[i]! / s.scale]));

// ---------- evaluation ----------

export interface TileResult {
  label: string;
  bound: boolean;
  state: DemoState;
  text: string;
  sub: string;
  /** Progress 0..1 for weighing and mixing time, else null. */
  frac: number | null;
  tag?: string;
}
export interface EquipmentResult {
  id: string;
  name: string;
  typeName: string;
  state: DemoState | 'unbound';
  running: boolean;
  tiles: TileResult[];
}

const RANK: Record<DemoState, number> = { critical: 4, warning: 3, info: 2, normal: 1, missing: 0 };
const fmt = (v: number, tag?: string) => {
  const d = (tag ? tagById.get(tag)?.digits : undefined) ?? 1;
  return v.toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d });
};
const unitOf = (tag?: string) => (tag ? tagById.get(tag)?.unit ?? '' : '');
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

function evalTile(e: DemoEquipment, tl: TileDef, values: Map<string, number | null>, mixing: boolean): TileResult {
  const pvTag = e.bind[tl.pv];
  const svTag = tl.sv ? e.bind[tl.sv] : undefined;
  const base = { label: tl.label, tag: pvTag };
  if (!pvTag) return { ...base, bound: false, state: 'normal', text: '', sub: '', frac: null };
  const pv = values.get(pvTag) ?? null;
  const sv = svTag ? values.get(svTag) ?? null : null;
  if (pv === null) return { ...base, bound: true, state: 'missing', text: '미수신', sub: '', frac: null };
  let state: DemoState = 'normal';
  let sub = '';
  let frac: number | null = null;
  let text = `${fmt(pv, pvTag)} ${unitOf(pvTag)}`.trim();
  if (tl.kind === 'temp' && sv !== null) {
    const d = pv - sv;
    sub = `설정 ${fmt(sv, svTag)} · ${d >= 0 ? '+' : ''}${d.toFixed(1)}`;
    if (Math.abs(d) > TEMP_TOL.crit) state = 'critical';
    else if (Math.abs(d) > TEMP_TOL.warn) state = 'warning';
  } else if (tl.kind === 'time') {
    text = mmss(pv);
    if (sv) {
      frac = clamp01(pv / sv);
      sub = `설정 ${mmss(sv)}`;
      if (pv > sv + 60) state = 'warning';
    }
  } else if (tl.kind === 'weigh' && sv) {
    frac = clamp01(pv / sv);
    sub = `설정 ${fmt(sv, svTag)} · ${Math.round((pv / sv) * 100)}%`;
    if (pv > sv * WEIGH_TOL.crit) state = 'critical';
    else if (pv > sv * WEIGH_TOL.warn) state = 'warning';
  } else if (tl.kind === 'speed' && sv) {
    frac = clamp01(pv / sv);
    sub = `설정 ${fmt(sv, svTag)}`;
    if (pv > sv * 1.1 || (mixing && pv < sv * 0.8)) state = 'critical';
    else if (mixing && pv < sv * 0.9) state = 'warning';
  } else if (tl.kind === 'stock') {
    if (pv < STOCK_LOW_KG) {
      state = 'info';
      sub = `${STOCK_LOW_KG.toLocaleString('ko-KR')} kg 미만 · 보충 필요`;
    }
  }
  return { ...base, bound: true, state, text, sub, frac };
}

/** State of every piece of equipment in an area at the given values. */
export function evaluateArea(area: DemoArea, values: Map<string, number | null>): EquipmentResult[] {
  return area.equipment.map((e) => {
    const type = DEMO_TYPES[e.type];
    const timeTile = type.tiles.find((t) => t.kind === 'time');
    const mixing = timeTile ? (values.get(e.bind[timeTile.pv]) ?? 0) > 0 : true;
    const tiles = type.tiles.map((tl) => evalTile(e, tl, values, mixing));
    const bound = tiles.filter((t) => t.bound);
    let state: DemoState | 'unbound' = 'unbound';
    if (bound.length) {
      const got = bound.filter((t) => t.state !== 'missing');
      state = got.length ? got.reduce<DemoState>((w, t) => (RANK[t.state] > RANK[w] ? t.state : w), 'normal') : 'missing';
    }
    const speedTag = e.bind.speed ?? e.bind.spdPv;
    const running = speedTag ? (values.get(speedTag) ?? 0) > (e.type === 'mixer' ? 50 : 0.5) : bound.some((t) => t.frac !== null && t.frac > 0.01 && t.frac < 0.99);
    return { id: e.id, name: e.name, typeName: type.name, state, running, tiles };
  });
}

export const DEMO_STATE_LABEL: Record<DemoState, string> = { critical: '긴급', warning: '주의', info: '참고', normal: '정상', missing: '미수신' };

export const countStates = (rs: EquipmentResult[]) => {
  const c: Record<DemoState, number> = { critical: 0, warning: 0, info: 0, normal: 0, missing: 0 };
  for (const r of rs) if (r.state !== 'unbound') c[r.state]++;
  return c;
};
