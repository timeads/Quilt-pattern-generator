// Turn a photo or drawing of a quilt into a block for the quilt maker.
//  1. quantize: reduce the image to its few fabric colours (k-means in Lab)
//  2. autoRegion: trim any plain frame, then find the repeat by autocorrelation
//  3. fitBlock: split the region into an N×N grid and, for each cell, find the pieced unit
//     (square, half-square triangle, flying geese, …) and rotation that best explains it
//  4. bestGrid: try every N and keep the simplest grid that fits well

import { UNITS, transformUnitPoint } from './units.js';
import { simplify as dpSimplify } from '../cuts/geometry.js';

const MAX_SIDE = 560;
const ROLES = ['dark', 'medium', 'light', 'accent', 'ground'];
// Units the fitter may use (ones that take a strip count are left out: the grid itself makes strips)
const FIT_UNITS = ['square', 'hst', 'rect-half', 'qst', 'flying-geese', 'square-in-square', 'snowball', 'quarter-circle-fan', 'drunkards-path', 'diamond', 'kite'];
const S = 6; // samples per cell side
// Curves and odd shapes only win when they clearly explain the cell better than straight piecing
const SHAPE_COST = { 'quarter-circle-fan': 0.13, 'drunkards-path': 0.13, snowball: 0.07, kite: 0.05, diamond: 0.04 };

// ---- loading ------------------------------------------------------------------------------
export async function loadImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error("This file couldn't be read as an image. Try a JPG, PNG or WebP."));
      im.src = url;
    });
    const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(8, Math.round(img.naturalWidth * k));
    const h = Math.max(8, Math.round(img.naturalHeight * k));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff'; // transparent areas read as white, not black
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    // a small copy to keep with the reference (shown in Sources)
    const tk = Math.min(1, 260 / Math.max(w, h));
    const t = document.createElement('canvas');
    t.width = Math.round(w * tk);
    t.height = Math.round(h * tk);
    t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
    return { w, h, data: ctx.getImageData(0, 0, w, h).data, url: c.toDataURL('image/jpeg', 0.85), thumb: t.toDataURL('image/jpeg', 0.72) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ---- colour -------------------------------------------------------------------------------
function toLab(r, g, b) {
  const f = (v) => { v /= 255; return v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92; };
  const R = f(r), G = f(g), B = f(b);
  const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const g3 = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * g3(y) - 16, 500 * (g3(x) - g3(y)), 200 * (g3(y) - g3(z))];
}
const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
const hex = ([r, g, b]) => '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();

/** Reduce the image to at most `maxColors` fabric colours. Returns a label per pixel. */
export function quantize(img, maxColors = 8) {
  const { w, h, data } = img;
  const n = w * h;
  const lab = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const [L, A, B] = toLab(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    lab[i * 3] = L; lab[i * 3 + 1] = A; lab[i * 3 + 2] = B;
  }
  const at = (i) => [lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2]];
  // k-means++ on a sample
  let seed = 12345;
  const rand = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296; };
  const sample = Array.from({ length: Math.min(n, 5000) }, () => Math.floor(rand() * n));
  const K = 8;
  const cent = [at(sample[0])];
  while (cent.length < K) {
    const dist = sample.map((i) => Math.min(...cent.map((c) => d2(at(i), c))));
    const tot = dist.reduce((a, b) => a + b, 0) || 1;
    let r = rand() * tot, j = 0;
    while (j < dist.length - 1 && (r -= dist[j]) > 0) j++;
    cent.push(at(sample[j]));
  }
  for (let it = 0; it < 12; it++) {
    const sum = cent.map(() => [0, 0, 0, 0]);
    for (const i of sample) {
      const p = at(i);
      let best = 0, bd = Infinity;
      cent.forEach((c, k) => { const d = d2(p, c); if (d < bd) { bd = d; best = k; } });
      sum[best][0] += p[0]; sum[best][1] += p[1]; sum[best][2] += p[2]; sum[best][3]++;
    }
    sum.forEach((s, k) => { if (s[3]) cent[k] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]; });
  }
  // label every pixel, then merge near-identical colours, fold tiny ones in, and cap the count
  let labels = new Uint8Array(n);
  const label = () => {
    const counts = new Array(cent.length).fill(0);
    for (let i = 0; i < n; i++) {
      const p = at(i);
      let best = 0, bd = Infinity;
      for (let k = 0; k < cent.length; k++) { const d = d2(p, cent[k]); if (d < bd) { bd = d; best = k; } }
      labels[i] = best;
      counts[best]++;
    }
    return counts;
  };
  let counts = label();
  for (;;) {
    let pair = null, pd = Infinity;
    for (let a = 0; a < cent.length; a++) for (let b = a + 1; b < cent.length; b++) {
      const d = d2(cent[a], cent[b]);
      const tiny = Math.min(counts[a], counts[b]) < n * 0.012;
      const score = tiny ? d * 0.01 : d;
      if (score < pd) { pd = score; pair = [a, b]; }
    }
    const tooMany = cent.length > maxColors;
    if (!pair || (!tooMany && pd > 15 * 15)) break;
    const [a, b] = pair;
    const ca = counts[a], cb = counts[b];
    cent[a] = cent[a].map((v, i) => (v * ca + cent[b][i] * cb) / (ca + cb || 1));
    cent.splice(b, 1);
    counts = label();
  }
  // drop "blend" colours: thin bands along edges whose colour lies between two real colours
  // (antialiasing between black and white makes greys that aren't fabric)
  for (;;) {
    if (cent.length < 3) break;
    const edgeHits = new Array(cent.length).fill(0);
    const tot = new Array(cent.length).fill(0);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x, v = labels[i];
      tot[v]++;
      if (labels[i - 1] !== v || labels[i + 1] !== v || labels[i - w] !== v || labels[i + w] !== v) edgeHits[v]++;
    }
    let drop = -1;
    for (let c = 0; c < cent.length && drop < 0; c++) {
      if (!tot[c] || edgeHits[c] / tot[c] < 0.45) continue;
      for (let a = 0; a < cent.length && drop < 0; a++) for (let b = a + 1; b < cent.length; b++) {
        if (a === c || b === c || tot[a] < tot[c] || tot[b] < tot[c]) continue;
        const ab = [0, 1, 2].map((k) => cent[b][k] - cent[a][k]);
        const len2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1;
        const t = ((cent[c][0] - cent[a][0]) * ab[0] + (cent[c][1] - cent[a][1]) * ab[1] + (cent[c][2] - cent[a][2]) * ab[2]) / len2;
        if (t < 0.08 || t > 0.92) continue;
        const proj = [0, 1, 2].map((k) => cent[a][k] + ab[k] * t);
        if (d2(cent[c], proj) < 12 * 12) { drop = c; break; }
      }
    }
    if (drop < 0) break;
    cent.splice(drop, 1);
    counts = label();
  }
  // 3×3 majority filter: removes grid-paper lines, print speckle and antialiased seams
  for (let pass = 0; pass < 2; pass++) {
    const next = new Uint8Array(labels);
    const votes = new Uint8Array(cent.length);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      votes.fill(0);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) votes[labels[(y + dy) * w + x + dx]]++;
      let bi = labels[y * w + x];
      for (let k = 0; k < votes.length; k++) if (votes[k] > votes[bi]) bi = k;
      next[y * w + x] = bi;
    }
    labels = next;
  }
  // colours that only lived in thin lines or speckle are gone now: drop them
  const after = new Array(cent.length).fill(0);
  for (let i = 0; i < n; i++) after[labels[i]]++;
  const keep = cent.map((_, k) => after[k] >= n * 0.006);
  if (keep.some((k) => !k) && keep.some(Boolean)) {
    const remap = new Uint8Array(cent.length);
    const kept = [];
    cent.forEach((c, k) => { if (keep[k]) { remap[k] = kept.length; kept.push(c); } });
    cent.forEach((c, k) => {
      if (keep[k]) return;
      let bi = 0, bd = Infinity;
      kept.forEach((kc, j) => { const d = d2(c, kc); if (d < bd) { bd = d; bi = j; } });
      remap[k] = bi;
    });
    for (let i = 0; i < n; i++) labels[i] = remap[labels[i]];
    cent.length = 0;
    cent.push(...kept);
  }
  counts = new Array(cent.length).fill(0);
  for (let i = 0; i < n; i++) counts[labels[i]]++;
  // average RGB of each colour, for display
  const rgb = cent.map(() => [0, 0, 0, 0]);
  for (let i = 0; i < n; i++) {
    const s = rgb[labels[i]];
    s[0] += data[i * 4]; s[1] += data[i * 4 + 1]; s[2] += data[i * 4 + 2]; s[3]++;
  }
  const colors = cent.map((c, k) => ({ lab: c, hex: hex(rgb[k][3] ? rgb[k].slice(0, 3).map((v) => v / rgb[k][3]) : [128, 128, 128]), count: counts[k] }));
  return { w, h, labels, colors };
}

