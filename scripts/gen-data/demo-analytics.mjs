// Demo plant calender line CAL1 (D-82): 30 production days up to "now" for the integrated
// analytics screens (DMO-030~110), and later for the AI screens of stage 4.
//   - lots (MES work result + QMS inspection + Historian lot means + EMS lot energy)
//   - stops (MES stop log, plus the short stops that only the Historian speed signal shows)
//   - process values of the CAL1 tags, 5-minute means
//   - line power by circuit, 15-minute means
// The generator plants relations the analytics must find again on their own:
//   roll return temperature off centre → thickness defects (U shape), raw material moisture →
//   bubbles, cool-roll temperature → surface defects (lowered from the change date), idle roll
//   heating during stops, demand peaks right after restarts, longer night-shift mixing, and a
//   banbury energy creep (wear). Fixed seed: the same files every run.
import { DAY, MIN, NOW, iso, parse, readJson, round, stream, write } from './lib.mjs';

const P = readJson('config/demo-plant.json');
const A = P.analytics;
const SCALE = 10;
const T0 = parse(A.from);
const NMIN = Math.round((NOW - T0) / MIN);
// Lots run on past "now"; everything is cut at NMIN afterwards (the lot at "now" is in progress).
const HORIZON = NMIN + 600;
const ADOPT = parse(A.change.at);
const PROD = Object.fromEntries(A.products.map((p) => [p.id, { ...p, kgm: (p.widthM * p.thicknessMm) / 1000 * A.densityKgM3, vmax: p.speed + A.designSpeedMargin }]));
const ORDER = A.products.map((p) => p.id);
const REASONS = A.stopReasons;
const BATCH_KG = A.prices.batchKg;
const PRICE = A.prices.touKrwPerKwh;

const hourOf = (t) => new Date(t).getUTCHours();
const touOf = (t) => {
  const h = hourOf(t);
  return h >= A.tou.light[0] || h < A.tou.light[1] ? 'L' : A.tou.peakHours.includes(h) ? 'P' : 'M';
};
const shiftOf = (t) => {
  const h = hourOf(t);
  return h >= 6 && h < 14 ? 'A' : h >= 14 && h < 22 ? 'B' : 'C';
};
const pad2 = (n) => String(n).padStart(2, '0');
const ymdOf = (t) => iso(t).slice(2, 10).replace(/-/g, '');

