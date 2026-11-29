import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase, mergeLibraries, fetchRemote, pushRows } from './cloud.js';
import CutsApp from './cuts/CutsApp.jsx';
import Gallery from './Gallery.jsx';
import IsoApp from './iso/IsoApp.jsx';
import { useSyncedCollection } from './useSyncedCollection.js';
import {
  BookOpen,
  CheckCircle2,
  AlertTriangle,
  Download,
  FlipHorizontal2,
  GitBranch,
  Grid,
  Layers,
  Shuffle,
  Sliders,
  Sparkles,
  Save,
  Trash2,
  Scissors,
  Images,
  Box,
  Cloud,
  CloudOff,
  LogOut,
  RefreshCw,
  X,
  ImagePlus,
  Plus,
  PenSquare,
} from 'lucide-react';
import { round, closeRing, sampleArc, transformUnitPoint, mkPoly, UNITS } from './quilt/units.js';
import BlockImport from './quilt/BlockImport.jsx';
import BlockCreator from './quilt/BlockCreator.jsx';
import RugApp from './rug/RugApp.jsx';
import { blockSvg, treeRects, treeSvg, varyTree, traceSvg, varyTrace } from './quilt/analyze.js';

// ============================================================================
// 1. DETERMINISTIC RNG (FNV-1a + mulberry32 — zero Math.random anywhere)
// ============================================================================
function hashSeed(str) {
  let h = 0x811c9dc5;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function createRng(seed) {
  const base = typeof seed === 'number' ? seed >>> 0 : hashSeed(seed);
  let state = base || 0x6d2b79f5;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    float: (min, max) => min + next() * (max - min),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p,
    fork: (label) => createRng(`${base}:${label}`),
  };
}

// ============================================================================
// 2. PLANAR GEOMETRY IR & CLIPPING HELPERS (in rug inches)
// ============================================================================


function ringArea(ring) {
  if (!ring || ring.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    sum += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  }
  return Math.abs(sum) / 2;
}

function ringPerimeter(ring) {
  if (!ring || ring.length < 2) return 0;
  let len = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    len += Math.hypot(ring[i + 1][0] - ring[i][0], ring[i + 1][1] - ring[i][1]);
  }
  return len;
}

function shapeArea(shape) {
  if (!shape.rings.length) return 0;
  let a = ringArea(shape.rings[0]);
  for (let i = 1; i < shape.rings.length; i++) a -= ringArea(shape.rings[i]);
  return Math.max(0, a);
}

function hydraulicWidth(shape) {
  const p = shape.rings.reduce((acc, r) => acc + ringPerimeter(r), 0);
  if (p < 1e-6) return 0;
  return (2 * shapeArea(shape)) / p;
}

function ringCentroid(ring) {
  // Area-weighted centroid; falls back to the vertex average for degenerate rings
  let a2 = 0;
  let ax = 0;
  let ay = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x0, y0] = ring[i];
    const [x1, y1] = ring[i + 1];
    const cross = x0 * y1 - x1 * y0;
    a2 += cross;
    ax += (x0 + x1) * cross;
    ay += (y0 + y1) * cross;
  }
  if (Math.abs(a2) > 1e-9) return [round(ax / (3 * a2), 3), round(ay / (3 * a2), 3)];
  const n = Math.max(1, ring.length - 1);
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i++) {
    sx += ring[i][0];
    sy += ring[i][1];
  }
  return [round(sx / n, 3), round(sy / n, 3)];
}

function pointInRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length - 1; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}



function mapRingToRect(ring, x, y, w, h) {
  return closeRing(ring.map(([ux, uy]) => [x + ux * w, y + uy * h]));
}

// Sutherland-Hodgman convex polygon clipping (handles rect, oval, round, Voronoi half-planes)
function clipPolygonHalfPlane(pts, ax, ay, bx, by) {
  if (!pts || pts.length < 3) return [];
  const open =
    pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]
      ? pts.slice(0, -1)
      : pts;
  const isInside = (p) => (bx - ax) * (p[1] - ay) - (by - ay) * (p[0] - ax) >= -1e-7;
  const intersect = (p1, p2) => {
    const dx1 = bx - ax;
    const dy1 = by - ay;
    const dx2 = p2[0] - p1[0];
    const dy2 = p2[1] - p1[1];
    const denom = dx1 * dy2 - dy1 * dx2;
    if (Math.abs(denom) < 1e-9) return p2;
    const t = ((p1[0] - ax) * dy1 - (p1[1] - ay) * dx1) / denom;
    return [p1[0] + t * dx2, p1[1] + t * dy2];
  };
  const out = [];
  for (let i = 0; i < open.length; i++) {
    const cur = open[i];
    const prev = open[(i + open.length - 1) % open.length];
    const curIn = isInside(cur);
    const prevIn = isInside(prev);
    if (curIn) {
      if (!prevIn) out.push(intersect(prev, cur));
      out.push(cur);
    } else if (prevIn) {
      out.push(intersect(prev, cur));
    }
  }
  return out.length >= 3 ? closeRing(out) : [];
}

function clipRingToConvexPolygon(subject, clipPoly) {
  let out = subject;
  for (let i = 0; i < clipPoly.length - 1; i++) {
    const [ax, ay] = clipPoly[i];
    const [bx, by] = clipPoly[i + 1];
    out = clipPolygonHalfPlane(out, ax, ay, bx, by);
    if (out.length < 4) return [];
  }
  return out;
}

const isRectRug = (shape) => shape === 'rect' || shape === 'runner';

function buildRugOutline(w, h, shape, inset = 0) {
  if (isRectRug(shape)) {
    return closeRing([[0, 0], [w, 0], [w, h], [0, h]]);
  }
  const rx = w / 2 - inset;
  const ry = (shape === 'round' ? Math.min(w, h) / 2 : h / 2) - inset;
  return closeRing(sampleArc(w / 2, h / 2, Math.max(1, rx), Math.max(1, ry), 0, Math.PI * 2, 72));
}

// On round and oval rugs the field sits inside the border band (inset); border pieces use the full outline.
function clipShapesToRug(shapes, w, h, shape, inset = 0) {
  const outline = buildRugOutline(w, h, shape);
  const inner = inset > 0 && !isRectRug(shape) ? buildRugOutline(w, h, shape, inset) : outline;
  const out = [];
  let seq = 0;
  for (const s of shapes) {
    const clipped = clipRingToConvexPolygon(s.rings[0], s.border ? outline : inner);
    if (clipped.length >= 4 && ringArea(clipped) > 0.05) {
      out.push({ id: `${s.id}_c${seq++}`, role: s.role, rings: [clipped], ...(s.border ? { border: true } : {}) });
    }
  }
  return out;
}

/** What actually shows: later shapes are drawn over earlier ones, so sample the rug and credit the topmost piece. */
function visibleAreas(shapes, W, H) {
  const step = Math.max(0.2, Math.sqrt((W * H) / 40000));
  const boxes = shapes.map((s) => {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const [x, y] of s.rings[0]) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    return [x0, y0, x1, y1];
  });
  const areas = {};
  const cell = step * step;
  for (let y = step / 2; y < H; y += step) {
    for (let x = step / 2; x < W; x += step) {
      for (let i = shapes.length - 1; i >= 0; i--) {
        const b = boxes[i];
        if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue;
        if (!pointInRing(x, y, shapes[i].rings[0])) continue;
        areas[shapes[i].role] = (areas[shapes[i].role] || 0) + cell;
        break;
      }
    }
  }
  return areas;
}

// ============================================================================
// 3. DATA: 16 UNITS, 14 TRADITIONAL BLOCKS, PALETTES, CATALOG WORDS
// ============================================================================


const ALL_UNIT_IDS = Object.keys(UNITS);

const TRADITIONAL_BLOCKS = {
  'procedural': { name: 'Procedural Grammar (Seeded)', grid: 3, symmetry: 'D4', pattern: null },
  'olympia': {
    name: 'Olympia (1894 Clipping)',
    grid: 3,
    symmetry: 'D4',
    pattern: [
      ['hst', 0, ['dark', 'light']], ['square', 0, ['medium']], ['hst', 90, ['dark', 'light']],
      ['square', 0, ['medium']], ['square', 0, ['light']], ['square', 0, ['medium']],
      ['hst', 270, ['dark', 'light']], ['square', 0, ['medium']], ['hst', 180, ['dark', 'light']],
    ],
  },
  'uncle-sams-favorite': {
    name: "Uncle Sam's Favorite (1894)",
    grid: 3,
    symmetry: 'D4',
    pattern: [
      ['hst', 0, ['dark', 'light']], ['square', 0, ['medium']], ['hst', 90, ['dark', 'light']],
      ['square', 0, ['medium']], ['square', 0, ['medium']], ['square', 0, ['medium']],
      ['hst', 270, ['dark', 'light']], ['square', 0, ['medium']], ['hst', 180, ['dark', 'light']],
    ],
  },
  'shoofly': {
    name: 'Shoofly (3×3)',
    grid: 3,
    symmetry: 'D4',
    pattern: [
      ['hst', 0, ['dark', 'light']], ['square', 0, ['light']], ['hst', 90, ['dark', 'light']],
      ['square', 0, ['light']], ['square', 0, ['dark']], ['square', 0, ['light']],
      ['hst', 270, ['dark', 'light']], ['square', 0, ['light']], ['hst', 180, ['dark', 'light']],
    ],
  },
  'churn-dash': {
    name: 'Churn Dash (3×3)',
    grid: 3,
    symmetry: 'D4',
    pattern: [
      ['hst', 0, ['dark', 'light']], ['rect-half', 90, ['dark', 'light']], ['hst', 90, ['dark', 'light']],
      ['rect-half', 0, ['dark', 'light']], ['square', 0, ['medium']], ['rect-half', 180, ['dark', 'light']],
      ['hst', 270, ['dark', 'light']], ['rect-half', 270, ['dark', 'light']], ['hst', 180, ['dark', 'light']],
    ],
  },
  'ohio-star': {
    name: 'Ohio Star (3×3)',
    grid: 3,
    symmetry: 'D4',
    pattern: [
      ['square', 0, ['light']], ['qst', 0, ['light', 'dark', 'medium', 'dark']], ['square', 0, ['light']],
      ['qst', 270, ['light', 'dark', 'medium', 'dark']], ['square', 0, ['medium']], ['qst', 90, ['light', 'dark', 'medium', 'dark']],
      ['square', 0, ['light']], ['qst', 180, ['light', 'dark', 'medium', 'dark']], ['square', 0, ['light']],
    ],
  },
  'sawtooth-star': {
    name: 'Sawtooth Star (4×4)',
    grid: 4,
    symmetry: 'D4',
    pattern: [
      ['square', 0, ['light']], ['flying-geese', 0, ['dark', 'light']], ['flying-geese', 0, ['dark', 'light']], ['square', 0, ['light']],
      ['flying-geese', 270, ['dark', 'light']], ['square', 0, ['medium']], ['square', 0, ['medium']], ['flying-geese', 90, ['dark', 'light']],
      ['flying-geese', 270, ['dark', 'light']], ['square', 0, ['medium']], ['square', 0, ['medium']], ['flying-geese', 90, ['dark', 'light']],
      ['square', 0, ['light']], ['flying-geese', 180, ['dark', 'light']], ['flying-geese', 180, ['dark', 'light']], ['square', 0, ['light']],
    ],
  },
  'nine-patch': {
    name: 'Nine-Patch (3×3)',
    grid: 3,
    symmetry: 'D4',
    pattern: [
      ['square', 0, ['dark']], ['square', 0, ['light']], ['square', 0, ['dark']],
      ['square', 0, ['light']], ['square', 0, ['medium']], ['square', 0, ['light']],
      ['square', 0, ['dark']], ['square', 0, ['light']], ['square', 0, ['dark']],
    ],
  },
  'pinwheel': {
    name: 'Pinwheel (2×2)',
    grid: 2,
    symmetry: 'C4',
    pattern: [
      ['hst', 0, ['dark', 'light']], ['hst', 90, ['dark', 'light']],
      ['hst', 270, ['dark', 'light']], ['hst', 180, ['dark', 'light']],
    ],
  },
  'drunkards-path': {
    name: "Drunkard's Path (2×2)",
    grid: 2,
    symmetry: 'C4',
    pattern: [
      ['drunkards-path', 0, ['dark', 'light']], ['drunkards-path', 90, ['dark', 'light']],
      ['drunkards-path', 270, ['dark', 'light']], ['drunkards-path', 180, ['dark', 'light']],
    ],
  },
  'log-cabin': {
    name: 'Log Cabin (2×2)',
    grid: 2,
    symmetry: 'none',
    pattern: [
      ['log-cabin-n', 0, ['light', 'dark', 'accent'], 2], ['log-cabin-n', 0, ['light', 'dark', 'accent'], 2],
      ['log-cabin-n', 0, ['light', 'dark', 'accent'], 2], ['log-cabin-n', 0, ['light', 'dark', 'accent'], 2],
    ],
  },
  'courthouse-steps': {
    name: 'Courthouse Steps (2×2)',
    grid: 2,
    symmetry: 'D4',
    pattern: [
      ['courthouse-steps', 0, ['light', 'dark', 'accent'], 2], ['courthouse-steps', 0, ['light', 'dark', 'accent'], 2],
      ['courthouse-steps', 0, ['light', 'dark', 'accent'], 2], ['courthouse-steps', 0, ['light', 'dark', 'accent'], 2],
    ],
  },
  'jacobs-ladder': {
    name: "Jacob's Ladder (3×3)",
    grid: 3,
    symmetry: 'C2',
    pattern: [
      ['square', 0, ['dark']], ['hst', 0, ['dark', 'light']], ['square', 0, ['light']],
      ['hst', 0, ['dark', 'light']], ['square', 0, ['dark']], ['hst', 180, ['dark', 'light']],
      ['square', 0, ['light']], ['hst', 180, ['dark', 'light']], ['square', 0, ['dark']],
    ],
  },
  'maltese-cross': {
    name: 'Maltese Cross (3×3)',
    grid: 3,
    symmetry: 'D4',
    pattern: [
      ['square', 0, ['light']], ['flying-geese', 180, ['dark', 'light']], ['square', 0, ['light']],
      ['flying-geese', 90, ['dark', 'light']], ['square-in-square', 0, ['medium', 'dark']], ['flying-geese', 270, ['dark', 'light']],
      ['square', 0, ['light']], ['flying-geese', 0, ['dark', 'light']], ['square', 0, ['light']],
    ],
  },
  // ---- Modern blocks
  'modern-plus': {
    name: 'Swiss Cross / Plus (3×3, modern)',
    grid: 3,
    symmetry: 'D4',
    pattern: [
      ['square', 0, ['light']], ['square', 0, ['dark']], ['square', 0, ['light']],
      ['square', 0, ['dark']], ['square', 0, ['dark']], ['square', 0, ['dark']],
      ['square', 0, ['light']], ['square', 0, ['dark']], ['square', 0, ['light']],
    ],
  },
  'modern-chevron': {
    name: 'Chevron (2×2, modern)',
    grid: 2,
    symmetry: 'none',
    pattern: [
      // the dark halves meet across the row join, making a continuous V band
      ['hst', 270, ['dark', 'light']], ['hst', 180, ['dark', 'light']],
      ['hst', 90, ['dark', 'light']], ['hst', 0, ['dark', 'light']],
    ],
  },
  'modern-bauhaus': {
    name: 'Bauhaus Quarter Circles (2×2, modern)',
    grid: 2,
    symmetry: 'none',
    pattern: [
      ['quarter-circle-fan', 0, ['accent', 'light', 'dark']], ['quarter-circle-fan', 90, ['dark', 'accent', 'light']],
      ['quarter-circle-fan', 270, ['medium', 'light', 'accent']], ['quarter-circle-fan', 180, ['light', 'dark', 'medium']],
    ],
  },
  'modern-geese': {
    name: 'Flying Geese Column (2×2, modern)',
    grid: 2,
    symmetry: 'none',
    pattern: [
      ['flying-geese', 0, ['dark', 'light']], ['flying-geese', 0, ['accent', 'light']],
      ['flying-geese', 0, ['accent', 'light']], ['flying-geese', 0, ['dark', 'light']],
    ],
  },
  'modern-economy': {
    name: 'Economy Block (2×2, modern)',
    grid: 2,
    symmetry: 'none',
    pattern: [
      ['square-in-square', 0, ['accent', 'dark']], ['square-in-square', 0, ['dark', 'light']],
      ['square-in-square', 0, ['dark', 'light']], ['square-in-square', 0, ['accent', 'dark']],
    ],
  },
  'double-x': {
    name: 'Double X (3×3)',
    grid: 3,
    symmetry: 'D4',
    pattern: [
      ['hst', 180, ['dark', 'light']], ['hst', 0, ['medium', 'light']], ['hst', 270, ['dark', 'light']],
      ['hst', 90, ['medium', 'light']], ['square-in-square', 0, ['dark', 'light']], ['hst', 270, ['medium', 'light']],
      ['hst', 90, ['dark', 'light']], ['hst', 180, ['medium', 'light']], ['hst', 0, ['dark', 'light']],
    ],
  },
};

const MODERN_PALETTE_IDS = ['modern-solids', 'gees-bend-denim', 'scandi-minimal', 'bauhaus-primary'];

const PALETTES = [
  {
    id: 'diamond-dyes',
    name: 'Diamond Dyes (Approx.)',
    roles: { dark: '#1E222D', medium: '#8A2B2B', light: '#E8DFC8', accent: '#C5932C', ground: '#6B4E35' },
  },
  {
    id: 'hooked-1920s',
    name: '1920s Hooked Rug (Approx.)',
    roles: { dark: '#2C2825', medium: '#A8543A', light: '#EAE2D0', accent: '#D4A14A', ground: '#C9BCA4' },
  },
  {
    id: 'indigo-madder',
    name: 'Indigo & Madder (Approx.)',
    roles: { dark: '#1E3148', medium: '#9E3B33', light: '#EFE8D8', accent: '#C89D54', ground: '#DFD5C0' },
  },
  // Modern solids (approximations of common quilting solids)
  {
    id: 'modern-solids',
    name: 'Modern Solids',
    roles: { dark: '#2B2D33', medium: '#E2725B', light: '#F5F2EA', accent: '#E8B33C', ground: '#3F8C8C' },
  },
  {
    id: 'gees-bend-denim',
    name: "Gee's Bend Denim (Approx.)",
    roles: { dark: '#24324B', medium: '#A64B2A', light: '#E9E0CC', accent: '#6F8FB3', ground: '#7A5A3A' },
  },
  {
    id: 'scandi-minimal',
    name: 'Scandi Minimal',
    roles: { dark: '#1F1F1F', medium: '#9A9A96', light: '#F4F2EE', accent: '#E3B5A4', ground: '#D9CFC1' },
  },
  {
    id: 'bauhaus-primary',
    name: 'Bauhaus Primary',
    roles: { dark: '#1B1B1B', medium: '#C8322A', light: '#F1EBDD', accent: '#F2C230', ground: '#2155A3' },
  },
];

// Generated palettes: muted, dye-like colors with the role contrast a rug needs
// (dark reads against light; accent stands out; ground stays quiet).
function hslHex(h, s, l) {
  h = ((h % 360) + 360) % 360; s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return '#' + [f(0), f(8), f(4)].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}

const PALETTE_SCHEMES = ['complementary', 'analogous', 'triad', 'split'];

function generatePalette(seed) {
  const rng = createRng(`palette:${seed}`);
  const scheme = rng.pick(PALETTE_SCHEMES);
  const base = rng.float(0, 360);
  const offsets = {
    complementary: [0, 180, rng.float(25, 55)],
    analogous: [0, rng.pick([-35, 35]), rng.pick([-70, 70])],
    triad: [0, 120, 240],
    split: [0, 150, 210],
  }[scheme];
  const [hDark, hMed, hAcc] = offsets.map((o) => base + o);
  const warmCream = rng.float(32, 52);
  return {
    scheme,
    roles: {
      dark: hslHex(hDark, rng.float(22, 45), rng.float(11, 19)),
      medium: hslHex(hMed, rng.float(35, 58), rng.float(32, 44)),
      light: hslHex(warmCream, rng.float(25, 50), rng.float(86, 92)),
      accent: hslHex(hAcc, rng.float(45, 65), rng.float(48, 58)),
      ground: rng.chance(0.65)
        ? hslHex(warmCream + rng.float(-8, 8), rng.float(12, 28), rng.float(72, 82))
        : hslHex(hDark + rng.float(-15, 15), rng.float(18, 32), rng.float(26, 34)),
    },
  };
}

