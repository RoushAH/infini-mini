import { BALL_R, HEDGE_T, WALL_T, SegKind, type Hole, type Shot, isFair, zoneContains } from './course';
import { Course, simulate } from './physics';
import { generateLayout } from './generator';
import { makeRng } from './rng';

/**
 * Par solver: breadth-first search over shots (≤3 deep). A finishing shot only
 * counts if it still drops with small aim/power errors — i.e. a *good* player
 * can make it, not just a pixel-perfect robot.
 */
const RES = 0.1;

export function distanceField(h: Hole) {
  const w = Math.ceil(h.cols / RES), ht = Math.ceil(h.rows / RES);
  const dist = new Float64Array(w * ht).fill(Infinity);
  const blocked = new Uint8Array(w * ht);
  for (let j = 0; j < ht; j++) for (let i = 0; i < w; i++) {
    const x = (i + 0.5) * RES, y = (j + 0.5) * RES;
    let b = !isFair(h, x, y) || h.zones.some(z => z.k === 'water' && zoneContains(z, x, y));
    if (!b) b = h.bumpers.some(u => Math.hypot(x - u.x, y - u.y) < u.r + BALL_R);
    if (!b) for (const s of h.segs) {
      const dx = s.bx - s.ax, dy = s.by - s.ay;
      let t = ((x - s.ax) * dx + (y - s.ay) * dy) / (dx * dx + dy * dy);
      t = Math.max(0, Math.min(1, t));
      if (Math.hypot(x - s.ax - dx * t, y - s.ay - dy * t) < BALL_R * 0.8 + (s.k === SegKind.Hedge ? HEDGE_T : WALL_T)) { b = true; break; }
    }
    blocked[j * w + i] = b ? 1 : 0;
  }
  // Dijkstra (8-neighbour) from the cup, simple binary heap
  const heap: number[] = [], key: number[] = [];
  const push = (n: number, d: number) => {
    heap.push(n); key.push(d);
    let i = heap.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (key[p] <= key[i]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; [key[p], key[i]] = [key[i], key[p]]; i = p; }
  };
  const pop = () => {
    const n = heap[0], d = key[0];
    const ln = heap.pop()!, lk = key.pop()!;
    if (heap.length) {
      heap[0] = ln; key[0] = lk;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < heap.length && key[l] < key[m]) m = l;
        if (r < heap.length && key[r] < key[m]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]]; [key[m], key[i]] = [key[i], key[m]]; i = m;
      }
    }
    return [n, d];
  };
  const ci = Math.floor(h.cup.x / RES), cj = Math.floor(h.cup.y / RES);
  dist[cj * w + ci] = 0; push(cj * w + ci, 0);
  const nb = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]];
  while (heap.length) {
    const [n, d] = pop();
    if (d > dist[n]) continue;
    const i = n % w, j = (n - i) / w;
    for (const [di, dj, c] of nb) {
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= w || nj >= ht) continue;
      const m = nj * w + ni;
      if (blocked[m]) continue;
      const nd = d + c * RES;
      if (nd < dist[m]) { dist[m] = nd; push(m, nd); }
    }
  }
  return (x: number, y: number) => {
    const i = Math.floor(x / RES), j = Math.floor(y / RES);
    if (i < 0 || j < 0 || i >= w || j >= ht) return Infinity;
    return dist[j * w + i];
  };
}

const POWERS = [0.08, 0.13, 0.19, 0.26, 0.34, 0.43, 0.53, 0.64, 0.76, 0.88, 1.0];
const ANG_STEPS = 144;
const DA = 0.5 * Math.PI / 180, DP = 0.025;

export interface SolveStats { sims: number; ms: number }

