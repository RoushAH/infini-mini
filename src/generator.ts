import { makeRng, type Rng } from './rng';
import { GEN_VERSION, SegKind, type Hole, type Seg, type Zone, type Bumper, type Vec, zoneContains } from './course';

/**
 * Builds a hole layout on a grid of 1x1 cells: a self-avoiding walk from the tee
 * (bottom) to the cup (top), optionally widened, then dressed with walls,
 * hedges, open (out-of-bounds) edges, bumpers, sand and water.
 * Par is NOT set here — the solver decides it.
 */
const MAX_COLS = 5, MAX_ROWS = 12;
type Dir = [number, number];
const UP: Dir = [0, 1], DOWN: Dir = [0, -1], LEFT: Dir = [-1, 0], RIGHT: Dir = [1, 0];

interface Cell { x: number; y: number; owner: number; path: boolean }

function walk(rng: Rng, len: number, straightBias: number): Cell[] | null {
  const start = { x: rng.int(0, MAX_COLS - 1), y: 0 };
  const cells: Cell[] = [{ ...start, owner: 0, path: true }];
  const used = new Set([`${start.x},${start.y}`]);
  let last: Dir = UP;
  while (cells.length < len) {
    const cur = cells[cells.length - 1];
    const opts: { d: Dir; w: number }[] = [];
    for (const d of [UP, LEFT, RIGHT, DOWN]) {
      const nx = cur.x + d[0], ny = cur.y + d[1];
      if (nx < 0 || nx >= MAX_COLS || ny < 0 || ny >= MAX_ROWS) continue;
      if (used.has(`${nx},${ny}`)) continue;
      let w = d === UP ? 1 : d === DOWN ? (cur.y > 2 ? 0.18 : 0) : 0.55;
      if (d === last) w += straightBias * 2;
      if (w > 0) opts.push({ d, w });
    }
    if (!opts.length) return null;
    let r = rng.next() * opts.reduce((s, o) => s + o.w, 0);
    let pick = opts[0];
    for (const o of opts) { r -= o.w; if (r <= 0) { pick = o; break; } }
    const nx = cur.x + pick.d[0], ny = cur.y + pick.d[1];
    used.add(`${nx},${ny}`);
    cells.push({ x: nx, y: ny, owner: cells.length, path: true });
    last = pick.d;
  }
  return cells;
}

