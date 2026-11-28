// SET-090 설비 통신 관제 (D-84): asset tree, SVG topology with zoom/pan and semantic zoom levels,
// the selected node's detail and the event log. A screen of its own (exception in
// config/screens/SET-090.json): P2 draws a line board from master data, this is a network map.
// States and values come from src/data/commMonitor.ts; time plays back the last 24 hours in
// 5-minute steps (deterministic data, no simulation).
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Empty, Input, Segmented, Select, Skeleton, Slider, Tag, Tooltip, Tree } from 'antd';
import type { DataNode } from 'antd/es/tree';
import { CaretRightOutlined, CompressOutlined, PauseOutlined, StepForwardOutlined, ZoomInOutlined, ZoomOutOutlined } from '@ant-design/icons';
import { useSearchParams } from 'react-router-dom';
import { DataGrid, type GridColumn } from '../../components/DataGrid';
import { formatNumber } from '../../components/format';
import { Panel } from '../../components/Panel';
import { StatusBadge } from '../../components/StatusBadge';
import { statusLabel } from '../../config';
import { KIND_LEVEL, commSnapshot, commTimes, eventOpen, eventsUntil, loadComm, type CommData, type CommSnapshot, type NodeStatus } from '../../data/commMonitor';
import { NOW, formatDate, formatDateTime, formatTime, parseTime } from '../../data/time';
import { useAsync } from '../../patterns/common/useAsync';
import { usePanZoom } from '../../patterns/P13/usePanZoom';
import { useApp } from '../../shell/AppContext';
import { ScreenLayout } from '../../shell/ScreenLayout';
import type { TemplateProps } from '../../shell/ScreenHost';
import { CommDetail, type Picked } from './CommDetail';
import { layoutTopology, type Rect } from './layout';
import { StateDot } from './marks';
import { TopologyMap, type Lod } from './TopologyMap';
import '../../patterns/common/patterns.css';
import './CommMonitor.css';

const LOD_LABEL: Record<Lod, string> = { 1: '전체', 2: '사업장', 3: '상세' };
// Screen pixels per drawing unit: device text needs about 0.8 to be readable.
const lodOf = (k: number): Lod => (k < 0.33 ? 1 : k < 0.8 ? 2 : 3);
type Filter = 'critical' | 'warning' | 'info' | 'open';

/** Kind of a node id within the snapshot. */
function pickOf(snap: CommSnapshot, id: string | null): Picked {
  if (id && id !== snap.server.node.id) {
    for (const s of snap.sites) {
      if (s.id === id) return { kind: 'site', id };
      if (s.router.id === id) return { kind: 'router', id };
      for (const l of s.lines) {
        if (l.id === id) return { kind: 'line', id };
        for (const c of l.collectors) {
          if (c.id === id) return { kind: 'collector', id };
          if (c.pcs.some((p) => p.node.id === id)) return { kind: 'pc', id };
          if (c.devices.some((d) => d.node.id === id)) return { kind: 'device', id };
        }
      }
    }
  }
  return { kind: 'server', id: snap.server.node.id };
}

