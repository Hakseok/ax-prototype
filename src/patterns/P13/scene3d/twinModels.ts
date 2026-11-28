// Calender line models of the live twin (D-81), procedural, 1 unit = 1 m. Two sets:
//  - realistic: the structure of real rubber calender line machines (internal mixer with chamber,
//    drop door, hopper and ram; two-roll mills with cast frames; inverted-L 4-roll calender with
//    cardan drive; cooling drums; wind-up with liner let-off), ported from the photoreal draft.
//  - factory: the same machines as enclosed white cabinets with guards (digital factory draft).
// Stack lights, emissive screens and red/yellow safety paint of the drafts are left out: state is a
// chip over the machine, never a color on the model. Every material reads a --hmi-3d-* token.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { box, createMaterials, cyl, ladder, rodBetween, shadowed, tokenColor, type Materials } from './kit';
import type { Spin } from './models';

export type TwinMaterials = ReturnType<typeof createTwinMaterials>;

const std = (color: THREE.Color, roughness = 0.55, metalness = 0.2) => new THREE.MeshStandardMaterial({ color, roughness, metalness });

export function createTwinMaterials(el: Element) {
  const c = (n: string) => tokenColor(el, `--hmi-3d-${n}`);
  const base: Materials = createMaterials(el);
  return {
    ...base,
    frame: std(c('frame'), 0.42, 0.35),
    accent: std(c('accent'), 0.45, 0.35),
    cast: std(c('cast'), 0.6, 0.45),
    journal: std(c('journal'), 0.25, 0.95),
    hose: std(c('hose'), 0.7, 0.05),
    water: std(c('water'), 0.4, 0.3),
    hot: std(c('hot'), 0.6, 0.2),
    guard: std(c('guard'), 0.45, 0.2),
    deck: std(c('deck'), 0.5, 0.7),
    liner: new THREE.MeshStandardMaterial({ color: c('liner'), roughness: 0.3, transparent: true, opacity: 0.35 }),
    shield: new THREE.MeshStandardMaterial({ color: c('glass'), roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.22, depthWrite: false }),
    cabinet: std(c('cabinet'), 0.42, 0.12),
    trim: std(c('trim'), 0.45, 0.25),
    plinth: std(c('plinth'), 0.6, 0.35),
    alu: std(c('alu'), 0.32, 0.85)
  };
}

export interface TwinModel {
  group: THREE.Group;
  spins: Spin[];
  /** Height of the top of the model (m): the state chip floats above it. */
  crown: number;
  /** The winder's wind-up roll: its x/y scale follows the roll diameter. */
  windRoll?: THREE.Object3D;
}

type M = TwinMaterials;
type V3 = [number, number, number];

// ---------- part helpers ----------

const hexGeo = new THREE.CylinderGeometry(0.03, 0.03, 0.04, 6);
function bolts(g: THREE.Group, R: M, n: number, r: number, x: number, y: number, z: number, axis: 'x' | 'y' | 'z' = 'z', size = 1) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const m = new THREE.Mesh(hexGeo, R.steel);
    m.scale.setScalar(size);
    if (axis === 'z') {
      m.rotation.x = Math.PI / 2;
      m.position.set(x + Math.cos(a) * r, y + Math.sin(a) * r, z);
    } else if (axis === 'x') {
      m.rotation.z = Math.PI / 2;
      m.position.set(x, y + Math.sin(a) * r, z + Math.cos(a) * r);
    } else m.position.set(x + Math.cos(a) * r, y, z + Math.sin(a) * r);
    g.add(m);
  }
}

function extrude(shape: THREE.Shape, depth: number, mat: THREE.Material, bevel = 0.015) {
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1, curveSegments: 12 });
  geo.translate(0, 0, -depth / 2);
  return shadowed(new THREE.Mesh(geo, mat));
}

function roundRect(target: THREE.Shape | THREE.Path, x0: number, y0: number, x1: number, y1: number, r: number) {
  target.moveTo(x0 + r, y0);
  target.lineTo(x1 - r, y0);
  target.quadraticCurveTo(x1, y0, x1, y0 + r);
  target.lineTo(x1, y1 - r);
  target.quadraticCurveTo(x1, y1, x1 - r, y1);
  target.lineTo(x0 + r, y1);
  target.quadraticCurveTo(x0, y1, x0, y1 - r);
  target.lineTo(x0, y0 + r);
  target.quadraticCurveTo(x0, y0, x0 + r, y0);
  return target;
}
const rectShape = (x0: number, y0: number, x1: number, y1: number, r = 0.05) => roundRect(new THREE.Shape(), x0, y0, x1, y1, r) as THREE.Shape;
const rectHole = (x0: number, y0: number, x1: number, y1: number, r = 0.04) => roundRect(new THREE.Path(), x0, y0, x1, y1, r) as THREE.Path;

function iBeam(g: THREE.Group, R: M, len: number, x: number, y: number, z: number, axis: 'x' | 'y' | 'z' = 'y', h = 0.22, b = 0.2) {
  const s = new THREE.Shape();
  const tw = 0.018;
  const tf = 0.025;
  s.moveTo(-b / 2, -h / 2);
  [[b / 2, -h / 2], [b / 2, -h / 2 + tf], [tw / 2, -h / 2 + tf], [tw / 2, h / 2 - tf], [b / 2, h / 2 - tf], [b / 2, h / 2], [-b / 2, h / 2], [-b / 2, h / 2 - tf], [-tw / 2, h / 2 - tf], [-tw / 2, -h / 2 + tf], [-b / 2, -h / 2 + tf]].forEach(([px, py]) => s.lineTo(px, py));
  s.closePath();
  const m = extrude(s, len, R.cast, 0);
  if (axis === 'y') m.rotation.x = Math.PI / 2;
  else if (axis === 'x') m.rotation.y = Math.PI / 2;
  m.position.set(x, y, z);
  g.add(m);
}

