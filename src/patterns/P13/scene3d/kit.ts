// Building blocks of the 3D process view (D-80): materials read from the design tokens and small
// geometry helpers. Colors never appear here as values; every material takes a --hmi-3d-* token.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

/** Resolve a CSS custom property (with its var() chain) to a three.js color. */
export const tokenColor = (el: Element, name: string): THREE.Color => {
  const v = getComputedStyle(el).getPropertyValue(name).trim();
  return new THREE.Color(v || 'gray');
};

const std = (color: THREE.Color, roughness = 0.55, metalness = 0.2) => new THREE.MeshStandardMaterial({ color, roughness, metalness });

export type Materials = ReturnType<typeof createMaterials>;

export function createMaterials(el: Element) {
  const c = (n: string) => tokenColor(el, `--hmi-3d-${n}`);
  return {
    steel: std(c('steel'), 0.4, 0.75),
    dark: std(c('dark'), 0.6, 0.4),
    chrome: std(c('chrome'), 0.18, 0.85),
    ss: std(c('ss'), 0.32, 0.55),
    white: std(c('white'), 0.55, 0.05),
    motor: std(c('motor'), 0.4, 0.45),
    grate: std(c('grate'), 0.7, 0.6),
    rubber: std(c('rubber'), 0.9, 0),
    glass: new THREE.MeshPhysicalMaterial({ color: c('glass'), roughness: 0.05, metalness: 0, transmission: 0.6, transparent: true, opacity: 0.35 }),
    bag: std(c('bag'), 0.95, 0),
    pallet: std(c('pallet'), 0.85, 0),
    cell: std(c('cell'), 0.4, 0.6),
    panel: std(c('panel'), 0.5, 0.1),
    screen: std(c('screen'), 0.3, 0.2),
    sock: std(c('sock'), 0.95, 0),
    rail: std(c('rail'), 0.45, 0.3),
    band: std(c('band'), 0.5, 0.2),
    plate: std(c('steel'), 0.85, 0.1),
    paint: {
      teal: std(c('paint-teal'), 0.45, 0.35),
      blue: std(c('paint-blue'), 0.45, 0.35),
      slate: std(c('paint-slate'), 0.45, 0.35)
    }
  };
}

export const shadowed = <T extends THREE.Object3D>(m: T): T => {
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
};

export function box(w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0, r = 0.04) {
  const rr = Math.min(r, w / 2.2, h / 2.2, d / 2.2);
  const geo = rr > 0.005 ? new RoundedBoxGeometry(w, h, d, 2, rr) : new THREE.BoxGeometry(w, h, d);
  const m = shadowed(new THREE.Mesh(geo, mat));
  m.position.set(x, y, z);
  return m;
}

export function cyl(rt: number, rb: number, len: number, mat: THREE.Material, x = 0, y = 0, z = 0, axis: 'x' | 'y' | 'z' = 'y', seg = 32) {
  const m = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, len, seg), mat));
  if (axis === 'x') m.rotation.z = Math.PI / 2;
  if (axis === 'z') m.rotation.x = Math.PI / 2;
  m.position.set(x, y, z);
  return m;
}

export function dome(r: number, mat: THREE.Material, y: number, flip = false, scaleY = 0.45) {
  const m = shadowed(new THREE.Mesh(new THREE.SphereGeometry(r, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2), mat));
  m.scale.y = flip ? -scaleY : scaleY;
  m.position.y = y;
  return m;
}

export function rodBetween(a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material) {
  const d = new THREE.Vector3().subVectors(b, a);
  const len = d.length();
  const m = cyl(r, r, len, mat, 0, 0, 0, 'y', 10);
  m.position.copy(a).addScaledVector(d, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  return m;
}

export function railLine(g: THREE.Group, M: Materials, x0: number, z0: number, x1: number, z1: number, y: number) {
  const len = Math.hypot(x1 - x0, z1 - z0);
  const n = Math.max(1, Math.round(len / 0.9));
  const grp = new THREE.Group();
  grp.position.set((x0 + x1) / 2, y, (z0 + z1) / 2);
  grp.rotation.y = -Math.atan2(z1 - z0, x1 - x0);
  grp.add(box(len, 0.05, 0.05, M.rail, 0, 0.95, 0, 0));
  grp.add(box(len, 0.04, 0.04, M.rail, 0, 0.5, 0, 0));
  for (let i = 0; i <= n; i++) grp.add(box(0.05, 0.95, 0.05, M.rail, -len / 2 + (i * len) / n, 0.48, 0, 0));
  g.add(grp);
}

export function railRing(g: THREE.Group, M: Materials, r: number, y: number) {
  const t = shadowed(new THREE.Mesh(new THREE.TorusGeometry(r, 0.035, 6, 40), M.rail));
  t.rotation.x = Math.PI / 2;
  t.position.y = y;
  g.add(t);
  const t2 = t.clone();
  t2.position.y = y - 0.3;
  g.add(t2);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    g.add(box(0.04, 0.55, 0.04, M.rail, Math.cos(a) * r, y - 0.27, Math.sin(a) * r, 0));
  }
}

export function ladder(g: THREE.Group, M: Materials, x: number, z: number, y0: number, y1: number) {
  const h = y1 - y0;
  [-0.22, 0.22].forEach((dx) => g.add(box(0.05, h, 0.05, M.rail, x + dx, y0 + h / 2, z, 0)));
  for (let y = y0 + 0.3; y < y1; y += 0.32) g.add(box(0.44, 0.03, 0.03, M.rail, x, y, z, 0));
}

export function legsBraced(g: THREE.Group, M: Materials, half: number, y0: number, y1: number, r = 0.09) {
  const pts: [number, number][] = [[-half, -half], [half, -half], [half, half], [-half, half]];
  pts.forEach(([x, z]) => g.add(box(r * 2, y1 - y0, r * 2, M.steel, x, (y0 + y1) / 2, z, 0.02)));
  for (let i = 0; i < 4; i++) {
    const [x0, z0] = pts[i];
    const [x1, z1] = pts[(i + 1) % 4];
    g.add(rodBetween(new THREE.Vector3(x0, y0 + 0.2, z0), new THREE.Vector3(x1, y1 - 0.2, z1), 0.035, M.steel));
    g.add(rodBetween(new THREE.Vector3(x1, y0 + 0.2, z1), new THREE.Vector3(x0, y1 - 0.2, z0), 0.035, M.steel));
  }
}

export const loadCell = (g: THREE.Group, M: Materials, x: number, y: number, z: number) => g.add(box(0.22, 0.14, 0.22, M.cell, x, y, z, 0.02));
export const plate = (g: THREE.Group, M: Materials, w: number, d: number) => g.add(box(w, 0.12, d, M.plate, 0, 0.06, 0, 0.02));

/** A level indicator: a dark column with a fill bar whose height follows a fraction. */
export function gauge(g: THREE.Group, M: Materials, x: number, y: number, z: number, h: number) {
  const grp = new THREE.Group();
  grp.position.set(x, y, z);
  grp.add(box(0.22, h + 0.1, 0.12, M.dark, 0, h / 2, 0, 0.02));
  const fill = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1, 0.14), M.rail);
  fill.position.y = 0.05;
  grp.add(fill);
  g.add(grp);
  return { fill, h };
}
