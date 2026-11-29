// Demo plant live twin: production estimate, winder roll and batch cycle (D-81).
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { setJsonReader } from './reader';
import { loadDemoSeries, minuteIndex, type DemoSeries } from './demoPlant';
import { CORE_DIAMETER_MM, FULL_ROLL_DIAMETER_MM, ROLL_CHANGE_M, TWIN_TAGS, productionByHour, rollDiameterMm, twinStatus } from './demoTwin';

const MOCK = path.resolve(__dirname, '../../public/mock');
let s: DemoSeries;

beforeAll(async () => {
  setJsonReader(async (p) => JSON.parse(fs.readFileSync(path.join(MOCK, p), 'utf8')));
  s = await loadDemoSeries();
});

describe('시연 공장 라이브 트윈', () => {
  it('생산 길이는 와인더 속도를 1분씩 적분한 값이고 시간별 합과 같다', () => {
    const last = s.minutes - 1;
    const st = twinStatus(s, last);
    let manual = 0;
    for (let i = 1; i <= last; i++) {
      const v = s.series[TWIN_TAGS.speed][i];
      if (v !== null) manual += v / s.scale;
    }
    expect(st.producedM).toBeCloseTo(manual, 6);
    expect(st.rollsChanged).toBe(Math.floor(manual / ROLL_CHANGE_M));
    expect(st.rollLengthM).toBeGreaterThanOrEqual(0);
    expect(st.rollLengthM).toBeLessThan(ROLL_CHANGE_M);
    const hours = productionByHour(s, last);
    expect(hours).toHaveLength(24);
    expect(hours[23].hour).toBe('2026-09-30T14');
    // The first 30 minutes of the series fall in the hour before the 24 buckets.
    const first = twinStatus(s, minuteIndex(s, '2026-09-29T15:00'));
    const sum = hours.reduce((a, b) => a + (b.lengthM ?? 0), 0);
    expect(sum).toBeCloseTo(st.producedM - first.producedM, 0);
  });

  it('수집이 끊긴 분은 0이 아니라 미수신으로 남는다', () => {
    const last = s.minutes - 1;
    const hours = productionByHour(s, last);
    const h4 = hours.find((h) => h.hour === '2026-09-30T04')!;
    expect(h4.state).toBe('partial');
    expect(h4.expected - h4.received).toBe(19);
    expect(twinStatus(s, minuteIndex(s, '2026-09-30T04:20')).speed).toBeNull();
    expect(twinStatus(s, last).missingMinutes).toBe(19);
  });

  it('선택 시각 뒤의 시간은 비어 있고 롤 지름은 길이에 따라 커진다', () => {
    const i = minuteIndex(s, '2026-09-30T10:00');
    const hours = productionByHour(s, i);
    const h11 = hours.find((h) => h.hour === '2026-09-30T11')!;
    expect(h11.state).toBe('future');
    expect(h11.lengthM).toBeNull();
    expect(rollDiameterMm(0)).toBe(CORE_DIAMETER_MM);
    expect(FULL_ROLL_DIAMETER_MM).toBeGreaterThan(rollDiameterMm(150));
    const st = twinStatus(s, i);
    expect(st.rollDiameterMm).toBeCloseTo(rollDiameterMm(st.rollLengthM), 6);
  });

  it('반바리 혼련시간이 다시 시작될 때마다 배치 하나가 떨어진다', () => {
    const st = twinStatus(s, s.minutes - 1);
    // A 270 s cycle gives 320 cycles in 24 hours without stops; recorded line stops pause mixing.
    expect(st.batches).toBeGreaterThanOrEqual(250);
    expect(st.batches).toBeLessThan(320);
    // The line has stood since 13:50 (설비 고장), so nothing is mixing at "now".
    expect(st.mixPv).toBe(0);
    expect(st.nextBatchS).toBe((st.mixSv ?? 0) - (st.mixPv ?? 0));
  });
});