/** Colour index → quilt role: darkest is dark, lightest is light, the rest by how much they're used. */
export function roleMap(colors) {
  const idx = colors.map((_, i) => i);
  if (idx.length === 1) return ['light'];
  const byL = [...idx].sort((a, b) => colors[a].lab[0] - colors[b].lab[0]);
  const out = new Array(colors.length);
  out[byL[0]] = 'dark';
  out[byL[byL.length - 1]] = 'light';
  const rest = byL.slice(1, -1).sort((a, b) => colors[b].count - colors[a].count);
  rest.forEach((k, j) => { out[k] = ['medium', 'accent', 'ground', 'accent2', 'accent3', 'accent4'][j] || 'accent4'; });
  return out;
}

// ---- region -------------------------------------------------------------------------------
/** Trim a plain frame, then look for the smallest repeat across and down. */
export function autoRegion(q) {
  const { w, h, labels } = q;
  const L = (x, y) => labels[y * w + x];
  // the frame colour is whatever fills most of the outer edge
  const edge = new Array(q.colors.length).fill(0);
  for (let x = 0; x < w; x++) { edge[L(x, 0)]++; edge[L(x, h - 1)]++; }
  for (let y = 0; y < h; y++) { edge[L(0, y)]++; edge[L(w - 1, y)]++; }
  const frame = edge.indexOf(Math.max(...edge));
  const rowPlain = (y, x0, x1) => { let k = 0; for (let x = x0; x < x1; x++) if (L(x, y) === frame) k++; return k / (x1 - x0) > 0.92; };
  const colPlain = (x, y0, y1) => { let k = 0; for (let y = y0; y < y1; y++) if (L(x, y) === frame) k++; return k / (y1 - y0) > 0.92; };
  let x0 = 0, y0 = 0, x1 = w, y1 = h;
  while (y0 < y1 - 8 && rowPlain(y0, x0, x1)) y0++;
  while (y1 - 1 > y0 + 8 && rowPlain(y1 - 1, x0, x1)) y1--;
  while (x0 < x1 - 8 && colPlain(x0, y0, y1)) x0++;
  while (x1 - 1 > x0 + 8 && colPlain(x1 - 1, y0, y1)) x1--;
  const bw = x1 - x0, bh = y1 - y0;
  // A sampler (separate blocks with sashing or paper between): split on plain gaps and box each block
  const blocks = splitBlocks(q, frame, x0, y0, x1, y1);
  if (blocks.length >= 2) {
    return { ...snapRegion(q, blocks[0]), blocks, trimmed: { x: x0, y: y0, w: bw, h: bh }, repeats: false };
  }
  const period = (len, other, horiz) => {
    const lo = Math.max(4, Math.round(len * 0.08));
    const hi = Math.round(len * 0.67);
    const scores = [];
    for (let d = lo; d <= hi; d++) {
      let m = 0, t = 0;
      for (let a = 0; a < other; a += 2) {
        for (let b = 0; b + d < len; b += 2) {
          const p = horiz ? L(x0 + b, y0 + a) : L(x0 + a, y0 + b);
          const r = horiz ? L(x0 + b + d, y0 + a) : L(x0 + a, y0 + b + d);
          if (p === r) m++;
          t++;
        }
      }
      scores.push([d, t ? m / t : 0]);
    }
    if (!scores.length) return len;
    const best = Math.max(...scores.map((s) => s[1]));
    if (best < 0.72) return len;
    for (let i = 0; i < scores.length; i++) {
      const [d, s] = scores[i];
      const prev = scores[i - 1]?.[1] ?? -1;
      const next = scores[i + 1]?.[1] ?? -1;
      if (s >= best - 0.03 && s >= prev && s >= next) return d;
    }
    return len;
  };
  const pw = period(bw, bh, true);
  const ph = period(bh, bw, false);
  // No colour repeat? Blocks whose colours change still sit on a grid of seams running right
  // across the quilt (rail fence, scrappy quilts): box the first block of that grid.
  if (pw >= bw && ph >= bh) {
    const cell = seamGrid(q, { x: x0, y: y0, w: bw, h: bh });
    if (cell) return { ...cell, trimmed: { x: x0, y: y0, w: bw, h: bh }, repeats: true, byGrid: true };
  }
  // snap the box to the seams: start on the strongest seam near the trimmed edge, end on the
  // strongest seam near one repeat later (a frame that wasn't fully trimmed shifts everything)
  const prof = seamProfiles(q, { x: x0, y: y0, w: bw, h: bh });
  const strongest = (arr, a, b) => {
    let bi = a;
    for (let i = Math.max(1, a); i <= Math.min(arr.length - 1, b); i++) if (arr[i] > arr[bi] * 1.05) bi = i;
    return bi;
  };
  // a good start has a seam both where it begins and one repeat later
  const start = (arr, a0, len, per, repeats) => {
    if (!repeats) return a0;
    let bi = a0, bs = -1;
    for (let i = a0; i <= a0 + Math.max(3, Math.round(len * 0.08)); i++) {
      const sc = (arr[i] || 0) + Math.max(arr[i + per - 1] || 0, arr[i + per] || 0, arr[i + per + 1] || 0);
      if (sc > bs * 1.05) { bs = sc; bi = i; }
    }
    return bi;
  };
  const sx = start(prof.cols, x0, bw, pw, pw < bw);
  const sy = start(prof.rows, y0, bh, ph, ph < bh);
  const ex = pw < bw ? strongest(prof.cols, sx + pw - 4, sx + pw + 4) : x1;
  const ey = ph < bh ? strongest(prof.rows, sy + ph - 4, sy + ph + 4) : y1;
  return { x: sx, y: sy, w: Math.max(4, ex - sx), h: Math.max(4, ey - sy), trimmed: { x: x0, y: y0, w: bw, h: bh }, repeats: pw < bw || ph < bh };
}

