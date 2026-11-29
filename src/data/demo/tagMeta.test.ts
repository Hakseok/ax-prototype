// Tag metadata setup (D-83): upload checks, automatic assignment and the people's change log.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  EMPTY_RECORD, addDictionary, applyChanges, autoAssign, exportCsv, historyLookup, parseCsv, parseName, dictionaryOf, reviewState, sampleCsv, setReview,
  statsOf, tagIssues, undoLast, unknownTokens, validateUpload, withEdits, type StatsLookup, type TagListSample, type TagMeta
} from './tagMeta';

const MOCK = path.resolve(__dirname, '../../../public/mock');
const read = (p: string) => JSON.parse(fs.readFileSync(path.join(MOCK, p), 'utf8'));
let sample: TagListSample;
let lookup: StatsLookup;
let tags: TagMeta[];
const tag = (name: string) => tags.find((t) => t.name === name)!;

beforeAll(() => {
  sample = read('demo/tag-list-sample.json');
  lookup = historyLookup(sample, { minute: read('demo/tags-minute.json'), energy: read('demo/cal1-energy-15m.json') });
  const up = validateUpload(sampleCsv(sample), sample.fileName);
  tags = autoAssign(up.rows, [], lookup).tags;
});

describe('자료 올리기 검사', () => {
  it('샘플 CSV의 중복 행과 숫자 오류 행을 빼고 경고를 남긴다', () => {
    const up = validateUpload(sampleCsv(sample), 'x.csv');
    expect(up.total).toBe(sample.rows.length);
    expect(up.excluded).toBe(2);
    expect(up.msgs.some((m) => m.lv === 'err' && m.msg.includes("span 'n/a'"))).toBe(true);
    expect(up.msgs.some((m) => m.lv === 'warn' && m.msg.includes('중복'))).toBe(true);
    expect(up.msgs.some((m) => m.lv === 'warn' && m.msg.includes("'Double'"))).toBe(true);
  });
  it('필수 열이 없으면 파일 전체를 받지 않는다', () => {
    expect(validateUpload('name,unit\nA,kg', 'x.csv').fatal).toContain('tag_name');
    expect(validateUpload('', 'x.csv').fatal).toBe('빈 파일입니다.');
  });
  it('따옴표와 쉼표가 든 CSV를 읽는다', () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi"""\n')).toEqual([['a', 'b'], ['x, y', 'say "hi"']]);
  });
});

describe('자동 지정', () => {
  it('구분자·대소문자·약어가 달라도 같은 설비와 신호로 해석한다', () => {
    const d = dictionaryOf();
    expect(parseName('CAL1-WR01-RR-TMP-PV', d)).toMatchObject({ area: 'CAL1', equipment: 'WR01', component: 'REAR', prop: 'TEMP', role: 'PV', unk: [] });
    expect(parseName('cal1.cl01.roll4.temp.pv', d)).toMatchObject({ equipment: 'CL01', component: 'ROLL4' });
    expect(parseName('WR1_REAR_TEMP_SV', d)).toMatchObject({ equipment: 'WR01', role: 'SV', normalised: ['WR1 → WR01'] });
    expect(parseName('BNB_TEMP_PV', d).unk).toEqual(['BNB']);
  });
  it('공정 계층으로 구역을 채우고 출처가 같으면 신뢰도가 오른다', () => {
    const t = tag('CAL1-WR01-RR-TMP-PV');
    expect(t.f.area).toMatchObject({ v: 'CAL1' });
    expect(t.f.area!.conf).toBeGreaterThan(0.9);
    expect(t.f.unit).toMatchObject({ v: 'Cel', src: 'hist' });
    expect(t.f.paired_tag?.v).toBe('WR1_REAR_TEMP_SV');
    expect(t.f.criticality?.v).toBe('A');
  });
  it('모르는 조각 BNB는 설명의 설비 이름으로 반바리를 제안한다', () => {
    const u = unknownTokens(tags).find((x) => x.tk === 'BNB')!;
    expect(u.sug).toMatchObject({ kind: 'equip', v: 'BB01' });
    const again = autoAssign(validateUpload(sampleCsv(sample), 'x').rows, [{ tk: 'BNB', kind: 'equip', v: 'BB01' }], lookup).tags;
    expect(again.find((t) => t.name === 'BNB_TEMP_PV')!.parsed.unk).toEqual([]);
  });
  it('이력이 없는 태그는 운영 상태가 충돌하고, 범위를 넘은 값은 경고한다', () => {
    const cw = tag('CAL1_CR01_CW_TEMP_PV');
    expect(cw.f.lifecycle?.alt?.[0].v).toBe('INACTIVE');
    expect(reviewState(tagIssues(cw, new Set(tags.map((t) => t.name))), false)).toBe('오류');
    const ca = tag('CMP1-CA02-WT-PV');
    expect(tagIssues(ca, new Set()).some((i) => i.msg.includes('범위 상한 320'))).toBe(true);
    const cool = tag('CAL1-CR01-CTR-TMP-PV');
    expect(cool.stats?.missingFrom).not.toBeNull();
    expect(tagIssues(cool, new Set()).some((i) => i.msg.includes('미수신'))).toBe(true);
  });
  it('미수신 값은 통계에서 0으로 세지 않는다', () => {
    const s = statsOf([1, 2, null, null]);
    expect(s.got).toBe(2);
    expect(s.min).toBe(1);
    expect(s.missingFrom).toBe(2);
  });
});

describe('사람의 수정과 되돌리기', () => {
  it('수정·확정·되돌리기가 기록대로 움직인다', () => {
    const name = 'AI_0417';
    let rec = applyChanges(EMPTY_RECORD, tags, [[name, 'equipment', 'CL01'], [name, 'measured_property', 'VIB']], '진동 태그 지정', 'u', 't');
    const view = withEdits(tags, rec);
    const t = view.find((x) => x.name === name)!;
    expect(t.f.equipment).toMatchObject({ v: 'CL01', src: 'user' });
    expect(t.f.area?.v).toBe('CAL1');
    const r = setReview(rec, [name], true, new Set(), 'u', 't');
    expect(r.done).toBe(1);
    rec = applyChanges(r.rec, view, [[name, 'component', 'DRIVE']], '부품', 'u', 't');
    expect(rec.review[name]).toBeUndefined();
    rec = undoLast(rec);
    expect(rec.review[name]).toBe(true);
    rec = undoLast(undoLast(rec));
    expect(rec).toMatchObject({ edits: {}, review: {}, log: [] });
    expect(addDictionary(EMPTY_RECORD, { tk: 'bnb', kind: 'equip', v: 'BB01' }).dict[0].tk).toBe('BNB');
  });
  it('오류가 있는 태그는 확정하지 않고, 내보내기는 기본으로 확정만 낸다', () => {
    const r = setReview(EMPTY_RECORD, ['A', 'B'], true, new Set(['B']), 'u', 't');
    expect(r).toMatchObject({ done: 1, skipped: 1 });
    const csv = exportCsv(tags, r.rec.review, false);
    expect(csv.split('\r\n')).toHaveLength(1);
    expect(exportCsv(tags, {}, true).split('\r\n')).toHaveLength(tags.length + 1);
  });
});