function tube(g: THREE.Group, pts: V3[], r: number, mat: THREE.Material, seg = 24) {
  const c = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), false, 'catmullrom', 0.15);
  g.add(shadowed(new THREE.Mesh(new THREE.TubeGeometry(c, seg, r, 8, false), mat)));
}

function pipeRun(g: THREE.Group, pts: V3[], r: number, mat: THREE.Material) {
  for (let i = 0; i < pts.length - 1; i++) g.add(rodBetween(new THREE.Vector3(...pts[i]), new THREE.Vector3(...pts[i + 1]), r, mat));
  for (let i = 1; i < pts.length - 1; i++) {
    const e = shadowed(new THREE.Mesh(new THREE.SphereGeometry(r * 1.05, 10, 6), mat));
    e.position.set(...pts[i]);
    g.add(e);
  }
}

/** Hydraulic cylinder: barrel 60 %, chrome rod, clevis ends. */
function hydCyl(g: THREE.Group, R: M, a: V3, b: V3, r = 0.06) {
  const A = new THREE.Vector3(...a);
  const B = new THREE.Vector3(...b);
  const mid = A.clone().lerp(B, 0.6);
  g.add(rodBetween(A, mid, r, R.motor), rodBetween(mid, B, r * 0.45, R.chrome));
  [A, B].forEach((p) => {
    const c = shadowed(new THREE.Mesh(new THREE.SphereGeometry(r * 0.9, 8, 6), R.dark));
    c.position.copy(p);
    g.add(c);
  });
}

/** Totally enclosed fan-cooled motor: finned body, fan cover, terminal box, feet. */
function motor(g: THREE.Group, R: M, len: number, r: number, x: number, y: number, z: number, axis: 'x' | 'z' = 'x', dir = 1) {
  const grp = new THREE.Group();
  grp.position.set(x, y, z);
  if (axis === 'z') grp.rotation.y = Math.PI / 2;
  if (dir < 0) grp.rotation.y += Math.PI;
  grp.add(cyl(r, r, len, R.motor, 0, 0, 0, 'x', 24));
  for (let i = 0; i < 7; i++) grp.add(cyl(r * 1.08, r * 1.08, 0.025, R.motor, -len / 2 + 0.1 + (i * (len - 0.2)) / 6, 0, 0, 'x', 24));
  grp.add(cyl(r * 1.04, r * 0.98, 0.22, R.motor, -len / 2 - 0.12, 0, 0, 'x', 24));
  grp.add(cyl(r * 0.85, r * 0.85, 0.06, R.dark, len / 2 + 0.02, 0, 0, 'x', 20));
  grp.add(cyl(r * 0.22, r * 0.22, 0.25, R.steel, len / 2 + 0.15, 0, 0, 'x', 12));
  grp.add(box(r * 0.8, r * 0.5, r * 0.7, R.motor, 0.1, r * 1.2, 0, 0.02));
  [-1, 1].forEach((s) => grp.add(box(len * 0.7, 0.06, 0.14, R.dark, 0, -r * 0.95, s * r * 0.7, 0)));
  g.add(grp);
}

function gearbox(g: THREE.Group, R: M, w: number, h: number, d: number, x: number, y: number, z: number) {
  const grp = new THREE.Group();
  grp.position.set(x, y, z);
  grp.add(box(w, h, d, R.cast, 0, 0, 0, 0.06));
  grp.add(box(w + 0.08, 0.06, d + 0.08, R.cast, 0, -h / 2 + 0.03, 0, 0.02));
  grp.add(box(w + 0.04, 0.05, d + 0.04, R.cast, 0, h * 0.1, 0, 0.02));
  for (let i = 0; i < 5; i++) grp.add(box(0.03, h * 0.8, 0.05, R.cast, -w / 2 + (w * (i + 0.5)) / 5, 0, d / 2 + 0.02, 0));
  g.add(grp);
}

function couplingGuard(g: THREE.Group, R: M, len: number, r: number, x: number, y: number, z: number, axis: 'x' | 'z' = 'x') {
  const m = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 16, 1, false, 0, Math.PI), R.guard));
  if (axis === 'x') m.rotation.z = Math.PI / 2;
  else m.rotation.x = Math.PI / 2;
  m.position.set(x, y, z);
  g.add(m);
}

function handrail(g: THREE.Group, R: M, pts: [number, number][], y: number) {
  const P = pts.map(([x, z]) => new THREE.Vector3(x, y, z));
  for (let i = 0; i < P.length - 1; i++) {
    const a = P[i];
    const b = P[i + 1];
    const n = Math.max(1, Math.round(a.distanceTo(b) / 1.2));
    g.add(rodBetween(a.clone().setY(y + 1.05), b.clone().setY(y + 1.05), 0.022, R.guard));
    g.add(rodBetween(a.clone().setY(y + 0.55), b.clone().setY(y + 0.55), 0.016, R.guard));
    for (let k = 0; k <= n; k++) {
      const p = a.clone().lerp(b, k / n);
      g.add(rodBetween(p, p.clone().setY(y + 1.05), 0.02, R.guard));
    }
  }
}

/** Stringers and treads rising toward -z. */
function stairs(g: THREE.Group, R: M, x: number, z: number, h: number, w: number) {
  const n = Math.round(h / 0.2);
  const run = n * 0.25;
  for (let i = 0; i < n; i++) g.add(box(w, 0.035, 0.24, R.grate, x, ((i + 1) * h) / n - 0.02, z - (i * 0.25 + 0.12), 0));
  [-w / 2, w / 2].forEach((dx) => g.add(rodBetween(new THREE.Vector3(x + dx, 0, z), new THREE.Vector3(x + dx, h, z - run), 0.05, R.cast)));
  [-w / 2 - 0.03, w / 2 + 0.03].forEach((dx) => g.add(rodBetween(new THREE.Vector3(x + dx, 0.95, z), new THREE.Vector3(x + dx, h + 0.95, z - run), 0.02, R.guard)));
}

