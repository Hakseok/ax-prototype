// Question answering over the demo plant (D-83): rule router, numbers from the calculations, links.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { setJsonReader } from '../reader';
import { loadDemoContext, type DemoContext } from './investigate';
import { EXAMPLE_QUESTIONS, answerQuestion } from './qna';

const MOCK = path.resolve(__dirname, '../../../public/mock');
let c: DemoContext;

beforeAll(async () => {
  setJsonReader(async (p) => JSON.parse(fs.readFileSync(path.join(MOCK, p), 'utf8')));
  c = await loadDemoContext();
});

describe('질의응답 규칙 해석기', () => {
  it('예시 질문은 모두 알아듣고, 날씨는 거절한다', () => {
    const intents = EXAMPLE_QUESTIONS.map((q) => answerQuestion(c, q).intent);
    expect(intents).toEqual(['status', 'stop', 'quality', 'lot', 'tag', 'gaps', 'peak', 'intensity', 'oee', 'stock', 'refuse']);
    if (process.env.QNA_DUMP) for (const q of EXAMPLE_QUESTIONS) console.log(q, '\n', answerQuestion(c, q).paras.join('\n '));
  });
  it('범위 밖 질문은 지원 범위를 함께 안내한다', () => {
    const a = answerQuestion(c, '다음 달 주가 전망 알려줘');
    expect(a.intent).toBe('refuse');
    expect(a.supported?.length).toBeGreaterThan(3);
    expect(answerQuestion(c, '아무 말이나').intent).toBe('unknown');
  });
  it('라인 정지 답은 MES의 13:50 설비 고장을 말하고 설비 효율로 잇는다', () => {
    const a = answerQuestion(c, '라인이 왜 멈췄어?');
    expect(a.paras[0]).toContain('13:50');
    expect(a.paras[0]).toContain('설비 고장');
    expect(a.links[0].to).toBe('DMO-080');
  });
  it('냉각롤 온도는 미수신으로 답하고 0으로 보이지 않는다', () => {
    const a = answerQuestion(c, 'CAL1.CR01.CENTER.TEMP.PV 태그 정보');
    expect(a.paras.join(' ')).toContain('미수신');
    expect(a.table?.rows.find((r) => r[0] === '지금')?.[1]).toBe('미수신');
    expect(a.links[0]).toMatchObject({ to: 'DMO-010', params: { area: 'CAL1', eq: 'CR01' } });
    const g = answerQuestion(c, '데이터가 안 들어오는 태그 있어?');
    expect(g.table?.rows[0][0]).toBe('CAL1.CR01.CENTER.TEMP.PV');
    expect(g.table?.rows[0][3]).toBe('14:05');
  });
  it('로트는 로트 추적, 품질은 품질 요인 분석, 에너지는 에너지 분석으로 잇는다', () => {
    expect(answerQuestion(c, '로트 CAL1-260930-02 이력').links[0]).toMatchObject({ to: 'DMO-040', params: { lot: 'CAL1-260930-02' } });
    expect(answerQuestion(c, '로트 CAL1-990101-01 이력').paras[0]).toContain('없습니다');
    const q = answerQuestion(c, '두께 불량의 원인은 뭐야?');
    expect(q.links[0]).toMatchObject({ to: 'DMO-050', params: { target: 'pThk', feat: 'crRet' } });
    expect(answerQuestion(c, '전력 피크 언제였어').links[0].to).toBe('DMO-070');
    expect(answerQuestion(c, 'OEE 알려줘').links[0].to).toBe('DMO-080');
  });
  it('설비 이름으로 물으면 그 설비의 지금 상태를 답한다', () => {
    const a = answerQuestion(c, 'CaCO3 계량기 B 어때?');
    expect(a.intent).toBe('weigh');
    const w = answerQuestion(c, '워밍롤 상태');
    expect(w.intent).toBe('equipment');
    expect(w.paras[1]).toContain('주의');
    expect(answerQuestion(c, '지금 라인 상태는 어때?')).toEqual(answerQuestion(c, '지금 라인 상태는 어때?'));
  });
});