export function solve(h: Hole, stats?: SolveStats): { best: number; sol: Shot[] } | null {
  const t0 = performance.now();
  let sims = 0;
  const c = new Course(h);
  const df = distanceField(h);
  if (!isFinite(df(h.tee.x, h.tee.y))) return null;
  const sim = (x: number, y: number, a: number, p: number) => { sims++; return simulate(c, x, y, a, p); };
  const sinks = (x: number, y: number, a: number, p: number) => sim(x, y, a, p).outcome === 'sunk';
  const robust = (x: number, y: number, a: number, p: number) => {
    let n = 0;
    if (sinks(x, y, a - DA, p)) n++;
    if (sinks(x, y, a + DA, p)) n++;
    if (n === 0) return false;
    if (sinks(x, y, a, Math.max(0.02, p - DP))) n++;
    if (sinks(x, y, a, Math.min(1, p + DP))) n++;
    return n >= 3;
  };

  type Node = { x: number; y: number; shots: Shot[] };
  let frontier: Node[] = [{ x: h.tee.x, y: h.tee.y, shots: [] }];
  for (let depth = 1; depth <= 3; depth++) {
    const cands: { x: number; y: number; d: number; shots: Shot[] }[] = [];
    for (const node of frontier) {
      const { x, y } = node;
      const tryFinish = (a: number, p: number): boolean => {
        if (robust(x, y, a, p)) { node.shots.push({ a, p }); return true; }
        return false;
      };
      // 1. direct aims at the cup
      const a0 = Math.atan2(h.cup.y - y, h.cup.x - x);
      for (let da = -6; da <= 6; da++) for (let p = 0.05; p <= 1.001; p += 0.05) {
        const a = a0 + da * 0.003;
        if (sinks(x, y, a, p) && tryFinish(a, p)) return done(depth, node.shots);
      }
      // 2. coarse sweep (also explores for the next shot)
      const near: { a: number; p: number; m: number }[] = [];
      for (let k = 0; k < ANG_STEPS; k++) {
        const a = (k / ANG_STEPS) * Math.PI * 2;
        for (const p of POWERS) {
          const r = sim(x, y, a, p);
          if (r.outcome === 'sunk') { if (tryFinish(a, p)) return done(depth, node.shots); }
          else if (r.minCup < 0.45) near.push({ a, p, m: r.minCup });
          if (r.outcome === 'rest' && depth < 3) {
            const d = df(r.x, r.y);
            if (isFinite(d)) cands.push({ x: r.x, y: r.y, d, shots: [...node.shots, { a, p }] });
          }
        }
      }
      // 3. refine the near misses (bank shots etc.)
      near.sort((u, v) => u.m - v.m);
      for (const n of near.slice(0, 24)) {
        for (let da = -5; da <= 5; da++) for (let dp = -3; dp <= 3; dp++) {
          const a = n.a + da * 0.0045, p = Math.min(1, Math.max(0.03, n.p + dp * 0.018));
          if (sinks(x, y, a, p) && tryFinish(a, p)) return done(depth, node.shots);
        }
      }
    }
    // next frontier: closest distinct resting spots
    cands.sort((u, v) => u.d - v.d);
    const seen = new Set<string>();
    frontier = [];
    for (const cd of cands) {
      const key = `${Math.round(cd.x / 0.45)},${Math.round(cd.y / 0.45)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      frontier.push({ x: cd.x, y: cd.y, shots: cd.shots });
      if (frontier.length >= (depth === 1 ? 7 : 6)) break;
    }
  }
  if (stats) { stats.sims = sims; stats.ms = performance.now() - t0; }
  return null;

  function done(best: number, sol: Shot[]) {
    if (stats) { stats.sims = sims; stats.ms = performance.now() - t0; }
    return { best, sol };
  }
}

/** Generate layouts until one is makeable in ≤3 shots, then set its par. */
export function generateHole(seed: number, log?: (s: string) => void): Hole {
  const r0 = makeRng(seed ^ 0x5bd1e995).next();
  const target = r0 < 0.35 ? 2 : r0 < 0.75 ? 3 : 4;
  for (let attempt = 0; ; attempt++) {
    const s = (seed + Math.imul(attempt, 0x9e3779b1)) >>> 0;
    const h = generateLayout(s, target);
    const st: SolveStats = { sims: 0, ms: 0 };
    const r = solve(h, st);
    log?.(`attempt ${attempt} seed ${s}: ${r ? `best ${r.best}` : 'fail'} (${st.sims} sims, ${st.ms.toFixed(0)} ms)`);
    if (r && (r.best + 1 === target || attempt >= 30)) { h.best = r.best; h.par = parFor(h, r.best); h.sol = r.sol; h.seed = s; return h; }
  }
}

/**
 * Par from the solver's best. Base is best + 1, then eased for humans:
 * an ace-able hole is par 3 (never par 2), and a three-shot hole with water
 * on the playing line is par 5. Only round water sits on path cells — square
 * water is always a side pocket — so that's how "on the line" is detected.
 */
export function parFor(h: Hole, best: number): number {
  const base = best + 1;
  if (base <= 2) return 3;
  if (base === 4 && h.zones.some(z => z.k === 'water' && z.s === 'c')) return 5;
  return base;
}
