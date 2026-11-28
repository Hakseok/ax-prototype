// Demo plant calender analytics (D-82): the analyses find the relations the generator planted.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { setJsonReader } from '../reader';
import { ADOPT_D, DAYS, analyse, defaultLot, factorRank, liveCheck, loadCalenderData, lotLanes, oeeLosses, overviewKpis, type Analytics } from './analytics';

const MOCK = path.resolve(__dirname, '../../../public/mock');
let a: Analytics;

beforeAll(async () => {
  setJsonReader(async (p) => JSON.parse(fs.readFileSync(path.join(MOCK, p), 'utf8')));
  a = analyse(await loadCalenderData());
});

describe('카렌다 통합 분석', () => {
  it('로트·일 집계가 30일 분석 기간을 덮는다', () => {
    expect(a.days).toHaveLength(DAYS);
    expect(a.lots.length).toBeGreaterThan(150);
    expect(a.lots.every((l) => !l.running && Number.isFinite(l.defect))).toBe(true);
    expect(a.ALL.oee).toBeGreaterThan(0.4);
    expect(a.ALL.oee).toBeLessThan(0.95);
  });
  it('같은 데이터면 같은 결과를 낸다', () => {
    expect(analyse(a.data)).toBe(a);
  });
  it('두께 불량의 가장 큰 요인은 롤 리턴 온도이고 U자 관계다', () => {
    const top = factorRank(a.lots, 'pThk')[0];
    expect(top.f.id).toBe('crRet');
    expect(top.ushape).toBe(true);
    expect((top.r ?? 1) ** 2).toBeLessThan(top.eta);
  });
  it('기포 불량은 원료 수분, 표면 흠은 냉각롤 온도가 가장 크다', () => {
    expect(factorRank(a.lots, 'pBub')[0].f.id).toBe('moisture');
    expect(factorRank(a.lots, 'pSurf')[0].f.id).toBe('coolT');
  });
  it('개선 제안 8건은 근거·신뢰도·효과 금액을 가진다', () => {
    expect(a.recs.map((r) => r.id).sort()).toEqual(['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8']);
    for (const r of a.recs) {
      expect(r.ev.length).toBeGreaterThanOrEqual(3);
      expect(r.confidence).toBeGreaterThan(0.4);
      expect(Number.isFinite(r.benefit)).toBe(true);
    }
    const r3 = a.recs.find((r) => r.id === 'R3')!;
    expect(r3.mv!.sa).toBeLessThan(r3.mv!.sb);
    expect(a.recs.find((r) => r.id === 'R8')!.benefit).toBeGreaterThan(0);
  });
  it('재가동 직후가 최대수요 상위 구간을 만든다', () => {
    const nS = a.energy.top.filter((b) => a.Q15S[b]).length;
    expect(nS).toBeGreaterThanOrEqual(5);
    expect(a.energy.maxAll).toBeGreaterThan(a.energy.maxNo);
    expect(a.energy.r2).toBeGreaterThan(0.6);
  });
  it('야간 조는 혼련 시간이 길고 냉각롤 조건 변경일은 22일째다', () => {
    const s = oeeLosses(a).shifts;
    expect(s.find((x) => x.id === 'C')!.mix).toBeGreaterThan(s.find((x) => x.id === 'A')!.mix + 8);
    expect(ADOPT_D).toBe(21);
  });
  it('현재 운전 조건 점검은 수집 중단을 미수신으로 보인다', () => {
    const live = liveCheck(a);
    const cool = live.rows.find((r) => r.f.id === 'coolT')!;
    expect(cool.level).toBe('missing');
    expect(cool.value).toBeNull();
  });
  it('로트 시간축 보기와 현황 카드', () => {
    const { lanes } = lotLanes(a, defaultLot(a));
    expect(lanes).toHaveLength(5);
    expect(lanes[0].values.length).toBeGreaterThan(20);
    const k = overviewKpis(a, {});
    expect(k.kpis).toHaveLength(5);
    expect(k.openCount).toBe(7);
  });
});
