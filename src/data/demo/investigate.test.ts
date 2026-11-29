// AI proactive investigation (D-83): detections and reports come from the demo plant data.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { setJsonReader } from '../reader';
import { briefTotals, investigate, loadDemoContext, restartPeaks, type DemoContext, type Investigation } from './investigate';

const MOCK = path.resolve(__dirname, '../../../public/mock');
let ctx: DemoContext;
let list: Investigation[];
const byId = (p: string) => list.find((x) => x.id.startsWith(p))!;

beforeAll(async () => {
  setJsonReader(async (p) => JSON.parse(fs.readFileSync(path.join(MOCK, p), 'utf8')));
  ctx = await loadDemoContext();
  list = investigate(ctx);
});

describe('AI 선제 조사', () => {
  it('지금 상황에서 감지 6건을 만들고 긴급이 먼저 온다', () => {
    expect(list.map((x) => x.id.split('-').slice(0, 2).join('-'))).toEqual(expect.arrayContaining(['INV-ST', 'INV-MISS', 'INV-DEV', 'INV-WEIGH', 'INV-PEAK', 'INV-STOCK']));
    expect(list).toHaveLength(6);
    expect(list[0].level).toBe('critical');
    expect(investigate(ctx)).toBe(list);
  });
  it('라인 정지는 13:50부터 설비 고장이고 손실은 추정 금액이다', () => {
    const r = byId('INV-ST');
    expect(r.title).toContain('13:50');
    expect(r.title).toContain('설비 고장');
    expect(r.amount?.kind).toBe('추정');
    expect(r.amount!.krw).toBeGreaterThan(0);
    expect(r.hypotheses.filter((h) => h.verdict === '유력')).toHaveLength(1);
  });
  it('냉각롤 미수신은 0이 아니라 빈 값으로 보이고 14:05부터다', () => {
    const r = byId('INV-MISS');
    expect(r.title).toContain('14:05');
    expect(r.chart.series[0].data.some((v) => v === null)).toBe(true);
    expect(r.chart.series[0].data.filter((v) => v === 0)).toHaveLength(0);
  });
  it('워밍롤 후단 편차는 주의, CaCO3 B는 105% 초과, 난연제 B는 참고', () => {
    expect(byId('INV-DEV').level).toBe('warning');
    expect(byId('INV-WEIGH').title).toMatch(/10[5-9]%/);
    expect(byId('INV-STOCK').level).toBe('info');
  });
  it('재가동 피크는 에너지 분석과 같은 기준(재가동 외 최대)을 쓴다', () => {
    const r = byId('INV-PEAK');
    expect(restartPeaks(ctx.a).length).toBeGreaterThan(5);
    expect(r.title).toContain(Math.round(ctx.a.energy.maxNo).toLocaleString('ko-KR'));
  });
  it('보고서마다 도구 호출·가설·조치·확인하지 못한 것·신뢰도가 있다', () => {
    for (const r of list) {
      expect(r.tools.length).toBeGreaterThanOrEqual(4);
      expect(r.hypotheses.length).toBeGreaterThanOrEqual(2);
      expect(r.actions.length).toBeGreaterThan(0);
      expect(r.unknown.length).toBeGreaterThan(0);
      expect(r.confidence).toBeGreaterThan(0.5);
      expect(r.confidence).toBeLessThan(1);
      expect(r.tools.every((t) => ['Historian', 'MES', 'QMS', 'EMS', 'AI'].includes(t.sys))).toBe(true);
    }
    const t = briefTotals(list, { [list[0].id]: { status: '채택', actions: [0], reason: '', by: 'x', at: 'y' } });
    expect(t.waiting).toBe(5);
  });
});
