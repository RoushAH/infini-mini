import type { Hole, Vec, Shot } from './course';

export interface Stats {
  v: 1;
  active: boolean;
  activatedAt: number | null;
  holes: number;
  strokes: number;
  par: number;
  aces: number;
  dist: Record<string, number>; // (score - par) -> count
  streak: number;
  bestStreak: number;
  byPar: Record<string, { n: number; s: number }>;
  recent: number[]; // last RECENT diffs, oldest first
  warmup: number; // holes played before stats started
  totalPlayed: number;
}
const RECENT = 200;

export const newStats = (): Stats => ({
  v: 1, active: false, activatedAt: null, holes: 0, strokes: 0, par: 0, aces: 0, dist: {},
  streak: 0, bestStreak: 0, byPar: {}, recent: [], warmup: 0, totalPlayed: 0,
});

export const net = (s: Stats) => s.strokes - s.par;

export function scoreName(par: number, score: number): string {
  if (score === 1) return 'Hole in One!';
  const d = score - par;
  return ({ [-3]: 'Albatross!', [-2]: 'Eagle!', [-1]: 'Birdie!', 0: 'Par', 1: 'Bogey', 2: 'Double Bogey', 3: 'Triple Bogey' } as Record<number, string>)[d]
    ?? (d < 0 ? 'Condor!' : `+${d}`);
}

export function recordHole(s: Stats, par: number, score: number): { activatedNow: boolean } {
  s.totalPlayed++;
  let activatedNow = false;
  if (!s.active) {
    if (score > par) { s.warmup++; return { activatedNow }; }
    s.active = true; s.activatedAt = Date.now(); activatedNow = true;
  }
  const d = score - par;
  s.holes++; s.strokes += score; s.par += par;
  if (score === 1) s.aces++;
  const k = String(Math.max(-3, Math.min(3, d)));
  s.dist[k] = (s.dist[k] ?? 0) + 1;
  s.streak = d <= 0 ? s.streak + 1 : 0;
  s.bestStreak = Math.max(s.bestStreak, s.streak);
  const bp = (s.byPar[par] ??= { n: 0, s: 0 });
  bp.n++; bp.s += score;
  s.recent.push(d);
  if (s.recent.length > RECENT) s.recent.splice(0, s.recent.length - RECENT);
  return { activatedNow };
}

// ---------- persistence ----------
export interface Play {
  hole: Hole;
  strokes: number;
  ball: Vec;
  pending: (Shot & { from: Vec }) | null; // shot in flight when the app closed
}

const K = { stats: 'infini-mini.stats', play: 'infini-mini.play', queue: 'infini-mini.queue', settings: 'infini-mini.settings' };

function load<T>(k: string): T | null {
  try { const s = localStorage.getItem(k); return s ? JSON.parse(s) as T : null; } catch { return null; }
}
function save(k: string, v: unknown) {
  try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full / blocked */ }
}

export const store = {
  stats: () => { const s = load<Stats>(K.stats); return s && s.v === 1 ? { ...newStats(), ...s } : newStats(); },
  saveStats: (s: Stats) => save(K.stats, s),
  play: () => load<Play>(K.play),
  savePlay: (p: Play | null) => p ? save(K.play, p) : localStorage.removeItem(K.play),
  queue: () => load<Hole[]>(K.queue) ?? [],
  saveQueue: (q: Hole[]) => save(K.queue, q),
  settings: () => load<{ muted: boolean; tipDone: boolean }>(K.settings) ?? { muted: false, tipDone: false },
  saveSettings: (s: { muted: boolean; tipDone: boolean }) => save(K.settings, s),
};

export function exportBackup(s: Stats): string {
  return JSON.stringify({ app: 'infini-mini', exported: new Date().toISOString(), stats: s }, null, 1);
}
export function parseBackup(text: string): Stats | null {
  try {
    const o = JSON.parse(text);
    const s = o?.stats ?? o;
    if (s?.v !== 1 || typeof s.holes !== 'number' || typeof s.strokes !== 'number') return null;
    return { ...newStats(), ...s };
  } catch { return null; }
}
