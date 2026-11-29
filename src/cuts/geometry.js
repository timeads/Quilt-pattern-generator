// Geometry for paper cuts: outlines are arrays of [x, y] (open rings, y down like SVG).
import polygonClipping from 'polygon-clipping';

export const r4 = (n) => Math.round(n * 10000) / 10000;

export function signedArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}
export const area = (pts) => Math.abs(signedArea(pts));

export function perimeter(pts) {
  let l = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    l += Math.hypot(x1 - x0, y1 - y0);
  }
  return l;
}

export function bbox(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function centroid(pts) {
  let a2 = 0, cx = 0, cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    const c = x0 * y1 - x1 * y0;
    a2 += c;
    cx += (x0 + x1) * c;
    cy += (y0 + y1) * c;
  }
  if (Math.abs(a2) < 1e-12) {
    const b = bbox(pts);
    return [b.x + b.w / 2, b.y + b.h / 2];
  }
  return [cx / (3 * a2), cy / (3 * a2)];
}

/** Scale so the longest side is 1, top-left at 0,0; consistent winding. */
export function normalize(pts) {
  const b = bbox(pts);
  const s = Math.max(b.w, b.h) || 1;
  let out = pts.map(([x, y]) => [r4((x - b.x) / s), r4((y - b.y) / s)]);
  if (signedArea(out) < 0) out = out.reverse();
  return out;
}

export function transform(pts, { x = 0, y = 0, scale = 1, rot = 0, flip = false }) {
  const [cx, cy] = centroid(pts);
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  return pts.map(([px, py]) => {
    let dx = (px - cx) * scale;
    const dy = (py - cy) * scale;
    if (flip) dx = -dx;
    return [x + dx * c - dy * s, y + dx * s + dy * c];
  });
}

export function toPath(pts, dec = 3) {
  if (!pts.length) return '';
  const f = (n) => Number(n.toFixed(dec));
  return `M${pts.map(([x, y]) => `${f(x)} ${f(y)}`).join('L')}Z`;
}

// ---- simplification -----------------------------------------------------------
function perpDist([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  if (len < 1e-12) return Math.hypot(px - ax, py - ay);
  return Math.abs(dy * px - dx * py + bx * ay - by * ax) / len;
}

function dpOpen(pts, eps) {
  if (pts.length < 3) return pts.slice();
  let idx = 0;
  let max = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = perpDist(pts[i], pts[0], pts[pts.length - 1]);
    if (d > max) { max = d; idx = i; }
  }
  if (max <= eps) return [pts[0], pts[pts.length - 1]];
  const left = dpOpen(pts.slice(0, idx + 1), eps);
  const right = dpOpen(pts.slice(idx), eps);
  return left.slice(0, -1).concat(right);
}

/** Douglas–Peucker for a closed ring. */
export function simplify(pts, eps) {
  if (pts.length < 4) return pts.slice();
  let far = 0;
  let max = -1;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]);
    if (d > max) { max = d; far = i; }
  }
  const a = dpOpen(pts.slice(0, far + 1), eps);
  const b = dpOpen(pts.slice(far).concat([pts[0]]), eps);
  return a.slice(0, -1).concat(b.slice(0, -1));
}

/** Light smoothing that keeps corners: average only where the turn is shallow. */
export function smooth(pts, passes = 1) {
  let cur = pts;
  for (let p = 0; p < passes; p++) {
    const n = cur.length;
    cur = cur.map((pt, i) => {
      const a = cur[(i - 1 + n) % n];
      const b = cur[(i + 1) % n];
      const v1x = pt[0] - a[0], v1y = pt[1] - a[1];
      const v2x = b[0] - pt[0], v2y = b[1] - pt[1];
      const l1 = Math.hypot(v1x, v1y), l2 = Math.hypot(v2x, v2y);
      const cos = l1 && l2 ? (v1x * v2x + v1y * v2y) / (l1 * l2) : 1;
      if (cos < 0.3) return pt; // sharp corner: keep it crisp
      return [(a[0] + 2 * pt[0] + b[0]) / 4, (a[1] + 2 * pt[1] + b[1]) / 4];
    });
  }
  return cur;
}

// ---- resampling & morphing ----------------------------------------------------
export function resample(pts, n) {
  const ring = pts.concat([pts[0]]);
  const seg = [];
  let total = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const l = Math.hypot(ring[i + 1][0] - ring[i][0], ring[i + 1][1] - ring[i][1]);
    seg.push(l);
    total += l;
  }
  const out = [];
  let i = 0;
  let acc = 0;
  for (let k = 0; k < n; k++) {
    const target = (k / n) * total;
    while (i < seg.length - 1 && acc + seg[i] < target) { acc += seg[i]; i++; }
    const t = seg[i] ? (target - acc) / seg[i] : 0;
    out.push([ring[i][0] + (ring[i + 1][0] - ring[i][0]) * t, ring[i][1] + (ring[i + 1][1] - ring[i][1]) * t]);
  }
  return out;
}

