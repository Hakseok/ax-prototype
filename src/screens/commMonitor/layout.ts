// World layout of the communication topology (drawing units). One column per collector: its PCs
// on top and its machines in two columns below, joined by a bus. Sites are regions in a 2-column
// grid around the head-office server; a single site sits below the server.
import type { CommSnapshot, SiteView } from '../../data/commMonitor';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface PcBox extends Rect {
  id: string;
}
export interface ColumnBox extends Rect {
  collectorId: string;
  /** Sub label when a line has more than one collector. */
  label: string | null;
  pcs: PcBox[];
  devices: (Rect & { id: string })[];
  busX: number;
  busTop: number;
  busBottom: number;
}
export interface LineBox extends Rect {
  id: string;
}
export interface SiteBox extends Rect {
  id: string;
  router: Rect;
  lines: LineBox[];
  columns: ColumnBox[];
}
export interface TopologyLayout {
  w: number;
  h: number;
  server: Rect;
  sites: SiteBox[];
  /** WAN paths router → server, as SVG path data. */
  wan: { siteId: string; d: string; label: [number, number] }[];
  /** Every node's box, for zooming to it. */
  boxes: Map<string, Rect>;
}

const PAD = 24;
const COL_W = 250;
const COL_GAP = 14;
const HEADER = 96;
const ROUTER = { w: 200, h: 40 };
const LINE_Y = HEADER + ROUTER.h + 44;
const PC_Y = LINE_Y + 40;
const PC_H = 62;
const DEV_Y = PC_Y + PC_H + 46;
const DEV = { w: 114, h: 48, dx: 10, step: 56 };
const SERVER = { w: 440, h: 300 };
const MID = 560;
const ROW_GAP = 220;

const siteWidth = (s: SiteView) => PAD * 2 + s.lines.reduce((a, l) => a + l.collectors.length, 0) * (COL_W + COL_GAP) - COL_GAP;

function placeSite(s: SiteView, x0: number, y0: number, rows: number, boxes: Map<string, Rect>): SiteBox {
  const w = siteWidth(s);
  const h = DEV_Y + rows * DEV.step + PAD;
  const router = { x: x0 + w / 2 - ROUTER.w / 2, y: y0 + HEADER, w: ROUTER.w, h: ROUTER.h };
  boxes.set(s.router.id, router);
  const lines: LineBox[] = [];
  const columns: ColumnBox[] = [];
  let cx = x0 + PAD;
  for (const l of s.lines) {
    const lx = cx;
    for (const c of l.collectors) {
      const pcs: PcBox[] =
        c.pcs.length > 1
          ? c.pcs.map((p, i) => ({ id: p.node.id, x: cx + 6 + i * 126, y: y0 + PC_Y, w: 112, h: PC_H }))
          : c.pcs.map((p) => ({ id: p.node.id, x: cx + COL_W / 2 - 85, y: y0 + PC_Y, w: 170, h: PC_H }));
      const devices = c.devices.map((d, i) => ({
        id: d.node.id,
        x: cx + 6 + (i % 2) * (DEV.w + DEV.dx),
        y: y0 + DEV_Y + Math.floor(i / 2) * DEV.step,
        w: DEV.w,
        h: DEV.h
      }));
      const lastRow = Math.max(0, Math.ceil(c.devices.length / 2) - 1);
      columns.push({
        collectorId: c.id,
        label: l.collectors.length > 1 ? c.name.replace(/^.*수집 장치/, '수집 장치') : null,
        x: cx,
        y: y0 + PC_Y,
        w: COL_W,
        h: DEV_Y - PC_Y + (lastRow + 1) * DEV.step,
        pcs,
        devices,
        busX: cx + COL_W / 2,
        busTop: y0 + PC_Y + PC_H,
        busBottom: y0 + DEV_Y + lastRow * DEV.step + DEV.h / 2
      });
      for (const p of pcs) boxes.set(p.id, p);
      for (const d of devices) boxes.set(d.id, d);
      boxes.set(c.id, { x: cx, y: y0 + PC_Y, w: COL_W, h: DEV_Y - PC_Y + (lastRow + 1) * DEV.step });
      cx += COL_W + COL_GAP;
    }
    const lb = { id: l.id, x: lx - 6, y: y0 + LINE_Y - 30, w: cx - COL_GAP - lx + 12, h: h - LINE_Y + 30 - PAD / 2 };
    lines.push(lb);
    boxes.set(l.id, lb);
  }
  const box = { id: s.id, x: x0, y: y0, w, h, router, lines, columns };
  boxes.set(s.id, box);
  return box;
}

