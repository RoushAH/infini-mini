// Generates the PWA icons as PNGs with no dependencies (zlib + hand-rolled PNG writer).
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = b => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}
function png(size, px) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) { raw[y * (size * 4 + 1)] = 0; px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

// scene in unit coords (0..1). returns rgba
function shade(u, v, maskable) {
  const s = maskable ? 0.72 : 1, o = (1 - s) / 2; // keep art in the maskable safe zone
  const x = (u - o) / s, y = (v - o) / s;
  let col = hex('#5fb87d');
  if (v > 0.5 + (u - 0.5) * 0.15) col = hex('#55ab72'); // stripe
  const inE = (cx, cy, rx, ry) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1;
  if (inE(0.6, 0.62, 0.14, 0.07)) col = hex('#1d2a22'); // cup
  if (x > 0.592 && x < 0.612 && y > 0.2 && y < 0.62) col = hex('#f6f6f2'); // pole
  if (x >= 0.612 && y > 0.2 && y < 0.36 && (x - 0.612) < 0.2 * (1 - Math.abs(y - 0.28) / 0.08)) col = hex('#ef6b5b'); // flag
  if (inE(0.34, 0.7, 0.13, 0.04)) col = col.map(c => c * 0.75); // shadow
  const bd = Math.hypot(x - 0.32, y - 0.6);
  if (bd < 0.11) { const l = 1 - 0.18 * Math.hypot(x - 0.29, y - 0.56) / 0.11; col = [255 * l, 255 * l, 250 * l]; }
  return [...col, 255];
}
function render(size, maskable = false, rounded = false) {
  const px = Buffer.alloc(size * size * 4), SS = 4;
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const u = (i + (sx + 0.5) / SS) / size, v = (j + (sy + 0.5) / SS) / size;
      if (rounded) { const R = 0.22, dx = Math.max(R - u, 0, u - (1 - R)), dy = Math.max(R - v, 0, v - (1 - R)); if (dx * dx + dy * dy > R * R) continue; }
      const c = shade(u, v, maskable); r += c[0]; g += c[1]; b += c[2]; a += 255;
    }
    const n = SS * SS, k = (j * size + i) * 4;
    px[k] = a ? r / (a / 255) : 0; px[k + 1] = a ? g / (a / 255) : 0; px[k + 2] = a ? b / (a / 255) : 0; px[k + 3] = a / n;
  }
  return png(size, px);
}
mkdirSync('public/icons', { recursive: true });
writeFileSync('public/icons/icon-192.png', render(192, false, true));
writeFileSync('public/icons/icon-512.png', render(512, false, true));
writeFileSync('public/icons/icon-maskable-512.png', render(512, true));
writeFileSync('public/icons/apple-touch-icon.png', render(180)); // iOS rounds corners itself
console.log('icons written');