function centered(pts) {
  const [cx, cy] = centroid(pts);
  const b = bbox(pts);
  const s = Math.max(b.w, b.h) || 1;
  return pts.map(([x, y]) => [(x - cx) / s, (y - cy) / s]);
}

/** In-between shape of a and b (t=0 → a, t=1 → b). */
export function morph(a, b, t, n = 160) {
  const A = centered(resample(signedArea(a) < 0 ? a.slice().reverse() : a, n));
  const B = centered(resample(signedArea(b) < 0 ? b.slice().reverse() : b, n));
  let best = 0;
  let bestD = Infinity;
  for (let off = 0; off < n; off += 2) {
    let d = 0;
    for (let i = 0; i < n; i += 4) {
      const p = A[i];
      const q = B[(i + off) % n];
      d += (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2;
    }
    if (d < bestD) { bestD = d; best = off; }
  }
  return A.map((p, i) => {
    const q = B[(i + best) % n];
    return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  });
}

// ---- validity -------------------------------------------------------------------
function segsCross(p1, p2, p3, p4) {
  const d = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const d1 = d(p3, p4, p1), d2 = d(p3, p4, p2), d3 = d(p1, p2, p3), d4 = d(p1, p2, p4);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

export function isSimple(pts) {
  const n = pts.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const a1 = pts[i], a2 = pts[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segsCross(a1, a2, pts[j], pts[(j + 1) % n])) return false;
    }
  }
  return true;
}

// ---- booleans (outer outline of the largest resulting piece) --------------------
function largestOuter(multi) {
  let best = null;
  let bestA = 0;
  for (const poly of multi) {
    const ring = poly[0].slice(0, -1); // polygon-clipping closes rings
    const a = area(ring);
    if (a > bestA) { bestA = a; best = ring; }
  }
  return best;
}
const asPoly = (pts) => [pts.concat([pts[0]])];

export function union(a, b) {
  return largestOuter(polygonClipping.union(asPoly(a), asPoly(b)));
}
export function difference(a, b) {
  return largestOuter(polygonClipping.difference(asPoly(a), asPoly(b)));
}
export function intersection(a, b) {
  return largestOuter(polygonClipping.intersection(asPoly(a), asPoly(b)));
}

export function ellipse(cx, cy, rx, ry, n = 48) {
  return Array.from({ length: n }, (_, i) => {
    const t = (i / n) * Math.PI * 2;
    return [cx + rx * Math.cos(t), cy + ry * Math.sin(t)];
  });
}

/** Big quad covering the side of line (p, angle) to its left. */
export function halfPlane([px, py], angle, size = 100) {
  const dx = Math.cos(angle), dy = Math.sin(angle);
  const nx = -dy, ny = dx;
  const a = [px - dx * size, py - dy * size];
  const b = [px + dx * size, py + dy * size];
  return [a, b, [b[0] + nx * size, b[1] + ny * size], [a[0] + nx * size, a[1] + ny * size]];
}

// ---- orientation ------------------------------------------------------------------
const wrapHalf = (a) => {
  // wrap to (-π/2, π/2]: an axis has no direction
  while (a <= -Math.PI / 2) a += Math.PI;
  while (a > Math.PI / 2) a -= Math.PI;
  return a;
};
const wrapQuarter = (a) => {
  // wrap to [-π/4, π/4): straight edges repeat every 90°
  while (a < -Math.PI / 4) a += Math.PI / 2;
  while (a >= Math.PI / 4) a -= Math.PI / 2;
  return a;
};

/** Main axis of a shape: angle from vertical (radians, + = leaning clockwise in y-down coords) and elongation. */
export function principalAxis(pts) {
  const ring = resample(pts, 128);
  let mx = 0, my = 0;
  for (const [x, y] of ring) { mx += x; my += y; }
  mx /= ring.length;
  my /= ring.length;
  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of ring) {
    const dx = x - mx, dy = y - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy); // major axis angle from +x
  const tr = sxx + syy;
  const det = sxx * syy - sxy * sxy;
  const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
  const l1 = tr / 2 + disc, l2 = Math.max(1e-12, tr / 2 - disc);
  return { fromVertical: wrapHalf(theta - Math.PI / 2), elong: Math.sqrt(l1 / l2) };
}

