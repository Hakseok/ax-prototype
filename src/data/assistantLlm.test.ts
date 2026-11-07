// Tools and the answer checker of the local-model assistant (D-78). The model itself is not called.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { setJsonReader } from './reader';
import { TOOL_DEFINITIONS, runTool, type ToolContext } from './assistantTools';
import { checkAnswer } from './assistantLlm';
import { METRICS, displayValue, metric } from './metrics/catalog';
import { periodOf } from './period';

const MOCK = path.resolve(__dirname, '../../public/mock');
const ALL: ToolContext = { allowedSites: ['ASN', 'GMH', 'DGU', 'HWS'], selectedSites: ['ASN', 'GMH', 'DGU', 'HWS'] };
const ASN_ONLY: ToolContext = { allowedSites: ['ASN'], selectedSites: ['ASN'] };

beforeAll(() => {
  setJsonReader(async (p) => JSON.parse(fs.readFileSync(path.join(MOCK, p), 'utf8')));
});

describe('도우미 도구', () => {
  it('모든 도구가 전사 범위에서 결과를 낸다', async () => {
    for (const d of TOOL_DEFINITIONS) {
      const name = d.function.name;
      const args = name === 'get_metric' || name === 'explain_kpi' ? { metric: 'oee' } : name === 'rank_lines' ? { metric: 'oee', order: 'low' } : {};
      const r = await runTool(name, args, ALL);
      expect(r.ok, `${name}: ${JSON.stringify(r.data)}`).toBe(true);
      expect(r.title).not.toBe('');
    }
  }, 120_000);

  it('지표 값은 화면과 같은 계산 함수 값이다', async () => {
    const r = await runTool('get_metric', { metric: 'oee', site: '아산공장', period: 'thisMonth' }, ALL);
    const p = periodOf('thisMonth');
    const v = await metric('oee', { siteIds: ['ASN'], from: p.from, to: p.to });
    expect(r.data.value).toBe(`${displayValue('oee', v)!.toLocaleString('ko-KR')} ${METRICS.oee.unit}`);
    expect(r.data.sites).toBe('아산공장');
  });

  it('조회 범위 밖 사업장은 다른 사업장으로 바꾸지 않고 거절한다', async () => {
    const r = await runTool('get_metric', { metric: 'oee', site: '김해공장' }, ASN_ONLY);
    expect(r.ok).toBe(false);
    expect(r.denied).toContain('김해공장');
    const all = await runTool('equipment_health', { site: '전사' }, ASN_ONLY);
    expect(all.ok).toBe(true);
    expect(JSON.stringify(all.data)).not.toContain('김해');
  });

  it('모르는 지표·사업장은 실행하지 않는다', async () => {
    expect((await runTool('get_metric', { metric: 'revenue' }, ALL)).ok).toBe(false);
    expect((await runTool('line_status', { site: '부산공장' }, ALL)).ok).toBe(false);
    expect((await runTool('no_such_tool', {}, ALL)).ok).toBe(false);
  });

  it('지표 정의는 지표 사전에서 온다', async () => {
    const r = await runTool('explain_kpi', { metric: 'oee' }, ALL);
    expect(r.data.name).toBe('종합설비효율');
    expect(String(r.data.formula)).toContain('가용성 × 성능 × 품질');
  });
});

describe('응답 검증', () => {
  const results = [{ metric: 'OEE', value: '77.3 %', compare: { value: '78.2 %' }, sites: '4개 사업장', items: ['1,234.5 백만 원'] }];

  it('도구 결과에 있는 숫자만 쓰면 통과한다', () => {
    const c = checkAnswer('이번 달 4개 사업장 OEE는 77.3%로 전월 78.2%보다 낮습니다. 효과는 1,234.5 백만 원(시연용)입니다.', results, '이번 달 OEE는?', ALL);
    expect(c.passed).toBe(true);
    expect(c.numbers).toBe(4);
  });

  it('도구 결과에 없는 숫자가 있으면 실패한다', () => {
    const c = checkAnswer('OEE는 77.3%이고 목표 85%에 못 미칩니다.', results, '이번 달 OEE는?', ALL);
    expect(c.passed).toBe(false);
    expect(c.failures[0]).toContain('85');
  });

  it('조회 범위 밖 사업장과 단정 표현을 잡는다', () => {
    expect(checkAnswer('김해공장 OEE는 77.3%입니다.', results, '?', ASN_ONLY).failures.join()).toContain('김해공장');
    expect(checkAnswer('OEE는 77.3%로 반드시 개선됩니다.', results, '?', ALL).failures.join()).toContain('반드시');
  });

  it('금액·% 단위가 데이터와 다르면 실패한다', () => {
    const money = [{ impact: '12.4~17.7 백만 원', share: '4.1%' }];
    expect(checkAnswer('월 손실은 12.4~17.7 백만 원(시연용)이고 비중은 4.1%입니다.', money, '?', ALL).passed).toBe(true);
    expect(checkAnswer('월 손실은 12.4~17.7만 원입니다.', money, '?', ALL).failures.join()).toContain('단위');
    expect(checkAnswer('비중은 4.1%p입니다.', money, '?', ALL).failures.join()).toContain('단위');
  });

  it('질문과 현재 날짜의 숫자는 허용한다', () => {
    expect(checkAnswer('2026-09-30 기준 OEE는 77.3%입니다.', results, '9월 OEE는?', ALL).passed).toBe(true);
  });
});
