// Tag metadata setup of the demo plant (D-83, DMO-140). A Historian tag list (CSV, parsed in the
// browser) is checked, then every tag gets standard fields filled automatically from four kinds of
// evidence — the list's own attributes, name parsing with the abbreviation dictionary, the plant
// hierarchy of config/demo-plant.json and statistics of the tag's recent values — each value with
// its source and a confidence. Sources that agree raise the confidence, sources that disagree are a
// conflict for a person to settle. People's edits, confirmations and dictionary additions are a
// processing record (demo-tagmeta); undo walks back their change log. Pure functions only.
import { tagMetaConfig } from '../../config';
import { DEMO, DEMO_TYPES } from '../demoPlant';

// ---------- configuration ----------

export type CodeKey = 'measured_property' | 'signal_role' | 'value_kind' | 'data_type' | 'unit' | 'aggregation' | 'source_system' | 'criticality' | 'lifecycle';
export type FieldKey = 'description' | 'area' | 'equipment' | 'component' | CodeKey | 'eng_low' | 'eng_high' | 'scan_sec' | 'paired_tag';
export interface FieldDef {
  k: FieldKey;
  l: string;
  t: 'text' | 'derived' | 'equip' | 'code' | 'num' | 'tag';
  req?: boolean;
}
export interface DictEntry {
  tk: string;
  kind: 'area' | 'equip' | 'comp' | 'prop' | 'role' | 'detail';
  v: string;
  note?: string;
}
interface TagMetaConfig {
  codes: Record<CodeKey, [string, string][]>;
  codeNames: Record<CodeKey, string>;
  fields: FieldDef[];
  uploadColumns: [string, boolean, string][];
  aiRules: string[];
  dataTypes: Record<string, string>;
  unitAliases: Record<string, string>;
  dictionary: DictEntry[];
  componentPatterns: { re: string; v: string; note: string }[];
  lowConfidence: number;
  highConfidence: number;
}
export const TM = tagMetaConfig as unknown as TagMetaConfig;
export const FIELDS = TM.fields;
export const CODE_KEYS = Object.keys(TM.codes) as CodeKey[];
export const fieldDef = (k: FieldKey) => FIELDS.find((f) => f.k === k)!;
export const codeLabel = (k: CodeKey, v: string) => TM.codes[k].find((c) => c[0] === v)?.[1] ?? '';
export const PLANT = { id: DEMO.id, name: DEMO.displayName };

export const EQUIPMENT = DEMO.areas.flatMap((A) => A.equipment.map((e) => ({ id: e.id, name: e.name, area: A.id, areaName: A.name, type: e.type, typeName: DEMO_TYPES[e.type]?.name ?? e.type })));
const EQ = new Map(EQUIPMENT.map((e) => [e.id, e]));
export const equipmentName = (id: string) => EQ.get(id)?.name ?? id;
export const areaName = (id: string) => DEMO.areas.find((a) => a.id === id)?.name ?? id;

/** Where a value came from. */
export type Src = 'hist' | 'name' | 'desc' | 'plant' | 'rule' | 'stat' | 'user';
export const SRC_LABEL: Record<Src, string> = { hist: 'Historian 속성', name: '이름 해석', desc: '설명 해석', plant: '공정 계층', rule: '규칙', stat: '데이터 통계', user: '사람' };

// ---------- CSV ----------

/** RFC 4180 CSV (quotes, CRLF); a leading BOM is dropped. */
export function parseCsv(text: string): string[][] {
  const t = text.replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let f = '';
  let q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c === '"') {
        if (t[i + 1] === '"') {
          f += '"';
          i++;
        } else q = false;
      } else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(f);
      f = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      row.push(f);
      f = '';
      rows.push(row);
      row = [];
    } else f += c;
  }
  if (f !== '' || row.length) {
    row.push(f);
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}
const cell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** CSV text with a UTF-8 BOM so spreadsheet programs read Korean correctly. */
export const toCsv = (rows: unknown[][]) => '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n');

// ---------- upload ----------

export interface RawRow {
  tag_name: string;
  description: string;
  unit: string;
  data_type: string;
  zero: string;
  span: string;
  scan_sec: string;
  point_source: string;
  status: string;
}
export interface UploadMessage {
  line: number;
  lv: 'err' | 'warn';
  msg: string;
}
export interface Upload {
  file: string;
  total: number;
  rows: RawRow[];
  msgs: UploadMessage[];
  excluded: number;
  fatal: string;
}
const COLS = TM.uploadColumns.map((c) => c[0]);
const SOURCES = TM.codes.source_system.map((c) => c[0]);
const LIFECYCLES = TM.codes.lifecycle.map((c) => c[0]);
export const normUnit = (u: string) => {
  const s = u.trim();
  return TM.unitAliases[s] ?? s;
};