/** Regularly spaced seams that run (nearly) all the way across and down: a block grid. */
function seamGrid(q, box) {
  const prof = seamProfiles(q, box);
  const lines = (arr, a0, a1, len) => {
    const hits = [];
    for (let i = a0 + 2; i < a1 - 1; i++) {
      const f = Math.max(arr[i - 1] || 0, arr[i], arr[i + 1] || 0) / len;
      if (f > 0.56) hits.push(i);
    }
    const out = [];
    for (const i of hits) { if (out.length && i - out[out.length - 1].end <= 2) out[out.length - 1].end = i; else out.push({ start: i, end: i }); }
    return out.map((r) => Math.round((r.start + r.end) / 2));
  };
  const regular = (ls, a0, a1) => {
    if (!ls.length) return null;
    const pts = [a0, ...ls, a1];
    const gaps = pts.slice(1).map((v, i) => v - pts[i]);
    // the block size is the smallest gap; a seam that wasn't picked up leaves a gap of two blocks
    const unit = Math.min(...gaps);
    return unit > 6 && unit < (a1 - a0) * 0.75 && gaps.every((g) => Math.abs(g - Math.round(g / unit) * unit) <= unit * 0.2) ? unit : null;
  };
  const xs = lines(prof.cols, box.x, box.x + box.w, box.h);
  const ys = lines(prof.rows, box.y, box.y + box.h, box.w);
  const cw = regular(xs, box.x, box.x + box.w);
  const ch = regular(ys, box.y, box.y + box.h);
  if (!cw || !ch) return null;
  return { x: box.x, y: box.y, w: cw, h: ch };
}

function splitBlocks(q, frame, x0, y0, x1, y1) {
  const { w, labels } = q;
  const gapCol = (x) => { let k = 0; for (let y = y0; y < y1; y++) if (labels[y * w + x] === frame) k++; return k / (y1 - y0) > 0.9; };
  const gapRow = (y) => { let k = 0; for (let x = x0; x < x1; x++) if (labels[y * w + x] === frame) k++; return k / (x1 - x0) > 0.9; };
  const runs = (a0, a1, isGap, minLen) => {
    const out = [];
    let s = null;
    for (let i = a0; i <= a1; i++) {
      const g = i === a1 || isGap(i);
      if (!g && s === null) s = i;
      if (g && s !== null) { if (i - s >= minLen) out.push([s, i]); s = null; }
    }
    return out;
  };
  // blocks on a sheet are about the same size: a dark stripe inside a block can look like a gap,
  // so join pieces that are much smaller than the biggest to their smaller neighbour
  const even = (segs) => {
    const out = segs.map((x) => [...x]);
    for (;;) {
      if (out.length < 2) return out;
      const lens = out.map(([a, b]) => b - a);
      const max = Math.max(...lens);
      let k = lens.indexOf(Math.min(...lens));
      if (lens[k] >= max * 0.7) return out;
      const left = k > 0 ? lens[k - 1] : Infinity;
      const right = k < out.length - 1 ? lens[k + 1] : Infinity;
      const j = left <= right ? k - 1 : k + 1;
      const [a, b] = [Math.min(k, j), Math.max(k, j)];
      out.splice(a, 2, [out[a][0], out[b][1]]);
    }
  };
  const xs = even(runs(x0, x1, gapCol, 4)).filter(([a, b]) => b - a >= Math.max(6, (x1 - x0) * 0.08));
  const ys = even(runs(y0, y1, gapRow, 4)).filter(([a, b]) => b - a >= Math.max(6, (y1 - y0) * 0.08));
  if (xs.length * ys.length < 2) return [];
  const boxes = [];
  for (const [ya, yb] of ys) for (const [xa, xb] of xs) {
    let k = 0;
    for (let y = ya; y < yb; y++) for (let x = xa; x < xb; x++) if (labels[y * w + x] !== frame) k++;
    if (k / ((xb - xa) * (yb - ya)) > 0.12) boxes.push({ x: xa, y: ya, w: xb - xa, h: yb - ya });
  }
  return boxes.length >= 2 ? boxes : [];
}

// ---- fitting ------------------------------------------------------------------------------
function inRing(ring, [x, y]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Every distinct way a unit can split a cell, simplest first, as a slot per sample point. */
export function makeMasks(units, transform) {
  const pts = [];
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) pts.push([(i + 0.5) / S, (j + 0.5) / S]);
  const seen = new Set();
  const masks = [];
  const cands = [];
  for (const u of FIT_UNITS) {
    if (!units[u]) continue;
    for (const rotation of [0, 90, 180, 270]) cands.push({ unit: u, rotation, slots: units[u].slots });
  }
  cands.sort((a, b) => a.slots - b.slots);
  for (const c of cands) {
    const polys = units[c.unit].build().map((p) => ({ slot: p.slot, ring: p.ring.map((pt) => transform(pt, c.rotation, false)) }));
    const slot = pts.map((p) => { const hit = polys.find((q) => inRing(q.ring, p)); return hit ? hit.slot : -1; });
    // the same split with slots renamed is the same mask (roles are chosen per slot anyway)
    const rename = new Map();
    const key = slot.map((s) => (s < 0 ? '.' : (rename.has(s) || rename.set(s, rename.size), rename.get(s)))).join('');
    if (seen.has(key)) continue;
    seen.add(key);
    masks.push({ ...c, slot, used: rename.size });
  }
  return masks;
}

