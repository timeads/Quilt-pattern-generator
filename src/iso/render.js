// Isometric drawing of block models.
// Screen: x axis runs down-right, y axis down-left, z straight up; one block edge = 1 unit on screen.
import { blockMap, key, rotateBlocks } from './model.js';

const C = Math.cos(Math.PI / 6); // 0.866
export const project = (x, y, z) => [(x - y) * C, (x + y) * 0.5 - z];
const VIEW = [1, 1, 1]; // faces whose normal points this way are visible

// Local unit-block faces for a ramp rising toward +x (d = 0); rotated for other directions
const RAMP0 = (() => {
  const A = [0, 0, 0], B = [1, 0, 0], Cc = [1, 1, 0], D = [0, 1, 0], E = [1, 0, 1], F = [1, 1, 1];
  return [
    { v: [A, D, F, E], slope: true },
    { v: [B, Cc, F, E] },
    { v: [A, B, E] },
    { v: [D, Cc, F] },
  ];
})();

function rotLocal([u, v, w], d) {
  let x = u - 0.5, y = v - 0.5;
  for (let i = 0; i < d; i++) [x, y] = [-y, x];
  return [x + 0.5, y + 0.5, w];
}

function normalOf(vs, center) {
  const [a, b, c] = vs;
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const fc = vs.reduce((s, p) => [s[0] + p[0] / vs.length, s[1] + p[1] / vs.length, s[2] + p[2] / vs.length], [0, 0, 0]);
  if ((fc[0] - center[0]) * n[0] + (fc[1] - center[1]) * n[1] + (fc[2] - center[2]) * n[2] < 0) n = n.map((x) => -x);
  const l = Math.hypot(...n) || 1;
  return n.map((x) => x / l);
}

// Brightness by face direction: top lightest, right side mid, left side darkest
function light(n) {
  return 0.62 + 0.38 * Math.max(0, n[2]) + 0.2 * Math.max(0, n[0]) + 0.02 * Math.max(0, n[1]);
}

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.max(0, Math.min(255, Math.round(c * f))));
  return '#' + ch.map((c) => c.toString(16).padStart(2, '0')).join('');
}

export const STYLES = {
  line: { label: 'Line', stroke: '#1c1917' },
  shaded: { label: 'Shaded', stroke: '#1c1917' },
  color: { label: 'Colour', stroke: '#1c1917' },
};

// Cube faces that can be seen: +z (top), +x (right), +y (left). Each edge knows which in-plane neighbour would continue the face.
const CUBE_FACES = [
  { n: [0, 0, 1], v: (x, y, z) => [[x, y, z + 1], [x + 1, y, z + 1], [x + 1, y + 1, z + 1], [x, y + 1, z + 1]], e: [[0, -1, 0], [1, 0, 0], [0, 1, 0], [-1, 0, 0]] },
  { n: [1, 0, 0], v: (x, y, z) => [[x + 1, y, z], [x + 1, y + 1, z], [x + 1, y + 1, z + 1], [x + 1, y, z + 1]], e: [[0, 0, -1], [0, 1, 0], [0, 0, 1], [0, -1, 0]] },
  { n: [0, 1, 0], v: (x, y, z) => [[x, y + 1, z], [x + 1, y + 1, z], [x + 1, y + 1, z + 1], [x, y + 1, z + 1]], e: [[0, 0, -1], [1, 0, 0], [0, 0, 1], [-1, 0, 0]] },
];

/**
 * Faces to draw, back to front.
 * opts: { rot (view quarter turns), style: 'line'|'shaded'|'color', defaultColor }
 * Each face: { pts: [[X,Y]...], fill, edges: [[[X,Y],[X,Y]]...], block, n: [dx,dy,dz] (in view coords), cell: [x,y,z] (view coords) }
 */
