import { generateHole } from '../src/solver';
import { Course, simulate } from '../src/physics';
import { generateLayout } from '../src/generator';

// max distance on open fairway
const big = generateLayout(1);
big.cols = 1; big.rows = 40; big.fair = new Array(40).fill(1); big.segs = []; big.zones = []; big.bumpers = []; big.cup = { x: 0.5, y: 39.5 };
const r = simulate(new Course(big), 0.5, 0.5, Math.PI / 2, 1);
console.log('full power roll distance', (r.y - 0.5).toFixed(2), 'time', r.t.toFixed(2));

const n = Number(process.argv[2] ?? 20);
const pars: Record<number, number> = {};
let total = 0;
for (let i = 0; i < n; i++) {
  const t = performance.now();
  const h = generateHole(1000 + i * 7);
  const ms = performance.now() - t; total += ms;
  pars[h.par] = (pars[h.par] ?? 0) + 1;
  console.log(`hole ${i}: par ${h.par} ${h.cols}x${h.rows} segs ${h.segs.length} bump ${h.bumpers.length} zones ${h.zones.length} ${ms.toFixed(0)}ms`);
}
console.log('pars', pars, 'avg ms', (total / n).toFixed(0));