export function generateLayout(seed: number, targetPar = 3): Hole {
  const rng = makeRng(seed);
  const len = targetPar === 2 ? rng.int(2, 5) : targetPar === 3 ? rng.int(4, 8) : rng.int(7, 12);
  const straightBias = targetPar === 4 ? rng.range(0, 0.35) : rng.range(0.2, 0.75);
  let cells: Cell[] | null = null;
  for (let i = 0; i < 60 && !cells; i++) cells = walk(rng, len, straightBias);
  if (!cells) cells = [{ x: 2, y: 0, owner: 0, path: true }, { x: 2, y: 1, owner: 1, path: true }, { x: 2, y: 2, owner: 2, path: true }];

  // widen
  const map = new Map<string, Cell>();
  for (const c of cells) map.set(`${c.x},${c.y}`, c);
  const widen = rng.chance(0.65) ? rng.range(0.1, 0.55) : 0;
  const pathCells = cells.slice();
  for (const c of pathCells) {
    const isEnd = c.owner === pathCells.length - 1;
    const p = isEnd ? Math.max(widen, 0.5) : widen;
    for (const d of [LEFT, RIGHT, UP, DOWN]) {
      if (!rng.chance(p * 0.5)) continue;
      const nx = c.x + d[0], ny = c.y + d[1];
      if (nx < 0 || nx >= MAX_COLS || ny < 0 || ny >= MAX_ROWS || map.has(`${nx},${ny}`)) continue;
      const w: Cell = { x: nx, y: ny, owner: c.owner, path: false };
      map.set(`${nx},${ny}`, w); cells.push(w);
    }
  }

  // normalise to a tight bounding box
  const minX = Math.min(...cells.map(c => c.x)), minY = Math.min(...cells.map(c => c.y));
  for (const c of cells) { c.x -= minX; c.y -= minY; }
  const cols = Math.max(...cells.map(c => c.x)) + 1, rows = Math.max(...cells.map(c => c.y)) + 1;
  const grid: (Cell | undefined)[] = new Array(cols * rows);
  for (const c of cells) grid[c.y * cols + c.x] = c;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= cols || y >= rows) ? undefined : grid[y * cols + x];

  // ---- edges ----
  const segs: Seg[] = [];
  const obRate = rng.chance(0.38) ? rng.range(0.15, 0.5) : 0;
  const hedgeRate = rng.chance(0.4) ? rng.range(0.2, 0.7) : rng.range(0, 0.1);
  const dividerKind = rng.chance(0.35) ? SegKind.Hedge : SegKind.Wall;
  // boundary edges grouped into straight runs: key = orientation|line|side
  type Edge = { ax: number; ay: number; bx: number; by: number; key: string; order: number };
  const boundary: Edge[] = [];
  for (const c of cells) {
    for (const d of [LEFT, RIGHT, UP, DOWN]) {
      const n = at(c.x + d[0], c.y + d[1]);
      // edge geometry
      let ax: number, ay: number, bx: number, by: number;
      if (d === LEFT) { ax = c.x; ay = c.y; bx = c.x; by = c.y + 1; }
      else if (d === RIGHT) { ax = c.x + 1; ay = c.y; bx = c.x + 1; by = c.y + 1; }
      else if (d === UP) { ax = c.x; ay = c.y + 1; bx = c.x + 1; by = c.y + 1; }
      else { ax = c.x; ay = c.y; bx = c.x + 1; by = c.y; }
      if (!n) {
        const vert = d === LEFT || d === RIGHT;
        boundary.push({ ax, ay, bx, by, key: `${vert ? 'v' : 'h'}${vert ? ax : ay}${d[0]}${d[1]}`, order: vert ? ay : ax });
      } else if (d === RIGHT || d === UP) {
        // internal edge, visit once
        const close = Math.abs(c.owner - n.owner) <= 1;
        if (!close && rng.chance(0.75)) segs.push({ ax, ay, bx, by, k: dividerKind });
      }
    }
  }
  // split boundary into contiguous runs, choose a kind per run
  const groups = new Map<string, Edge[]>();
  for (const e of boundary) { if (!groups.has(e.key)) groups.set(e.key, []); groups.get(e.key)!.push(e); }
  const teeCell = pathCells[0];
  for (const g of groups.values()) {
    g.sort((a, b) => a.order - b.order);
    let run: Edge[] = [];
    const flush = () => {
      if (!run.length) return;
      const r = rng.next();
      const nearTee = run.some(e => Math.abs((e.ax + e.bx) / 2 - teeCell.x - 0.5) < 0.9 && Math.abs((e.ay + e.by) / 2 - teeCell.y - 0.5) < 0.9);
      const kind = (!nearTee && r < obRate) ? null : rng.chance(hedgeRate) ? SegKind.Hedge : SegKind.Wall;
      if (kind !== null) {
        const a = run[0], b = run[run.length - 1];
        segs.push({ ax: a.ax, ay: a.ay, bx: b.bx, by: b.by, k: kind });
      }
      run = [];
    };
    for (const e of g) {
      if (run.length && (run[run.length - 1].order + 1 !== e.order || rng.chance(0.22))) flush();
      run.push(e);
    }
    flush();
  }

  // ---- tee & cup ----
  const first = pathCells[0], lastC = pathCells[pathCells.length - 1];
  const tee: Vec = { x: first.x + 0.5 + rng.range(-0.15, 0.15), y: first.y + 0.5 + rng.range(-0.2, 0.05) };
  const cupCell = rng.chance(0.7) ? lastC : (cells.filter(c => !c.path && c.owner === lastC.owner)[0] ?? lastC);
  const cup: Vec = { x: cupCell.x + rng.range(0.3, 0.7), y: cupCell.y + rng.range(0.3, 0.7) };

  // ---- features ----
  const bumpers: Bumper[] = [];
  const zones: Zone[] = [];
  const busy = (x: number, y: number, r: number) =>
    Math.hypot(x - tee.x, y - tee.y) < r + 0.3 || Math.hypot(x - cup.x, y - cup.y) < r + 0.32 ||
    bumpers.some(b => Math.hypot(b.x - x, b.y - y) < b.r + r + 0.15) ||
    zones.some(z => zoneContains(z, x, y, r + 0.05));
  const density = rng.range(0.4, 1.3);
  for (const c of cells) {
    if (c === first) continue;
    if (!c.path) {
      // side pockets: often a full hazard
      const r = rng.next();
      if (r < 0.22 * density && c !== cupCell) zones.push({ k: 'water', s: 'r', x: c.x + 0.5, y: c.y + 0.5, r: 0, w: 0.94, h: 0.94 });
      else if (r < 0.42 * density && c !== cupCell) zones.push({ k: 'sand', s: 'c', x: c.x + 0.5, y: c.y + 0.5, r: rng.range(0.25, 0.42), w: 0, h: 0 });
      continue;
    }
    const tries = rng.int(0, 2);
    for (let t = 0; t < tries; t++) {
      const r = rng.next() / density;
      const x = c.x + rng.range(0.28, 0.72), y = c.y + rng.range(0.28, 0.72);
      if (r < 0.12) {
        const br = rng.range(0.1, 0.17);
        if (!busy(x, y, br)) bumpers.push({ x, y, r: br });
      } else if (r < 0.22) {
        const sr = rng.range(0.18, 0.36);
        if (busy(x, y, sr)) continue;
        if (rng.chance(0.5)) zones.push({ k: 'sand', s: 'c', x, y, r: sr, w: 0, h: 0 });
        else zones.push({ k: 'sand', s: 'r', x, y, r: 0, w: sr * 2, h: sr * 1.4 });
      } else if (r < 0.29) {
        const wr = rng.range(0.15, 0.27);
        // keep water off-centre so there's a way around
        const ox = c.x + (rng.chance(0.5) ? 0.3 : 0.7), oy = c.y + rng.range(0.3, 0.7);
        if (!busy(ox, oy, wr)) zones.push({ k: 'water', s: 'c', x: ox, y: oy, r: wr, w: 0, h: 0 });
      } else if (r < 0.36 && c !== lastC) {
        const l = rng.range(0.11, 0.19), ang = rng.pick([0, Math.PI / 2, Math.PI / 4, -Math.PI / 4]);
        const cx = c.x + 0.5, cy = c.y + 0.5;
        if (Math.hypot(cx - cup.x, cy - cup.y) < 0.6 || Math.hypot(cx - tee.x, cy - tee.y) < 0.6) continue;
        segs.push({ ax: cx - Math.cos(ang) * l, ay: cy - Math.sin(ang) * l, bx: cx + Math.cos(ang) * l, by: cy + Math.sin(ang) * l, k: rng.chance(0.3) ? SegKind.Hedge : SegKind.Wall });
        break;
      }
    }
  }

  const fair = new Array(cols * rows).fill(0);
  for (const c of cells) fair[c.y * cols + c.x] = 1;
  return {
    v: GEN_VERSION, seed, par: 0, best: 0, cols, rows, fair, tee, cup, segs, bumpers, zones,
    hue: Math.floor(rng.range(0, 360)), sol: [],
  };
}
