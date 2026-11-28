// three.js scene of the demo plant's live twin (D-81). It only draws: values, states, production
// length and roll diameter come from src/data/demoPlant.ts and src/data/demoTwin.ts.
// Live parts follow the data at the selected minute: batches drop from the mixer when its mixing
// timer restarts, the sheet moves at the winder speed and the wind-up roll grows with the length
// since the last roll change. They move only while the view plays "현재"; with the time slider moved
// back they stand still at that minute. Three looks, virtual CCTV views and a first-person walk.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { DEMO_TYPES, type DemoArea, type EquipmentResult } from '../../../data/demoPlant';
import { BATCH_TRANSIT_S, FULL_ROLL_DIAMETER_MM } from '../../../data/demoTwin';
import { box, rodBetween, tokenColor } from './kit';
import { renderChip } from './chip';
import { buildFactoryModel, buildRealModel, createTwinMaterials, mergeStatic, type TwinMaterials, type TwinModel } from './twinModels';
import { CCTV_CAMERAS, CCTV_INTERVAL_MS, CCTV_SIZE, TWIN_ZONES, type TwinLook, type TwinZone } from './twinViews';

/** Line values at the selected minute that drive the moving parts. */
export interface TwinLive {
  speed: number | null;
  running: boolean;
  mixPv: number | null;
  mixSv: number | null;
  rollDiameterMm: number;
  /** True at "현재": parts move; false while looking back in time. */
  playing: boolean;
}

export interface NearMachine {
  id: string;
  name: string;
  distance: number;
}

interface View {
  id: string;
  name: string;
  model: TwinModel;
  center: THREE.Vector3;
  w: number;
  d: number;
  chip: HTMLDivElement;
}

/** Nominal line speed (m/min) at which the rolls turn at their model speed. */
const NOMINAL_SPEED = 18;
const BELT_Y = 0.92;
const EYE = 1.65;