/** Operator panel on a swivel arm. */
function pendant(g: THREE.Group, R: M, x: number, y: number, z: number, rotY = 0) {
  const p = new THREE.Group();
  p.position.set(x, y, z);
  p.rotation.y = rotY;
  p.add(cyl(0.04, 0.04, 0.9, R.steel, 0, 0.45, 0, 'y', 8));
  p.add(rodBetween(new THREE.Vector3(0, 0.9, 0), new THREE.Vector3(0, 0.9, 0.45), 0.035, R.steel));
  p.add(box(0.5, 0.4, 0.14, R.panel, 0, 0.75, 0.52, 0.03));
  p.add(box(0.36, 0.22, 0.01, R.screen, 0, 0.8, 0.595, 0));
  g.add(p);
}

/** Roll with face, journals and bearing seats; spins around local z. */
function rollR(g: THREE.Group, R: M, spins: Spin[], r: number, face: number, x: number, y: number, z: number, k: number, opts: { mat?: THREE.Material; jl?: number; band?: boolean } = {}) {
  const p = new THREE.Group();
  p.position.set(x, y, z);
  const jl = opts.jl ?? 0.5;
  p.add(cyl(r, r, face, opts.mat ?? R.chrome, 0, 0, 0, 'z', 40));
  [-1, 1].forEach((s) => {
    p.add(cyl(r * 0.92, r, 0.04, R.journal, 0, 0, s * (face / 2 + 0.02), 'z', 32));
    p.add(cyl(r * 0.45, r * 0.45, jl, R.journal, 0, 0, s * (face / 2 + jl / 2), 'z', 20));
  });
  // A dark line on the face makes the rotation visible.
  p.add(box(r * 0.12, 0.012, face * 0.98, R.dark, 0, r + 0.002, 0, 0));
  if (opts.band) {
    const b = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(r + 0.04, r + 0.04, face * 0.85, 40, 1, true, 0, Math.PI * 1.35), R.rubber));
    b.rotation.x = Math.PI / 2;
    p.add(b);
  }
  g.add(p);
  spins.push({ obj: p, axis: 'z', k });
  return p;
}

/** Rotary joint at a roll end with a hose down to the floor manifold. */
function rotaryJoint(g: THREE.Group, R: M, x: number, y: number, z: number, dz: number, mat: THREE.Material) {
  g.add(cyl(0.07, 0.07, 0.18, R.steel, x, y, z + dz * 0.09, 'z', 12));
  g.add(cyl(0.09, 0.09, 0.06, R.dark, x, y, z + dz * 0.2, 'z', 12));
  tube(g, [[x, y, z + dz * 0.22], [x + 0.05, y - 0.25, z + dz * 0.45], [x + 0.1, 0.6, z + dz * 0.55], [x + 0.1, 0.15, z + dz * 0.6]], 0.03, mat);
}

function frameRect(g: THREE.Group, R: M, w: number, h: number, z: number, yc: number) {
  [-w / 2, w / 2].forEach((x) => g.add(box(0.05, h, 0.05, R.guard, x, yc, z, 0)));
  [yc - h / 2, yc + h / 2].forEach((y) => g.add(box(w, 0.05, 0.05, R.guard, 0, y, z, 0)));
}

// ---------- realistic models ----------

