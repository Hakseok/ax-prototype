// Demo plant (D-83): a sample "Historian tag export" for DMO-140 태그 메타정보 설정. It lists the
// virtual tags of config/demo-plant.json and the line's power circuits the way an untidy plant
// export looks: mixed separators and case, abbreviations, legacy equipment codes, raw unit
// spellings, blank descriptions, a duplicated row and a row with a bad number. Fixed rules by
// index (no random draws), so every run gives the same file. `historian` maps each raw name to the
// series the demo Historian keeps for it (null = listed but no history).
import { NOW, iso, readJson, write } from './lib.mjs';

const P = readJson('config/demo-plant.json');
const S = P.tagListSample;
const COLUMNS = ['tag_name', 'description', 'unit', 'data_type', 'zero', 'span', 'scan_sec', 'point_source', 'status'];

const ABBR = { TEMP: 'TMP', SPEED: 'SPD', FRONT: 'FR', REAR: 'RR', CENTER: 'CTR', SUB1: 'ST1', SUB2: 'ST2', ROLL1: 'R1', ROLL2: 'R2', ROLL3: 'R3', ROLL4: 'R4', SV: 'SP' };
const shortEq = (e) => e.replace(/^([A-Z]+)0(\d)$/, '$1$2');

/** Raw name of a virtual tag in the export (style chosen by its position in the list). */
function rawName(id, i) {
  const parts = id.split('.');
  if (parts[1] === 'BB01') return ['BNB', ...parts.slice(2)].map((p) => (p === 'SV' ? 'SP' : p)).join('_');
  switch (i % 6) {
    case 0: return id;
    case 1: return parts.join('_');
    case 2: return id.toLowerCase();
    case 3: return parts.map((p) => ABBR[p] ?? p).join('-');
    case 4: return [shortEq(parts[1]), ...parts.slice(2)].filter((p, k, a) => !(k === a.length - 1 && p === 'PV')).join('_');
    default: return parts.map((p) => ABBR[p] ?? p).join('_');
  }
}

const UNIT_C = ['degC', '℃', 'DEGC', ''];
function rawUnit(unit, i) {
  if (unit === '℃') return UNIT_C[i % 4];
  if (unit === 'kg') return i % 3 === 0 ? 'KG' : 'kg';
  if (unit === 's') return 'sec';
  if (unit === 'rpm') return 'RPM';
  if (unit === 'm/min') return i % 2 ? 'M/MIN' : 'm/min';
  return unit;
}

function range(id, unit) {
  if (unit === '℃') return /CR01/.test(id) ? [0, 50] : [0, 200];
  if (/STOCK/.test(id)) return [0, 2000];
  if (id === 'CMP1.CA02.WT.PV') return [0, 320];
  if (/SL0\d\.SUB/.test(id)) return [0, 1000];
  if (unit === 'kg') return [0, 500];
  if (unit === 'rpm') return [0, 1500];
  if (unit === 's') return [0, 600];
  if (unit === 'm/min') return [0, 40];
  return ['', ''];
}

export function buildDemoTagList() {
  const rows = [];
  const historian = {};
  P.tags.forEach((t, i) => {
    const raw = rawName(t.id, i);
    const area = t.id.split('.')[0];
    const [zero, span] = range(t.id, t.unit);
    rows.push({
      tag_name: raw,
      description: /^CMP1\.PS01\./.test(t.id) ? '' : t.name,
      unit: rawUnit(t.unit, i),
      data_type: /MIXTIME/.test(t.id) ? 'Int32' : t.id === 'CMP1.SM01.SPEED.PV' ? 'Double' : 'Float32',
      zero,
      span: t.id === 'CMP1.WG02.TOTAL.PV' ? 'n/a' : span,
      scan_sec: area === 'CAL1' ? 1 : 2,
      point_source: area === 'CAL1' ? 'DCS' : 'PLC',
      status: 'ACTIVE'
    });
    historian[raw] = t.id;
  });
  for (const c of P.analytics.energyCircuits) {
    const raw = `${c.meter.replace(/\./g, '_')}_KW`;
    rows.push({ tag_name: raw, description: `${c.name} 전력`, unit: 'KW', data_type: 'Float32', zero: 0, span: 1000, scan_sec: 900, point_source: 'EMS', status: 'ACTIVE' });
    historian[raw] = `energy:${c.id}`;
  }
  for (const x of S.extraTags) {
    rows.push({ tag_name: x.raw, description: x.name, unit: x.unit, data_type: x.dataType, zero: x.zero, span: x.span, scan_sec: 1, point_source: 'DCS', status: x.status });
    historian[x.raw] = null;
  }
  // A duplicated row, as plant exports often have.
  rows.splice(30, 0, { ...rows.find((r) => historian[r.tag_name] === 'CMP1.CA01.WT.PV') });
  write(S.file, {
    _notice: '가상 데이터. DMO-140 샘플 자료: 정리되지 않은 Historian 태그 내보내기(D-83). 업로드 양식과 같은 열이다.',
    plantId: P.id,
    exportedAt: iso(NOW),
    fileName: 'DMP_historian_tags.csv',
    columns: COLUMNS,
    rows,
    historian
  });
  return { rows: rows.length };
}
