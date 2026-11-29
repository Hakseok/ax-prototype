// Demo plant (D-80): 1-minute tag values for the last 24 hours up to "now", for the 3D process
// view. Values follow fixed waveforms of the tag name and the minute (no random draws), so every
// run gives the same file. Scripted conditions come from config/demo-plant.json `scenario`.
import fs from 'node:fs';
import path from 'node:path';
import { DAY, MIN, NOW, OUT, iso, parse, readJson, write } from './lib.mjs';

const P = readJson('config/demo-plant.json');
const SCALE = 10;

const hash = (s) => {
  let h = 2166136261;
  for (const c of s) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
};
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const at = (s) => parse(s);

// Calender line: temperatures around their set values, line speed with short stops, mixing cycles.
function calender(tag, t) {
  const m = t / MIN;
  const ph = hash(tag) * Math.PI * 2;
  const wave = Math.sin(m / 9 + ph) * 0.6 + Math.sin(m / 2.3 + ph * 2) * 0.4;
  // Stops come from the line's stop records (buildDemoPlant), so speed here is the running speed only.
  if (tag === 'CAL1.WD01.SPEED.PV') return Math.max(0, 18 + wave * 4);
  if (tag === 'CAL1.BB01.MIXTIME.SV') return 270;
  if (tag === 'CAL1.BB01.MIXTIME.PV') return Math.floor((m % 4.5) * 60);
  const base = /BB01/.test(tag) ? 118 : /CR01/.test(tag) ? 32 : /CL01/.test(tag) ? 92 : /MR01/.test(tag) ? 85 : 78;
  if (/\.SV$/.test(tag)) return base;
  let v = base + (hash(tag + 'd') > 0.75 ? wave * 3.5 : wave * 1.8);
  // DMP-SC1: the warming roll rear side drifts above its set value.
  if (tag === 'CAL1.WR01.REAR.TEMP.PV' && t >= at('2026-09-30T13:40')) v += Math.min(7.5, ((t - at('2026-09-30T13:40')) / MIN) * 0.35);
  return v;
}

// Compound area: batch cycle of 240 s (weigh → discharge → mix), side B offset by 45 %.
function compound(tag, t) {
  const T = 240;
  const sideB = /(SL02|CA02|FR02|WG02|SM02)/.test(tag);
  const ph = ((t / 1000 / T) + (sideB ? 0.45 : 0)) % 1;
  const wob = Math.sin(t / 7000 + hash(tag) * 6);
  // DMP-SC3: CaCO3 B overshoots from noon.
  const over = tag === 'CMP1.CA02.WT.PV' && t >= at('2026-09-30T12:00') ? 1.08 : 1;
  const weigh = (sv, a = 0.05, b = 0.45) => (ph < a ? 0 : ph < b ? sv * clamp01((ph - a) / (b - a)) * over : ph < 0.7 ? sv * over : 0);
  const SV = /SUB[12]\.WT/.test(tag) ? 500 : /CA0[12]\.WT/.test(tag) ? 300 : /P1\.WT/.test(tag) ? 80 : /P2\.WT/.test(tag) ? 60 : /P3\.WT/.test(tag) ? 40 : /DOSE/.test(tag) ? 25 : 0;
  if (/\.SV$/.test(tag) && SV) return SV;
  if (/(\.WT|DOSE)\.PV$/.test(tag)) return weigh(SV, /PS01/.test(tag) ? 0.3 : 0.05, /PS01/.test(tag) ? 0.55 : 0.45);
  if (/TOTAL\.PV$/.test(tag)) return ph < 0.45 ? 0 : ph < 0.7 ? 800 * clamp01((ph - 0.45) / 0.2) : ph < 0.78 ? 800 : 0;
  if (/FEED\.PV$/.test(tag)) return ph < 0.7 ? 0 : ph < 0.82 ? 180 * clamp01((ph - 0.7) / 0.1) : 0;
  if (/STOCK\.PV$/.test(tag)) {
    // Stock falls by use and is refilled every 10 hours; DMP-SC4 delays the refill of tank B.
    const hours = (t - (NOW - DAY)) / 3_600_000;
    if (tag === 'CMP1.FR02.STOCK.PV' && t >= at('2026-09-30T10:00')) return Math.max(120, 420 - ((t - at('2026-09-30T10:00')) / MIN) * 0.9);
    return Math.round(1500 - ((hours * 60 + (sideB ? 260 : 0)) % 600) * 2);
  }
  const mixing = ph >= 0.78 || ph < 0.3;
  const mixT = ph >= 0.78 ? (ph - 0.78) * T : (ph + 0.22) * T;
  if (/SPEED\.SV$/.test(tag)) return 1200;
  if (/SPEED\.PV$/.test(tag)) return Math.round(mixing ? 1192 + wob * 14 - (sideB && (t / MIN) % 30 < 6 ? 160 : 0) : 380 + wob * 10);
  if (/MIXTIME\.SV$/.test(tag)) return 120;
  if (/MIXTIME\.PV$/.test(tag)) return mixing ? Math.floor(mixT) : 0;
  return 0;
}

/** Minute ranges in which the calender line stands, from the stop records (MES and short stops). */
function lineStops() {
  const file = path.join(OUT, 'demo/cal1-stops.json');
  if (!fs.existsSync(file)) throw new Error('demo/cal1-stops.json missing: run the demo analytics generator first');
  return JSON.parse(fs.readFileSync(file, 'utf8')).map((s) => [at(s.start), s.end ? at(s.end) : Infinity]);
}

export function buildDemoPlant() {
  const minutes = Math.round(DAY / MIN) + 1;
  const from = NOW - DAY;
  // While the line stands (same records as the analytics, e.g. 설비 고장 from 13:50), it neither winds nor mixes.
  const stops = lineStops();
  const standing = (t) => stops.some(([a, b]) => t >= a && t < b);
  const STOPPED_ZERO = new Set(['CAL1.WD01.SPEED.PV', 'CAL1.BB01.MIXTIME.PV']);
  // A gap runs from `from` to `to` (exclusive), or to the end when `to` is not given.
  const missing = new Map(P.scenario.filter((s) => s.effect === '미수신').map((s) => [s.tag, [at(s.from), s.to ? at(s.to) : Infinity]]));
  const series = {};
  for (const tag of P.tags) {
    const fn = tag.id.startsWith('CAL1.') ? calender : compound;
    const values = new Array(minutes);
    for (let i = 0; i < minutes; i++) {
      const t = from + i * MIN;
      // DMP-SC2: collection stopped — no value at all (shown as 미수신, never 0).
      const gap = missing.get(tag.id);
      values[i] = gap && t >= gap[0] && t < gap[1] ? null : STOPPED_ZERO.has(tag.id) && standing(t) ? 0 : Math.round(fn(tag.id, t) * SCALE);
    }
    series[tag.id] = values;
  }
  write(P.series, { plantId: P.id, from: iso(from), minutes, scale: SCALE, series });
  return { tags: P.tags.length, minutes };
}