/** Check an uploaded tag list: required columns, required values, numbers, codes, duplicates. */
export function validateUpload(text: string, file: string): Upload {
  const raw = parseCsv(text);
  if (!raw.length) return { file, total: 0, rows: [], msgs: [], excluded: 0, fatal: '빈 파일입니다.' };
  const header = raw[0].map((h) => h.trim().toLowerCase());
  const miss = TM.uploadColumns.filter((c) => c[1] && !header.includes(c[0])).map((c) => c[0]);
  if (miss.length) return { file, total: raw.length - 1, rows: [], msgs: [], excluded: 0, fatal: `필수 열이 없습니다: ${miss.join(', ')}` };
  const extra = header.filter((h) => h && !COLS.includes(h));
  const msgs: UploadMessage[] = extra.length ? [{ line: 1, lv: 'warn', msg: `알 수 없는 열은 읽지 않습니다: ${extra.join(', ')}` }] : [];
  const rows: RawRow[] = [];
  const seen = new Set<string>();
  let excluded = 0;
  raw.slice(1).forEach((r, i) => {
    const line = i + 2;
    const o = Object.fromEntries(COLS.map((c) => [c, (r[header.indexOf(c)] ?? '').trim()])) as unknown as RawRow;
    const e: string[] = [];
    const w: string[] = [];
    if (!o.tag_name) e.push('tag_name 비어 있음');
    for (const c of ['zero', 'span', 'scan_sec'] as const) if (o[c] !== '' && !Number.isFinite(Number(o[c]))) e.push(`${c} '${o[c]}'는 숫자가 아님`);
    if (o.data_type && !TM.dataTypes[o.data_type]) w.push(`data_type '${o.data_type}'를 알 수 없어 비워 둡니다`);
    const u = normUnit(o.unit);
    if (u && !TM.codes.unit.some((c) => c[0] === u)) w.push(`단위 '${o.unit}'는 코드 목록에 없어 그대로 둡니다`);
    if (o.point_source && !SOURCES.includes(o.point_source.toUpperCase())) w.push(`point_source '${o.point_source}'를 알 수 없음`);
    if (o.status && !LIFECYCLES.includes(o.status.toUpperCase())) w.push(`status '${o.status}'를 알 수 없음`);
    const dup = !!o.tag_name && seen.has(o.tag_name);
    if (dup) w.push(`tag_name '${o.tag_name}' 중복. 뒤 행은 버립니다`);
    e.forEach((msg) => msgs.push({ line, lv: 'err', msg }));
    w.forEach((msg) => msgs.push({ line, lv: 'warn', msg }));
    if (e.length || dup) excluded++;
    else {
      rows.push(o);
      seen.add(o.tag_name);
    }
  });
  return { file, total: raw.length - 1, rows, msgs, excluded, fatal: '' };
}

/** Blank upload template with two example rows. */
export const templateCsv = (examples: RawRow[]) => toCsv([COLS, ...examples.map((r) => COLS.map((c) => r[c as keyof RawRow]))]);

/** Instruction for a language model that turns a plant's own export into the upload form. */
export function aiInstruction(examples: RawRow[]) {
  return [
    '너는 제조 설비 자료를 정해진 양식으로 옮겨 적는 도우미다.',
    '첨부한 자료(Historian 관리 도구의 태그 속성 내보내기)를 읽고, 아래 열 순서의 CSV만 출력하라.',
    '',
    '열 (첫 줄은 열 이름):',
    COLS.join(','),
    '',
    '열 설명:',
    ...TM.uploadColumns.map((c) => `- ${c[0]}${c[1] ? ' (필수)' : ''}: ${c[2]}`),
    '',
    '규칙:',
    ...TM.aiRules.map((r, i) => `${i + 1}. ${r}`),
    '',
    '출력 예:',
    templateCsv(examples).replace(/^﻿/, '')
  ].join('\n');
}

// ---------- value statistics ----------