function cellSamples(q, region, n, r, c) {
  const { w, labels } = q;
  const cw = region.w / n, ch = region.h / n;
  const out = new Array(S * S);
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const x = Math.min(q.w - 1, Math.max(0, Math.floor(region.x + (c + (i + 0.5) / S) * cw)));
    const y = Math.min(q.h - 1, Math.max(0, Math.floor(region.y + (r + (j + 0.5) / S) * ch)));
    out[j * S + i] = labels[y * w + x];
  }
  return out;
}

function fitCell(samples, masks, nColors) {
  let best = null;
  for (const m of masks) {
    const counts = Array.from({ length: m.slots }, () => new Array(nColors).fill(0));
    let total = 0;
    for (let s = 0; s < samples.length; s++) { const sl = m.slot[s]; if (sl >= 0) { counts[sl][samples[s]]++; total++; } }
    let hit = 0;
    const pick = counts.map((cs) => { let bi = 0; for (let k = 1; k < cs.length; k++) if (cs[k] > cs[bi]) bi = k; hit += cs[bi]; return bi; });
    const fit = total ? hit / total : 0;
    // a split whose parts share one colour is really a plain square
    const distinct = new Set(pick).size;
    const score = fit - 0.025 * (distinct - 1) - (distinct < m.used ? 0.05 : 0) - (SHAPE_COST[m.unit] || 0);
    if (!best || score > best.score) best = { unit: m.unit, rotation: m.rotation, colors: pick, fit, score };
  }
  return best;
}

/** Fit an N×N grid over the region. */
export function fitBlock(q, region, n, masks) {
  const roles = roleMap(q.colors);
  const cells = [];
  let fit = 0;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    const b = fitCell(cellSamples(q, region, n, r, c), masks, q.colors.length);
    fit += b.fit;
    const distinct = new Set(b.colors);
    cells.push(distinct.size === 1
      ? { unit: 'square', rotation: 0, flipX: false, roles: [roles[b.colors[0]]] }
      : { unit: b.unit, rotation: b.rotation, flipX: false, roles: b.colors.map((k) => roles[k]) });
  }
  return { block: { grid: n, symmetry: 'none', cells }, fit: fit / (n * n) };
}

/** Where colour changes across the region: per column (vertical seams) and per row. */
function seamProfiles(q, region) {
  const { w, labels } = q;
  const x0 = Math.max(1, Math.round(region.x)), y0 = Math.max(1, Math.round(region.y));
  const x1 = Math.min(q.w - 1, Math.round(region.x + region.w)), y1 = Math.min(q.h - 1, Math.round(region.y + region.h));
  const cols = new Float32Array(q.w), rows = new Float32Array(q.h);
  // the region's own outer edge isn't counted: it's where the image's frame or background ends
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const v = labels[y * w + x];
    if (x > x0 && v !== labels[y * w + x - 1]) cols[x]++;
    if (y > y0 && v !== labels[(y - 1) * w + x]) rows[y]++;
  }
  return { cols, rows, x0, x1, y0, y1 };
}

/** How strongly the grid lines of an N×N split sit on real seams (1 ≈ no better than chance). */
function seamScore(prof, region, n) {
  if (n < 2) return 1;
  const along = (arr, a0, a1, start, len) => {
    let mean = 0;
    for (let i = a0 + 1; i < a1; i++) mean += arr[i];
    mean /= Math.max(1, a1 - a0 - 1);
    if (!mean) return 1;
    let on = 0;
    for (let k = 1; k < n; k++) {
      const c = Math.round(start + (k * len) / n);
      on += Math.max(arr[c - 1] || 0, arr[c] || 0, arr[c + 1] || 0);
    }
    return on / (n - 1) / mean;
  };
  return (along(prof.cols, prof.x0, prof.x1, region.x, region.w) + along(prof.rows, prof.y0, prof.y1, region.y, region.h)) / 2;
}

/** Try grids from 1×1 up and keep the simplest one that explains the image well,
 *  favouring grids whose lines fall on the seams. */
export function bestGrid(q, region, masks, maxN = 24) {
  const lim = Math.max(1, Math.min(maxN, Math.floor(Math.min(region.w, region.h) / 4)));
  const prof = seamProfiles(q, region);
  let best = null;
  const tried = [];
  for (let n = 1; n <= lim; n++) {
    const r = fitBlock(q, region, n, masks);
    const seams = seamScore(prof, region, n);
    const score = r.fit + 0.035 * Math.min(seams, 4) - 0.004 * n;
    tried.push({ n, fit: r.fit, seams, score });
    if (!best || score > best.score) best = { ...r, n, score };
  }
  return { ...best, tried };
}

/** The image's colours as a palette for the roles they were given. */
export function paletteFrom(q) {
  const roles = roleMap(q.colors);
  const out = {};
  q.colors.forEach((c, k) => { if (!out[roles[k]]) out[roles[k]] = c.hex; });
  // every role needs a colour: reuse the nearest-in-lightness one
  for (const r of ROLES) if (!out[r]) out[r] = r === 'ground' ? out.light || out.medium : r === 'accent' ? out.medium || out.dark : out.medium || out.dark || out.light;
  return out;
}

