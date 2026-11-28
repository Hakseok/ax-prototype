// SVG topology of the communication monitor with semantic zoom: 전체 (site summaries), 사업장
// (every node with its name and role), 상세 (metrics on each node). Status shows only as marks
// (shape + color); boxes and links stay neutral, a broken or delayed WAN link is dashed and labeled.
import type { ReactNode } from 'react';
import { formatNumber } from '../../components/format';
import { statusLabel } from '../../config';
import type { CollectorView, CommSnapshot, DeviceView, NodeStatus, PcView, SiteView } from '../../data/commMonitor';
import type { ColumnBox, Rect, TopologyLayout } from './layout';
import { SvgMark } from './marks';

export type Lod = 1 | 2 | 3;

interface MapProps {
  snap: CommSnapshot;
  layout: TopologyLayout;
  lod: Lod;
  selected: string | null;
  onSelect: (id: string) => void;
  onFocus: (id: string) => void;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const ms = (v: number | null) => (v === null ? null : `${formatNumber(v, v < 10 ? 1 : 0)} ms`);
export const roleText = (r: string) => (r === 'Active' ? 'Active · 발행' : r === 'Standby' ? 'Standby · 대기' : r === '단독' ? '단독 · 발행' : '중단');

export const issueText = (counts: Record<string, number>): string => {
  const parts = (['critical', 'warning'] as const).filter((k) => counts[k]).map((k) => `${statusLabel(k)} ${counts[k]}`);
  if (counts.missing) parts.push(`미수신 ${counts.missing}`);
  return parts.length ? parts.join(' · ') : '이상 없음';
};

/** Counts of the nodes under a site (router, PCs, machines) by state. */
export const siteCounts = (s: SiteView): Record<string, number> => {
  const c: Record<string, number> = { critical: 0, warning: 0, info: 0, normal: 0, missing: 0 };
  const add = (st: NodeStatus) => (st.missing && st.level === 'normal' ? c.missing++ : c[st.level]++);
  add(s.wan.status);
  for (const l of s.lines) for (const col of l.collectors) [...col.pcs, ...col.devices].forEach((n) => add(n.status));
  return c;
};

function NodeGroup({ id, rect, status, selected, onSelect, className = '', children, title }: { id: string; rect: Rect; status: NodeStatus; selected: boolean; onSelect: (id: string) => void; className?: string; children?: ReactNode; title: string }) {
  return (
    <g
      className={`cm-node ${className}${selected ? ' cm-node--selected' : ''}`}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(id);
      }}
      role="button"
      aria-label={title}
    >
      <title>{title}</title>
      <rect className={`cm-box${status.missing ? ' cm-box--missing' : ''}`} x={rect.x} y={rect.y} width={rect.w} height={rect.h} rx={7} />
      {status.missing && <rect className="cm-hatch" x={rect.x} y={rect.y} width={rect.w} height={rect.h} rx={7} />}
      {children}
    </g>
  );
}

function Pc({ pc, box, lod, selected, onSelect }: { pc: PcView; box: Rect; lod: Lod; selected: boolean; onSelect: (id: string) => void }) {
  const metric = pc.status.missing ? '미수신' : pc.role === '중단' ? '응답 없음' : pc.role === 'Standby' ? `CPU ${formatNumber(pc.cpu ?? 0, 0)} % · 링버퍼` : `${formatNumber(pc.rate ?? 0, 0)} msg/s · ${formatNumber(pc.backlog ?? 0, 0)}건`;
  return (
    <NodeGroup id={pc.node.id} rect={box} status={pc.status} selected={selected} onSelect={onSelect} title={`${pc.node.name} · ${roleText(pc.role)}`}>
      {lod === 2 && (
        <text className={`cm-t-role-lg cm-t-role--${pc.role === 'Standby' ? 'standby' : pc.role === '중단' ? 'down' : 'active'}`} x={box.x + 10} y={box.y + 38}>{pc.status.missing ? '미수신' : pc.role}</text>
      )}
      {lod === 3 && (
        <>
          <text className="cm-t-name" x={box.x + 10} y={box.y + 20}>{pc.node.name}</text>
          <text className={`cm-t-role cm-t-role--${pc.role === 'Standby' ? 'standby' : pc.role === '중단' ? 'down' : 'active'}`} x={box.x + 10} y={box.y + 38}>{roleText(pc.role)}</text>
          <text className="cm-t-metric" x={box.x + 10} y={box.y + 54}>{clip(metric, box.w > 150 ? 26 : 16)}</text>
        </>
      )}
      <SvgMark status={pc.status} cx={box.x + box.w - 12} cy={box.y + 13} r={lod === 1 ? 22 : lod === 2 ? 12 : 8} />
    </NodeGroup>
  );
}