export interface ValueStats {
  n: number;
  got: number;
  min: number;
  max: number;
  mean: number;
  kind: 'ANALOG' | 'DIGITAL' | 'TOTALIZER';
  /** Index from which the value is missing up to now; null when the last value was received. */
  missingFrom: number | null;
}
/** Statistics of recent values (null = 미수신; never counted as 0). */
export function statsOf(values: (number | null)[]): ValueStats {
  const got = values.filter((v): v is number => v != null);
  let missingFrom: number | null = null;
  if (values.length && values[values.length - 1] == null) {
    let k = values.length - 1;
    while (k > 0 && values[k - 1] == null) k--;
    missingFrom = k;
  }
  const d = got.slice(1).map((v, i) => v - got[i]);
  const digital = got.length > 0 && got.every((v) => v === 0 || v === 1);
  const mono = d.length > 0 && d.every((x) => x >= 0) && d.filter((x) => x > 0).length / d.length > 0.8;
  return {
    n: values.length,
    got: got.length,
    min: got.length ? Math.min(...got) : NaN,
    max: got.length ? Math.max(...got) : NaN,
    mean: got.length ? got.reduce((a, b) => a + b, 0) / got.length : NaN,
    kind: digital ? 'DIGITAL' : mono ? 'TOTALIZER' : 'ANALOG',
    missingFrom
  };
}
/** Statistics of a tag by its list name: undefined = unknown to the Historian, null = no history. */
export type StatsLookup = (tagName: string) => ValueStats | null | undefined;

// ---------- name parsing ----------

export interface Parsed {
  area: string;
  equipment: string;
  component: string;
  prop: string;
  role: string;
  detail: string[];
  unk: string[];
  /** Equipment code normalised from a short form (WR1 → WR01). */
  normalised: string[];
}
const AREA_IDS = new Set(DEMO.areas.map((a) => a.id));
const PATTERNS = TM.componentPatterns.map((p) => ({ re: new RegExp(p.re), v: p.v }));

export function parseName(name: string, dict: Map<string, DictEntry>): Parsed {
  const toks = name.toUpperCase().split(/[._\-\s]+/).filter(Boolean);
  const r: Parsed = { area: '', equipment: '', component: '', prop: '', role: '', detail: [], unk: [], normalised: [] };
  const comp: string[] = [];
  for (const tk of toks) {
    if (AREA_IDS.has(tk) && !r.area) {
      r.area = tk;
      continue;
    }
    if (EQ.has(tk) && !r.equipment) {
      r.equipment = tk;
      continue;
    }
    const short = tk.match(/^([A-Z]+)(\d)$/);
    if (short && EQ.has(`${short[1]}0${short[2]}`) && !r.equipment) {
      r.equipment = `${short[1]}0${short[2]}`;
      r.normalised.push(`${tk} → ${r.equipment}`);
      continue;
    }
    const d = dict.get(tk);
    if (d) {
      if (d.kind === 'area') r.area ||= d.v;
      else if (d.kind === 'equip') r.equipment ||= d.v;
      else if (d.kind === 'comp') comp.push(d.v);
      else if (d.kind === 'prop') r.prop ||= d.v;
      else if (d.kind === 'role') r.role ||= d.v;
      else r.detail.push(d.v);
      continue;
    }
    const p = PATTERNS.find((x) => x.re.test(tk));
    if (p) {
      comp.push(tk.replace(p.re, p.v));
      continue;
    }
    if (/^\d+$/.test(tk)) continue;
    r.unk.push(tk);
  }
  r.component = comp.join('_');
  return r;
}

export const dictionaryOf = (extra: DictEntry[] = []) => new Map([...TM.dictionary, ...extra].map((d) => [d.tk.toUpperCase(), d]));

// ---------- auto assignment ----------

