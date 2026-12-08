/** Tiny synthesized sound kit — no audio files, all WebAudio. */
export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  muted = false;

  /** Must be called from a user gesture (iOS). */
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.7;
      const comp = this.ctx.createDynamicsCompressor();
      this.master.connect(comp).connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  private get ok() { return !!this.ctx && !this.muted && this.ctx.state === 'running'; }

  private tone(freq: number, at: number, dur: number, opts: { type?: OscillatorType; gain?: number; to?: number; attack?: number } = {}) {
    const c = this.ctx!, t = c.currentTime + at;
    const o = c.createOscillator(), g = c.createGain();
    o.type = opts.type ?? 'sine';
    o.frequency.setValueAtTime(freq, t);
    if (opts.to) o.frequency.exponentialRampToValueAtTime(opts.to, t + dur);
    const a = opts.attack ?? 0.005, peak = opts.gain ?? 0.3;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master!);
    o.start(t); o.stop(t + dur + 0.05);
  }

  private noise(at: number, dur: number, freq: number, opts: { gain?: number; q?: number; to?: number; type?: BiquadFilterType } = {}) {
    const c = this.ctx!, t = c.currentTime + at;
    const s = c.createBufferSource(); s.buffer = this.noiseBuf;
    const f = c.createBiquadFilter(); f.type = opts.type ?? 'bandpass'; f.Q.value = opts.q ?? 1;
    f.frequency.setValueAtTime(freq, t);
    if (opts.to) f.frequency.exponentialRampToValueAtTime(opts.to, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(opts.gain ?? 0.3, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(this.master!);
    s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.05);
  }

  putt(power: number) {
    if (!this.ok) return;
    this.noise(0, 0.05, 2400, { gain: 0.25 + power * 0.4, q: 2 });
    this.tone(900 + power * 300, 0, 0.06, { type: 'triangle', gain: 0.12 + power * 0.15 });
  }
  wall(speed: number) {
    if (!this.ok || speed < 0.15) return;
    const v = Math.min(1, speed / 5);
    this.tone(320 + v * 120, 0, 0.09, { type: 'triangle', gain: 0.08 + v * 0.3, to: 180 });
    this.noise(0, 0.04, 1800, { gain: 0.05 + v * 0.2, q: 3 });
  }
  hedge(speed: number) {
    if (!this.ok || speed < 0.1) return;
    const v = Math.min(1, speed / 5);
    this.noise(0, 0.18, 900, { gain: 0.08 + v * 0.25, q: 0.7, to: 400 });
  }
  bumper() {
    if (!this.ok) return;
    this.tone(260, 0, 0.22, { type: 'sine', gain: 0.35, to: 720 });
    this.tone(520, 0.01, 0.15, { type: 'triangle', gain: 0.1, to: 1200 });
  }
  sand() { if (this.ok) this.noise(0, 0.25, 600, { gain: 0.15, q: 0.5, type: 'lowpass', to: 200 }); }
  splash() {
    if (!this.ok) return;
    this.noise(0, 0.5, 1500, { gain: 0.45, q: 0.6, to: 250, type: 'lowpass' });
    this.tone(180, 0, 0.25, { gain: 0.12, to: 70 });
  }
  ob() {
    if (!this.ok) return;
    this.tone(300, 0, 0.35, { type: 'sine', gain: 0.18, to: 90 });
  }
  cup() {
    if (!this.ok) return;
    // little rattle then a plonk
    [0, 0.05, 0.09].forEach((t, i) => this.tone(1400 - i * 200, t, 0.04, { type: 'square', gain: 0.04 }));
    this.tone(150, 0.12, 0.2, { gain: 0.35, to: 90 });
    this.noise(0.12, 0.08, 500, { gain: 0.15 });
  }
  /** level: 0 par, 1 birdie, 2 eagle, 3 albatross+, 4 hole-in-one */
  celebrate(level: number) {
    if (!this.ok) return;
    const C = 523.25;
    const semi = (n: number) => C * Math.pow(2, n / 12);
    const bell = (n: number, at: number, dur = 0.5, g = 0.18) => {
      this.tone(semi(n), at, dur, { type: 'sine', gain: g, attack: 0.01 });
      this.tone(semi(n) * 2, at, dur * 0.6, { type: 'sine', gain: g * 0.25, attack: 0.01 });
    };
    const base = 0.32;
    if (level === 0) { bell(0, base); bell(7, base + 0.12, 0.7); return; }
    if (level === 1) { [0, 4, 7, 12].forEach((n, i) => bell(n, base + i * 0.09, i === 3 ? 0.9 : 0.4)); return; }
    const notes = level === 2 ? [0, 4, 7, 12, 16, 19] : [0, 4, 7, 12, 16, 19, 24];
    notes.forEach((n, i) => bell(n, base + i * 0.075, 0.45, 0.16));
    const end = base + notes.length * 0.075;
    [12, 16, 19, 24].forEach(n => this.tone(semi(n), end, 1.4, { type: 'triangle', gain: 0.06, attack: 0.02 }));
    for (let i = 0; i < (level >= 4 ? 14 : 8); i++) this.tone(semi(24 + ((i * 5) % 12)), end + 0.05 + i * 0.06, 0.12, { gain: 0.05 });
    if (level >= 4) { [0, 4, 7].forEach(n => this.tone(semi(n - 12), end, 1.6, { type: 'sawtooth', gain: 0.03, attack: 0.05 })); }
  }
  soft() { if (this.ok) this.tone(392, 0.3, 0.35, { type: 'sine', gain: 0.08 }); }
}
