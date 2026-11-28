// Selected node of the communication monitor: what it is, its state and reason, its metrics at the
// chosen time, its 24-hour trend, its children and its recent events.
import { Link } from 'react-router-dom';
import { formatNumber } from '../../components/format';
import { StatusBadge } from '../../components/StatusBadge';
import {
  KIND_LEVEL, eventOpen, metricTrend, subtreeIds,
  type CommData, type CommEvent, type CommSnapshot, type NodeStatus
} from '../../data/commMonitor';
import { formatTime, parseTime } from '../../data/time';
import { useShellLink } from '../../shell/links';
import { StateDot, stateText } from './marks';
import { roleText } from './TopologyMap';

export interface Picked {
  kind: 'server' | 'site' | 'router' | 'line' | 'collector' | 'pc' | 'device';
  id: string;
}

interface Props {
  data: CommData;
  snap: CommSnapshot;
  picked: Picked;
  events: CommEvent[];
  onSelect: (id: string) => void;
}

const KIND_LABEL: Record<Picked['kind'], string> = { server: '본사 수집 서버', site: '사업장', router: 'WAN 라우터', line: '라인', collector: '수집 장치', pc: '수집 PC', device: '설비 통신' };
const fmt = (v: number | null, digits: number, unit: string, missing: boolean, none = '응답 없음') =>
  v === null ? (missing ? '미수신' : none) : `${formatNumber(v, digits)} ${unit}`;

function Trend({ values, label, unit }: { values: (number | null)[]; label: string; unit: string }) {
  const vals = values.filter((v): v is number => v !== null);
  if (!vals.length) return <p className="caption">{label}: 값 없음(미수신)</p>;
  const max = Math.max(...vals) * 1.15 || 1;
  const W = 300;
  const H = 56;
  const n = Math.max(1, values.length - 1);
  let d = '';
  let pen = false;
  values.forEach((v, i) => {
    if (v === null) {
      pen = false;
      return;
    }
    const x = (i / n) * W;
    const y = H - 4 - (v / max) * (H - 10);
    d += `${pen ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
    pen = true;
  });
  const gaps = values.filter((v) => v === null).length;
  return (
    <figure className="cm-trend">
      <figcaption className="cm-trend__head">
        <span>{label} · 최근 24시간(5분)</span>
        <span className="num">최대 {formatNumber(Math.max(...vals), 0)} {unit}</span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${label} 추이`}>
        <line className="cm-trend__grid" x1={0} x2={W} y1={H - 4} y2={H - 4} />
        <path className="cm-trend__line" d={d} />
      </svg>
      {gaps > 0 && <span className="caption">빈 구간 {gaps}칸 = 값 없음(0이 아님)</span>}
    </figure>
  );
}

function Status({ s }: { s: NodeStatus }) {
  return s.missing ? (
    <span className="cm-state"><StateDot status={s} /> 미수신</span>
  ) : (
    <StatusBadge level={s.level} />
  );
}

