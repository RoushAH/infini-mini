import {
  BALL_R, CUP_R, HEDGE_T, VMAX, WALL_T, SegKind,
  type Hole, isFair, zoneContains,
} from './course';

/**
 * Deterministic top-down ball simulation. The exact same code drives the
 * on-screen ball and the par solver, so "the solver can make it" means the
 * player can too.
 */
export const DT = 1 / 120;
const DECEL = 0.85, DRAG = 0.32; // fairway rolling resistance
const SAND_DECEL = 4.2, SAND_DRAG = 1.9; // crossable, but it costs you
const WALL_E = 0.95; // walls keep 95% of speed, mirror reflection
const HEDGE_NORMAL = 0.18, HEDGE_TANGENT = 0.5; // hedges soak up the hit
const BUMP_ADD = 1.6, BUMP_MAX = VMAX * 1.15; // bumpers add speed
const CAPTURE = 1.45; // max speed the cup will swallow
const CUP_PULL = 5.0;
const MAX_TIME = 30;

export type Outcome = 'moving' | 'rest' | 'sunk' | 'water' | 'ob';
export interface SimEvent { kind: 'wall' | 'hedge' | 'bumper' | 'sand' | 'lip'; speed: number; index: number }

interface Bucket { segs: number[]; bumps: number[]; zones: number[] }

export class Course {
  readonly hole: Hole;
  private buckets: Bucket[];
  private bw: number;
  // flat segment data for speed
  private sx: Float64Array; private sy: Float64Array; private sdx: Float64Array; private sdy: Float64Array;
  private slen2: Float64Array; private sreach: Float64Array; private skind: Uint8Array;

  constructor(hole: Hole) {
    this.hole = hole;
    const n = hole.segs.length;
    this.sx = new Float64Array(n); this.sy = new Float64Array(n);
    this.sdx = new Float64Array(n); this.sdy = new Float64Array(n);
    this.slen2 = new Float64Array(n); this.sreach = new Float64Array(n); this.skind = new Uint8Array(n);
    hole.segs.forEach((s, i) => {
      this.sx[i] = s.ax; this.sy[i] = s.ay; this.sdx[i] = s.bx - s.ax; this.sdy[i] = s.by - s.ay;
      this.slen2[i] = this.sdx[i] ** 2 + this.sdy[i] ** 2 || 1e-9;
      this.sreach[i] = BALL_R + (s.k === SegKind.Hedge ? HEDGE_T : WALL_T);
      this.skind[i] = s.k;
    });
    // spatial buckets: one per cell, with a 1-cell margin all round
    this.bw = hole.cols + 2;
    const bh = hole.rows + 2;
    this.buckets = [];
    const m = 0.3;
    for (let by = 0; by < bh; by++) for (let bx = 0; bx < this.bw; bx++) {
      const x0 = bx - 1 - m, y0 = by - 1 - m, x1 = bx + m, y1 = by + m;
      const b: Bucket = { segs: [], bumps: [], zones: [] };
      hole.segs.forEach((s, i) => {
        if (Math.max(s.ax, s.bx) >= x0 && Math.min(s.ax, s.bx) <= x1 && Math.max(s.ay, s.by) >= y0 && Math.min(s.ay, s.by) <= y1) b.segs.push(i);
      });
      hole.bumpers.forEach((u, i) => {
        if (u.x + u.r >= x0 && u.x - u.r <= x1 && u.y + u.r >= y0 && u.y - u.r <= y1) b.bumps.push(i);
      });
      hole.zones.forEach((z, i) => {
        const hw = z.s === 'c' ? z.r : z.w / 2, hh = z.s === 'c' ? z.r : z.h / 2;
        if (z.x + hw >= x0 && z.x - hw <= x1 && z.y + hh >= y0 && z.y - hh <= y1) b.zones.push(i);
      });
      this.buckets.push(b);
    }
  }

  bucket(x: number, y: number): Bucket | null {
    const bx = Math.floor(x) + 1, by = Math.floor(y) + 1;
    if (bx < 0 || by < 0 || bx >= this.bw || by >= this.hole.rows + 2) return null;
    return this.buckets[by * this.bw + bx];
  }

  zoneAt(x: number, y: number, b: Bucket | null): 'sand' | 'water' | null {
    if (!b) return null;
    let res: 'sand' | 'water' | null = null;
    for (const i of b.zones) {
      const z = this.hole.zones[i];
      if (zoneContains(z, x, y)) { if (z.k === 'water') return 'water'; res = 'sand'; }
    }
    return res;
  }

