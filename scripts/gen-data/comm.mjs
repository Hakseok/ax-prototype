// Equipment communication (SET-090, D-84): the communication nodes behind the existing collectors
// (collector PCs, equipment endpoints, site WAN routers, the head-office server), 5-minute
// communication metrics for the last 24 hours up to "now", and the communication event log.
// Consistent with events/collection.json: COL-DGU-MC2-2 stops at 14:05, so its PC and its four
// machines have no value from that slot on (미수신, never 0). Fixed seed, no clock.
import { DAY, MIN, NOW, iso, parse, round, stream, write } from './lib.mjs';

const STEP = 5;
const FROM = NOW - DAY;
const SLOTS = DAY / (STEP * MIN) + 1;
const SCALE = 10;
const at = (s) => parse(s);
const slotOf = (t) => Math.round((t - FROM) / (STEP * MIN));

// Generic protocol names only (no vendor or product names).
const PROTOCOL = {
  프레스: 'PLC 전용 프로토콜', '용접 로봇': 'PLC 전용 프로토콜', '도장 설비': 'PLC 전용 프로토콜', 건조로: 'PLC 전용 프로토콜',
  사출기: 'OPC UA', 공작기계: 'OPC UA', '검사 장비': 'OPC UA',
  '유틸리티 설비': 'Modbus TCP', '공기 압축기': 'Modbus TCP', 체결기: 'Modbus TCP',
  '물류 장비': 'MQTT'
};
const RTT_BASE = { 'PLC 전용 프로토콜': 12, 'OPC UA': 30, 'Modbus TCP': 22, MQTT: 8 };
const TAGS = { 프레스: 420, '용접 로봇': 180, '도장 설비': 300, 건조로: 120, 사출기: 260, 공작기계: 140, '검사 장비': 200, '유틸리티 설비': 64, '공기 압축기': 48, 체결기: 96, '물류 장비': 80 };
const CYCLE = { '유틸리티 설비': 5000, '공기 압축기': 5000 };
// Redundant (hot-standby) collectors: lines where one stop costs the most (press, the painting
// bottleneck, sequenced assembly). The others run one PC.
const REDUNDANT = new Set(['COL-ASN-PR1', 'COL-GMH-PT1', 'COL-HWS-AS1']);