export function CommDetail({ data, snap, picked, events, onSelect }: Props) {
  const link = useShellLink();
  const t = snap.at;
  const m = data.metrics;
  const st = snap.status.get(picked.id) ?? { level: 'normal' as const, missing: false, reason: null };
  const site = snap.sites.find((s) => s.id === picked.id || s.router.id === picked.id || s.lines.some((l) => l.id === picked.id || l.collectors.some((c) => c.id === picked.id || c.pcs.some((p) => p.node.id === picked.id) || c.devices.some((d) => d.node.id === picked.id))));
  const line = site?.lines.find((l) => l.id === picked.id || l.collectors.some((c) => c.id === picked.id || c.pcs.some((p) => p.node.id === picked.id) || c.devices.some((d) => d.node.id === picked.id)));
  const col = line?.collectors.find((c) => c.id === picked.id || c.pcs.some((p) => p.node.id === picked.id) || c.devices.some((d) => d.node.id === picked.id));
  const pc = col?.pcs.find((p) => p.node.id === picked.id);
  const dev = col?.devices.find((d) => d.node.id === picked.id);
  const name =
    picked.kind === 'server' ? snap.server.node.name : picked.kind === 'site' ? site!.name : picked.kind === 'router' ? site!.router.name : picked.kind === 'line' ? line!.name : picked.kind === 'collector' ? col!.name : pc ? pc.node.name : dev!.node.name;
  const path = [site?.name, picked.kind !== 'site' && picked.kind !== 'router' ? line?.name : null, pc ? col?.name : null].filter(Boolean).join(' › ');

  const ids = picked.kind === 'server' ? null : subtreeIds(data, picked.id);
  const related = events.filter((e) => !ids || ids.has(e.nodeId) || e.siteId === picked.id || e.lineId === picked.id || (picked.kind === 'collector' && data.nodes.find((n) => n.id === e.nodeId)?.collectorId === picked.id)).slice(0, 6);
  const missingFrom = col ? data.collection.find((c) => c.collectorId === col.id)?.missingFrom : null;

  const facts: [string, string][] = [];
  let trend: { values: (number | null)[]; label: string; unit: string } | null = null;
  let children: { id: string; name: string; status: NodeStatus; meta: string }[] = [];

  if (picked.kind === 'server') {
    facts.push(['수신', snap.server.rate === null ? '미수신' : `${formatNumber(snap.server.rate, 0)} msg/s${snap.sites.length > 1 ? ` · ${snap.sites.length}개 사업장 합산` : ''}`]);
    facts.push(['사업장 연결', `${snap.server.sitesUp} / ${snap.sites.length}`]);
    facts.push(['주소', snap.server.node.ip]);
    facts.push(['발생 중 이벤트', `${events.filter((e) => eventOpen(e, t)).length}건`]);
    if (snap.sites.length === data.sites.length) trend = { values: metricTrend(m, snap.server.node.id, 'rate', t), label: '수신량', unit: 'msg/s' };
    children = snap.sites.map((s) => ({ id: s.id, name: s.name, status: s.status, meta: s.wan.up ? `WAN ${formatNumber(s.wan.latency ?? 0, 0)} ms` : 'WAN 단절' }));
  } else if (picked.kind === 'site' || picked.kind === 'router') {
    const s = site!;
    facts.push(['WAN 지연', s.wan.up ? `${formatNumber(s.wan.latency ?? 0, 0)} ms` : '단절(측정 없음)']);
    facts.push(['패킷 손실', s.wan.loss === null ? '측정 없음' : `${formatNumber(s.wan.loss, 1)} %`]);
    facts.push(['전송량', `${formatNumber(s.rate, 0)} msg/s`]);
    facts.push(['미전송 대기', `${formatNumber(s.backlog, 0)}건`]);
    facts.push(['라우터 주소', s.router.ip]);
    trend = { values: metricTrend(m, s.id, 'wan', t), label: 'WAN 지연', unit: 'ms' };
    if (picked.kind === 'site') children = s.lines.map((l) => ({ id: l.id, name: l.name, status: l.status, meta: `수집 장치 ${l.collectors.length} · 설비 ${l.collectors.reduce((a, c) => a + c.devices.length, 0)}` }));
  } else if (picked.kind === 'line') {
    const l = line!;
    facts.push(['수집 장치', `${l.collectors.length}대${l.collectors.some((c) => c.redundant) ? ' · 이중화' : ''}`]);
    facts.push(['설비', `${l.collectors.reduce((a, c) => a + c.devices.length, 0)}대`]);
    children = l.collectors.map((c) => ({ id: c.id, name: c.name, status: c.status, meta: c.redundant ? 'PC 2대' : 'PC 1대' }));
  } else if (picked.kind === 'collector') {
    const c = col!;
    facts.push(['구성', c.redundant ? 'PC 2대 Hot-Standby(발행은 Active만)' : 'PC 1대(단독)']);
    facts.push(['설비', `${c.devices.length}대`]);
    facts.push(['미수신 시작', missingFrom && parseTime(missingFrom) <= t ? formatTime(parseTime(missingFrom)) : '없음']);
    children = [
      ...c.pcs.map((p) => ({ id: p.node.id, name: p.node.name, status: p.status, meta: roleText(p.role) })),
      ...c.devices.map((d) => ({ id: d.node.id, name: d.node.name, status: d.status, meta: d.status.missing ? '미수신' : d.rtt === null ? '응답 없음' : `${formatNumber(d.rtt, 0)} ms` }))
    ];
  } else if (pc) {
    const missing = pc.status.missing;
    facts.push(['역할', missing ? '미수신' : roleText(pc.role)]);
    facts.push(['발행', pc.role === 'Standby' ? '대기(발행 안 함)' : fmt(pc.rate, 1, 'msg/s', missing)]);
    facts.push(['미전송 대기', pc.role === 'Standby' ? '-' : fmt(pc.backlog, 0, '건', missing)]);
    facts.push(['CPU', fmt(pc.cpu, 0, '%', missing)]);
    facts.push(['설정 버전', pc.configVersion]);
    facts.push(['TLS 인증서', `${pc.node.certDays}일 남음`]);
    facts.push(['주소', pc.node.ip]);
    const peer = col!.pcs.find((p) => p !== pc);
    if (peer) facts.push(['상대 PC', `${peer.node.name} · ${roleText(peer.role)}`]);
    trend = pc.role === 'Standby' ? { values: metricTrend(m, pc.node.id, 'cpu', t), label: 'CPU', unit: '%' } : { values: metricTrend(m, pc.node.id, 'backlog', t), label: '미전송 대기', unit: '건' };
  } else if (dev) {
    const missing = dev.status.missing;
    const active = col!.pcs.find((p) => p.role === 'Active' || p.role === '단독');
    facts.push(['응답 시간', fmt(dev.rtt, 1, 'ms', missing)]);
    facts.push(['평소 응답', dev.usualRtt === null ? '-' : `${formatNumber(dev.usualRtt, 1)} ms(24시간 중앙값)`]);
    facts.push(['통신 방식', dev.node.protocol ?? '-']);
    facts.push(['태그', `${formatNumber(dev.node.tags ?? 0, 0)}개`]);
    facts.push(['폴링 주기', `${formatNumber(dev.node.cycleMs ?? 0, 0)} ms`]);
    facts.push(['주소', dev.node.ip]);
    facts.push(['수집 경로', `${dev.node.name} → ${active ? active.node.name : 'Active 없음'} → ${site!.name} WAN ${site!.wan.up ? `${formatNumber(site!.wan.latency ?? 0, 0)} ms` : '단절'} → 본사 브로커`]);
    trend = { values: metricTrend(m, dev.node.id, 'rtt', t), label: '응답 시간', unit: 'ms' };
  }

  return (
    <div className="cm-detail">
      <div className="cm-detail__head">
        <span className="caption">{KIND_LABEL[picked.kind]}</span>
        <h3 className="cm-detail__title">{name}</h3>
        {path && <span className="caption">{path}</span>}
        <div className="cm-detail__state">
          <Status s={st} />
          {st.reason && <span>{st.reason.title}</span>}
        </div>
        {st.reason && <p className="cm-detail__reason">{st.reason.detail} · {formatTime(parseTime(st.reason.at))}부터</p>}
        {st.missing && <p className="cm-detail__reason">수집 장치가 중단되어 이 노드의 값은 0이 아니라 미수신으로 표시합니다.</p>}
      </div>
      <dl className="facts">
        {facts.map(([k, v]) => (
          <div key={k} className="cm-fact">
            <dt>{k}</dt>
            <dd className="num">{v}</dd>
          </div>
        ))}
      </dl>
      {trend && <Trend {...trend} />}
      {children.length > 0 && (
        <section>
          <h4 className="cm-detail__h">하위 항목 {children.length}</h4>
          <ul className="cm-children">
            {children.map((c) => (
              <li key={c.id}>
                <button type="button" className="cm-child" onClick={() => onSelect(c.id)}>
                  <StateDot status={c.status} />
                  <span className="cm-child__name">{c.name}</span>
                  <span className="caption num">{c.meta}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section>
        <h4 className="cm-detail__h">최근 이벤트</h4>
        {related.length ? (
          <ul className="cm-events">
            {related.map((e) => (
              <li key={e.id}>
                <StatusBadge level={KIND_LEVEL[e.kind]} />
                <span className="num caption">{formatTime(parseTime(e.at))}{eventOpen(e, t) ? ' · 발생 중' : ''}</span>
                <span>{e.title}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="caption">이 시각까지 이벤트가 없습니다.</p>
        )}
      </section>
      <p className="caption">
        상태 {stateText(st)} · 통신 지표는 수집 PC가 본사로 보내는 자체 지표(가상, 5분 값)입니다.{' '}
        <Link to={link('SET-100')}>수집기 구성도</Link>
        {line && <> · <Link to={link('OPS-030', { site: line.siteId })}>라인 모니터링</Link></>}
      </p>
    </div>
  );
}