export function isoFaces(blocks, { rot = 0, style = 'line', defaultColor = '#c8a050' } = {}) {
  const vb = rotateBlocks(blocks, rot).map((b, i) => ({ ...b, i: b.i ?? i }));
  const m = blockMap(vb);
  const isCube = (x, y, z) => m.get(key(x, y, z))?.k === 'cube';
  const order = [...vb].sort((a, b) => a.x + a.y + a.z - (b.x + b.y + b.z) || a.z - b.z || a.x - b.x);
  const faces = [];
  const fillFor = (b, n) => {
    const f = light(n);
    if (style === 'line') return '#ffffff';
    if (style === 'shaded') return shade('#d6d3d1', f * 1.05);
    return shade(b.c || defaultColor, f);
  };
  for (const b of order) {
    const { x, y, z } = b;
    if (b.k === 'cube') {
      for (const F of CUBE_FACES) {
        // hidden if a full cube sits against this face
        if (isCube(x + F.n[0], y + F.n[1], z + F.n[2])) continue;
        const vs = F.v(x, y, z);
        const p = vs.map((q) => project(...q));
        const edges = [];
        F.e.forEach(([ex, ey, ez], i) => {
          // skip the seam when the neighbour continues the same flat face
          const nx = x + ex, ny = y + ey, nz = z + ez;
          const continues = isCube(nx, ny, nz) && !isCube(nx + F.n[0], ny + F.n[1], nz + F.n[2]);
          if (!continues) edges.push([p[i], p[(i + 1) % 4]]);
        });
        faces.push({ pts: p, fill: fillFor(b, F.n), edges, block: b.i, n: F.n, cell: [x, y, z] });
      }
    } else {
      // the ramp's own centre of mass (the slope passes through the cube's centre, so that can't orient it)
      const center = (() => {
        const [u, v, w] = rotLocal([2 / 3, 0.5, 1 / 3], b.d || 0);
        return [x + u, y + v, z + w];
      })();
      for (const F of RAMP0) {
        const vs = F.v.map((q) => {
          const [u, v, w] = rotLocal(q, b.d || 0);
          return [x + u, y + v, z + w];
        });
        const n = normalOf(vs, center);
        if (n[0] * VIEW[0] + n[1] * VIEW[1] + n[2] * VIEW[2] <= 1e-6) continue;
        // a vertical wall face hidden by a full cube against it
        const ax = Math.round(n[0]), ay = Math.round(n[1]), az = Math.round(n[2]);
        if (!F.slope && Math.abs(n[0]) + Math.abs(n[1]) + Math.abs(n[2]) < 1.01 && isCube(x + ax, y + ay, z + az) && vs.length === 4) continue;
        const p = vs.map((q) => project(...q));
        const edges = p.map((pt, i) => [pt, p[(i + 1) % p.length]]);
        // the face direction used when building on it: slopes count as "on top"
        const dir = F.slope ? [0, 0, 1] : [ax, ay, az];
        faces.push({ pts: p, fill: fillFor(b, n), edges, block: b.i, n: dir, cell: [x, y, z] });
      }
    }
  }
  return faces;
}

export function facesBounds(faces) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const f of faces) for (const [x, y] of f.pts) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  if (!Number.isFinite(x0)) return { x: -1, y: -1, w: 2, h: 2 };
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

const f3 = (n) => Number(n.toFixed(3));
const ptsAttr = (pts) => pts.map(([x, y]) => `${f3(x)},${f3(y)}`).join(' ');

/** Isometric grid lines or dots covering a box (screen units). */
export function gridSvg(box, type, color = '#cbd5e1') {
  if (type === 'none') return '';
  const t = Math.tan(Math.PI / 6);
  const { x, y, w, h } = box;
  if (type === 'dots') {
    let s = '';
    // lattice points: X = (a - b)·C, Y = (a + b)/2
    const sMin = Math.floor(2 * y) - 2, sMax = Math.ceil(2 * (y + h)) + 2;
    for (let sum = sMin; sum <= sMax; sum++) {
      const dMin = Math.floor(x / C) - 2, dMax = Math.ceil((x + w) / C) + 2;
      for (let diff = dMin; diff <= dMax; diff++) {
        if ((sum + diff) % 2 !== 0) continue;
        const X = diff * C, Y = sum / 2;
        if (X < x || X > x + w || Y < y || Y > y + h) continue;
        s += `<circle cx="${f3(X)}" cy="${f3(Y)}" r="0.035"/>`;
      }
    }
    return `<g fill="${color}">${s}</g>`;
  }
  let d = '';
  for (let m = Math.floor(x / C); m <= Math.ceil((x + w) / C); m++) d += `M${f3(m * C)} ${f3(y)}V${f3(y + h)}`;
  const span = Math.ceil(w * t) + 2;
  for (let b = Math.floor(y - span); b <= Math.ceil(y + h + span); b++) {
    d += `M${f3(x)} ${f3(x * t + b)}L${f3(x + w)} ${f3((x + w) * t + b)}`;
    d += `M${f3(x)} ${f3(-x * t + b)}L${f3(x + w)} ${f3(-(x + w) * t + b)}`;
  }
  return `<path d="${d}" stroke="${color}" stroke-width="0.02" fill="none"/>`;
}