const SAVED_PALETTES_KEY = 'patternRecipes.savedPalettes';
function loadSavedPalettes() {
  try {
    const v = JSON.parse(localStorage.getItem(SAVED_PALETTES_KEY) || '[]');
    return Array.isArray(v) ? v.filter((p) => p && p.id && p.roles) : [];
  } catch {
    return [];
  }
}

// The gallery is kept in this browser. Thumbnails are redrawn from each spec on load
// (they're deterministic), so only the specs are stored.
const LIBRARY_KEY = 'prs.library.v1';

function thumbFor(spec) {
  return renderSvgString(spec, applyChaos(buildSettingShapes(spec), spec), 'flat', false, false);
}

function loadLibrary() {
  try {
    const v = JSON.parse(localStorage.getItem(LIBRARY_KEY) || 'null');
    const recs = Array.isArray(v?.records) ? v.records : [];
    return recs
      .filter((r) => r && r.id && r.spec)
      .map((r) => {
        try {
          return { id: r.id, spec: r.spec, favorite: !!r.favorite, constraints: r.constraints, updatedAt: r.updatedAt || 0, thumbSvg: thumbFor(r.spec) };
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function saveLibrary(library) {
  try {
    const records = library.map(({ id, spec, favorite, constraints, updatedAt }) => ({ id, spec, favorite, constraints, updatedAt }));
    localStorage.setItem(LIBRARY_KEY, JSON.stringify({ version: 1, records }));
    return true;
  } catch {
    return false; // private mode or storage full: keep working in memory
  }
}

// Designs deleted on this device ({ id: deletedAtMs }), so the delete also reaches other devices
const TOMBSTONES_KEY = 'prs.tombstones.v1';
function loadTombstones() {
  try {
    const v = JSON.parse(localStorage.getItem(TOMBSTONES_KEY) || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

// Unique ids: two devices can both make "No. 1013" from the same seed
const uid = () => Math.random().toString(36).slice(2, 8);

// Cheap fingerprint of what sync cares about, to tell real changes from re-renders
const syncSignature = (library, tombs) =>
  library.map((r) => `${r.id}:${r.updatedAt || 0}:${r.favorite ? 1 : 0}`).sort().join('|') +
  '#' + Object.keys(tombs).sort().map((k) => `${k}:${tombs[k]}`).join('|');

const RUG_PRESETS = [
  { label: '24×36', w: 24, h: 36, shape: 'rect' },
  { label: '36×48', w: 36, h: 48, shape: 'rect' },
  { label: '48×72', w: 48, h: 72, shape: 'rect' },
  { label: '24×72 Runner', w: 24, h: 72, shape: 'runner' },
  { label: '36" Round', w: 36, h: 36, shape: 'round' },
  { label: '30×48 Oval', w: 30, h: 48, shape: 'oval' },
];

const SETTINGS = [
  'straight', 'alternate-plain', 'sashing', 'on-point', 'worm-fence',
  'fence-rail', 'strippy', 'medallion', 'barn-raising', 'straight-furrow',
  'light-and-dark', 'streak-of-lightning', 'row',
];

const SETTING_PHRASES = {
  straight: 'joined edge to edge without strips',
  'alternate-plain': 'set alternately with plain squares of the ground color',
  sashing: 'set with narrow strips between, joined at the corners by small squares',
  'on-point': 'set diagonally upon the point, with half-squares to fill the sides',
  'worm-fence': 'stepped diagonally after the worm-fence fashion',
  'fence-rail': 'turned alternately after the fence-rail fashion',
  strippy: 'joined in vertical bands alternating with plain bars',
  medallion: 'centered as a medallion and framed with successive borders',
  'barn-raising': 'turned from the center outward in the barn-raising manner',
  'straight-furrow': 'laid in diagonal rows after the straight-furrow fashion',
  'light-and-dark': 'alternated light against dark in checkerboard fashion',
  'streak-of-lightning': 'stepped in zigzag rows like a streak of lightning',
  row: 'worked in horizontal rows, each row carrying its own figure',
};

const PREFIXES = ['Mill Road', 'Brandywine', 'Lancaster', 'Cedar Creek', 'Providence', 'Liberty', 'Harvest', 'Quaker', 'Keystone', 'Clover', 'Orchard', 'Cottage'];
const POSSESSIVES = ["Grandma's", "Mabel's", "Aunt Clara's", "Hannah's", "Martha's", "Uncle Sam's", "Weaver's"];
const NOUNS = ['Puzzle', 'Star', 'Ladder', 'Path', 'Choice', 'Favorite', 'Cross', 'Fence', 'Basket', 'Window', 'Wheel', 'Medallion'];

const BRIEF_MAP = {
  ladder: { setting: 'strippy' },
  star: { blockId: 'ohio-star', symmetry: 'D4' },
  puzzle: { mode: 'improvisational', gridJitter: 35 },
  path: { blockId: 'drunkards-path' },
  fence: { setting: 'worm-fence' },
  rail: { setting: 'fence-rail' },
  medallion: { setting: 'medallion', borderStyle: 'sawtooth' },
  cross: { blockId: 'maltese-cross' },
  wheel: { blockId: 'pinwheel', symmetry: 'C4' },
};

function generateName(rng) {
  const lead = rng.chance(0.35) ? rng.pick(POSSESSIVES) : rng.pick(PREFIXES);
  return `${lead} ${rng.pick(NOUNS)}`;
}

// ============================================================================
// 4. BLOCKS, SETTINGS & CHAOS ENGINE
// ============================================================================
function mirrorCellH(c) { return { ...c, flipX: !c.flipX, rotation: (360 - c.rotation) % 360 }; }
function mirrorCellV(c) { return { ...c, flipX: !c.flipX, rotation: (180 - c.rotation + 360) % 360 }; }
function rotateCell(c, d) { return { ...c, rotation: (c.rotation + d) % 360 }; }
function mirrorCellDiag(c) { return rotateCell(mirrorCellH(c), 270); }

const MIN_FEATURE_IN = 0.75;
const unitWidthCache = {};
function unitMinWidth(unitId) {
  if (!(unitId in unitWidthCache)) {
    unitWidthCache[unitId] = Math.min(...UNITS[unitId].build(4).map((p) => hydraulicWidth({ rings: [p.ring] })));
  }
  return unitWidthCache[unitId];
}

function buildBlock(rng, blockId, gridSize, symmetry) {
  const preset = TRADITIONAL_BLOCKS[blockId];
  if (preset && preset.pattern) {
    return {
      grid: preset.grid,
      symmetry: preset.symmetry,
      cells: preset.pattern.map(([unit, rotation, roles, count]) => ({
        unit,
        rotation,
        flipX: false,
        roles,
        count,
      })),
    };
  }
  const n = gridSize;
  const grid = Array.from({ length: n }, () => Array(n).fill(null));
  // Only units whose narrowest piece can still be tufted at this cell size (blocks run ~9–12" wide)
  const cellIn = 9 / n;
  const units = ['square', 'hst', 'qst', 'flying-geese', 'square-in-square', 'drunkards-path', 'snowball', 'diamond'].filter(
    (u) => u === 'square' || unitMinWidth(u) * cellIn >= MIN_FEATURE_IN * 0.45
  );
  const roles = ['dark', 'medium', 'light'];
  const randCell = () => {
    const unit = rng.pick(units);
    const slots = UNITS[unit].slots;
    return {
      unit,
      rotation: rng.pick([0, 90, 180, 270]),
      flipX: false,
      roles: Array.from({ length: slots }, () => rng.pick(roles)),
    };
  };
  const put = (r, c, cell) => { if (grid[r][c] === null) grid[r][c] = cell; };

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (grid[r][c] !== null) continue;
      const base = randCell();
      const mr = n - 1 - r;
      const mc = n - 1 - c;
      put(r, c, base);
      if (symmetry === 'mirrorH') put(r, mc, mirrorCellH(base));
      else if (symmetry === 'mirrorV') put(mr, c, mirrorCellV(base));
      else if (symmetry === 'mirrorDiag') put(c, r, mirrorCellDiag(base));
      else if (symmetry === 'C2') put(mr, mc, rotateCell(base, 180));
      else if (symmetry === 'C4') {
        put(c, mr, rotateCell(base, 90));
        put(mr, mc, rotateCell(base, 180));
        put(mc, r, rotateCell(base, 270));
      } else if (symmetry === 'D4') {
        const t = mirrorCellDiag(base);
        put(c, mr, rotateCell(base, 90));
        put(mr, mc, rotateCell(base, 180));
        put(mc, r, rotateCell(base, 270));
        put(c, r, t);
        put(r, mc, mirrorCellH(base));
        put(mr, c, mirrorCellV(base));
        put(mc, mr, rotateCell(t, 180));
      }
    }
  }
  return { grid: n, symmetry, cells: grid.flat() };
}

function rotateBlockSpec(block, steps) {
  let cur = block;
  const k = ((steps % 4) + 4) % 4;
  const turnPts = (pts) => pts.map((p) => { let q = p; for (let i = 0; i < k; i++) q = [1 - q[1], q[0]]; return q; });
  // free shapes drawn over the grid turn with the block
  const free = block.free && k ? block.free.map((f) => ({ ...f, pts: turnPts(f.pts) })) : block.free;
  if (block.trace && k) {
    // traced block: turn the outlines a quarter round k times about the block centre
    return { ...block, free, trace: block.trace.map((r) => ({ ...r, pts: turnPts(r.pts) })) };
  }
  if (free !== block.free) cur = { ...cur, free };
  for (let s = 0; s < k; s++) {
    const n = cur.grid;
    const next = new Array(n * n);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const cell = cur.cells[r * n + c];
        next[c * n + (n - 1 - r)] = { ...cell, rotation: (cell.rotation + 90) % 360 };
      }
    }
    cur = { ...cur, cells: next };
  }
  return cur;
}

function instantiateBlock(block, x, y, w, h, prefix) {
  // free shapes are cropped at the block's edge, so they don't spill onto neighbouring blocks
  const box = closeRing([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
  const free = (block.free || [])
    .map((f, i) => ({
      id: `${prefix}_f${i}`,
      role: f.role,
      rings: [clipRingToConvexPolygon(closeRing(f.pts.map(([u, v]) => [x + u * w, y + v * h])), box)],
    }))
    .filter((f) => f.rings[0].length >= 4);
  if (free.length) return [...instantiateBlock({ ...block, free: null }, x, y, w, h, prefix), ...free];
  if (block.trace) {
    // traced from a reference: its own outlines (curves kept), largest first, smaller on top
    return block.trace.map((r, i) => ({
      id: `${prefix}_t${i}`,
      role: r.role,
      rings: [closeRing(r.pts.map(([u, v]) => [x + u * w, y + v * h]))],
    }));
  }
  const n = block.grid;
  const cw = w / n;
  const ch = h / n;
  const shapes = [];
  let idx = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const cell = block.cells[r * n + c];
      const def = UNITS[cell.unit] || UNITS.square;
      const raw = def.build(cell.count);
      const cx = x + c * cw;
      const cy = y + r * ch;
      for (const sub of raw) {
        const role = cell.roles[sub.slot % cell.roles.length] || 'dark';
        const tr = closeRing(sub.ring.map((pt) => transformUnitPoint(pt, cell.rotation, cell.flipX)));
        shapes.push({ id: `${prefix}_${r}_${c}_${idx++}`, role, rings: [mapRingToRect(tr, cx, cy, cw, ch)] });
      }
    }
  }
  return shapes;
}

function rotateShapesAround(shapes, cx, cy, deg) {
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return shapes.map((s) => ({
    ...s,
    rings: s.rings.map((ring) =>
      closeRing(ring.map(([x, y]) => [cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos]))
    ),
  }));
}

function buildSettingShapes(spec) {
  const { widthIn: W, heightIn: H, shape } = spec.rug;
  const { type, blockSizeIn, borderIn, borderStyle, borderRole } = spec.setting;
  const bIn = borderStyle === 'none' ? 0 : borderIn;
  const ix = bIn;
  const iy = bIn;
  const iw = Math.max(2, W - 2 * bIn);
  const ih = Math.max(2, H - 2 * bIn);
  const shapes = [];

  const rect = (id, role, x, y, w, h) => ({
    id,
    role,
    rings: [closeRing([[x, y], [x + w, y], [x + w, y + h], [x, y + h]])],
  });

  // Borders
  if (bIn > 0 && !isRectRug(shape)) {
    // Round and oval rugs: the border follows the edge as a band
    const cx = W / 2;
    const cy = H / 2;
    const rx = W / 2;
    const ry = shape === 'round' ? Math.min(W, H) / 2 : H / 2;
    if (borderStyle === 'plain') {
      // One full piece underneath; the field is drawn on top of it, leaving a band of border showing
      shapes.push({ id: 'bring', role: borderRole, border: true, rings: [buildRugOutline(W, H, shape)] });
    } else {
      const perim = Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry)));
      const n = Math.max(12, 2 * Math.round(perim / bIn / 2));
      const pt = (t, ins) => [cx + (rx - ins) * Math.cos(t), cy + (ry - ins) * Math.sin(t)];
      for (let i = 0; i < n; i++) {
        const t0 = (i / n) * Math.PI * 2;
        const t1 = ((i + 1) / n) * Math.PI * 2;
        const o0 = pt(t0, 0);
        const o1 = pt(t1, 0);
        const i0 = pt(t0, bIn);
        const i1 = pt(t1, bIn);
        if (borderStyle === 'piano-keys') {
          shapes.push({ id: `bk_${i}`, role: i % 2 === 0 ? borderRole : 'light', border: true, rings: [closeRing([o0, o1, i1, i0])] });
        } else {
          shapes.push(
            { id: `bk_${i}a`, role: borderRole, border: true, rings: [closeRing([o0, o1, i0])] },
            { id: `bk_${i}b`, role: 'light', border: true, rings: [closeRing([o1, i1, i0])] }
          );
        }
      }
    }
  } else if (bIn > 0) {
    if (borderStyle === 'plain') {
      shapes.push(
        rect('bt', borderRole, 0, 0, W, bIn),
        rect('bb', borderRole, 0, H - bIn, W, bIn),
        rect('bl', borderRole, 0, bIn, bIn, H - 2 * bIn),
        rect('br', borderRole, W - bIn, bIn, bIn, H - 2 * bIn)
      );
    } else {
      shapes.push(
        rect('bc1', borderRole, 0, 0, bIn, bIn),
        rect('bc2', borderRole, W - bIn, 0, bIn, bIn),
        rect('bc3', borderRole, 0, H - bIn, bIn, bIn),
        rect('bc4', borderRole, W - bIn, H - bIn, bIn, bIn)
      );
      const nx = Math.max(2, Math.round(iw / bIn));
      const ny = Math.max(2, Math.round(ih / bIn));
      const sx = iw / nx;
      const sy = ih / ny;
      const addSide = (pfx, cnt, horiz, x0, y0, step) => {
        for (let i = 0; i < cnt; i++) {
          const rx = horiz ? x0 + i * step : x0;
          const ry = horiz ? y0 : y0 + i * step;
          const rw = horiz ? step : bIn;
          const rh = horiz ? bIn : step;
          if (borderStyle === 'piano-keys') {
            shapes.push(rect(`${pfx}_${i}`, i % 2 === 0 ? borderRole : 'light', rx, ry, rw, rh));
          } else {
            shapes.push(
              { id: `${pfx}_${i}a`, role: borderRole, rings: [closeRing([[rx, ry], [rx + rw, ry], [rx, ry + rh]])] },
              { id: `${pfx}_${i}b`, role: 'light', rings: [closeRing([[rx + rw, ry], [rx + rw, ry + rh], [rx, ry + rh]])] }
            );
          }
        }
      };
      addSide('bt', nx, true, bIn, 0, sx);
      addSide('bb', nx, true, bIn, H - bIn, sx);
      addSide('bl', ny, false, 0, bIn, sy);
      addSide('br', ny, false, W - bIn, bIn, sy);
    }
  }

  // Everything pushed so far is border; free-form layouts keep these pieces and replace only the field
  for (const s of shapes) s.border = true;

  const block = spec.block;
  const cols = Math.max(1, Math.round(iw / blockSizeIn));
  const rows = Math.max(1, Math.round(ih / blockSizeIn));
  const bw = iw / cols;
  const bh = ih / rows;

  if (type === 'sashing') {
    const sw = 1.5;
    const cw = (iw - (cols - 1) * sw) / cols;
    const ch = (ih - (rows - 1) * sw) / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const bx = ix + c * (cw + sw);
        const by = iy + r * (ch + sw);
        shapes.push(...tintBlock(instantiateBlock(block, bx, by, cw, ch, `b_${r}_${c}`), spec, `${r}_${c}`).shapes);
        if (c < cols - 1) shapes.push(rect(`sv_${r}_${c}`, 'light', bx + cw, by, sw, ch));
        if (r < rows - 1) shapes.push(rect(`sh_${r}_${c}`, 'light', bx, by + ch, cw, sw));
        if (r < rows - 1 && c < cols - 1) shapes.push(rect(`cn_${r}_${c}`, 'accent', bx + cw, by + ch, sw, sw));
      }
    }
  } else if (type === 'on-point') {
    shapes.push(rect('op_bg', 'ground', ix, iy, iw, ih));
    const diag = blockSizeIn * Math.SQRT2;
    const pc = Math.ceil(iw / diag) + 2;
    const pr = Math.ceil(ih / (diag / 2)) + 2;
    for (let r = -1; r <= pr; r++) {
      for (let c = -1; c <= pc; c++) {
        const cx = ix + c * diag + (r % 2 === 0 ? 0 : diag / 2);
        const cy = iy + r * (diag / 2);
        const raw = instantiateBlock(block, cx - blockSizeIn / 2, cy - blockSizeIn / 2, blockSizeIn, blockSizeIn, `op_${r}_${c}`);
        shapes.push(...rotateShapesAround(raw, cx, cy, 45));
      }
    }
  } else if (type === 'strippy') {
    for (let c = 0; c < cols; c++) {
      const bx = ix + c * bw;
      if (c % 2 === 1) shapes.push(rect(`bar_${c}`, 'ground', bx, iy, bw, ih));
      else {
        let above = null;
        for (let r = 0; r < rows; r++) {
          const t = tintBlock(instantiateBlock(block, bx, iy + r * bh, bw, bh, `st_${r}_${c}`), spec, `${r}_${c}`, [bx, iy + r * bh, bw, bh], above ? [above] : []);
          shapes.push(...t.shapes);
          above = t.edge;
        }
      }
    }
  } else if (type === 'medallion') {
    const cx = ix + iw / 2;
    const cy = iy + ih / 2;
    const cs = Math.min(iw, ih) * 0.46;
    const rRoles = ['ground', 'medium', 'light'];
    for (let k = 0; k < 3; k++) {
      const ins = (k * (Math.min(iw, ih) - cs)) / 6;
      shapes.push(rect(`mr_${k}`, rRoles[k], ix + ins, iy + ins, iw - 2 * ins, ih - 2 * ins));
    }
    shapes.push(...instantiateBlock(block, cx - cs / 2, cy - cs / 2, cs, cs, 'med_c'));
  } else {
    const midR = rows / 2;
    const midC = cols / 2;
    const chaoticBlocks = spec.chaos.mode === 'chaotic' && spec.chaos.chaoticSub === 'blocks';
    // Scale play: some blocks take a 2×2 or 3×3 patch of the grid (k = how many grid squares across)
    const edgeAt = Array.from({ length: rows }, () => new Array(cols).fill(null)); // edge colour of the block covering each square
    for (const { r, c, k } of scaleLayout(rows, cols, spec.setting.scaleMix, `${spec.seed}:scale`)) {
      const bx = ix + c * bw;
      const by = iy + r * bh;
      const fill = (role) => { for (let y = r; y < Math.min(rows, r + k); y++) for (let x = c; x < Math.min(cols, c + k); x++) edgeAt[y][x] = role; };
      if (k === 1 && type === 'alternate-plain' && (r + c) % 2 === 1) {
        shapes.push(rect(`ap_${r}_${c}`, 'ground', bx, by, bw, bh));
        fill('ground');
      } else {
        let rot = 0;
        if (type === 'worm-fence') rot = (r + c) % 4;
        else if (type === 'fence-rail') rot = (r + c) % 2;
        else if (type === 'barn-raising') rot = r < midR ? (c < midC ? 0 : 1) : c < midC ? 3 : 2;
        else if (type === 'light-and-dark') rot = (r + c) % 2 === 0 ? 0 : 2;
        else if (type === 'streak-of-lightning') rot = r % 2 === 0 ? 0 : 1;
        else if (type === 'row') rot = r % 4;
        // the blocks already placed to the left and above
        const avoid = [];
        for (let y = r; y < Math.min(rows, r + k); y++) if (c > 0 && edgeAt[y][c - 1]) avoid.push(edgeAt[y][c - 1]);
        for (let x = c; x < Math.min(cols, c + k); x++) if (r > 0 && edgeAt[r - 1][x]) avoid.push(edgeAt[r - 1][x]);
        // blocks along the outside also keep clear of the border's colour
        if (bIn > 0 && (r === 0 || c === 0 || r + k >= rows || c + k >= cols)) avoid.push(borderRole);
        // chaotic blocks: each square may take another block from the mix, turn at random, and sit wonky
        let use = block;
        let extraTurn = 0;
        let tilt = 0;
        if (chaoticBlocks) {
          const cr = createRng(`${spec.seed}:mix:${r}:${c}`);
          const mix = spec.setting.blockMix || [];
          if (mix.length && cr.chance((spec.chaos.mixRate ?? 50) / 100)) use = mix[cr.int(0, mix.length - 1)];
          if (cr.chance((spec.chaos.turnRate ?? 0) / 100)) extraTurn = cr.int(1, 3);
          tilt = cr.float(-1, 1) * ((spec.chaos.wonk ?? 0) / 100) * 20;
        }
        let built = instantiateBlock(rotateBlockSpec(use, rot + extraTurn), bx, by, bw * k, bh * k, `b_${r}_${c}`);
        if (Math.abs(tilt) > 0.2) {
          // tilt the block, shrunk so it stays inside its square, on a square of ground
          const a = (Math.abs(tilt) * Math.PI) / 180;
          const f = 1 / (Math.cos(a) + Math.sin(a));
          const cx = bx + (bw * k) / 2, cy = by + (bh * k) / 2;
          built = rotateShapesAround(built.map((sh) => ({ ...sh, rings: sh.rings.map((ring) => ring.map(([x, y]) => [cx + (x - cx) * f, cy + (y - cy) * f])) })), cx, cy, tilt);
          shapes.push(rect(`wk_${r}_${c}`, spec.chaos.wonkRole || 'ground', bx, by, bw * k, bh * k));
        }
        const t = tintBlock(built, spec, `${r}_${c}`, [bx, by, bw * k, bh * k], avoid);
        shapes.push(...t.shapes);
        fill(t.edge);
      }
    }
  }

  return clipShapesToRug(shapes, W, H, shape, bIn);
}

