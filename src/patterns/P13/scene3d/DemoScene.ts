// three.js scene of the demo plant's 3D process view (D-80). It only draws: values and states come
// from src/data/demoPlant.ts. State is a chip over each machine (shape + color + text); machines
// keep their material colors. Two looks: standard (shaded models) and hologram (glass outlines).
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { DEMO_STATE_LABEL, DEMO_TYPES, type DemoArea, type EquipmentResult } from '../../../data/demoPlant';
import { box, createMaterials, rodBetween, tokenColor, type Materials } from './kit';
import { buildModel, type Model } from './models';

export type Look = 'standard' | 'hologram';

interface View {
  id: string;
  model: Model;
  center: THREE.Vector3;
  chip: HTMLDivElement;
  running: boolean;
}

const MEDIA_SERIES: Record<string, number> = { batch: 6, sheet: 6, raw: 1, filler: 4, fr: 3, plast: 2 };

export class DemoScene {
  private renderer: THREE.WebGLRenderer;
  private labels: CSS2DRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1, 0.5, 600);
  private controls: OrbitControls;
  private views = new Map<string, View>();
  private ring: THREE.Mesh;
  private clock = new THREE.Clock();
  private raf = 0;
  private resizeObserver: ResizeObserver;
  private M: Materials;
  private disposed = false;

  constructor(
    private host: HTMLElement,
    private area: DemoArea,
    private look: Look,
    private onSelect: (id: string | null) => void
  ) {
    this.M = createMaterials(host);
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = look === 'standard';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.domElement.className = 'scene3d__canvas';
    host.appendChild(this.renderer.domElement);
    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = 'scene3d__labels';
    host.appendChild(this.labels.domElement);

    this.scene.background = tokenColor(host, look === 'hologram' ? '--hmi-3d-holo-bg' : '--hmi-3d-bg');
    if (look === 'standard') {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      const sun = new THREE.DirectionalLight(tokenColor(host, '--hmi-3d-white'), 1.8);
      sun.position.set(-30, 50, 30);
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      const sc = sun.shadow.camera;
      sc.left = -45;
      sc.right = 45;
      sc.top = 45;
      sc.bottom = -45;
      sc.far = 160;
      this.scene.add(sun, new THREE.HemisphereLight(tokenColor(host, '--hmi-3d-white'), tokenColor(host, '--hmi-3d-steel'), 0.6));
    }
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.47;
    this.controls.minDistance = 8;
    this.controls.maxDistance = 120;

    this.ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.06, 8, 64), new THREE.MeshBasicMaterial({ color: tokenColor(host, '--hmi-3d-select') }));
    this.ring.rotation.x = Math.PI / 2;
    this.ring.visible = false;
    this.scene.add(this.ring);

    this.buildFloor();
    this.buildEquipment();
    this.buildLinks();
    if (look === 'hologram') this.toHologram();

    this.renderer.domElement.addEventListener('click', this.pick);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();
    this.fit();
    this.loop();
  }

  private bounds() {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const e of this.area.equipment) {
      const t = DEMO_TYPES[e.type];
      x0 = Math.min(x0, e.x);
      x1 = Math.max(x1, e.x + t.w);
      z0 = Math.min(z0, e.y);
      z1 = Math.max(z1, e.y + t.d);
    }
    return { x0: x0 - 4, x1: x1 + 4, z0: z0 - 4, z1: z1 + 5 };
  }

  private buildFloor() {
    const b = this.bounds();
    const w = b.x1 - b.x0;
    const d = b.z1 - b.z0;
    const floor = new THREE.Mesh(new THREE.BoxGeometry(w, 0.4, d), new THREE.MeshStandardMaterial({ color: tokenColor(this.host, '--hmi-3d-floor'), roughness: 0.85 }));
    floor.position.set((b.x0 + b.x1) / 2, -0.2, (b.z0 + b.z1) / 2);
    floor.receiveShadow = true;
    floor.userData.floor = true;
    this.scene.add(floor);
    const grid = new THREE.GridHelper(w, Math.round(w / 2), tokenColor(this.host, '--hmi-3d-floor-line'), tokenColor(this.host, '--hmi-3d-floor-line'));
    grid.scale.z = d / w;
    grid.position.set((b.x0 + b.x1) / 2, 0.005, (b.z0 + b.z1) / 2);
    this.scene.add(grid);
    if (this.look === 'standard') {
      const wall = new THREE.MeshStandardMaterial({ color: tokenColor(this.host, '--hmi-3d-wall'), roughness: 0.9 });
      const back = box(w, 7, 0.3, wall, (b.x0 + b.x1) / 2, 3.5, b.z0 - 0.15, 0);
      back.castShadow = false;
      this.scene.add(back);
    }
  }

  private buildEquipment() {
    for (const e of this.area.equipment) {
      const t = DEMO_TYPES[e.type];
      const model = buildModel(e.type, this.M);
      const center = new THREE.Vector3(e.x + t.w / 2, 0, e.y + t.d / 2);
      model.group.position.copy(center);
      model.group.userData.equipmentId = e.id;
      model.group.traverse((o) => (o.userData.equipmentId = e.id));
      this.scene.add(model.group);
      const chip = document.createElement('div');
      chip.className = 'scene3d-chip';
      chip.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.onSelect(e.id);
      });
      const label = new CSS2DObject(chip);
      label.position.set(center.x, model.crown + 0.8, center.z);
      this.scene.add(label);
      this.views.set(e.id, { id: e.id, model, center, chip, running: false });
    }
  }

  private buildLinks() {
    for (const [from, to, medium] of this.area.links) {
      const a = this.views.get(from);
      const b = this.views.get(to);
      if (!a || !b) continue;
      const color = tokenColor(this.host, `--color-series-${MEDIA_SERIES[medium] ?? 1}`);
      const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.2 });
      if (this.area.kind === 'calender') {
        // Belt conveyor between the outlet side of one machine and the inlet side of the next.
        const ta = DEMO_TYPES[this.area.equipment.find((e) => e.id === from)!.type];
        const tb = DEMO_TYPES[this.area.equipment.find((e) => e.id === to)!.type];
        const x0 = a.center.x + ta.w / 2 - 0.3;
        const x1 = b.center.x - tb.w / 2 + 0.3;
        const belt = box(Math.max(0.4, x1 - x0), 0.08, 1.2, mat, (x0 + x1) / 2, 0.85, a.center.z, 0.02);
        this.scene.add(belt, box(Math.max(0.4, x1 - x0), 0.7, 0.08, this.M.steel, (x0 + x1) / 2, 0.45, a.center.z - 0.55, 0), box(Math.max(0.4, x1 - x0), 0.7, 0.08, this.M.steel, (x0 + x1) / 2, 0.45, a.center.z + 0.55, 0));
      } else {
        // Pipe from the top of the source down to the destination.
        const p0 = new THREE.Vector3(a.center.x, Math.min(a.model.crown * 0.55, 4.5), a.center.z);
        const p1 = new THREE.Vector3(b.center.x, Math.min(b.model.crown * 0.75, 5.5), b.center.z);
        const mid = new THREE.Vector3(p0.x, Math.max(p0.y, p1.y) + 0.6, p1.z);
        this.scene.add(rodBetween(p0, new THREE.Vector3(p0.x, mid.y, p0.z), 0.09, mat), rodBetween(new THREE.Vector3(p0.x, mid.y, p0.z), mid, 0.09, mat), rodBetween(mid, new THREE.Vector3(p1.x, mid.y, p1.z), 0.09, mat), rodBetween(new THREE.Vector3(p1.x, mid.y, p1.z), p1, 0.09, mat));
      }
    }
  }

  /** Glass look: translucent fill and bright outlines, no shadows. */
  private toHologram() {
    const fill = new THREE.MeshBasicMaterial({ color: tokenColor(this.host, '--hmi-3d-holo-fill'), transparent: true, opacity: 0.18, depthWrite: false });
    const edge = new THREE.LineBasicMaterial({ color: tokenColor(this.host, '--hmi-3d-holo-edge'), transparent: true, opacity: 0.85 });
    const meshes: THREE.Mesh[] = [];
    this.scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && o !== this.ring && !o.userData.floor) meshes.push(o as THREE.Mesh);
    });
    for (const m of meshes) {
      m.material = fill;
      m.castShadow = false;
      const lines = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, 30), edge);
      m.add(lines);
    }
  }

  private fit() {
    const b = this.bounds();
    const cx = (b.x0 + b.x1) / 2;
    const cz = (b.z0 + b.z1) / 2;
    // Width must fit the horizontal field of view, depth (seen at an angle) the vertical one.
    const vfov = THREE.MathUtils.degToRad(this.camera.fov);
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * Math.max(0.5, this.camera.aspect));
    const dist = Math.max((b.x1 - b.x0) / 2 / Math.tan(hfov / 2), ((b.z1 - b.z0) * 0.75) / Math.tan(vfov / 2));
    const dir = new THREE.Vector3(-0.12, 0.62, 0.78).normalize();
    this.controls.target.set(cx, 1, cz);
    this.camera.position.set(cx + dir.x * dist, dir.y * dist, cz + dir.z * dist);
    this.controls.update();
  }

  /** Back to the overall view. */
  reset() {
    this.fit();
  }

  /** Move the camera toward one machine. */
  focus(id: string) {
    const v = this.views.get(id);
    if (!v) return;
    this.controls.target.set(v.center.x, 2, v.center.z);
    this.camera.position.set(v.center.x - 6, 11, v.center.z + 16);
    this.controls.update();
  }

  /** Apply states, progress and the selection. */
  update(results: EquipmentResult[], selected: string | null) {
    for (const r of results) {
      const v = this.views.get(r.id);
      if (!v) continue;
      v.running = r.running;
      const main = r.tiles.find((t) => t.frac !== null);
      if (v.model.gauge) {
        const f = Math.max(0.02, main?.frac ?? 0);
        v.model.gauge.fill.scale.y = f * v.model.gauge.h;
        v.model.gauge.fill.position.y = 0.05 + (f * v.model.gauge.h) / 2;
      }
      const state = r.state === 'unbound' ? null : r.state;
      // Normal and untagged machines show only their mark; the name appears on hover or selection.
      const compact = (state === null || state === 'normal') && selected !== r.id;
      v.chip.className = `scene3d-chip${state ? ` scene3d-chip--${state}` : ' scene3d-chip--none'}${selected === r.id ? ' scene3d-chip--selected' : ''}${compact ? ' scene3d-chip--compact' : ''}`;
      v.chip.title = r.name;
      v.chip.textContent = '';
      const name = document.createElement('span');
      name.className = 'scene3d-chip__name';
      name.textContent = r.name;
      v.chip.appendChild(name);
      if (state) {
        const s = document.createElement('span');
        s.className = 'scene3d-chip__state';
        s.textContent = DEMO_STATE_LABEL[state];
        v.chip.appendChild(s);
      }
    }
    const sel = selected ? this.views.get(selected) : undefined;
    this.ring.visible = Boolean(sel);
    if (sel) {
      const t = DEMO_TYPES[this.area.equipment.find((e) => e.id === sel.id)!.type];
      const r = Math.max(t.w, t.d) * 0.72;
      this.ring.scale.set(r, r, 1);
      this.ring.position.set(sel.center.x, 0.06, sel.center.z);
    }
  }

  private pick = (ev: MouseEvent) => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const p = new THREE.Vector2(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(p, this.camera);
    const hit = ray.intersectObjects([...this.views.values()].map((v) => v.model.group), true)[0];
    this.onSelect((hit?.object.userData.equipmentId as string | undefined) ?? null);
  };

  private resize() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.labels.setSize(w, h);
  }

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, this.clock.getDelta());
    // Spinning rolls and blades only show that a machine runs; values come from the data.
    for (const v of this.views.values()) if (v.running) for (const s of v.model.spins) s.obj.rotation[s.axis] += s.k * dt;
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.renderer.domElement.removeEventListener('click', this.pick);
    this.controls.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labels.domElement.remove();
  }
}
