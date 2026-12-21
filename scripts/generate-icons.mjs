/**
 * generate-icons.mjs — draw the app icon with zero dependencies (Node's built-in
 * zlib only) and write every PNG size the PWA needs. Re-run with `npm run icons`.
 *
 * Design: an ace of spades fanned over a king of hearts (a blackjack) on the
 * emerald table colour. Shapes are vectors (lines + Bézier curves) in a 100×100
 * design space, filled by a small anti-aliased scanline rasterizer below.
 *
 * Output (public/icons/):
 *   pwa-192.png, pwa-512.png  — "any" icons: rounded square, transparent corners
 *   pwa-512-maskable.png      — full-bleed, art shrunk into the maskable safe zone
 *   apple-touch-icon.png      — 180px full-bleed square (iOS rounds it itself)
 *   favicon-48.png            — browser tab icon
 */
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');

// ── palette (matches the emerald table + "classic" card face in theme.js) ────
const BG = '#0a3626';
const FACE = '#fbf7ec';
const EDGE = '#cfc6ad';
const BLACK = '#1d1a16';
const RED = '#b3261e';
const SHADOW = [0, 0, 0, 0.32];

// ── minimal PNG encoder (8-bit RGBA) ────────────────────────────────────────
const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const t = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
};
function encodePNG(size, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0; // filter: none
    for (let x = 0; x < size * 4; x++) {
      raw[y * stride + 1 + x] = Math.round(Math.min(1, Math.max(0, rgba[y * size * 4 + x])) * 255);
    }
  }
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ── 2D affine transforms: [a, b, c, d, e, f] maps (x,y) → (ax+cy+e, bx+dy+f) ──
const I = [1, 0, 0, 1, 0, 0];
const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const compose = (...ms) => ms.reduce(mul, I);
const translate = (x, y) => [1, 0, 0, 1, x, y];
const scale = (sx, sy = sx) => [sx, 0, 0, sy, 0, 0];
const rotate = (deg) => {
  const r = (deg * Math.PI) / 180;
  return [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0];
};
const apply = (m, [x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

// ── paths: arrays of commands, flattened to polygons ────────────────────────
// ['M',x,y] ['L',x,y] ['C',x1,y1,x2,y2,x,y] ['Z']. A subpath that starts with
// ['H'] (hole) is cut out of the shape instead of added to it.
function flatten(cmds, m) {
  const subpaths = [];
  let cur = null;
  let hole = false;
  let p = [0, 0];
  for (const c of cmds) {
    if (c[0] === 'H') { hole = true; continue; }
    if (c[0] === 'M') {
      cur = { pts: [], hole };
      hole = false;
      subpaths.push(cur);
      p = [c[1], c[2]];
      cur.pts.push(apply(m, p));
    } else if (c[0] === 'L') {
      p = [c[1], c[2]];
      cur.pts.push(apply(m, p));
    } else if (c[0] === 'C') {
      const [, x1, y1, x2, y2, x, y] = c;
      for (let i = 1; i <= 16; i++) {
        const t = i / 16, u = 1 - t;
        const bx = u * u * u * p[0] + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x;
        const by = u * u * u * p[1] + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y;
        cur.pts.push(apply(m, [bx, by]));
      }
      p = [x, y];
    }
  }
  // Normalize winding so overlapping pieces union and holes subtract (nonzero rule).
  for (const sp of subpaths) {
    let area = 0;
    for (let i = 0; i < sp.pts.length; i++) {
      const [x0, y0] = sp.pts[i];
      const [x1, y1] = sp.pts[(i + 1) % sp.pts.length];
      area += x0 * y1 - x1 * y0;
    }
    if ((area < 0) !== sp.hole) sp.pts.reverse();
  }
  return subpaths;
}

const poly = (...pts) => [['M', ...pts[0]], ...pts.slice(1).map((q) => ['L', ...q]), ['Z']];
const hole = (cmds) => [['H'], ...cmds];

function roundRect(x, y, w, h, r) {
  const k = r * 0.5523; // cubic approximation of a quarter circle
  return [
    ['M', x + r, y], ['L', x + w - r, y],
    ['C', x + w - r + k, y, x + w, y + r - k, x + w, y + r], ['L', x + w, y + h - r],
    ['C', x + w, y + h - r + k, x + w - r + k, y + h, x + w - r, y + h], ['L', x + r, y + h],
    ['C', x + r - k, y + h, x, y + h - r + k, x, y + h - r], ['L', x, y + r],
    ['C', x, y + r - k, x + r - k, y, x + r, y], ['Z'],
  ];
}

// Glyphs in a unit box centred on the origin (suits) or baseline at y=0,
// cap height 1 (letters).
const HEART = [
  ['M', 0, 0.46],
  ['C', -0.1, 0.34, -0.5, 0.1, -0.5, -0.16],
  ['C', -0.5, -0.36, -0.36, -0.46, -0.24, -0.46],
  ['C', -0.12, -0.46, -0.03, -0.38, 0, -0.28],
  ['C', 0.03, -0.38, 0.12, -0.46, 0.24, -0.46],
  ['C', 0.36, -0.46, 0.5, -0.36, 0.5, -0.16],
  ['C', 0.5, 0.1, 0.1, 0.34, 0, 0.46],
  ['Z'],
];
const SPADE = [
  ['M', 0, -0.52],
  ['C', -0.1, -0.4, -0.5, -0.16, -0.5, 0.08],
  ['C', -0.5, 0.27, -0.36, 0.36, -0.24, 0.36],
  ['C', -0.13, 0.36, -0.05, 0.3, -0.02, 0.22],
  ['C', -0.03, 0.36, -0.08, 0.45, -0.2, 0.52],
  ['L', 0.2, 0.52],
  ['C', 0.08, 0.45, 0.03, 0.36, 0.02, 0.22],
  ['C', 0.05, 0.3, 0.13, 0.36, 0.24, 0.36],
  ['C', 0.36, 0.36, 0.5, 0.27, 0.5, 0.08],
  ['C', 0.5, -0.16, 0.1, -0.4, 0, -0.52],
  ['Z'],
];
const LETTER_A = [
  ...poly([-0.1, -1], [0.1, -1], [0.47, 0], [0.27, 0], [0.18, -0.25], [-0.18, -0.25], [-0.27, 0], [-0.47, 0]),
  ...hole(poly([0, -0.74], [0.125, -0.4], [-0.125, -0.4])),
];
const LETTER_K = [
  ...poly([-0.38, -1], [-0.19, -1], [-0.19, 0], [-0.38, 0]),
  ...poly([0.16, -1], [0.4, -1], [-0.19, -0.36], [-0.19, -0.64]),
  ...poly([-0.05, -0.56], [0.1, -0.7], [0.44, 0], [0.22, 0]),
];

// ── the fan ─────────────────────────────────────────────────────────────────
const CARD_W = 42;
const CARD_H = 59;

/** One card's layers (card-local coords, origin top-left) under transform m. */
function card(m, letter, suit, ink) {
  const idx = (dx, dy, glyph, s) => flatten(glyph, compose(m, translate(dx, dy), scale(s)));
  return [
    { paths: flatten(roundRect(0, 0, CARD_W, CARD_H, 5), compose(translate(0.9, 1.6), m)), color: SHADOW },
    { paths: flatten(roundRect(0, 0, CARD_W, CARD_H, 5), m), color: EDGE },
    { paths: flatten(roundRect(0.9, 0.9, CARD_W - 1.8, CARD_H - 1.8, 4.2), m), color: FACE },
    { paths: idx(8.2, 15.5, letter, 10.5), color: ink },
    { paths: idx(8.2, 21.5, suit, 7.5), color: ink },
    { paths: idx(CARD_W / 2 + 1.5, CARD_H / 2 + 3, suit, 21), color: ink },
  ];
}

function fanLayers(m) {
  const place = (cx, cy, deg) =>
    compose(m, translate(cx, cy), rotate(deg), translate(-CARD_W / 2, -CARD_H / 2));
  return [
    ...card(place(40, 51, -13), LETTER_K, HEART, RED),
    ...card(place(60.5, 52, 11), LETTER_A, SPADE, BLACK),
  ];
}

// ── rasterizer: nonzero scanline fill with SS×SS supersampling ──────────────
const SS = 4;
const hexRGBA = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).concat(1);

function fill(buf, size, subpaths, color) {
  const [r, g, b, a] = typeof color === 'string' ? hexRGBA(color) : color;
  const k = size / 100;
  const edges = [];
  for (const { pts } of subpaths) {
    for (let i = 0; i < pts.length; i++) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[(i + 1) % pts.length];
      if (y0 === y1) continue;
      edges.push(y0 < y1 ? [x0 * k, y0 * k, x1 * k, y1 * k, 1] : [x1 * k, y1 * k, x0 * k, y0 * k, -1]);
    }
  }
  const cov = new Float32Array(size);
  for (let py = 0; py < size; py++) {
    cov.fill(0);
    let any = false;
    for (let sy = 0; sy < SS; sy++) {
      const y = py + (sy + 0.5) / SS;
      const xs = [];
      for (const [x0, y0, x1, y1, dir] of edges) {
        if (y >= y0 && y < y1) xs.push([x0 + ((y - y0) / (y1 - y0)) * (x1 - x0), dir]);
      }
      if (!xs.length) continue;
      xs.sort((p, q) => p[0] - q[0]);
      let wind = 0;
      for (let i = 0; i < xs.length - 1; i++) {
        wind += xs[i][1];
        if (wind === 0) continue;
        const from = Math.max(0, Math.ceil(xs[i][0] * SS - 0.5));
        const to = Math.min(size * SS, Math.ceil(xs[i + 1][0] * SS - 0.5));
        for (let sx = from; sx < to; sx++) cov[(sx / SS) | 0] += 1;
        any = true;
      }
    }
    if (!any) continue;
    for (let px = 0; px < size; px++) {
      const alpha = (cov[px] / (SS * SS)) * a;
      if (!alpha) continue;
      const o = (py * size + px) * 4;
      const outA = alpha + buf[o + 3] * (1 - alpha);
      for (const [c, v] of [[0, r], [1, g], [2, b]]) {
        buf[o + c] = (v * alpha + buf[o + c] * buf[o + 3] * (1 - alpha)) / outA;
      }
      buf[o + 3] = outA;
    }
  }
}