// Colour roles, in order. The first five are the classic dye roles; palettes may add up to three more.
const BASE_ROLES = ['dark', 'medium', 'light', 'accent', 'ground'];
const EXTRA_ROLES = ['accent2', 'accent3', 'accent4'];
const ROLE_LABELS = { accent2: 'Accent 2', accent3: 'Accent 3', accent4: 'Accent 4' };

/** The colour that shows most around a block's edge (what its neighbours sit against). */
function edgeRole(shapes, x, y, w, h) {
  const counts = {};
  const N = 10;
  const pts = [];
  for (let i = 0; i < N; i++) {
    const t = (i + 0.5) / N;
    const ex = w * 0.02, ey = h * 0.02;
    pts.push([x + t * w, y + ey], [x + t * w, y + h - ey], [x + ex, y + t * h], [x + w - ex, y + t * h]);
  }
  for (const [px, py] of pts) {
    for (let i = shapes.length - 1; i >= 0; i--) {
      if (pointInRing(px, py, shapes[i].rings[0])) { counts[shapes[i].role] = (counts[shapes[i].role] || 0) + 1; break; }
    }
  }
  let best = null;
  for (const r of Object.keys(counts)) if (!best || counts[r] > counts[best]) best = r;
  return best;
}

/**
 * Each block its own colours: turn the palette's roles round by a per-block amount (pieces in a
 * block stay distinct). The amount is picked so the block's edge colour differs from the blocks
 * already beside it (avoid), so neighbours never run together.
 */
function tintBlock(shapes, spec, key, rect, avoid = []) {
  if (!spec.setting.colorVary) return { shapes, edge: rect ? edgeRole(shapes, ...rect) : null };
  const order = Object.keys(spec.palette?.roles || {}).length ? Object.keys(spec.palette.roles) : BASE_ROLES;
  const n = order.length;
  const start = createRng(`${spec.seed}:tint:${key}`).int(0, n - 1);
  const edge0 = rect ? edgeRole(shapes, ...rect) : null;
  let shift = start;
  if (edge0 && avoid.length && order.includes(edge0)) {
    for (let k = 0; k < n; k++) {
      const sh = (start + k) % n;
      if (!avoid.includes(order[(order.indexOf(edge0) + sh) % n])) { shift = sh; break; }
    }
  }
  const map = (r) => { const i = order.indexOf(r); return i < 0 ? r : order[(i + shift) % n]; };
  return { shapes: shift ? shapes.map((s) => ({ ...s, role: map(s.role) })) : shapes, edge: edge0 ? map(edge0) : null };
}

/**
 * Where blocks go on a rows×cols grid. 'even': every block one square. 'mixed': some blocks
 * grow to fill 2×2 or 3×3 squares. 'feature': one big block off-centre, the rest small.
 */
function scaleLayout(rows, cols, mix = 'even', seed = 'scale') {
  const used = Array.from({ length: rows }, () => new Array(cols).fill(false));
  const items = [];
  const free = (r, c, k) => {
    if (r + k > rows || c + k > cols) return false;
    for (let y = r; y < r + k; y++) for (let x = c; x < c + k; x++) if (used[y][x]) return false;
    return true;
  };
  const take = (r, c, k) => {
    for (let y = r; y < r + k; y++) for (let x = c; x < c + k; x++) used[y][x] = true;
    items.push({ r, c, k });
  };
  const rng = createRng(seed);
  const small = Math.min(rows, cols);
  if (mix === 'feature' && small >= 2) {
    const k = Math.max(2, small <= 4 ? small - 1 : Math.round(small * 0.6));
    // off-centre, roughly on a third
    const pos = (len) => {
      const room = len - k;
      if (room <= 0) return 0;
      const third = rng.chance(0.5) ? Math.round(room / 3) : Math.round((2 * room) / 3);
      return Math.max(0, Math.min(room, third));
    };
    take(pos(rows), pos(cols), k);
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (used[r][c]) continue;
      let k = 1;
      if (mix === 'mixed') {
        if (free(r, c, 3) && rng.chance(0.14)) k = 3;
        else if (free(r, c, 2) && rng.chance(0.32)) k = 2;
      }
      take(r, c, k);
    }
  }
  return items;
}

/** True when chaos threw away the block layout (and its border) for a freeform one. */
function layoutReplaced(chaos) {
  // 'blocks' chaos keeps the block grid and works on the blocks themselves
  if (chaos.mode === 'chaotic') return chaos.chaoticSub !== 'blocks';
  return chaos.mode === 'improvisational' && (chaos.stripVariance > 60 || chaos.symmetryBreak > 65);
}

// Pure-JS Voronoi via convex half-plane bisector clipping (zero external geometry deps)
function voronoiCells(sites, W, H) {
  const box = closeRing([[0, 0], [W, 0], [W, H], [0, H]]);
  return sites.map(([sx, sy], i) => {
    let cell = box;
    for (let j = 0; j < sites.length; j++) {
      if (i === j) continue;
      const [ox, oy] = sites[j];
      const mx = (sx + ox) / 2;
      const my = (sy + oy) / 2;
      const dx = ox - sx;
      const dy = oy - sy;
      // Bisector directed so (sx, sy) is on the left/inside side
      cell = clipPolygonHalfPlane(cell, mx, my, mx - dy, my + dx);
      if (cell.length < 4) break;
    }
    return cell;
  });
}

// evenness 0 = sites where they fall (jagged shards), 100 = relaxed toward even, similar-sized patches
function buildVoronoiCrazyQuilt(rng, W, H, roles, count = 22, evenness = 0) {
  let sites = Array.from({ length: count }, () => [rng.float(1, W - 1), rng.float(1, H - 1)]);
  const pull = Math.max(0, Math.min(100, evenness)) / 100;
  if (pull > 0) {
    for (let it = 0; it < 4; it++) {
      const cells = voronoiCells(sites, W, H);
      sites = sites.map((site, i) => {
        const cell = cells[i];
        if (cell.length < 4) return site;
        const [cx, cy] = ringCentroid(cell);
        return [site[0] + (cx - site[0]) * pull, site[1] + (cy - site[1]) * pull];
      });
    }
  }
  const shapes = [];
  voronoiCells(sites, W, H).forEach((cell, i) => {
    if (cell.length >= 4 && ringArea(cell) > 0.25) {
      shapes.push({ id: `vor_${i}`, role: rng.pick(roles), rings: [cell] });
    }
  });
  return shapes;
}

function buildSamplerShapes(rng, W, H, roles, target = 11) {
  const rects = [{ x: 0, y: 0, w: W, h: H }];
  while (rects.length < target) {
    rects.sort((a, b) => b.w * b.h - a.w * a.h);
    const cur = rects.shift();
    const splitV = cur.w > cur.h * 1.15 ? true : cur.h > cur.w * 1.15 ? false : rng.chance(0.5);
    const t = rng.float(0.35, 0.65);
    if (splitV && cur.w >= 8) {
      const w1 = round(cur.w * t, 3);
      rects.push({ x: cur.x, y: cur.y, w: w1, h: cur.h }, { x: cur.x + w1, y: cur.y, w: cur.w - w1, h: cur.h });
    } else if (cur.h >= 8) {
      const h1 = round(cur.h * t, 3);
      rects.push({ x: cur.x, y: cur.y, w: cur.w, h: h1 }, { x: cur.x, y: cur.y + h1, w: cur.w, h: cur.h - h1 });
    } else {
      rects.push(cur);
      break;
    }
  }
  const shapes = [];
  let seq = 0;
  for (const r of rects) {
    const motif = rng.pick(['checkers', 'stripes', 'diamonds', 'chevron']);
    const rA = rng.pick(roles);
    const rB = rng.pick(roles.filter((x) => x !== rA));
    if (motif === 'checkers') {
      const cols = Math.max(2, Math.floor(r.w / 3));
      const rows = Math.max(2, Math.floor(r.h / 3));
      const cw = r.w / cols;
      const ch = r.h / rows;
      for (let rr = 0; rr < rows; rr++) {
        for (let cc = 0; cc < cols; cc++) {
          const x = r.x + cc * cw;
          const y = r.y + rr * ch;
          shapes.push({ id: `smp_${seq++}`, role: (rr + cc) % 2 === 0 ? rA : rB, rings: [closeRing([[x, y], [x + cw, y], [x + cw, y + ch], [x, y + ch]])] });
        }
      }
    } else if (motif === 'stripes') {
      const n = Math.max(3, Math.floor(r.w / 2.2));
      const sw = r.w / n;
      for (let i = 0; i < n; i++) {
        const x = r.x + i * sw;
        shapes.push({ id: `smp_${seq++}`, role: i % 2 === 0 ? rA : rB, rings: [closeRing([[x, r.y], [x + sw, r.y], [x + sw, r.y + r.h], [x, r.y + r.h]])] });
      }
    } else if (motif === 'diamonds') {
      const cx = r.x + r.w / 2;
      const cy = r.y + r.h / 2;
      shapes.push(
        { id: `smp_${seq++}`, role: rB, rings: [closeRing([[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]])] },
        { id: `smp_${seq++}`, role: rA, rings: [closeRing([[cx, r.y], [r.x + r.w, cy], [cx, r.y + r.h], [r.x, cy]])] }
      );
    } else {
      const rows = Math.max(2, Math.floor(r.h / 3.5));
      const ch = r.h / rows;
      const mx = r.x + r.w / 2;
      for (let i = 0; i < rows; i++) {
        const y0 = r.y + i * ch;
        const y1 = y0 + ch;
        shapes.push(
          { id: `smp_${seq++}`, role: i % 2 === 0 ? rA : rB, rings: [closeRing([[r.x, y0], [mx, y1], [r.x + r.w, y0], [r.x + r.w, y1], [r.x, y1]])] },
          { id: `smp_${seq++}`, role: i % 2 === 0 ? rB : rA, rings: [closeRing([[r.x, y0], [mx, y0], [mx, y1]])] },
          { id: `smp_${seq++}`, role: i % 2 === 0 ? rB : rA, rings: [closeRing([[mx, y0], [r.x + r.w, y0], [mx, y1]])] }
        );
      }
    }
  }
  return shapes;
}

function buildFractureShapes(rng, W, H, roles, target = 22) {
  let planes = [{ id: 'f0', role: roles[0], rings: [closeRing([[0, 0], [W, 0], [W, H], [0, H]])] }];
  let seq = 0;
  // n straight cuts across the rug make up to 1 + n + n(n-1)/2 pieces; pick n for about `target` pieces
  const cuts = Math.max(2, Math.min(16, Math.round((-1 + Math.sqrt(8 * target - 7)) / 2)));
  for (let i = 0; i < cuts; i++) {
    const angle = (rng.float(20, 160) * Math.PI) / 180;
    const cx = rng.float(0.15, 0.85) * W;
    const cy = rng.float(0.15, 0.85) * H;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const next = [];
    for (const p of planes) {
      const left = clipPolygonHalfPlane(p.rings[0], cx, cy, cx + dx, cy + dy);
      const right = clipPolygonHalfPlane(p.rings[0], cx, cy, cx - dx, cy - dy);
      if (left.length >= 4 && ringArea(left) > 0.4) next.push({ id: `f_${seq++}`, role: p.role, rings: [left] });
      if (right.length >= 4 && ringArea(right) > 0.4) {
        const nextRole = roles[(roles.indexOf(p.role) + 1) % roles.length];
        next.push({ id: `f_${seq++}`, role: nextRole, rings: [right] });
      }
    }
    planes = next;
  }
  // Sun arcs at edges (Fleisher No. 710 reference)
  const rad = rng.float(6, Math.min(W, H) * 0.32);
  const ay = rng.float(0.3, 0.7) * H;
  planes.push({
    id: 'frac_arc_l',
    role: roles[roles.length - 1] || 'accent',
    rings: [closeRing([[0, ay], ...sampleArc(0, ay, rad, rad, -Math.PI / 2, Math.PI / 2, 16)])],
  });
  return planes;
}

function buildIrregularStrips(rng, W, H, roles, variance) {
  const shapes = [];
  const avg = Math.max(2.5, W / rng.int(5, 10));
  let cur = 0;
  let idx = 0;
  while (cur < W - 0.5) {
    let w = round(Math.max(1.5, avg * (1 + (rng.next() * 2 - 1) * variance * 0.7)), 3);
    if (W - (cur + w) < 1.5) w = round(W - cur, 3);
    const splitY = rng.chance(0.45) ? round(H * rng.float(0.25, 0.75), 3) : H;
    const rA = rng.pick(roles);
    const rB = rng.pick(roles.filter((r) => r !== rA));
    shapes.push({ id: `is_${idx++}`, role: rA, rings: [closeRing([[cur, 0], [cur + w, 0], [cur + w, splitY], [cur, splitY]])] });
    if (splitY < H - 0.5) {
      shapes.push({ id: `is_${idx++}`, role: rB, rings: [closeRing([[cur, splitY], [cur + w, splitY], [cur + w, H], [cur, H]])] });
    }
    cur = round(cur + w, 3);
  }
  return shapes;
}

function buildHousetop(rng, W, H, roles) {
  const shapes = [];
  let x0 = round(W * rng.float(0.32, 0.42), 3);
  let y0 = round(H * rng.float(0.32, 0.42), 3);
  let x1 = round(x0 + W * rng.float(0.16, 0.24), 3);
  let y1 = round(y0 + H * rng.float(0.16, 0.24), 3);
  shapes.push({ id: 'ht_core', role: roles[0], rings: [closeRing([[x0, y0], [x1, y0], [x1, y1], [x0, y1]])] });
  const rounds = 5;
  const sx = Math.max(1.5, Math.min(x0, W - x1) / rounds);
  const sy = Math.max(1.5, Math.min(y0, H - y1) / rounds);
  for (let r = 0; r < rounds; r++) {
    const nx0 = Math.max(0, round(x0 - sx * rng.float(0.6, 1.4), 3));
    const ny0 = Math.max(0, round(y0 - sy * rng.float(0.6, 1.4), 3));
    const nx1 = Math.min(W, round(x1 + sx * rng.float(0.6, 1.4), 3));
    const ny1 = Math.min(H, round(y1 + sy * rng.float(0.6, 1.4), 3));
    const rMain = roles[(r + 1) % roles.length];
    const rBreak = rng.chance(0.45) ? rng.pick(roles) : rMain;
    shapes.push(
      { id: `ht_${r}t`, role: rMain, rings: [closeRing([[nx0, ny0], [nx1, ny0], [nx1, y0], [nx0, y0]])] },
      { id: `ht_${r}b`, role: rBreak, rings: [closeRing([[nx0, y1], [nx1, y1], [nx1, ny1], [nx0, ny1]])] },
      { id: `ht_${r}l`, role: rMain, rings: [closeRing([[nx0, y0], [x0, y0], [x0, y1], [nx0, y1]])] },
      { id: `ht_${r}r`, role: rng.chance(0.3) ? rBreak : rMain, rings: [closeRing([[x1, y0], [nx1, y0], [nx1, y1], [x1, y1]])] }
    );
    x0 = nx0; y0 = ny0; x1 = nx1; y1 = ny1;
  }
  return shapes;
}

// A one-off quilt read from a reference image: its cut tree, laid out as is (variation 0)
// or varied in its style. Roles come from the reference's colours.
function buildReferenceShapes(spec, W, H) {
  const ref = spec.chaos.reference;
  const v = (spec.chaos.refVariation ?? 0) / 100;
  let n = 0;
  const rnd = createRng(`${spec.seed}:ref`);
  if (ref.trace) {
    // keep the reference's proportions (circles stay round): fill the rug, centred, trimming the overflow
    const a = ref.aspect || 1;
    const [RW, RH] = W / H > a ? [W, W / a] : [H * a, H];
    const ox = (W - RW) / 2, oy = (H - RH) / 2;
    const frame = closeRing([[0, 0], [W, 0], [W, H], [0, H]]);
    return varyTrace(ref.trace, v, () => rnd.next())
      .map((r) => ({
        id: `ref_${n++}`,
        role: r.role || 'dark',
        rings: [clipRingToConvexPolygon(closeRing(r.pts.map(([x, y]) => [ox + x * RW, oy + y * RH])), frame)],
      }))
      .filter((sh) => sh.rings[0].length >= 4);
  }
  const tree = varyTree(ref.tree, v, () => rnd.next());
  return treeRects(tree, 0, 0, W, H).map((r) => ({
    id: `ref_${n++}`,
    role: ref.roles[r.c] || 'dark',
    rings: [closeRing([[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]])],
  }));
}

