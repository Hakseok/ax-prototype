// Guided improvement tasks (D-82, DMO-100): every process can be completed with the recommended
// decisions plus the inputs a person must give (owner, field checks, confirmations).
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { setJsonReader } from '../reader';
import { analyse, loadCalenderData, type Analytics } from './analytics';
import type { Task, TaskType } from './stores';
import { PROCS, eStd, goNext, newTask, prepared, recommend, reportSections, setDecision, stdItems, stepState } from './tasks';

const MOCK = path.resolve(__dirname, '../../../public/mock');
let a: Analytics;
beforeAll(async () => {
  setJsonReader(async (p) => JSON.parse(fs.readFileSync(path.join(MOCK, p), 'utf8')));
  a = analyse(await loadCalenderData());
});

// What a person adds on top of the recommendations at each step.
const human = (t: Task): Task => {
  let c = t;
  const keys = PROCS[t.type].steps[t.step].keys;
  if (keys.includes('owner')) c = { ...c, data: { ...c.data, owner: '공정기술팀' } };
  if (keys.includes('field')) c = { ...c, data: { ...c.data, field: ['f1', 'f2', 'f3'] } };
  if (keys.includes('confirm')) c = { ...c, data: { ...c.data, confirm: ['ok'] } };
  if (keys.includes('live')) c = { ...c, data: { ...c.data, live: ['ok'] } };
  if (keys.includes('conf')) c = { ...c, data: { ...c.data, conf: [...((c.data.wastes as string[]) ?? [])] } };
  if (keys.includes('std')) {
    const n = t.type === 'energy' ? eStd(a, c).length : stdItems(c).length;
    c = { ...c, data: { ...c.data, std: Array.from({ length: n }, (_, i) => i) } };
  }
  return c;
};

describe('개선 과제', () => {
  for (const type of ['quality', 'golden', 'energy'] as TaskType[]) {
    it(`${PROCS[type].name}: 추천값과 필수 입력으로 7단계를 마친다`, () => {
      let t = newTask(a, [], type, { by: 'u-admin', at: '2026-09-30 14:30' });
      for (let i = 0; i < 7; i++) {
        t = human(prepared(a, t));
        const s = stepState(a, t);
        expect(s.err, `${type} ${i + 1}단계`).toBe('');
        t = goNext(a, t);
      }
      expect(t.finished).toBe(true);
      const rep = reportSections(a, t);
      expect(rep.every((r) => r.done && r.text.length > 5)).toBe(true);
    });
  }
  it('앞 단계 결정을 바꾸면 뒤 단계 결정이 지워진다', () => {
    let t = newTask(a, [], 'quality', { by: 'u', at: 'x' });
    t = goNext(a, prepared(a, t));
    t = goNext(a, prepared(a, t));
    expect(t.data.cands).toBeDefined();
    t = setDecision({ ...t, step: 0 }, 'defType', 'pBub');
    expect(t.data.cands).toBeUndefined();
    expect(t.done).toEqual([0]);
  });
  it('두께 불량 과제의 원인 후보 추천에 롤 리턴 온도가 들어 있다', () => {
    let t = newTask(a, [], 'quality', { by: 'u', at: 'x', data: { defType: 'pThk', prod: 'all' } });
    t = goNext(a, prepared(a, t));
    t = goNext(a, prepared(a, t));
    expect(t.data.cands).toContain('crRet');
    expect(recommend(a, t).data.cands).toContain('crRet');
  });
  it('연습 과제는 문제에 답해야 다음으로 간다', () => {
    const t = prepared(a, newTask(a, [], 'quality', { by: 'u', at: 'x', practice: true }));
    expect(stepState(a, t).needQuiz).toBe(true);
    expect(goNext(a, t).step).toBe(0);
  });
});
