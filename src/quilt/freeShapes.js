// Free shapes for the block creator: a library of outlines, plus converters that bring in
// paper-cut and isometric designs. Everything is in 0…1 block coordinates; colours are roles.
import { isoFaces } from '../iso/render.js';

const arc = (cx, cy, rx, ry, a0, a1, n) => Array.from({ length: n + 1 }, (_, i) => {
  const t = a0 + ((a1 - a0) * i) / n;
  return [cx + rx * Math.cos(t), cy + ry * Math.sin(t)];
});
const PI = Math.PI;

/** id → { label, parts: [{ pts, slot }] } in a 0…1 box. slot 0 takes the chosen colour, 1 the background. */
export const FREE_SHAPES = {
  circle: { label: 'Circle', parts: [{ pts: arc(0.5, 0.5, 0.5, 0.5, 0, 2 * PI, 72).slice(0, -1) }] },
  half: { label: 'Half circle', parts: [{ pts: [...arc(0.5, 1, 0.5, 0.5, PI, 2 * PI, 48)] }] },
  quarter: { label: 'Quarter circle', parts: [{ pts: [[0, 1], ...arc(0, 1, 1, 1, -PI / 2, 0, 40)] }] },
  ring: { label: 'Ring', parts: [{ pts: arc(0.5, 0.5, 0.5, 0.5, 0, 2 * PI, 72).slice(0, -1) }, { pts: arc(0.5, 0.5, 0.28, 0.28, 0, 2 * PI, 60).slice(0, -1), slot: 1 }] },
  arch: { label: 'Arch', parts: [{ pts: [[0, 1], [0, 0.5], ...arc(0.5, 0.5, 0.5, 0.5, PI, 2 * PI, 40), [1, 0.5], [1, 1]] }] },
  leaf: { label: 'Leaf', parts: [{ pts: [...arc(0.5, 1.2, 0.72, 1.0, -PI * 0.88, -PI * 0.12, 30), ...arc(0.5, -0.2, 0.72, 1.0, PI * 0.12, PI * 0.88, 30)] }] },
  triangle: { label: 'Triangle', parts: [{ pts: [[0.5, 0], [1, 1], [0, 1]] }] },
  corner: { label: 'Right triangle', parts: [{ pts: [[0, 0], [1, 1], [0, 1]] }] },
  diamond: { label: 'Diamond', parts: [{ pts: [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]] }] },
  square: { label: 'Square', parts: [{ pts: [[0, 0], [1, 0], [1, 1], [0, 1]] }] },
  hexagon: { label: 'Hexagon', parts: [{ pts: Array.from({ length: 6 }, (_, i) => [0.5 + 0.5 * Math.cos((i * PI) / 3), 0.5 + 0.5 * Math.sin((i * PI) / 3)]) }] },
  star: { label: 'Star', parts: [{ pts: Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? 0.2 : 0.5; const t = -PI / 2 + (i * PI) / 5; return [0.5 + r * Math.cos(t), 0.53 + r * Math.sin(t)]; }) }] },
  sparkle: { label: 'Four-point star', parts: [{ pts: Array.from({ length: 8 }, (_, i) => { const r = i % 2 ? 0.14 : 0.5; const t = -PI / 2 + (i * PI) / 4; return [0.5 + r * Math.cos(t), 0.5 + r * Math.sin(t)]; }) }] },
  heart: { label: 'Heart', parts: [{ pts: Array.from({ length: 64 }, (_, i) => { const t = (i / 64) * 2 * PI; const x = 16 * Math.sin(t) ** 3; const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t); return [0.5 + x / 34, 0.47 - y / 34]; }) }] },
  wave: { label: 'Wave band', parts: [{ pts: [...Array.from({ length: 33 }, (_, i) => [i / 32, 0.38 + 0.12 * Math.sin((i / 32) * 2 * PI)]), ...Array.from({ length: 33 }, (_, i) => [1 - i / 32, 0.62 + 0.12 * Math.sin(((32 - i) / 32) * 2 * PI)])] }] },
};

export const bounds = (pts) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
};

/** Scale parts (any units) to fit centred in a box of size `size` (0…1) at the block centre. */
export function fitParts(parts, size = 0.6) {
  const b = bounds(parts.flatMap((p) => p.pts));
  const k = size / Math.max(b.w, b.h, 1e-6);
  const ox = 0.5 - (b.w * k) / 2, oy = 0.5 - (b.h * k) / 2;
  return parts.map((p) => ({ ...p, pts: p.pts.map(([x, y]) => [ox + (x - b.x) * k, oy + (y - b.y) * k]) }));
}

const lum = (hex) => {
  const v = (hex || '#888').replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/**
 * Give imported colours palette roles by lightness rank (darkest colour → darkest role, and so
 * on), so contrast survives whatever palette the quilt uses.
 */
export function rolesForColours(hexes, roles) {
  const distinct = [...new Set(hexes.map((h) => (h || '').toLowerCase()))].sort((a, b) => lum(a) - lum(b));
  const byL = Object.keys(roles).sort((a, b) => lum(roles[a]) - lum(roles[b]));
  const map = {};
  distinct.forEach((h, i) => {
    map[h] = byL[distinct.length === 1 ? Math.floor(byL.length / 2) : Math.round((i * (byL.length - 1)) / (distinct.length - 1))];
  });
  return (hex) => map[(hex || '').toLowerCase()];
}

/** A paper-cut design: its background shape and pieces. */
export function partsFromCutDesign(spec, roles) {
  const parts = [];
  const { W, H, background } = spec;
  if (background?.shape === 'circle') parts.push({ pts: arc(W / 2, H / 2, Math.min(W, H) / 2, Math.min(W, H) / 2, 0, 2 * PI, 72).slice(0, -1), hex: background.color });
  else if (background && background.shape !== 'none') parts.push({ pts: [[0, 0], [W, 0], [W, H], [0, H]], hex: background.color });
  for (const l of spec.layers || []) parts.push({ pts: l.pts, hex: l.color });
  const role = rolesForColours(parts.map((p) => p.hex), roles);
  return fitParts(parts.map((p) => ({ pts: p.pts, role: role(p.hex) })), 0.8);
}

/** A single cut from the paper-cut collection. */
export function partsFromCut(cut, roles) {
  return fitParts([{ pts: cut.pts, role: rolesForColours([cut.color], roles)(cut.color) }], 0.7);
}

/** An isometric design as flat faces (colour style, so each face keeps its light/shade). */
export function partsFromIso(spec, roles) {
  const faces = isoFaces({ blocks: spec.blocks || [], shapes: spec.shapes || [] }, { rot: spec.style?.rot || 0, style: 'color', defaultColor: '#c8a050' })
    .filter((f) => !f.lines && f.pts?.length >= 3);
  if (!faces.length) return [];
  const role = rolesForColours(faces.map((f) => f.fill), roles);
  return fitParts(faces.map((f) => ({ pts: f.pts, role: role(f.fill) })), 0.8);
}
