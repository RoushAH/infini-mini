import './style.css';
import { GEN_VERSION, MIN_POWER, type Hole, type Vec } from './course';
import { Ball, Course, DT, type Outcome, type SimEvent } from './physics';
import { View } from './render';
import { MiniMap } from './minimap';
import { Sfx } from './audio';
import { randomSeed } from './rng';
import { store, recordHole, scoreName, net, exportBackup, parseBackup, type Play } from './stats';
import { renderStats, fmtNet } from './statsview';
import { generateHole } from './solver';

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;
const canvas = $<HTMLCanvasElement>('#c');
const view = new View(canvas);
const mini = new MiniMap($<HTMLCanvasElement>('#mini'));
const sfx = new Sfx();

let stats = store.stats();
const settings = store.settings();
sfx.muted = settings.muted;
let queue: Hole[] = store.queue().filter(h => h.v === GEN_VERSION); // drop holes solved under older physics
let play: Play | null = store.play();
let course: Course | null = null;

type Phase = 'loading' | 'aim' | 'roll' | 'anim' | 'done';
let phase: Phase = 'loading';
let ball: Ball | null = null;
let acc = 0;
let anim: { kind: 'water' | 'ob' | 'sink'; t: number; vx: number; vy: number; x: number; y: number; then: () => void } | null = null;
let doneAt = 0;
let doneTimer = 0;

const capFor = (h: Hole) => h.par + 3;

// ---------------- hole generation (background worker) ----------------
let inflight = 0;
let worker: Worker | null = null;
try {
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<{ hole: Hole }>) => gotHole(e.data.hole);
  worker.onerror = () => { worker = null; inflight = 0; ensureQueue(); };
} catch { worker = null; }

function gotHole(h: Hole) {
  inflight = Math.max(0, inflight - 1);
  queue.push(h);
  store.saveQueue(queue);
  if (phase === 'loading' && !play) nextHole(false);
  ensureQueue();
}
function ensureQueue() {
  while (queue.length + inflight < 2) {
    inflight++;
    const seed = randomSeed();
    if (worker) worker.postMessage({ id: seed, seed });
    else setTimeout(() => gotHole(generateHole(seed)), 30);
  }
}

// ---------------- HUD ----------------
const hud = {
  holeNo: $('.hole-no'), par: $('.par'), strokes: $('.strokes'), net: $('.net'),
  toast: $('#toast'), card: $('#card'), tip: $('#tip'), loading: $('#loading'), power: $('#power'),
};
function updateHud() {
  hud.holeNo.textContent = `Hole ${(stats.totalPlayed + (play ? 1 : 0)).toLocaleString()}`;
  if (play) {
    hud.par.textContent = `Par ${play.hole.par}`;
    const cap = capFor(play.hole);
    hud.strokes.innerHTML = Array.from({ length: cap }, (_, i) =>
      `<i class="${i < play!.strokes ? 'used' : ''}${i === play!.hole.par - 1 ? ' parmark' : ''}"></i>`).join('');
  }
  if (stats.active) { hud.net.innerHTML = `<span>Net</span>${fmtNet(net(stats))}`; hud.net.classList.remove('pre'); }
  else { hud.net.innerHTML = 'Make par to start your record'; hud.net.classList.add('pre'); }
}
let toastTimer = 0;
function toast(msg: string, ms = 1600) {
  hud.toast.textContent = msg;
  hud.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => hud.toast.classList.remove('show'), ms);
}
function setLoading(on: boolean) { hud.loading.classList.toggle('show', on); }

// ---------------- hole flow ----------------
function startHole(h: Hole, animate: boolean) {
  play = { hole: h, strokes: 0, ball: { ...h.tee }, pending: null };
  store.savePlay(play);
  enterHole(animate);
}
function enterHole(animate: boolean) {
  if (!play) return;
  course = new Course(play.hole);
  view.setHole(play.hole, animate);
  view.setBall(play.ball);
  mini.setHole(play.hole, view.t);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', view.t.css('bg'));
  document.body.style.background = view.t.css('bg');
  setLoading(false);
  phase = 'aim';
  view.showRing(true);
  updateHud();
}
function nextHole(animate: boolean) {
  const h = queue.shift();
  store.saveQueue(queue);
  ensureQueue();
  if (h) startHole(h, animate);
  else { phase = 'loading'; play = null; setLoading(true); }
}

