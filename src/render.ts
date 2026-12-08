import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BALL_R, CUP_R, HEDGE_T, WALL_T, SegKind, type Hole, type Vec } from './course';

/** Colour theme derived from the hole's hue (water stays blue, so avoid blue fairways). */
export function theme(hue: number) {
  let h = hue % 360;
  if (h > 175 && h < 245) h = (h + 80) % 360;
  const c = (hh: number, s: number, l: number) => new THREE.Color().setHSL(((hh % 360) + 360) % 360 / 360, s, l);
  return {
    fair: c(h, 0.42, 0.5), fair2: c(h, 0.42, 0.54),
    side: c(h, 0.35, 0.32),
    bg: c(h + 20, 0.32, 0.86),
    wall: c(h, 0.18, 0.95),
    hedge: c(h + 10, 0.4, 0.26),
    bumper: c(h + 160, 0.72, 0.6),
    water: c(203, 0.72, 0.56),
    sand: c(42, 0.62, 0.8),
    tee: c(h, 0.4, 0.42),
    flag: c(h + 160, 0.8, 0.55),
    css: (k: 'bg' | 'fair' | 'bumper') => `#${c(h + (k === 'bg' ? 20 : k === 'bumper' ? 160 : 0), k === 'bg' ? 0.32 : 0.6, k === 'bg' ? 0.86 : 0.5).getHexString()}`,
  };
}
export type Theme = ReturnType<typeof theme>;

const ELEV = THREE.MathUtils.degToRad(56);
const MIN_PX_PER_UNIT = 66;

interface HoleView { group: THREE.Group; hole: Hole; bumpers: THREE.Mesh[]; pulses: number[]; flag: THREE.Group }
interface Particle { m: THREE.Mesh; v: THREE.Vector3; spin: THREE.Vector3; life: number }