  /** Collide the ball with everything in its bucket. Mutates ball. */
  collide(ball: Ball, b: Bucket, events: SimEvent[] | null) {
    for (const i of b.segs) {
      const px = ball.x - this.sx[i], py = ball.y - this.sy[i];
      let t = (px * this.sdx[i] + py * this.sdy[i]) / this.slen2[i];
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const cx = this.sx[i] + this.sdx[i] * t, cy = this.sy[i] + this.sdy[i] * t;
      let nx = ball.x - cx, ny = ball.y - cy;
      const d2 = nx * nx + ny * ny, reach = this.sreach[i];
      if (d2 >= reach * reach) continue;
      const d = Math.sqrt(d2) || 1e-9;
      nx /= d; ny /= d;
      const vn = ball.vx * nx + ball.vy * ny;
      ball.x = cx + nx * reach; ball.y = cy + ny * reach;
      if (vn >= 0) continue;
      if (this.skind[i] === SegKind.Hedge) {
        const tx = ball.vx - vn * nx, ty = ball.vy - vn * ny;
        ball.vx = tx * HEDGE_TANGENT - vn * nx * HEDGE_NORMAL;
        ball.vy = ty * HEDGE_TANGENT - vn * ny * HEDGE_NORMAL;
        events?.push({ kind: 'hedge', speed: -vn, index: i });
      } else {
        ball.vx = (ball.vx - 2 * vn * nx) * WALL_E;
        ball.vy = (ball.vy - 2 * vn * ny) * WALL_E;
        events?.push({ kind: 'wall', speed: -vn, index: i });
      }
    }
    for (const i of b.bumps) {
      const u = this.hole.bumpers[i];
      let nx = ball.x - u.x, ny = ball.y - u.y;
      const reach = u.r + BALL_R, d2 = nx * nx + ny * ny;
      if (d2 >= reach * reach) continue;
      const d = Math.sqrt(d2) || 1e-9;
      nx /= d; ny /= d;
      ball.x = u.x + nx * reach; ball.y = u.y + ny * reach;
      const vn = ball.vx * nx + ball.vy * ny;
      if (vn >= 0) continue;
      const speed = Math.hypot(ball.vx, ball.vy);
      let rx = ball.vx - 2 * vn * nx, ry = ball.vy - 2 * vn * ny;
      const rl = Math.hypot(rx, ry) || 1;
      const out = Math.min(speed + BUMP_ADD, BUMP_MAX);
      ball.vx = rx / rl * out; ball.vy = ry / rl * out;
      events?.push({ kind: 'bumper', speed: out, index: i });
    }
  }
}

export class Ball {
  x: number; y: number; vx = 0; vy = 0;
  t = 0;
  outcome: Outcome = 'moving';
  minCup = Infinity; // closest approach to cup (solver hint)
  inSand = false;
  constructor(x: number, y: number) { this.x = x; this.y = y; }

  launch(angle: number, power: number) {
    const v = VMAX * Math.max(0, Math.min(1, power));
    this.vx = Math.cos(angle) * v; this.vy = Math.sin(angle) * v;
    this.outcome = 'moving'; this.t = 0;
  }
  get speed() { return Math.hypot(this.vx, this.vy); }

  /** Advance one fixed DT. */
  step(c: Course, events: SimEvent[] | null = null): Outcome {
    if (this.outcome !== 'moving') return this.outcome;
    const speed0 = this.speed;
    const sub = Math.max(1, Math.ceil((speed0 * DT) / (BALL_R * 0.45)));
    const h = DT / sub;
    const cup = c.hole.cup;
    for (let s = 0; s < sub; s++) {
      const b = c.bucket(this.x, this.y);
      const zone = c.zoneAt(this.x, this.y, b);
      const sand = zone === 'sand';
      if (sand && !this.inSand) events?.push({ kind: 'sand', speed: this.speed, index: 0 });
      this.inSand = sand;
      // rolling resistance
      let sp = Math.hypot(this.vx, this.vy);
      const dec = sand ? SAND_DECEL + SAND_DRAG * sp : DECEL + DRAG * sp;
      const ns = sp - dec * h;
      if (ns <= 0) { this.vx = 0; this.vy = 0; sp = 0; }
      else { const k = ns / sp; this.vx *= k; this.vy *= k; sp = ns; }
      // the cup
      const dx = cup.x - this.x, dy = cup.y - this.y;
      const dc = Math.hypot(dx, dy);
      if (dc < this.minCup) this.minCup = dc;
      if (dc < CUP_R) {
        if (sp < CAPTURE) { this.outcome = 'sunk'; this.x = cup.x; this.y = cup.y; this.vx = this.vy = 0; return this.outcome; }
        const pull = CUP_PULL * h / (dc + 0.02);
        this.vx += dx * pull; this.vy += dy * pull;
        if (dc < CUP_R * 0.5) events?.push({ kind: 'lip', speed: sp, index: 0 });
      }
      if (sp === 0) { this.outcome = 'rest'; return this.outcome; }
      this.x += this.vx * h; this.y += this.vy * h;
      if (b) c.collide(this, b, events);
      if (!isFair(c.hole, this.x, this.y)) { this.outcome = 'ob'; return this.outcome; }
      if (zone === 'water' || c.zoneAt(this.x, this.y, c.bucket(this.x, this.y)) === 'water') {
        this.outcome = 'water'; return this.outcome;
      }
    }
    this.t += DT;
    if (this.t > MAX_TIME) { this.vx = this.vy = 0; this.outcome = 'rest'; }
    return this.outcome;
  }
}

export interface ShotResult { outcome: Exclude<Outcome, 'moving'>; x: number; y: number; minCup: number; t: number }

/** Run a whole shot to completion instantly. */
export function simulate(c: Course, x: number, y: number, angle: number, power: number): ShotResult {
  const b = new Ball(x, y);
  b.launch(angle, power);
  let o: Outcome = 'moving';
  while (o === 'moving') o = b.step(c);
  return { outcome: o, x: b.x, y: b.y, minCup: b.minCup, t: b.t };
}