export function buildRealModel(type: string, R: M): TwinModel {
  const g = new THREE.Group();
  const spins: Spin[] = [];
  const body = R.frame;
  const accent = R.accent;
  let crown = 3;
  let windRoll: THREE.Object3D | undefined;
  switch (type) {
    case 'banbury': {
      // Steel support structure and deck: the mixer sits upstairs, the batch drops to the conveyor below.
      const deckY = 2.0;
      ([[-1.55, -2.05], [1.55, -2.05], [-1.55, 1.85], [1.55, 1.85]] as const).forEach(([x, z]) => iBeam(g, R, deckY, x, deckY / 2, z, 'y'));
      [-2.05, 1.85].forEach((z) => iBeam(g, R, 3.3, 0, deckY - 0.11, z, 'x'));
      [-1.55, 1.55].forEach((x) => iBeam(g, R, 4.1, x, deckY - 0.11, -0.1, 'z'));
      g.add(box(3.4, 0.05, 4.3, R.deck, 0, deckY + 0.025, -0.1, 0));
      handrail(g, R, [[-1.65, -0.7], [-1.65, -2.2], [1.65, -2.2], [1.65, 2.0], [-1.65, 2.0], [-1.65, 0.7]], deckY + 0.05);
      stairs(g, R, -2.1, 2.5, deckY, 0.75);
      // Mixing chamber: body, two rotor housings and thick end frames with dust stops.
      const cy = deckY + 0.75;
      g.add(box(1.7, 1.2, 1.7, body, 0, cy, 0, 0.05));
      [-0.42, 0.42].forEach((x) => g.add(cyl(0.55, 0.55, 1.7, body, x, cy - 0.05, 0, 'z', 32)));
      [-0.95, 0.95].forEach((z) => {
        g.add(box(2.3, 1.55, 0.18, accent, 0, cy, z, 0.04));
        [-0.42, 0.42].forEach((x) => {
          g.add(cyl(0.2, 0.2, 0.16, R.dark, x, cy - 0.05, z + Math.sign(z) * 0.16, 'z', 20));
          bolts(g, R, 8, 0.26, x, cy - 0.05, z + Math.sign(z) * 0.1, 'z');
        });
      });
      // Drop door under the chamber, its actuator and the batch-off chute.
      g.add(box(1.0, 0.25, 1.5, accent, 0, deckY - 0.25, 0, 0.04));
      g.add(cyl(0.16, 0.16, 0.5, R.motor, 0.75, deckY - 0.3, 0.75, 'x', 14));
      const chute = box(1.0, 0.04, 1.3, R.steel, 0.9, 1.45, 0, 0);
      chute.rotation.z = -0.55;
      g.add(chute);
      // Hopper with a tilted feed door and its cylinder.
      g.add(box(1.5, 0.9, 1.4, body, 0, deckY + 1.8, 0, 0.04));
      const door = box(1.1, 0.06, 0.9, accent, 0, deckY + 2.0, 1.05, 0.02);
      door.rotation.x = -0.6;
      g.add(door);
      hydCyl(g, R, [0.55, deckY + 1.45, 0.75], [0.55, deckY + 2.05, 1.2], 0.04);
      // Ram cylinder with tie rods, cap and air line.
      g.add(box(1.0, 0.12, 1.0, R.dark, 0, deckY + 2.3, 0, 0.02));
      g.add(cyl(0.34, 0.34, 1.9, R.motor, 0, deckY + 3.3, 0, 'y', 28));
      g.add(box(0.9, 0.14, 0.9, R.dark, 0, deckY + 4.3, 0, 0.03));
      ([[-0.38, -0.38], [0.38, -0.38], [0.38, 0.38], [-0.38, 0.38]] as const).forEach(([x, z]) => g.add(cyl(0.025, 0.025, 1.95, R.steel, x, deckY + 3.3, z, 'y', 8)));
      tube(g, [[0.45, deckY + 4.3, 0], [0.75, deckY + 4.1, 0.2], [1.0, deckY + 2.4, 0.4], [1.2, deckY + 0.3, 0.5]], 0.035, R.hose);
      // Dust duct rising from the hopper.
      pipeRun(g, [[-0.4, deckY + 2.25, -0.45], [-0.4, deckY + 2.9, -0.45], [-0.4, deckY + 2.9, -1.7], [-0.4, 6.9, -1.7]], 0.16, R.ss);
      // Drive: gear reducer, couplings and the main motor on the deck behind the chamber.
      gearbox(g, R, 1.5, 1.1, 0.75, -0.25, deckY + 0.6, -1.65);
      [-0.42, 0.42].forEach((x) => couplingGuard(g, R, 0.4, 0.18, x, cy - 0.05, -1.17, 'z'));
      couplingGuard(g, R, 0.4, 0.2, 0.75, deckY + 0.55, -1.65, 'x');
      motor(g, R, 1.0, 0.36, 1.15, deckY + 0.42, -1.6, 'x', -1);
      // Cooling water manifold to the end frames.
      pipeRun(g, [[-1.35, 0.2, 1.5], [-1.35, deckY + 0.4, 1.5], [-1.35, deckY + 0.4, -1.4]], 0.045, R.water);
      pendant(g, R, 1.2, deckY, 1.5, -0.5);
      crown = 7.1;
      break;
    }
    case 'mixRoll':
    case 'warmRoll': {
      const r = 0.3;
      const face = 1.7;
      const ry = 1.25;
      g.add(box(3.2, 0.32, 2.9, R.cast, 0, 0.16, 0, 0.04));
      [-1.12, 1.12].forEach((z) => {
        // Cast side frame with a bearing window, cap and bearing housings.
        const s = new THREE.Shape();
        s.moveTo(-1.25, 0.3);
        s.lineTo(1.25, 0.3);
        s.lineTo(1.05, 1.95);
        s.quadraticCurveTo(1.0, 2.1, 0.85, 2.1);
        s.lineTo(-0.85, 2.1);
        s.quadraticCurveTo(-1.0, 2.1, -1.05, 1.95);
        s.closePath();
        s.holes.push(rectHole(-0.72, 0.88, 0.72, 1.62));
        const f = extrude(s, 0.26, body);
        f.position.z = z;
        g.add(f);
        g.add(box(1.9, 0.14, 0.34, accent, 0, 2.17, z, 0.03));
        [-r - 0.03, r + 0.03].forEach((x) => {
          g.add(box(0.62, 0.62, 0.36, R.cast, x, ry, z, 0.04));
          bolts(g, R, 6, 0.2, x, ry, z + Math.sign(z) * 0.19, 'z');
        });
        // Nip adjusting screw with a worm drive and a small motor on the front side.
        g.add(cyl(0.06, 0.06, 0.55, R.steel, 0.95, ry, z, 'x', 10));
        gearbox(g, R, 0.32, 0.3, 0.3, 1.3, ry, z);
        motor(g, R, 0.3, 0.1, 1.3, ry + 0.3, z, 'z', 1);
      });
      rollR(g, R, spins, r, face, -r - 0.03, ry, 0, 2.2, { band: type === 'mixRoll', jl: 0.55 });
      rollR(g, R, spins, r, face, r + 0.03, ry, 0, -2.7, { band: type === 'warmRoll', jl: 0.55 });
      g.add(cyl(0.09, 0.09, face * 0.8, R.rubber, 0, ry + r * 0.95, 0, 'z', 14)); // rolling bank in the nip
      [-0.65, 0.65].forEach((z) => g.add(box(0.6, 0.35, 0.05, R.steel, 0, ry + 0.38, z, 0.01))); // stock guides
      [-1, 1].forEach((s) => {
        rotaryJoint(g, R, r + 0.03, ry, s * 1.45, s, R.hose);
        rotaryJoint(g, R, -r - 0.03, ry, s * 1.45, s, R.hose);
      });
      g.add(box(1.5, 0.08, 1.9, R.steel, 0, 0.62, 0, 0.01));
      // Emergency stop bars about 1 m above the rolls (dark here: no safety red in the scene).
      [-1, 1].forEach((s) => {
        g.add(rodBetween(new THREE.Vector3(s * 0.9, ry + 1.0, -1.15), new THREE.Vector3(s * 0.9, ry + 1.0, 1.15), 0.035, R.accent));
        [-1.15, 1.15].forEach((z) => g.add(rodBetween(new THREE.Vector3(s * 0.9, ry + 1.0, z), new THREE.Vector3(s * 0.75, 2.1, z), 0.025, R.accent)));
      });
      // Gear guard on the drive side.
      const gs = new THREE.Shape();
      gs.moveTo(-1.0, 0.35);
      gs.lineTo(1.0, 0.35);
      gs.lineTo(1.0, 1.4);
      gs.quadraticCurveTo(1.0, 1.9, 0.5, 1.9);
      gs.lineTo(-0.5, 1.9);
      gs.quadraticCurveTo(-1.0, 1.9, -1.0, 1.4);
      gs.closePath();
      const gg = extrude(gs, 0.42, R.guard, 0.02);
      gg.position.z = -1.55;
      g.add(gg);
      gearbox(g, R, 1.1, 0.8, 0.6, -0.35, 0.72, -2.05);
      couplingGuard(g, R, 0.35, 0.16, 0.42, 0.62, -2.05, 'x');
      motor(g, R, 0.85, 0.3, 1.0, 0.55, -2.05, 'x', -1);
      if (type === 'mixRoll') {
        // Stock blender: rails across the roll face and a carriage with guide rolls.
        [-0.15, 0.15].forEach((x) => g.add(box(0.06, 0.06, 2.6, R.steel, x - 0.55, 2.75, 0, 0)));
        [-1.25, 1.25].forEach((z) => g.add(rodBetween(new THREE.Vector3(-0.55, 2.2, z), new THREE.Vector3(-0.55, 2.75, z), 0.04, R.cast)));
        g.add(box(0.5, 0.25, 0.45, accent, -0.55, 2.62, 0.35, 0.03));
      }
      pendant(g, R, 1.45, 0.32, 1.35, -0.6);
      crown = 3.2;
      break;
    }
    case 'calender': {
      const r = 0.36;
      const face = 2.0;
      const rolls: [number, number][] = [[-0.45, 1.25], [-0.45, 2.02], [-0.45, 2.79], [0.38, 2.79]];
      g.add(box(4.2, 0.35, 3.6, R.cast, 0, 0.175, 0, 0.04));
      [-1.3, 1.3].forEach((z) => {
        const s = new THREE.Shape();
        s.moveTo(-1.35, 0.35);
        s.lineTo(1.0, 0.35);
        s.lineTo(1.0, 3.5);
        s.quadraticCurveTo(1.0, 3.75, 0.75, 3.75);
        s.lineTo(-1.1, 3.75);
        s.quadraticCurveTo(-1.35, 3.75, -1.35, 3.5);
        s.closePath();
        s.holes.push(rectHole(-0.85, 0.85, -0.05, 3.25));
        s.holes.push(rectHole(0.05, 2.45, 0.72, 3.15));
        const f = extrude(s, 0.34, body);
        f.position.z = z;
        g.add(f);
        // Bearing blocks with roll bending cylinders.
        rolls.forEach(([x, y]) => {
          g.add(box(0.7, 0.68, 0.42, R.cast, x, y, z, 0.04));
          bolts(g, R, 6, 0.24, x, y, z + Math.sign(z) * 0.22, 'z');
          hydCyl(g, R, [x, y - 0.4, z + Math.sign(z) * 0.42], [x, y - 0.05, z + Math.sign(z) * 0.42], 0.05);
        });
        // Nip adjust drives on top of the frame.
        [-0.45, 0.38].forEach((x) => {
          gearbox(g, R, 0.34, 0.3, 0.34, x, 3.95, z);
          motor(g, R, 0.35, 0.11, x + 0.3, 4.12, z, 'x', 1);
          g.add(cyl(0.05, 0.05, 0.5, R.chrome, x, 3.55, z, 'y', 10));
        });
      });
      g.add(box(2.6, 0.22, 0.3, accent, -0.2, 3.9, 0, 0.03));
      rolls.forEach(([x, y], i) => rollR(g, R, spins, r, face, x, y, 0, i % 2 ? -1.8 : 1.8, { jl: 0.7, band: i === 1 }));
      rolls.forEach(([x, y]) => rotaryJoint(g, R, x, y, 1.75, 1, R.hot));
      // Drive: 4-output gearbox and cardan shafts to the roll necks on the drive side.
      gearbox(g, R, 1.3, 2.4, 0.7, -0.3, 1.6, -2.4);
      rolls.forEach(([x, y], i) => {
        const a = new THREE.Vector3(-0.3 + (i - 1.5) * 0.18, 0.8 + i * 0.55, -2.05);
        const b = new THREE.Vector3(x, y, -1.7);
        g.add(rodBetween(a, b, 0.07, R.steel));
        [a, b].forEach((p) => g.add(box(0.2, 0.2, 0.14, R.dark, p.x, p.y, p.z, 0.03)));
      });
      motor(g, R, 1.2, 0.42, 1.2, 0.8, -2.4, 'x', -1);
      couplingGuard(g, R, 0.4, 0.22, 0.55, 0.8, -2.4, 'x');
      // Sheet leaving under roll 1 onto the take-off rolls.
      const sh = box(1.6, 0.02, face * 0.9, R.rubber, 1.0, 0.98, 0, 0);
      sh.rotation.z = 0.18;
      g.add(sh);
      [1.25, 1.6, 1.95].forEach((x, i) => g.add(cyl(0.09, 0.09, face, R.journal, x, 0.92 - i * 0.03, 0, 'z', 16)));
      [-1.15, 1.15].forEach((z) => g.add(box(1.0, 0.75, 0.08, accent, 1.6, 0.55, z, 0.02)));
      // Thickness gauge: a C-frame over the sheet.
      g.add(box(0.2, 0.9, 0.2, R.panel, 1.95, 1.3, -1.2, 0.03));
      g.add(box(0.2, 0.15, 2.3, R.panel, 1.95, 1.75, 0, 0.03));
      ladder(g, R, 1.05, 1.6, 0.35, 3.8);
      handrail(g, R, [[-1.3, -1.5], [-1.3, 1.5]], 3.75);
      pendant(g, R, 1.75, 0.35, 1.6, -0.6);
      crown = 4.4;
      break;
    }
    case 'coolRoll': {
      const r = 0.42;
      const face = 2.0;
      const xs = [-2.4, -1.2, 0, 1.2, 2.4];
      const yOf = (i: number) => (i % 2 ? 2.2 : 1.35);
      g.add(box(6.4, 0.25, 3.0, R.cast, 0, 0.125, 0, 0.03));
      [-1.25, 1.25].forEach((z) => {
        const s = rectShape(-3.0, 0.25, 3.0, 2.95, 0.08);
        xs.forEach((x, i) => {
          const p = new THREE.Path();
          p.absarc(x + 0.6 * (i < 4 ? 1 : -1), i % 2 ? 1.0 : 2.35, 0.22, 0, Math.PI * 2, true);
          s.holes.push(p);
        });
        const f = extrude(s, 0.06, body, 0.01);
        f.position.z = z;
        g.add(f);
        xs.forEach((x, i) => {
          g.add(box(0.42, 0.42, 0.25, R.cast, x, yOf(i), z + Math.sign(z) * 0.1, 0.03));
          bolts(g, R, 4, 0.14, x, yOf(i), z + Math.sign(z) * 0.23, 'z');
        });
      });
      xs.forEach((x, i) => {
        rollR(g, R, spins, r, face, x, yOf(i), 0, i % 2 ? -1.6 : 1.6, { mat: R.journal, jl: 0.45 });
        rotaryJoint(g, R, x, yOf(i), 1.5, 1, R.water);
        motor(g, R, 0.35, 0.12, x, yOf(i), -1.65, 'z', -1);
      });
      for (let i = 0; i < xs.length - 1; i++) {
        const y1 = yOf(i);
        const y2 = yOf(i + 1);
        const s = box(Math.hypot(1.2, y2 - y1) - 0.2, 0.02, face * 0.92, R.rubber, (xs[i] + xs[i + 1]) / 2, (y1 + y2) / 2, 0, 0);
        s.rotation.z = Math.atan2(y2 - y1, 1.2);
        g.add(s);
      }
      [-2.95, 2.95].forEach((x) => g.add(cyl(0.08, 0.08, face, R.journal, x, 0.95, 0, 'z', 14)));
      pipeRun(g, [[-3.0, 3.2, -1.5], [3.0, 3.2, -1.5]], 0.07, R.water);
      pipeRun(g, [[-3.0, 3.0, -1.7], [3.0, 3.0, -1.7]], 0.07, R.motor);
      [-2.9, 2.9].forEach((x) => pipeRun(g, [[x, 3.2, -1.5], [x, 0.2, -1.5]], 0.06, R.water));
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(6.0, 1.3), R.shield);
      mesh.position.set(0, 0.95, 1.55);
      g.add(mesh);
      frameRect(g, R, 6.0, 1.3, 1.55, 0.95);
      pendant(g, R, 3.0, 0.25, 1.7, -0.5);
      crown = 3.6;
      break;
    }
    case 'winder': {
      g.add(box(3.4, 0.3, 3.0, R.cast, 0, 0.15, 0, 0.03));
      [-1.25, 1.25].forEach((z) => {
        const s = new THREE.Shape();
        s.moveTo(-1.4, 0.3);
        s.lineTo(1.4, 0.3);
        s.lineTo(0.5, 2.5);
        s.quadraticCurveTo(0.35, 2.75, 0.1, 2.75);
        s.lineTo(-0.4, 2.75);
        s.quadraticCurveTo(-0.65, 2.75, -0.75, 2.5);
        s.closePath();
        s.holes.push(rectHole(-0.6, 0.6, 0.5, 1.5));
        const f = extrude(s, 0.12, body, 0.01);
        f.position.z = z;
        g.add(f);
        g.add(box(0.45, 0.45, 0.25, R.cast, 0.15, 2.0, z, 0.03));
      });
      windRoll = rollR(g, R, spins, 0.68, 2.2, 0.15, 2.0, 0, 1.1, { mat: R.rubber, jl: 0.35 });
      const liner = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 2.18, 40, 1, true), R.liner));
      liner.rotation.x = Math.PI / 2;
      windRoll.add(liner);
      // Liner let-off with a brake disc; dancer arm with a pneumatic cylinder.
      [-1.25, 1.25].forEach((z) => g.add(box(0.12, 1.5, 0.12, accent, -1.15, 2.2, z, 0)));
      rollR(g, R, spins, 0.3, 2.2, -1.15, 2.95, 0, -2.2, { mat: R.paint.blue, jl: 0.3 });
      g.add(cyl(0.28, 0.28, 0.04, R.steel, -1.15, 2.95, 1.55, 'z', 24));
      [-1.25, 1.25].forEach((z) => g.add(rodBetween(new THREE.Vector3(1.0, 1.0, z), new THREE.Vector3(1.3, 1.7, z), 0.04, accent)));
      g.add(cyl(0.08, 0.08, 2.4, R.journal, 1.3, 1.7, 0, 'z', 14));
      hydCyl(g, R, [1.4, 0.35, 1.25], [1.25, 1.35, 1.25], 0.04);
      gearbox(g, R, 0.6, 0.6, 0.45, 0.15, 2.0, -1.65);
      motor(g, R, 0.7, 0.24, 0.15, 1.25, -1.75, 'x', 1);
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.2), R.shield);
      mesh.position.set(0, 0.9, 1.5);
      g.add(mesh);
      frameRect(g, R, 2.6, 1.2, 1.5, 0.9);
      pendant(g, R, 1.6, 0.3, 1.6, -0.6);
      crown = 3.4;
      break;
    }
    default: {
      g.add(box(1.8, 0.2, 1.2, R.cast, 0, 0.1, 0, 0.02));
      motor(g, R, 1.0, 0.38, -0.1, 0.62, 0, 'x', 1);
      crown = 1.5;
    }
  }
  return { group: g, spins, crown, windRoll };
}