/** Nudge each edge of a hand-drawn box onto the nearest strong seam (within a few pixels). */
export function snapRegion(q, region) {
  const pad = Math.max(3, Math.round(Math.min(region.w, region.h) * 0.06));
  const grow = { x: Math.max(0, region.x - pad - 1), y: Math.max(0, region.y - pad - 1) };
  grow.w = Math.min(q.w, region.x + region.w + pad + 1) - grow.x;
  grow.h = Math.min(q.h, region.y + region.h + pad + 1) - grow.y;
  const prof = seamProfiles(q, grow);
  const near = (arr, c) => {
    let bi = Math.round(c), bv = -1;
    for (let i = Math.round(c - pad); i <= Math.round(c + pad); i++) {
      const v = (arr[i] || 0) - Math.abs(i - c) * 0.5; // prefer closer seams on ties
      if (v > bv) { bv = v; bi = i; }
    }
    return bv > 0 ? bi : Math.round(c);
  };
  let x0 = near(prof.cols, region.x), x1 = near(prof.cols, region.x + region.w);
  let y0 = near(prof.rows, region.y), y1 = near(prof.rows, region.y + region.h);
  if (x1 - x0 <= 4 || y1 - y0 <= 4) return region;
  // peel off plain frames (sashing, a mat around a block): up to two, each one colour all round
  const L = (x, y) => q.labels[y * q.w + x];
  for (let ring = 0; ring < 2; ring++) {
    const counts = new Map();
    for (let x = x0; x < x1; x++) for (const y of [y0, y1 - 1]) counts.set(L(x, y), (counts.get(L(x, y)) || 0) + 1);
    for (let y = y0; y < y1; y++) for (const x of [x0, x1 - 1]) counts.set(L(x, y), (counts.get(L(x, y)) || 0) + 1);
    const [frame, fc] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    if (fc < 2 * ((x1 - x0) + (y1 - y0)) * 0.7) break;
    const plainRow = (y) => { let k = 0; for (let x = x0; x < x1; x++) if (L(x, y) === frame) k++; return k / (x1 - x0) > 0.88; };
    const plainCol = (x) => { let k = 0; for (let y = y0; y < y1; y++) if (L(x, y) === frame) k++; return k / (y1 - y0) > 0.88; };
    const was = [x0, y0, x1, y1];
    let [a0, b0, a1, b1] = was;
    while (b1 - b0 > 8 && plainRow(b0)) b0++;
    while (b1 - b0 > 8 && plainRow(b1 - 1)) b1--;
    while (a1 - a0 > 8 && plainCol(a0)) a0++;
    while (a1 - a0 > 8 && plainCol(a1 - 1)) a1--;
    // a real frame goes all the way round at a similar width; otherwise it's the block's own edge
    const sides = [b0 - was[1], was[3] - b1, a0 - was[0], was[2] - a1];
    if (Math.min(...sides) < 1 || Math.max(...sides) > 3 * Math.min(...sides) + 2) break;
    [x0, y0, x1, y1] = [a0, b0, a1, b1];
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** An N×N block as SVG, `tile` copies across and down. */
let clipSeq = 0;
export function blockSvg(block, roles, { tile = 1, size = '100%' } = {}) {
  if (block.free?.length) {
    // grid (or traced) block underneath, free shapes on top
    const base = blockSvg({ ...block, free: null }, roles, { tile, size });
    const n = block.trace ? 1 : block.grid;
    // each copy's free shapes are cropped at that copy's edge (as in the quilt)
    const cid = `fc${(clipSeq = (clipSeq + 1) % 1e9)}`;
    let top = `<defs><clipPath id="${cid}"><rect x="0" y="0" width="${n}" height="${n}"/></clipPath></defs>`;
    for (let ty = 0; ty < tile; ty++) for (let tx = 0; tx < tile; tx++) {
      top += `<g transform="translate(${tx * n} ${ty * n})"><g clip-path="url(#${cid})">`;
      for (const f of block.free) {
        const c = roles[f.role] || '#999';
        top += `<path d="M${f.pts.map(([x, y]) => `${(x * n).toFixed(3)} ${(y * n).toFixed(3)}`).join('L')}Z" fill="${c}" stroke="${c}" stroke-width="${(0.004 * n).toFixed(4)}"/>`;
      }
      top += '</g></g>';
    }
    return base.replace(/<\/svg>$/, `${top}</svg>`);
  }
  if (block.trace) {
    let body = '';
    for (let ty = 0; ty < tile; ty++) for (let tx = 0; tx < tile; tx++) {
      for (const r of block.trace) {
        const f = roles[r.role] || '#999';
        body += `<path d="M${r.pts.map(([x, y]) => `${(tx + x).toFixed(3)} ${(ty + y).toFixed(3)}`).join('L')}Z" fill="${f}" stroke="${f}" stroke-width="0.004"/>`;
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${tile} ${tile}" width="${size}" height="${size}" preserveAspectRatio="xMidYMid meet">${body}</svg>`;
  }
  const n = block.grid;
  let body = '';
  for (let ty = 0; ty < tile; ty++) for (let tx = 0; tx < tile; tx++) {
    block.cells.forEach((cell, k) => {
      const r = Math.floor(k / n) + ty * n;
      const c = (k % n) + tx * n;
      const def = UNITS[cell.unit] || UNITS.square;
      for (const sub of def.build(cell.count)) {
        const fill = roles[cell.roles[sub.slot % cell.roles.length]] || '#999';
        const pts = sub.ring.map((p) => transformUnitPoint(p, cell.rotation, cell.flipX)).map(([x, y]) => `${(c + x).toFixed(3)},${(r + y).toFixed(3)}`).join(' ');
        body += `<polygon points="${pts}" fill="${fill}" stroke="${fill}" stroke-width="0.02" stroke-linejoin="round"/>`;
      }
    });
  }
  const side = n * tile;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}" width="${size}" height="${size}" preserveAspectRatio="xMidYMid meet">${body}</svg>`;
}


// ---- whole-quilt compositions (one-off, non-repeating quilts) ------------------------------
// A quilt is read as a tree of straight cuts, the way it was pieced: each node splits its
// rectangle across ('h') or down ('v') at fraction t into a then b; each leaf is one colour.
//   node: { d: 'h' | 'v', t, a, b }   leaf: { c: colourIndex }

/** Read the region as a cut tree. detail 0…1: more detail keeps smaller pieces. */
export function decompose(q, region, detail = 0.5) {
  const { w, labels } = q;
  const K = q.colors.length;
  const x0 = Math.max(0, Math.round(region.x)), y0 = Math.max(0, Math.round(region.y));
  const x1 = Math.min(q.w, Math.round(region.x + region.w)), y1 = Math.min(q.h, Math.round(region.y + region.h));
  const W = x1 - x0, H = y1 - y0, S = W + 1;
  const L = (x, y) => labels[(y0 + y) * w + x0 + x];
  // per-colour 2D prefix sums, and running counts of seams along each column/row
  const P = Array.from({ length: K }, () => new Int32Array(S * (H + 1)));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = L(x, y);
    for (let k = 0; k < K; k++) P[k][(y + 1) * S + x + 1] = P[k][y * S + x + 1] + P[k][(y + 1) * S + x] - P[k][y * S + x] + (v === k ? 1 : 0);
  }
  const VE = new Int32Array(S * (H + 1)); // VE[x][y]: seams between columns x-1|x over rows < y
  const HE = new Int32Array((H + 1) * S); // HE[y][x]: seams between rows y-1|y over columns < x
  for (let x = 1; x < W; x++) for (let y = 0; y < H; y++) VE[x * (H + 1) + y + 1] = VE[x * (H + 1) + y] + (L(x - 1, y) !== L(x, y) ? 1 : 0);
  for (let y = 1; y < H; y++) for (let x = 0; x < W; x++) HE[y * S + x + 1] = HE[y * S + x] + (L(x, y - 1) !== L(x, y) ? 1 : 0);
  const hist = (ax, ay, bx, by) => {
    const out = new Array(K);
    for (let k = 0; k < K; k++) out[k] = P[k][by * S + bx] - P[k][ay * S + bx] - P[k][by * S + ax] + P[k][ay * S + ax];
    return out;
  };
  const imp = (h) => { let s = 0, m = 0; for (const v of h) { s += v; if (v > m) m = v; } return s - m; };
  const top = (h) => h.indexOf(Math.max(...h));
  const minSide = Math.max(2, Math.round(Math.min(W, H) * (0.04 - detail * 0.03)));
  const pure = 0.9 + detail * 0.08;
  const wob = Math.max(1, Math.round(Math.min(W, H) * 0.012)); // how far a hand-cut seam wanders
  let leaves = 0;
  const split = (ax, ay, bx, by, depth) => {
    const h = hist(ax, ay, bx, by);
    const area = (bx - ax) * (by - ay);
    const parentImp = imp(h);
    if (depth > 14 || parentImp <= area * (1 - pure) || (bx - ax < 2 * minSide && by - ay < 2 * minSide)) { leaves++; return { c: top(h) }; }
    // Prefer cuts that run along a real seam for most of their length (hand-cut seams wander a
    // pixel or two, so a seam counts on the line or either side of it); colour purity breaks ties
    // and finds cuts where there is no seam (a gradual change).
    let best = null;
    const consider = (d, at, seamCount, len, hA, hB) => {
      const seam = Math.min(1, seamCount / len);
      const gain = (parentImp - imp(hA) - imp(hB)) / area;
      const score = seam + gain * 1.5;
      if (!best || score > best.score) best = { d, at, seam, gain, score };
    };
    const vSeam = (x) => (x > 0 && x < W ? VE[x * (H + 1) + by] - VE[x * (H + 1) + ay] : 0);
    const hSeam = (y) => (y > 0 && y < H ? HE[y * S + bx] - HE[y * S + ax] : 0);
    const band = (f, at) => { let s = 0; for (let i = at - wob; i <= at + wob; i++) s += f(i); return s; };
    for (let x = ax + minSide; x <= bx - minSide; x++) {
      const hl = hist(ax, ay, x, by);
      consider('v', x, band(vSeam, x), by - ay, hl, h.map((v, k) => v - hl[k]));
    }
    for (let y = ay + minSide; y <= by - minSide; y++) {
      const ht = hist(ax, ay, bx, y);
      consider('h', y, band(hSeam, y), bx - ax, ht, h.map((v, k) => v - ht[k]));
    }
    const seamMin = 0.6 - detail * 0.3;
    if (!best || (best.seam < seamMin && best.gain < 0.06 - detail * 0.04)) { leaves++; return { c: top(h) }; }
    if (best.d === 'v') {
      const a = split(ax, ay, best.at, by, depth + 1), b = split(best.at, ay, bx, by, depth + 1);
      return merge({ d: 'v', t: (best.at - ax) / (bx - ax), a, b });
    }
    const a = split(ax, ay, bx, best.at, depth + 1), b = split(ax, best.at, bx, by, depth + 1);
    return merge({ d: 'h', t: (best.at - ay) / (by - ay), a, b });
  };
  // two halves of one colour are one piece
  const merge = (n) => (n.a.c != null && n.a.c === n.b.c ? { c: n.a.c } : n);
  const tree = roundTree(split(0, 0, W, H, 0));
  return { tree, pieces: countLeaves(tree), aspect: W / H };
}

const roundTree = (n) => (n.c != null ? n : { d: n.d, t: Math.round(n.t * 1000) / 1000, a: roundTree(n.a), b: roundTree(n.b) });
export const countLeaves = (n) => (n.c != null ? 1 : countLeaves(n.a) + countLeaves(n.b));

/** Rectangles of a cut tree laid into x, y, w, h. */
export function treeRects(n, x, y, w, h, out = []) {
  if (n.c != null) { out.push({ x, y, w, h, c: n.c }); return out; }
  if (n.d === 'v') {
    treeRects(n.a, x, y, w * n.t, h, out);
    treeRects(n.b, x + w * n.t, y, w * (1 - n.t), h, out);
  } else {
    treeRects(n.a, x, y, w, h * n.t, out);
    treeRects(n.b, x, y + h * n.t, w, h * (1 - n.t), out);
  }
  return out;
}

export function treeSvg(tree, fills, aspect = 1, size = '100%') {
  const W = 100 * Math.min(1, aspect), H = 100 * Math.min(1, 1 / aspect);
  const body = treeRects(tree, 0, 0, W, H)
    .map((r) => `<rect x="${r.x.toFixed(3)}" y="${r.y.toFixed(3)}" width="${r.w.toFixed(3)}" height="${r.h.toFixed(3)}" fill="${fills[r.c] || '#999'}" stroke="${fills[r.c] || '#999'}" stroke-width="0.15"/>`)
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${size}" height="${size}" preserveAspectRatio="xMidYMid meet">${body}</svg>`;
}

/**
 * A new composition in the reference's style. v 0…1: 0 is the reference itself; small values nudge
 * cut positions and swap neighbours; larger ones recolour pieces, turn cuts and swap in other
 * parts of the reference (so the new quilt is made of the reference's own kinds of motifs).
 */
export function varyTree(tree, v, rng) {
  if (!v) return tree;
  const subtrees = [];
  const collect = (n, depth) => { if (n.c == null) { subtrees.push({ n, depth }); collect(n.a, depth + 1); collect(n.b, depth + 1); } };
  collect(tree, 0);
  // each colour's share of the area, so recolouring keeps the reference's balance
  // (an accent stays an accent; it doesn't flood a big bar)
  const share = {};
  const areas = (n, w, h) => {
    if (n.c != null) { share[n.c] = (share[n.c] || 0) + w * h; return; }
    if (n.d === 'v') { areas(n.a, w * n.t, h); areas(n.b, w * (1 - n.t), h); } else { areas(n.a, w, h * n.t); areas(n.b, w, h * (1 - n.t)); }
  };
  areas(tree, 1, 1);
  const pickColour = (c, avoid, area) => {
    const opts = Object.keys(share).map(Number).filter((k) => k !== c && k !== avoid && share[k] >= area * 0.5);
    if (!opts.length) return c;
    const tot = opts.reduce((s2, k) => s2 + share[k], 0);
    let r = rng() * tot;
    for (const k of opts) { r -= share[k]; if (r <= 0) return k; }
    return opts[opts.length - 1];
  };
  const clone = (n) => JSON.parse(JSON.stringify(n));
  const walk = (n, depth, sibling, w, h) => {
    if (n.c != null) {
      const area = w * h;
      return rng() < v * 0.3 * Math.max(0, 1 - area * 6) ? { c: pickColour(n.c, sibling?.c, area) } : { c: n.c };
    }
    if (depth > 0 && subtrees.length > 2 && rng() < v * v * 0.35) {
      // swap in another part of the reference with about as much going on in it
      const own = countLeaves(n);
      const near = subtrees.filter((s2) => s2.n !== n && Math.abs(s2.depth - depth) <= 2 && countLeaves(s2.n) >= own * 0.5 && countLeaves(s2.n) <= own * 2 + 1);
      if (near.length) return walk(clone(near[Math.floor(rng() * near.length)].n), depth + 1, sibling, w, h);
    }
    const d = depth >= 2 && rng() < v * 0.12 ? (n.d === 'v' ? 'h' : 'v') : n.d;
    const t = Math.min(0.92, Math.max(0.08, n.t + (rng() - 0.5) * v * 0.45));
    const swap = rng() < v * 0.3;
    const [a0, b0] = swap ? [n.b, n.a] : [n.a, n.b];
    const ta = swap ? 1 - t : t;
    const [wa, ha, wb, hb] = d === 'v' ? [w * ta, h, w * (1 - ta), h] : [w, h * ta, w, h * (1 - ta)];
    const a = walk(a0, depth + 1, b0, wa, ha);
    const b = walk(b0, depth + 1, a, wb, hb);
    return a.c != null && a.c === b.c ? { c: a.c } : { d, t: ta, a, b };
  };
  return walk(tree, 0, null, 1, 1);
}

// ---- how neighbouring blocks relate (turned? recoloured?) ---------------------------------
/**
 * Compare the boxed block with the blocks to its right and below, at each quarter turn, by
 * shape alone (colours can be swapped). Suggests a setting and whether colours change per block.
 */
export function neighbourPattern(q, region) {
  const G = 14;
  const at = (box, u, v) => {
    const x = Math.min(q.w - 1, Math.max(0, Math.floor(box.x + u * box.w)));
    const y = Math.min(q.h - 1, Math.max(0, Math.floor(box.y + v * box.h)));
    return q.labels[y * q.w + x];
  };
  const turn = (u, v, r) => (r === 90 ? [v, 1 - u] : r === 180 ? [1 - u, 1 - v] : r === 270 ? [1 - v, u] : [u, v]);
  const compare = (b, r) => {
    const K = q.colors.length;
    const m = Array.from({ length: K }, () => new Array(K).fill(0));
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
      const u = (i + 0.5) / G, v = (j + 0.5) / G;
      const [bu, bv] = turn(u, v, r);
      m[at(region, u, v)][at(b, bu, bv)]++;
    }
    const tot = G * G;
    const fwd = m.reduce((s, row) => s + Math.max(...row), 0) / tot;
    const rev = m[0].map((_, k) => Math.max(...m.map((row) => row[k]))).reduce((s, x) => s + x, 0) / tot;
    // the same colours, or new ones? (does each colour mostly map to itself)
    let same = 0;
    m.forEach((row, k) => { if (row.indexOf(Math.max(...row)) === k) same += row[k]; });
    return { score: Math.min(fwd, rev), sameColours: same / tot > 0.6 };
  };
  const out = [];
  for (const b of [{ ...region, x: region.x + region.w }, { ...region, y: region.y + region.h }]) {
    if (b.x + b.w > q.w + 2 || b.y + b.h > q.h + 2) continue;
    const res = [0, 90, 180, 270].map((r) => ({ r, ...compare(b, r) }));
    const best = res.reduce((a, c) => (c.score > a.score + 0.02 ? c : a));
    if (best.score >= 0.8) out.push({ turn: best.r, straight: res[0].score, ...best });
  }
  if (!out.length) return null;
  const turned = out.some((o) => (o.turn === 90 || o.turn === 270) && o.score > o.straight + 0.08);
  const half = !turned && out.some((o) => o.turn === 180 && o.score > o.straight + 0.08);
  return {
    setting: turned ? 'fence-rail' : half ? 'light-and-dark' : 'straight',
    colourVary: out.some((o) => !o.sameColours),
  };
}


// ---- tracing: keep the real outlines (curves, diagonals) -----------------------------------
// Each patch of one colour is followed round its edge, sharp corners are kept, the runs between
// corners are smoothed (so arcs come out as arcs, not stair steps) and simplified. Shapes are
// stored largest first: smaller shapes sit on top, which fills any holes correctly.

function traceOuter(mask, w, h, start) {
  const DX = [1, 1, 0, -1, -1, -1, 0, 1];
  const DY = [0, 1, 1, 1, 0, -1, -1, -1];
  const at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1;
  const sx = start % w, sy = (start / w) | 0;
  const pts = [[sx, sy]];
  let cx = sx, cy = sy, back = 4, firstMove = -1;
  for (let steps = 0; steps < w * h * 4; steps++) {
    let moved = false;
    for (let i = 1; i <= 8; i++) {
      const d = (back + i) % 8;
      const nx = cx + DX[d], ny = cy + DY[d];
      if (at(nx, ny)) {
        const pd = (back + i - 1 + 8) % 8;
        const bx = cx + DX[pd] - nx, by = cy + DY[pd] - ny;
        back = DX.findIndex((v, k) => v === bx && DY[k] === by);
        if (back < 0) back = (d + 4) % 8;
        if (cx === sx && cy === sy) {
          if (firstMove === d && pts.length > 2) return pts.slice(0, -1);
          if (firstMove < 0) firstMove = d;
        }
        cx = nx; cy = ny; moved = true;
        pts.push([cx, cy]);
        break;
      }
    }
    if (!moved) return pts;
  }
  return pts;
}

/** Smooth a pixel outline between its corners. smooth 0…1. */
function smoothOutline(pts, smooth) {
  const n = pts.length;
  if (n < 8) return pts;
  const k = 4;
  const P = (i) => pts[((i % n) + n) % n];
  // turning angle at each point, measured over a few pixels either side
  const ang = pts.map((_, i) => {
    const [ax, ay] = P(i - k), [bx, by] = P(i), [cx, cy] = P(i + k);
    const a1 = Math.atan2(by - ay, bx - ax), a2 = Math.atan2(cy - by, cx - bx);
    let d = Math.abs(a2 - a1);
    if (d > Math.PI) d = 2 * Math.PI - d;
    return d;
  });
  const corner = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (ang[i] < 0.62) continue; // ~35°
    let peak = true;
    for (let j = -k; j <= k && peak; j++) if (j && ang[((i + j) % n + n) % n] > ang[i]) peak = false;
    if (peak) corner[i] = 1;
  }
  let cur = pts.map(([x, y]) => [x, y]);
  const passes = Math.round(2 + smooth * 10);
  for (let p = 0; p < passes; p++) {
    cur = cur.map((q, i) => {
      if (corner[i]) return q;
      const a = cur[(i - 1 + n) % n], b = cur[(i + 1) % n];
      return [(a[0] + 2 * q[0] + b[0]) / 4, (a[1] + 2 * q[1] + b[1]) / 4];
    });
  }
  return cur;
}