function Device({ d, box, lod, selected, onSelect }: { d: DeviceView; box: Rect; lod: Lod; selected: boolean; onSelect: (id: string) => void }) {
  const resp = d.status.missing ? '미수신' : d.rtt === null ? '응답 없음' : `응답 ${ms(d.rtt)}`;
  return (
    <NodeGroup id={d.node.id} rect={box} status={d.status} selected={selected} onSelect={onSelect} title={`${d.node.name} · ${d.node.protocol} · ${resp}`}>
      {lod === 3 && (
        <>
          <text className="cm-t-dev" x={box.x + 8} y={box.y + 16}>{clip(d.node.name, 9)}</text>
          <text className="cm-t-metric" x={box.x + 8} y={box.y + 31}>{resp}</text>
          <text className="cm-t-metric cm-t-metric--muted" x={box.x + 8} y={box.y + 43}>태그 {formatNumber(d.node.tags ?? 0, 0)}</text>
        </>
      )}
      <SvgMark status={d.status} cx={box.x + box.w - 10} cy={box.y + 11} r={lod === 1 ? 20 : lod === 2 ? 11 : 7} />
    </NodeGroup>
  );
}

function Column({ col, box, lod, selected, onSelect }: { col: CollectorView; box: ColumnBox; lod: Lod; selected: string | null; onSelect: (id: string) => void }) {
  const active = col.pcs.find((p) => p.role === 'Active' || p.role === '단독');
  const busCls = `cm-link${col.status.missing ? ' cm-link--missing' : ''}`;
  const junction = box.busTop + 22;
  return (
    <g>
      {col.pcs.map((p, i) => {
        const b = box.pcs[i];
        const x = b.x + b.w / 2;
        return <path key={p.node.id} className={`${busCls}${p.role === 'Standby' ? ' cm-link--standby' : p.role === '중단' ? ' cm-link--missing' : ''}`} d={`M${x},${b.y + b.h} L${x},${junction} L${box.busX},${junction}`} />;
      })}
      <path className={busCls} d={`M${box.busX},${junction} L${box.busX},${box.busBottom}`} />
      {box.devices.map((b, i) => {
        const left = i % 2 === 0;
        const y = b.y + b.h / 2;
        return <path key={b.id} className={`${busCls}${col.devices[i].status.missing ? ' cm-link--missing' : ''}`} d={`M${left ? b.x + b.w : b.x},${y} L${box.busX},${y}`} />;
      })}
      {box.label && lod > 2 && <text className="cm-t-sub" x={box.x + box.w / 2} y={box.y - 8} textAnchor="middle">{box.label}</text>}
      {col.pcs.map((p, i) => <Pc key={p.node.id} pc={p} box={box.pcs[i]} lod={lod} selected={selected === p.node.id} onSelect={onSelect} />)}
      {col.devices.map((d, i) => <Device key={d.node.id} d={d} box={box.devices[i]} lod={lod} selected={selected === d.node.id} onSelect={onSelect} />)}
      {!active && !col.status.missing && lod > 1 && <text className="cm-t-alert" x={box.busX + 6} y={junction - 4}>Active 없음</text>}
    </g>
  );
}