export class View {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
  private cur: HoleView | null = null;
  private old: HoleView | null = null;
  private ball: THREE.Mesh;
  private shadow: THREE.Mesh;
  private aim: THREE.Group;
  private aimBar: THREE.Mesh;
  private aimHead: THREE.Mesh;
  private ring: THREE.Mesh;
  private particles: Particle[] = [];
  private camTarget = new THREE.Vector3();
  private camDist = 10;
  private goalTarget = new THREE.Vector3();
  private goalDist = 10;
  private bg = new THREE.Color();
  private bgGoal = new THREE.Color();
  private transition = 0; // >0 while sliding to a new hole
  private dirty = true;
  ballPos: Vec = { x: 0, y: 0 };
  ballZ = 0; // height offset for drop animations
  overview = false;
  following = true;
  t: Theme = theme(120);

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.scene.background = this.bg;
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x445544, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.9);
    sun.position.set(-3, 8, 4);
    this.scene.add(sun);

    this.ball = new THREE.Mesh(new THREE.SphereGeometry(BALL_R, 24, 16), new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x222222 }));
    this.shadow = new THREE.Mesh(new THREE.CircleGeometry(BALL_R * 1.1, 20), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25, depthWrite: false }));
    this.shadow.rotation.x = -Math.PI / 2;
    this.ring = new THREE.Mesh(new THREE.RingGeometry(BALL_R * 1.6, BALL_R * 2.0, 32), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false }));
    this.ring.rotation.x = -Math.PI / 2;

    this.aim = new THREE.Group();
    const barGeo = new THREE.PlaneGeometry(1, 0.045).translate(0.5, 0, 0).rotateX(-Math.PI / 2);
    this.aimBar = new THREE.Mesh(barGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false }));
    const tri = new THREE.Shape([new THREE.Vector2(0, -0.065), new THREE.Vector2(0.11, 0), new THREE.Vector2(0, 0.065)]);
    this.aimHead = new THREE.Mesh(new THREE.ShapeGeometry(tri).rotateX(-Math.PI / 2), this.aimBar.material);
    this.aim.add(this.aimBar, this.aimHead);
    this.aim.visible = false;
  }

  resize(w: number, h: number) {
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.updateGoal(true);
    this.dirty = true;
  }

  // ---------- building ----------
  private build(h: Hole, t: Theme): HoleView {
    const g = new THREE.Group();
    const lam = (c: THREE.Color) => new THREE.MeshLambertMaterial({ color: c });
    // fairway platform, mown in stripes
    const top: THREE.BufferGeometry[][] = [[], []];
    const sides: THREE.BufferGeometry[] = [];
    for (let y = 0; y < h.rows; y++) for (let x = 0; x < h.cols; x++) {
      if (!h.fair[y * h.cols + x]) continue;
      top[y % 2].push(new THREE.PlaneGeometry(1.004, 1.004).rotateX(-Math.PI / 2).translate(x + 0.5, 0, -(y + 0.5)));
      sides.push(new THREE.BoxGeometry(1, 0.3, 1).translate(x + 0.5, -0.1505, -(y + 0.5)));
    }
    top.forEach((arr, i) => arr.length && g.add(new THREE.Mesh(mergeGeometries(arr), lam(i ? t.fair2 : t.fair))));
    g.add(new THREE.Mesh(mergeGeometries(sides), lam(t.side)));

    // walls and hedges
    const walls: THREE.BufferGeometry[] = [], hedges: THREE.BufferGeometry[] = [];
    for (const s of h.segs) {
      const hedge = s.k === SegKind.Hedge;
      const th = (hedge ? HEDGE_T : WALL_T) * 2, ht = hedge ? 0.17 : 0.11;
      const len = Math.hypot(s.bx - s.ax, s.by - s.ay) + th;
      const geo = new THREE.BoxGeometry(len, ht, th)
        .rotateY(Math.atan2(s.by - s.ay, s.bx - s.ax))
        .translate((s.ax + s.bx) / 2, ht / 2, -(s.ay + s.by) / 2);
      (hedge ? hedges : walls).push(geo);
    }
    if (walls.length) g.add(new THREE.Mesh(mergeGeometries(walls), lam(t.wall)));
    if (hedges.length) g.add(new THREE.Mesh(mergeGeometries(hedges), lam(t.hedge)));

    // sand & water
    for (const z of h.zones) {
      const water = z.k === 'water';
      const geo = z.s === 'c' ? new THREE.CircleGeometry(z.r, 40) : new THREE.PlaneGeometry(z.w, z.h);
      geo.rotateX(-Math.PI / 2).translate(z.x, water ? 0.004 : 0.003, -z.y);
      g.add(new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: water ? t.water : t.sand })));
      if (water) {
        const rim = z.s === 'c' ? new THREE.RingGeometry(z.r * 0.72, z.r * 0.78, 40) : new THREE.PlaneGeometry(z.w * 0.7, 0.02);
        rim.rotateX(-Math.PI / 2).translate(z.x, 0.005, -z.y);
        g.add(new THREE.Mesh(rim, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35 })));
      }
    }

    // bumpers
    const bumpers: THREE.Mesh[] = [];
    const bmat = new THREE.MeshLambertMaterial({ color: t.bumper, emissive: t.bumper.clone().multiplyScalar(0.15) });
    for (const b of h.bumpers) {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(b.r, b.r, 0.13, 28), bmat);
      m.position.set(b.x, 0.065, -b.y);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(b.r * 0.55, b.r * 0.55, 0.01, 20), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7 }));
      cap.position.y = 0.07;
      m.add(cap);
      g.add(m); bumpers.push(m);
    }

    // tee mat
    const tee = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.24).rotateX(-Math.PI / 2), lam(t.tee));
    tee.position.set(h.tee.x, 0.002, -h.tee.y);
    g.add(tee);

    // cup + flag
    const cup = new THREE.Mesh(new THREE.CircleGeometry(CUP_R, 36).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x1b211e }));
    cup.position.set(h.cup.x, 0.006, -h.cup.y);
    g.add(cup);
    const flag = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.55, 8), lam(new THREE.Color(0xf4f4f4)));
    pole.position.y = 0.275;
    const cloth = new THREE.Mesh(
      new THREE.ShapeGeometry(new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0.2, -0.06), new THREE.Vector2(0, -0.12)])),
      new THREE.MeshLambertMaterial({ color: t.flag, side: THREE.DoubleSide }));
    cloth.position.set(0.008, 0.55, 0);
    flag.add(pole, cloth);
    flag.position.copy(cup.position);
    g.add(flag);

    return { group: g, hole: h, bumpers, pulses: bumpers.map(() => 0), flag };
  }

  /** Show a new hole. animate = slide forward from the previous one. */
  setHole(h: Hole, animate: boolean) {
    const t = theme(h.hue);
    this.t = t;
    const hv = this.build(h, t);
    if (this.old) this.dispose(this.old);
    if (this.cur && animate) {
      const prev = this.cur;
      const off = new THREE.Vector3(prev.hole.cols / 2 - h.cols / 2, 0, -(prev.hole.rows + 3.5));
      hv.group.position.copy(prev.group.position).add(off);
      this.old = prev;
      this.transition = 1.4;
    } else if (this.cur) {
      this.dispose(this.cur);
    }
    this.cur = hv;
    this.scene.add(hv.group);
    hv.group.add(this.ball, this.shadow, this.ring, this.aim);
    this.bgGoal.copy(t.bg);
    if (!animate) this.bg.copy(t.bg);
    this.ballZ = 0;
    this.setBall(h.tee);
    this.updateGoal(!animate);
  }

  private dispose(hv: HoleView) {
    this.scene.remove(hv.group);
    hv.group.traverse(o => {
      if (o instanceof THREE.Mesh && o !== this.ball && o !== this.shadow && o !== this.ring && o !== this.aimBar && o !== this.aimHead) {
        o.geometry.dispose();
        (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.dispose());
      }
    });
  }

  setBall(p: Vec) {
    this.ballPos = { x: p.x, y: p.y };
    this.ball.position.set(p.x, BALL_R + this.ballZ, -p.y);
    this.ball.visible = this.ballZ > -BALL_R * 3;
    this.shadow.position.set(p.x + 0.025, 0.007, -p.y + 0.02);
    this.shadow.visible = this.ballZ >= -0.001;
    this.ring.position.set(p.x, 0.008, -p.y);
    this.dirty = true;
  }
  showRing(v: boolean) { if (this.ring.visible !== v) { this.ring.visible = v; this.dirty = true; } }

  showAim(angle: number, power: number) {
    this.aim.visible = true;
    this.aim.position.set(this.ballPos.x, 0.012, -this.ballPos.y);
    this.aim.rotation.y = angle;
    const len = 0.18 + power * 1.3;
    this.aimBar.scale.x = len;
    this.aimHead.position.x = len;
    const c = new THREE.Color().setHSL((0.33 - power * 0.33), 0.85, 0.6);
    (this.aimBar.material as THREE.MeshBasicMaterial).color.copy(c);
    this.dirty = true;
  }
  hideAim() { if (this.aim.visible) { this.aim.visible = false; this.dirty = true; } }

  pulseBumper(i: number) { if (this.cur) { this.cur.pulses[i] = 1; this.dirty = true; } }

  /** Confetti + ring burst from the cup. level 0..4 */
  celebrate(level: number) {
    if (!this.cur) return;
    const n = [26, 55, 100, 140, 190][level] ?? 26;
    const cols = [this.t.flag, this.t.bumper, new THREE.Color(0xffffff), new THREE.Color().setHSL(0.13, 0.9, 0.6), this.t.fair2];
    const geo = new THREE.PlaneGeometry(0.035, 0.022);
    const c = this.cur.hole.cup;
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: cols[i % cols.length], side: THREE.DoubleSide, transparent: true }));
      m.position.set(c.x, 0.05, -c.y);
      const a = Math.random() * Math.PI * 2, sp = 0.5 + Math.random() * (1 + level * 0.35);
      this.particles.push({
        m, v: new THREE.Vector3(Math.cos(a) * sp, 2 + Math.random() * (1.6 + level * 0.5), Math.sin(a) * sp),
        spin: new THREE.Vector3(Math.random() * 12, Math.random() * 12, Math.random() * 12), life: 1.6 + Math.random() * 0.8,
      });
      this.cur.group.add(m);
    }
    this.dirty = true;
  }

  // ---------- camera ----------
  private viewFor(wUnits: number, hUnits: number) {
    const vf = THREE.MathUtils.degToRad(this.camera.fov);
    const hf = 2 * Math.atan(Math.tan(vf / 2) * this.camera.aspect);
    const dW = (wUnits / 2) / Math.tan(hf / 2);
    const dH = (hUnits * Math.sin(ELEV) / 2) / Math.tan(vf / 2);
    return Math.max(dW, dH);
  }
  private pxPerUnit(d: number) {
    const vf = THREE.MathUtils.degToRad(this.camera.fov);
    return this.renderer.domElement.clientHeight / (2 * d * Math.tan(vf / 2));
  }

  /** Recompute where the camera wants to be. */
  updateGoal(snap = false) {
    if (!this.cur) return;
    const h = this.cur.hole, gp = this.cur.group.position;
    // the HUD eats the top of the screen; frame a bit taller than the hole
    const over = this.viewFor(h.cols + 0.9, h.rows + 1.9);
    const fits = this.pxPerUnit(over) >= MIN_PX_PER_UNIT;
    if (this.overview || fits || !this.following) {
      this.goalDist = over;
      this.goalTarget.set(gp.x + h.cols / 2, 0, gp.z - h.rows / 2 + 0.25);
    } else {
      const vf = THREE.MathUtils.degToRad(this.camera.fov);
      const d = this.renderer.domElement.clientHeight / (2 * MIN_PX_PER_UNIT * Math.tan(vf / 2));
      this.goalDist = d;
      const visH = (2 * d * Math.tan(vf / 2)) / Math.sin(ELEV);
      const visW = visH * this.camera.aspect * Math.sin(ELEV);
      const b = this.ballPos;
      // look a little ahead toward the cup
      let tx = b.x + (h.cup.x - b.x) * 0.25, ty = b.y + Math.min(1.6, (h.cup.y - b.y) * 0.4);
      const clamp = (v: number, lo: number, hi: number) => lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v));
      tx = clamp(tx, visW / 2 - 0.4, h.cols - visW / 2 + 0.4);
      ty = clamp(ty, visH * 0.42 - 0.6, h.rows - visH * 0.42 + 0.9);
      this.goalTarget.set(gp.x + tx, 0, gp.z - ty);
    }
    if (snap) { this.camTarget.copy(this.goalTarget); this.camDist = this.goalDist; }
    this.dirty = true;
  }

  /** Convert a screen point into hole coordinates on the ground plane. */
  screenToHole(px: number, py: number): Vec | null {
    if (!this.cur) return null;
    const el = this.renderer.domElement, r = el.getBoundingClientRect();
    const ndc = new THREE.Vector2(((px - r.left) / r.width) * 2 - 1, -((py - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hit = new THREE.Vector3();
    if (!ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit)) return null;
    const gp = this.cur.group.position;
    return { x: hit.x - gp.x, y: -(hit.z - gp.z) };
  }

  get busy() { return this.transition > 0 || this.particles.length > 0; }

  frame(dt: number) {
    let anim = false;
    if (this.transition > 0) {
      this.transition = Math.max(0, this.transition - dt);
      anim = true;
      if (this.transition === 0 && this.old && this.cur) {
        // shift the world back to the origin so coordinates never grow
        this.dispose(this.old); this.old = null;
        const off = this.cur.group.position.clone();
        this.cur.group.position.set(0, 0, 0);
        this.camTarget.sub(off); this.goalTarget.sub(off);
      }
    }
    // camera easing
    const k = 1 - Math.exp(-dt * (this.transition > 0 ? 3.2 : 4.5));
    const dd = this.goalDist - this.camDist;
    const dtg = this.camTarget.distanceTo(this.goalTarget);
    if (Math.abs(dd) > 0.002 || dtg > 0.002) {
      this.camDist += dd * k;
      this.camTarget.lerp(this.goalTarget, k);
      anim = true;
    }
    this.camera.position.set(this.camTarget.x, this.camTarget.y + Math.sin(ELEV) * this.camDist, this.camTarget.z + Math.cos(ELEV) * this.camDist);
    this.camera.lookAt(this.camTarget);
    if (!this.bg.equals(this.bgGoal)) { this.bg.lerp(this.bgGoal, Math.min(1, k * 1.5)); anim = true; if (this.transition === 0) this.bg.copy(this.bgGoal); }

    // bumper pulses
    if (this.cur) this.cur.pulses.forEach((p, i) => {
      if (p <= 0) return;
      const np = Math.max(0, p - dt * 4);
      this.cur!.pulses[i] = np;
      const s = 1 + np * 0.25;
      this.cur!.bumpers[i].scale.set(s, 1 + np * 0.4, s);
      anim = true;
    });

    // confetti
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      p.v.y -= 5.5 * dt;
      p.v.multiplyScalar(1 - 1.6 * dt);
      p.m.position.addScaledVector(p.v, dt);
      p.m.rotation.x += p.spin.x * dt; p.m.rotation.y += p.spin.y * dt; p.m.rotation.z += p.spin.z * dt;
      if (p.m.position.y < 0.01) { p.m.position.y = 0.01; p.v.set(0, 0, 0); p.spin.set(0, 0, 0); }
      (p.m.material as THREE.MeshBasicMaterial).opacity = Math.min(1, p.life * 2);
      if (p.life <= 0) {
        p.m.parent?.remove(p.m);
        (p.m.material as THREE.Material).dispose();
        this.particles.splice(i, 1);
      }
      anim = true;
    }

    if (anim || this.dirty) {
      this.renderer.render(this.scene, this.camera);
      this.dirty = false;
    }
  }
}