export function buildDemoAnalytics() {
  const R = stream('demo-analytics');
  const N = (m, s) => m + s * R.normal();
  const ST = new Int16Array(HORIZON); // lot index + 1, 0 = unplanned stop, -1 = planned stop
  const MICRO = new Uint8Array(HORIZON);
  const lots = [];
  const stops = [];
  const rainy = new Set();
  const days = Math.ceil(HORIZON / 1440);
  for (let d = 0; d < days; d++) if (R.next() < 0.2) rainy.add(d);

  let pi = 0;
  let prod = ORDER[0];
  let left = 4;
  let m = 0;
  let lastWeek = -1;
  const dayCount = {};
  const addStop = (reason, dur) => {
    dur = Math.max(1, Math.min(HORIZON - m, Math.round(dur)));
    const planned = reason === '계획 정비';
    stops.push({ reason, m0: m, m1: m + dur, planned });
    for (let k = m; k < m + dur; k++) ST[k] = planned ? -1 : 0;
    m += dur;
  };
  while (m < HORIZON) {
    if (HORIZON - m < 150) {
      addStop('원료 대기', HORIZON - m);
      break;
    }
    const t = T0 + m * MIN;
    const dt = new Date(t);
    const di = Math.floor(m / 1440);
    const wk = Math.floor(di / 7);
    if (dt.getUTCDay() === 0 && dt.getUTCHours() >= 6 && dt.getUTCHours() < 14 && wk !== lastWeek) {
      lastWeek = wk;
      addStop('계획 정비', 240);
      continue;
    }
    if (left <= 0) {
      pi = (pi + 1) % ORDER.length;
      prod = ORDER[pi];
      left = 3 + Math.floor(R.next() * 4);
      addStop('규격 교체', N(34, 6));
      continue;
    }
    if (R.next() < 0.09) {
      addStop('원료 대기', 10 + R.next() * 35);
      continue;
    }
    if (R.next() < 0.04) {
      addStop('설비 고장', 25 + R.next() * 85);
      continue;
    }
    const Pd = PROD[prod];
    const sh = shiftOf(t);
    const day = m / 1440;
    const dur = Math.min(HORIZON - m, Math.round(150 + R.next() * 120));
    const drift = R.next() < 0.15;
    const crRet = N(92, 1.5) + (drift ? (R.next() < 0.5 ? -1 : 1) * (3.5 + R.next() * 4.5) : 0);
    const coolT = t < ADOPT ? N(33.0 + day * 0.09, 1.6) : N(30.9, 0.9);
    const moisture = Math.max(0.18, N(0.44, 0.09) + (rainy.has(di) ? 0.2 + R.next() * 0.08 : 0));
    const bbT = N(118 + (prod === 'CR30' ? 2.5 : 0), 2.4) + (sh === 'C' ? -1.2 : 0);
    const mixTime = N(268, 9) + (sh === 'C' ? 15 : 0);
    const mxF = N(85, 1.4);
    const wmF = N(78, 1.5);
    const spd = Pd.speed + N(0, 1.0);
    const sp = spd - Pd.speed;
    const thk = Math.max(12, 18 + 2.2 * Math.max(0, Math.abs(crRet - 92) - 1.5) ** 1.4 + 3.2 * Math.max(0, sp - 0.6) + N(0, 1.4));
    const ln = () => Math.exp(N(0, 0.15));
    const pThk = (0.45 + 0.085 * Math.max(0, thk - 20) ** 1.3) * ln();
    const pBub = (0.22 + 4.2 * Math.max(0, moisture - 0.55) + 0.1 * Math.max(0, 116 - bbT)) * ln();
    const pSurf = (0.18 + 0.5 * Math.max(0, coolT - 32.5) ** 1.2) * ln();
    const pWid = 0.12 + 0.12 * R.next();
    const k = R.poisson(0.9 + 1.5 * Math.max(0, sp - 0.4) + (prod === 'EPDM12' ? 0.7 : 0));
    const micro = [];
    for (let j = 0; j < k; j++) {
      const s = m + 10 + Math.floor(R.next() * (dur - 20));
      const L = 1 + Math.floor(R.next() * 4);
      for (let q = s; q < s + L && q < m + dur; q++) MICRO[q] = 1;
    }
    for (let q = m; q < m + dur; q++) {
      ST[q] = lots.length + 1;
      if (MICRO[q] && !MICRO[q - 1]) {
        let e = q;
        while (e < m + dur && MICRO[e]) e++;
        micro.push([q, e]);
      }
    }
    const microMin = micro.reduce((a, [s, e]) => a + e - s, 0);
    const runMin = dur - microMin;
    const kg = spd * runMin * Pd.kgm;
    const kwhBatch = 30 + 0.45 * (bbT - 118) + 0.05 * (mixTime - 268) + Math.max(0, day - 10) * 0.11 + N(0, 0.5);
    const dkey = di;
    dayCount[dkey] = (dayCount[dkey] || 0) + 1;
    const ymd = ymdOf(T0 + di * DAY);
    const n = pad2(dayCount[dkey]);
    lots.push({
      i: lots.length, id: `CAL1-${ymd}-${n}`, workOrder: `WO-${ymd}-${prod}-${n}`, materialLot: `RM-${ymd}-${n}`, prod, m0: m, m1: m + dur, shift: sh,
      drift, crRet, coolT, moisture, bbT, mixTime, mxF, wmF, spd, thk, pThk, pBub, pSurf, pWid, micro, microMin, runMin, kg, kwhBatch
    });
    m += dur;
    left--;
    if (pThk + pBub + pSurf + pWid > 3.4 && R.next() < 0.8) addStop('품질 조정', 15 + R.next() * 20);
  }

  // ---- per-minute power by circuit (EMS) ----
  const E = { bb: new Float32Array(NMIN), heat: new Float32Array(NMIN), chill: new Float32Array(NMIN), drive: new Float32Array(NMIN), base: new Float32Array(NMIN) };
  let stopLen = 0;
  let surge = 0;
  for (let k = 0; k < NMIN; k++) {
    const s = ST[k];
    const ripple = 3 * Math.sin(k / 37);
    if (s > 0) {
      if (stopLen > 0) {
        surge = stopLen >= 30 ? 15 : 0;
        stopLen = 0;
      }
      const l = lots[s - 1];
      const Pd = PROD[l.prod];
      const heat = 150 + 1.2 * (l.crRet - 92) + (l.prod === 'CR30' ? 15 : 0);
      const chill = Math.max(40, 70 + 4.5 * (33 - l.coolT));
      if (MICRO[k]) {
        E.bb[k] = 30; E.heat[k] = heat; E.chill[k] = chill * 0.7; E.drive[k] = 8;
      } else {
        E.bb[k] = ((l.spd * Pd.kgm) / BATCH_KG) * 60 * l.kwhBatch; E.heat[k] = heat; E.chill[k] = chill; E.drive[k] = (85 * l.spd) / 20;
      }
      if (surge > 0) {
        E.bb[k] += 150; E.heat[k] += 110; surge--;
      }
      E.base[k] = 38 + ripple;
    } else if (s === -1) {
      E.heat[k] = 20; E.chill[k] = 10; E.base[k] = 24 + ripple; stopLen++;
    } else {
      E.heat[k] = 148; E.chill[k] = 34; E.base[k] = 36 + ripple; stopLen++;
    }
  }
  const circuits = A.energyCircuits.map((c) => c.id);

  // ---- per-minute process values (Historian) around the lot means ----
  const T = stream('demo-analytics-trace');
  const tags = A.processTags;
  const PV = Object.fromEntries(Object.keys(tags).map((k) => [k, new Float32Array(NMIN)]));
  const ar = (s, rho = 0.92) => {
    let x = 0;
    return () => (x = rho * x + Math.sqrt(1 - rho * rho) * s * (T.next() * 2 - 1) * 1.7);
  };
  const nC = ar(0.5), nK = ar(0.5), nB = ar(1.2), nS = ar(0.25), nM = ar(0.6), nW = ar(0.6), nR = ar(0.6), nX = ar(3, 0.6);
  const bump = (u) => (u < 0.15 ? (u / 0.15) * 0.3 : u < 0.35 ? 0.3 + ((u - 0.15) / 0.2) * 0.7 : u < 0.85 ? 1 : 1 - ((u - 0.85) / 0.15) * 0.5);
  let hold = { crRet: 92, coolT: 33, bbT: 118, mixTime: 268, mxF: 85, wmF: 78 };
  for (let k = 0; k < NMIN; k++) {
    const s = ST[k];
    if (s > 0) {
      const l = lots[s - 1];
      const u = (k - l.m0) / (l.m1 - l.m0);
      const dev = l.crRet - 92;
      PV.crRet[k] = l.drift ? 92 + (dev / 0.75) * bump(u) + nC() : l.crRet + nC();
      PV.coolT[k] = l.coolT + nK();
      PV.bbT[k] = l.bbT + nB() + 2.5 * Math.sin((k / 4.47) * Math.PI * 2);
      PV.speed[k] = MICRO[k] ? 0 : l.spd + nS();
      PV.mixTime[k] = l.mixTime + nX();
      PV.mxF[k] = l.mxF + nM();
      PV.wmF[k] = l.wmF + nW();
      PV.wmR[k] = l.wmF - 1 + nR();
      hold = { crRet: l.crRet, coolT: l.coolT, bbT: l.bbT, mixTime: l.mixTime, mxF: l.mxF, wmF: l.wmF };
    } else {
      // Stopped: heaters keep the rolls near the last values, the banbury cools, the line speed is 0.
      const planned = s === -1;
      PV.crRet[k] = (planned ? 60 : hold.crRet) + nC();
      PV.coolT[k] = (planned ? 26 : hold.coolT - 1) + nK();
      PV.bbT[k] = 95 + nB();
      PV.speed[k] = 0;
      PV.mixTime[k] = hold.mixTime;
      PV.mxF[k] = (planned ? 55 : hold.mxF) + nM();
      PV.wmF[k] = (planned ? 50 : hold.wmF) + nW();
      PV.wmR[k] = (planned ? 49 : hold.wmF - 1) + nR();
    }
  }
  // Scripted conditions shared with the 3D view (config scenario): warming roll rear drift, cool-roll collection stop.
  // Collection gaps per tag as minute ranges [from, to); a gap without "to" lasts to the end.
  const gaps = {};
  for (const sc of P.scenario) {
    const key = Object.keys(tags).find((k) => tags[k] === sc.tag);
    if (!key) continue;
    const k0 = Math.round((parse(sc.from) - T0) / MIN);
    if (sc.effect === '미수신') (gaps[key] ??= []).push([k0, sc.to ? Math.round((parse(sc.to) - T0) / MIN) : Infinity]);
    else if (key === 'wmR') for (let k = k0; k < NMIN; k++) PV.wmR[k] += Math.min(7.5, (k - k0) * 0.35);
  }

  // ---- files ----
  const cut = (mm) => Math.min(mm, NMIN);
  const at = (mm) => iso(T0 + mm * MIN);
  const outLots = [];
  const outStops = [];
  for (const l of lots) {
    if (l.m0 >= NMIN) break;
    const running = l.m1 > NMIN;
    const m1 = cut(l.m1);
    const micro = l.micro.filter(([s]) => s < NMIN).map(([s, e]) => [s, cut(e)]);
    const microMin = micro.reduce((a, [s, e]) => a + e - s, 0);
    const runMin = m1 - l.m0 - microMin;
    const kg = l.spd * runMin * PROD[l.prod].kgm;
    const kwh = Object.fromEntries(circuits.map((c) => [c, 0]));
    let cost = 0;
    for (let k = l.m0; k < m1; k++) {
      let p = 0;
      for (const c of circuits) {
        kwh[c] += E[c][k] / 60;
        p += E[c][k];
      }
      cost += (p / 60) * PRICE[touOf(T0 + k * MIN)];
    }
    outLots.push({
      id: l.id,
      workOrder: l.workOrder,
      productId: l.prod,
      start: at(l.m0),
      end: running ? null : at(m1),
      status: running ? 'running' : 'done',
      shift: l.shift,
      materialLot: l.materialLot,
      moisturePct: round(l.moisture, 3),
      kg: round(kg, 1),
      runMin,
      microStops: micro.length,
      microStopMin: microMin,
      batches: round(kg / BATCH_KG, 2),
      kwhPerBatch: round(l.kwhBatch, 3),
      params: { crRet: round(l.crRet, 2), coolT: round(l.coolT, 2), speed: round(l.spd, 2), bbT: round(l.bbT, 2), mixTime: round(l.mixTime, 1), mxF: round(l.mxF, 2), wmF: round(l.wmF, 2) },
      quality: running
        ? null
        : { thicknessSigmaUm: round(l.thk, 2), defects: { thickness: round(l.pThk, 3), bubble: round(l.pBub, 3), surface: round(l.pSurf, 3), width: round(l.pWid, 3) } },
      energy: { kwh: Object.fromEntries(circuits.map((c) => [c, round(kwh[c], 1)])), costKrw: Math.round(cost) }
    });
    micro.forEach(([s, e], j) =>
      outStops.push({ m0: s, id: `ST-${l.id}-M${j + 1}`, start: at(s), end: at(e), reason: '짧은 정지', planned: false, source: 'Historian', lotId: l.id })
    );
  }
  stops.forEach((s) => {
    if (s.m0 >= NMIN) return;
    outStops.push({ m0: s.m0, id: '', start: at(s.m0), end: s.m1 > NMIN ? null : at(s.m1), reason: s.reason, planned: s.planned, source: 'MES', lotId: null });
  });
  outStops.sort((a, b) => a.m0 - b.m0 || (a.source === 'MES' ? -1 : 1));
  let mesNo = 0;
  const stopsFile = outStops.map(({ m0, ...s }) => (s.source === 'MES' ? { ...s, id: `ST-${ymdOf(T0 + m0 * MIN)}-${String(++mesNo).padStart(3, '0')}` } : s));

  const series5 = {};
  const slots5 = NMIN / 5;
  for (const [key, tag] of Object.entries(tags)) {
    const v = new Array(slots5);
    for (let b = 0; b < slots5; b++) {
      // Mean of the minutes that were received; a slot with none is null (미수신, never 0).
      let s = 0;
      let n = 0;
      for (let k = b * 5; k < b * 5 + 5; k++) {
        if (gaps[key]?.some(([g0, g1]) => k >= g0 && k < g1)) continue;
        s += PV[key][k];
        n++;
      }
      v[b] = n ? Math.round((s / n) * SCALE) : null;
    }
    series5[tag] = v;
  }
  const series15 = {};
  const slots15 = NMIN / 15;
  for (const c of circuits) {
    const v = new Array(slots15);
    for (let b = 0; b < slots15; b++) {
      let s = 0;
      for (let k = b * 15; k < b * 15 + 15; k++) s += E[c][k];
      v[b] = Math.round((s / 15) * SCALE);
    }
    series15[c] = v;
  }

  write(A.files.lots, outLots);
  write(A.files.stops, stopsFile);
  write(A.files.process, { plantId: P.id, areaId: A.area, from: iso(T0), slots: slots5, stepMin: 5, scale: SCALE, series: series5 });
  write(A.files.energy, { plantId: P.id, areaId: A.area, from: iso(T0), slots: slots15, stepMin: 15, unit: 'kW', scale: SCALE, series: series15 });
  return { lots: outLots.length, stops: stopsFile.length };
}