function shoot(angle: number, power: number) {
  if (!play || !course || phase !== 'aim') return;
  play.strokes++;
  play.pending = { a: angle, p: power, from: { ...play.ball } };
  store.savePlay(play);
  ball = new Ball(play.ball.x, play.ball.y);
  ball.launch(angle, power);
  acc = 0;
  phase = 'roll';
  view.showRing(false);
  sfx.putt(power);
  if (!settings.tipDone) { settings.tipDone = true; store.saveSettings(settings); hud.tip.classList.remove('show'); }
  updateHud();
}

function handleEvents(evs: SimEvent[]) {
  for (const e of evs) {
    if (e.kind === 'wall') sfx.wall(e.speed);
    else if (e.kind === 'hedge') sfx.hedge(e.speed);
    else if (e.kind === 'bumper') { sfx.bumper(); view.pulseBumper(e.index); navigator.vibrate?.(8); }
    else if (e.kind === 'sand') sfx.sand();
  }
  evs.length = 0;
}

/** Ball finished moving. instant = resolving a shot after an app restart. */
function settle(o: Outcome, b: Ball, instant = false) {
  if (!play) return;
  const from = play.pending?.from ?? play.ball;
  play.pending = null;
  if (o === 'rest') {
    play.ball = { x: b.x, y: b.y };
    store.savePlay(play);
    afterStroke();
  } else if (o === 'water' || o === 'ob') {
    play.strokes++; // penalty
    play.ball = { ...from };
    store.savePlay(play);
    updateHud();
    if (instant) { view.setBall(play.ball); afterStroke(); return; }
    if (o === 'water') sfx.splash(); else sfx.ob();
    toast(o === 'water' ? 'In the water · +1 stroke' : 'Out of bounds · +1 stroke');
    anim = { kind: o, t: 0, vx: b.vx, vy: b.vy, x: b.x, y: b.y, then: () => { view.ballZ = 0; view.setBall(play!.ball); afterStroke(); } };
    phase = 'anim';
  } else if (o === 'sunk') {
    store.savePlay(play);
    if (instant) { finish(); return; }
    sfx.cup();
    anim = { kind: 'sink', t: 0, vx: 0, vy: 0, x: b.x, y: b.y, then: finish };
    phase = 'anim';
  }
}
function afterStroke() {
  if (!play) return;
  view.updateGoal();
  if (play.strokes >= capFor(play.hole)) { toast('Stroke limit reached'); finish(); return; }
  phase = 'aim';
  view.showRing(true);
  updateHud();
}

function finish() {
  if (!play) return;
  const h = play.hole;
  const score = Math.min(play.strokes, capFor(h));
  const wasActive = stats.active;
  const { activatedNow } = recordHole(stats, h.par, score);
  store.saveStats(stats);
  play = null;
  store.savePlay(null); // the hole is banked; a reload goes to the next one
  const d = score - h.par;
  const level = score === 1 ? 4 : d <= -3 ? 3 : d === -2 ? 2 : d === -1 ? 1 : d === 0 ? 0 : -1;
  if (level >= 0) {
    sfx.celebrate(level);
    view.celebrate(level);
    navigator.vibrate?.(level >= 2 ? [30, 60, 30, 60, 60] : [25, 50, 25]);
  } else sfx.soft();
  // result card
  const card = hud.card;
  card.className = `show ${level >= 0 ? `good l${level}` : 'meh'}`;
  (card.querySelector('.c-name') as HTMLElement).textContent = scoreName(h.par, score);
  (card.querySelector('.c-detail') as HTMLElement).textContent = `Par ${h.par} · ${score} stroke${score === 1 ? '' : 's'}`;
  (card.querySelector('.c-net') as HTMLElement).innerHTML = stats.active
    ? `Net <b>${fmtNet(net(stats))}</b>${wasActive ? ` <span class="delta">(${d > 0 ? '+' : d < 0 ? '−' : '±'}${Math.abs(d)})</span>` : ''}` : '';
  (card.querySelector('.c-extra') as HTMLElement).textContent = activatedNow
    ? 'Your record starts now. Every hole counts from here.' : stats.active ? '' : 'Make par to start your record';
  if (activatedNow) setTimeout(maybeInstallNudge, 3500);
  phase = 'done';
  doneAt = performance.now();
  updateHud();
  hud.strokes.innerHTML = '';
  clearTimeout(doneTimer);
  doneTimer = window.setTimeout(advance, level >= 2 ? 3600 : 2800);
}
function advance() {
  if (phase !== 'done') return;
  clearTimeout(doneTimer);
  hud.card.classList.remove('show');
  nextHole(true);
}