function facesMarkup(faces, strokeColor, sw) {
  return faces
    .map((f) => {
      const poly = `<polygon points="${ptsAttr(f.pts)}" fill="${f.fill}" stroke="${f.fill}" stroke-width="0.07" stroke-linejoin="round"/>`;
      const e = f.edges.length ? `<path d="${f.edges.map(([a, b]) => `M${f3(a[0])} ${f3(a[1])}L${f3(b[0])} ${f3(b[1])}`).join('')}" stroke="${strokeColor}" stroke-width="${sw}" stroke-linecap="round" fill="none"/>` : '';
      return poly + e;
    })
    .join('');
}

/**
 * A whole design as an SVG string.
 * design: { blocks, style: { mode, grid } }; opts: { widthIn, pad, defaultColor }
 */
export function isoSvg(design, { widthIn = null, pad = 0.6, defaultColor } = {}) {
  const st = design.style || {};
  const faces = isoFaces(design.blocks, { rot: st.rot || 0, style: st.mode || 'line', defaultColor });
  const b = facesBounds(faces);
  const box = { x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad };
  const size = widthIn ? `width="${widthIn}in" height="${f3((widthIn * box.h) / box.w)}in"` : 'width="100%" height="100%" preserveAspectRatio="xMidYMid meet"';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f3(box.x)} ${f3(box.y)} ${f3(box.w)} ${f3(box.h)}" ${size}><rect x="${f3(box.x)}" y="${f3(box.y)}" width="${f3(box.w)}" height="${f3(box.h)}" fill="#ffffff"/>${gridSvg(box, st.grid || 'none')}${facesMarkup(faces, STYLES[st.mode || 'line'].stroke, st.stroke || 0.045)}</svg>`;
}

/**
 * A worksheet of several designs on one grid, numbered like an exercise sheet.
 * designs: [{ blocks }], opts: { cols, mode, grid, numbers, widthIn }
 */
export function worksheetSvg(designs, { cols = 4, mode = 'line', grid = 'lines', numbers = true, widthIn = 8 } = {}) {
  const items = designs.map((d) => {
    const faces = isoFaces(d.blocks, { rot: d.style?.rot || 0, style: mode });
    return { faces, b: facesBounds(faces) };
  });
  const cellW = Math.ceil(Math.max(...items.map((i) => i.b.w)) / (2 * C) + 1) * 2 * C; // whole lattice steps
  const cellH = Math.ceil(Math.max(...items.map((i) => i.b.h)) + 1.5);
  const rows = Math.ceil(items.length / cols);
  const box = { x: -0.5, y: -0.5, w: cols * cellW + 1, h: rows * cellH + 1 };
  let body = '';
  items.forEach((it, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    // move by whole lattice steps so the drawing stays on the grid
    const tx = Math.round((col * cellW + (cellW - it.b.w) / 2 - it.b.x) / (2 * C)) * 2 * C;
    const ty = Math.round(row * cellH + 1 + (cellH - 1 - it.b.h) / 2 - it.b.y);
    body += `<g transform="translate(${f3(tx)} ${f3(ty)})">${facesMarkup(it.faces, '#1c1917', 0.045)}</g>`;
    if (numbers) body += `<text x="${f3(col * cellW + 0.1)}" y="${f3(row * cellH + 0.75)}" font-family="sans-serif" font-size="0.6" font-weight="700" fill="#1c1917">${i + 1}</text>`;
  });
  const heightIn = f3((widthIn * box.h) / box.w);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f3(box.x)} ${f3(box.y)} ${f3(box.w)} ${f3(box.h)}" width="${widthIn}in" height="${heightIn}in"><rect x="${f3(box.x)}" y="${f3(box.y)}" width="${f3(box.w)}" height="${f3(box.h)}" fill="#ffffff"/>${gridSvg(box, grid)}${body}</svg>`;
}