export class TwinScene {
  private renderer: THREE.WebGLRenderer;
  private labels: CSS2DRenderer;
  private composer: EffectComposer | null = null;
  private ao: GTAOPass | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1, 0.3, 400);
  private controls: OrbitControls;
  private views = new Map<string, View>();
  private ring: THREE.Mesh;
  private clock = new THREE.Clock();
  private raf = 0;
  private resizeObserver: ResizeObserver;
  private R: TwinMaterials;
  private disposed = false;
  private dirty = true;
  private live: TwinLive = { speed: null, running: false, mixPv: null, mixSv: null, rollDiameterMm: FULL_ROLL_DIAMETER_MM, playing: false };
  /** Seconds the view has played since the last data update. */
  private elapsed = 0;
  private sheetTex: THREE.Texture[] = [];
  private batch: THREE.Mesh;
  private batchPath: THREE.Vector3[] = [];
  private batchStart = new THREE.Vector3();
  private tween: { p0: THREE.Vector3; p1: THREE.Vector3; t0: THREE.Vector3; t1: THREE.Vector3; k: number } | null = null;
  private bounds = { x0: 0, x1: 0, z0: 0, z1: 0 };
  // CCTV
  private cctvCams: THREE.PerspectiveCamera[] = [];
  private cctvCanvases: HTMLCanvasElement[] | null = null;
  private cctvTarget: THREE.WebGLRenderTarget | null = null;
  private cctvBuf = new Uint8Array(CCTV_SIZE.w * CCTV_SIZE.h * 4);
  private cctvTimer = 0;
  private cctvNext = 0;
  private cctvRig = new THREE.Group();
  // Walk
  private walking = false;
  private walk = { pos: new THREE.Vector3(-2, EYE, 8.5), yaw: -1.2, pitch: -0.1, keys: new Set<string>(), drag: null as { x: number; y: number } | null, moved: 0 };
  private saved: { pos: THREE.Vector3; target: THREE.Vector3 } | null = null;
  private map: HTMLCanvasElement | null = null;
  private nearKey = '';

  constructor(
    private host: HTMLElement,
    private area: DemoArea,
    private look: TwinLook,
    private onSelect: (id: string | null) => void,
    private onNear: (near: NearMachine | null) => void,
    private onWalkEnd: () => void
  ) {
    this.R = createTwinMaterials(host);
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = look === 'twin' ? 1.0 : 1.05;
    this.renderer.domElement.className = 'scene3d__canvas';
    host.appendChild(this.renderer.domElement);
    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = 'scene3d__labels';
    host.appendChild(this.labels.domElement);

    this.scene.background = tokenColor(host, look === 'twin' ? '--hmi-3d-twin-bg' : look === 'factory' ? '--hmi-3d-factory-bg' : '--hmi-3d-bg');
    this.buildLights();
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.48;
    this.controls.minDistance = 4;
    this.controls.maxDistance = 110;
    this.controls.addEventListener('change', () => (this.dirty = true));

    this.ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.06, 8, 64), new THREE.MeshBasicMaterial({ color: tokenColor(host, '--hmi-3d-select') }));
    this.ring.rotation.x = Math.PI / 2;
    this.ring.visible = false;
    this.scene.add(this.ring);

    this.computeBounds();
    this.buildHall();
    this.buildEquipment();
    this.batch = box(0.55, 0.24, 0.55, this.R.rubber, 0, 0, 0, 0.1);
    this.batch.visible = false;
    this.buildConveyors();
    this.scene.add(this.batch);
    this.buildCctvRig();
    if (look === 'twin') {
      // A dimmer hall for the dark look: less light from the environment map.
      this.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
        if (m && 'envMapIntensity' in m) m.envMapIntensity = 0.45;
      });
    }
    if (look === 'photo') this.buildComposer();

    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('keyup', this.onKeyUp, true);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();
    this.frame(null, false);
    this.loop();
  }

  // ---------- building ----------

  private computeBounds() {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const e of this.area.equipment) {
      const t = DEMO_TYPES[e.type];
      x0 = Math.min(x0, e.x);
      x1 = Math.max(x1, e.x + t.w);
      z0 = Math.min(z0, e.y);
      z1 = Math.max(z1, e.y + t.d);
    }
    this.bounds = { x0: x0 - 7, x1: x1 + 7, z0: z0 - 5, z1: z1 + 9 };
  }

  private buildLights() {
    const el = this.host;
    const env = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = env.fromScene(new RoomEnvironment(), 0.04).texture;
    env.dispose();
    const sun = new THREE.DirectionalLight(tokenColor(el, '--hmi-3d-white'), this.look === 'twin' ? 1.1 : 1.7);
    sun.position.set(-20, 40, 30);
    sun.castShadow = true;
    // A modest shadow map keeps the frame rate reasonable on software renderers.
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.bias = -0.0005;
    const sc = sun.shadow.camera;
    sc.left = -30;
    sc.right = 30;
    sc.top = 22;
    sc.bottom = -22;
    sc.far = 120;
    sun.target.position.set(16, 0, 2);
    this.scene.add(sun, sun.target, new THREE.HemisphereLight(tokenColor(el, '--hmi-3d-white'), tokenColor(el, '--hmi-3d-steel'), this.look === 'twin' ? 0.35 : 0.6));
  }

  private buildHall() {
    const b = this.bounds;
    const w = b.x1 - b.x0;
    const d = b.z1 - b.z0;
    const floorToken = this.look === 'twin' ? '--hmi-3d-twin-floor' : this.look === 'factory' ? '--hmi-3d-factory-floor' : '--hmi-3d-floor';
    const lineToken = this.look === 'twin' ? '--hmi-3d-twin-floor-line' : this.look === 'factory' ? '--hmi-3d-factory-line' : '--hmi-3d-floor-line';
    const floor = new THREE.Mesh(new THREE.BoxGeometry(w, 0.4, d), new THREE.MeshStandardMaterial({ color: tokenColor(this.host, floorToken), roughness: this.look === 'twin' ? 0.35 : 0.85, metalness: 0.05 }));
    floor.position.set((b.x0 + b.x1) / 2, -0.2, (b.z0 + b.z1) / 2);
    floor.receiveShadow = true;
    this.scene.add(floor);
    const lc = tokenColor(this.host, lineToken);
    const grid = new THREE.GridHelper(w, Math.round(w / 2), lc, lc);
    grid.scale.z = d / w;
    grid.position.set((b.x0 + b.x1) / 2, 0.005, (b.z0 + b.z1) / 2);
    this.scene.add(grid);
    // Walkway lines along the front of the line.
    const lane = new THREE.MeshBasicMaterial({ color: tokenColor(this.host, '--hmi-3d-select'), transparent: true, opacity: 0.35 });
    [5.6, 7.4].forEach((z) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w - 4, 0.08), lane);
      m.rotation.x = -Math.PI / 2;
      m.position.set((b.x0 + b.x1) / 2, 0.012, z);
      this.scene.add(m);
    });
    const wallMat = new THREE.MeshStandardMaterial({ color: tokenColor(this.host, this.look === 'twin' ? '--hmi-3d-twin-wall' : '--hmi-3d-wall'), roughness: 0.9 });
    // The twin look is a cutaway: low walls only, like a roofless hall.
    const hBack = this.look === 'twin' ? 1.2 : 8;
    const back = box(w, hBack, 0.3, wallMat, (b.x0 + b.x1) / 2, hBack / 2, b.z0 - 0.15, 0);
    back.castShadow = false;
    const left = box(0.3, hBack, d, wallMat, b.x0 - 0.15, hBack / 2, (b.z0 + b.z1) / 2, 0);
    left.castShadow = false;
    this.scene.add(back, left);
    if (this.look !== 'twin') {
      // Columns along the back wall.
      for (let x = b.x0 + 4; x < b.x1; x += 8) this.scene.add(box(0.5, hBack, 0.5, this.R.steel, x, hBack / 2, b.z0 + 0.25, 0.02));
    }
  }

  private buildEquipment() {
    for (const e of this.area.equipment) {
      const t = DEMO_TYPES[e.type];
      const model = this.look === 'factory' ? buildFactoryModel(e.type, this.R) : buildRealModel(e.type, this.R);
      mergeStatic(model);
      const center = new THREE.Vector3(e.x + t.w / 2, 0, e.y + t.d / 2);
      model.group.position.copy(center);
      model.group.traverse((o) => (o.userData.equipmentId = e.id));
      this.scene.add(model.group);
      const chip = document.createElement('div');
      chip.className = 'scene3d-chip';
      chip.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.onSelect(e.id);
      });
      const label = new CSS2DObject(chip);
      label.position.set(center.x, model.crown + 0.6, center.z);
      this.scene.add(label);
      this.views.set(e.id, { id: e.id, name: e.name, model, center, w: t.w, d: t.d, chip });
    }
  }

  /** A belt conveyor from p0 to p1 (top surface), with side frames and legs. */
  private belt(p0: THREE.Vector3, p1: THREE.Vector3, sheet: boolean) {
    const len = p0.distanceTo(p1);
    const grp = new THREE.Group();
    grp.position.copy(p0).lerp(p1, 0.5);
    grp.rotation.z = Math.atan2(p1.y - p0.y, p1.x - p0.x);
    grp.add(box(len, 0.06, 1.2, this.R.rubber, 0, -0.04, 0, 0.01));
    [-0.62, 0.62].forEach((z) => grp.add(box(len, 0.16, 0.06, this.R.steel, 0, -0.06, z, 0)));
    this.scene.add(grp);
    const legs = Math.max(2, Math.round(len / 1.2) + 1);
    for (let i = 0; i < legs; i++) {
      const p = p0.clone().lerp(p1, i / (legs - 1));
      [-0.55, 0.55].forEach((dz) => this.scene.add(rodBetween(new THREE.Vector3(p.x, 0, p.z + dz), new THREE.Vector3(p.x, p.y - 0.1, p.z + dz), 0.03, this.R.steel)));
    }
    if (sheet) {
      // Sheet on the belt: a striped texture that moves at the line speed.
      const tex = this.sheetTexture();
      tex.repeat.set(len / 0.5, 1);
      const m = new THREE.Mesh(new THREE.BoxGeometry(len, 0.012, 0.9), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.75, metalness: 0.05 }));
      m.position.y = 0.0;
      m.receiveShadow = true;
      grp.add(m);
      this.sheetTex.push(tex);
    }
  }

  private sheetTexture() {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 16;
    const x = c.getContext('2d')!;
    x.fillStyle = tokenColor(this.host, '--hmi-3d-rubber').getStyle();
    x.fillRect(0, 0, 64, 16);
    x.fillStyle = tokenColor(this.host, '--hmi-3d-dark').getStyle();
    x.fillRect(30, 0, 4, 16);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  private buildConveyors() {
    const z = (id: string) => this.views.get(id)!.center.z;
    for (const [from, to, medium] of this.area.links) {
      const a = this.views.get(from);
      const b = this.views.get(to);
      if (!a || !b) continue;
      if (medium === 'batch') {
        // Inclined batch conveyor from under the mixer's chute up to the mill's nip.
        const p0 = new THREE.Vector3(a.center.x + 1.25, 0.8, z(from));
        const p1 = new THREE.Vector3(b.center.x - 0.9, 1.7, z(to));
        this.belt(p0, p1, false);
        this.batchStart.set(a.center.x + 0.9, 1.6, a.center.z);
        this.batchPath = [p0.clone().setY(p0.y + 0.15), p1.clone().setY(p1.y + 0.15)];
      } else {
        const p0 = new THREE.Vector3(a.center.x + a.w / 2 - 0.2, BELT_Y, z(from));
        const p1 = new THREE.Vector3(b.center.x - b.w / 2 + 0.2, BELT_Y, z(to));
        if (p1.x - p0.x > 0.3) this.belt(p0, p1, true);
      }
    }
  }

  /** Physical cameras on poles; their views feed the CCTV wall. */
  private buildCctvRig() {
    const shell = this.R.white;
    for (const c of CCTV_CAMERAS) {
      const cam = new THREE.PerspectiveCamera(52, CCTV_SIZE.w / CCTV_SIZE.h, 0.3, 120);
      cam.position.set(...c.pos);
      cam.lookAt(...c.look);
      this.cctvCams.push(cam);
      this.cctvRig.add(rodBetween(new THREE.Vector3(c.pos[0], 0, c.pos[2] + 0.3), new THREE.Vector3(c.pos[0], c.pos[1] + 0.1, c.pos[2] + 0.3), 0.05, this.R.steel));
      const head = new THREE.Group();
      head.position.set(...c.pos);
      head.lookAt(...c.look);
      head.add(box(0.22, 0.2, 0.42, shell, 0, 0, -0.05, 0.03), box(0.26, 0.03, 0.5, shell, 0, 0.12, -0.02, 0.01));
      this.cctvRig.add(head);
    }
    this.cctvRig.visible = false;
    this.scene.add(this.cctvRig);
  }

  private buildComposer() {
    const size = this.renderer.getSize(new THREE.Vector2());
    const composer = new EffectComposer(this.renderer);
    composer.addPass(new RenderPass(this.scene, this.camera));
    // Ambient occlusion gives contact shadows under rolls and frames. No bloom or glow.
    const ao = new GTAOPass(this.scene, this.camera, Math.max(1, size.x), Math.max(1, size.y));
    ao.blendIntensity = 0.85;
    ao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.5, thickness: 1.2, scale: 1.0, samples: 8 });
    composer.addPass(ao);
    composer.addPass(new OutputPass());
    this.composer = composer;
    this.ao = ao;
  }

  // ---------- camera ----------

  /** Fit the camera to a set of machines (null = the whole line). */
  private frame(ids: string[] | null, animate = true) {
    const list = [...this.views.values()].filter((v) => !ids || ids.includes(v.id));
    if (!list.length) return;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, h = 0;
    for (const v of list) {
      x0 = Math.min(x0, v.center.x - v.w / 2);
      x1 = Math.max(x1, v.center.x + v.w / 2);
      z0 = Math.min(z0, v.center.z - v.d / 2);
      z1 = Math.max(z1, v.center.z + v.d / 2);
      h = Math.max(h, v.model.crown);
    }
    const pad = ids ? 2.2 : 3;
    x0 -= pad;
    x1 += pad;
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    const vfov = THREE.MathUtils.degToRad(this.camera.fov);
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * Math.max(0.5, this.camera.aspect));
    const dist = Math.max(((x1 - x0) / 2 / Math.tan(hfov / 2)) * 0.92, (Math.max(h, z1 - z0) * 1.2) / Math.tan(vfov / 2), 9);
    const dir = new THREE.Vector3(-0.16, 0.42, 0.9).normalize();
    const target = new THREE.Vector3(cx, Math.min(2, h / 3), cz);
    const pos = target.clone().addScaledVector(dir, dist);
    this.moveTo(pos, target, animate);
  }

  private moveTo(pos: THREE.Vector3, target: THREE.Vector3, animate: boolean) {
    if (!animate) {
      this.tween = null;
      this.camera.position.copy(pos);
      this.controls.target.copy(target);
      this.controls.update();
      this.dirty = true;
      return;
    }
    this.tween = { p0: this.camera.position.clone(), p1: pos, t0: this.controls.target.clone(), t1: target, k: 0 };
  }

  zone(z: TwinZone) {
    if (this.walking) this.setWalk(false, null);
    this.frame(TWIN_ZONES.find((x) => x.value === z)?.equipment ?? null);
  }

  reset() {
    this.zone('all');
  }

  focus(id: string) {
    const v = this.views.get(id);
    if (!v || this.walking) return;
    const target = new THREE.Vector3(v.center.x, Math.min(2.2, v.model.crown / 2), v.center.z);
    this.moveTo(target.clone().add(new THREE.Vector3(-3, 5 + v.model.crown, 14)), target, true);
  }

  /** Show the main view from a CCTV camera's position. */
  viewFrom(index: number) {
    const c = CCTV_CAMERAS[index];
    if (!c) return;
    if (this.walking) this.setWalk(false, null);
    const to = new THREE.Vector3(...c.look);
    // The main view has a narrower lens (32° against 52°), so step back along the same line.
    const pos = new THREE.Vector3(...c.pos).sub(to).multiplyScalar(1.8).add(to);
    this.moveTo(pos, to, true);
  }

  // ---------- data ----------

  /** Apply states, the selection, alarm numbers and the live line values. */
  update(results: EquipmentResult[], selected: string | null, markers: Map<string, number> | null, live: TwinLive) {
    for (const r of results) {
      const v = this.views.get(r.id);
      if (v) renderChip(v.chip, r, selected === r.id, markers?.get(r.id));
    }
    const sel = selected ? this.views.get(selected) : undefined;
    this.ring.visible = Boolean(sel);
    if (sel) {
      const r = Math.max(sel.w, sel.d) * 0.72;
      this.ring.scale.set(r, r, 1);
      this.ring.position.set(sel.center.x, 0.06, sel.center.z);
    }
    const changed = live.mixPv !== this.live.mixPv || live.speed !== this.live.speed || live.playing !== this.live.playing;
    this.live = live;
    if (changed) this.elapsed = 0;
    const wind = this.views.get('WD01')?.model.windRoll;
    if (wind) {
      const s = Math.max(0.2, live.rollDiameterMm / FULL_ROLL_DIAMETER_MM);
      wind.scale.set(s, s, 1);
    }
    this.placeBatch();
    this.dirty = true;
  }

  /** The batch on its way: seconds since the mixing timer restarted decide where it is. */
  private placeBatch() {
    const { mixPv, mixSv, playing } = this.live;
    if (mixPv === null || !this.batchPath.length) {
      this.batch.visible = false;
      return;
    }
    const cycle = mixSv && mixSv > 0 ? mixSv : Infinity;
    const since = (mixPv + (playing ? this.elapsed : 0)) % cycle;
    const drop = 1;
    if (since < drop) {
      const k = since / drop;
      const end = this.batchPath[0];
      this.batch.position.lerpVectors(this.batchStart, end, k).setY(this.batchStart.y + (end.y - this.batchStart.y) * k * k);
      this.batch.visible = true;
    } else if (since < drop + BATCH_TRANSIT_S) {
      this.batch.position.lerpVectors(this.batchPath[0], this.batchPath[1], (since - drop) / BATCH_TRANSIT_S);
      this.batch.visible = true;
    } else this.batch.visible = false;
  }

  // ---------- CCTV ----------

  /** Start drawing the CCTV views into these canvases (null = stop). */
  setCctv(canvases: HTMLCanvasElement[] | null) {
    this.cctvCanvases = canvases;
    if (canvases && !this.cctvTarget) {
      this.cctvTarget = new THREE.WebGLRenderTarget(CCTV_SIZE.w, CCTV_SIZE.h);
      this.cctvTarget.texture.colorSpace = THREE.SRGBColorSpace;
    }
    this.cctvTimer = 0;
    this.cctvRig.visible = Boolean(canvases);
    this.dirty = true;
    if (canvases) for (let i = 0; i < canvases.length; i++) this.cctvShot(i);
  }

  private cctvShot(i: number) {
    const canvases = this.cctvCanvases;
    const rt = this.cctvTarget;
    if (!canvases || !rt || !canvases[i]) return;
    const { w, h } = CCTV_SIZE;
    this.cctvRig.visible = false;
    const ring = this.ring.visible;
    this.ring.visible = false;
    this.renderer.setRenderTarget(rt);
    this.renderer.render(this.scene, this.cctvCams[i]);
    this.renderer.readRenderTargetPixels(rt, 0, 0, w, h, this.cctvBuf);
    this.renderer.setRenderTarget(null);
    this.cctvRig.visible = true;
    this.ring.visible = ring;
    const ctx = canvases[i].getContext('2d');
    if (!ctx) return;
    const img = ctx.createImageData(w, h);
    // The render target is read bottom-up; a slight desaturation reads as a camera picture.
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const s = ((h - 1 - y) * w + x) * 4;
        const t = (y * w + x) * 4;
        const l = (this.cctvBuf[s] + this.cctvBuf[s + 1] + this.cctvBuf[s + 2]) / 3;
        img.data[t] = this.cctvBuf[s] * 0.75 + l * 0.25;
        img.data[t + 1] = this.cctvBuf[s + 1] * 0.75 + l * 0.25;
        img.data[t + 2] = this.cctvBuf[s + 2] * 0.75 + l * 0.25;
        img.data[t + 3] = 255;
      }
    ctx.putImageData(img, 0, 0);
  }

  // ---------- walk ----------

  /** First-person walk at eye height (null canvas = no minimap). */
  setWalk(on: boolean, map: HTMLCanvasElement | null) {
    if (on === this.walking) {
      this.map = map;
      return;
    }
    this.walking = on;
    this.map = map;
    this.walk.keys.clear();
    if (on) {
      this.saved = { pos: this.camera.position.clone(), target: this.controls.target.clone() };
      this.tween = null;
      this.controls.enabled = false;
      this.camera.fov = 60;
    } else {
      this.controls.enabled = true;
      this.camera.fov = 32;
      if (this.saved) {
        this.camera.position.copy(this.saved.pos);
        this.controls.target.copy(this.saved.target);
      }
      this.nearKey = '';
      this.onNear(null);
      this.onWalkEnd();
    }
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.dirty = true;
  }

  private blocked(x: number, z: number) {
    const b = this.bounds;
    if (x < b.x0 + 0.6 || x > b.x1 - 0.6 || z < b.z0 + 0.8 || z > b.z1 - 0.6) return true;
    for (const v of this.views.values()) if (Math.abs(x - v.center.x) < v.w / 2 + 0.35 && Math.abs(z - v.center.z) < v.d / 2 + 0.35) return true;
    // Conveyors between the machines block the way too.
    if (z > 1.3 && z < 2.7 && x > 1.5 && x < 30.5) return true;
    return false;
  }

  private walkStep(dt: number) {
    const k = this.walk.keys;
    const sp = (k.has('shift') ? 3.2 : 1.5) * dt;
    const fwd = (k.has('w') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0);
    const side = (k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('arrowleft') ? 1 : 0);
    const W = this.walk;
    if (fwd || side) {
      const dx = (-Math.sin(W.yaw) * fwd + Math.cos(W.yaw) * side) * sp;
      const dz = (-Math.cos(W.yaw) * fwd - Math.sin(W.yaw) * side) * sp;
      if (!this.blocked(W.pos.x + dx, W.pos.z)) W.pos.x += dx;
      if (!this.blocked(W.pos.x, W.pos.z + dz)) W.pos.z += dz;
    }
    const dir = new THREE.Vector3(-Math.sin(W.yaw) * Math.cos(W.pitch), Math.sin(W.pitch), -Math.cos(W.yaw) * Math.cos(W.pitch));
    this.camera.position.copy(W.pos);
    this.camera.lookAt(W.pos.clone().add(dir));
    // Nearest machine within 4.5 m.
    let best: View | null = null;
    let bd = 4.5;
    for (const v of this.views.values()) {
      const dxv = Math.max(0, Math.abs(W.pos.x - v.center.x) - v.w / 2);
      const dzv = Math.max(0, Math.abs(W.pos.z - v.center.z) - v.d / 2);
      const d = Math.hypot(dxv, dzv);
      if (d < bd) {
        bd = d;
        best = v;
      }
    }
    const key = best ? `${best.id}:${Math.round(bd * 2)}` : '';
    if (key !== this.nearKey) {
      this.nearKey = key;
      this.onNear(best ? { id: best.id, name: best.name, distance: Math.round(bd * 10) / 10 } : null);
    }
    this.drawMap(dir);
  }

  private drawMap(dir: THREE.Vector3) {
    const cv = this.map;
    const c = cv?.getContext('2d');
    if (!cv || !c) return;
    const b = this.bounds;
    const W = b.x1 - b.x0;
    const D = b.z1 - b.z0;
    const s = Math.min((cv.width - 4) / W, (cv.height - 4) / D);
    const X = (x: number) => 2 + (x - b.x0) * s;
    const Z = (z: number) => 2 + (z - b.z0) * s;
    const col = (n: string) => getComputedStyle(this.host).getPropertyValue(n).trim();
    c.clearRect(0, 0, cv.width, cv.height);
    c.fillStyle = col('--hmi-3d-map-bg');
    c.fillRect(0, 0, cv.width, cv.height);
    c.fillStyle = col('--hmi-3d-map-floor');
    c.fillRect(X(b.x0), Z(b.z0), W * s, D * s);
    c.fillStyle = col('--hmi-3d-map-eq');
    for (const v of this.views.values()) c.fillRect(X(v.center.x - v.w / 2), Z(v.center.z - v.d / 2), v.w * s, v.d * s);
    const px = X(this.walk.pos.x);
    const pz = Z(this.walk.pos.z);
    const ang = Math.atan2(dir.z, dir.x);
    c.fillStyle = col('--hmi-3d-map-cone');
    c.beginPath();
    c.moveTo(px, pz);
    c.arc(px, pz, cv.height * 0.25, ang - 0.5, ang + 0.5);
    c.closePath();
    c.fill();
    c.fillStyle = col('--hmi-3d-map-me');
    c.beginPath();
    c.arc(px, pz, Math.max(2, cv.height * 0.035), 0, Math.PI * 2);
    c.fill();
  }

  // ---------- input ----------

  private onPointerDown = (e: PointerEvent) => {
    this.walk.moved = 0;
    if (this.walking && e.button === 0) this.walk.drag = { x: e.clientX, y: e.clientY };
    this.downAt = { x: e.clientX, y: e.clientY };
  };
  private downAt: { x: number; y: number } | null = null;

  private onPointerMove = (e: PointerEvent) => {
    const d = this.walk.drag;
    if (!this.walking || !d) return;
    this.walk.yaw -= (e.clientX - d.x) * 0.0045;
    this.walk.pitch = Math.max(-1.1, Math.min(1.1, this.walk.pitch - (e.clientY - d.y) * 0.0035));
    this.walk.drag = { x: e.clientX, y: e.clientY };
  };

  private onPointerUp = (e: PointerEvent) => {
    this.walk.drag = null;
    const a = this.downAt;
    this.downAt = null;
    // A click (not a drag) on the canvas picks a machine.
    if (!a || e.target !== this.renderer.domElement || Math.hypot(e.clientX - a.x, e.clientY - a.y) > 4) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const p = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(p, this.camera);
    const hit = ray.intersectObjects([...this.views.values()].map((v) => v.model.group), true)[0];
    this.onSelect((hit?.object.userData.equipmentId as string | undefined) ?? null);
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (!this.walking) return;
    const tag = (document.activeElement?.tagName ?? '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.key === 'Escape') {
      e.preventDefault();
      this.setWalk(false, null);
      return;
    }
    const k = e.key.toLowerCase();
    if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift'].includes(k)) {
      this.walk.keys.add(k);
      e.preventDefault();
      e.stopPropagation();
    }
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.walk.keys.delete(e.key.toLowerCase());
  };

  /** Hold a walk key down (for tests and on-screen buttons). */
  press(key: string, down: boolean) {
    if (down) this.walk.keys.add(key);
    else this.walk.keys.delete(key);
  }

  // ---------- loop ----------

  private resize() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer?.setSize(w, h);
    // Ambient occlusion at half resolution: soft anyway, and a quarter of the cost.
    this.ao?.setSize(Math.ceil((w * this.renderer.getPixelRatio()) / 2), Math.ceil((h * this.renderer.getPixelRatio()) / 2));
    this.labels.setSize(w, h);
    this.dirty = true;
  }

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, this.clock.getDelta());
    const { playing, running, speed } = this.live;
    const moving = playing && running && speed !== null;
    if (playing) {
      this.elapsed += dt;
      this.placeBatch();
    }
    if (moving) {
      const f = speed! / NOMINAL_SPEED;
      for (const v of this.views.values()) for (const s of v.model.spins) s.obj.rotation[s.axis] += s.k * f * dt;
      for (const t of this.sheetTex) t.offset.x -= ((speed! / 60) * dt) / 0.5;
    }
    if (this.tween) {
      const tw = this.tween;
      tw.k = Math.min(1, tw.k + dt / 0.6);
      const e = tw.k * tw.k * (3 - 2 * tw.k);
      this.camera.position.lerpVectors(tw.p0, tw.p1, e);
      this.controls.target.lerpVectors(tw.t0, tw.t1, e);
      if (tw.k >= 1) this.tween = null;
      this.dirty = true;
    }
    if (this.walking) {
      this.walkStep(dt);
      this.dirty = true;
    } else this.controls.update();
    if (this.cctvCanvases) {
      this.cctvTimer += dt * 1000;
      if (this.cctvTimer >= CCTV_INTERVAL_MS) {
        this.cctvTimer = 0;
        this.cctvShot(this.cctvNext);
        this.cctvNext = (this.cctvNext + 1) % CCTV_CAMERAS.length;
      }
    }
    // Render only when something changed; a playing line changes every frame.
    if (!(this.dirty || playing)) return;
    this.dirty = false;
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('keyup', this.onKeyUp, true);
    this.controls.dispose();
    this.composer?.dispose();
    this.cctvTarget?.dispose();
    this.scene.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    for (const t of this.sheetTex) t.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labels.domElement.remove();
  }
}