function SiteRegion({ s, layout, lod, selected, onSelect, onFocus }: { s: SiteView; layout: TopologyLayout } & Omit<MapProps, 'snap' | 'layout'>) {
  const box = layout.sites.find((b) => b.id === s.id)!;
  const counts = siteCounts(s);
  const devices = s.lines.reduce((a, l) => a + l.collectors.reduce((b, c) => b + c.devices.length, 0), 0);
  const pcs = s.lines.reduce((a, l) => a + l.collectors.reduce((b, c) => b + c.pcs.length, 0), 0);
  const r = box.router;
  const pcBoxes = box.columns.flatMap((c) => c.pcs);
  const backbone = r.y + r.h + 22;
  const minX = Math.min(r.x + r.w / 2, ...pcBoxes.map((p) => p.x + p.w / 2));
  const maxX = Math.max(r.x + r.w / 2, ...pcBoxes.map((p) => p.x + p.w / 2));
  const pcById = new Map(s.lines.flatMap((l) => l.collectors.flatMap((c) => c.pcs.map((p) => [p.node.id, p] as const))));
  return (
    <g>
      <g
        className={`cm-site${selected === s.id ? ' cm-site--selected' : ''}`}
        onClick={(e) => {
          e.stopPropagation();
          onSelect(s.id);
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          onFocus(s.id);
        }}
      >
        <rect className="cm-region" x={box.x} y={box.y} width={box.w} height={box.h} rx={18} />
        {lod > 1 && (
          <>
            <text className="cm-t-site" x={box.x + 24} y={box.y + 42}>{s.name}</text>
            <text className="cm-t-label" x={box.x + 24} y={box.y + 76}>
              {issueText(counts)} · 수집 PC {pcs} · 설비 {devices} · {formatNumber(s.rate, 0)} msg/s
            </text>
            <SvgMark status={s.status} cx={box.x + box.w - 34} cy={box.y + 34} r={12} />
          </>
        )}
      </g>
      {box.lines.map((lb) => {
        const l = s.lines.find((x) => x.id === lb.id)!;
        return (
          <g key={lb.id} className={`cm-line${selected === lb.id ? ' cm-line--selected' : ''}`} onClick={(e) => { e.stopPropagation(); onSelect(lb.id); }}>
            <rect className="cm-line-box" x={lb.x} y={lb.y} width={lb.w} height={lb.h} rx={10} />
            {lod > 1 && <text className={lod === 2 ? 'cm-t-line cm-t-line--lg' : 'cm-t-line'} x={lb.x + 10} y={lb.y + (lod === 2 ? 24 : 20)}>{clip(`${l.name}${l.collectors.some((c) => c.redundant) ? ' · 이중화' : ''}`, Math.floor(lb.w / (lod === 2 ? 21 : 13)))}</text>}
          </g>
        );
      })}
      {/* PCs → site router backbone */}
      <path className="cm-link" d={`M${r.x + r.w / 2},${r.y + r.h} L${r.x + r.w / 2},${backbone} M${minX},${backbone} L${maxX},${backbone}`} />
      {pcBoxes.map((p) => {
        const pc = pcById.get(p.id)!;
        const x = p.x + p.w / 2;
        return <path key={p.id} className={`cm-link${pc.role === 'Standby' ? ' cm-link--standby' : pc.status.missing || pc.role === '중단' ? ' cm-link--missing' : ''}`} d={`M${x},${backbone} L${x},${p.y}`} />;
      })}
      <NodeGroup id={s.router.id} rect={r} status={s.wan.status} selected={selected === s.router.id} onSelect={onSelect} className="cm-router" title={`${s.router.name} · ${s.wan.up ? ms(s.wan.latency) : '단절'}`}>
        {lod > 1 && <text className={lod === 2 ? 'cm-t-role-lg' : 'cm-t-name'} x={r.x + r.w / 2} y={r.y + (lod === 2 ? 30 : 25)} textAnchor="middle">{lod > 2 ? `WAN 라우터 · ${s.router.ip}` : 'WAN 라우터'}</text>}
        <SvgMark status={s.wan.status} cx={r.x + r.w - 12} cy={r.y + 12} r={8} />
      </NodeGroup>
      {box.columns.map((cb) => {
        const col = s.lines.flatMap((l) => l.collectors).find((c) => c.id === cb.collectorId)!;
        return <Column key={cb.collectorId} col={col} box={cb} lod={lod} selected={selected} onSelect={onSelect} />;
      })}
      {lod === 1 && (
        <g className="cm-summary" pointerEvents="none">
          <rect className="cm-summary-bg" x={box.x + 30} y={box.y + box.h / 2 - 260} width={box.w - 60} height={470} rx={24} />
          <text className="cm-t-hero" x={box.x + box.w / 2} y={box.y + box.h / 2 - 110} textAnchor="middle">{s.name}</text>
          <text className={`cm-t-big cm-t-big--${s.status.level}`} x={box.x + box.w / 2} y={box.y + box.h / 2 + 10} textAnchor="middle">{issueText(counts)}</text>
          <text className="cm-t-big cm-t-big--muted" x={box.x + box.w / 2} y={box.y + box.h / 2 + 130} textAnchor="middle">
            설비 {devices} · {formatNumber(s.rate, 0)} msg/s
          </text>
        </g>
      )}
    </g>
  );
}