export function layoutTopology(snap: CommSnapshot): TopologyLayout {
  const boxes = new Map<string, Rect>();
  const rows = Math.max(1, ...snap.sites.flatMap((s) => s.lines.flatMap((l) => l.collectors.map((c) => Math.ceil(c.devices.length / 2)))));
  const siteH = DEV_Y + rows * DEV.step + PAD;
  const sites: SiteBox[] = [];
  const wan: TopologyLayout['wan'] = [];
  let server: Rect;
  let w: number;
  let h: number;

  if (snap.sites.length <= 1) {
    // One site: the server on its left, so the drawing stays wide rather than tall.
    const sw = snap.sites[0] ? siteWidth(snap.sites[0]) : 0;
    const gap = 200;
    w = SERVER.w + gap + sw;
    h = siteH;
    server = { x: 0, y: h / 2 - SERVER.h / 2, w: SERVER.w, h: SERVER.h };
    if (snap.sites[0]) sites.push(placeSite(snap.sites[0], SERVER.w + gap, 0, rows, boxes));
    for (const s of sites) {
      const ex = SERVER.w + gap;
      const ry = s.router.y + s.router.h / 2;
      const sy = server.y + server.h / 2;
      wan.push({
        siteId: s.id,
        d: `M${s.router.x},${ry} L${ex},${ry} C${ex - gap / 2},${ry} ${server.w + gap / 2},${sy} ${server.w},${sy}`,
        label: [(ex + server.w) / 2 + 40, (ry + sy) / 2]
      });
    }
  } else {
    const left = snap.sites.filter((_, i) => i % 2 === 0);
    const right = snap.sites.filter((_, i) => i % 2 === 1);
    const lw = Math.max(...left.map(siteWidth));
    const rw = Math.max(0, ...right.map(siteWidth));
    const nRows = Math.ceil(snap.sites.length / 2);
    w = lw + MID + rw;
    h = nRows * siteH + (nRows - 1) * ROW_GAP;
    server = { x: lw + (MID - SERVER.w) / 2, y: h / 2 - SERVER.h / 2, w: SERVER.w, h: SERVER.h };
    snap.sites.forEach((s, i) => {
      const row = Math.floor(i / 2);
      const isLeft = i % 2 === 0;
      const sw = siteWidth(s);
      const x0 = isLeft ? lw - sw : lw + MID;
      const y0 = row * (siteH + ROW_GAP);
      const b = placeSite(s, x0, y0, rows, boxes);
      sites.push(b);
      // Leave the router on the side facing the server, along the empty header band, then bend to the server.
      const rx = isLeft ? b.router.x + b.router.w : b.router.x;
      const ry = b.router.y + b.router.h / 2;
      const ex = isLeft ? x0 + sw : x0;
      const sx = isLeft ? server.x : server.x + server.w;
      const sy = server.y + server.h / 2 + (nRows > 1 ? (row === 0 ? -90 : 90) : 0);
      const dx = (sx - ex) / 2;
      wan.push({
        siteId: s.id,
        d: `M${rx},${ry} L${ex},${ry} C${ex + dx},${ry} ${sx - dx},${sy} ${sx},${sy}`,
        label: [(rx + ex) / 2, ry - 10]
      });
    });
  }
  boxes.set('SRV-HQ', server);
  return { w, h, server, sites, wan, boxes };
}
