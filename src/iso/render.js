// Isometric drawing of block-and-shape models.
// Screen: x axis runs down-right, y axis down-left, z straight up; one block edge = 1 unit on screen.
import { blockMap, key, rotateBlocks } from './model.js';
import { shapeFaces } from './shapes.js';

const C = Math.cos(Math.PI / 6); // 0.866
export const project = (x, y, z) => [(x - y) * C, (x + y) * 0.5 - z];
const VIEW = [1, 1, 1]; // faces whose normal points this way are visible
const SHARP = Math.cos((22 * Math.PI) / 180); // outline creases sharper than this
// Shapes that can't hide any of their own outline: draw all their fills, then their lines on top.
// (Curved surfaces are thin strips; at the silhouette a strip can be drawn over its neighbour's outline.)
const CONVEX = new Set(['cylinder', 'cone', 'dome', 'sphere', 'halfcyl', 'quarter', 'pyramid']);

// Local unit-block faces for a ramp rising toward +x (d = 0); rotated for other directions
const RAMP0 = (() => {
  const A = [0, 0, 0], B = [1, 0, 0], Cc = [1, 1, 0], D = [0, 1, 0], E = [1, 0, 1], F = [1, 1, 1];
  return [{ v: [A, D, F, E], slope: true }, { v: [B, Cc, F, E] }, { v: [A, B, E] }, { v: [D, Cc, F] }];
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

// Brightness by face direction: top lightest, right side mid, left side darkest (curved faces in between)
function light(n) {
  return 0.62 + 0.38 * Math.max(0, n[2]) + 0.2 * Math.max(0, n[0]) + 0.02 * Math.max(0, n[1]);
}

function shade(hex, f) {
  const n = parseInt((hex || '#c8a050').slice(1), 16);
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

const rotV = ([x, y, z], k) => {
  for (let i = 0; i < k; i++) [x, y] = [-y, x];
  return [x, y, z];
};
const centroid3 = (vs) => vs.reduce((s, p) => [s[0] + p[0] / vs.length, s[1] + p[1] / vs.length, s[2] + p[2] / vs.length], [0, 0, 0]);
const ekey = (a, b) => {
  const f = (p) => p.map((c) => Math.round(c * 1000)).join(',');
  const ka = f(a), kb = f(b);
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
};

/**
 * Faces to draw, back to front, for a model { blocks, shapes }.
 * opts: { rot (view quarter turns), style: 'line'|'shaded'|'color', defaultColor }
 * Each face: { pts, holes?, fill, edges: [[a,b]...] (outlines), seams: [[a,b]...] (hidden joins to cover),
 *   depth, and for blocks { block, n, cell } (view coords) or for shapes { shape, place } (world cell to build on).
 */
export function isoFaces(model, { rot = 0, style = 'line', defaultColor = '#c8a050' } = {}) {
  const blocks = Array.isArray(model) ? model : model.blocks || [];
  const shapes = Array.isArray(model) ? [] : model.shapes || [];
  const k = ((rot % 4) + 4) % 4;
  const vb = rotateBlocks(blocks, k)
    .map((b, i) => ({ ...b, i: b.i ?? i }))
    .sort((a, b) => a.x + a.y + a.z - (b.x + b.y + b.z) || a.z - b.z || a.x - b.x);
  const m = blockMap(vb);
  const isCube = (x, y, z) => m.get(key(x, y, z))?.k === 'cube';
  const faces = [];
  const fillFor = (color, n) => {
    const f = light(n);
    if (style === 'line') return '#ffffff';
    if (style === 'shaded') return shade('#d6d3d1', f * 1.05);
    return shade(color || defaultColor, f);
  };

  // ---- blocks
  for (const b of vb) {
    const { x, y, z } = b;
    if (b.k === 'cube') {
      for (const F of CUBE_FACES) {
        if (isCube(x + F.n[0], y + F.n[1], z + F.n[2])) continue;
        const vs = F.v(x, y, z);
        const p = vs.map((q) => project(...q));
        const edges = [], seams = [];
        F.e.forEach(([ex, ey, ez], i) => {
          const nx = x + ex, ny = y + ey, nz = z + ez;
          const continues = isCube(nx, ny, nz) && !isCube(nx + F.n[0], ny + F.n[1], nz + F.n[2]);
          (continues ? seams : edges).push([p[i], p[(i + 1) % 4]]);
        });
        const c3 = centroid3(vs);
        faces.push({ pts: p, fill: fillFor(b.c, F.n), edges, seams, block: b.i, n: F.n, cell: [x, y, z], depth: c3[0] + c3[1] + c3[2], order: 0 });
      }
    } else {
      const [cu, cv, cw] = rotLocal([2 / 3, 0.5, 1 / 3], b.d || 0);
      const center = [x + cu, y + cv, z + cw];
      for (const F of RAMP0) {
        const vs = F.v.map((q) => {
          const [u, v, w] = rotLocal(q, b.d || 0);
          return [x + u, y + v, z + w];
        });
        const n = normalOf(vs, center);
        if (n[0] * VIEW[0] + n[1] * VIEW[1] + n[2] * VIEW[2] <= 1e-6) continue;
        const ax = Math.round(n[0]), ay = Math.round(n[1]), az = Math.round(n[2]);
        if (!F.slope && Math.abs(n[0]) + Math.abs(n[1]) + Math.abs(n[2]) < 1.01 && isCube(x + ax, y + ay, z + az) && vs.length === 4) continue;
        const p = vs.map((q) => project(...q));
        const c3 = centroid3(vs);
        faces.push({
          pts: p, fill: fillFor(b.c, n), edges: p.map((pt, i) => [pt, p[(i + 1) % p.length]]), seams: [],
          block: b.i, n: F.slope ? [0, 0, 1] : [ax, ay, az], cell: [x, y, z], depth: c3[0] + c3[1] + c3[2], order: 0,
        });
      }
    }
  }

  // ---- shapes (built in world space, then turned with the view)
  shapes.forEach((s, si) => {
    const mesh = shapeFaces(s).map((f) => ({
      ...f,
      wv: f.v, // world vertices (for placing blocks on it)
      wn: f.n,
      v: f.v.map((p) => rotV(p, k)),
      holes: f.holes?.map((h) => h.map((p) => rotV(p, k))),
      n: rotV(f.n, k),
    }));
    mesh.forEach((f) => { f.vis = f.n[0] + f.n[1] + f.n[2] > 1e-6; });
    // which faces share each edge (to find creases and outlines)
    const edgeMap = new Map();
    const ringsOf = (f) => [f.v, ...(f.holes || [])];
    mesh.forEach((f, fi) => ringsOf(f).forEach((ring) => ring.forEach((p, i) => {
      const kk = ekey(p, ring[(i + 1) % ring.length]);
      if (!edgeMap.has(kk)) edgeMap.set(kk, []);
      edgeMap.get(kk).push(fi);
    })));
    const deferAll = CONVEX.has(s.t);
    const lines = { edges: [], seams: [] };
    let maxDepth = -Infinity;
    mesh.forEach((f, fi) => {
      if (!f.vis) return;
      const edges = [], seams = [];
      ringsOf(f).forEach((ring) => ring.forEach((p, i) => {
        const q = ring[(i + 1) % ring.length];
        const others = (edgeMap.get(ekey(p, q)) || []).filter((o) => o !== fi);
        const smooth = others.length > 0 && others.every((o) => mesh[o].vis && f.n[0] * mesh[o].n[0] + f.n[1] * mesh[o].n[1] + f.n[2] * mesh[o].n[2] > SHARP);
        (smooth ? seams : edges).push([project(...p), project(...q)]);
      }));
      const c3 = centroid3(f.v);
      const wc = centroid3(f.wv);
      const place = [Math.floor(wc[0] + f.wn[0] * 0.5), Math.floor(wc[1] + f.wn[1] * 0.5), Math.max(0, Math.floor(wc[2] + f.wn[2] * 0.5))];
      const fill = fillFor(s.c, f.n);
      const depth = c3[0] + c3[1] + c3[2];
      const defer = deferAll || (s.t === 'tube' && f.wall === 'outer');
      if (defer) {
        lines.edges.push(...edges);
        lines.seams.push(...seams.map((sg) => [...sg, fill]));
        maxDepth = Math.max(maxDepth, depth);
      }
      faces.push({
        pts: f.v.map((p) => project(...p)),
        holes: f.holes?.map((h) => h.map((p) => project(...p))),
        fill, edges: defer ? [] : edges, seams: defer ? [] : seams, shape: si, place, depth, order: 1,
      });
    });
    // this shape's outline and seam covers, drawn just after its last face
    if (lines.edges.length || lines.seams.length) {
      faces.push({ lines: true, pts: [], edges: lines.edges, seamList: lines.seams, seams: [], shape: si, depth: maxDepth + 1e-4, order: 2 });
    }
  });

  // Anything resting on top of something else is drawn after the parts beneath it
  // (otherwise a pyramid on a slab can look sunk in: the slab's front tiles are "nearer" than its faces).
  if (shapes.length) {
    const objs = new Map(); // key -> { box, faces }
    const keyOf = (f) => (f.shape != null ? `s${f.shape}` : `b${f.block}`);
    for (const f of faces) {
      const kk = keyOf(f);
      if (!objs.has(kk)) objs.set(kk, { faces: [], isShape: f.shape != null, idx: f.shape ?? f.block });
      objs.get(kk).faces.push(f);
    }
    const boxOf = (o) => {
      if (o.isShape) {
        const sh = shapes[o.idx];
        const corners = [[sh.x, sh.y], [sh.x + sh.w, sh.y], [sh.x, sh.y + sh.d], [sh.x + sh.w, sh.y + sh.d]].map(([x, y]) => rotV([x, y, 0], k));
        return { x0: Math.min(...corners.map((c) => c[0])), x1: Math.max(...corners.map((c) => c[0])), y0: Math.min(...corners.map((c) => c[1])), y1: Math.max(...corners.map((c) => c[1])), z0: sh.z, z1: sh.z + sh.h };
      }
      const b = vb.find((q) => q.i === o.idx);
      return { x0: b.x, x1: b.x + 1, y0: b.y, y1: b.y + 1, z0: b.z, z1: b.z + 1 };
    };
    const list = [...objs.values()].map((o) => ({ ...o, box: boxOf(o) }));
    list.sort((a, b) => a.box.z0 - b.box.z0);
    const maxDepth = (o) => Math.max(...o.faces.map((f) => f.depth));
    for (const a of list) {
      let need = -Infinity;
      for (const b of list) {
        if (a === b || (!a.isShape && !b.isShape)) continue; // block-on-block is already right
        const on = a.box.z0 >= b.box.z1 - 1e-6 &&
          Math.min(a.box.x1, b.box.x1) - Math.max(a.box.x0, b.box.x0) > 1e-6 &&
          Math.min(a.box.y1, b.box.y1) - Math.max(a.box.y0, b.box.y0) > 1e-6;
        if (on) need = Math.max(need, maxDepth(b) + 1e-3);
      }
      const min = Math.min(...a.faces.map((f) => f.depth));
      if (need > min) for (const f of a.faces) f.depth += need - min;
    }
  }

  faces.sort((a, b) => a.depth - b.depth || a.order - b.order);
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
const ringD = (pts) => `M${pts.map(([x, y]) => `${f3(x)} ${f3(y)}`).join('L')}Z`;

/** SVG path data for a face: fill (with holes), seam covers and outlines. */
const pk = (p) => `${Math.round(p[0] * 500)},${Math.round(p[1] * 500)}`;

// Seam covers hide hairline gaps between faces that continue each other. Where a seam meets an
// outline it stops short, so it never eats into the line (that's what left gaps at corners).
function seamPath(segs, edges) {
  const ends = new Set();
  for (const [a, b] of edges) { ends.add(pk(a)); ends.add(pk(b)); }
  return segs
    .map(([a, b]) => {
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) return '';
      const cut = Math.min(0.03, len / 3);
      const ux = (dx / len) * cut, uy = (dy / len) * cut;
      const s0 = ends.has(pk(a)) ? [a[0] + ux, a[1] + uy] : a;
      const s1 = ends.has(pk(b)) ? [b[0] - ux, b[1] - uy] : b;
      return `M${f3(s0[0])} ${f3(s0[1])}L${f3(s1[0])} ${f3(s1[1])}`;
    })
    .join('');
}

export function faceD(f) {
  const fillD = f.lines ? '' : ringD(f.pts) + (f.holes || []).map(ringD).join('');
  const seamD = seamPath(f.seams, f.edges);
  // line-only entries carry seams of several colours
  const seamsByFill = {};
  if (f.seamList) {
    const byFill = new Map();
    for (const [a, b, fill] of f.seamList) {
      if (!byFill.has(fill)) byFill.set(fill, []);
      byFill.get(fill).push([a, b]);
    }
    for (const [fill, segs] of byFill) seamsByFill[fill] = seamPath(segs, f.edges);
  }
  // Outline: join consecutive segments into one path so corners get a proper join
  let edgeD = '';
  let last = null;
  for (const [a, b] of f.edges) {
    if (last && Math.abs(last[0] - a[0]) < 1e-6 && Math.abs(last[1] - a[1]) < 1e-6) edgeD += `L${f3(b[0])} ${f3(b[1])}`;
    else edgeD += `M${f3(a[0])} ${f3(a[1])}L${f3(b[0])} ${f3(b[1])}`;
    last = b;
  }
  return { fillD, seamD, edgeD, seamsByFill };
}

/** Isometric grid lines or dots covering a box (screen units). */
export function gridSvg(box, type, color = '#cbd5e1') {
  if (type === 'none') return '';
  const t = Math.tan(Math.PI / 6);
  const { x, y, w, h } = box;
  if (type === 'dots') {
    let s = '';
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

export const SEAM_W = 0.07;
export const LINE_W = 0.045;

function facesMarkup(faces, strokeColor, sw) {
  return faces
    .map((f) => {
      const { fillD, seamD, edgeD, seamsByFill } = faceD(f);
      return (fillD ? `<path d="${fillD}" fill="${f.fill}" fill-rule="evenodd"/>` : '') +
        (seamD ? `<path d="${seamD}" stroke="${f.fill}" stroke-width="${SEAM_W}" stroke-linecap="butt" fill="none"/>` : '') +
        Object.entries(seamsByFill).map(([fill, d]) => (d ? `<path d="${d}" stroke="${fill}" stroke-width="${SEAM_W}" stroke-linecap="butt" fill="none"/>` : '')).join('') +
        (edgeD ? `<path d="${edgeD}" stroke="${strokeColor}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" fill="none"/>` : '');
    })
    .join('');
}

const modelOf = (design) => ({ blocks: design.blocks || [], shapes: design.shapes || [] });

/**
 * A whole design as an SVG string.
 * design: { blocks, shapes, style: { mode, grid, rot } }; opts: { widthIn, pad, defaultColor }
 */
export function isoSvg(design, { widthIn = null, pad = 0.6, defaultColor, bare = false } = {}) {
  const st = design.style || {};
  const faces = isoFaces(modelOf(design), { rot: st.rot || 0, style: st.mode || 'line', defaultColor });
  const b = facesBounds(faces);
  const box = { x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad };
  const size = widthIn ? `width="${widthIn}in" height="${f3((widthIn * box.h) / box.w)}in"` : 'width="100%" height="100%" preserveAspectRatio="xMidYMid meet"';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f3(box.x)} ${f3(box.y)} ${f3(box.w)} ${f3(box.h)}" ${size}>${bare ? '' : `<rect x="${f3(box.x)}" y="${f3(box.y)}" width="${f3(box.w)}" height="${f3(box.h)}" fill="#ffffff"/>${gridSvg(box, st.grid || 'none')}`}${facesMarkup(faces, STYLES[st.mode || 'line'].stroke, st.stroke || LINE_W)}</svg>`;
}

/**
 * A worksheet of several designs on one grid, numbered like an exercise sheet.
 * designs: [{ blocks, shapes }], opts: { cols, mode, grid, numbers, widthIn }
 */
export function worksheetSvg(designs, { cols = 4, mode = 'line', grid = 'lines', numbers = true, widthIn = 8 } = {}) {
  const items = designs.map((d) => {
    const faces = isoFaces(modelOf(d), { rot: d.style?.rot || 0, style: mode });
    return { faces, b: facesBounds(faces) };
  });
  const cellW = Math.ceil(Math.max(...items.map((i) => i.b.w)) / (2 * C) + 1) * 2 * C;
  const cellH = Math.ceil(Math.max(...items.map((i) => i.b.h)) + 1.5);
  const rows = Math.ceil(items.length / cols);
  const box = { x: -0.5, y: -0.5, w: cols * cellW + 1, h: rows * cellH + 1 };
  let body = '';
  items.forEach((it, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    const tx = Math.round((col * cellW + (cellW - it.b.w) / 2 - it.b.x) / (2 * C)) * 2 * C;
    const ty = Math.round(row * cellH + 1 + (cellH - 1 - it.b.h) / 2 - it.b.y);
    body += `<g transform="translate(${f3(tx)} ${f3(ty)})">${facesMarkup(it.faces, '#1c1917', LINE_W)}</g>`;
    if (numbers) body += `<text x="${f3(col * cellW + 0.1)}" y="${f3(row * cellH + 0.75)}" font-family="sans-serif" font-size="0.6" font-weight="700" fill="#1c1917">${i + 1}</text>`;
  });
  const heightIn = f3((widthIn * box.h) / box.w);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f3(box.x)} ${f3(box.y)} ${f3(box.w)} ${f3(box.h)}" width="${widthIn}in" height="${heightIn}in"><rect x="${f3(box.x)}" y="${f3(box.y)}" width="${f3(box.w)}" height="${f3(box.h)}" fill="#ffffff"/>${gridSvg(box, grid)}${body}</svg>`;
}
