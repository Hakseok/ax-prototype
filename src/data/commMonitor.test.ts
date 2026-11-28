// Equipment communication monitor data and rules (SET-090, D-84).
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { setJsonReader } from './reader';
import { KIND_LEVEL, commFacts, commSnapshot, commTimes, eventsUntil, loadComm, metricAt, type CommData } from './commMonitor';
import { NOW, parseTime } from './time';

const MOCK = path.resolve(__dirname, '../../public/mock');
const ALL = ['ASN', 'GMH', 'DGU', 'HWS'];
let d: CommData;
const t = (s: string) => parseTime(s);

beforeAll(async () => {
  setJsonReader(async (p) => JSON.parse(fs.readFileSync(path.join(MOCK, p), 'utf8')));
  d = await loadComm();
});

describe('설비 통신 관제', () => {
  it('노드는 기존 수집기·설비와 같고 24시간 5분 값이 현재에서 끝난다', () => {
    const devices = d.nodes.filter((n) => n.type === 'device');
    expect(devices).toHaveLength(d.collectors.reduce((a, c) => a + c.equipmentIds.length, 0));
    for (const c of d.collectors) expect(d.nodes.some((n) => n.type === 'pc' && n.collectorId === c.id), c.id).toBe(true);
    const times = commTimes(d.metrics);
    expect(times).toHaveLength(24 * 12 + 1);
    expect(times[times.length - 1]).toBe(NOW);
    for (const n of devices) expect(d.metrics.series[`${n.id}|rtt`], n.id).toHaveLength(d.metrics.slots);
  });

  it('원래 5단계를 4단계로 대응한다', () => {
    expect(KIND_LEVEL).toEqual({ 장애: 'critical', 중단: 'critical', 지연: 'warning', 경고: 'warning', 정보: 'info' });
  });

  it('수집 장치 2 중단은 14:05부터 미수신이고 0으로 보이지 않는다', () => {
    const col = d.collection.find((c) => c.missingFrom)!;
    expect(col.collectorId).toBe('COL-DGU-MC2-2');
    const ids = d.collectors.find((c) => c.id === col.collectorId)!.equipmentIds;
    for (const id of ids) {
      expect(metricAt(d.metrics, id, 'rtt', t('2026-09-30T14:00'))).not.toBeNull();
      expect(metricAt(d.metrics, id, 'rtt', t('2026-09-30T14:05'))).toBeNull();
    }
    const before = commSnapshot(d, t('2026-09-30T14:00'), ['DGU']);
    const now = commSnapshot(d, NOW, ['DGU']);
    expect(before.status.get('COL-DGU-MC2-2')!.missing).toBe(false);
    expect(now.status.get('COL-DGU-MC2-2')).toMatchObject({ missing: true, level: 'critical' });
    for (const id of ids) expect(now.status.get(id)!.missing).toBe(true);
    expect(now.counts.missing).toBe(ids.length);
    expect(now.counts.critical).toBe(1);
    expect(now.status.get('DGU')!.level).toBe('critical');
  });

  it('이중화 수집 PC는 급정지 뒤 대기 PC가 이어받는다', () => {
    const pcs = (at: string) => commSnapshot(d, t(at), ['GMH']).sites[0].lines.find((l) => l.id === 'GMH-PT1')!.collectors[0].pcs.map((p) => p.role);
    expect(pcs('2026-09-30T03:00')).toEqual(['Active', 'Standby']);
    expect(pcs('2026-09-30T03:20')).toEqual(['중단', 'Active']);
    expect(pcs('2026-09-30T04:00')).toEqual(['Standby', 'Active']);
    expect(commSnapshot(d, t('2026-09-30T03:20'), ['GMH']).status.get('PC-GMH-PT1-A')!.level).toBe('critical');
  });

  it('WAN 단절 동안 지연 값이 없고 스풀이 쌓였다가 복구 뒤 비워진다', () => {
    const cut = commSnapshot(d, t('2026-09-29T22:45'), ['ASN']).sites[0];
    expect(cut.wan.up).toBe(false);
    expect(cut.wan.status.level).toBe('critical');
    expect(cut.backlog).toBeGreaterThan(0);
    const later = commSnapshot(d, t('2026-09-29T23:30'), ['ASN']).sites[0];
    expect(later.wan.up).toBe(true);
    expect(later.backlog).toBeLessThan(cut.backlog / 10);
  });

  it('사업장 선택은 그 사업장 노드만 보이고 이벤트도 그 사업장만이다', () => {
    const all = commSnapshot(d, NOW, ALL);
    const one = commSnapshot(d, NOW, ['HWS']);
    expect(all.sites.map((s) => s.id)).toEqual(ALL);
    expect(one.sites.map((s) => s.id)).toEqual(['HWS']);
    expect(one.totals.devices).toBe(d.nodes.filter((n) => n.type === 'device' && n.siteId === 'HWS').length);
    expect(eventsUntil(d, NOW, ['HWS']).every((e) => e.siteId === 'HWS')).toBe(true);
    expect(all.counts.critical + all.counts.warning + all.counts.info + all.counts.normal + all.counts.missing).toBe(all.totals.sites + all.totals.pcs + all.totals.devices);
  });

  it('구성도 문서의 수집 장치 수는 데이터에서 센다', () => {
    expect(commFacts(d)).toEqual({ collectors: 16, redundant: 3, single: 13 });
  });

  it('설정 배포 뒤 버전이 오른다', () => {
    const v = (at: string) => commSnapshot(d, t(at), ['HWS']).sites[0].lines.find((l) => l.id === 'HWS-AS2')!.collectors[0].pcs[0].configVersion;
    expect(v('2026-09-30T09:55')).toBe('v37');
    expect(v('2026-09-30T10:00')).toBe('v38');
  });
});