// ---------------- input: pull back & release ----------------
let drag: { id: number; sx: number; sy: number; g0: Vec | null; angle: number; power: number } | null = null;
const maxDrag = () => Math.min(innerWidth, innerHeight) * 0.36;

canvas.addEventListener('pointerdown', e => {
  sfx.unlock();
  if (phase === 'done' && performance.now() - doneAt > 700) { advance(); return; }
  if (phase !== 'aim' || drag) return;
  canvas.setPointerCapture(e.pointerId);
  drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, g0: view.screenToHole(e.clientX, e.clientY), angle: 0, power: 0 };
});
canvas.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id || phase !== 'aim') return;
  const dx = drag.sx - e.clientX, dy = drag.sy - e.clientY;
  const px = Math.hypot(dx, dy);
  drag.power = Math.min(1, px / maxDrag());
  const g1 = view.screenToHole(e.clientX, e.clientY);
  if (drag.g0 && g1 && Math.hypot(drag.g0.x - g1.x, drag.g0.y - g1.y) > 1e-4) drag.angle = Math.atan2(drag.g0.y - g1.y, drag.g0.x - g1.x);
  else drag.angle = Math.atan2(dy, dx); // fallback: screen space
  if (drag.power >= MIN_POWER) {
    view.showAim(drag.angle, drag.power);
    hud.power.classList.add('show');
    (hud.power.firstElementChild as HTMLElement).style.width = `${Math.round(drag.power * 100)}%`;
  } else { view.hideAim(); hud.power.classList.remove('show'); }
});
const endDrag = (e: PointerEvent, cancel: boolean) => {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag;
  drag = null;
  view.hideAim();
  hud.power.classList.remove('show');
  if (!cancel && d.power >= MIN_POWER) shoot(d.angle, d.power);
};
canvas.addEventListener('pointerup', e => endDrag(e, false));
canvas.addEventListener('pointercancel', e => endDrag(e, true));
document.addEventListener('pointerdown', () => sfx.unlock(), { capture: true });

$('#mini').addEventListener('click', () => { view.overview = !view.overview; view.updateGoal(); });

