// Finding paper cuts in a photo, all in the browser.
// 1. Downscale, convert to Lab (perceptual colour) and blur a little to hide paper texture.
// 2. The most common colour is the background (cutting mat / table).
// 3. Remove thin lines (mat grid) from the foreground with a morphological opening.
// 4. Grow regions of similar colour: each solid-colour piece becomes one region,
//    even when two differently coloured pieces touch.
// 5. Trace each region's outer edge and simplify it into a clean outline.
import { simplify, smooth, area as polyArea, centroid, perimeter } from './geometry.js';

const MAX_SIDE = 1000;

export async function loadPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error("Couldn't read that image"));
      im.src = url;
    });
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    // Transparent areas (PNG/WebP art) read as black otherwise; treat them as white paper
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);
    return { w, h, rgba: data, dataUrl: canvas.toDataURL('image/jpeg', 0.85), lab: toLab(data, w, h) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function toLab(rgba, w, h) {
  const n = w * h;
  const L = new Float32Array(n), A = new Float32Array(n), B = new Float32Array(n);
  const lin = (c) => {
    c /= 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  for (let i = 0; i < n; i++) {
    const r = lin(rgba[i * 4]), g = lin(rgba[i * 4 + 1]), b = lin(rgba[i * 4 + 2]);
    const x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
    const y = r * 0.2126 + g * 0.7152 + b * 0.0722;
    const z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
    const fx = f(x), fy = f(y), fz = f(z);
    L[i] = 116 * fy - 16;
    A[i] = 500 * (fx - fy);
    B[i] = 200 * (fy - fz);
  }
  const blur = (ch) => boxBlur(boxBlur(ch, w, h, 2), w, h, 2);
  return { L: blur(L), A: blur(A), B: blur(B) };
}

function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let acc = 0;
    const row = y * w;
    for (let x = -r; x <= r; x++) acc += src[row + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc / (2 * r + 1);
      acc += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / (2 * r + 1);
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

const dE = (lab, i, L, a, b) => Math.hypot(lab.L[i] - L, lab.A[i] - a, lab.B[i] - b);

// Most common colour, over the whole picture or (border=true) just a frame around its edge
function dominantColour(lab, n, w = 0, h = 0, border = false) {
  const bins = new Map();
  const idx = [];
  if (border) {
    const t = Math.max(2, Math.round(Math.min(w, h) * 0.01));
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) if (x < t || y < t || x >= w - t || y >= h - t) idx.push(y * w + x);
    }
  }
  const list = border ? idx : null;
  const total = border ? list.length : n;
  for (let k = 0; k < total; k += border ? 1 : 3) {
    const i = border ? list[k] : k;
    const key = `${Math.round(lab.L[i] / 6)}|${Math.round(lab.A[i] / 6)}|${Math.round(lab.B[i] / 6)}`;
    const v = bins.get(key);
    if (v) { v.c++; v.L += lab.L[i]; v.a += lab.A[i]; v.b += lab.B[i]; }
    else bins.set(key, { c: 1, L: lab.L[i], a: lab.A[i], b: lab.B[i] });
  }
  let best = null;
  for (const v of bins.values()) if (!best || v.c > best.c) best = v;
  return [best.L / best.c, best.a / best.c, best.b / best.c];
}

// Square erosion/dilation (separable running min/max) on a 0/1 mask
function morph(mask, w, h, r, isDilate) {
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  const pick = isDilate ? 1 : 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 1 - pick;
      for (let k = -r; k <= r && v !== pick; k++) {
        const xx = x + k;
        if (xx >= 0 && xx < w && mask[y * w + xx] === pick) v = pick;
        if ((xx < 0 || xx >= w) && !isDilate) v = 0;
      }
      tmp[y * w + x] = v;
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let v = 1 - pick;
      for (let k = -r; k <= r && v !== pick; k++) {
        const yy = y + k;
        if (yy >= 0 && yy < h && tmp[yy * w + x] === pick) v = pick;
        if ((yy < 0 || yy >= h) && !isDilate) v = 0;
      }
      out[y * w + x] = v;
    }
  }
  return out;
}