/** How the straight edges sit: dominant edge direction relative to the frame (radians in [-π/4, π/4)) and how much of the outline follows it (0–1). */
export function edgeAngle(pts) {
  const bins = new Float64Array(90);
  let total = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    const len = Math.hypot(x1 - x0, y1 - y0);
    if (!len) continue;
    const a = wrapQuarter(Math.atan2(y1 - y0, x1 - x0));
    bins[(Math.floor(((a + Math.PI / 4) / (Math.PI / 2)) * 90) + 90) % 90] += len;
    total += len;
  }
  if (!total) return { offset: 0, strength: 0 };
  let best = 0, bestV = -1;
  for (let i = 0; i < 90; i++) {
    const v = bins[(i + 89) % 90] + bins[i] + bins[(i + 1) % 90] + bins[(i + 2) % 90] + bins[(i + 88) % 90];
    if (v > bestV) { bestV = v; best = i; }
  }
  return { offset: ((best + 0.5) / 90) * (Math.PI / 2) - Math.PI / 4, strength: bestV / total };
}

export function rotate(pts, rad) {
  if (!rad) return pts;
  const [cx, cy] = centroid(pts);
  const c = Math.cos(rad), s = Math.sin(rad);
  return pts.map(([x, y]) => {
    const dx = x - cx, dy = y - cy;
    return [cx + dx * c - dy * s, cy + dx * s + dy * c];
  });
}

export { wrapHalf, wrapQuarter };

// ---- edge texture: smooth ↔ roughen -------------------------------------------------------
/** Resample a closed ring so no edge is longer than `step`, keeping every original corner. */
function densify(pts, step) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    const k = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step));
    for (let j = 0; j < k; j++) out.push([x0 + ((x1 - x0) * j) / k, y0 + ((y1 - y0) * j) / k]);
  }
  return out;
}
function relax(pts, f) {
  const n = pts.length;
  return pts.map(([x, y], i) => {
    const [ax, ay] = pts[(i - 1 + n) % n];
    const [bx, by] = pts[(i + 1) % n];
    return [x + f * ((ax + bx) / 2 - x), y + f * ((ay + by) / 2 - y)];
  });
}
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * amount −100…100: below 0 roughens the outline like a hand-torn or nibbled edge,
 * above 0 rounds it off. 0 returns the outline unchanged. `seed` keeps the roughness
 * pattern the same while the amount changes.
 */
export function edgeTexture(pts, amount, seed = 1) {
  if (!amount || pts.length < 3) return pts.slice();
  const b = bbox(pts);
  const size = Math.hypot(b.w, b.h) || 1;
  if (amount > 0) {
    // Gaussian blur along the outline (repeated neighbour averaging), then scale back up
    // about the centre so the piece keeps its area instead of shrinking
    const t = amount / 100;
    const step = size / 140;
    let cur = densify(pts, step);
    const sigma = (t * size * 0.11) / step; // blur width in samples
    const passes = Math.min(1500, Math.round(2 * sigma * sigma));
    for (let p = 0; p < passes; p++) cur = relax(cur, 0.5);
    const a0 = Math.abs(signedArea(pts));
    const a1 = Math.abs(signedArea(cur)) || a0;
    const k = Math.sqrt(a0 / a1);
    const cx = cur.reduce((sum, q) => sum + q[0], 0) / cur.length;
    const cy = cur.reduce((sum, q) => sum + q[1], 0) / cur.length;
    cur = cur.map(([x, y]) => [cx + (x - cx) * k, cy + (y - cy) * k]);
    return simplify(cur, size * 0.0008);
  }
  const r = -amount / 100;
  const cur = densify(pts, size / 90);
  const n = cur.length;
  const rand = seeded(seed);
  // two octaves of noise: broad wobble plus fine jag, lightly blurred so it reads as paper
  let noise = Array.from({ length: n }, () => rand() * 2 - 1);
  const broad = relax(relax(noise.map((v) => [v, 0]), 1), 1).map(([v]) => v * 1.6);
  noise = noise.map((v, i) => 0.55 * v + 0.45 * broad[i]);
  const amp = size * 0.035 * r;
  const ccw = signedArea(cur) > 0 ? 1 : -1;
  return cur.map(([x, y], i) => {
    const [ax, ay] = cur[(i - 1 + n) % n];
    const [bx, by] = cur[(i + 1) % n];
    const dx = bx - ax, dy = by - ay;
    const l = Math.hypot(dx, dy) || 1;
    const nx = (dy / l) * ccw, ny = (-dx / l) * ccw;
    const d = noise[i] * amp;
    return [x + nx * d, y + ny * d];
  });
}

// ---- rug edge crop (non-destructive: only applied when drawing or exporting) -----------------
/** The rug's outline for a design: its circle, or the frame for square/rect/no background. */
export function rugOutline(W, H, background) {
  if (background?.shape === 'circle') return ellipse(W / 2, H / 2, Math.min(W, H) / 2, Math.min(W, H) / 2, 160);
  return [[0, 0], [W, 0], [W, H], [0, H]];
}
/** Every piece of `pts` that lies inside `clip` (a piece can split in two at the edge). */
export function cropTo(pts, clip) {
  try {
    return polygonClipping.intersection(asPoly(pts), asPoly(clip)).map((poly) => poly[0].slice(0, -1)).filter((r) => r.length >= 3);
  } catch {
    return [pts];
  }
}
