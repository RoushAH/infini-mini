import { net, type Stats } from './stats';

const fmtNet = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : 'E');
export { fmtNet };

const ROWS: [string, string][] = [
  ['-3', 'Albatross+'], ['-2', 'Eagle'], ['-1', 'Birdie'], ['0', 'Par'], ['1', 'Bogey'], ['2', 'Double'], ['3', 'Triple+'],
];

export function renderStats(root: HTMLElement, s: Stats) {
  if (!s.active) {
    root.innerHTML = `
      <div class="hero"><div class="hero-label">Net Score</div><div class="hero-num muted">&mdash;</div></div>
      <p class="lead">Your record starts the first time you make <b>par or better</b>. From then on, every hole counts. Forever.</p>
      <p class="sub">${s.warmup ? `${s.warmup} warm-up hole${s.warmup === 1 ? '' : 's'} so far.` : 'Sink one at par to begin.'}</p>`;
    return;
  }
  const n = net(s);
  const pob = s.holes ? Math.round(100 * (['-3', '-2', '-1', '0'].reduce((a, k) => a + (s.dist[k] ?? 0), 0)) / s.holes) : 0;
  const last = s.recent.slice(-18);
  const last18 = last.reduce((a, b) => a + b, 0);
  const avg = s.holes ? (s.strokes - s.par) / s.holes : 0;
  const maxCount = Math.max(1, ...ROWS.map(([k]) => s.dist[k] ?? 0));
  const since = s.activatedAt ? new Date(s.activatedAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
  const tile = (label: string, value: string) => `<div class="tile"><div class="tile-v">${value}</div><div class="tile-l">${label}</div></div>`;
  // Current pars are 3–5; keep showing any legacy par-2 history.
  const pars = [...new Set([3, 4, 5, ...Object.keys(s.byPar).map(Number)])].sort((a, b) => a - b);
  const byPar = pars.map(p => {
    const b = s.byPar[p];
    return `<div class="bp"><span class="bp-p">Par ${p}</span><span class="bp-v">${b ? (b.s / b.n).toFixed(2) : '&mdash;'}</span><span class="bp-n">${b ? b.n : 0} played</span></div>`;
  }).join('');

  root.innerHTML = `
    <div class="hero"><div class="hero-label">Net Score</div><div class="hero-num">${fmtNet(n)}</div>
      <div class="hero-sub">${s.holes} hole${s.holes === 1 ? '' : 's'} · since ${since}</div></div>
    <div class="spark-wrap"><div class="spark-head"><span>Net score, last ${Math.min(100, s.recent.length)} holes</span><span class="spark-tip"></span></div><svg class="spark" viewBox="0 0 300 84" preserveAspectRatio="none"></svg></div>
    <div class="tiles">
      ${tile('Holes', String(s.holes))}
      ${tile('Aces', String(s.aces))}
      ${tile('Par or better', `${pob}%`)}
      ${tile('Best streak', String(s.bestStreak))}
      ${tile('Current streak', String(s.streak))}
      ${tile('Last 18', fmtNet(last18))}
      ${tile('Avg vs par', (avg > 0 ? '+' : avg < 0 ? '−' : '') + Math.abs(avg).toFixed(2))}
      ${tile('Strokes', String(s.strokes))}
      ${tile('Warm-up', String(s.warmup))}
    </div>
    <h3>Scores</h3>
    <div class="dist">${ROWS.map(([k, label]) => {
      const c = s.dist[k] ?? 0;
      return `<div class="drow"><span class="dl">${label}</span><span class="dbar"><i style="width:${(c / maxCount) * 100}%"></i></span><span class="dc">${c}</span></div>`;
    }).join('')}</div>
    <h3>Average strokes</h3>
    <div class="bypar">${byPar}</div>`;
  drawSpark(root.querySelector('.spark') as SVGSVGElement, root.querySelector('.spark-tip') as HTMLElement, s);
}

function drawSpark(svg: SVGSVGElement, tip: HTMLElement, s: Stats) {
  const rec = s.recent.slice(-100);
  if (rec.length < 2) { svg.parentElement!.style.display = 'none'; return; }
  let cur = net(s) - rec.reduce((a, b) => a + b, 0);
  const pts = [cur];
  for (const d of rec) { cur += d; pts.push(cur); }
  const lo = Math.min(0, ...pts), hi = Math.max(0, ...pts);
  const W = 300, H = 84, P = 6;
  const X = (i: number) => P + (i / (pts.length - 1)) * (W - P * 2);
  const Y = (v: number) => hi === lo ? H / 2 : P + (1 - (v - lo) / (hi - lo)) * (H - P * 2);
  const path = pts.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join('');
  const lastX = X(pts.length - 1), lastY = Y(pts[pts.length - 1]);
  svg.innerHTML = `
    <line x1="${P}" x2="${W - P}" y1="${Y(0)}" y2="${Y(0)}" class="zero" vector-effect="non-scaling-stroke"/>
    <path d="${path}" class="line" vector-effect="non-scaling-stroke"/>
    <line class="xh" x1="0" x2="0" y1="0" y2="${H}" vector-effect="non-scaling-stroke" style="display:none"/>
    <circle cx="${lastX}" cy="${lastY}" r="3.5" class="dot"/>`;
  const xh = svg.querySelector('.xh') as SVGLineElement;
  const holesBack = (i: number) => pts.length - 1 - i;
  const show = (e: PointerEvent) => {
    const r = svg.getBoundingClientRect();
    const fx = ((e.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(pts.length - 1, Math.round(((fx - P) / (W - P * 2)) * (pts.length - 1))));
    xh.setAttribute('x1', String(X(i))); xh.setAttribute('x2', String(X(i))); xh.style.display = '';
    const b = holesBack(i);
    tip.textContent = `${b === 0 ? 'Now' : `${b} hole${b === 1 ? '' : 's'} ago`}: ${fmtNet(pts[i])}`;
  };
  const hide = () => { xh.style.display = 'none'; tip.textContent = `Now: ${fmtNet(pts[pts.length - 1])}`; };
  svg.addEventListener('pointermove', show);
  svg.addEventListener('pointerdown', show);
  svg.addEventListener('pointerleave', hide);
  hide();
}