function applyChaos(baseShapes, spec) {
  const { chaos, rug, palette } = spec;
  if (chaos.mode === 'strict') return baseShapes;
  const rng = createRng(`${spec.seed}:chaos`);
  const roles = Object.keys(palette.roles);
  let shapes = baseShapes;
  const replaced = layoutReplaced(chaos);
  const bIn = spec.setting.borderStyle === 'none' ? 0 : spec.setting.borderIn;
  // A free-form field fills the area inside the border. Rectangular rugs: build it in the inner
  // rectangle. Round/oval: build full size; clipShapesToRug trims it to the inner outline.
  const inset = replaced && isRectRug(rug.shape) ? bIn : 0;
  const fw = Math.max(2, rug.widthIn - 2 * inset);
  const fh = Math.max(2, rug.heightIn - 2 * inset);
  const field = (built) =>
    inset > 0
      ? built.map((s) => ({ ...s, rings: s.rings.map((ring) => ring.map(([x, y]) => [x + inset, y + inset])) }))
      : built;
  const pieces = chaos.pieces ?? 22;

  if (chaos.mode === 'improvisational') {
    if (chaos.stripVariance > 60) shapes = field(buildIrregularStrips(rng, fw, fh, roles, chaos.stripVariance / 100));
    else if (chaos.symmetryBreak > 65) shapes = field(buildHousetop(rng, fw, fh, roles));

    if (chaos.gridJitter > 0) {
      const ang = (rng.float(-1, 1) * (chaos.gridJitter / 100) * 6 * Math.PI) / 180;
      const sx = Math.tan(ang) * 0.55;
      const sy = Math.tan(ang * rng.float(-1, 1)) * 0.55;
      const cx = rug.widthIn / 2;
      const cy = rug.heightIn / 2;
      shapes = shapes.map((s) => ({
        ...s,
        rings: s.rings.map((ring) => closeRing(ring.map(([x, y]) => [x + (y - cy) * sx, y + (x - cx) * sy]))),
      }));
    }
    if (chaos.colorRuleBreak > 0) {
      const prob = (chaos.colorRuleBreak / 100) * 0.35;
      shapes = shapes.map((s) => (rng.chance(prob) ? { ...s, role: rng.pick(roles) } : s));
    }
  } else if (chaos.mode === 'chaotic' && chaos.chaoticSub === 'blocks') {
    // the blocks were already mixed, turned and tilted when laid out; here pieces break colour rules
    if (chaos.colorRuleBreak > 0) {
      const prob = (chaos.colorRuleBreak / 100) * 0.4;
      shapes = shapes.map((s) => (!s.border && rng.chance(prob) ? { ...s, role: rng.pick(roles) } : s));
    }
  } else if (chaos.mode === 'chaotic') {
    if (chaos.chaoticSub === 'crazy') shapes = field(buildVoronoiCrazyQuilt(rng, fw, fh, roles, pieces, chaos.evenness ?? 0));
    else if (chaos.chaoticSub === 'sampler') shapes = field(buildSamplerShapes(rng, fw, fh, roles, Math.max(2, Math.round(pieces / 2))));
    else if (chaos.chaoticSub === 'reference' && (chaos.reference?.tree || chaos.reference?.trace)) shapes = field(buildReferenceShapes(spec, fw, fh));
    else shapes = field(buildFractureShapes(rng, fw, fh, roles, pieces));
  }

  // The border is drawn first so the field sits on top of it (round/oval plain borders are one piece underneath)
  if (replaced) shapes = [...baseShapes.filter((s) => s.border), ...shapes];
  return clipShapesToRug(shapes, rug.widthIn, rug.heightIn, rug.shape, bIn);
}

// ============================================================================
// 5. VALIDATION, RECIPE TEXT & TRANSFER SVG EXPORTERS
// ============================================================================
function validateShapes(shapes, spec) {
  const minF = spec.constraints.minFeatureIn;
  let minHw = Infinity;
  let tinyCount = 0;
  const usedColors = new Set();
  for (const s of shapes) {
    usedColors.add(spec.palette.roles[s.role] || '#000000');
    const hw = hydraulicWidth(s);
    if (hw < minHw) minHw = hw;
    if (hw < minF * 0.45) tinyCount++;
  }
  const colorViolation = usedColors.size > spec.constraints.maxColors;
  return {
    passed: tinyCount === 0 && !colorViolation,
    tinyCount,
    colorCount: usedColors.size,
    minObservedWidthIn: minHw === Infinity ? 0 : round(minHw, 2),
  };
}

const SYMMETRY_PHRASES = {
  D4: 'arranged alike on all four sides and both diagonals',
  C4: 'turned a quarter round each time, like a pinwheel',
  C2: 'turned half round, so opposite corners match',
  mirrorH: 'mirrored left to right',
  mirrorV: 'mirrored top to bottom',
  mirrorDiag: 'mirrored across the diagonal',
  none: 'with no repeat, each square laid as it falls',
};

const BORDER_PHRASES = {
  plain: (role) => `of ${role}`,
  sawtooth: (role) => `in sawtooth, ${role} and light triangles`,
  'piano-keys': (role) => `in piano keys, alternating ${role} and light`,
};

function buildRecipe(spec, shapes) {
  const roles = Array.from(new Set(shapes.map((s) => s.role)));
  const settingPhrase = SETTING_PHRASES[spec.setting.type] || 'set in regular rows';
  const replaced = layoutReplaced(spec.chaos);
  const bIn = spec.setting.borderStyle === 'none' ? 0 : spec.setting.borderIn;
  const symPhrase = SYMMETRY_PHRASES[spec.block.symmetry] || `with ${spec.block.symmetry} symmetry`;
  const borderPhrase = (BORDER_PHRASES[spec.setting.borderStyle] || BORDER_PHRASES.plain)(spec.setting.borderRole);
  const fieldPieces = shapes.filter((s) => !s.border).length;
  const freeform =
    spec.chaos.mode === 'chaotic'
      ? spec.chaos.chaoticSub === 'reference'
        ? `after the reference “${spec.chaos.reference?.name || 'a quilt'}”${spec.chaos.refVariation ? ', freely varied' : ''}, ${fieldPieces} pieces`
        : `${spec.chaos.chaoticSub === 'crazy' ? 'crazy-quilt' : spec.chaos.chaoticSub} fashion, ${fieldPieces} pieces`
      : spec.chaos.stripVariance > 60
      ? 'irregular strips'
      : 'housetop fashion';
  const chaosBlocks = spec.chaos.mode === 'chaotic' && spec.chaos.chaoticSub === 'blocks';
  const modeNote = chaosBlocks
    ? ` Laid with abandon: ${(spec.setting.blockMix || []).length ? `${spec.setting.blockMix.length + 1} different blocks mixed as they come` : 'one block throughout'}${spec.chaos.turnRate ? ', some turned at random' : ''}${spec.chaos.wonk ? ', set wonky on a plain ground' : ''}.`
    : spec.chaos.mode === 'improvisational'
      ? ' Pieced freely by eye in the improvisational spirit, allowing strips and seams to wander.'
      : '';
  const borderText = bIn > 0 ? ` The border is ${bIn} inches wide, ${borderPhrase}.` : '';
  const layoutText = replaced
    ? ` Composed without a regular block grid (${freeform}).${borderText}`
    : spec.block.trace
    ? ` The block is cut to shapes traced from a reference, curves and all. Set ${settingPhrase}.${borderText}`
    : ` The block is ${spec.block.grid * spec.block.grid} squares (${spec.block.grid} by ${spec.block.grid}), ${symPhrase}. Set ${settingPhrase}.${borderText}`;

  const periodText = `No. ${spec.catalogNo} — "${spec.name}." Tufted of ${roles.length} colors (${roles.join(', ')}). It is well to keep the ${roles[roles.length - 1] || 'light'} the same throughout.${layoutText}${replaced ? '' : modeNote} Any odds and ends may be used for the light if care is taken to keep them near the same shade. Rug ${spec.rug.widthIn} × ${spec.rug.heightIn} inches (${spec.rug.shape}).`;

  // Count only what shows (layered designs hide pieces underneath), numbered like the color-by-number sheet
  const areas = visibleAreas(shapes, spec.rug.widthIn, spec.rug.heightIn);
  const yarnRows = roles.filter((r) => areas[r] > 0).map((role) => [role, areas[role]]).map(([role, sqIn]) => ({
    number: roles.indexOf(role) + 1,
    role,
    color: spec.palette.roles[role] || '#000000',
    areaSqIn: round(sqIn, 1),
    cutGrams: Math.round(sqIn * 1.8),
    loopGrams: Math.round(sqIn * 1.4),
  }));

  return { periodText, yarnRows };
}

