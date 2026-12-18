// Genera le icone PWA (PNG + SVG) senza dipendenze esterne.
// Uso: node scripts/generate-icons.js
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const OUT = path.join(__dirname, '..', 'public', 'icons');
fs.mkdirSync(OUT, { recursive: true });

// ---------- rasterizzatore minimale (SDF + campionamento) ----------
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
function hex(c) { return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)]; }
const C1 = hex('#ff8a5c'), C2 = hex('#e4572e'), C3 = hex('#c94822'), WHITE = [255, 255, 255];

function gradient(x, y, size) {
  const t = clamp((x + y) / (2 * size), 0, 1);
  return t < 0.5
    ? [lerp(C1[0], C2[0], t * 2), lerp(C1[1], C2[1], t * 2), lerp(C1[2], C2[2], t * 2)]
    : [lerp(C2[0], C3[0], (t - 0.5) * 2), lerp(C2[1], C3[1], (t - 0.5) * 2), lerp(C2[2], C3[2], (t - 0.5) * 2)];
}

function sdRoundedBox(px, py, cx, cy, hx, hy, r) {
  const qx = Math.abs(px - cx) - (hx - r);
  const qy = Math.abs(py - cy) - (hy - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function distSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay, wx = px - ax, wy = py - ay;
  const t = clamp((wx * vx + wy * vy) / (vx * vx + vy * vy), 0, 1);
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

// Disegna l'icona. mode: 'rounded' (angoli trasparenti) | 'square' (full-bleed)
function render(size, { mode = 'rounded', glyphScale = 0.72 } = {}) {
  const rgba = Buffer.alloc(size * size * 4);
  const u = (size * glyphScale) / 24; // px per unità del viewBox 24x24
  const toPx = v => size / 2 + (v - 12) * u;
  const halfStroke = 0.95 * u;
  const radius = mode === 'rounded' ? size * 0.225 : 0;

  const gcx = toPx(12), gcy = toPx(12.75);
  const ghx = 8.5 * u, ghy = 7.75 * u, gr = 3.5 * u;
  const tabTop = toPx(3), tabBottom = toPx(7);
  const divY = toPx(10);
  const lineY = toPx(14.2);

  function glyphDist(x, y) {
    let d = Math.abs(sdRoundedBox(x, y, gcx, gcy, ghx, ghy, gr));
    d = Math.min(d, distSegment(x, y, toPx(8), tabTop, toPx(8), tabBottom));
    d = Math.min(d, distSegment(x, y, toPx(16), tabTop, toPx(16), tabBottom));
    d = Math.min(d, distSegment(x, y, toPx(3.5), divY, toPx(20.5), divY));
    d = Math.min(d, distSegment(x, y, toPx(8), lineY, toPx(11.2), lineY));
    return d;
  }

  const SS = 4; // 4x4 campioni per pixel
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const px = x + (sx + 0.5) / SS;
          const py = y + (sy + 0.5) / SS;
          let cov = 1;
          if (mode === 'rounded') {
            cov = sdRoundedBox(px, py, size / 2, size / 2, size / 2, size / 2, radius) <= 0 ? 1 : 0;
          }
          if (!cov) continue;
          const bg = gradient(px, py, size);
          const gl = glyphDist(px, py) <= halfStroke ? 1 : 0;
          r += lerp(bg[0], WHITE[0], gl);
          g += lerp(bg[1], WHITE[1], gl);
          b += lerp(bg[2], WHITE[2], gl);
          a += 1;
        }
      }
      const n = SS * SS;
      const i = (y * size + x) * 4;
      if (a > 0) {
        rgba[i] = Math.round(r / a);
        rgba[i + 1] = Math.round(g / a);
        rgba[i + 2] = Math.round(b / a);
        rgba[i + 3] = Math.round((a / n) * 255);
      }
    }
  }
  return rgba;
}

// ---------- encoder PNG ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}
function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function writePng(name, size, opts) {
  const file = path.join(OUT, name);
  fs.writeFileSync(file, encodePng(size, render(size, opts)));
  console.log('scritto', file, size + 'x' + size);
}

writePng('icon-192.png', 192, { mode: 'rounded', glyphScale: 0.72 });
writePng('icon-512.png', 512, { mode: 'rounded', glyphScale: 0.72 });
writePng('icon-maskable-192.png', 192, { mode: 'square', glyphScale: 0.62 });
writePng('icon-maskable-512.png', 512, { mode: 'square', glyphScale: 0.62 });
writePng('apple-touch-icon.png', 180, { mode: 'square', glyphScale: 0.70 });

fs.writeFileSync(path.join(OUT, 'icon.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#ff8a5c"/>
      <stop offset=".55" stop-color="#e4572e"/>
      <stop offset="1" stop-color="#c94822"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="115" fill="url(#g)"/>
  <g fill="none" stroke="#fff" stroke-width="40" stroke-linecap="round" stroke-linejoin="round" transform="translate(256 256) scale(${20}) translate(-12 -12.75)">
    <rect x="3.5" y="5" width="17" height="15.5" rx="3.5"/>
    <path d="M8 3v4M16 3v4M3.5 10h17M8 14.2h3.2"/>
  </g>
</svg>
`);
console.log('scritto icon.svg');