// ---------------- buttons & panel ----------------
const panel = $('#panel');
const soundBtn = $('#btn-sound');
const syncSound = () => soundBtn.classList.toggle('muted', sfx.muted);
syncSound();
soundBtn.addEventListener('click', () => { sfx.muted = !sfx.muted; settings.muted = sfx.muted; store.saveSettings(settings); syncSound(); sfx.unlock(); });
$('#btn-stats').addEventListener('click', () => { renderStats($('#stats-body'), stats); updateInstallNote(); panel.classList.add('show'); panel.setAttribute('aria-hidden', 'false'); });
const closePanel = () => { panel.classList.remove('show'); panel.setAttribute('aria-hidden', 'true'); };
panel.querySelector('.close')!.addEventListener('click', closePanel);
panel.addEventListener('click', e => { if (e.target === panel) closePanel(); });
$('#btn-export').addEventListener('click', async () => {
  const text = exportBackup(stats);
  const name = `infini-mini-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([text], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: 'infini-mini backup' }); return; } catch { /* fall through */ } }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});
$<HTMLInputElement>('#file-import').addEventListener('change', async e => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  const s = parseBackup(await f.text());
  if (!s) { alert('That file is not an infini-mini backup.'); return; }
  if (!confirm(`Replace your current stats with this backup (${s.holes} holes, net ${fmtNet(net(s))})?`)) return;
  stats = s; store.saveStats(stats); renderStats($('#stats-body'), stats); updateHud();
});

// install / storage safety
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;
let installEvt: any = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; updateInstallNote(); });
$('#btn-install').addEventListener('click', async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; updateInstallNote(); });
function updateInstallNote() {
  const note = $('#install-note');
  $('#btn-install').hidden = !installEvt;
  if (standalone()) note.textContent = '';
  else if (isIOS) note.innerHTML = 'Tip: tap <b>Share → Add to Home Screen</b>. Safari can clear website data after a week away; home-screen apps keep it.';
  else note.textContent = 'Install the app to keep your stats safe, and export a backup now and then.';
}
function maybeInstallNudge() { if (!standalone() && isIOS) toast('Add to Home Screen to keep your record safe', 3800); }
navigator.storage?.persist?.().catch(() => {});

// ---------------- main loop ----------------
const events: SimEvent[] = [];
let last = performance.now();
function frame(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (phase === 'roll' && ball && course) {
    acc += dt;
    let o: Outcome = 'moving';
    while (acc >= DT) {
      o = ball.step(course, events);
      acc -= DT;
      if (o !== 'moving') break;
    }
    handleEvents(events);
    view.setBall({ x: ball.x, y: ball.y });
    view.updateGoal();
    if (o !== 'moving') settle(o, ball);
  } else if (phase === 'anim' && anim) {
    anim.t += dt;
    const a = anim;
    if (a.kind === 'sink') {
      view.ballZ = -Math.min(1, a.t / 0.25) * 0.14;
      view.setBall({ x: a.x, y: a.y });
      if (a.t > 0.35) { anim = null; view.ballZ = -1; view.setBall({ x: a.x, y: a.y }); a.then(); }
    } else if (a.kind === 'water') {
      view.ballZ = -Math.min(1, a.t / 0.4) * BALL_SINK;
      const k = Math.max(0, 1 - a.t * 3);
      view.setBall({ x: a.x + a.vx * 0.05 * (1 - k), y: a.y + a.vy * 0.05 * (1 - k) });
      if (a.t > 0.8) { anim = null; a.then(); }
    } else {
      a.x += a.vx * dt; a.y += a.vy * dt;
      view.ballZ = -4 * a.t * a.t;
      view.setBall({ x: a.x, y: a.y });
      if (a.t > 0.8) { anim = null; a.then(); }
    }
  }
  view.frame(dt);
  mini.draw(phase === 'done' || !play ? null : view.ballPos);
  requestAnimationFrame(frame);
}
const BALL_SINK = 0.16;

function resize() { view.resize(innerWidth, innerHeight); }
addEventListener('resize', resize);
resize();

// ---------------- boot ----------------
updateInstallNote();
if (play && play.hole?.v) {
  enterHole(false);
  if (play.pending) {
    // a shot was in flight when the app closed: play it out instantly
    const b = new Ball(play.pending.from.x, play.pending.from.y);
    b.launch(play.pending.a, play.pending.p);
    let o: Outcome = 'moving';
    while (o === 'moving') o = b.step(course!);
    view.setBall({ x: b.x, y: b.y });
    settle(o, b, true);
  }
} else {
  play = null;
  nextHole(false);
}
ensureQueue();
updateHud();
if (!settings.tipDone) hud.tip.classList.add('show');
requestAnimationFrame(frame);

// ?debug: expose a hook that plays the solver's solution (used by automated tests)
if (new URLSearchParams(location.search).has('debug')) {
  (window as any).__im = {
    get phase() { return phase; }, get play() { return play; }, get stats() { return stats; },
    shootSol(i: number) { const s = play?.hole.sol[i]; if (s) shoot(s.a, s.p); },
    shoot, advance,
  };
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