function treeData(snap: CommSnapshot, q: string): { nodes: DataNode[]; keys: string[] } {
  const keys: string[] = [];
  const title = (name: string, status: NodeStatus, meta = '') => (
    <span className="cm-tree__item">
      <StateDot status={status} />
      <span className="cm-tree__name">{name}</span>
      {meta && <span className="caption">{meta}</span>}
    </span>
  );
  const keep = (name: string, kids: DataNode[]) => !q || name.includes(q) || kids.length > 0;
  const sites = snap.sites.flatMap((s): DataNode[] => {
    const lines = s.lines.flatMap((l): DataNode[] => {
      const cols = l.collectors.flatMap((c): DataNode[] => {
        const kids: DataNode[] = [
          ...c.pcs.filter((p) => !q || p.node.name.includes(q) || c.name.includes(q)).map((p) => ({ key: p.node.id, title: title(p.node.name, p.status, p.role), isLeaf: true })),
          ...c.devices.filter((d) => !q || d.node.name.includes(q) || c.name.includes(q)).map((d) => ({ key: d.node.id, title: title(d.node.name, d.status, d.node.protocol), isLeaf: true }))
        ];
        if (!keep(c.name, kids)) return [];
        keys.push(c.id);
        return [{ key: c.id, title: title(c.name.replace(/^.*수집 장치/, '수집 장치'), c.status, c.redundant ? '이중화' : ''), children: kids }];
      });
      if (!keep(l.name, cols)) return [];
      keys.push(l.id);
      return [{ key: l.id, title: title(l.name, l.status), children: cols }];
    });
    const router = !q || s.router.name.includes(q) ? [{ key: s.router.id, title: title('WAN 라우터', s.wan.status, s.wan.up ? `${formatNumber(s.wan.latency ?? 0, 0)} ms` : '단절'), isLeaf: true }] : [];
    if (!keep(s.name, [...router, ...lines])) return [];
    keys.push(s.id);
    return [{ key: s.id, title: title(s.name, s.status), children: [...router, ...lines] }];
  });
  return { nodes: [{ key: snap.server.node.id, title: title(snap.server.node.name, snap.server.status), isLeaf: true }, ...sites], keys };
}

const shortTime = (t: number) => (formatDate(t) === formatDate(NOW) ? formatTime(t) : formatDateTime(t).slice(5));

export function CommMonitor({ entry, badges }: TemplateProps) {
  const app = useApp();
  const siteIds = app.selectedSiteIds;
  const { value: data } = useAsync(loadComm, 'comm');
  if (!data) return <ScreenLayout entry={entry} badges={badges}><Skeleton active /></ScreenLayout>;
  if (!siteIds.length) return <ScreenLayout entry={entry} badges={badges}><Empty description="볼 수 있는 사업장이 없습니다. 관리자에게 사업장 권한을 요청하세요." /></ScreenLayout>;
  return <Monitor entry={entry} badges={badges} data={data} siteIds={siteIds} />;
}

