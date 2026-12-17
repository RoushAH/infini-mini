/** Shared course data types + physical constants. 1 unit = one grid cell. */
export const BALL_R = 0.06;
export const CUP_R = 0.15;
export const WALL_T = 0.035; // half thickness
export const HEDGE_T = 0.075;
export const VMAX = 6.2; // full-power launch speed (units/s)
export const MIN_POWER = 0.04;

export const enum SegKind { Wall = 0, Hedge = 1 }

export interface Vec { x: number; y: number }
export interface Seg { ax: number; ay: number; bx: number; by: number; k: SegKind }
export interface Bumper { x: number; y: number; r: number }
export interface Zone { k: 'sand' | 'water'; s: 'c' | 'r'; x: number; y: number; r: number; w: number; h: number }
export interface Shot { a: number; p: number } // angle (radians), power 0..1

export interface Hole {
  v: number;
  seed: number;
  par: number;
  best: number; // fewest shots the solver found
  cols: number;
  rows: number;
  fair: number[]; // row-major, 1 = fairway
  tee: Vec;
  cup: Vec;
  segs: Seg[];
  bumpers: Bumper[];
  zones: Zone[];
  hue: number;
  sol: Shot[]; // a solution the solver found (debug / future hints)
}

export const GEN_VERSION = 4; // bump when physics or par rules change so pre-solved holes are regenerated

export function isFair(h: Hole, x: number, y: number): boolean {
  if (x < 0 || y < 0) return false;
  const cx = Math.floor(x), cy = Math.floor(y);
  if (cx >= h.cols || cy >= h.rows) return false;
  return h.fair[cy * h.cols + cx] === 1;
}

export function zoneContains(z: Zone, x: number, y: number, pad = 0): boolean {
  if (z.s === 'c') {
    const dx = x - z.x, dy = y - z.y, r = z.r + pad;
    return dx * dx + dy * dy < r * r;
  }
  return Math.abs(x - z.x) < z.w / 2 + pad && Math.abs(y - z.y) < z.h / 2 + pad;
}