export function buildComm(master) {
  const r = stream('comm');
  const siteNo = new Map(master.sites.map((s, i) => [s.id, i + 1]));
  const lineIds = [...new Set(master.collectors.map((c) => c.lineId))];
  const lineNo = new Map();
  for (const s of master.sites) lineIds.filter((l) => l.startsWith(`${s.id}-`)).forEach((l, i) => lineNo.set(l, i + 1));
  const eqById = new Map(master.equipment.map((e) => [e.id, e]));

  // ---- nodes (keys in the order of the comm_node table) ----
  const nodes = [{ id: 'SRV-HQ', type: 'server', name: '본사 수집 서버', ip: '10.0.10.21' }];
  for (const s of master.sites) nodes.push({ id: `WAN-${s.id}`, type: 'router', siteId: s.id, name: `${s.name} WAN 라우터`, ip: `10.${siteNo.get(s.id)}.0.1` });
  const pcs = [];
  const devices = [];
  for (const c of master.collectors) {
    const net = `10.${siteNo.get(c.siteId)}.${lineNo.get(c.lineId)}`;
    const host = c.id.endsWith('-2') ? 7 : 5;
    const pair = REDUNDANT.has(c.id) ? ['A', 'B'] : [null];
    pair.forEach((p, i) => {
      const pc = {
        id: `PC-${c.id.slice(4)}${p ? `-${p}` : ''}`, type: 'pc', siteId: c.siteId, lineId: c.lineId, collectorId: c.id,
        name: p ? `수집 PC ${p}` : '수집 PC', ip: `${net}.${host + i}`, role: p ? (i === 0 ? 'Active' : 'Standby') : '단독',
        configVersion: 'v37', certDays: c.id === 'COL-GMH-UTL' ? 22 : r.int(120, 330)
      };
      pcs.push(pc);
      nodes.push(pc);
    });
    c.equipmentIds.forEach((id, i) => {
      const e = eqById.get(id);
      const protocol = PROTOCOL[e.type] ?? 'Modbus TCP';
      const d = {
        id, type: 'device', siteId: c.siteId, lineId: c.lineId, collectorId: c.id, name: e.name, ip: `${net}.${(c.id.endsWith('-2') ? 41 : 11) + i}`,
        protocol, tags: TAGS[e.type] ?? 64, cycleMs: CYCLE[e.type] ?? 1000
      };
      devices.push(d);
      nodes.push(d);
    });
  }

  // ---- events (scripted; times are minutes, keys in the order of the comm_event table) ----
  const raw = [
    ['2026-09-29T22:40', '2026-09-29T22:47', 'ASN', null, 'WAN-ASN', '장애', 'WAN 단절', '본사 브로커와 연결이 끊김. 수집 PC는 스풀에 계속 기록', null],
    ['2026-09-29T22:47', null, 'ASN', null, 'WAN-ASN', '정보', 'MQTT 재연결', '수집 PC 5대 재연결 · NBIRTH 후 미전송 값을 지연 전송으로 보냄(원래 시각 유지)', null],
    ['2026-09-30T00:00', null, 'GMH', 'GMH-UTL', 'PC-GMH-UTL', '경고', 'TLS 인증서 만료 임박', '브로커 TLS 인증서가 22일 뒤 만료됨(30일 전부터 경고)', 22],
    ['2026-09-30T03:12', '2026-09-30T03:40', 'GMH', 'GMH-PT1', 'PC-GMH-PT1-A', '장애', '수집 PC 응답 없음', '수집 PC A heartbeat 끊김 · 브로커가 종료 메시지(NDEATH) 발행', null],
    ['2026-09-30T03:12', null, 'GMH', 'GMH-PT1', 'PC-GMH-PT1-B', '정보', '역할 전환', '수집 PC B Standby → Active(PC 간 연결 단절과 브로커 종료 확인 후 승격) · 링버퍼로 공백 보충', null],
    ['2026-09-30T03:40', null, 'GMH', 'GMH-PT1', 'PC-GMH-PT1-A', '정보', '재기동 완료', '수집 PC A 재기동 · Standby로 대기(현재 Active는 B 유지)', null],
    ['2026-09-30T05:30', '2026-09-30T05:35', 'DGU', 'DGU-MC1', 'DGU-MC1-M09', '장애', '설비 응답 없음', '타임아웃 3회 · 태그 전체 Bad로 1회 기록(이전 값 반복 없음)', null],
    ['2026-09-30T07:05', '2026-09-30T07:10', 'ASN', 'ASN-PR1', 'PC-ASN-PR1-B', '경고', 'CPU 사용률 높음', 'Standby PC CPU 88 %가 5분 이상 지속', 88],
    ['2026-09-30T09:20', '2026-09-30T09:50', 'DGU', null, 'WAN-DGU', '지연', 'WAN 지연', 'WAN 왕복 지연 310 ms · 손실 2.4 % · 미전송 값이 스풀에 쌓임', 310],
    ['2026-09-30T10:00', null, 'HWS', 'HWS-AS2', 'PC-HWS-AS2', '정보', '설정 배포', '설정 v38 배포 완료 · 태그 12개 추가(단독 PC라 교체 순간을 Bad로 기록)', 38],
    ['2026-09-30T11:10', '2026-09-30T11:35', 'ASN', 'ASN-WD1', 'ASN-WD1-M07', '경고', '응답 지연', '응답 시간이 평소의 5배(평소 약 12 ms)', 60],
    ['2026-09-30T12:30', '2026-09-30T12:50', 'GMH', 'GMH-IM2', 'GMH-IM2-M04', '경고', '패킷 손실', '연결 확인 패킷 손실 18 %', 18],
    ['2026-09-30T13:20', null, 'HWS', 'HWS-AS1', 'HWS-AS1-M05', '경고', 'Bad 태그', 'Bad 태그 3개(주소·권한 확인 필요)', 3],
    ['2026-09-30T14:05', null, 'DGU', 'DGU-MC2', 'PC-DGU-MC2-2', '중단', '수집 장치 통신 중단', '하우징 가공 2라인 수집 장치 2 응답 없음 · 설비 4대 미수신', null]
  ];
  const events = raw.map(([from, to, siteId, lineId, nodeId, kind, title, detail, value], i) => {
    const e = { id: `CEV-${String(i + 1).padStart(4, '0')}`, at: from, endAt: to, siteId, lineId, nodeId, kind, title, detail, value };
    for (const k of ['lineId', 'value']) if (e[k] === null) delete e[k];
    return e;
  });

  // ---- 5-minute metrics ----
  const within = (t, a, b) => t >= at(a) && (b === null || t < at(b));
  const series = {};
  const put = (key, fn) => {
    const v = new Array(SLOTS);
    for (let i = 0; i < SLOTS; i++) {
      const x = fn(FROM + i * STEP * MIN, i);
      v[i] = x === null ? null : Math.round(x * SCALE);
    }
    series[key] = v;
  };
  const stopped = (collectorId, t) => collectorId === 'COL-DGU-MC2-2' && t >= at('2026-09-30T14:05');
  const wanDown = (site, t) => site === 'ASN' && within(t, '2026-09-29T22:40', '2026-09-29T22:47');

  // Site WAN: latency (ms) and loss (%); a cut has no measurement.
  for (const s of master.sites) {
    const base = 18 + siteNo.get(s.id) * 4;
    const ph = r.uniform(0, 6.28);
    put(`${s.id}|wan`, (t, i) => (wanDown(s.id, t) ? null : s.id === 'DGU' && within(t, '2026-09-30T09:20', '2026-09-30T09:50') ? 310 + Math.sin(i) * 18 : base + Math.sin(i / 7 + ph) * 3 + r.uniform(-1.5, 1.5)));
    put(`${s.id}|loss`, (t) => (wanDown(s.id, t) ? null : s.id === 'DGU' && within(t, '2026-09-30T09:20', '2026-09-30T09:50') ? 2.4 : 0));
  }

  // Equipment response time (ms). The collector stop leaves the slots empty.
  const rttOf = new Map();
  for (const d of devices) {
    const base = RTT_BASE[d.protocol] * r.uniform(0.85, 1.2);
    const ph = r.uniform(0, 6.28);
    const fn = (t, i) => {
      if (stopped(d.collectorId, t)) return null;
      if (d.id === 'DGU-MC1-M09' && within(t, '2026-09-30T05:30', '2026-09-30T05:35')) return null;
      let v = base * (1 + Math.sin(i / 5 + ph) * 0.08) * r.uniform(0.9, 1.12);
      if (d.id === 'ASN-WD1-M07' && within(t, '2026-09-30T11:10', '2026-09-30T11:35')) v = base * 5 * r.uniform(0.95, 1.05);
      if (d.id === 'GMH-IM2-M04' && within(t, '2026-09-30T12:30', '2026-09-30T12:50')) v = base * 2.2 * r.uniform(0.8, 1.3);
      return round(v, 1);
    };
    put(`${d.id}|rtt`, fn);
    rttOf.set(d.id, base);
  }

  // Collector PCs: publish rate (msg/s), unsent backlog (messages) and CPU (%).
  const devsOf = (cid) => devices.filter((d) => d.collectorId === cid);
  const roleAt = (pc, t) => {
    if (pc.collectorId !== 'COL-GMH-PT1') return pc.role;
    if (t < at('2026-09-30T03:12')) return pc.role;
    if (pc.id.endsWith('-A')) return t < at('2026-09-30T03:40') ? '중단' : 'Standby';
    return 'Active';
  };
  const backlog = new Map();
  for (const pc of pcs) {
    const devs = devsOf(pc.collectorId);
    const base = devs.reduce((a, d) => a + (d.tags * 1000) / d.cycleMs, 0) * 0.06;
    const cpu0 = r.uniform(14, 30);
    const rate = [];
    const spool = [];
    const cpu = [];
    let b = 0;
    for (let i = 0; i < SLOTS; i++) {
      const t = FROM + i * STEP * MIN;
      const role = roleAt(pc, t);
      if (stopped(pc.collectorId, t) || role === '중단') {
        rate.push(null); spool.push(null); cpu.push(null);
        continue;
      }
      const publishing = role !== 'Standby';
      const cut = wanDown(pc.siteId, t);
      const slow = pc.siteId === 'DGU' && within(t, '2026-09-30T09:20', '2026-09-30T09:50');
      let out = 0;
      if (!publishing) b = 0;
      else if (cut) b += Math.round(base * STEP * 60 * r.uniform(0.9, 1.1));
      else if (slow) b += Math.round(base * STEP * 60 * 0.04 * r.uniform(0.8, 1.2));
      else if (b > 0) {
        out = Math.min(b, Math.round(base * STEP * 60 * 0.6));
        b -= out;
      } else b = r.int(0, 12);
      rate.push(publishing && !cut ? round(base * r.uniform(0.9, 1.1) * (slow ? 0.96 : 1) + out / (STEP * 60), 1) : 0);
      spool.push(b);
      let c = cpu0 + Math.sin(i / 9) * 3 + r.uniform(-2, 2);
      if (pc.id === 'PC-ASN-PR1-B' && within(t, '2026-09-30T07:05', '2026-09-30T07:10')) c = 88;
      cpu.push(round(c, 1));
    }
    const toSeries = (a) => a.map((x) => (x === null ? null : Math.round(x * SCALE)));
    series[`${pc.id}|rate`] = toSeries(rate);
    series[`${pc.id}|backlog`] = toSeries(spool);
    series[`${pc.id}|cpu`] = toSeries(cpu);
    backlog.set(pc.id, spool);
  }
  // Head-office server: received messages per second = what the PCs published.
  series['SRV-HQ|rate'] = Array.from({ length: SLOTS }, (_, i) => pcs.reduce((a, pc) => a + (series[`${pc.id}|rate`][i] ?? 0), 0));

  write('master/comm-nodes.json', nodes);
  write('events/comm-events.json', events);
  write('events/comm-metrics.json', { scope: 'comm', from: iso(FROM), stepMin: STEP, slots: SLOTS, scale: SCALE, series });
  return { nodes: nodes.length, events: events.length, series: Object.keys(series).length, slot: slotOf(NOW) };
}