/** Largest distance of the art from the icon centre, to fit the maskable safe zone. */
function artRadius() {
  let max = 0;
  for (const layer of fanLayers(I)) {
    for (const { pts } of layer.paths) {
      for (const [x, y] of pts) max = Math.max(max, Math.hypot(x - 50, y - 50));
    }
  }
  return max;
}

function drawIcon(size, { rounded, artScale }) {
  const buf = new Float32Array(size * size * 4);
  fill(buf, size, flatten(rounded ? roundRect(0, 0, 100, 100, 22) : roundRect(0, 0, 100, 100, 0), I), BG);
  const m = compose(translate(50, 50), scale(artScale), translate(-50, -50));
  for (const { paths, color } of fanLayers(m)) fill(buf, size, paths, color);
  return buf;
}

// Maskable icons are cropped to (at least) a centred circle of radius 40%.
const SAFE = 38 / artRadius();

mkdirSync(OUT, { recursive: true });
const files = [
  ['pwa-192.png', 192, { rounded: true, artScale: 1 }],
  ['pwa-512.png', 512, { rounded: true, artScale: 1 }],
  ['pwa-512-maskable.png', 512, { rounded: false, artScale: SAFE }],
  ['apple-touch-icon.png', 180, { rounded: false, artScale: 1 }],
  ['favicon-48.png', 48, { rounded: true, artScale: 1.06 }],
];
for (const [name, size, opts] of files) {
  writeFileSync(join(OUT, name), encodePNG(size, drawIcon(size, opts)));
  console.log('wrote', name);
}
