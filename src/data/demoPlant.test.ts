// Demo plant 3D process view data and rules (D-80).
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { setJsonReader } from './reader';
import { DEMO, DEMO_TYPES, countStates, evaluateArea, loadDemoSeries, minuteIndex, tagById, valuesAt, type DemoSeries } from './demoPlant';
import { company } from '../config';

const MOCK = path.resolve(__dirname, '../../public/mock');
let s: DemoSeries;
const area = (id: string) => DEMO.areas.find((a) => a.id === id)!;
const stateOf = (areaId: string, eq: string, at: string) => evaluateArea(area(areaId), valuesAt(s, minuteIndex(s, at))).find((r) => r.id === eq)!;

beforeAll(async () => {
  setJsonReader(async (p) => JSON.parse(fs.readFileSync(path.join(MOCK, p), 'utf8')));
  s = await loadDemoSeries();
});

describe('시연 공장 3D 공정 뷰', () => {
  it('배치의 설비 유형과 태그 연결이 정의와 맞다', () => {
    for (const a of DEMO.areas)
      for (const e of a.equipment) {
        expect(DEMO_TYPES[e.type], e.id).toBeDefined();
        for (const tag of Object.values(e.bind)) expect(tagById.has(tag), tag).toBe(true);
      }
    for (const t of DEMO.tags) expect(s.series[t.id], t.id).toHaveLength(s.minutes);
  });

  it('이력은 회사의 현재 시각에서 끝나는 24시간 1분 값이다', () => {
    expect(s.minutes).toBe(24 * 60 + 1);
    expect(`${s.from.slice(0, 10)}`).toBe('2026-09-29');
    expect(minuteIndex(s, company.now.slice(0, 16))).toBe(s.minutes - 1);
  });

  it('현재 시각에는 시나리오대로 주의·미수신·참고가 보인다', () => {
    const now = company.now.slice(0, 16);
    expect(stateOf('CAL1', 'WR01', now).state).toBe('warning');
    expect(stateOf('CAL1', 'CR01', now).state).toBe('missing');
    expect(stateOf('CMP1', 'FR02', now).state).toBe('info');
    const cal = countStates(evaluateArea(area('CAL1'), valuesAt(s, s.minutes - 1)));
    expect(cal.critical).toBe(0);
  });

  it('시나리오 시작 전에는 정상이고, 미수신은 0이 아니라 값 없음이다', () => {
    expect(stateOf('CAL1', 'WR01', '2026-09-30T13:00').state).toBe('normal');
    expect(stateOf('CAL1', 'CR01', '2026-09-30T13:00').state).toBe('normal');
    expect(s.series['CAL1.CR01.CENTER.TEMP.PV'][s.minutes - 1]).toBeNull();
  });
});
