// Equipment communication monitor (SET-090, D-84): the state of every communication node at a
// time within the last 24 hours. Nodes, events and 5-minute metrics come from gen:data
// (master/comm-nodes.json, events/comm-events.json, events/comm-metrics.json); the collection
// stop of events/collection.json makes a collector and its machines 미수신 (never 0).
// The original 5 levels map to the 4 status levels here and nowhere else:
// 장애·중단 → 긴급, 지연·경고 → 주의, 정보 → 참고 (an event, never a node state), 정상 → 정상.
import type { StatusLevel } from '../config';
import { loadCollection, loadCollectors, loadFile, loadLines, loadSites } from './loaders';
import { MINUTE, NOW, parseTime } from './time';
import type { Collector, CollectorStatus, Line, Site } from './types';

export type CommNodeType = 'server' | 'router' | 'pc' | 'device';
export type CommKind = '장애' | '중단' | '지연' | '경고' | '정보';
export type PcRole = 'Active' | 'Standby' | '단독' | '중단';

export interface CommNode {
  id: string;
  type: CommNodeType;
  siteId?: string;
  lineId?: string;
  collectorId?: string;
  name: string;
  ip: string;
  protocol?: string;
  tags?: number;
  cycleMs?: number;
  role?: PcRole;
  configVersion?: string;
  certDays?: number;
}

export interface CommEvent {
  id: string;
  at: string;
  endAt: string | null;
  siteId: string;
  lineId?: string;
  nodeId: string;
  kind: CommKind;
  title: string;
  detail: string;
  value?: number;
}

export interface CommMetrics {
  scope: string;
  from: string;
  stepMin: number;
  slots: number;
  scale: number;
  series: Record<string, (number | null)[]>;
}

export const KIND_LEVEL: Record<CommKind, StatusLevel> = { 장애: 'critical', 중단: 'critical', 지연: 'warning', 경고: 'warning', 정보: 'info' };
const RANK: Record<StatusLevel, number> = { normal: 0, info: 1, warning: 2, critical: 3 };
export const worstLevel = (levels: StatusLevel[]): StatusLevel => levels.reduce<StatusLevel>((a, b) => (RANK[b] > RANK[a] ? b : a), 'normal');

export interface CommData {
  nodes: CommNode[];
  events: CommEvent[];
  metrics: CommMetrics;
  sites: Site[];
  lines: Line[];
  collectors: Collector[];
  collection: CollectorStatus[];
}

export async function loadComm(): Promise<CommData> {
  const [nodes, events, metrics, sites, lines, collectors, collection] = await Promise.all([
    loadFile<CommNode[]>('master/comm-nodes.json'),
    loadFile<CommEvent[]>('events/comm-events.json'),
    loadFile<CommMetrics>('events/comm-metrics.json'),
    loadSites(),
    loadLines(),
    loadCollectors(),
    loadCollection()
  ]);
  return { nodes, events, metrics, sites, lines, collectors, collection };
}

// ---------- time ----------

/** Playback times: every 5 minutes of the last 24 hours, ending at "now". */
export const commTimes = (m: CommMetrics): number[] => {
  const from = parseTime(m.from);
  return Array.from({ length: m.slots }, (_, i) => from + i * m.stepMin * MINUTE);
};
export const slotAt = (m: CommMetrics, t: number): number =>
  Math.max(0, Math.min(m.slots - 1, Math.round((t - parseTime(m.from)) / (m.stepMin * MINUTE))));

/** A metric value at a time; null = no value received (미수신 or not measurable). */
export const metricAt = (m: CommMetrics, node: string, metric: string, t: number): number | null => {
  const v = m.series[`${node}|${metric}`]?.[slotAt(m, t)];
  return v === null || v === undefined ? null : v / m.scale;
};
/** The values of a metric from the start of the window up to a time (for the trend line). */
export const metricTrend = (m: CommMetrics, node: string, metric: string, t: number): (number | null)[] =>
  (m.series[`${node}|${metric}`] ?? []).slice(0, slotAt(m, t) + 1).map((v) => (v === null ? null : v / m.scale));

const isOpen = (e: CommEvent, t: number) => parseTime(e.at) <= t && (e.endAt === null || t < parseTime(e.endAt));
/** Events that hold a node in a state at a time (정보 is a record, not a state). */
export const activeEvents = (events: CommEvent[], t: number): CommEvent[] => events.filter((e) => e.kind !== '정보' && isOpen(e, t));
/** Whether an event is still going on at a time; 정보 has no duration. */
export const eventOpen = (e: CommEvent, t: number): boolean => e.kind !== '정보' && isOpen(e, t);

// ---------- snapshot ----------

export interface NodeStatus {
  level: StatusLevel;
  /** Collection stopped: the values are 미수신 (shown as such, never 0). */
  missing: boolean;
  /** The event behind the level, if any. */
  reason: CommEvent | null;
}