function renderSvgString(spec, shapes, viewMode, mirrored, forDownload = false) {
  const w = round(spec.rug.widthIn, 3);
  const h = round(spec.rug.heightIn, 3);
  const sizeAttrs = forDownload
    ? `width="${w}in" height="${h}in"`
    : `width="100%" height="100%" preserveAspectRatio="xMidYMid meet"`;
  const mirrorAttr = mirrored ? ` transform="translate(${w} 0) scale(-1 1)"` : '';

  if (viewMode === 'pounce') {
    const seen = new Set();
    const dots = [];
    for (const s of shapes) {
      const ring = s.rings[0];
      for (let i = 0; i < ring.length - 1; i++) {
        const [x1, y1] = ring[i];
        const [x2, y2] = ring[i + 1];
        const len = Math.hypot(x2 - x1, y2 - y1);
        const steps = Math.max(1, Math.round(len / 0.45));
        for (let k = 0; k < steps; k++) {
          const x = round(x1 + ((x2 - x1) * k) / steps, 2);
          const y = round(y1 + ((y2 - y1) * k) / steps, 2);
          const key = `${Math.round(x * 10)},${Math.round(y * 10)}`;
          if (!seen.has(key)) {
            seen.add(key);
            dots.push(`  <circle cx="${x}" cy="${y}" r="0.06" fill="#1c1917"/>`);
          }
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" ${sizeAttrs}><rect width="${w}" height="${h}" fill="#ffffff"/><g${mirrorAttr}>${dots.join('')}</g></svg>`;
  }

  if (viewMode === 'stencil') {
    const paths = shapes
      .map((s) => {
        const d = s.rings[0].map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${round(x, 3)} ${round(y, 3)}`).join(' ') + ' Z';
        const fill = spec.palette.roles[s.role] || '#1c1917';
        return `<path d="${d}" fill="${fill}" fill-opacity="0.22" stroke="${fill}" stroke-width="0.14"/>`;
      })
      .join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" ${sizeAttrs}><rect width="${w}" height="${h}" fill="#ffffff"/><g${mirrorAttr}>${paths}</g></svg>`;
  }

  if (viewMode === 'cbn') {
    const roles = Array.from(new Set(shapes.map((s) => s.role)));
    const roleNum = Object.fromEntries(roles.map((r, i) => [r, i + 1]));
    const items = shapes
      .map((s) => {
        const d = s.rings[0].map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${round(x, 3)} ${round(y, 3)}`).join(' ') + ' Z';
        let label = '';
        if (shapeArea(s) >= 1.5) {
          const [cx, cy] = ringCentroid(s.rings[0]);
          const lx = mirrored ? round(w - cx, 3) : cx;
          label = `<text x="${lx}" y="${cy}" text-anchor="middle" dominant-baseline="central" font-family="monospace" font-size="0.95" fill="#1c1917">${roleNum[s.role]}</text>`;
        }
        return `<path d="${d}" fill="#ffffff" stroke="#1c1917" stroke-width="0.08"${mirrorAttr}/>${label}`;
      })
      .join('');
    const rowH = 1.3;
    const legendH = round(0.8 + Math.ceil(roles.length / 2) * rowH, 3);
    const colW = w / 2;
    const legend = roles
      .map((r, i) => {
        const lx = round(0.6 + (i % 2) * colW, 3);
        const ly = round(h + 0.6 + Math.floor(i / 2) * rowH, 3);
        const fill = spec.palette.roles[r] || '#1c1917';
        return `<rect x="${lx}" y="${ly}" width="0.9" height="0.9" fill="${fill}" stroke="#1c1917" stroke-width="0.04"/><text x="${round(lx + 1.2, 3)}" y="${round(ly + 0.45, 3)}" dominant-baseline="central" font-family="monospace" font-size="0.75" fill="#1c1917">${i + 1} = ${r}</text>`;
      })
      .join('');
    const fullH = round(h + legendH, 3);
    const sz = forDownload ? `width="${w}in" height="${fullH}in"` : sizeAttrs;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${fullH}" ${sz}><rect width="${w}" height="${fullH}" fill="#ffffff"/>${items}${legend}</svg>`;
  }

  // Flat solid-fill graphic design (default)
  const paths = shapes
    .map((s) => {
      const d = s.rings[0].map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${round(x, 3)} ${round(y, 3)}`).join(' ') + ' Z';
      const fill = spec.palette.roles[s.role] || '#1c1917';
      return `<path d="${d}" fill="${fill}" shape-rendering="geometricPrecision"/>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" ${sizeAttrs}><g${mirrorAttr}>${paths}</g></svg>`;
}

// ============================================================================
// 6. FULL STUDIO UI (Phases 1–6)
// ============================================================================
// Starting points to iterate from: historic Winterthur seeds and modern quilting traditions.
// Each sets the block, layout, border, mode and palette, plus a seed for the random choices.
const SEED_LIBRARY = [
  { id: 'winterthur-1894', group: 'Winterthur (historic)', name: 'Winterthur 1894 · Shoofly', note: 'The studio default: Shoofly blocks joined edge to edge with a plain border.', preset: { blockId: 'shoofly', setting: 'straight', borderStyle: 'plain', mode: 'strict', paletteId: 'indigo-madder' } },
  { id: 'olympia-1894', group: 'Winterthur (historic)', name: 'Olympia Clipping (1894)', note: 'Three values, one held constant; fence-rail setting.', preset: { blockId: 'olympia', setting: 'fence-rail', borderStyle: 'plain', mode: 'strict', paletteId: 'diamond-dyes' } },
  { id: 'uncle-sam-1894', group: 'Winterthur (historic)', name: "Uncle Sam's Favorite (1894)", note: 'Medium cross, dark half-squares, light remainder; worm-fence setting.', preset: { blockId: 'uncle-sams-favorite', setting: 'worm-fence', borderStyle: 'plain', mode: 'strict', paletteId: 'diamond-dyes' } },
  { id: 'churn-dash-1890s', group: 'Winterthur (historic)', name: 'Churn Dash, sashed', note: 'Churn Dash blocks set with sashing strips and corner squares.', preset: { blockId: 'churn-dash', setting: 'sashing', borderStyle: 'plain', mode: 'strict', paletteId: 'hooked-1920s' } },
  { id: 'barn-raising', group: 'Winterthur (historic)', name: 'Log Cabin, Barn Raising', note: 'Log cabin blocks turned outward from the centre.', preset: { blockId: 'log-cabin', setting: 'barn-raising', borderStyle: 'sawtooth', mode: 'strict', paletteId: 'hooked-1920s' } },
  { id: 'ohio-star-medallion', group: 'Winterthur (historic)', name: 'Ohio Star Medallion', note: 'A central star framed by successive borders.', preset: { blockId: 'ohio-star', setting: 'medallion', borderStyle: 'piano-keys', mode: 'strict', paletteId: 'indigo-madder' } },
  { id: 'gees-bend-housetop', group: 'Modern', name: "Gee's Bend Housetop", note: 'Improvised concentric squares, after the Housetop quilts of Gee\'s Bend.', preset: { blockId: 'nine-patch', setting: 'straight', borderStyle: 'none', mode: 'improvisational', gridJitter: 30, stripVariance: 30, symmetryBreak: 80, colorRuleBreak: 25, paletteId: 'gees-bend-denim' } },
  { id: 'bricklayer-improv', group: 'Modern', name: 'Bricklayer / Improv Strips', note: 'Irregular hand-cut strips, wider and narrower as they come.', preset: { blockId: 'nine-patch', setting: 'straight', borderStyle: 'none', mode: 'improvisational', gridJitter: 20, stripVariance: 80, symmetryBreak: 20, colorRuleBreak: 30, paletteId: 'gees-bend-denim' } },
  { id: 'wonky-log-cabin', group: 'Modern', name: 'Wonky Log Cabin', note: 'Log cabin blocks pieced off-square, no border.', preset: { blockId: 'log-cabin', setting: 'straight', borderStyle: 'none', mode: 'improvisational', gridJitter: 55, stripVariance: 40, symmetryBreak: 30, colorRuleBreak: 35, paletteId: 'modern-solids' } },
  { id: 'wonky-stars', group: 'Modern', name: 'Wonky Stars', note: 'Sawtooth stars with the points slightly off.', preset: { blockId: 'sawtooth-star', setting: 'straight', borderStyle: 'none', mode: 'improvisational', gridJitter: 45, stripVariance: 30, symmetryBreak: 20, colorRuleBreak: 20, paletteId: 'modern-solids' } },
  { id: 'swiss-cross', group: 'Modern', name: 'Swiss Cross / Plus', note: 'Bold plus signs on a quiet ground, no border.', preset: { blockId: 'modern-plus', setting: 'alternate-plain', borderStyle: 'none', mode: 'strict', paletteId: 'scandi-minimal' } },
  { id: 'modern-chevron', group: 'Modern', name: 'Chevron', note: 'Half-square triangles turned into zigzag rows.', preset: { blockId: 'modern-chevron', setting: 'straight', borderStyle: 'none', mode: 'strict', paletteId: 'modern-solids' } },
  { id: 'bauhaus-circles', group: 'Modern', name: 'Bauhaus Quarter Circles', note: 'Quarter circles in primary colours, edge to edge.', preset: { blockId: 'modern-bauhaus', setting: 'straight', borderStyle: 'none', mode: 'strict', paletteId: 'bauhaus-primary' } },
  { id: 'geese-in-flight', group: 'Modern', name: 'Geese in Flight', note: 'Flying geese columns with plenty of negative space.', preset: { blockId: 'modern-geese', setting: 'strippy', borderStyle: 'none', mode: 'strict', paletteId: 'scandi-minimal' } },
  { id: 'economy-grid', group: 'Modern', name: 'Economy Grid', note: 'Square-in-square economy blocks in solids.', preset: { blockId: 'modern-economy', setting: 'straight', borderStyle: 'none', mode: 'strict', paletteId: 'modern-solids' } },
  { id: 'modern-crazy', group: 'Modern', name: 'Modern Crazy Quilt', note: 'Crazy-quilt shards in solids, fairly even pieces.', preset: { blockId: 'nine-patch', setting: 'straight', borderStyle: 'plain', mode: 'chaotic', chaoticSub: 'crazy', pieces: 26, evenness: 45, paletteId: 'bauhaus-primary' } },
  { id: 'fractured', group: 'Modern', name: 'Fractured Planes', note: 'Straight cuts across the whole quilt, after modern "slash" quilts.', preset: { blockId: 'nine-patch', setting: 'straight', borderStyle: 'none', mode: 'chaotic', chaoticSub: 'fracture', pieces: 22, paletteId: 'modern-solids' } },
];

const INITIAL_SOURCES = [
  {
    id: 'src_olympia',
    title: 'Olympia Quilt Block Clipping (1894)',
    callNumber: 'Doc. 440',
    repository: 'Winterthur Library',
    transcription: 'Three values — dark, medium and light — one held constant across the quilt. Set with plain squares or half-squares for a fence-rail effect.',
    presetBlock: 'olympia',
    presetSetting: 'fence-rail',
  },
  {
    id: 'src_unclesam',
    title: "Uncle Sam's Favorite (1894)",
    callNumber: 'NK2799 F60',
    repository: 'Winterthur Library',
    transcription: 'Two colors, or medium cross, dark half-squares, light remainder. Set with plain blocks, strips or worm fence.',
    presetBlock: 'uncle-sams-favorite',
    presetSetting: 'worm-fence',
  },
];

export default function PatternRecipesStudio() {
  const [tab, setTab] = useState('studio');
  // Two generators: quilt patterns and paper cuts
  const [generator, setGenerator] = useState(() => {
    try {
      const v = localStorage.getItem('prs.generator');
      return ['cuts', 'iso', 'rug', 'gallery'].includes(v) ? v : 'quilt';
    } catch {
      return 'quilt';
    }
  });
  useEffect(() => {
    try { localStorage.setItem('prs.generator', generator); } catch { /* ignore */ }
  }, [generator]);
  // Phones: the settings sidebar becomes a slide-up panel
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mode, setMode] = useState('strict');
  const [chaoticSub, setChaoticSub] = useState('crazy');
  const [blockId, setBlockId] = useState('shoofly');
  const [grid, setGrid] = useState(3);
  const [blockSizeIn, setBlockSizeIn] = useState(12);
  const [scaleMix, setScaleMix] = useState('even');
  const [colorVary, setColorVary] = useState(false);
  // chaotic blocks: which other blocks get mixed in, and how wild
  const [mixIds, setMixIds] = useState([]);
  const [mixRate, setMixRate] = useState(50);
  const [turnRate, setTurnRate] = useState(30);
  const [wonk, setWonk] = useState(0);
  const [creatorOpen, setCreatorOpen] = useState(null); // null | {} new | { rec } edit
  const [refId, setRefId] = useState(null);
  const [refVariation, setRefVariation] = useState(0);
  const [importOpen, setImportOpen] = useState(false);
  const [symmetry, setSymmetry] = useState('D4');
  const [setting, setSetting] = useState('straight');
  const [borderStyle, setBorderStyle] = useState('plain');
  const [rugIdx, setRugIdx] = useState(0);
  const [paletteId, setPaletteId] = useState('indigo-madder');
  const [customRoles, setCustomRoles] = useState({ ...PALETTES.find((x) => x.id === 'indigo-madder').roles });
  const [savedPalettes, setSavedPalettes] = useState(loadSavedPalettes);
  const [paletteCount, setPaletteCount] = useState(0);
  const allPalettes = useMemo(() => [...PALETTES, ...savedPalettes], [savedPalettes]);
  useEffect(() => {
    try { localStorage.setItem(SAVED_PALETTES_KEY, JSON.stringify(savedPalettes)); } catch { /* private mode: keep in memory */ }
  }, [savedPalettes]);
  const [seed, setSeed] = useState('winterthur-1894');
  const [briefInput, setBriefInput] = useState('');
  const [batchCount, setBatchCount] = useState(12);

  // Fine chaos sliders
  const [gridJitter, setGridJitter] = useState(35);
  const [stripVariance, setStripVariance] = useState(45);
  const [symmetryBreak, setSymmetryBreak] = useState(20);
  const [colorRuleBreak, setColorRuleBreak] = useState(20);
  const [pieces, setPieces] = useState(22);
  const [evenness, setEvenness] = useState(0);

  // Preview toggles
  const [viewMode, setViewMode] = useState('flat');
  const [mirrored, setMirrored] = useState(false);
  const [instructionsOnly, setInstructionsOnly] = useState(false);

  // Library, Lineage & Sources state
  const [activeId, setActiveId] = useState(null);
  const [library, setLibrary] = useState(loadLibrary);
  // Continue numbering after the highest saved pattern so ids never collide
  const [catalogSeq, setCatalogSeq] = useState(() =>
    library.reduce((m, r) => Math.max(m, (Number(r.spec.catalogNo) || 0) + 1), 1001)
  );
  const [storageOk, setStorageOk] = useState(true);
  const [lastTrashed, setLastTrashed] = useState(null); // { recs, at } for Undo
  const [tombstones, setTombstones] = useState(loadTombstones);

  useEffect(() => {
    setStorageOk(saveLibrary(library));
  }, [library]);

  useEffect(() => {
    try { localStorage.setItem(TOMBSTONES_KEY, JSON.stringify(tombstones)); } catch { /* keep in memory */ }
  }, [tombstones]);

  // ---- Cloud sync (Supabase): sign in on each device and the gallery follows you ----
  const [session, setSession] = useState(null);
  const cutsLib = useSyncedCollection({ storageKey: 'prs.cuts.v1', table: 'cut_library', session });
  const cutDesigns = useMemo(() => cutsLib.items.filter((r) => r.spec.type === 'design'), [cutsLib.items]);
  const isoLib = useSyncedCollection({ storageKey: 'prs.iso.v1', table: 'iso_library', session });
  // Blocks the user added from images (synced like the gallery)
  const blocksLib = useSyncedCollection({ storageKey: 'prs.blocks.v1', table: 'quilt_blocks', session });
  const myBlocks = useMemo(() => blocksLib.items.filter((b) => b.spec.kind !== 'layout'), [blocksLib.items]);
  const myLayouts = useMemo(() => blocksLib.items.filter((b) => b.spec.kind === 'layout'), [blocksLib.items]);
  const isoDesigns = useMemo(() => isoLib.items.filter((r) => r.spec.type === 'iso'), [isoLib.items]);
  // rugs made in the Rug editor from designs of every tool
  const rugLib = useSyncedCollection({ storageKey: 'prs.rugs.v1', table: 'rug_library', session });
  const [isoIntent, setIsoIntent] = useState(null);
  const clearIsoIntent = useCallback(() => setIsoIntent(null), []);
  const [cutsIntent, setCutsIntent] = useState(null);
  const clearCutsIntent = useCallback(() => setCutsIntent(null), []);
  const [notice, setNotice] = useState(null);
  useEffect(() => {
    if (!notice) return undefined;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);
  const [accountOpen, setAccountOpen] = useState(false);
  const [syncState, setSyncState] = useState({ status: 'idle', at: 0, error: '' });
  const libraryRef = useRef(library);
  const tombsRef = useRef(tombstones);
  const syncedSigRef = useRef('');
  const syncingRef = useRef(false);
  const againRef = useRef(false);
  libraryRef.current = library;
  tombsRef.current = tombstones;

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const syncNow = useCallback(async () => {
    if (!session) return;
    if (syncingRef.current) { againRef.current = true; return; }
    syncingRef.current = true;
    setSyncState((st) => ({ ...st, status: 'syncing', error: '' }));
    try {
      do {
        againRef.current = false;
        const remote = await fetchRemote();
        const merged = mergeLibraries(libraryRef.current, tombsRef.current, remote);
        if (merged.push.length) await pushRows(merged.push);
        // Keep each design's thumbnail if we already drew it
        const thumbs = new Map(libraryRef.current.map((r) => [r.id, r.thumbSvg]));
        const lib = merged.library
          .map((r) => ({ ...r, thumbSvg: thumbs.get(r.id) || thumbFor(r.spec) }))
          .sort((a, b) => (b.spec.catalogNo || 0) - (a.spec.catalogNo || 0) || (b.updatedAt || 0) - (a.updatedAt || 0));
        const sig = syncSignature(lib, merged.tombstones);
        if (sig !== syncSignature(libraryRef.current, tombsRef.current)) {
          setLibrary(lib);
          setTombstones(merged.tombstones);
          setCatalogSeq((seq) => lib.reduce((m, r) => Math.max(m, (Number(r.spec.catalogNo) || 0) + 1), seq));
        }
        syncedSigRef.current = sig;
      } while (againRef.current);
      setSyncState({ status: 'ok', at: Date.now(), error: '' });
    } catch (e) {
      setSyncState((st) => ({ ...st, status: 'error', error: e?.message || String(e) }));
    } finally {
      syncingRef.current = false;
    }
  }, [session]);

  // Sync when signed in, a little after each change, when the app comes back to the front, and every minute
  useEffect(() => {
    if (!session) return undefined;
    syncNow();
    const onFront = () => { if (document.visibilityState === 'visible') syncNow(); };
    document.addEventListener('visibilitychange', onFront);
    window.addEventListener('focus', onFront);
    const iv = setInterval(onFront, 60000);
    return () => {
      document.removeEventListener('visibilitychange', onFront);
      window.removeEventListener('focus', onFront);
      clearInterval(iv);
    };
  }, [session, syncNow]);

  useEffect(() => {
    if (!session) return undefined;
    if (syncSignature(library, tombstones) === syncedSigRef.current) return undefined;
    const t = setTimeout(syncNow, 1200);
    return () => clearTimeout(t);
  }, [library, tombstones, session, syncNow]);

  useEffect(() => {
    if (!lastTrashed) return undefined;
    const t = setTimeout(() => setLastTrashed(null), 7000);
    return () => clearTimeout(t);
  }, [lastTrashed]);

  const trashRecord = (rec) => {
    const index = library.findIndex((x) => x.id === rec.id);
    if (index < 0) return;
    setLibrary((prev) => prev.filter((x) => x.id !== rec.id));
    setTombstones((t) => ({ ...t, [rec.id]: Date.now() }));
    if (activeId === rec.id) setActiveId(null);
    setLastTrashed({ recs: [{ rec, index }], at: Date.now() });
  };

  const undoTrash = () => {
    if (!lastTrashed) return;
    setLibrary((prev) => {
      const next = [...prev];
      for (const { rec, index } of [...lastTrashed.recs].sort((a, b) => a.index - b.index)) {
        if (!next.some((x) => x.id === rec.id)) next.splice(Math.min(index, next.length), 0, { ...rec, updatedAt: Date.now() });
      }
      return next;
    });
    setTombstones((t) => {
      const n = { ...t };
      for (const { rec } of lastTrashed.recs) delete n[rec.id];
      return n;
    });
    setLastTrashed(null);
  };
  const [sources, setSources] = useState(INITIAL_SOURCES);
  const [newSrc, setNewSrc] = useState({ title: '', callNumber: '', repository: 'Winterthur Library', transcription: '' });

  const paletteName = allPalettes.find((p) => p.id === paletteId)?.name || (paletteId === 'generated' ? 'Generated' : 'Custom');

  const makeSpec = (opts = {}) => {
    const useSeed = opts.seed ?? seed;
    const rng = createRng(useSeed);
    const catNo = opts.catalogNo ?? catalogSeq;
    const rugPreset = RUG_PRESETS[opts.rugIdx ?? rugIdx];
    const useBlockId = opts.blockId ?? blockId;
    const useGrid = opts.grid ?? grid;
    const useSym = opts.symmetry ?? symmetry;
    const useSetting = opts.setting ?? setting;
    const useMode = opts.mode ?? mode;
    const useSub = opts.chaoticSub ?? chaoticSub;
    const resolve = (id, label) => {
      const mine = String(id).startsWith('mine:') ? myBlocks.find((b) => `mine:${b.id}` === id) : null;
      return mine
        ? JSON.parse(JSON.stringify(mine.spec.block))
        : buildBlock(rng.fork(label), String(id).startsWith('mine:') ? 'shoofly' : id, useGrid, useSym);
    };
    const block = resolve(useBlockId, 'blk');
    const blockMix = useMode === 'chaotic' && useSub === 'blocks'
      ? mixIds.filter((id) => id !== useBlockId && (TRADITIONAL_BLOCKS[id] || myBlocks.some((b) => `mine:${b.id}` === id))).map((id, i) => resolve(id, `mix${i}`))
      : [];
    return {
      id: `pat_${useSeed}_${catNo}_${uid()}`,
      catalogNo: catNo,
      name: opts.name ?? (briefInput.trim() || generateName(rng.fork('name'))),
      seed: useSeed,
      rug: { widthIn: rugPreset.w, heightIn: rugPreset.h, shape: rugPreset.shape },
      block,
      setting: {
        type: useSetting,
        blockSizeIn: opts.blockSizeIn ?? blockSizeIn,
        scaleMix: opts.scaleMix ?? scaleMix,
        colorVary: opts.colorVary ?? colorVary,
        ...(blockMix.length ? { blockMix } : {}),
        borderIn: borderStyle === 'none' ? 0 : 3,
        borderStyle,
        borderRole: 'dark',
      },
      palette: {
        name: paletteName,
        roles: { ...customRoles },
      },
      chaos: {
        mode: useMode,
        chaoticSub: useSub,
        gridJitter,
        stripVariance,
        symmetryBreak,
        colorRuleBreak,
        pieces,
        evenness,
        ...(useSub === 'blocks' ? { mixRate, turnRate, wonk } : {}),
        ...(useSub === 'reference' && useMode === 'chaotic' ? (() => {
          const ref = myLayouts.find((r) => r.id === (opts.refId ?? refId)) || myLayouts[0];
          return ref ? { reference: { id: ref.id, name: ref.spec.name, tree: ref.spec.tree, roles: ref.spec.roles, trace: ref.spec.trace, aspect: ref.spec.aspect }, refVariation: opts.refVariation ?? refVariation } : {};
        })() : {}),
      },
      constraints: { minFeatureIn: MIN_FEATURE_IN, maxColors: 8 },
      parentId: opts.parentId,
      source: opts.source,
    };
  };

  const activeRecord = useMemo(() => library.find((r) => r.id === activeId) || null, [library, activeId]);

  const currentSpec = useMemo(() => {
    if (activeRecord) return { ...activeRecord.spec, palette: { name: paletteName, roles: { ...customRoles } } };
    return makeSpec();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRecord, seed, blockId, mixIds, mixRate, turnRate, wonk, myBlocks, myLayouts, refId, refVariation, colorVary, blockSizeIn, scaleMix, grid, symmetry, setting, borderStyle, rugIdx, customRoles, paletteName, catalogSeq, mode, chaoticSub, gridJitter, stripVariance, symmetryBreak, colorRuleBreak, pieces, evenness, briefInput]);

  const fieldReplaced = layoutReplaced(currentSpec.chaos);

  useEffect(() => {
    if (!settingsOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setSettingsOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [settingsOpen]);

  // Opening a saved pattern loads its colors and settings into the sidebar, so what you see is that pattern
  // and changing one control starts from it rather than from whatever the sidebar held before.
  const selectRecord = (rec) => {
    setGenerator('quilt');
    const sp = rec.spec;
    setActiveId(rec.id);
    setTab('studio');
    setCustomRoles({ ...sp.palette.roles });
    setPaletteId(allPalettes.find((p) => p.name === sp.palette.name)?.id || 'custom');
    setSeed(sp.seed);
    setMode(sp.chaos.mode);
    setChaoticSub(sp.chaos.chaoticSub);
    setGridJitter(sp.chaos.gridJitter);
    setStripVariance(sp.chaos.stripVariance);
    setSymmetryBreak(sp.chaos.symmetryBreak);
    setColorRuleBreak(sp.chaos.colorRuleBreak);
    setPieces(sp.chaos.pieces ?? 22);
    setEvenness(sp.chaos.evenness ?? 0);
    setSetting(sp.setting.type);
    setBorderStyle(sp.setting.borderStyle);
    const ri = RUG_PRESETS.findIndex((r) => r.w === sp.rug.widthIn && r.h === sp.rug.heightIn && r.shape === sp.rug.shape);
    if (ri >= 0) setRugIdx(ri);
    setGrid(sp.block.grid);
    setSymmetry(sp.block.symmetry);
  };

  const currentComputed = useMemo(() => {
    const base = buildSettingShapes(currentSpec);
    const shapes = applyChaos(base, currentSpec);
    const constraints = validateShapes(shapes, currentSpec);
    const { periodText, yarnRows } = buildRecipe(currentSpec, shapes);
    const previewSvg = renderSvgString(currentSpec, shapes, viewMode, mirrored, false);
    return { shapes, constraints, periodText, yarnRows, previewSvg };
  }, [currentSpec, viewMode, mirrored]);

  // Pick a starting seed (historic or modern): applies its whole preset, then batches iterate from it
  const [seedPresetId, setSeedPresetId] = useState('winterthur-1894');
  const applySeedPreset = (id, { randomize = false } = {}) => {
    if (String(id).startsWith('mine:')) {
      // one of the user's own references: a block in a plain grid, or a whole quilt to vary
      const rec = blocksLib.items.find((x) => `mine:${x.id}` === id);
      if (!rec) return;
      setSeedPresetId(id);
      if (rec.spec.kind === 'layout') {
        setMode('chaotic');
        setChaoticSub('reference');
        setRefId(rec.id);
        if (randomize || refVariation === 0) setRefVariation(35);
      } else {
        setBlockId(id);
        setMode('strict');
        setSetting('straight');
      }
      setBorderStyle('none');
      if (rec.spec.colors) setCustomRoles({ ...rec.spec.colors });
      const slug = rec.spec.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'reference';
      setSeed(randomize ? `${slug}-${Math.floor(Math.random() * 100000)}` : slug);
      setActiveId(null);
      return;
    }
    const sd = SEED_LIBRARY.find((x) => x.id === id);
    if (!sd) return;
    const pr = sd.preset;
    setSeedPresetId(id);
    setBlockId(pr.blockId);
    setSetting(pr.setting);
    setBorderStyle(pr.borderStyle);
    setMode(pr.mode);
    if (pr.chaoticSub) setChaoticSub(pr.chaoticSub);
    if (pr.gridJitter != null) setGridJitter(pr.gridJitter);
    if (pr.stripVariance != null) setStripVariance(pr.stripVariance);
    if (pr.symmetryBreak != null) setSymmetryBreak(pr.symmetryBreak);
    if (pr.colorRuleBreak != null) setColorRuleBreak(pr.colorRuleBreak);
    if (pr.pieces != null) setPieces(pr.pieces);
    if (pr.evenness != null) setEvenness(pr.evenness);
    if (pr.paletteId) handleSelectPalette(pr.paletteId);
    setSeed(randomize ? `${sd.id}-${Math.floor(Math.random() * 100000)}` : sd.id);
    setActiveId(null);
  };
  const randomSeedPreset = () => {
    const others = SEED_LIBRARY.filter((x) => x.id !== seedPresetId);
    applySeedPreset(others[Math.floor(Math.random() * others.length)].id, { randomize: true });
  };

  const handleSelectPalette = (id) => {
    setPaletteId(id);
    const found = allPalettes.find((p) => p.id === id);
    if (found) setCustomRoles({ ...found.roles });
  };

  const handleGeneratePalette = () => {
    const n = paletteCount + 1;
    setPaletteCount(n);
    const { roles } = generatePalette(`${seed}:${n}:${Date.now()}`);
    setPaletteId('generated');
    setCustomRoles(roles);
  };

  const handleSavePalette = () => {
    const name = window.prompt('Name this palette', `My Palette ${savedPalettes.length + 1}`);
    if (!name || !name.trim()) return;
    const id = `saved-${Date.now()}`;
    setSavedPalettes((prev) => [...prev, { id, name: name.trim().slice(0, 40), roles: { ...customRoles } }]);
    setPaletteId(id);
  };

  // A palette made in another generator (e.g. the isometric editor) joins the shared list
  const addPalette = ({ name, roles }) => {
    const id = `saved-${Date.now()}`;
    setSavedPalettes((prev) => [...prev, { id, name, roles: { ...roles } }]);
    return id;
  };

  const handleDeletePalette = (id) => {
    setSavedPalettes((prev) => prev.filter((p) => p.id !== id));
    if (paletteId === id) setPaletteId('custom');
  };

  const handleBriefChange = (val) => {
    setBriefInput(val);
    setActiveId(null);
    const tokens = val.toLowerCase().split(/\s+/).map((t) => t.replace(/[^a-z]/g, ''));
    for (const tok of tokens) {
      const hit = BRIEF_MAP[tok] || (tok.endsWith('s') ? BRIEF_MAP[tok.slice(0, -1)] : undefined);
      if (!hit) continue;
      if (hit.setting) setSetting(hit.setting);
      if (hit.blockId) setBlockId(hit.blockId);
      if (hit.symmetry) setSymmetry(hit.symmetry);
      if (hit.mode) setMode(hit.mode);
      if (hit.borderStyle) setBorderStyle(hit.borderStyle);
      if (hit.gridJitter != null) setGridJitter(hit.gridJitter);
    }
  };

  const handleGenerateBatch = (override = {}) => {
    const count = Math.max(1, Math.min(100, Math.round(override.count ?? batchCount) || 1));
    const brief = briefInput.trim();
    const batch = [];
    for (let i = 0; i < count; i++) {
      const catNo = catalogSeq + i;
      const itemSeed = `${override.seedPrefix ?? seed}-${catNo}`;
      const spec = makeSpec({
        seed: itemSeed,
        catalogNo: catNo,
        name: override.name ? `${override.name} #${i + 1}` : brief && count > 1 ? `${brief} #${i + 1}` : undefined,
        blockId: override.blockId,
        setting: override.setting,
        source: override.source,
      });
      const shapes = applyChaos(buildSettingShapes(spec), spec);
      const constraints = validateShapes(shapes, spec);
      const { periodText } = buildRecipe(spec, shapes);
      spec.recipeText = periodText;
      spec.createdAt = Date.now() + i;
      batch.push({
        id: spec.id,
        spec,
        constraints,
        favorite: false,
        thumbSvg: renderSvgString(spec, shapes, 'flat', false, false),
        updatedAt: Date.now(),
      });
    }
    setLibrary((prev) => [...batch.reverse(), ...prev]);
    if (settingsOpen) {
      setSettingsOpen(false);
      setGenerator('gallery');
    }
    setCatalogSeq((n) => n + count);
    if (batch.length > 0) setActiveId(batch[batch.length - 1].id);
  };

  const handleMakeDriftCopies = (parentSpec) => {
    const copies = [];
    for (let i = 0; i < 3; i++) {
      const catNo = catalogSeq + i;
      const rng = createRng(`${parentSpec.seed}:drift:${catNo}`);
      const nextBlock = {
        ...parentSpec.block,
        cells: parentSpec.block.cells.map((c) => ({ ...c, roles: [...c.roles] })),
      };
      if (nextBlock.cells.length > 0) {
        const idx = rng.int(0, nextBlock.cells.length - 1);
        nextBlock.cells[idx].unit = rng.pick(ALL_UNIT_IDS);
        nextBlock.cells[idx].rotation = rng.pick([0, 90, 180, 270]);
      }
      const childSpec = {
        ...parentSpec,
        id: `pat_${parentSpec.seed}_c${catNo}_${uid()}`,
        catalogNo: catNo,
        name: `${parentSpec.name} (Copy ${i + 1})`,
        seed: `${parentSpec.seed}:c${catNo}`,
        block: nextBlock,
        parentId: parentSpec.id,
      };
      const shapes = applyChaos(buildSettingShapes(childSpec), childSpec);
      const constraints = validateShapes(shapes, childSpec);
      const { periodText } = buildRecipe(childSpec, shapes);
      childSpec.recipeText = periodText;
      childSpec.createdAt = Date.now() + i;
      copies.push({
        id: childSpec.id,
        spec: childSpec,
        constraints,
        favorite: false,
        thumbSvg: renderSvgString(childSpec, shapes, 'flat', false, false),
        updatedAt: Date.now(),
      });
    }
    setLibrary((prev) => [...copies.reverse(), ...prev]);
    setCatalogSeq((n) => n + 3);
  };

  const downloadFile = (filename, content, mime) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const lineageRows = useMemo(() => {
    const ids = new Set(library.map((r) => r.id));
    const kids = new Map();
    const byNo = (x, y) => x.spec.catalogNo - y.spec.catalogNo;
    for (const r of [...library].sort(byNo)) {
      const p = r.spec.parentId;
      if (p && ids.has(p)) kids.set(p, [...(kids.get(p) || []), r]);
    }
    const out = [];
    const walk = (r, depth) => {
      out.push({ rec: r, depth });
      for (const k of kids.get(r.id) || []) walk(k, depth + 1);
    };
    for (const r of [...library].sort(byNo)) if (!r.spec.parentId || !ids.has(r.spec.parentId)) walk(r, 0);
    return out;
  }, [library]);


  return (
    <div data-gen={generator} className="h-[100dvh] w-full flex flex-col overflow-hidden bg-[#EEF0EA] text-stone-900 font-sans">
      <header className="shrink-0 px-3 md:px-5 pt-2.5 pb-2 md:pt-3.5 md:pb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 md:gap-5 min-w-0">
          <span className="hidden lg:inline font-display font-extrabold text-[22px] tracking-[-0.035em] whitespace-nowrap">pattern recipes</span>
          <div className="flex gap-1 sm:gap-1.5 md:gap-2 text-[13px] sm:text-sm shrink-0" role="tablist" aria-label="Generator">
            {[
              { id: 'quilt', label: 'Quilt', short: 'Quilt', icon: Grid, pill: '#0E5E6F', bg: '#0E5E6F', fg: '#fff' },
              { id: 'cuts', label: 'Paper Cuts', short: 'Cuts', icon: Scissors, pill: '#C2285A', bg: '#C2285A', fg: '#fff' },
              { id: 'iso', label: 'Isometric', short: 'Iso', icon: Box, pill: '#E0A51E', bg: '#FFC43D', fg: '#141518' },
              { id: 'rug', label: 'Rug', short: 'Rug', icon: Layers, pill: '#6A4BD8', bg: '#6A4BD8', fg: '#fff' },
              { id: 'gallery', label: `Gallery ${library.length + cutDesigns.length + isoDesigns.length}`, short: 'Gallery', icon: Images, pill: '#141518', bg: '#141518', fg: '#fff' },
            ].map(({ id, label, short, icon: Icon, pill, bg, fg }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={generator === id}
                onClick={() => { setGenerator(id); setSettingsOpen(false); }}
                style={{ '--pill': pill, '--pill-bg': bg, '--pill-fg': fg }}
                className="gen-pill px-2 sm:px-2.5 lg:px-4 py-1.5 md:py-2 flex items-center gap-1.5"
              >
                <Icon className="hidden sm:block w-4 h-4" />
                <span className="sm:hidden">{short}</span>
                <span className="hidden sm:inline">{label}</span>
              </button>
            ))}
          </div>
        </div>
        {/* Phones: settings button in the header; tabs move to the bottom bar */}
        <div className="md:hidden flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setAccountOpen(true)}
          className="p-2 rounded-xl border-2 border-stone-900 bg-white text-stone-900"
          aria-label={session ? 'Sync and account' : 'Sign in to sync'}
          title={session ? 'Sync and account' : 'Sign in to sync'}
        >
          {session ? (
            <Cloud className={`w-4 h-4 ${syncState.status === 'error' ? 'text-red-600' : syncState.status === 'syncing' ? 'animate-pulse' : 'text-emerald-700'}`} />
          ) : (
            <CloudOff className="w-4 h-4" />
          )}
        </button>
        {generator === 'quilt' && <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          className="md:hidden btn-cta !rounded-xl px-2 sm:px-3 py-1.5 text-sm flex items-center gap-1.5"
          aria-label="Settings"
        >
          <Sliders className="w-4 h-4" />
          <span className="hidden sm:inline">Settings</span>
        </button>}
        </div>
        <nav className="hidden md:flex items-center gap-2 text-sm">
          {generator === 'quilt' && (
            <div className="flex gap-1 mr-1">
              {[
                { id: 'studio', label: 'Studio', icon: Sliders },
                { id: 'lineage', label: 'Lineage', icon: GitBranch },
                { id: 'sources', label: `Sources (${sources.length})`, icon: BookOpen },
              ].map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  aria-current={tab === id ? 'true' : undefined}
                  className="sub-tab flex items-center gap-1.5"
                >
                  <Icon className="hidden xl:block w-4 h-4" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => setAccountOpen(true)}
            aria-label={session ? 'Sync and account' : 'Sign in to sync'}
            className="px-2.5 lg:px-3.5 py-2 rounded-[0.9rem] flex items-center gap-2 border-2 bg-white text-stone-900 border-stone-900 font-semibold hover:bg-stone-50"
          >
            {session ? (
              <Cloud className={`w-4 h-4 ${syncState.status === 'error' ? 'text-red-600' : syncState.status === 'syncing' ? 'animate-pulse' : 'text-emerald-700'}`} />
            ) : (
              <CloudOff className="w-4 h-4" />
            )}
            <span className="hidden lg:inline">{session ? (syncState.status === 'error' ? 'Sync problem' : 'Synced') : 'Sign in to sync'}</span>
          </button>
        </nav>
      </header>

      {/* Main Workspace */}
      {generator === 'gallery' ? (
        <Gallery
          quilts={library}
          cutDesigns={cutDesigns}
          isoDesigns={isoDesigns}
          onOpenIso={(rec) => { setIsoIntent({ record: rec }); setGenerator('iso'); }}
          onFavIso={(id, favorite) => isoLib.update(id, { favorite })}
          onTrashIso={(id) => isoLib.remove([id])}
          onRestoreIso={isoLib.restore}
          onOpenQuilt={selectRecord}
          onFavQuilt={(id) => setLibrary((prev) => prev.map((x) => (x.id === id ? { ...x, favorite: !x.favorite, updatedAt: Date.now() } : x)))}
          onTrashQuilt={trashRecord}
          onFavCut={(id, favorite) => cutsLib.update(id, { favorite })}
          onTrashCut={(id) => cutsLib.remove([id])}
          onRestoreCut={cutsLib.restore}
          onMoreLike={(spec) => { setCutsIntent({ view: 'generate', template: spec }); setGenerator('cuts'); }}
          onEditCut={(rec) => { setCutsIntent({ view: 'edit', edit: rec }); setGenerator('cuts'); }}
          onGoQuilt={() => setGenerator('quilt')}
          onGoCuts={() => setGenerator('cuts')}
          onGoIso={() => setGenerator('iso')}
        />
      ) : generator === 'rug' ? (
        <RugApp
          lib={rugLib}
          quilts={library}
          cutDesigns={cutDesigns}
          isoDesigns={isoDesigns}
          blocks={myBlocks}
          layouts={myLayouts}
          roles={customRoles}
          renderQuilt={thumbFor}
          onNotice={(text) => setNotice({ text, noOpen: true })}
        />
      ) : generator === 'iso' ? (
        <IsoApp
          lib={isoLib}
          palettes={allPalettes}
          intent={isoIntent}
          onIntentDone={clearIsoIntent}
          onAddPalette={addPalette}
          onKept={(n, updated) => setNotice({ text: updated ? 'Updated in the Gallery' : n > 1 ? `${n} shapes kept in the Gallery` : 'Kept in the Gallery' })}
        />
      ) : generator === 'cuts' ? (
        <CutsApp
          lib={cutsLib}
          palettes={allPalettes}
          intent={cutsIntent}
          onIntentDone={clearCutsIntent}
          onKept={(n, updated, kind) => setNotice(kind === 'cut'
            ? { text: updated ? 'Cut updated in your collection' : 'Saved to your cuts', noOpen: true }
            : { text: updated ? 'Updated in the Gallery' : n > 1 ? `${n} designs kept in the Gallery` : 'Kept in the Gallery' })}
        />
      ) : (
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Phones: dim the page behind the settings panel */}
        {settingsOpen && (
          <div
            className="md:hidden fixed inset-0 z-40 bg-black/40"
            onClick={() => setSettingsOpen(false)}
            aria-hidden="true"
          />
        )}
        {/* Left Control Sidebar (desktop) / slide-up settings panel (phones) */}
        <aside
          className={`${settingsOpen ? 'flex' : 'hidden'} md:flex flex-col fixed md:static inset-x-0 bottom-0 z-50 max-h-[85dvh] md:max-h-none rounded-t-2xl md:rounded-none shadow-2xl md:shadow-none w-full md:w-80 shrink-0 md:m-3 md:mr-0 md:rounded-3xl md:border-2 md:border-stone-900 gen-panel text-xs`}
          role={settingsOpen ? 'dialog' : undefined}
          aria-modal={settingsOpen ? 'true' : undefined}
          aria-label="Pattern settings"
        >
          {/* Phones: live preview + Done, so changes show while the panel is open */}
          <div className="md:hidden shrink-0 flex items-center gap-3 px-4 pt-2 pb-2 border-b border-stone-200">
            <div
              className="h-16 w-16 shrink-0 bg-gen-soft rounded flex items-center justify-center overflow-hidden [&>svg]:max-w-full [&>svg]:max-h-full [&>svg]:w-auto [&>svg]:h-full"
              dangerouslySetInnerHTML={{ __html: currentComputed.previewSvg }}
            />
            <div className="min-w-0 flex-1">
              <div className="font-serif text-sm truncate">“{currentSpec.name}”</div>
              <div className="font-mono text-[11px] text-stone-500">
                {currentComputed.constraints.passed ? 'PASS' : 'CHECK'} · {currentComputed.shapes.length} shapes
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSettingsOpen(false)}
              className="px-4 py-2 rounded bg-stone-900 text-white text-sm font-medium"
            >
              Done
            </button>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] md:pb-4 space-y-4">
          {/* Mode Dial */}
          <div className="space-y-1.5">
            <div className="flex justify-between text-[10px] uppercase tracking-wider text-stone-500 font-semibold">
              <span>Mode Dial</span>
              <span>Order ↔ Chaos</span>
            </div>
            <div className="grid grid-cols-3 border border-stone-300 rounded overflow-hidden">
              {['strict', 'improvisational', 'chaotic'].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => { setMode(m); setActiveId(null); }}
                  className={`py-1.5 capitalize ${
                    mode === m ? 'bg-stone-900 text-white' : 'bg-white text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  {m === 'improvisational' ? 'Improv' : m}
                </button>
              ))}
            </div>

            {mode === 'chaotic' && (
              <div className="grid grid-cols-2 gap-1 pt-1">
                {[
                  { id: 'blocks', label: 'Blocks' },
                  { id: 'crazy', label: 'Crazy Quilt' },
                  { id: 'sampler', label: 'Sampler' },
                  { id: 'fracture', label: 'Fracture' },
                  { id: 'reference', label: 'From a reference' },
                ].map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => { setChaoticSub(c.id); setActiveId(null); }}
                    className={`py-1 px-1.5 rounded border text-[11px] ${
                      chaoticSub === c.id ? 'bg-stone-900 text-white border-stone-900' : 'bg-white border-stone-300'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            )}

            {mode === 'chaotic' && chaoticSub === 'reference' && (
              <div className="space-y-2 pt-2 border-t border-stone-200">
                {myLayouts.length ? (
                  <>
                    <select
                      value={(myLayouts.find((r) => r.id === refId) || myLayouts[0]).id}
                      onChange={(e) => { setRefId(e.target.value); setActiveId(null); }}
                      className="w-full border border-stone-300 bg-white rounded px-2 py-1.5"
                      aria-label="Reference quilt"
                    >
                      {myLayouts.map((r) => <option key={r.id} value={r.id}>{r.spec.name} · {r.spec.pieces} pieces</option>)}
                    </select>
                    <div className="space-y-0.5">
                      <div className="flex justify-between text-[11px] text-stone-600">
                        <span>Variation</span>
                        <span className="font-semibold">{refVariation === 0 ? 'As the reference' : refVariation < 40 ? `${refVariation} · close` : refVariation < 75 ? `${refVariation} · loose` : `${refVariation} · free`}</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={refVariation}
                        onChange={(e) => { setRefVariation(Number(e.target.value)); setActiveId(null); }}
                        className="w-full"
                        aria-label="Variation from the reference"
                      />
                      <p className="text-[11px] text-stone-500 leading-snug">0 lays out the reference itself. Higher values move cuts, swap and recolour pieces, and trade in other parts of the same quilt. Each batch pattern is a new take.</p>
                    </div>
                  </>
                ) : (
                  <p className="text-[11px] text-stone-500 leading-snug">Upload a photo of a one-off quilt (choose Whole quilt) and it shows up here.</p>
                )}
                <button
                  type="button"
                  onClick={() => setImportOpen(true)}
                  className="w-full px-2.5 py-2 rounded-xl border-2 border-stone-300 bg-white font-semibold flex items-center justify-center gap-1.5 hover:bg-stone-100"
                >
                  <ImagePlus className="w-4 h-4" /> Upload a quilt image
                </button>
              </div>
            )}

            {mode === 'chaotic' && chaoticSub === 'blocks' && (
              <div className="space-y-2 pt-2 border-t border-stone-200">
                <p className="text-[11px] text-stone-500 leading-snug">Keeps your block grid and lets chaos loose on it. Block, setting, size, scale and colour options below still apply.</p>
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] text-stone-600"><span>Mix in these blocks</span><span>{mixIds.filter((id) => id !== blockId).length} chosen</span></div>
                  <div className="max-h-40 overflow-y-auto rounded border border-stone-300 bg-white p-1 grid grid-cols-1 gap-0.5">
                    {[
                      ...myBlocks.map((b) => ({ id: `mine:${b.id}`, name: b.spec.name, block: b.spec.block, mine: true })),
                      ...Object.entries(TRADITIONAL_BLOCKS).filter(([id]) => id !== 'procedural').map(([id, b]) => ({ id, name: b.name })),
                    ].filter((o) => o.id !== blockId).map((o) => (
                      <label key={o.id} className="flex items-center gap-2 px-1.5 py-1 rounded hover:bg-stone-100 cursor-pointer text-[11px]">
                        <input
                          type="checkbox"
                          checked={mixIds.includes(o.id)}
                          onChange={(e) => { setMixIds((prev) => (e.target.checked ? [...prev, o.id] : prev.filter((x) => x !== o.id))); setActiveId(null); }}
                        />
                        {o.block && <span className="w-5 h-5 shrink-0 rounded-sm overflow-hidden bg-white" dangerouslySetInnerHTML={{ __html: blockSvg(o.block, customRoles) }} />}
                        <span className="truncate">{o.name}</span>
                        {o.mine && <span className="ml-auto text-[9px] uppercase tracking-wide opacity-70">mine</span>}
                      </label>
                    ))}
                  </div>
                </div>
                {[
                  { label: 'Mix (how often other blocks appear)', val: mixRate, set: setMixRate },
                  { label: 'Turns (blocks turned at random)', val: turnRate, set: setTurnRate },
                  { label: 'Wonky (blocks tilted)', val: wonk, set: setWonk },
                  { label: 'Colour break', val: colorRuleBreak, set: setColorRuleBreak },
                ].map((sl) => (
                  <div key={sl.label} className="space-y-0.5">
                    <div className="flex justify-between text-[11px] text-stone-600"><span>{sl.label}</span><span className="font-mono">{sl.val}</span></div>
                    <input type="range" min={0} max={100} value={sl.val} onChange={(e) => { sl.set(Number(e.target.value)); setActiveId(null); }} className="w-full" aria-label={sl.label} />
                  </div>
                ))}
              </div>
            )}

            {mode === 'chaotic' && chaoticSub !== 'reference' && chaoticSub !== 'blocks' && (
              <div className="space-y-2 pt-2 border-t border-stone-200">
                {[
                  { label: chaoticSub === 'sampler' ? 'Pieces (blocks ×2)' : 'Pieces', val: pieces, set: setPieces, min: 6, max: 60 },
                  ...(chaoticSub === 'crazy'
                    ? [{ label: 'Evenness (jagged ↔ even)', val: evenness, set: setEvenness, min: 0, max: 100 }]
                    : []),
                ].map((s) => (
                  <div key={s.label} className="space-y-0.5">
                    <div className="flex justify-between text-[11px] text-stone-600">
                      <span>{s.label}</span>
                      <span className="font-mono">{s.val}</span>
                    </div>
                    <input
                      type="range"
                      min={s.min}
                      max={s.max}
                      value={s.val}
                      onChange={(e) => { s.set(Number(e.target.value)); setActiveId(null); }}
                      className="w-full accent-stone-900"
                      aria-label={s.label}
                    />
                  </div>
                ))}
              </div>
            )}

            {mode === 'improvisational' && (
              <div className="space-y-2 pt-2 border-t border-stone-200">
                {[
                  { label: 'Grid Drift', val: gridJitter, set: setGridJitter },
                  { label: 'Strip Variance', val: stripVariance, set: setStripVariance },
                  { label: 'Housetop / Sym Break', val: symmetryBreak, set: setSymmetryBreak },
                  { label: 'Making Do / Rule Break', val: colorRuleBreak, set: setColorRuleBreak },
                ].map((s) => (
                  <div key={s.label} className="space-y-0.5">
                    <div className="flex justify-between text-[11px] text-stone-600">
                      <span>{s.label}</span>
                      <span className="font-mono">{s.val}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={s.val}
                      onChange={(e) => { s.set(Number(e.target.value)); setActiveId(null); }}
                      className="w-full accent-stone-900"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Block & Setting */}
          <div className="space-y-2 pt-3 border-t border-stone-200">
            <div className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">Block & Setting</div>
            {fieldReplaced && (
              <p className="text-[11px] text-stone-500 leading-snug">
                {mode === 'chaotic' ? 'This style' : 'Strips/housetop'} makes its own pieces, so block and layout don't apply. Border, rug size and palette still do.
              </p>
            )}
            <select
              disabled={fieldReplaced}
              value={blockId}
              onChange={(e) => { setBlockId(e.target.value); setActiveId(null); }}
              className="w-full border border-stone-300 bg-white rounded px-2 py-1.5"
            >
              <optgroup label="Built-in blocks">
                {Object.entries(TRADITIONAL_BLOCKS).map(([id, b]) => (
                  <option key={id} value={id}>{b.name}</option>
                ))}
              </optgroup>
              {myBlocks.length > 0 && (
                <optgroup label="My blocks">
                  {myBlocks.map((b) => (
                    <option key={b.id} value={`mine:${b.id}`}>{b.spec.name} ({b.spec.block.trace ? 'traced' : `${b.spec.block.grid}×${b.spec.block.grid}`})</option>
                  ))}
                </optgroup>
              )}
              {String(blockId).startsWith('mine:') && !myBlocks.some((b) => `mine:${b.id}` === blockId) && (
                <option value={blockId}>Deleted block</option>
              )}
            </select>
            <button
              type="button"
              disabled={fieldReplaced}
              onClick={() => setCreatorOpen({})}
              className="w-full px-2.5 py-2 rounded-xl border-2 border-stone-300 bg-white font-semibold flex items-center justify-center gap-1.5 hover:bg-stone-100 disabled:opacity-50"
            >
              <PenSquare className="w-4 h-4" /> Create a block
            </button>
            {(() => {
              const mine = myBlocks.find((b) => `mine:${b.id}` === blockId);
              return (
                <div className="flex items-center gap-2">
                  {mine && (
                    <div
                      className="w-10 h-10 shrink-0 rounded-lg bg-white p-0.5"
                      dangerouslySetInnerHTML={{ __html: blockSvg(mine.spec.block, customRoles) }}
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => setImportOpen(true)}
                    className="flex-1 px-2.5 py-2 rounded-xl border-2 border-stone-300 bg-white font-semibold flex items-center justify-center gap-1.5 hover:bg-stone-100"
                  >
                    <ImagePlus className="w-4 h-4" /> Upload a block image
                  </button>
                  {mine && !mine.spec.block.trace && (
                    <button
                      type="button"
                      onClick={() => setCreatorOpen({ rec: mine })}
                      className="p-2 rounded-xl border-2 border-stone-300 bg-white hover:bg-stone-100"
                      aria-label={`Edit ${mine.spec.name}`}
                      title="Edit this block"
                    >
                      <PenSquare className="w-4 h-4" />
                    </button>
                  )}
                  {mine && (
                    <button
                      type="button"
                      onClick={() => { blocksLib.remove([mine.id]); setBlockId('shoofly'); setActiveId(null); }}
                      className="p-2 rounded-xl border-2 border-stone-300 bg-white hover:bg-stone-100"
                      aria-label={`Delete ${mine.spec.name}`}
                      title="Delete this block"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              );
            })()}

            {blockId === 'procedural' && (
              <div className="grid grid-cols-2 gap-1.5">
                <select
                  disabled={fieldReplaced}
                  value={grid}
                  onChange={(e) => { setGrid(Number(e.target.value)); setActiveId(null); }}
                  className="border border-stone-300 bg-white rounded px-2 py-1"
                >
                  {[2, 3, 4, 5, 6].map((g) => <option key={g} value={g}>{g}×{g} Grid</option>)}
                </select>
                <select
                  disabled={fieldReplaced}
                  value={symmetry}
                  onChange={(e) => { setSymmetry(e.target.value); setActiveId(null); }}
                  className="border border-stone-300 bg-white rounded px-2 py-1"
                >
                  {['D4', 'C4', 'C2', 'mirrorH', 'mirrorV', 'mirrorDiag', 'none'].map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-2 gap-1.5">
              <select
                disabled={fieldReplaced}
                value={setting}
                onChange={(e) => { setSetting(e.target.value); setActiveId(null); }}
                className="border border-stone-300 bg-white rounded px-2 py-1"
              >
                {SETTINGS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <select
                value={borderStyle}
                onChange={(e) => { setBorderStyle(e.target.value); setActiveId(null); }}
                className="border border-stone-300 bg-white rounded px-2 py-1"
              >
                <option value="plain">Plain (3")</option>
                <option value="sawtooth">Sawtooth</option>
                <option value="piano-keys">Piano Keys</option>
                <option value="none">No Border</option>
              </select>
            </div>

            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between">
                <span className="text-stone-600">Block size</span>
                <span className="font-semibold">{blockSizeIn} in</span>
              </div>
              <input
                type="range"
                min={4}
                max={36}
                step={1}
                value={blockSizeIn}
                disabled={fieldReplaced}
                onChange={(e) => { setBlockSizeIn(Number(e.target.value)); setActiveId(null); }}
                className="w-full"
                aria-label="Block size in inches"
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-stone-600">Scale</span>
                <div className="flex border border-stone-300 rounded overflow-hidden">
                  {[['even', 'Even'], ['mixed', 'Mixed'], ['feature', 'Feature']].map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      disabled={fieldReplaced}
                      onClick={() => { setScaleMix(id); setActiveId(null); }}
                      aria-pressed={scaleMix === id}
                      className={`px-2.5 py-1 ${scaleMix === id ? 'bg-stone-900 text-white' : 'bg-white text-stone-700 hover:bg-stone-100'}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <label className="flex items-center gap-2 pt-0.5">
                <input
                  type="checkbox"
                  checked={colorVary}
                  disabled={fieldReplaced}
                  onChange={(e) => { setColorVary(e.target.checked); setActiveId(null); }}
                />
                <span>Vary colours block to block</span>
              </label>
              <p className="text-[11px] text-stone-500 leading-snug">
                {['sashing', 'on-point', 'strippy', 'medallion'].includes(setting) && scaleMix !== 'even'
                  ? 'Mixed and Feature apply to grid settings (straight, alternate, fence rail…), not this one.'
                  : scaleMix === 'mixed'
                  ? 'Some blocks grow to fill 2×2 or 3×3 squares.'
                  : scaleMix === 'feature'
                  ? 'One oversized block sits off-centre among small ones.'
                  : 'Every block the same size. Drag the size for bigger or smaller blocks.'}
              </p>
            </div>

            <div className="flex flex-wrap gap-1 pt-1">
              {RUG_PRESETS.map((r, i) => (
                <button
                  key={r.label}
                  type="button"
                  onClick={() => { setRugIdx(i); setActiveId(null); }}
                  className={`px-2 py-1 rounded border text-[11px] ${
                    rugIdx === i ? 'bg-stone-900 text-white border-stone-900' : 'bg-white border-stone-300'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          {/* Role-Based Dye Palette */}
          <div className="space-y-2 pt-3 border-t border-stone-200">
            <div className="flex items-center justify-between">
              <div className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">Palette</div>
              <span className="text-[11px] text-stone-500">{Object.keys(customRoles).length} colours</span>
            </div>
            <div className="flex items-stretch gap-1">
              <select
                value={allPalettes.some((p) => p.id === paletteId) ? paletteId : ''}
                onChange={(e) => e.target.value && handleSelectPalette(e.target.value)}
                className="flex-1 min-w-0 border border-stone-300 bg-white rounded px-2 py-1.5"
                aria-label="Palette"
              >
                {!allPalettes.some((p) => p.id === paletteId) && <option value="">{paletteId === 'generated' ? 'Generated (not saved)' : 'Custom (not saved)'}</option>}
                <optgroup label="Historic">
                  {PALETTES.filter((p) => !MODERN_PALETTE_IDS.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </optgroup>
                <optgroup label="Modern">
                  {PALETTES.filter((p) => MODERN_PALETTE_IDS.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </optgroup>
                {savedPalettes.length > 0 && (
                  <optgroup label="My palettes">
                    {savedPalettes.map((p) => <option key={p.id} value={p.id}>{p.name} · {Object.keys(p.roles).length}</option>)}
                  </optgroup>
                )}
              </select>
              {paletteId.startsWith('saved-') && (
                <button
                  type="button"
                  onClick={() => handleDeletePalette(paletteId)}
                  className="px-2 border border-stone-300 bg-white rounded hover:bg-stone-100"
                  title="Delete this palette"
                  aria-label={`Delete palette ${allPalettes.find((p) => p.id === paletteId)?.name || ''}`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            {/* the palette's colours: tap one to change it */}
            <div className="grid grid-cols-4 gap-1">
              {Object.entries(customRoles).map(([role, hex]) => (
                <div key={role} className="relative">
                  <label className="flex flex-col items-center gap-0.5 cursor-pointer">
                    <input
                      type="color"
                      value={hex}
                      onChange={(e) => setCustomRoles((prev) => ({ ...prev, [role]: e.target.value }))}
                      className="w-full h-7 p-0 border border-stone-300 rounded cursor-pointer"
                      aria-label={`${ROLE_LABELS[role] || role} colour`}
                    />
                    <span className="text-[9px] capitalize text-stone-500">{ROLE_LABELS[role] || role}</span>
                  </label>
                  {EXTRA_ROLES.includes(role) && (
                    <button
                      type="button"
                      onClick={() => setCustomRoles((prev) => { const n = { ...prev }; delete n[role]; return n; })}
                      className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-stone-900 text-white text-[10px] leading-4 text-center"
                      aria-label={`Remove ${ROLE_LABELS[role]}`}
                      title="Remove this colour"
                    >
                      ×
                    </button>
                  )}
                </div>
              ))}
              {Object.keys(customRoles).length < BASE_ROLES.length + EXTRA_ROLES.length && (
                <button
                  type="button"
                  onClick={() => {
                    const next = EXTRA_ROLES.find((r) => !(r in customRoles));
                    if (!next) return;
                    const pick = generatePalette(`${seed}:${next}:${Date.now()}`).roles.accent;
                    setCustomRoles((prev) => ({ ...prev, [next]: pick }));
                    setPaletteId('custom');
                  }}
                  className="h-7 border border-dashed border-stone-300 rounded text-[11px] flex items-center justify-center gap-0.5 hover:bg-stone-100"
                  title="Add another colour (up to 8). Extra colours are used by Vary colours block to block, the free-form styles and references."
                >
                  <Plus className="w-3 h-3" /> Colour
                </button>
              )}
            </div>
            <div className="flex gap-1">
              <button
                type="button"
                onClick={handleGeneratePalette}
                className="flex-1 px-2 py-1.5 border border-stone-300 bg-white rounded hover:bg-stone-100 text-[11px] flex items-center justify-center gap-1"
                title="Make a new palette of muted, dye-like colors for the five roles"
              >
                <Sparkles className="w-3 h-3" /> Generate palette
              </button>
              <button
                type="button"
                onClick={handleSavePalette}
                className="flex-1 px-2 py-1.5 border border-stone-300 bg-white rounded hover:bg-stone-100 text-[11px] flex items-center justify-center gap-1"
                title="Save the current colors to your palette list"
              >
                <Save className="w-3 h-3" /> Save palette
              </button>
            </div>
          </div>

          {/* Seed, Name-as-Brief & Batch */}
          <div className="space-y-2 pt-3 border-t border-stone-200">
            <div className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">Start From (Seed)</div>
            <select
              value={seedPresetId}
              onChange={(e) => applySeedPreset(e.target.value)}
              className="w-full border border-stone-300 bg-white rounded px-2 py-1.5"
              aria-label="Starting seed"
            >
              {['Winterthur (historic)', 'Modern'].map((g) => (
                <optgroup key={g} label={g}>
                  {SEED_LIBRARY.filter((x) => x.group === g).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </optgroup>
              ))}
              {blocksLib.items.length > 0 && (
                <optgroup label="My references">
                  {blocksLib.items.map((x) => <option key={x.id} value={`mine:${x.id}`}>{x.spec.name}{x.spec.kind === 'layout' ? ' (whole quilt)' : ' (block)'}</option>)}
                </optgroup>
              )}
            </select>
            <p className="text-stone-500 leading-snug">
              {String(seedPresetId).startsWith('mine:')
                ? (blocksLib.items.find((x) => `mine:${x.id}` === seedPresetId)?.spec.note || 'Your uploaded reference.')
                : SEED_LIBRARY.find((x) => x.id === seedPresetId)?.note} Batches iterate from this seed.
            </p>
            <button
              type="button"
              onClick={randomSeedPreset}
              className="w-full py-1.5 border border-stone-300 bg-white rounded hover:bg-stone-100 flex items-center justify-center gap-1.5"
              title="Pick a different starting seed at random"
            >
              <Shuffle className="w-3.5 h-3.5" /> Random seed
            </button>
            <div className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold pt-1">Variation & Name-as-Brief</div>
            <div className="flex gap-1">
              <input
                value={seed}
                onChange={(e) => { setSeed(e.target.value); setActiveId(null); }}
                className="flex-1 border border-stone-300 bg-white rounded px-2 py-1 font-mono"
              />
              <button
                type="button"
                onClick={() => { setSeed(`${seedPresetId}-${Math.floor(Math.random() * 100000)}`); setActiveId(null); }}
                className="px-2 border border-stone-300 bg-white rounded hover:bg-stone-100"
                title="New variation of this seed"
              >
                <Shuffle className="w-3.5 h-3.5" />
              </button>
            </div>
            <input
              placeholder='Name as brief (e.g. "Mill Road Star Ladder")'
              value={briefInput}
              onChange={(e) => handleBriefChange(e.target.value)}
              className="w-full border border-stone-300 bg-white rounded px-2 py-1"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-stone-600">Batch Count (1–100)</span>
              <input
                type="number"
                min={1}
                max={100}
                value={batchCount}
                onChange={(e) => setBatchCount(Math.max(1, Math.min(100, Math.round(Number(e.target.value)) || 1)))}
                className="w-20 border border-stone-300 bg-white rounded px-2 py-1 font-mono text-right"
              />
            </div>
            <button
              type="button"
              onClick={() => handleGenerateBatch()}
              className="btn-cta w-full py-3 text-base flex items-center justify-center gap-2"
            >
              <Sparkles className="w-4 h-4" />
              <span>Generate {batchCount} Patterns</span>
            </button>
          </div>
          </div>
        </aside>

        {/* Right Content Area */}
        <main className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
          {tab === 'studio' && (
            <div className="flex-1 min-h-0 overflow-y-auto p-3 md:p-5">
              <div className="max-w-5xl mx-auto space-y-4">
                {/* Header bar */}
                <div className="px-1 pt-1 flex flex-wrap items-end justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="w-full order-first font-semibold text-sm text-[#0E5E6F]">No. {currentSpec.catalogNo} · {currentSpec.rug.widthIn} × {currentSpec.rug.heightIn} in</span>
                      <h2 className="w-full order-first mb-1.5 font-display font-extrabold text-3xl md:text-5xl leading-[0.95] tracking-[-0.04em] text-stone-900">{currentSpec.name}</h2>
                      <span
                        title={`Pieces narrower than about ${round(MIN_FEATURE_IN * 0.45, 2)}" are hard to tuft. Thinnest piece here: ${currentComputed.constraints.minObservedWidthIn}"`}
                        className={`inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full border-2 border-stone-900 ${
                          currentComputed.constraints.passed
                            ? 'bg-[#06D6A0] text-stone-900'
                            : 'bg-sun text-stone-900'
                        }`}
                      >
                        {currentComputed.constraints.passed ? <CheckCircle2 className="w-3 h-3" /> : <AlertTriangle className="w-3 h-3" />}
                        {currentComputed.constraints.passed
                          ? 'PASS'
                          : currentComputed.constraints.tinyCount > 0
                          ? `CHECK · ${currentComputed.constraints.tinyCount} piece${currentComputed.constraints.tinyCount === 1 ? '' : 's'} too thin`
                          : `CHECK · ${currentComputed.constraints.colorCount} colors`}
                      </span>
                    </div>
                    <div className="text-xs text-stone-500 mt-1.5">
                      seed: {currentSpec.seed} · {currentSpec.rug.widthIn}"×{currentSpec.rug.heightIn}" ({currentSpec.rug.shape}) · {currentSpec.chaos.mode}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setMirrored((m) => !m)}
                      className={`px-3 py-1.5 rounded-full border-2 border-stone-900 font-semibold flex items-center gap-1.5 ${
                        mirrored ? 'bg-stone-900 text-white' : 'bg-white hover:bg-stone-100'
                      }`}
                    >
                      <FlipHorizontal2 className="w-3.5 h-3.5" />
                      <span>Mirror (Back)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setInstructionsOnly((v) => !v)}
                      className={`px-3 py-1.5 rounded-full border-2 border-stone-900 font-semibold flex items-center gap-1.5 ${
                        instructionsOnly ? 'bg-stone-900 text-white' : 'bg-white hover:bg-stone-100'
                      }`}
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>Instructions Only</span>
                    </button>
                  </div>
                </div>

                {/* Viewport-constrained Stage */}
                {!instructionsOnly && (
                  <div className="card p-3 md:p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="grid grid-cols-2 sm:flex w-full sm:w-auto gap-1.5">
                        {[
                          { id: 'flat', label: 'Flat Design' },
                          { id: 'pounce', label: 'Pounce Dots' },
                          { id: 'stencil', label: 'Stencil Layers' },
                          { id: 'cbn', label: 'Color-by-Number' },
                        ].map((v) => (
                          <button
                            key={v.id}
                            type="button"
                            onClick={() => setViewMode(v.id)}
                            className={`px-3 py-1.5 rounded-xl font-semibold ${
                              viewMode === v.id ? 'bg-stone-900 text-white' : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
                            }`}
                          >
                            {v.label}
                          </button>
                        ))}
                      </div>
                      <span className="font-mono text-[11px] text-stone-500">
                        {mirrored ? 'MIRRORED BACK' : 'FRONT VIEW'} · {currentComputed.shapes.length} shapes
                      </span>
                    </div>

                    {/* Constrained SVG box — fits cleanly inside Chrome viewport */}
                    <div className="w-full h-[54vh] min-h-[300px] max-h-[580px] bg-gen-soft rounded-2xl flex items-center justify-center p-2 md:p-4 overflow-hidden">
                      <div
                        className="w-full h-full flex items-center justify-center [&>svg]:max-w-full [&>svg]:max-h-full [&>svg]:w-auto [&>svg]:h-full [&>svg]:shadow-sm"
                        dangerouslySetInnerHTML={{ __html: currentComputed.previewSvg }}
                      />
                    </div>
                  </div>
                )}

                {/* Written Recipe + Yarn Estimates */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="card p-4 space-y-2">
                    <div className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">
                      Written Recipe (1890s Newspaper Voice)
                    </div>
                    <p className="font-serif text-sm leading-relaxed text-stone-800">
                      {currentComputed.periodText}
                    </p>
                    <div className="flex flex-wrap gap-1.5 pt-2 border-t border-stone-100">
                      {[
                        { label: 'flat.svg', mode: 'flat' },
                        { label: 'pounce.svg', mode: 'pounce' },
                        { label: 'stencil.svg', mode: 'stencil' },
                        { label: 'color-by-number.svg', mode: 'cbn' },
                      ].map((exp) => (
                        <button
                          key={exp.label}
                          type="button"
                          onClick={() =>
                            downloadFile(
                              `no-${currentSpec.catalogNo}-${mirrored ? exp.label.replace('.svg', '-mirrored.svg') : exp.label}`,
                              renderSvgString(currentSpec, currentComputed.shapes, exp.mode, mirrored, true),
                              'image/svg+xml'
                            )
                          }
                          className="px-2.5 py-1 border border-stone-300 bg-stone-50 hover:bg-stone-100 rounded text-[11px] inline-flex items-center gap-1"
                        >
                          <Download className="w-3 h-3" />
                          <span>{exp.label}</span>
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => downloadFile(`no-${currentSpec.catalogNo}-recipe.txt`, currentComputed.periodText, 'text/plain')}
                        className="px-2.5 py-1 border border-stone-300 bg-stone-50 hover:bg-stone-100 rounded text-[11px]"
                      >
                        recipe.txt
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadFile(`no-${currentSpec.catalogNo}-spec.json`, JSON.stringify(currentSpec, null, 2), 'application/json')}
                        className="px-2.5 py-1 border border-stone-300 bg-stone-50 hover:bg-stone-100 rounded text-[11px]"
                      >
                        spec.json
                      </button>
                    </div>
                  </div>

                  <div className="card p-4 space-y-2">
                    <div className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">
                      Yarn Area & Weight Estimates (1.8 g/in² cut · 1.4 g/in² loop)
                    </div>
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-stone-200 text-stone-500 text-left">
                          <th className="py-1 font-medium">#</th>
                          <th className="py-1 font-medium">Role</th>
                          <th className="py-1 font-medium text-right">Sq In</th>
                          <th className="py-1 font-medium text-right">Cut Pile</th>
                          <th className="py-1 font-medium text-right">Loop Pile</th>
                        </tr>
                      </thead>
                      <tbody>
                        {currentComputed.yarnRows.map((row) => (
                          <tr key={row.role} className="border-b border-stone-100">
                            <td className="py-1.5 font-mono text-stone-500">{row.number}</td>
                            <td className="py-1.5 flex items-center gap-2">
                              <span className="w-3 h-3 rounded-sm border border-black/15" style={{ background: row.color }} />
                              <span className="capitalize font-medium">{row.role}</span>
                            </td>
                            <td className="py-1.5 text-right font-mono">{row.areaSqIn}</td>
                            <td className="py-1.5 text-right font-mono">{row.cutGrams}g</td>
                            <td className="py-1.5 text-right font-mono">{row.loopGrams}g</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'lineage' && (
            <div className="flex-1 overflow-y-auto p-3 md:p-5 max-w-4xl space-y-3">
              <div>
                <h2 className="font-serif text-lg">Exchange Lineage & Copy Drift</h2>
                <p className="text-xs text-stone-500">
                  Generate hand-copied children with small unit/rotation mutations or export an instruction-only handoff JSON.
                </p>
              </div>
              {library.length === 0 ? (
                <p className="text-xs text-stone-500 font-serif">Generate at least one pattern first to build a lineage tree.</p>
              ) : (
                lineageRows.map(({ rec, depth }) => (
                  <div
                    key={rec.id}
                    style={depth ? { marginLeft: `${Math.min(depth, 6) * 0.75}rem` } : undefined}
                    className={`card p-3 flex flex-wrap items-center justify-between gap-3 text-xs ${
                      rec.spec.parentId ? 'border-l-4 border-l-stone-400' : ''
                    }`}
                  >
                    <div>
                      <div className="font-mono text-[10px] text-stone-500">
                        No. {rec.spec.catalogNo} {rec.spec.parentId ? '· Child Copy' : '· Root Pattern'}
                      </div>
                      <div className="font-medium">{rec.spec.name}</div>
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleMakeDriftCopies(rec.spec)}
                        className="px-2.5 py-1 bg-stone-900 text-white rounded text-[11px]"
                      >
                        + 3 Drift Copies
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          downloadFile(
                            `handoff-no-${rec.spec.catalogNo}.json`,
                            JSON.stringify(
                              {
                                format: 'pattern-recipes-handoff-v1',
                                parentId: rec.id,
                                parentCatalogNo: rec.spec.catalogNo,
                                parentName: rec.spec.name,
                                recipeText: rec.spec.recipeText,
                              },
                              null,
                              2
                            ),
                            'application/json'
                          )
                        }
                        className="px-2.5 py-1 border border-stone-300 bg-white rounded text-[11px]"
                      >
                        Instruction Handoff
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'sources' && (
            <div className="flex-1 overflow-y-auto p-3 md:p-5 max-w-4xl space-y-5">
              <section className="space-y-3" aria-label="Your references">
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <h2 className="font-display font-extrabold text-2xl tracking-tight">Your references</h2>
                    <p className="text-xs text-stone-500">Quilts and blocks you've uploaded. Rename them, note where they're from, and use them in the maker.</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => setCreatorOpen({})} className="px-4 py-2 rounded-2xl border-2 border-stone-900 bg-white font-semibold text-sm flex items-center gap-1.5 hover:bg-stone-50">
                      <PenSquare className="w-4 h-4" /> Create a block
                    </button>
                    <button type="button" onClick={() => setImportOpen(true)} className="btn-cta px-4 py-2 text-sm flex items-center gap-1.5">
                      <ImagePlus className="w-4 h-4" /> Upload a reference
                    </button>
                  </div>
                </div>
                {blocksLib.items.length === 0 ? (
                  <p className="card p-4 text-sm text-stone-500">Nothing yet. Upload a photo of a quilt: a repeating block joins your blocks, and a one-off quilt becomes a reference the maker can rebuild or vary.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {blocksLib.items.map((rec) => (
                      <ReferenceCard
                        key={rec.id}
                        rec={rec}
                        roles={customRoles}
                        onChange={(patch) => blocksLib.update(rec.id, { spec: { ...rec.spec, ...patch } })}
                        onEdit={rec.spec.kind !== 'layout' && !rec.spec.block?.trace ? () => setCreatorOpen({ rec }) : null}
                        onUse={() => {
                          if (rec.spec.kind === 'layout') {
                            setMode('chaotic');
                            setChaoticSub('reference');
                            setRefId(rec.id);
                          } else {
                            setBlockId(`mine:${rec.id}`);
                            if (layoutReplaced({ mode, stripVariance, symmetryBreak })) setMode('strict');
                          }
                          setActiveId(null);
                          setTab('studio');
                        }}
                        onDelete={() => {
                          if (!window.confirm(`Delete “${rec.spec.name}”? Patterns already made from it keep their shapes.`)) return;
                          blocksLib.remove([rec.id]);
                          if (blockId === `mine:${rec.id}`) setBlockId('shoofly');
                        }}
                      />
                    ))}
                  </div>
                )}
              </section>
              <div>
                <h2 className="font-serif text-lg">Archival Sources & Fellowship Bibliography</h2>
                <p className="text-xs text-stone-500">Add Winterthur Library clippings or objects and generate cited patterns directly from them.</p>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newSrc.title.trim()) return;
                  setSources((prev) => [{ id: `src_${Date.now()}`, ...newSrc }, ...prev]);
                  setNewSrc({ title: '', callNumber: '', repository: 'Winterthur Library', transcription: '' });
                }}
                className="card p-4 space-y-2.5 text-xs"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    required
                    placeholder="Source title"
                    value={newSrc.title}
                    onChange={(e) => setNewSrc((s) => ({ ...s, title: e.target.value }))}
                    className="border border-stone-300 rounded px-2.5 py-1.5"
                  />
                  <input
                    placeholder="Call number (e.g. Doc. 440)"
                    value={newSrc.callNumber}
                    onChange={(e) => setNewSrc((s) => ({ ...s, callNumber: e.target.value }))}
                    className="border border-stone-300 rounded px-2.5 py-1.5 font-mono"
                  />
                </div>
                <textarea
                  rows={2}
                  placeholder="Transcription of written rules…"
                  value={newSrc.transcription}
                  onChange={(e) => setNewSrc((s) => ({ ...s, transcription: e.target.value }))}
                  className="w-full border border-stone-300 rounded px-2.5 py-1.5 font-serif"
                />
                <button type="submit" className="px-3 py-1.5 bg-stone-900 text-white rounded text-xs">
                  Add Source
                </button>
              </form>
              <div className="space-y-2.5">
                {sources.map((src) => (
                  <div key={src.id} className="card p-4 text-xs space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-serif text-sm font-medium">{src.title}</div>
                        <div className="font-mono text-[11px] text-stone-500">
                          {[src.repository, src.callNumber].filter(Boolean).join(' · ')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          handleGenerateBatch({
                            count: 4,
                            seedPrefix: src.id,
                            blockId: src.presetBlock || 'olympia',
                            setting: src.presetSetting || 'fence-rail',
                            source: src,
                          });
                          setGenerator('gallery');
                        }}
                        className="px-2.5 py-1 bg-stone-900 text-white rounded text-[11px] shrink-0"
                      >
                        Generate 4 from Source
                      </button>
                    </div>
                    {src.transcription && (
                      <p className="font-serif italic text-stone-600 border-l-2 border-stone-200 pl-2.5">
                        “{src.transcription}”
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </main>
      </div>
      )}

      {accountOpen && (
        <AccountPanel
          session={session}
          syncState={syncState}
          count={library.length}
          onSync={syncNow}
          onClose={() => setAccountOpen(false)}
        />
      )}

      {generator !== 'cuts' && lastTrashed && (
        <div
          role="status"
          className="fixed z-50 left-1/2 -translate-x-1/2 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:bottom-6 bg-stone-900 text-white text-sm rounded-lg shadow-lg pl-4 pr-1 py-1 flex items-center gap-3"
        >
          <span>Design deleted</span>
          <button type="button" onClick={undoTrash} className="px-3 py-1.5 rounded font-semibold text-amber-300 hover:bg-white/10">
            Undo
          </button>
        </div>
      )}
      {notice && (
        <div role="status" className="fixed z-50 left-1/2 -translate-x-1/2 bottom-[calc(1.5rem+env(safe-area-inset-bottom))] bg-stone-900 text-white text-sm rounded-lg shadow-lg pl-4 pr-1 py-1 flex items-center gap-3">
          <span className={notice.noOpen ? 'pr-3 py-1.5' : ''}>{notice.text}</span>
          {!notice.noOpen && (
            <button type="button" onClick={() => { setGenerator('gallery'); setNotice(null); }} className="px-3 py-1.5 rounded font-semibold text-amber-300 hover:bg-white/10">
              Open
            </button>
          )}
        </div>
      )}
      {!storageOk && (
        <div className="shrink-0 bg-amber-50 border-t border-amber-200 text-amber-900 text-xs px-4 py-2">
          This browser isn't letting the gallery save (private browsing or storage full), so designs will be lost when the page closes.
        </div>
      )}

      {creatorOpen && (
        <BlockCreator
          roles={customRoles}
          cutDesigns={cutDesigns}
          cuts={cutsLib.items.filter((r) => r.spec.type === 'cut')}
          isoDesigns={isoDesigns}
          initial={creatorOpen.rec ? { id: creatorOpen.rec.id, name: creatorOpen.rec.spec.name, block: creatorOpen.rec.spec.block } : null}
          presets={[
            ...myBlocks.filter((b) => !b.spec.block.trace).map((b) => ({ id: `mine:${b.id}`, name: `${b.spec.name} (mine)`, block: b.spec.block })),
            ...Object.entries(TRADITIONAL_BLOCKS).filter(([, b]) => b.pattern).map(([id, b]) => ({ id, name: b.name, block: buildBlock(createRng('creator'), id, 3, 'D4') })),
          ]}
          onClose={() => setCreatorOpen(null)}
          onSave={({ name, block }) => {
            const rec = creatorOpen.rec;
            if (rec) {
              blocksLib.update(rec.id, { spec: { ...rec.spec, name, block } });
              setBlockId(`mine:${rec.id}`);
            } else {
              const id = `blk_${uid()}`;
              blocksLib.add([{ id, kind: 'block', name, note: '', block, image: null, made: true }]);
              setBlockId(`mine:${id}`);
            }
            if (layoutReplaced({ mode, chaoticSub, stripVariance, symmetryBreak })) setMode('strict');
            setActiveId(null);
            setCreatorOpen(null);
            setNotice({ text: rec ? `“${name}” updated` : `“${name}” added to your blocks`, noOpen: true });
          }}
        />
      )}

      {importOpen && (
        <BlockImport
          initialKind={importOpen === true ? null : importOpen}
          onClose={() => setImportOpen(false)}
          onAdd={(ref) => {
            const { name, palette } = ref;
            const id = `${ref.kind === 'layout' ? 'ref' : 'blk'}_${uid()}`;
            if (ref.kind === 'layout') {
              blocksLib.add([{ id, kind: 'layout', name, note: '', image: ref.image, tree: ref.tree || null, trace: ref.trace || null, roles: ref.roles, pieces: ref.pieces, aspect: ref.aspect, colors: palette || null }]);
              setMode('chaotic');
              setChaoticSub('reference');
              setRefId(id);
              setRefVariation(0);
              setBorderStyle('none');
            } else {
              blocksLib.add([{ id, kind: 'block', name, note: '', image: ref.image, block: ref.block, colors: palette || null }]);
              setBlockId(`mine:${id}`);
              if (layoutReplaced({ mode, stripVariance, symmetryBreak })) setMode('strict');
              if (ref.setting) setSetting(ref.setting);
              setColorVary(!!ref.colourVary);
              // start big enough that every grid square is at least 1.5" (thin pieces don't tuft well)
              setBlockSizeIn((v) => Math.max(v, Math.min(36, Math.ceil(ref.block.grid * 1.5))));
            }
            if (palette) {
              const pid = addPalette({ name: `${name} colours`, roles: palette });
              setPaletteId(pid);
              setCustomRoles({ ...palette });
            }
            setActiveId(null);
            setImportOpen(false);
            setNotice({ text: `“${name}” added to your ${ref.kind === 'layout' ? 'references' : 'blocks'}`, noOpen: true });
          }}
        />
      )}

      {/* Phones: bottom tab bar */}
      {generator === 'quilt' && <nav className="md:hidden shrink-0 grid grid-cols-3 border-t border-stone-300 bg-white pb-[env(safe-area-inset-bottom)]">
        {[
          { id: 'studio', label: 'Studio', icon: Sliders },
          { id: 'lineage', label: 'Lineage', icon: GitBranch },
          { id: 'sources', label: 'Sources', count: sources.length, icon: BookOpen },
        ].map(({ id, label, count, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            aria-current={tab === id ? 'page' : undefined}
            className={`flex flex-col items-center justify-center gap-0.5 py-2 text-[11px] ${
              tab === id ? 'text-stone-900 font-semibold' : 'text-stone-500'
            }`}
          >
            <span className="relative">
              <Icon className="w-5 h-5" />
              {count > 0 && (
                <span className="absolute -top-1.5 -right-3 min-w-[1.1rem] px-1 rounded-full bg-stone-900 text-white text-[9px] leading-4 text-center">
                  {count}
                </span>
              )}
            </span>
            <span>{label}</span>
          </button>
        ))}
      </nav>}
    </div>
  );
}


// One uploaded reference in Sources: picture, editable name and note, and how to use it.
function ReferenceCard({ rec, roles, onChange, onUse, onDelete, onEdit }) {
  const sp = rec.spec;
  const [name, setName] = useState(sp.name);
  const [note, setNote] = useState(sp.note || '');
  useEffect(() => setName(sp.name), [sp.name]);
  useEffect(() => setNote(sp.note || ''), [sp.note]);
  const isLayout = sp.kind === 'layout';
  const fills = (sp.roles || []).map((r) => roles[r] || '#999');
  const pic = isLayout
    ? sp.trace ? traceSvg(sp.trace, (r) => roles[r.role] || '#999', sp.aspect || 0.75) : treeSvg(sp.tree, fills, sp.aspect || 0.75)
    : blockSvg(sp.block, roles);
  return (
    <article className="card p-3 space-y-2 text-xs">
      <div className="grid grid-cols-2 gap-2">
        <div className="aspect-square rounded-xl bg-stone-100 overflow-hidden flex items-center justify-center">
          {sp.image
            ? <img src={sp.image} alt={`Uploaded image of ${sp.name}`} className="w-full h-full object-contain" />
            : !isLayout
              ? <div className="w-full h-full p-1.5 [&>svg]:w-full [&>svg]:h-full" dangerouslySetInnerHTML={{ __html: blockSvg(sp.block, roles, { tile: 2 }) }} />
              : <span className="text-stone-400 px-2 text-center">No photo kept</span>}
        </div>
        <div className="aspect-square rounded-xl bg-stone-100 p-1.5 flex items-center justify-center [&>svg]:max-h-full" dangerouslySetInnerHTML={{ __html: pic }} />
      </div>
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => { const v = name.trim(); if (v && v !== sp.name) onChange({ name: v }); else setName(sp.name); }}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        maxLength={60}
        className="w-full font-display font-extrabold text-base tracking-tight border-2 border-transparent hover:border-stone-200 focus:border-stone-900 rounded-lg px-1.5 py-0.5"
        aria-label={`Name of ${sp.name}`}
      />
      <div className="px-1.5 text-stone-500">
        {isLayout ? `Whole quilt · ${sp.pieces} pieces${sp.trace ? ' · traced' : ''}` : sp.block.trace ? 'Block · traced shapes' : `Block · ${sp.block.grid} × ${sp.block.grid} grid${sp.made ? ' · made here' : ''}`} · added {new Date(sp.createdAt || rec.updatedAt || Date.now()).toLocaleDateString()}
      </div>
      <textarea
        value={note}
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => { if (note !== (sp.note || '')) onChange({ note }); }}
        rows={2}
        placeholder="Maker, place, year, where you found it…"
        className="w-full border-2 border-stone-200 rounded-lg px-2 py-1.5"
        aria-label={`Notes for ${sp.name}`}
      />
      <div className="flex gap-1.5">
        <button type="button" onClick={onUse} className="flex-1 px-3 py-2 rounded-xl bg-stone-900 text-white font-semibold">
          {isLayout ? 'Use as reference' : 'Use this block'}
        </button>
        {onEdit && (
          <button type="button" onClick={onEdit} className="px-3 py-2 rounded-xl border-2 border-stone-300 bg-white hover:bg-stone-100" aria-label={`Edit ${sp.name}`}>
            <PenSquare className="w-4 h-4" />
          </button>
        )}
        <button type="button" onClick={onDelete} className="px-3 py-2 rounded-xl border-2 border-stone-300 bg-white hover:bg-stone-100" aria-label={`Delete ${sp.name}`}>
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    </article>
  );
}

// Sign in with an emailed one-time code (or the link in the same email). No passwords.
function AccountPanel({ session, syncState, count, onSync, onClose }) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState('email');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const sendCode = async (e) => {
    e.preventDefault();
    setBusy(true);
    setMsg('');
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: true, emailRedirectTo: window.location.origin },
    });
    setBusy(false);
    if (error) setMsg(error.message);
    else setStep('code');
  };

  const verify = async (e) => {
    e.preventDefault();
    setBusy(true);
    setMsg('');
    const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' });
    setBusy(false);
    if (error) setMsg(error.message);
    else onClose();
  };

  const when = syncState.at ? new Date(syncState.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null;

  return (
    <div className="fixed inset-0 z-[60] flex items-end md:items-center justify-center">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Sync and account"
        className="relative w-full md:w-[420px] bg-white border-2 border-stone-900 rounded-t-3xl md:rounded-3xl shadow-chunky-lg p-6 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-4 text-sm"
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display font-extrabold text-2xl tracking-tight">{session ? 'Gallery sync' : 'Sync your gallery'}</h2>
          <button type="button" onClick={onClose} className="p-1.5 rounded hover:bg-stone-200" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>

        {session ? (
          <div className="space-y-3">
            <p className="text-stone-600">
              Signed in as <span className="font-medium text-stone-900">{session.user.email}</span>. Your {count} design
              {count === 1 ? '' : 's'} sync to every device where you sign in with this email.
            </p>
            <div className={`text-xs font-mono ${syncState.status === 'error' ? 'text-red-700' : 'text-stone-500'}`}>
              {syncState.status === 'syncing'
                ? 'Syncing…'
                : syncState.status === 'error'
                ? `Couldn't sync: ${syncState.error}`
                : when
                ? `Last synced ${when}`
                : 'Not synced yet'}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onSync}
                disabled={syncState.status === 'syncing'}
                className="flex-1 py-2 rounded bg-stone-900 text-white flex items-center justify-center gap-1.5 disabled:opacity-60"
              >
                <RefreshCw className={`w-4 h-4 ${syncState.status === 'syncing' ? 'animate-spin' : ''}`} /> Sync now
              </button>
              <button
                type="button"
                onClick={async () => { await supabase.auth.signOut(); onClose(); }}
                className="px-3 py-2 rounded border border-stone-300 bg-white flex items-center gap-1.5"
              >
                <LogOut className="w-4 h-4" /> Sign out
              </button>
            </div>
            <p className="text-xs text-stone-500">Signing out keeps the designs on this device; they just stop syncing.</p>
          </div>
        ) : step === 'email' ? (
          <form onSubmit={sendCode} className="space-y-3">
            <p className="text-stone-600">
              Sign in with your email and your gallery follows you to your phone, tablet and computer. No password: we email you a code.
            </p>
            <input
              type="email"
              required
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full border border-stone-300 bg-white rounded px-3 py-2"
            />
            <button type="submit" disabled={busy} className="w-full py-2 rounded bg-stone-900 text-white disabled:opacity-60">
              {busy ? 'Sending…' : 'Email me a sign-in code'}
            </button>
            {msg && <p className="text-xs text-red-700">{msg}</p>}
          </form>
        ) : (
          <form onSubmit={verify} className="space-y-3">
            <p className="text-stone-600">
              We sent an email to <span className="font-medium text-stone-900">{email}</span>. Enter the code from it, or tap the sign-in link in the email on this device.
            </p>
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6,10}"
              required
              placeholder="Code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              className="w-full border border-stone-300 bg-white rounded px-3 py-2 font-mono tracking-widest text-center"
            />
            <button type="submit" disabled={busy} className="w-full py-2 rounded bg-stone-900 text-white disabled:opacity-60">
              {busy ? 'Checking…' : 'Sign in'}
            </button>
            {msg && <p className="text-xs text-red-700">{msg}</p>}
            <button type="button" onClick={() => { setStep('email'); setCode(''); setMsg(''); }} className="text-xs underline text-stone-500">
              Use a different email
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
