// Demo plant live twin (D-81): production length, winder roll and batch cycle of the calender line
// CAL1 at a minute of the 1-minute history. The 3D scene only draws these results.
// Production length is an estimate: the winder main speed (m/min) is integrated minute by minute.
// A minute without a value is 미수신 and adds nothing; it is never counted as a stop (0 m/min).
import { DEMO, timeAt, type DemoSeries } from './demoPlant';

export const TWIN_AREA = 'CAL1';
export const TWIN_TAGS = {
  speed: 'CAL1.WD01.SPEED.PV',
  mixPv: 'CAL1.BB01.MIXTIME.PV',
  mixSv: 'CAL1.BB01.MIXTIME.SV'
} as const;

/** The winder roll is changed every 300 m. */
export const ROLL_CHANGE_M = 300;
/** Assumed sheet thickness and roll core for the roll diameter (virtual values). */
export const SHEET_THICKNESS_MM = 2;
export const CORE_DIAMETER_MM = 300;
/** A dropped batch takes this long on the conveyor from the mixer to the mixing roll. */
export const BATCH_TRANSIT_S = 45;
/** Below this speed the line counts as stopped. */
export const RUNNING_MIN_SPEED = 0.5;

export const twinArea = () => DEMO.areas.find((a) => a.id === TWIN_AREA)!;

const value = (s: DemoSeries, tag: string, i: number): number | null => {
  const v = s.series[tag]?.[i];
  return v === null || v === undefined ? null : v / s.scale;
};

/** Roll diameter (mm) after winding `lengthM` metres onto the core. */
export const rollDiameterMm = (lengthM: number) =>
  Math.sqrt(CORE_DIAMETER_MM ** 2 + (4 * lengthM * 1000 * SHEET_THICKNESS_MM) / Math.PI);
export const FULL_ROLL_DIAMETER_MM = rollDiameterMm(ROLL_CHANGE_M);

export interface HourBucket {
  /** Local hour 'YYYY-MM-DDTHH'. */
  hour: string;
  label: string;
  /** Estimated length (m); null when no minute of the hour was received or the hour has not come yet. */
  lengthM: number | null;
  received: number;
  /** Minutes of the hour up to the selected time. */
  expected: number;
  state: 'ok' | 'partial' | 'missing' | 'future';
}

export interface TwinStatus {
  at: string;
  /** Winder main speed (m/min); null = 미수신. */
  speed: number | null;
  running: boolean;
  /** Minutes since the series start that had no speed value. */
  missingMinutes: number;
  /** Estimated length since the series start (m). */
  producedM: number;
  /** Length on the current roll (m) and the rolls changed since the series start. */
  rollLengthM: number;
  rollsChanged: number;
  rollDiameterMm: number;
  /** Time of the last roll change, null before the first one. */
  lastChangeAt: string | null;
  /** Mixing timer of the Banbury (s) and its set value; null = 미수신. */
  mixPv: number | null;
  mixSv: number | null;
  /** Seconds until the next batch drop. */
  nextBatchS: number | null;
  /** Batches dropped since the series start (the mixing timer restarted). */
  batches: number;
}

/**
 * Length per minute: the value of minute i covers the minute before it (backward rectangle),
 * so minute 0 adds nothing.
 */
const minuteLength = (s: DemoSeries, i: number) => (i === 0 ? 0 : value(s, TWIN_TAGS.speed, i));

/** Line status at minute `i` (0 = series start). */
export function twinStatus(s: DemoSeries, i: number): TwinStatus {
  let produced = 0;
  let missing = 0;
  let rolls = 0;
  let lastChange: number | null = null;
  let batches = 0;
  for (let k = 1; k <= i; k++) {
    const len = minuteLength(s, k);
    if (len === null) missing++;
    else {
      produced += len;
      const r = Math.floor(produced / ROLL_CHANGE_M);
      if (r > rolls) {
        rolls = r;
        lastChange = k;
      }
    }
    const a = value(s, TWIN_TAGS.mixPv, k - 1);
    const b = value(s, TWIN_TAGS.mixPv, k);
    if (a !== null && b !== null && b < a) batches++;
  }
  const speed = value(s, TWIN_TAGS.speed, i);
  const mixPv = value(s, TWIN_TAGS.mixPv, i);
  const mixSv = value(s, TWIN_TAGS.mixSv, i);
  const rollLengthM = produced - rolls * ROLL_CHANGE_M;
  return {
    at: timeAt(s, i),
    speed,
    running: speed !== null && speed > RUNNING_MIN_SPEED,
    missingMinutes: missing,
    producedM: produced,
    rollLengthM,
    rollsChanged: rolls,
    rollDiameterMm: rollDiameterMm(rollLengthM),
    lastChangeAt: lastChange === null ? null : timeAt(s, lastChange),
    mixPv,
    mixSv,
    nextBatchS: mixPv !== null && mixSv !== null ? Math.max(0, mixSv - mixPv) : null,
    batches
  };
}

/** Estimated length per clock hour for the last 24 hours of the series, counted up to minute `upTo`. */
export function productionByHour(s: DemoSeries, upTo: number): HourBucket[] {
  const lastHour = timeAt(s, s.minutes - 1).slice(0, 13);
  const startMs = Date.parse(`${lastHour}:00:00Z`) - 23 * 3_600_000;
  const buckets: HourBucket[] = [];
  for (let h = 0; h < 24; h++) {
    const hour = new Date(startMs + h * 3_600_000).toISOString().slice(0, 13);
    buckets.push({ hour, label: `${hour.slice(11, 13)}시`, lengthM: null, received: 0, expected: 0, state: 'future' });
  }
  const index = new Map(buckets.map((b, k) => [b.hour, k]));
  const limit = Math.min(upTo, s.minutes - 1);
  for (let i = 1; i <= limit; i++) {
    // Minute i covers [t(i-1), t(i)) and belongs to the hour of t(i-1).
    const k = index.get(timeAt(s, i - 1).slice(0, 13));
    if (k === undefined) continue;
    const b = buckets[k];
    b.expected++;
    const len = minuteLength(s, i);
    if (len === null) continue;
    b.received++;
    b.lengthM = (b.lengthM ?? 0) + len;
  }
  for (const b of buckets) {
    b.state = b.expected === 0 ? 'future' : b.received === 0 ? 'missing' : b.received < b.expected ? 'partial' : 'ok';
    if (b.lengthM !== null) b.lengthM = Math.round(b.lengthM * 10) / 10;
  }
  return buckets;
}
