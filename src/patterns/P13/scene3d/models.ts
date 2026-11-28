// Equipment models of the demo plant (D-80), drawn from boxes and cylinders. Ported from the earlier
// 3D process view drafts without their stack lights and glow: state is shown as chips over the
// model, never by coloring the machine. Local x is the material flow, z the depth.
import * as THREE from 'three';
import { box, cyl, dome, gauge, ladder, legsBraced, loadCell, plate, railLine, railRing, rodBetween, shadowed, type Materials } from './kit';

export interface Spin {
  obj: THREE.Object3D;
  axis: 'x' | 'y' | 'z';
  /** Radians per second at full speed; the sign gives the direction. */
  k: number;
}
export interface Model {
  group: THREE.Group;
  spins: Spin[];
  /** Height of the top of the model (m): the state chip floats above it. */
  crown: number;
  /** Level gauge whose fill follows the main tile's progress. */
  gauge?: { fill: THREE.Mesh; h: number };
}

function rollZ(g: THREE.Group, M: Materials, spins: Spin[], r: number, len: number, mat: THREE.Material, x: number, y: number, z: number, k: number, band = false) {
  const p = new THREE.Group();
  p.position.set(x, y, z);
  p.add(cyl(r, r, len, mat, 0, 0, 0, 'z', 40));
  p.add(cyl(r * 0.34, r * 0.34, len + 0.55, M.steel, 0, 0, 0, 'z', 16));
  [-1, 1].forEach((s) => p.add(cyl(r * 0.5, r * 0.5, 0.12, M.dark, 0, 0, s * (len / 2 + 0.06), 'z', 20)));
  if (band) {
    const b = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(r + 0.05, r + 0.05, len * 0.8, 40, 1, true, 0, Math.PI * 1.3), M.rubber));
    b.rotation.x = Math.PI / 2;
    p.add(b);
  }
  p.add(box(r * 0.2, 0.025, len * 0.96, M.dark, 0, r + 0.004, 0, 0));
  g.add(p);
  spins.push({ obj: p, axis: 'z', k });
}

function fan(g: THREE.Group, M: Materials, spins: Spin[], x: number, y: number, z: number, k: number) {
  const f = new THREE.Group();
  f.position.set(x, y, z);
  f.add(cyl(0.38, 0.38, 0.05, M.dark, 0, 0, 0, 'x', 20));
  [0, 1, 2, 3].forEach((i) => {
    const b = box(0.04, 0.62, 0.1, M.steel, 0, 0, 0, 0);
    b.rotation.x = (i * Math.PI) / 4;
    f.add(b);
  });
  g.add(f);
  spins.push({ obj: f, axis: 'x', k });
}

const panel = (g: THREE.Group, M: Materials, x: number, y: number, z: number, w = 0.5, h = 1.1) => {
  g.add(box(w, h, 0.35, M.panel, x, y, z, 0.03));
  g.add(box(w * 0.72, h * 0.22, 0.02, M.screen, x, y + h * 0.22, z + 0.18, 0));
};

const PAINT: Record<string, 'teal' | 'blue' | 'slate'> = {
  banbury: 'teal', mixRoll: 'blue', warmRoll: 'blue', calender: 'blue', coolRoll: 'slate', winder: 'slate',
  silo: 'slate', caco3: 'slate', filler: 'slate', weigher: 'slate', frTank: 'slate', plastStation: 'slate', plastTank: 'slate', mixer: 'slate'
};