// ---------- digital factory models: enclosed cabinets and guards ----------

function profileFrame(g: THREE.Group, R: M, w: number, h: number, d: number, x: number, y: number, z: number, r = 0.035) {
  const hx = w / 2;
  const hy = h / 2;
  const hz = d / 2;
  ([[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]] as const).forEach(([a, c]) => g.add(box(r * 2, h, r * 2, R.alu, x + a, y, z + c, 0)));
  [-hy, hy].forEach((b) => {
    g.add(box(w, r * 2, r * 2, R.alu, x, y + b, z - hz, 0), box(w, r * 2, r * 2, R.alu, x, y + b, z + hz, 0));
    g.add(box(r * 2, r * 2, d, R.alu, x - hx, y + b, z, 0), box(r * 2, r * 2, d, R.alu, x + hx, y + b, z, 0));
  });
}

function guardBox(g: THREE.Group, R: M, w: number, h: number, d: number, x: number, y: number, z: number) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), R.shield);
  m.position.set(x, y, z);
  m.renderOrder = 2;
  g.add(m);
  profileFrame(g, R, w, h, d, x, y, z);
}

function cabinet(g: THREE.Group, R: M, body: THREE.Material, w: number, h: number, d: number, x: number, y0: number, z: number, opts: { doors?: number; vent?: boolean; stripe?: boolean } = {}) {
  g.add(box(w, 0.14, d, R.plinth, x, y0 + 0.07, z, 0.02));
  g.add(box(w - 0.02, h - 0.14, d - 0.02, body, x, y0 + 0.14 + (h - 0.14) / 2, z, 0.05));
  if (opts.stripe !== false) g.add(box(w + 0.01, 0.07, d + 0.01, R.trim, x, y0 + h * 0.72, z, 0));
  if (opts.doors) for (let i = 1; i < opts.doors; i++) g.add(box(0.015, h * 0.62, 0.01, R.dark, x - w / 2 + (w * i) / opts.doors, y0 + h * 0.42, z + d / 2 + 0.006, 0));
  if (opts.vent) for (let i = 0; i < 4; i++) g.add(box(w * 0.3, 0.025, 0.01, R.grate, x + w * 0.25, y0 + 0.35 + i * 0.07, z + d / 2 + 0.006, 0));
}