export interface Candidate {
  v: string;
  src: Src;
  conf: number;
  note?: string;
}
export interface FieldValue extends Candidate {
  also?: Src[];
  alt?: Candidate[];
}
export interface TagMeta {
  name: string;
  raw: RawRow;
  f: Partial<Record<FieldKey, FieldValue>>;
  parsed: Parsed;
  stats: ValueStats | null | undefined;
}
export interface AutoSummary {
  n: number;
  nameFull: number;
  namePart: number;
  nameNone: number;
  assigned: number;
  withStats: number;
  conflict: number;
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const NUMERIC = new Set<FieldKey>(['eng_low', 'eng_high', 'scan_sec']);
const NO_CONFLICT = new Set<FieldKey>(['description', 'component']);

function combine(k: FieldKey, list: Candidate[] | undefined): FieldValue | undefined {
  if (!list?.length) return undefined;
  const key = (v: string) => (NUMERIC.has(k) ? String(Number(v)) : v);
  const groups = new Map<string, Candidate[]>();
  for (const c of list) {
    const g = key(c.v);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push(c);
  }
  const arr = [...groups.entries()].map(([v, g]) => ({ v, g: g.sort((a, b) => b.conf - a.conf) })).sort((a, b) => b.g[0].conf - a.g[0].conf);
  const top = arr[0];
  const n = top.g.length;
  const out: FieldValue = { v: top.v, src: top.g[0].src, conf: r2(n > 1 ? Math.min(0.99, top.g[0].conf + 0.04 * n) : top.g[0].conf) };
  if (top.g[0].note) out.note = top.g[0].note;
  if (n > 1) out.also = top.g.slice(1).map((c) => c.src);
  if (arr.length > 1 && !NO_CONFLICT.has(k)) {
    out.conf = 0.45;
    out.alt = arr.slice(1).map((a) => ({ ...a.g[0], v: a.v }));
  }
  return out;
}

const DESC_PROP: [RegExp, string][] = [[/온도/, 'TEMP'], [/혼련시간|시간/, 'TIME'], [/속도/, 'SPEED'], [/계량|중량|재고|투입/, 'WEIGHT'], [/전력량/, 'ENERGY'], [/전력/, 'POWER'], [/진동/, 'VIB'], [/압력/, 'PRES']];
const EQ_BY_NAME = [...EQUIPMENT].sort((a, b) => b.name.length - a.name.length);
const PROP_UNIT: Record<string, string> = { TEMP: 'Cel', WEIGHT: 'kg', TIME: 's', POWER: 'kW', ENERGY: 'kWh', VIB: 'mm/s' };
const COMP_LABEL: Record<string, string> = { FRONT: '전단', REAR: '후단', CENTER: '중앙', MAIN: '주', CW: '냉각수' };
const compLabel = (c: string) => c.split('_').map((x) => COMP_LABEL[x] ?? x.replace(/^ROLL(\d)$/, '$1번 롤').replace(/^SUB(\d)$/, '서브탱크$1').replace(/^P(\d)$/, '가소제$1')).join(' ');

/** Fill every tag's fields from the list, the name, the plant hierarchy and value statistics. */
export function autoAssign(rows: RawRow[], dictExtra: DictEntry[], lookup: StatsLookup): { tags: TagMeta[]; sum: AutoSummary } {
  const dict = dictionaryOf(dictExtra);
  const sum: AutoSummary = { n: rows.length, nameFull: 0, namePart: 0, nameNone: 0, assigned: 0, withStats: 0, conflict: 0 };
  const C: Partial<Record<FieldKey, Candidate[]>>[] = [];
  const tags: TagMeta[] = rows.map((h, i) => {
    const c: Partial<Record<FieldKey, Candidate[]>> = {};
    C[i] = c;
    const add = (k: FieldKey, v: unknown, src: Src, conf: number, note?: string) => {
      if (v == null) return;
      const s = String(v).trim();
      if (s === '') return;
      (c[k] ??= []).push({ v: s, src, conf, note });
    };
    // 1. The list's own attributes.
    add('description', h.description, 'hist', 0.9);
    add('unit', normUnit(h.unit), 'hist', 0.85);
    add('data_type', TM.dataTypes[h.data_type], 'hist', 0.85);
    if (h.zero !== '' && h.span !== '') {
      add('eng_low', Number(h.zero), 'hist', 0.85);
      add('eng_high', Number(h.zero) + Number(h.span), 'hist', 0.85);
    }
    add('scan_sec', h.scan_sec, 'hist', 0.9);
    add('source_system', h.point_source.toUpperCase(), 'hist', 0.9);
    add('lifecycle', h.status.toUpperCase(), 'hist', 0.9);
    // 2. Name parsing with the abbreviation dictionary.
    const p = parseName(h.tag_name, dict);
    const nc = p.unk.length ? 0.55 : 0.75;
    if (!p.unk.length) sum.nameFull++;
    else if (p.equipment || p.prop || p.role) sum.namePart++;
    else sum.nameNone++;
    add('equipment', p.equipment, 'name', nc, p.normalised.length ? `번호 맞춤 ${p.normalised.join(', ')}` : undefined);
    add('area', p.area, 'name', nc);
    add('component', p.component, 'name', nc);
    add('measured_property', p.prop, 'name', nc);
    add('signal_role', p.role, 'name', nc);
    // 3. Description words.
    const eqd = EQ_BY_NAME.find((e) => h.description.includes(e.name));
    if (eqd) add('equipment', eqd.id, 'desc', 0.7, `설명의 "${eqd.name}"`);
    const pd = DESC_PROP.find(([re]) => re.test(h.description));
    if (pd) add('measured_property', pd[1], 'desc', 0.6);
    if (/설정/.test(h.description)) add('signal_role', 'SV', 'desc', 0.6);
    // 4. Value statistics.
    const st = lookup(h.tag_name);
    if (st) {
      sum.withStats++;
      add('value_kind', st.kind, 'stat', 0.8);
      if (st.got === 0) add('lifecycle', 'INACTIVE', 'stat', 0.7, '최근 24시간 값이 없음');
    } else if (st === null) add('lifecycle', 'INACTIVE', 'stat', 0.7, 'Historian 이력이 없음');
    return { name: h.tag_name, raw: h, f: {}, parsed: p, stats: st };
  });
  // 5. Combine, then derive the fields that depend on others.
  tags.forEach((t, i) => {
    const c = C[i];
    const add = (k: FieldKey, v: string, src: Src, conf: number, note?: string) => {
      if (v) (c[k] ??= []).push({ v, src, conf, note });
    };
    const pick = (k: FieldKey) => {
      const v = combine(k, c[k]);
      if (v) t.f[k] = v;
      return v;
    };
    for (const k of ['description', 'equipment', 'component', 'measured_property', 'data_type', 'source_system', 'scan_sec', 'eng_low', 'eng_high'] as FieldKey[]) pick(k);
    const eq = t.f.equipment && !t.f.equipment.alt ? EQ.get(t.f.equipment.v) : undefined;
    if (eq) add('area', eq.area, 'plant', 0.95);
    pick('area');
    const role = pick('signal_role');
    const RK: Record<string, string> = { TOT: 'TOTALIZER', CNT: 'COUNTER', STATE: 'DIGITAL' };
    if (role && RK[role.v]) add('value_kind', RK[role.v], 'rule', 0.7);
    if (t.f.data_type?.v === 'BOOL') add('value_kind', 'DIGITAL', 'rule', 0.8);
    if (!c.value_kind?.length && /^FLOAT/.test(t.f.data_type?.v ?? '')) add('value_kind', 'ANALOG', 'rule', 0.6);
    const kind = pick('value_kind');
    if (!role && kind?.v === 'ANALOG') {
      add('signal_role', 'PV', 'rule', 0.5, '역할 표시가 없어 측정값으로 가정');
      pick('signal_role');
    }
    const prop = t.f.measured_property?.v ?? '';
    if (!c.unit?.length && prop) {
      const u = prop === 'SPEED' ? (eq?.type === 'mixer' ? 'rpm' : 'm/min') : PROP_UNIT[prop];
      if (u) add('unit', u, 'rule', 0.55, '측정 대상으로 정한 단위');
    }
    pick('unit');
    const r = t.f.signal_role?.v ?? '';
    const kv = t.f.value_kind?.v ?? '';
    add('aggregation', kv === 'TOTALIZER' || kv === 'COUNTER' ? 'DELTA' : kv === 'DIGITAL' || r === 'SV' ? 'LAST' : kv === 'ANALOG' ? 'AVG' : '', 'rule', 0.85);
    pick('aggregation');
    const area = t.f.area?.v ?? '';
    add('criticality', prop === 'TEMP' && area === 'CAL1' && r === 'PV' ? 'A' : r === 'PV' ? 'B' : 'C', 'rule', 0.6, prop === 'TEMP' && area === 'CAL1' ? '카렌다 라인 온도는 품질 직결' : undefined);
    pick('criticality');
    if (!c.lifecycle?.length) add('lifecycle', 'ACTIVE', 'rule', 0.6);
    pick('lifecycle');
    if (!t.f.description && eq) {
      add('description', `${eq.name} ${p2(t.f.component?.v)}${codeLabel('measured_property', prop)}${r === 'SV' ? ' 설정' : ''}`.replace(/\s+/g, ' ').trim(), 'name', 0.5, '이름으로 만든 설명');
      pick('description');
    }
  });
  // 6. Pairs: a PV and an SV of the same equipment, component and property.
  const sig = (t: TagMeta) => [t.f.equipment?.v, t.f.component?.v ?? '', t.f.measured_property?.v].join('|');
  for (const t of tags) {
    const r = t.f.signal_role?.v;
    if (r !== 'PV' && r !== 'SV' || !t.f.equipment || !t.f.measured_property) continue;
    const other = tags.find((x) => x !== t && sig(x) === sig(t) && x.f.signal_role?.v === (r === 'PV' ? 'SV' : 'PV'));
    if (other) t.f.paired_tag = { v: other.name, src: 'name', conf: 0.8, note: '같은 설비·부품·측정 대상의 PV/SV' };
  }
  for (const t of tags) {
    if (t.f.area && t.f.equipment && EQ.has(t.f.equipment.v)) sum.assigned++;
    if (Object.values(t.f).some((f) => f?.alt)) sum.conflict++;
  }
  return { tags, sum };
}
const p2 = (c?: string) => (c ? `${compLabel(c)} ` : '');

// ---------- people's edits (processing record) ----------

export interface LogItem {
  tag: string;
  k: FieldKey | '__review';
  old: string | null;
  nw: string | null;
}
export interface LogOp {
  at: string;
  by: string;
  label: string;
  items: LogItem[];
}
export interface TagMetaRecord {
  edits: Record<string, Partial<Record<FieldKey, string>>>;
  review: Record<string, boolean>;
  dict: DictEntry[];
  log: LogOp[];
}
export const EMPTY_RECORD: TagMetaRecord = { edits: {}, review: {}, dict: [], log: [] };

/** The auto values with people's edits on top (an edited equipment re-derives the area). */
export function withEdits(auto: TagMeta[], rec: TagMetaRecord): TagMeta[] {
  return auto.map((t) => {
    const e = rec.edits[t.name];
    if (!e) return t;
    const f = { ...t.f };
    for (const [k, v] of Object.entries(e) as [FieldKey, string][]) {
      if (v === '') delete f[k];
      else f[k] = { v, src: 'user', conf: 1 };
    }
    if (e.equipment !== undefined) {
      const eq = EQ.get(e.equipment);
      if (eq) f.area = { v: eq.area, src: 'plant', conf: 0.99 };
      else delete f.area;
    }
    return { ...t, f };
  });
}

const val = (t: TagMeta | undefined, k: FieldKey) => t?.f[k]?.v ?? '';
const normInput = (k: FieldKey, v: string) => {
  const s = v.trim();
  if (k === 'unit') return normUnit(s);
  if (NUMERIC.has(k)) return s === '' || !Number.isFinite(Number(s)) ? s : String(Number(s));
  if ((CODE_KEYS as string[]).includes(k) || k === 'equipment') return s.toUpperCase() === s ? s : s.toUpperCase();
  return s;
};

/** Apply people's changes as one logged operation; a changed confirmed tag goes back to 후보. */
export function applyChanges(rec: TagMetaRecord, current: TagMeta[], changes: [string, FieldKey, string][], label: string, by: string, at: string): TagMetaRecord {
  const edits = { ...rec.edits };
  const review = { ...rec.review };
  const items: LogItem[] = [];
  const byName = new Map(current.map((t) => [t.name, t]));
  for (const [tag, k, raw] of changes) {
    const v = normInput(k, raw);
    const old = val(byName.get(tag), k);
    // The same value again only counts when it settles an automatic value (a person confirms it).
    if (old === v && (byName.get(tag)?.f[k]?.src === 'user' || v === '')) continue;
    const prev = edits[tag]?.[k];
    edits[tag] = { ...edits[tag], [k]: v };
    items.push({ tag, k, old: prev ?? null, nw: v });
    if (review[tag]) {
      delete review[tag];
      items.push({ tag, k: '__review', old: '1', nw: null });
    }
  }
  if (!items.length) return rec;
  return { ...rec, edits, review, log: [...rec.log, { at, by, label, items }] };
}

/** Confirm (확정) or release tags; tags with errors are not confirmed. */
export function setReview(rec: TagMetaRecord, tags: string[], on: boolean, blocked: Set<string>, by: string, at: string): { rec: TagMetaRecord; done: number; skipped: number } {
  const review = { ...rec.review };
  const items: LogItem[] = [];
  let skipped = 0;
  for (const tag of tags) {
    if (!!review[tag] === on) continue;
    if (on && blocked.has(tag)) {
      skipped++;
      continue;
    }
    if (on) review[tag] = true;
    else delete review[tag];
    items.push({ tag, k: '__review', old: on ? null : '1', nw: on ? '1' : null });
  }
  if (!items.length) return { rec, done: 0, skipped };
  return { rec: { ...rec, review, log: [...rec.log, { at, by, label: on ? `확정 ${items.length}개` : `후보로 되돌림 ${items.length}개`, items }] }, done: items.length, skipped };
}

/** Undo the last logged operation. */
export function undoLast(rec: TagMetaRecord): TagMetaRecord {
  const op = rec.log[rec.log.length - 1];
  if (!op) return rec;
  const edits = { ...rec.edits };
  const review = { ...rec.review };
  for (const it of [...op.items].reverse()) {
    if (it.k === '__review') {
      if (it.old) review[it.tag] = true;
      else delete review[it.tag];
      continue;
    }
    const e = { ...edits[it.tag] };
    if (it.old === null) delete e[it.k];
    else e[it.k] = it.old;
    if (Object.keys(e).length) edits[it.tag] = e;
    else delete edits[it.tag];
  }
  return { ...rec, edits, review, log: rec.log.slice(0, -1) };
}

/** Add a token to the abbreviation dictionary (people's addition). */
export const addDictionary = (rec: TagMetaRecord, d: DictEntry): TagMetaRecord => ({ ...rec, dict: [...rec.dict.filter((x) => x.tk !== d.tk), { ...d, tk: d.tk.toUpperCase() }] });

// ---------- checks ----------

export interface Issue {
  lv: 'err' | 'warn';
  k: FieldKey;
  msg: string;
}
export function tagIssues(t: TagMeta, names: Set<string>): Issue[] {
  const out: Issue[] = [];
  for (const fd of FIELDS) {
    const f = t.f[fd.k];
    const v = f?.v ?? '';
    if (v === '' && fd.req) out.push({ lv: 'err', k: fd.k, msg: `${fd.l} 비어 있음` });
    if (v !== '' && fd.t === 'code' && !TM.codes[fd.k as CodeKey].some((c) => c[0] === v)) out.push({ lv: 'err', k: fd.k, msg: `${fd.l} '${v}'는 코드 목록에 없음` });
    if (v !== '' && fd.t === 'num' && !Number.isFinite(Number(v))) out.push({ lv: 'err', k: fd.k, msg: `${fd.l} '${v}'는 숫자가 아님` });
    if (f?.alt) out.push({ lv: 'err', k: fd.k, msg: `${fd.l}: 출처마다 값이 다름 (${SRC_LABEL[f.src]} ${f.v} / ${f.alt.map((a) => `${SRC_LABEL[a.src]} ${a.v}`).join(' / ')})` });
    else if (f && v !== '' && f.conf < TM.lowConfidence) out.push({ lv: 'warn', k: fd.k, msg: `${fd.l} 신뢰도 낮음 (${SRC_LABEL[f.src]}${f.note ? `, ${f.note}` : ''})` });
  }
  const eq = val(t, 'equipment');
  if (eq && !EQ.has(eq)) out.push({ lv: 'err', k: 'equipment', msg: `설비 '${eq}'가 공정 계층에 없음` });
  const lo = val(t, 'eng_low');
  const hi = val(t, 'eng_high');
  if (lo !== '' && hi !== '' && Number(lo) >= Number(hi)) out.push({ lv: 'err', k: 'eng_high', msg: '범위 상한이 하한보다 크지 않음' });
  const pt = val(t, 'paired_tag');
  if (pt && !names.has(pt)) out.push({ lv: 'err', k: 'paired_tag', msg: `짝 태그 '${pt}'가 목록에 없음` });
  const s = t.stats;
  if (s && s.got && val(t, 'value_kind') === 'ANALOG') {
    if (hi !== '' && s.max > Number(hi)) out.push({ lv: 'warn', k: 'eng_high', msg: `최근 최댓값 ${Math.round(s.max * 10) / 10}이 범위 상한 ${hi}을 넘음` });
    if (lo !== '' && s.min < Number(lo)) out.push({ lv: 'warn', k: 'eng_low', msg: `최근 최솟값 ${Math.round(s.min * 10) / 10}이 범위 하한 ${lo}보다 작음` });
  }
  if (s && s.missingFrom != null && s.got) out.push({ lv: 'warn', k: 'lifecycle', msg: '지금 값이 들어오지 않음 (미수신)' });
  return out;
}

export type ReviewState = '확정' | '오류' | '확인' | '후보';
export const reviewState = (issues: Issue[], confirmed: boolean): ReviewState =>
  confirmed ? '확정' : issues.some((i) => i.lv === 'err') ? '오류' : issues.length ? '확인' : '후보';

/** Unknown name tokens with a suggestion where the other evidence points one way. */
export function unknownTokens(tags: TagMeta[]) {
  const m = new Map<string, TagMeta[]>();
  for (const t of tags) for (const tk of t.parsed.unk) {
    if (!m.has(tk)) m.set(tk, []);
    m.get(tk)!.push(t);
  }
  return [...m.entries()]
    .map(([tk, ts]) => {
      const toks = ts.map((t) => t.name.toUpperCase().split(/[._\-\s]+/));
      const first = toks.every((x) => x[0] === tk);
      // "AI_0417": a prefix followed only by a number is an address, not a word to put in the dictionary.
      const address = toks.every((x) => x.length === 2 && x[0] === tk && /^\d+$/.test(x[1]));
      const eqs = [...new Set(ts.map((t) => t.f.equipment).filter((f) => f && f.src === 'desc').map((f) => f!.v))];
      const sug: { kind: DictEntry['kind']; v: string; why: string } | null =
        first && !address && eqs.length === 1 ? { kind: 'equip', v: eqs[0], why: `이 조각이 든 태그 ${ts.length}개의 설명이 모두 "${equipmentName(eqs[0])}"` } : null;
      return { tk, tags: ts, sug, note: address ? '주소형 이름: 사전에 넣지 말고 검토·수정 표에서 설비를 직접 지정' : '' };
    })
    .sort((a, b) => b.tags.length - a.tags.length);
}

// ---------- tree and export ----------

export interface TreeCount {
  n: number;
  done: number;
  err: number;
}
/** Plant › area › equipment counts (unassigned tags apart). */
export function treeCounts(tags: TagMeta[], states: Map<string, ReviewState>) {
  const areas = new Map<string, { c: TreeCount; eq: Map<string, TreeCount> }>();
  const unassigned: TreeCount = { n: 0, done: 0, err: 0 };
  const bump = (c: TreeCount, s: ReviewState | undefined) => {
    c.n++;
    if (s === '확정') c.done++;
    if (s === '오류') c.err++;
  };
  for (const t of tags) {
    const s = states.get(t.name);
    const a = t.f.area?.v;
    if (!a || !AREA_IDS.has(a) || !EQ.has(t.f.equipment?.v ?? '')) {
      bump(unassigned, s);
      continue;
    }
    const A = areas.get(a) ?? { c: { n: 0, done: 0, err: 0 }, eq: new Map() };
    areas.set(a, A);
    bump(A.c, s);
    const e = t.f.equipment?.v ?? '';
    const E = A.eq.get(e) ?? { n: 0, done: 0, err: 0 };
    A.eq.set(e, E);
    bump(E, s);
  }
  return { areas, unassigned };
}

export const EXPORT_COLUMNS = ['tag_name', 'plant', ...FIELDS.map((f) => f.k), 'review_status'];
export function exportCsv(tags: TagMeta[], review: Record<string, boolean>, includeCandidates: boolean) {
  const rows = tags.filter((t) => includeCandidates || review[t.name]);
  return toCsv([EXPORT_COLUMNS, ...rows.map((t) => [t.name, PLANT.id, ...FIELDS.map((f) => val(t, f.k)), review[t.name] ? 'CONFIRMED' : 'CANDIDATE'])]);
}
export const EQUIPMENT_CODES = EQUIPMENT.map((e) => e.id);

// ---------- the demo plant's sample list and its Historian ----------

export interface TagListSample {
  plantId: string;
  exportedAt: string;
  fileName: string;
  columns: string[];
  rows: RawRow[];
  /** Raw list name → series the demo Historian keeps (tag id or "energy:<circuit>"); null = no history. */
  historian: Record<string, string | null>;
}
export interface HistorySources {
  minute: { series: Record<string, (number | null)[]>; scale: number };
  energy: { series: Record<string, (number | null)[]>; scale: number };
}
/** Statistics of a listed tag from the demo Historian: last 24 h of 1-minute values, or 96 quarter-hours of a power circuit. */
export function historyLookup(sample: TagListSample, h: HistorySources): StatsLookup {
  const ids = new Set(Object.keys(h.minute.series));
  const cache = new Map<string, ValueStats | null | undefined>();
  return (name) => {
    if (cache.has(name)) return cache.get(name);
    const key = name in sample.historian ? sample.historian[name] : ids.has(name) ? name : undefined;
    let out: ValueStats | null | undefined = key === undefined ? undefined : null;
    if (key && key.startsWith('energy:')) {
      const arr = h.energy.series[key.slice(7)] ?? [];
      out = statsOf(arr.slice(-96).map((v) => (v == null ? null : v / h.energy.scale)));
    } else if (key) out = statsOf((h.minute.series[key] ?? []).map((v) => (v == null ? null : v / h.minute.scale)));
    cache.set(name, out);
    return out;
  };
}
/** The sample as the CSV file a plant would upload. */
export const sampleCsv = (s: TagListSample) => toCsv([COLS, ...s.rows.map((r) => COLS.map((c) => r[c as keyof RawRow]))]);