export function buildModel(type: string, M: Materials): Model {
  const g = new THREE.Group();
  const spins: Spin[] = [];
  const body = M.paint[PAINT[type] ?? 'slate'];
  let crown = 3;
  let gg: Model['gauge'];
  switch (type) {
    case 'banbury': {
      plate(g, M, 2.9, 3.9);
      g.add(box(1.8, 1.5, 1.8, body, 0, 0.9, 0.3));
      g.add(box(1.1, 0.12, 1.3, M.steel, 1.0, 0.45, 0.3, 0.02));
      g.add(box(2.4, 1.4, 2.0, body, 0, 2.35, 0.3));
      [-0.6, 0.6].forEach((dz) => g.add(cyl(0.42, 0.42, 2.45, M.steel, 0, 2.35, 0.3 + dz, 'x', 24)));
      g.add(box(2.6, 0.12, 2.2, M.dark, 0, 1.6, 0.3, 0.02));
      g.add(box(1.6, 1.1, 1.6, body, 0, 3.6, 0.3));
      g.add(box(1.0, 0.7, 0.12, M.steel, 0, 3.7, -0.52, 0.02));
      g.add(cyl(0.24, 0.24, 2.1, M.chrome, 0, 5.2, 0.3, 'y', 20));
      g.add(box(0.75, 0.35, 0.75, M.dark, 0, 6.35, 0.3, 0.04));
      g.add(box(1.9, 1.1, 0.9, M.dark, 0, 0.8, -1.45, 0.05));
      g.add(cyl(0.45, 0.45, 1.4, M.motor, -0.1, 1.8, -1.45, 'x', 24));
      fan(g, M, spins, -0.85, 1.8, -1.45, 8);
      g.add(box(2.9, 0.1, 1.0, M.grate, 0, 2.0, 1.45, 0.02));
      railLine(g, M, -1.45, 1.95, 1.45, 1.95, 2.05);
      ladder(g, M, 1.25, 1.95, 0.1, 2.0);
      panel(g, M, -1.15, 0.7, 1.75);
      crown = 6.8;
      break;
    }
    case 'mixRoll':
    case 'warmRoll': {
      plate(g, M, 2.9, 3.9);
      g.add(box(2.7, 0.45, 3.2, M.dark, 0, 0.35, 0, 0.03));
      [-1.35, 1.35].forEach((z) => {
        [-1.05, 1.05].forEach((x) => g.add(box(0.32, 1.85, 0.45, body, x, 1.4, z)));
        g.add(box(2.42, 0.3, 0.45, body, 0, 2.25, z));
        g.add(box(2.42, 0.25, 0.45, body, 0, 0.65, z));
      });
      g.add(box(2.1, 0.16, 2.3, M.steel, 0, 0.72, 0, 0.02));
      rollZ(g, M, spins, 0.4, 2.3, M.chrome, -0.43, 1.6, 0, 2.2, type === 'mixRoll');
      rollZ(g, M, spins, 0.4, 2.3, M.chrome, 0.43, 1.6, 0, -2.6, type === 'warmRoll');
      [0.95, -0.95].forEach((z) => g.add(box(2.2, 0.06, 0.06, M.band, 0, 2.55, z, 0)));
      g.add(box(1.5, 0.9, 0.42, M.dark, 0, 0.95, -1.85, 0.04));
      g.add(cyl(0.3, 0.3, 1.05, M.motor, 0, 1.65, -1.85, 'x', 18));
      panel(g, M, 1.2, 1.0, 1.8, 0.5, 0.75);
      crown = 3.6;
      break;
    }
    case 'calender': {
      plate(g, M, 3.9, 3.9);
      g.add(box(3.6, 0.4, 3.4, M.dark, 0, 0.3, 0, 0.03));
      [-1.45, 1.45].forEach((z) => {
        [-1.2, 1.2].forEach((x) => g.add(box(0.36, 3.9, 0.45, body, x, 2.35, z)));
        g.add(box(2.76, 0.3, 0.45, body, 0, 0.6, z));
      });
      g.add(box(2.76, 0.38, 3.35, body, 0, 4.4, 0));
      ([[-0.45, 1.3], [-0.45, 2.22], [-0.45, 3.14], [0.5, 3.14]] as const).forEach(([x, y], i) => rollZ(g, M, spins, 0.44, 2.45, M.chrome, x, y, 0, i % 2 ? -1.8 : 1.8, i === 1));
      [-0.45, 0.5].forEach((x) => g.add(cyl(0.06, 0.06, 0.8, M.chrome, x, 4.85, 1.45, 'y', 10)));
      g.add(box(2.4, 1.3, 0.5, M.dark, 0, 1.1, -1.95, 0.04));
      g.add(cyl(0.38, 0.38, 1.6, M.motor, 0, 2.05, -1.95, 'x', 20));
      [-0.6, 0.6].forEach((x) => g.add(rodBetween(new THREE.Vector3(x, 1.7, -1.7), new THREE.Vector3(x * 0.6, 2.4, -1.25), 0.07, M.steel)));
      const sheet = box(1.7, 0.025, 2.0, M.rubber, 1.2, 0.93, 0, 0);
      sheet.rotation.z = 0.12;
      g.add(sheet);
      panel(g, M, -1.6, 0.95, 1.8, 0.6, 1.3);
      ladder(g, M, 1.6, 1.4, 0.1, 4.5);
      railLine(g, M, -1.3, 1.65, 1.3, 1.65, 4.6);
      crown = 5.2;
      break;
    }
    case 'coolRoll': {
      plate(g, M, 5.9, 3.9);
      g.add(box(5.6, 0.3, 3.0, M.dark, 0, 0.25, 0, 0.03));
      [-1.3, 1.3].forEach((z) => {
        g.add(box(5.4, 0.18, 0.25, body, 0, 0.8, z));
        g.add(box(5.4, 0.18, 0.25, body, 0, 2.7, z));
        [-2.6, -1.3, 0, 1.3, 2.6].forEach((x) => g.add(box(0.18, 2.4, 0.25, body, x, 1.6, z, 0.02)));
      });
      const xs = [-2.2, -1.1, 0, 1.1, 2.2];
      xs.forEach((x, i) => rollZ(g, M, spins, 0.45, 2.3, M.chrome, x, i % 2 ? 2.1 : 1.3, 0, i % 2 ? -1.6 : 1.6));
      for (let i = 0; i < xs.length - 1; i++) {
        const y1 = i % 2 ? 2.1 : 1.3;
        const y2 = i % 2 ? 1.3 : 2.1;
        const s = box(Math.hypot(1.1, y2 - y1), 0.022, 2.0, M.rubber, (xs[i] + xs[i + 1]) / 2, (y1 + y2) / 2, 0, 0);
        s.rotation.z = Math.atan2(y2 - y1, 1.1);
        g.add(s);
      }
      [-1.0, -1.25].forEach((z) => g.add(cyl(0.09, 0.09, 5.4, M.motor, 0, 3.05, z, 'x', 12)));
      xs.forEach((x) => g.add(cyl(0.05, 0.05, 0.9, M.motor, x, 2.6, -1.12, 'y', 8)));
      crown = 3.6;
      break;
    }
    case 'winder': {
      plate(g, M, 2.9, 3.9);
      g.add(box(2.7, 0.3, 3.2, M.dark, 0, 0.25, 0, 0.03));
      [-1.35, 1.35].forEach((z) => {
        const a1 = box(0.3, 2.4, 0.3, body, -0.4, 1.45, z);
        a1.rotation.z = 0.25;
        g.add(a1);
        const a2 = box(0.3, 2.4, 0.3, body, 0.4, 1.45, z);
        a2.rotation.z = -0.25;
        g.add(a2);
        g.add(box(1.3, 0.2, 0.32, body, 0, 0.5, z));
      });
      rollZ(g, M, spins, 0.78, 2.3, M.rubber, 0, 1.8, 0, 1.2);
      rollZ(g, M, spins, 0.32, 2.3, M.paint.blue, -0.95, 2.6, 0, -2.4);
      panel(g, M, 1.1, 0.95, 1.6, 0.7, 1.4);
      g.add(cyl(0.26, 0.26, 0.8, M.motor, 0, 1.8, -1.75, 'z', 18));
      crown = 3.6;
      break;
    }
    case 'silo': {
      plate(g, M, 2.9, 2.9);
      legsBraced(g, M, 0.95, 0.12, 3.0);
      g.add(cyl(1.25, 0.25, 1.6, body, 0, 2.6, 0, 'y', 40));
      g.add(cyl(1.25, 1.25, 4.4, body, 0, 5.6, 0, 'y', 40));
      for (let y = 3.8; y < 7.8; y += 0.7) g.add(cyl(1.28, 1.28, 0.06, M.steel, 0, y, 0, 'y', 40));
      g.add(cyl(1.27, 1.27, 0.35, M.band, 0, 7.2, 0, 'y', 40));
      g.add(cyl(1.3, 0.2, 0.6, body, 0, 8.1, 0, 'y', 40));
      railRing(g, M, 1.25, 8.4);
      g.add(box(0.7, 0.55, 0.5, M.white, 0.2, 8.4, -0.3));
      [-0.1, 0.15, 0.4].forEach((x) => g.add(cyl(0.07, 0.07, 0.35, M.sock, x, 8.85, -0.3, 'y', 10)));
      g.add(cyl(0.1, 0.1, 1.4, M.steel, -0.85, 8.4, 0.5, 'y', 12));
      g.add(box(0.4, 0.35, 0.4, M.dark, 0, 1.6, 0, 0.04));
      g.add(cyl(0.13, 0.13, 0.45, M.motor, 0.38, 1.6, 0, 'x', 14));
      ladder(g, M, 0, 1.35, 0.12, 8.3);
      [-0.75, 0.75].forEach((x) => {
        g.add(cyl(0.32, 0.1, 0.45, M.ss, x, 0.85, -0.55, 'y', 20));
        g.add(cyl(0.32, 0.32, 0.35, M.ss, x, 1.25, -0.55, 'y', 20));
        loadCell(g, M, x, 0.52, -0.55);
      });
      gg = gauge(g, M, 1.3, 3.2, 0.9, 3.6);
      crown = 8.6;
      break;
    }
    case 'caco3':
    case 'weigher': {
      const big = type === 'weigher';
      const y0 = big ? 2.4 : 1.7;
      const hh = big ? 1.4 : 1.1;
      const hw = big ? 1.5 : 1.25;
      plate(g, M, 1.9, 1.9);
      legsBraced(g, M, 0.75, 0.12, y0 + 0.1, 0.08);
      g.add(box(1.75, 0.12, 1.75, M.grate, 0, y0 + 0.12, 0, 0.02));
      ([[-0.55, -0.55], [0.55, -0.55], [0.55, 0.55], [-0.55, 0.55]] as const).forEach(([x, z]) => loadCell(g, M, x, y0 + 0.25, z));
      const hop = cyl(hw * 0.62, 0.16, 1.0, body, 0, y0 + 0.4, 0, 'y', 4);
      hop.rotation.y = Math.PI / 4;
      g.add(hop);
      g.add(box(hw * 0.88, hh, hw * 0.88, body, 0, y0 + 0.9 + hh / 2, 0, 0.05));
      g.add(box(hw * 0.9, 0.2, hw * 0.9, M.band, 0, y0 + 0.9 + hh - 0.15, 0, 0.03));
      g.add(box(hw * 0.95, 0.08, hw * 0.95, M.steel, 0, y0 + 0.95 + hh, 0, 0.02));
      g.add(cyl(0.12, 0.12, 0.5, M.sock, 0.3, y0 + 1.3 + hh, -0.25, 'y', 12));
      g.add(cyl(0.16, 0.16, 0.25, M.dark, 0, y0 - 0.2, 0, 'y', 16));
      panel(g, M, -0.85, 1.0, 0.85, 0.36, 0.5);
      gg = gauge(g, M, 0.95, y0 + 0.9, 0.95, hh);
      crown = y0 + 1.6 + hh;
      break;
    }
    case 'filler': {
      plate(g, M, 1.9, 1.9);
      g.add(box(1.4, 1.0, 1.3, body, 0, 0.62, 0.1, 0.05));
      const tray = box(1.5, 0.08, 1.0, M.grate, 0, 1.2, 0.35, 0.02);
      tray.rotation.x = 0.18;
      g.add(tray);
      g.add(box(1.5, 1.2, 0.5, M.white, 0, 1.75, -0.45, 0.06));
      g.add(box(1.4, 0.1, 0.7, M.white, 0, 2.3, -0.2, 0.03));
      [-0.45, -0.15, 0.15, 0.45].forEach((x) => g.add(cyl(0.11, 0.11, 0.7, M.sock, x, 2.75, -0.45, 'y', 12)));
      g.add(box(1.5, 0.12, 0.5, M.dark, 0, 3.15, -0.45, 0.03));
      const pal = new THREE.Group();
      pal.position.set(0.9, 0, 0.85);
      pal.add(box(0.8, 0.12, 0.7, M.pallet, 0, 0.06, 0, 0.01));
      for (let i = 0; i < 3; i++) pal.add(box(0.7, 0.18, 0.55, M.bag, 0, 0.21 + i * 0.19, 0, 0.07));
      g.add(pal);
      crown = 3.3;
      break;
    }
    case 'frTank': {
      plate(g, M, 1.9, 1.9);
      ([[-0.55, -0.55], [0.55, -0.55], [0.55, 0.55], [-0.55, 0.55]] as const).forEach(([x, z]) => g.add(box(0.1, 1.0, 0.1, M.steel, x, 0.6, z, 0)));
      g.add(dome(0.8, body, 1.15, true, 0.35));
      g.add(cyl(0.8, 0.8, 2.6, body, 0, 2.45, 0, 'y', 36));
      g.add(dome(0.8, body, 3.75, false, 0.35));
      g.add(cyl(0.82, 0.82, 0.3, M.band, 0, 3.2, 0, 'y', 36));
      g.add(cyl(0.06, 0.06, 2.2, M.glass, 0.83, 2.45, 0, 'y', 8));
      g.add(box(0.12, 0.8, 0.12, M.steel, 0.6, 4.25, 0, 0));
      g.add(box(0.3, 0.2, 0.3, M.dark, 0.6, 4.6, 0, 0.03));
      g.add(cyl(0.18, 0.18, 0.4, M.motor, -0.55, 0.3, 0.65, 'x', 14));
      gg = gauge(g, M, -0.95, 1.2, 0, 2.4);
      crown = 4.8;
      break;
    }
    case 'plastStation': {
      plate(g, M, 3.9, 2.9);
      g.add(box(3.6, 0.15, 1.6, M.grate, 0, 1.2, -0.4, 0.02));
      ([[-1.7, -1.1], [1.7, -1.1], [-1.7, 0.3], [1.7, 0.3]] as const).forEach(([x, z]) => g.add(box(0.12, 1.2, 0.12, M.steel, x, 0.6, z, 0)));
      railLine(g, M, -1.8, 0.4, 1.8, 0.4, 1.25);
      [-1.15, 0, 1.15].forEach((x) => {
        g.add(cyl(0.42, 0.42, 1.3, M.ss, x, 2.1, -0.45, 'y', 28));
        g.add(cyl(0.42, 0.12, 0.35, M.ss, x, 1.32, -0.45, 'y', 28));
        const dm = dome(0.42, M.ss, 2.75, false, 0.35);
        dm.position.x = x;
        dm.position.z = -0.45;
        g.add(dm);
        g.add(cyl(0.43, 0.43, 0.14, M.band, x, 2.45, -0.45, 'y', 28));
        loadCell(g, M, x - 0.35, 1.35, -0.45);
        loadCell(g, M, x + 0.35, 1.35, -0.45);
      });
      g.add(cyl(0.07, 0.07, 3.0, M.chrome, 0, 0.7, -0.45, 'x', 10));
      g.add(box(0.8, 0.5, 0.6, M.dark, 1.2, 0.3, 0.95, 0.04));
      g.add(cyl(0.2, 0.2, 0.55, M.motor, 0.6, 0.35, 0.95, 'x', 14));
      panel(g, M, -1.45, 0.65, 1.15, 0.5, 1.2);
      gg = gauge(g, M, 1.85, 1.3, -1.25, 1.4);
      crown = 3.9;
      break;
    }
    case 'plastTank': {
      plate(g, M, 3.9, 1.9);
      [-1.1, 1.1].forEach((x) => g.add(box(0.3, 0.7, 1.4, M.dark, x, 0.45, 0, 0.03)));
      g.add(cyl(0.85, 0.85, 3.0, body, 0, 1.4, 0, 'x', 36));
      [-1.5, 1.5].forEach((x) => {
        const d = dome(0.85, body, 0, false, 0.35);
        d.rotation.z = x < 0 ? Math.PI / 2 : -Math.PI / 2;
        d.position.set(x, 1.4, 0);
        g.add(d);
      });
      g.add(cyl(0.87, 0.87, 0.3, M.band, 0.6, 1.4, 0, 'x', 36));
      g.add(cyl(0.2, 0.2, 0.3, M.steel, -0.6, 2.35, 0, 'y', 16));
      ladder(g, M, 0.4, 0.95, 0.12, 2.3);
      crown = 2.6;
      break;
    }
    case 'mixer': {
      plate(g, M, 5.9, 3.9);
      const deckY = 2.6;
      ([[-2.7, -1.6], [-0.4, -1.6], [-2.7, 1.2], [-0.4, 1.2]] as const).forEach(([x, z]) => g.add(box(0.16, deckY, 0.16, M.steel, x, deckY / 2, z, 0)));
      g.add(box(2.6, 0.15, 3.1, M.grate, -1.55, deckY, -0.2, 0.02));
      railLine(g, M, -2.8, 1.3, -0.3, 1.3, deckY);
      railLine(g, M, -2.8, -1.7, -0.3, -1.7, deckY);
      railLine(g, M, -2.8, -1.7, -2.8, 1.3, deckY);
      for (let i = 0; i < 9; i++) g.add(box(0.75, 0.06, 0.3, M.grate, -0.05, 0.25 + i * 0.27, 1.75 - i * 0.3, 0.01));
      const hx = -1.6;
      const hz = -0.3;
      g.add(cyl(0.95, 0.95, 1.5, M.ss, hx, deckY + 0.85, hz, 'y', 40));
      [0.35, 0.85, 1.35].forEach((dy) => g.add(cyl(0.98, 0.98, 0.07, M.steel, hx, deckY + dy, hz, 'y', 40)));
      g.add(cyl(0.95, 0.75, 0.4, M.ss, hx, deckY - 0.1, hz, 'y', 40));
      g.add(cyl(1.02, 1.02, 0.16, M.band, hx, deckY + 1.68, hz, 'y', 40));
      const glassDome = dome(0.55, M.glass, deckY + 1.76, false, 0.55);
      glassDome.position.x = hx;
      glassDome.position.z = hz;
      g.add(glassDome);
      const blade = new THREE.Group();
      blade.position.set(hx, deckY + 1.6, hz);
      [0, 1, 2].forEach((i) => {
        const b = box(1.2, 0.05, 0.16, M.chrome, 0, 0, 0, 0.02);
        b.rotation.y = (i * Math.PI) / 3;
        b.rotation.x = 0.25;
        blade.add(b);
      });
      g.add(blade);
      spins.push({ obj: blade, axis: 'y', k: 9 });
      g.add(cyl(0.12, 0.12, 1.3, M.steel, hx + 0.55, deckY + 2.4, hz - 0.45, 'y', 12));
      g.add(cyl(0.26, 0.26, 0.9, M.sock, hx + 0.55, deckY + 3.3, hz - 0.45, 'y', 16));
      g.add(cyl(0.45, 0.45, 1.3, M.motor, hx - 0.1, 0.8, -1.35, 'x', 24));
      fan(g, M, spins, hx - 0.8, 0.8, -1.35, 10);
      g.add(box(0.9, 0.7, 0.9, M.dark, hx, 1.9, hz, 0.05));
      g.add(rodBetween(new THREE.Vector3(hx + 0.9, deckY + 0.3, hz), new THREE.Vector3(0.9, 2.0, hz), 0.2, M.ss));
      const cx = 1.6;
      const cz = -0.2;
      ([[-0.9, -0.9], [0.9, -0.9], [-0.9, 0.9], [0.9, 0.9]] as const).forEach(([dx, dz]) => g.add(cyl(0.12, 0.12, 0.9, M.steel, cx + dx, 0.45, cz + dz, 'y', 8)));
      g.add(cyl(1.3, 1.3, 1.2, M.ss, cx, 1.5, cz, 'y', 44));
      g.add(cyl(1.33, 1.33, 0.1, M.band, cx, 2.12, cz, 'y', 44));
      g.add(cyl(1.32, 1.32, 0.1, M.steel, cx, 1.0, cz, 'y', 44));
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        g.add(box(0.05, 1.1, 0.05, M.steel, cx + Math.cos(a) * 1.31, 1.5, cz + Math.sin(a) * 1.31, 0));
      }
      const agit = new THREE.Group();
      agit.position.set(cx, 2.35, cz);
      agit.add(cyl(0.08, 0.08, 0.6, M.steel, 0, 0.3, 0, 'y', 10));
      [0, 1].forEach((i) => {
        const b = box(1.9, 0.05, 0.12, M.chrome, 0, -0.1, 0, 0.02);
        b.rotation.y = (i * Math.PI) / 2;
        agit.add(b);
      });
      g.add(agit);
      spins.push({ obj: agit, axis: 'y', k: 2 });
      g.add(box(0.5, 0.4, 0.5, M.dark, cx, 2.8, cz, 0.04));
      panel(g, M, 2.6, 0.7, 1.6, 0.5, 1.1);
      crown = 6.4;
      break;
    }
    default: {
      plate(g, M, 1.9, 1.9);
      g.add(box(1.8, 0.3, 1.2, M.dark, 0, 0.25, 0, 0.03));
      crown = 1.5;
    }
  }
  return { group: g, spins, crown, gauge: gg };
}