export interface PcView {
  node: CommNode;
  status: NodeStatus;
  role: PcRole;
  configVersion: string;
  rate: number | null;
  backlog: number | null;
  cpu: number | null;
}
export interface DeviceView {
  node: CommNode;
  status: NodeStatus;
  rtt: number | null;
  /** Median response time of the last 24 hours (평소 값). */
  usualRtt: number | null;
}
export interface CollectorView {
  id: string;
  name: string;
  lineId: string;
  siteId: string;
  status: NodeStatus;
  redundant: boolean;
  pcs: PcView[];
  devices: DeviceView[];
}
export interface LineView {
  id: string;
  name: string;
  siteId: string;
  status: NodeStatus;
  collectors: CollectorView[];
}
export interface SiteView {
  id: string;
  name: string;
  status: NodeStatus;
  router: CommNode;
  wan: { status: NodeStatus; latency: number | null; loss: number | null; up: boolean };
  lines: LineView[];
  rate: number;
  backlog: number;
}
export interface CommSnapshot {
  at: number;
  server: { node: CommNode; status: NodeStatus; rate: number | null; sitesUp: number };
  sites: SiteView[];
  /** Node id → status, for every node (sites, lines and collectors too). */
  status: Map<string, NodeStatus>;
  counts: Record<StatusLevel | 'missing', number>;
  totals: { sites: number; sitesUp: number; pcs: number; pcsUp: number; devices: number; devicesUp: number; rate: number | null; avgWan: number | null; backlog: number };
}

const NORMAL: NodeStatus = { level: 'normal', missing: false, reason: null };
const aggregate = (children: NodeStatus[], own: NodeStatus = NORMAL): NodeStatus => {
  const all = [own, ...children];
  const level = worstLevel(all.map((s) => s.level));
  const reason = all.find((s) => s.level === level && s.reason)?.reason ?? null;
  // 미수신 belongs to the stopped collector and its nodes; parents carry the level only.
  return { level, missing: own.missing, reason };
};

const median = (vals: (number | null)[]): number | null => {
  const v = vals.filter((x): x is number => x !== null).sort((a, b) => a - b);
  return v.length ? v[Math.floor(v.length / 2)] : null;
};

/** Role of a collector PC at a time, from its configured role and the failover events. */
export const roleAt = (pc: CommNode, peers: CommNode[], events: CommEvent[], t: number): PcRole => {
  const own = events.filter((e) => e.nodeId === pc.id);
  if (own.some((e) => e.kind === '장애' && isOpen(e, t))) return '중단';
  let role = pc.role ?? '단독';
  const ids = new Set(peers.map((p) => p.id));
  const switches = events.filter((e) => ids.has(e.nodeId) && e.title === '역할 전환' && parseTime(e.at) <= t);
  const last = switches[switches.length - 1];
  if (last) role = last.nodeId === pc.id ? 'Active' : 'Standby';
  return role;
};

/** Configuration version at a time: the configured version raised by each deployment before it. */
export const configAt = (pc: CommNode, events: CommEvent[], t: number): string => {
  const deploys = events.filter((e) => e.nodeId === pc.id && e.title === '설정 배포' && e.value !== undefined && parseTime(e.at) <= t);
  return deploys.length ? `v${deploys[deploys.length - 1].value}` : pc.configVersion ?? '-';
};

const lineName = (lines: Map<string, Line>, id: string) => lines.get(id)?.name ?? (id.endsWith('-UTL') ? '유틸리티' : id);