function monitorArm(g: THREE.Group, R: M, x: number, y: number, z: number, rotY = 0) {
  const m = new THREE.Group();
  m.position.set(x, y, z);
  m.rotation.y = rotY;
  m.add(cyl(0.025, 0.025, 0.6, R.alu, 0, 0.3, 0, 'y', 8));
  m.add(box(0.55, 0.36, 0.04, R.dark, 0, 0.72, 0.05, 0.02));
  m.add(box(0.5, 0.31, 0.01, R.screen, 0, 0.72, 0.075, 0));
  g.add(m);
}

function rollZ(g: THREE.Group, R: M, spins: Spin[], r: number, len: number, mat: THREE.Material, x: number, y: number, z: number, k: number, band = false) {
  const p = new THREE.Group();
  p.position.set(x, y, z);
  p.add(cyl(r, r, len, mat, 0, 0, 0, 'z', 36));
  p.add(cyl(r * 0.34, r * 0.34, len + 0.5, R.steel, 0, 0, 0, 'z', 14));
  if (band) {
    const b = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(r + 0.05, r + 0.05, len * 0.8, 36, 1, true, 0, Math.PI * 1.3), R.rubber));
    b.rotation.x = Math.PI / 2;
    p.add(b);
  }
  p.add(box(r * 0.2, 0.025, len * 0.96, R.dark, 0, r + 0.004, 0, 0));
  g.add(p);
  spins.push({ obj: p, axis: 'z', k });
  return p;
}