/** Moore-neighbour trace of the outer boundary of the component containing `start`. */
function traceOuter(mask, w, h, start) {
  const DX = [1, 1, 0, -1, -1, -1, 0, 1];
  const DY = [0, 1, 1, 1, 0, -1, -1, -1];
  const at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1;
  const sx = start % w;
  const sy = (start / w) | 0;
  const pts = [[sx, sy]];
  let cx = sx, cy = sy;
  let back = 4; // we entered the start pixel from the west
  let firstMove = -1;
  for (let steps = 0; steps < w * h * 4; steps++) {
    let moved = false;
    for (let i = 1; i <= 8; i++) {
      const d = (back + i) % 8;
      const nx = cx + DX[d], ny = cy + DY[d];
      if (at(nx, ny)) {
        const pd = (back + i - 1 + 8) % 8; // last empty neighbour checked
        const bx = cx + DX[pd] - nx, by = cy + DY[pd] - ny;
        back = DX.findIndex((v, k) => v === bx && DY[k] === by);
        if (back < 0) back = (d + 4) % 8;
        if (cx === sx && cy === sy) {
          if (firstMove === d && pts.length > 2) return pts;
          if (firstMove < 0) firstMove = d;
        }
        cx = nx;
        cy = ny;
        moved = true;
        pts.push([cx, cy]);
        break;
      }
    }
    if (!moved) return pts; // single pixel
  }
  return pts;
}

const hex = (r, g, b) => '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

function finishRegion(pix, photo, id, labels) {
  const { w, h, rgba } = photo;
  // Region mask, closed a little to bridge speckles, then outer trace
  let mask = new Uint8Array(w * h);
  let minIdx = Infinity;
  let r = 0, g = 0, b = 0, touches = 0;
  for (const i of pix) {
    mask[i] = 1;
    r += rgba[i * 4]; g += rgba[i * 4 + 1]; b += rgba[i * 4 + 2];
    const x = i % w, y = (i / w) | 0;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touches++;
  }
  mask = morph(morph(mask, w, h, 1, true), w, h, 1, false);
  for (let i = 0; i < mask.length; i++) if (mask[i] && i < minIdx) { minIdx = i; break; }
  if (!Number.isFinite(minIdx)) return null;
  const raw = traceOuter(mask, w, h, minIdx);
  if (raw.length < 8) return null;
  let outline = simplify(smooth(raw.map(([x, y]) => [x + 0.5, y + 0.5]), 2), Math.max(1, Math.max(w, h) / 700));
  if (outline.length < 3 || polyArea(outline) < 20) return null;
  if (labels) for (const i of pix) labels[i] = id;
  return {
    id,
    outline,
    color: hex(r / pix.length, g / pix.length, b / pix.length),
    pixels: pix.length,
    // A real piece fills its outline; the soft edge band around a piece is a thin ring that doesn't
    fill: pix.length / Math.max(1, polyArea(outline)),
    // average width in pixels: shadow/edge bands are only a few pixels wide
    thickness: (2 * pix.length) / Math.max(1, perimeter(outline)),
    touchesEdge: touches > 4,
  };
}

/**
 * Auto-detect pieces. sensitivity 0–100: higher splits colours more finely and
 * treats colours closer to the background as pieces.
 */