/** Everything the screen shows at time t, for the given sites (in site order). */
export function commSnapshot(d: CommData, t: number, siteIds: string[]): CommSnapshot {
  const m = d.metrics;
  const active = activeEvents(d.events, t);
  const ownStatus = (id: string, missing = false): NodeStatus => {
    const evs = active.filter((e) => e.nodeId === id);
    const level = worstLevel(evs.map((e) => KIND_LEVEL[e.kind]));
    return { level, missing, reason: evs.find((e) => KIND_LEVEL[e.kind] === level) ?? null };
  };
  const stoppedAt = new Map(d.collection.filter((c) => c.missingFrom).map((c) => [c.collectorId, parseTime(c.missingFrom!)]));
  const stopped = (collectorId: string) => (stoppedAt.get(collectorId) ?? Infinity) <= t;
  const lines = new Map(d.lines.map((l) => [l.id, l]));
  const status = new Map<string, NodeStatus>();
  const counts: CommSnapshot['counts'] = { critical: 0, warning: 0, info: 0, normal: 0, missing: 0 };
  // A stopped node with its own event counts by the event level (the stop itself is 긴급); the rest as 미수신.
  const count = (s: NodeStatus) => (s.missing && s.level === 'normal' ? counts.missing++ : counts[s.level]++);
  const totals = { sites: 0, sitesUp: 0, pcs: 0, pcsUp: 0, devices: 0, devicesUp: 0, rate: 0 as number | null, avgWan: null as number | null, backlog: 0 };
  const wanSum: number[] = [];

  const sites: SiteView[] = d.sites
    .filter((s) => siteIds.includes(s.id))
    .map((s) => {
      const router = d.nodes.find((n) => n.type === 'router' && n.siteId === s.id)!;
      const latency = metricAt(m, s.id, 'wan', t);
      const wanStatus = ownStatus(router.id);
      status.set(router.id, wanStatus);
      count(wanStatus);
      totals.sites++;
      if (latency !== null) {
        totals.sitesUp++;
        wanSum.push(latency);
      }
      const cols = d.collectors.filter((c) => c.siteId === s.id);
      const collectorViews: CollectorView[] = cols.map((c) => {
        const off = stopped(c.id);
        const pcNodes = d.nodes.filter((n) => n.type === 'pc' && n.collectorId === c.id);
        const pcs: PcView[] = pcNodes.map((n) => {
          const st = ownStatus(n.id, off);
          status.set(n.id, st);
          count(st);
          totals.pcs++;
          const role = roleAt(n, pcNodes, d.events, t);
          if (!off && role !== '중단') totals.pcsUp++;
          const backlog = metricAt(m, n.id, 'backlog', t);
          totals.backlog += role === 'Standby' ? 0 : backlog ?? 0;
          return { node: n, status: st, role, configVersion: configAt(n, d.events, t), rate: metricAt(m, n.id, 'rate', t), backlog, cpu: metricAt(m, n.id, 'cpu', t) };
        });
        const devices: DeviceView[] = d.nodes
          .filter((n) => n.type === 'device' && n.collectorId === c.id)
          .map((n) => {
            const st = ownStatus(n.id, off);
            status.set(n.id, st);
            count(st);
            totals.devices++;
            const rtt = metricAt(m, n.id, 'rtt', t);
            if (rtt !== null) totals.devicesUp++;
            return { node: n, status: st, rtt, usualRtt: median(m.series[`${n.id}|rtt`]?.map((v) => (v === null ? null : v / m.scale)) ?? []) };
          });
        const cs = aggregate([...pcs.map((p) => p.status), ...devices.map((x) => x.status)], { level: 'normal', missing: off, reason: null });
        status.set(c.id, cs);
        return { id: c.id, name: c.name, lineId: c.lineId, siteId: c.siteId, status: cs, redundant: pcs.length > 1, pcs, devices };
      });
      const lineIds = [...new Set(cols.map((c) => c.lineId))];
      const lineViews: LineView[] = lineIds.map((id) => {
        const own = collectorViews.filter((c) => c.lineId === id);
        const ls = aggregate(own.map((c) => c.status));
        status.set(id, ls);
        return { id, name: lineName(lines, id), siteId: s.id, status: ls, collectors: own };
      });
      const ss = aggregate(lineViews.map((l) => l.status), wanStatus);
      status.set(s.id, ss);
      const pcsAll = collectorViews.flatMap((c) => c.pcs);
      return {
        id: s.id,
        name: s.name,
        status: ss,
        router,
        wan: { status: wanStatus, latency, loss: metricAt(m, s.id, 'loss', t), up: latency !== null },
        lines: lineViews,
        rate: pcsAll.reduce((a, p) => a + (p.rate ?? 0), 0),
        backlog: pcsAll.reduce((a, p) => a + (p.role === 'Standby' ? 0 : p.backlog ?? 0), 0)
      };
    });

  const serverNode = d.nodes.find((n) => n.type === 'server')!;
  const serverStatus = aggregate(sites.map((s) => s.status));
  status.set(serverNode.id, serverStatus);
  // The server receives from every site; with a site selection only that site's share is shown.
  const all = siteIds.length === d.sites.length;
  const rate = all ? metricAt(m, serverNode.id, 'rate', t) : sites.reduce((a, s) => a + s.rate, 0);
  totals.rate = rate;
  totals.avgWan = wanSum.length ? wanSum.reduce((a, b) => a + b, 0) / wanSum.length : null;
  return { at: t, server: { node: serverNode, status: serverStatus, rate, sitesUp: totals.sitesUp }, sites, status, counts, totals };
}

/** Events that happened up to a time, newest first, for the given sites. */
export const eventsUntil = (d: CommData, t: number, siteIds: string[]): CommEvent[] =>
  d.events.filter((e) => siteIds.includes(e.siteId) && parseTime(e.at) <= t).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : b.id.localeCompare(a.id)));

/** The node ids under a site, line or collector (itself included). */
export const subtreeIds = (d: CommData, id: string): Set<string> => {
  const ids = new Set([id]);
  for (const n of d.nodes) if (n.siteId === id || n.lineId === id || n.collectorId === id) ids.add(n.id);
  return ids;
};

/** Counts for the collector design document (SET-100): collectors, redundant ones, single-PC ones. */
export const commFacts = (d: CommData): { collectors: number; redundant: number; single: number } => {
  const pcs = (id: string) => d.nodes.filter((n) => n.type === 'pc' && n.collectorId === id).length;
  const redundant = d.collectors.filter((c) => pcs(c.id) > 1).length;
  return { collectors: d.collectors.length, redundant, single: d.collectors.length - redundant };
};

export const COMM_NOW = NOW;