export function buildFactoryModel(type: string, R: M): TwinModel {
  const g = new THREE.Group();
  const spins: Spin[] = [];
  const body = R.cabinet;
  let crown = 3;
  let windRoll: THREE.Object3D | undefined;
  switch (type) {
    case 'banbury': {
      cabinet(g, R, body, 2.6, 2.0, 2.8, 0, 0, 0.2, { doors: 2, vent: true });
      cabinet(g, R, body, 2.2, 1.5, 2.2, 0, 2.0, 0.2, { stripe: false });
      g.add(box(2.24, 0.1, 2.24, R.dark, 0, 2.05, 0.2, 0));
      cabinet(g, R, body, 1.5, 1.0, 1.5, 0, 3.5, 0.2, { stripe: false });
      guardBox(g, R, 0.9, 0.5, 0.05, 0, 4.05, 0.98);
      g.add(cyl(0.22, 0.22, 1.7, R.chrome, 0, 5.35, 0.2, 'y', 18));
      g.add(box(0.6, 0.3, 0.6, R.alu, 0, 6.3, 0.2, 0.04));
      cabinet(g, R, R.alu, 2.6, 1.3, 0.8, 0, 0, -1.6, { doors: 3 });
      g.add(cyl(0.38, 0.38, 1.2, R.motor, 0, 1.75, -1.6, 'x', 20));
      monitorArm(g, R, 1.15, 1.0, 1.55, -0.4);
      crown = 6.7;
      break;
    }
    case 'mixRoll':
    case 'warmRoll': {
      g.add(box(2.8, 0.7, 3.4, R.plinth, 0, 0.35, 0, 0.03));
      g.add(box(2.6, 0.1, 3.2, R.trim, 0, 0.72, 0, 0));
      [-1.3, 1.3].forEach((z) => cabinet(g, R, body, 2.5, 1.6, 0.45, 0, 0.7, z, { stripe: false }));
      rollZ(g, R, spins, 0.4, 2.2, R.chrome, -0.43, 1.6, 0, 2.2, type === 'mixRoll');
      rollZ(g, R, spins, 0.4, 2.2, R.chrome, 0.43, 1.6, 0, -2.6, type === 'warmRoll');
      guardBox(g, R, 2.5, 1.2, 2.15, 0, 1.95, 0);
      cabinet(g, R, R.alu, 1.6, 1.0, 0.45, 0, 0, -1.85, {});
      monitorArm(g, R, 1.25, 0.7, 1.55, -0.3);
      crown = 3.0;
      break;
    }
    case 'calender': {
      g.add(box(3.8, 0.4, 3.6, R.plinth, 0, 0.2, 0, 0.03));
      cabinet(g, R, body, 3.4, 4.2, 0.5, 0, 0.4, -1.55, { stripe: true });
      [-1.45, 1.45].forEach((x) => cabinet(g, R, body, 0.5, 4.2, 0.5, x, 0.4, 1.55, { stripe: true }));
      cabinet(g, R, body, 3.4, 0.6, 3.6, 0, 4.6, 0, { stripe: false });
      ([[-0.45, 1.3], [-0.45, 2.22], [-0.45, 3.14], [0.5, 3.14]] as const).forEach(([x, y], i) => rollZ(g, R, spins, 0.44, 2.6, R.chrome, x, y, 0, i % 2 ? -1.8 : 1.8, i === 1));
      guardBox(g, R, 2.4, 3.6, 0.06, 0, 2.5, 1.6);
      cabinet(g, R, R.alu, 3.0, 1.6, 0.5, 0, 0, -2.05, { doors: 3, vent: true });
      const sheet = box(1.7, 0.025, 2.2, R.rubber, 1.2, 0.95, 0, 0);
      sheet.rotation.z = 0.12;
      g.add(sheet);
      monitorArm(g, R, 1.6, 0.4, 1.9, -0.5);
      crown = 5.3;
      break;
    }
    case 'coolRoll': {
      cabinet(g, R, body, 5.8, 0.9, 3.2, 0, 0, 0, { doors: 4 });
      const xs = [-2.2, -1.1, 0, 1.1, 2.2];
      xs.forEach((x, i) => rollZ(g, R, spins, 0.45, 2.4, R.chrome, x, i % 2 ? 2.35 : 1.55, 0, i % 2 ? -1.6 : 1.6));
      for (let i = 0; i < xs.length - 1; i++) {
        const y1 = i % 2 ? 2.35 : 1.55;
        const y2 = i % 2 ? 1.55 : 2.35;
        const s = box(Math.hypot(1.1, y2 - y1), 0.022, 2.1, R.rubber, (xs[i] + xs[i + 1]) / 2, (y1 + y2) / 2, 0, 0);
        s.rotation.z = Math.atan2(y2 - y1, 1.1);
        g.add(s);
      }
      guardBox(g, R, 5.8, 2.3, 3.2, 0, 2.05, 0);
      [-1.0, -1.25].forEach((z) => g.add(cyl(0.08, 0.08, 5.6, R.water, 0, 3.35, z, 'x', 10)));
      monitorArm(g, R, 2.6, 0.9, 1.75, -0.3);
      crown = 3.6;
      break;
    }
    case 'winder': {
      cabinet(g, R, body, 2.8, 1.0, 3.2, 0, 0, 0, { doors: 2 });
      [-1.3, 1.3].forEach((z) => cabinet(g, R, body, 1.2, 1.9, 0.35, 0, 1.0, z, { stripe: false }));
      windRoll = rollZ(g, R, spins, 0.72, 2.3, R.rubber, 0, 2.0, 0, 1.2);
      rollZ(g, R, spins, 0.3, 2.3, R.paint.blue, -0.95, 2.6, 0, -2.4);
      guardBox(g, R, 2.6, 1.9, 2.25, 0, 1.95, 0);
      cabinet(g, R, R.alu, 0.6, 1.6, 0.5, 1.35, 0, 1.7, { stripe: false });
      monitorArm(g, R, 1.35, 1.6, 1.75, -0.3);
      crown = 3.2;
      break;
    }
    default: {
      cabinet(g, R, body, 1.8, 0.8, 1.2, 0, 0, 0, {});
      crown = 1.2;
    }
  }
  return { group: g, spins, crown, windRoll };
}