const polyArea = (r) => {
  let a = 0;
  for (let i = 0; i < r.length; i++) { const [x0, y0] = r[i], [x1, y1] = r[(i + 1) % r.length]; a += x0 * y1 - x1 * y0; }
  return a / 2;
};

/** Trace every patch of colour in the region. Returns shapes in 0…1 coordinates, largest first. */
export function traceRegions(q, region, smooth = 0.5) {
  const { w, labels } = q;
  const x0 = Math.max(0, Math.round(region.x)), y0 = Math.max(0, Math.round(region.y));
  const W = Math.min(q.w, Math.round(region.x + region.w)) - x0, H = Math.min(q.h, Math.round(region.y + region.h)) - y0;
  const lab = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) lab[y * W + x] = labels[(y0 + y) * w + x0 + x];
  // connected patches (4-connected flood fill)
  const comp = new Int32Array(W * H).fill(-1);
  const comps = [];
  const stack = [];
  for (let i = 0; i < W * H; i++) {
    if (comp[i] >= 0) continue;
    const id = comps.length, c = lab[i];
    let count = 0;
    comp[i] = id; stack.push(i);
    while (stack.length) {
      const j = stack.pop(); count++;
      const x = j % W, y = (j / W) | 0;
      if (x > 0 && comp[j - 1] < 0 && lab[j - 1] === c) { comp[j - 1] = id; stack.push(j - 1); }
      if (x < W - 1 && comp[j + 1] < 0 && lab[j + 1] === c) { comp[j + 1] = id; stack.push(j + 1); }
      if (y > 0 && comp[j - W] < 0 && lab[j - W] === c) { comp[j - W] = id; stack.push(j - W); }
      if (y < H - 1 && comp[j + W] < 0 && lab[j + W] === c) { comp[j + W] = id; stack.push(j + W); }
    }
    comps.push({ id, c, count, start: i });
  }
  const minPix = Math.max(6, W * H * 0.0004);
  const counts = new Array(q.colors.length).fill(0);
  for (const cp of comps) counts[cp.c] += cp.count;
  const ground = counts.indexOf(Math.max(...counts));
  const mask = new Uint8Array(W * H);
  const out = [];
  for (const cp of comps) {
    if (cp.count < minPix) continue;
    mask.fill(0);
    for (let i = 0; i < W * H; i++) if (comp[i] === cp.id) mask[i] = 1;
    const raw = traceOuter(mask, W, H, cp.start);
    if (raw.length < 3) continue;
    let ring = dpSimplify(smoothOutline(raw, smooth), 0.35);
    if (ring.length < 3) continue;
    // push the outline out half a pixel so neighbouring shapes meet without a hairline gap
    const sgn = polyArea(ring) > 0 ? 1 : -1;
    ring = ring.map(([x, y], i) => {
      const [ax, ay] = ring[(i - 1 + ring.length) % ring.length], [bx, by] = ring[(i + 1) % ring.length];
      const dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy) || 1;
      return [x + 0.5 + (dy / l) * 0.6 * sgn, y + 0.5 + (-dx / l) * 0.6 * sgn];
    });
    const area = Math.abs(polyArea(ring));
    if (area < minPix * 0.5) continue;
    out.push({ c: cp.c, area, pts: ring.map(([x, y]) => [Math.round((x / W) * 10000) / 10000, Math.round((y / H) * 10000) / 10000]) });
  }
  out.sort((a, b) => b.area - a.area);
  return {
    aspect: W / H,
    ground,
    regions: [{ c: ground, pts: [[0, 0], [1, 0], [1, 1], [0, 1]] }, ...out.map(({ c, pts }) => ({ c, pts }))],
  };
}

