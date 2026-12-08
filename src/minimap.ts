import { SegKind, type Hole, type Vec } from './course';
import type { Theme } from './render';

/** Small 2D overview of the whole hole, drawn in the corner. */
export class MiniMap {
  private ctx: CanvasRenderingContext2D;
  private base: HTMLCanvasElement | null = null;
  private hole: Hole | null = null;
  private scale = 10;
  private pad = 6;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
  }

  setHole(h: Hole, t: Theme) {
    this.hole = h;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const maxW = 78, maxH = 118;
    this.scale = Math.min(maxW / h.cols, maxH / h.rows, 20);
    const w = Math.ceil(h.cols * this.scale + this.pad * 2), ht = Math.ceil(h.rows * this.scale + this.pad * 2);
    this.canvas.style.width = `${w}px`; this.canvas.style.height = `${ht}px`;
    this.canvas.width = w * dpr; this.canvas.height = ht * dpr;
    const base = document.createElement('canvas');
    base.width = this.canvas.width; base.height = this.canvas.height;
    const c = base.getContext('2d')!;
    c.scale(dpr, dpr);
    const s = this.scale, P = (v: Vec) => [this.pad + v.x * s, this.pad + (h.rows - v.y) * s] as const;
    const hex = (col: { getHexString(): string }) => `#${col.getHexString()}`;
    c.fillStyle = hex(t.fair);
    for (let y = 0; y < h.rows; y++) for (let x = 0; x < h.cols; x++)
      if (h.fair[y * h.cols + x]) c.fillRect(this.pad + x * s - 0.3, this.pad + (h.rows - y - 1) * s - 0.3, s + 0.6, s + 0.6);
    for (const z of h.zones) {
      c.fillStyle = hex(z.k === 'water' ? t.water : t.sand);
      const [x, y] = P(z);
      c.beginPath();
      if (z.s === 'c') c.arc(x, y, z.r * s, 0, Math.PI * 2);
      else c.rect(x - z.w * s / 2, y - z.h * s / 2, z.w * s, z.h * s);
      c.fill();
    }
    c.lineCap = 'round';
    for (const g of h.segs) {
      c.strokeStyle = g.k === SegKind.Hedge ? hex(t.hedge) : '#ffffff';
      c.lineWidth = g.k === SegKind.Hedge ? 2.4 : 1.6;
      const [ax, ay] = P({ x: g.ax, y: g.ay }), [bx, by] = P({ x: g.bx, y: g.by });
      c.beginPath(); c.moveTo(ax, ay); c.lineTo(bx, by); c.stroke();
    }
    c.fillStyle = hex(t.bumper);
    for (const b of h.bumpers) { const [x, y] = P(b); c.beginPath(); c.arc(x, y, Math.max(1.5, b.r * s), 0, Math.PI * 2); c.fill(); }
    const [cx, cy] = P(h.cup);
    c.fillStyle = '#1b211e'; c.beginPath(); c.arc(cx, cy, Math.max(2.2, 0.15 * s), 0, Math.PI * 2); c.fill();
    c.strokeStyle = hex(t.flag); c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx, cy - 8); c.stroke();
    c.fillStyle = hex(t.flag); c.beginPath(); c.moveTo(cx, cy - 8); c.lineTo(cx + 5, cy - 6.5); c.lineTo(cx, cy - 5); c.fill();
    this.base = base;
  }

  draw(ball: Vec | null) {
    if (!this.base || !this.hole) return;
    const c = this.ctx, dpr = this.canvas.width / parseFloat(this.canvas.style.width);
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);
    c.drawImage(this.base, 0, 0);
    if (!ball) return;
    c.scale(dpr, dpr);
    const x = this.pad + ball.x * this.scale, y = this.pad + (this.hole.rows - ball.y) * this.scale;
    c.fillStyle = '#ffffff'; c.strokeStyle = 'rgba(0,0,0,0.55)'; c.lineWidth = 1;
    c.beginPath(); c.arc(x, y, 2.6, 0, Math.PI * 2); c.fill(); c.stroke();
  }
}