export function TopologyMap({ snap, layout, lod, selected, onSelect, onFocus }: MapProps) {
  const sv = layout.server;
  const sx = sv.x + sv.w / 2;
  const subs = [['MQTT 브로커', 'Sparkplug B'], ['수신 서비스', '저장 후 확인'], ['시계열 DB', '5분·1분 값']];
  return (
    <g>
      <defs>
        <pattern id="cm-hatch" width={8} height={8} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line className="cm-hatch-line" x1={0} y1={0} x2={0} y2={8} />
        </pattern>
      </defs>
      {layout.wan.map((w) => {
        const s = snap.sites.find((x) => x.id === w.siteId)!;
        const lvl = s.wan.status.level;
        const text = s.wan.up ? `${ms(s.wan.latency)}${s.wan.loss ? ` · 손실 ${formatNumber(s.wan.loss, 1)} %` : ''}` : '단절';
        const show = lod > 1 || lvl === 'critical' || lvl === 'warning';
        return (
          <g key={w.siteId}>
            <path className={`cm-wan cm-wan--${lvl}${s.wan.up ? '' : ' cm-wan--down'}`} d={w.d} />
            {show && (
              <text className={`${lod === 1 ? 'cm-t-big' : 'cm-t-wan'} cm-t-wan--${lvl}`} x={w.label[0]} y={w.label[1]} textAnchor="middle">
                {lvl === 'normal' ? text : `${statusLabel(lvl)} · ${text}`}
              </text>
            )}
          </g>
        );
      })}
      {snap.sites.map((s) => <SiteRegion key={s.id} s={s} layout={layout} lod={lod} selected={selected} onSelect={onSelect} onFocus={onFocus} />)}
      <NodeGroup id={snap.server.node.id} rect={sv} status={{ ...snap.server.status, missing: false }} selected={selected === snap.server.node.id} onSelect={onSelect} className="cm-server" title={snap.server.node.name}>
        {lod === 1 ? (
          <>
            <text className="cm-t-server" x={sx} y={sv.y + sv.h / 2 - 20} textAnchor="middle">본사 서버</text>
            <text className="cm-t-server cm-t-big--muted" x={sx} y={sv.y + sv.h / 2 + 70} textAnchor="middle">{snap.server.rate === null ? '미수신' : `${formatNumber(snap.server.rate, 0)} msg/s`}</text>
          </>
        ) : (
          <>
            <text className="cm-t-site" x={sv.x + 22} y={sv.y + 40}>{snap.server.node.name}</text>
            <text className="cm-t-label" x={sv.x + 22} y={sv.y + 80}>{snap.server.node.ip} · 사업장 연결 {snap.server.sitesUp}/{snap.sites.length}</text>
            {subs.map(([n, d], i) => (
              <g key={n}>
                <rect className="cm-box" x={sv.x + 22 + i * 136} y={sv.y + 100} width={124} height={70} rx={7} />
                <text className="cm-t-name" x={sv.x + 32 + i * 136} y={sv.y + 124}>{n}</text>
                <text className="cm-t-metric cm-t-metric--muted" x={sv.x + 32 + i * 136} y={sv.y + 146}>{d}</text>
              </g>
            ))}
            <text className="cm-t-label" x={sv.x + 22} y={sv.y + 214}>수신 {snap.server.rate === null ? '미수신' : `${formatNumber(snap.server.rate, 0)} msg/s`}</text>
            {sv.h > 250 && <text className="cm-t-metric cm-t-metric--muted" x={sv.x + 22} y={sv.y + 244}>공장 → 본사 방향 연결만 사용(MQTT over TLS)</text>}
          </>
        )}
      </NodeGroup>
    </g>
  );
}