function Monitor({ entry, badges, data, siteIds }: Pick<TemplateProps, 'entry' | 'badges'> & { data: CommData; siteIds: string[] }) {
  const [params, setParams] = useSearchParams();
  const selected = params.get('node');
  const select = (id: string | null) =>
    setParams((p) => {
      const n = new URLSearchParams(p);
      if (id) n.set('node', id);
      else n.delete('node');
      return n;
    });

  // ---- time ----
  const times = useMemo(() => commTimes(data.metrics), [data]);
  const [idx, setIdx] = useState(times.length - 1);
  const [playing, setPlaying] = useState(false);
  const at = times[idx];
  const live = at === NOW;
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => setIdx((i) => Math.min(times.length - 1, i + 1)), 600);
    return () => clearInterval(timer);
  }, [playing, times.length]);
  useEffect(() => {
    if (playing && idx >= times.length - 1) setPlaying(false);
  }, [idx, playing, times.length]);

  const snap = useMemo(() => commSnapshot(data, at, siteIds), [data, at, siteIds]);
  // The layout depends only on the structure, not on the time.
  const layout = useMemo(() => layoutTopology(commSnapshot(data, NOW, siteIds)), [data, siteIds]);
  const events = useMemo(() => eventsUntil(data, at, siteIds), [data, at, siteIds]);
  const picked = pickOf(snap, selected);

  // ---- map zoom ----
  const svgRef = useRef<SVGSVGElement | null>(null);
  const pz = usePanZoom([0, 0, layout.w, layout.h], svgRef);
  const [size, setSize] = useState<[number, number]>([1, 1]);
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize([el.clientWidth, el.clientHeight]));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const vb = pz.viewBox.split(' ').map(Number);
  const lod = lodOf(Math.min(size[0] / vb[2], size[1] / vb[3]));
  const fit = (r: Rect) => pz.fitRect(r.x, r.y, r.w, r.h);
  const around = (r: Rect): Rect => ({ x: r.x + r.w / 2 - 260, y: r.y + r.h / 2 - 150, w: 520, h: 300 });
  const focus = (id: string) => {
    const r = layout.boxes.get(id);
    if (!r) return;
    const p = pickOf(snap, id);
    if (p.kind === 'device' || p.kind === 'pc' || p.kind === 'router') fit(around(r));
    else if (p.kind === 'server' && siteIds.length > 1) pz.reset();
    else fit(r);
  };
  const selectAndFocus = (id: string) => {
    select(id);
    focus(id);
  };
  const siteOf = (id: string | null) => snap.sites.find((s) => id && (s.id === id || data.nodes.find((n) => n.id === id)?.siteId === s.id || s.lines.some((l) => l.id === id || l.collectors.some((c) => c.id === id))));
  const setLod = (l: Lod) => {
    if (l === 1) return pz.reset();
    const s = siteOf(selected) ?? snap.sites[0];
    if (l === 2) return fit(layout.boxes.get(s.id)!);
    const p = pickOf(snap, selected);
    const target = p.kind === 'device' || p.kind === 'pc' || p.kind === 'router' ? layout.boxes.get(p.id)! : layout.boxes.get(s.lines[0].collectors[0].pcs[0].node.id)!;
    fit(around(target));
  };

  // ---- tree ----
  const [q, setQ] = useState('');
  const tree = useMemo(() => treeData(snap, q.trim()), [snap, q]);
  const [expanded, setExpanded] = useState<string[]>(() => siteIds);

  // ---- events ----
  const [filters, setFilters] = useState<Set<Filter>>(new Set(['critical', 'warning', 'info']));
  const toggle = (f: Filter) =>
    setFilters((s) => {
      const n = new Set(s);
      if (n.has(f)) n.delete(f);
      else n.add(f);
      return n;
    });
  const nameOf = useMemo(() => new Map(data.nodes.map((n) => [n.id, n.name])), [data]);
  const lineName = useMemo(() => new Map(data.lines.map((l) => [l.id, l.name])), [data]);
  const siteName = useMemo(() => new Map(data.sites.map((s) => [s.id, s.name])), [data]);
  const rows = useMemo(
    () =>
      events
        .filter((e) => filters.has(KIND_LEVEL[e.kind] as Filter) && (!filters.has('open') || eventOpen(e, at)))
        .map((e) => ({
          id: e.id,
          nodeId: e.nodeId,
          level: KIND_LEVEL[e.kind],
          at: shortTime(parseTime(e.at)),
          place: [siteName.get(e.siteId), e.lineId ? lineName.get(e.lineId) ?? '유틸리티' : null, nameOf.get(e.nodeId)].filter(Boolean).join(' › '),
          kind: e.kind,
          text: `${e.title} · ${e.detail}`,
          state: e.kind === '정보' ? '기록' : eventOpen(e, at) ? '발생 중' : `해제 ${e.endAt ? shortTime(parseTime(e.endAt)) : ''}`
        })),
    [events, filters, at, nameOf, lineName, siteName]
  );
  const levelCount = (l: string) => events.filter((e) => KIND_LEVEL[e.kind] === l).length;
  const openCount = events.filter((e) => eventOpen(e, at)).length;
  const columns: GridColumn[] = useMemo(
    () => [
      { field: 'level', label: '등급', render: 'status', flex: 0.6 },
      { field: 'at', label: '발생 시각', flex: 0.7, align: 'right' },
      { field: 'place', label: '위치', flex: 2 },
      { field: 'kind', label: '원래 분류', flex: 0.6 },
      { field: 'text', label: '내용', flex: 4, wrap: true },
      { field: 'state', label: '상태', flex: 0.8 }
    ],
    []
  );

  const n = snap.sites.length;
  const t = snap.totals;
  const kpis: [string, string, string?][] = [
    ['사업장 연결', `${t.sitesUp}/${t.sites}`],
    ['수집 PC', `${t.pcsUp}/${t.pcs}`, '응답 중/전체'],
    ['설비 응답', `${t.devicesUp}/${t.devices}`, '응답 중/전체'],
    ['수신', t.rate === null ? '미수신' : `${formatNumber(t.rate, 0)} msg/s`, n > 1 ? `${n}개 사업장 합산` : undefined],
    ['평균 WAN', t.avgWan === null ? '측정 없음' : `${formatNumber(t.avgWan, 0)} ms`, n > 1 ? `연결된 ${t.sitesUp}개 사업장 평균` : undefined],
    ['미전송 대기', `${formatNumber(t.backlog, 0)}건`, n > 1 ? `${n}개 사업장 합산` : undefined]
  ];

  return (
    <ScreenLayout
      entry={entry}
      badges={badges}
      toolbar={
        <>
          <span className="cm-counts" aria-label="상태별 대상 수">
            {(['critical', 'warning', 'info', 'normal'] as const).map((l) => (
              <span key={l} className="cm-count">
                <StatusBadge level={l} /> <b className="num">{snap.counts[l]}</b>
              </span>
            ))}
            <span className="cm-count">
              <StateDot status={{ level: 'normal', missing: true, reason: null }} /> 미수신 <b className="num">{snap.counts.missing}</b>
            </span>
          </span>
          <span className="cm-kpis">
            {kpis.map(([k, v, c]) => (
              <Tooltip key={k} title={c}>
                <span className="cm-kpi">
                  <span className="caption">{k}</span> <b className="num">{v}</b>
                </span>
              </Tooltip>
            ))}
          </span>
          <span className="toolbar__spacer" />
          <span className="cm-playback">
            <Tooltip title={playing ? '멈춤' : '24시간 전부터 다시 보기'}>
              <Button size="small" aria-label={playing ? '멈춤' : '재생'} icon={playing ? <PauseOutlined /> : <CaretRightOutlined />} onClick={() => {
                if (!playing && idx >= times.length - 1) setIdx(0);
                setPlaying(!playing);
              }} />
            </Tooltip>
            <Slider className="cm-slider" min={0} max={times.length - 1} value={idx} onChange={(v) => { setPlaying(false); setIdx(v); }} tooltip={{ formatter: (v) => shortTime(times[v ?? 0]) }} aria-label="기준 시각" />
            <Tooltip title="지금으로">
              <Button size="small" aria-label="지금으로" icon={<StepForwardOutlined />} disabled={live} onClick={() => { setPlaying(false); setIdx(times.length - 1); }} />
            </Tooltip>
            <span className="num cm-time">{shortTime(at)}{live ? ' 현재' : ''}</span>
          </span>
        </>
      }
      bodyMode="fit"
    >
      <div className="cm">
        <div className="cm__top">
          <Panel title="자산" caption="사업장 › 라인 › 수집 장치 › 설비" className="cm__tree">
            <Input.Search allowClear size="small" placeholder="설비·라인 이름 찾기" aria-label="자산 검색" value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="cm__tree-body">
              {tree.nodes.length > 1 ? (
                <Tree
                  blockNode
                  treeData={tree.nodes}
                  selectedKeys={[picked.id]}
                  expandedKeys={q.trim() ? tree.keys : expanded}
                  onExpand={(k) => setExpanded(k.map(String))}
                  onSelect={(k) => k[0] && selectAndFocus(String(k[0]))}
                />
              ) : (
                <p className="caption">"{q}"에 맞는 항목이 없습니다. 다른 이름으로 찾아 보세요.</p>
              )}
            </div>
          </Panel>
          <Panel
            title="통신 토폴로지"
            caption={`${formatDateTime(at)} 기준 · 보기 ${LOD_LABEL[lod]}`}
            className="cm__map"
            extra={
              <span className="cm__map-tools">
                {n > 1 && (
                  <Select size="small" className="cm__jump" placeholder="사업장으로 이동" value={null} onChange={(v: string) => selectAndFocus(v)} options={snap.sites.map((s) => ({ value: s.id, label: s.name }))} aria-label="사업장으로 이동" />
                )}
                <Segmented size="small" value={lod} onChange={(v) => setLod(v as Lod)} options={([1, 2, 3] as Lod[]).map((l) => ({ value: l, label: LOD_LABEL[l] }))} aria-label="보기 수준" />
                <Tooltip title="확대 (마우스 휠)"><Button size="small" aria-label="확대" icon={<ZoomInOutlined />} onClick={pz.zoomIn} disabled={pz.zoom >= 7.99} /></Tooltip>
                <Tooltip title="축소"><Button size="small" aria-label="축소" icon={<ZoomOutOutlined />} onClick={pz.zoomOut} disabled={pz.zoom <= 1.001} /></Tooltip>
                <Tooltip title="전체 보기"><Button size="small" aria-label="전체 보기" icon={<CompressOutlined />} onClick={pz.reset} disabled={pz.zoom <= 1.001} /></Tooltip>
              </span>
            }
          >
            <svg ref={svgRef} className={`cm-map cm-map--lod${lod}`} viewBox={pz.viewBox} preserveAspectRatio="xMidYMid meet" role="img" aria-label="본사 수집 서버, 사업장 WAN, 수집 PC, 설비의 통신 상태 맵" {...pz.handlers} onClick={() => select(null)}>
              <TopologyMap snap={snap} layout={layout} lod={lod} selected={picked.id} onSelect={select} onFocus={focus} />
            </svg>
            <div className="cm__legend caption">
              <span><StateDot status={{ level: 'critical', missing: false, reason: null }} /> {statusLabel('critical')}(장애·중단)</span>
              <span><StateDot status={{ level: 'warning', missing: false, reason: null }} /> {statusLabel('warning')}(지연·경고)</span>
              <span><StateDot status={{ level: 'normal', missing: true, reason: null }} /> 미수신</span>
              <span><StateDot status={{ level: 'normal', missing: false, reason: null }} /> 정상(표시 없음)</span>
              <span><i className="cm-legend-line" /> 데이터 경로</span>
              <span><i className="cm-legend-line cm-legend-line--standby" /> 대기 경로</span>
              <span><i className="cm-legend-line cm-legend-line--missing" /> 끊김·미수신</span>
              <span>휠로 확대 · 끌어서 이동 · 사업장 두 번 눌러 확대</span>
            </div>
          </Panel>
          <Panel title="선택 항목" className="cm__detail">
            <CommDetail data={data} snap={snap} picked={picked} events={events} onSelect={selectAndFocus} />
          </Panel>
        </div>
        <Panel
          title="이벤트"
          caption={`${rows.length}건 · 최근 24시간 중 ${shortTime(at)}까지`}
          className="cm__events"
          extra={
            <span className="cm__filters">
              {(['critical', 'warning', 'info'] as const).map((l) => (
                <Tag.CheckableTag key={l} checked={filters.has(l)} onChange={() => toggle(l)}>
                  {statusLabel(l)} <span className="num">{levelCount(l)}</span>
                </Tag.CheckableTag>
              ))}
              <Tag.CheckableTag checked={filters.has('open')} onChange={() => toggle('open')}>
                발생 중만 <span className="num">{openCount}</span>
              </Tag.CheckableTag>
            </span>
          }
        >
          <DataGrid columns={columns} rows={rows} ariaLabel="통신 이벤트" height="fill" onRowClick={(r) => selectAndFocus(r.nodeId)} emptyText="조건에 맞는 이벤트가 없습니다. 등급 선택을 바꿔 보세요." />
        </Panel>
      </div>
    </ScreenLayout>
  );
}