/** Traced shapes as SVG. fills: colour per region c (index) or per role. */
export function traceSvg(regions, fill, aspect = 1, size = '100%') {
  const W = 100 * Math.min(1, aspect), H = 100 * Math.min(1, 1 / aspect);
  const body = regions
    .map((r) => { const f = fill(r); return `<path d="M${r.pts.map(([x, y]) => `${(x * W).toFixed(2)} ${(y * H).toFixed(2)}`).join('L')}Z" fill="${f}" stroke="${f}" stroke-width="0.12" stroke-linejoin="round"/>`; })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${size}" height="${size}" preserveAspectRatio="xMidYMid meet">${body}</svg>`;
}

/**
 * Vary traced shapes. v 0…1: may mirror the whole thing, turn shapes that fit a square
 * footprint a quarter or half round in place, and recolour shapes by the colours' area shares.
 */
export function varyTrace(regions, v, rng) {
  if (!v) return regions;
  const bbox = (pts) => {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (const [x, y] of pts) { if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y; }
    return [a, b, c, d];
  };
  const share = {};
  regions.forEach((r, i) => { if (i) { const [a, b, c, d] = bbox(r.pts); share[r.role ?? r.c] = (share[r.role ?? r.c] || 0) + (c - a) * (d - b); } });
  const groundKey = String(regions[0].role ?? regions[0].c);
  // never recolour into the background colour (the shape would vanish)
  const keys = Object.keys(share).filter((k) => k !== groundKey);
  const pick = (cur) => {
    const opts = keys.filter((k) => k !== String(cur));
    if (!opts.length) return cur;
    const tot = opts.reduce((s2, k) => s2 + share[k], 0);
    let r = rng() * tot;
    for (const k of opts) { r -= share[k]; if (r <= 0) return k; }
    return opts[opts.length - 1];
  };
  const fx = rng() < v * 0.5, fy = rng() < v * 0.3;
  return regions.map((r, i) => {
    let pts = r.pts.map(([x, y]) => [fx ? 1 - x : x, fy ? 1 - y : y]);
    if (!i) return { ...r, pts };
    const [a, b, c, d] = bbox(pts);
    const wq = c - a, hq = d - b;
    if (wq > 0 && hq > 0 && wq / hq > 0.8 && wq / hq < 1.25 && rng() < v * 0.5) {
      const turns = 1 + Math.floor(rng() * 3);
      const cx = (a + c) / 2, cy = (b + d) / 2;
      for (let t = 0; t < turns; t++) pts = pts.map(([x, y]) => [cx - (y - cy) * (wq / hq), cy + (x - cx) * (hq / wq)]);
    }
    const key = r.role != null ? 'role' : 'c';
    // background-coloured shapes are negative space: they keep their colour
    const next = String(r[key]) !== groundKey && rng() < v * 0.4 ? pick(r[key]) : r[key];
    return { ...r, pts, [key]: key === 'c' ? Number(next) : next };
  });
}