export function detectPieces(photo, sensitivity = 50, { bgFromBorder = false } = {}) {
  const { w, h, lab } = photo;
  const n = w * h;
  const [bL, bA, bB] = dominantColour(lab, n, w, h, bgFromBorder);
  const bgTol = 22 - sensitivity * 0.14; // 22 → 8
  const grow = 26 - sensitivity * 0.16; // 26 → 10

  let fg = new Uint8Array(n);
  for (let i = 0; i < n; i++) fg[i] = dE(lab, i, bL, bA, bB) > bgTol ? 1 : 0;
  const open = Math.max(2, Math.round(Math.max(w, h) / 330)); // removes lines a few px wide
  fg = morph(morph(fg, w, h, open, false), w, h, open, true);

  const labels = new Int32Array(n).fill(-1);
  const queue = new Int32Array(n);
  const pieces = [];
  const minPix = n * 0.0015;
  const minThick = 7 * (Math.max(w, h) / 1000);
  for (let s = 0; s < n; s++) {
    if (!fg[s] || labels[s] !== -1) continue;
    let head = 0, tail = 0;
    queue[tail++] = s;
    labels[s] = -2;
    let sL = lab.L[s], sA = lab.A[s], sB = lab.B[s], cnt = 1;
    const pix = [];
    while (head < tail) {
      const i = queue[head++];
      pix.push(i);
      const x = i % w;
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w];
      for (const j of nb) {
        if (j < 0 || j >= n || !fg[j] || labels[j] !== -1) continue;
        const mL = sL / cnt, mA = sA / cnt, mB = sB / cnt;
        const toMean = dE(lab, j, mL, mA, mB);
        const step = dE(lab, j, lab.L[i], lab.A[i], lab.B[i]);
        // similar to the piece, or a gentle shading step (gloss, shadow)
        if (toMean < grow || (step < 2 && toMean < grow * 1.3)) {
          labels[j] = -2;
          queue[tail++] = j;
          sL += lab.L[j]; sA += lab.A[j]; sB += lab.B[j]; cnt++;
        }
      }
    }
    if (pix.length < minPix) {
      for (const i of pix) labels[i] = -3;
      continue;
    }
    const piece = finishRegion(pix, photo, pieces.length, labels);
    if (!piece || piece.fill < 0.6 || piece.thickness < minThick) continue;
    piece.tooBig = pix.length > n * 0.22;
    piece.selected = !piece.touchesEdge && !piece.tooBig;
    pieces.push(piece);
  }
  // Shadows and soft edges can form a second region around a piece. When two regions
  // sit on top of each other (each one's centre inside the other), keep the solid one.
  const drop = new Set();
  for (let i = 0; i < pieces.length; i++) {
    for (let j = i + 1; j < pieces.length; j++) {
      const a = pieces[i], b = pieces[j];
      if (inside(centroid(a.outline), b.outline) && inside(centroid(b.outline), a.outline)) {
        drop.add(a.fill >= b.fill ? b.id : a.id);
      }
    }
  }
  return pieces.filter((p) => !drop.has(p.id)).map((p, i) => ({ ...p, id: i }));
}

function inside([x, y], ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** Tap-to-pick: grow one piece from the tapped pixel. */
export function pickPiece(photo, x, y, sensitivity = 50, id = 0) {
  const { w, h, lab } = photo;
  const n = w * h;
  const s = Math.min(n - 1, Math.max(0, Math.round(y) * w + Math.round(x)));
  const grow = 26 - sensitivity * 0.16;
  const seen = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0, tail = 0;
  queue[tail++] = s;
  seen[s] = 1;
  let sL = lab.L[s], sA = lab.A[s], sB = lab.B[s], cnt = 1;
  const pix = [];
  while (head < tail) {
    const i = queue[head++];
    pix.push(i);
    const px = i % w;
    const nb = [px > 0 ? i - 1 : -1, px < w - 1 ? i + 1 : -1, i - w, i + w];
    for (const j of nb) {
      if (j < 0 || j >= n || seen[j]) continue;
      const toMean = dE(lab, j, sL / cnt, sA / cnt, sB / cnt);
      const step = dE(lab, j, lab.L[i], lab.A[i], lab.B[i]);
      if (toMean < grow || (step < 2 && toMean < grow * 1.3)) {
        seen[j] = 1;
        queue[tail++] = j;
        sL += lab.L[j]; sA += lab.A[j]; sB += lab.B[j]; cnt++;
      }
    }
  }
  if (pix.length > n * 0.5 || pix.length < 30) return null; // grabbed the background, or a speck
  const piece = finishRegion(pix, photo, id, null);
  if (piece) piece.selected = true;
  return piece;
}

/** The photo's background colour, and whether it looks like plain paper/page (white-ish, low colour). */
export function backgroundInfo(photo, { fromBorder = true } = {}) {
  const { w, h, lab, rgba } = photo;
  const n = w * h;
  const [L, a, b] = dominantColour(lab, n, w, h, fromBorder);
  let r = 0, g = 0, bl = 0, c = 0;
  for (let i = 0; i < n; i += 7) {
    if (dE(lab, i, L, a, b) < 6) { r += rgba[i * 4]; g += rgba[i * 4 + 1]; bl += rgba[i * 4 + 2]; c++; }
  }
  const color = c ? hex(r / c, g / c, bl / c) : '#ffffff';
  return { color, plain: L > 86 && Math.hypot(a, b) < 12 };
}