/**
 * Merge the still parts of a model into one mesh per material. The procedural models have hundreds
 * of small parts; fewer draw calls keep software renderers usable. Moving parts (spins, the wind-up
 * roll) stay separate.
 */
export function mergeStatic(model: TwinModel) {
  const g = model.group;
  const keep = new Set<THREE.Object3D>([...model.spins.map((s) => s.obj), ...(model.windRoll ? [model.windRoll] : [])]);
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const remove: THREE.Mesh[] = [];
  g.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(g.matrixWorld).invert();
  const visit = (o: THREE.Object3D) => {
    if (keep.has(o)) return;
    const m = o as THREE.Mesh;
    if (m.isMesh && !Array.isArray(m.material)) {
      let geo = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      for (const name of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv'].includes(name)) geo.deleteAttribute(name);
      if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((geo.attributes.position.count) * 2), 2));
      geo = geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
      const list = byMat.get(m.material) ?? [];
      list.push(geo);
      byMat.set(m.material, list);
      remove.push(m);
    }
    o.children.forEach(visit);
  };
  g.children.forEach(visit);
  for (const m of remove) {
    m.removeFromParent();
    m.geometry.dispose();
  }
  // Empty groups left behind are harmless; drop them to keep traversal short.
  for (const [mat, geos] of byMat) {
    const merged = mergeGeometries(geos, false);
    geos.forEach((x) => x.dispose());
    if (!merged) continue;
    const mesh = shadowed(new THREE.Mesh(merged, mat));
    const transparent = (mat as THREE.MeshStandardMaterial).transparent;
    if (transparent) {
      mesh.castShadow = false;
      mesh.renderOrder = 2;
    }
    g.add(mesh);
  }
}
