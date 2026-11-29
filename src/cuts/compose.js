// Generators for the paper-cut collection:
//  - newShapes: new cuts made from existing ones, the way paper is worked:
//      blend (in-between of two cuts), fuse (two overlapped into one), bite (a curved notch),
//      slice (a straight cut), mirror (folded-paper symmetry).
//  - composeDesigns: layered/scattered/mirrored arrangements with an optional background.
import {
  area, bbox, centroid, ellipse, halfPlane, intersection, difference, union, isSimple,
  morph, normalize, resample, simplify, transform, toPath, r4,
  principalAxis, edgeAngle, rotate, wrapQuarter, rugOutline, cropTo,
} from './geometry.js';

export function rng(seed) {
  let h = 1779033703 ^ String(seed).length;
  for (const ch of String(seed)) {
    h = Math.imul(h ^ ch.charCodeAt(0), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let t = h >>> 0;
  const next = () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (a, b) => a + (b - a) * next(),
    int: (a, b) => Math.floor(a + (b - a + 1) * next()),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p,
    shuffle: (arr) => {
      const a = arr.slice();
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    },
  };
}

const uid = () => Math.random().toString(36).slice(2, 10);

// Outline sanity: one simple ring, not a sliver, a manageable number of points
function tidy(pts) {
  if (!pts || pts.length < 3) return null;
  let p = normalize(pts);
  p = simplify(p, 0.004);
  if (p.length > 220) p = simplify(p, 0.008);
  if (p.length < 3 || !isSimple(p)) return null;
  const b = bbox(p);
  if (area(p) < 0.08 * b.w * b.h || Math.min(b.w, b.h) < 0.08) return null;
  return normalize(p);
}

const NEW_SHAPE_OPS = {
  blend(R, a, b) {
    return { pts: morph(a.pts, b.pts, R.range(0.3, 0.7)), from: [a, b], label: 'Blend' };
  },
  fuse(R, a, b) {
    const ba = bbox(a.pts);
    const [cx, cy] = centroid(a.pts);
    const ang = R.range(0, Math.PI * 2);
    const reach = Math.max(ba.w, ba.h) * R.range(0.25, 0.45);
    const placed = transform(b.pts, { x: cx + Math.cos(ang) * reach, y: cy + Math.sin(ang) * reach, scale: R.range(0.45, 0.8), rot: R.range(-0.5, 0.5), flip: R.chance(0.5) });
    return { pts: union(a.pts, placed), from: [a, b], label: 'Fuse' };
  },
  bite(R, a, b) {
    const ring = resample(a.pts, 64);
    const [ex, ey] = R.pick(ring);
    const ba = bbox(a.pts);
    const s = Math.max(ba.w, ba.h);
    const useCut = b && R.chance(0.4);
    const cutter = useCut
      ? transform(b.pts, { x: ex, y: ey, scale: R.range(0.25, 0.45), rot: R.range(0, 6.28) })
      : ellipse(ex, ey, s * R.range(0.12, 0.3), s * R.range(0.12, 0.3));
    return { pts: difference(a.pts, cutter), from: useCut ? [a, b] : [a], label: 'Bite' };
  },
  slice(R, a) {
    const c = centroid(a.pts);
    const ba = bbox(a.pts);
    const p = [c[0] + R.range(-0.25, 0.25) * ba.w, c[1] + R.range(-0.25, 0.25) * ba.h];
    const hp = halfPlane(p, R.range(0, Math.PI * 2), 10);
    const part = intersection(a.pts, hp);
    if (!part || area(part) < area(a.pts) * 0.45) return { pts: null };
    return { pts: part, from: [a], label: 'Slice' };
  },
  mirror(R, a) {
    const ba = bbox(a.pts);
    const x = ba.x + ba.w * R.range(0.4, 0.75);
    const left = intersection(a.pts, halfPlane([x, ba.y - 1], Math.PI / 2, 10));
    if (!left) return { pts: null };
    const right = left.map(([px, py]) => [2 * x - px, py]).reverse();
    return { pts: union(left, right), from: [a], label: 'Mirror' };
  },
};

/**
 * cuts: [{ id, name, color, pts }] (normalized). Returns new cut specs (not saved yet).
 */
export function newShapes(cuts, { count = 12, ops = Object.keys(NEW_SHAPE_OPS), seed = Date.now() } = {}) {
  const R = rng(seed);
  const out = [];
  if (!cuts.length) return out;
  for (let tries = 0; out.length < count && tries < count * 12; tries++) {
    const op = R.pick(ops);
    const a = R.pick(cuts);
    const others = cuts.filter((c) => c.id !== a.id);
    const b = others.length ? R.pick(others) : null;
    if ((op === 'blend' || op === 'fuse') && !b) continue;
    let res;
    try {
      res = NEW_SHAPE_OPS[op](R, a, b);
    } catch {
      continue;
    }
    const pts = tidy(res.pts);
    if (!pts) continue;
    out.push({
      id: `cut_${uid()}`,
      type: 'cut',
      name: `${res.label} of ${res.from.map((c) => c.name).join(' + ')}`,
      color: a.color,
      pts,
      source: 'generated',
      op,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------
// Designs
// ---------------------------------------------------------------------------------
const BACKGROUNDS = ['none', 'square', 'rect', 'circle'];

function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const contrast = (a, b) => {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};

// Weighted pick from { key: weight } (falls back to uniform keys)
export function pickWeighted(R, weights, fallback) {
  const entries = Object.entries(weights || {}).filter(([, w]) => w > 0);
  if (!entries.length) return R.pick(fallback);
  const total = entries.reduce((a, [, w]) => a + w, 0);
  let t = R.next() * total;
  for (const [k, w] of entries) {
    t -= w;
    if (t <= 0) return k;
  }
  return entries[entries.length - 1][0];
}

/**
 * Turn a cut the way the user turns pieces in their own work:
 *  - its main axis gets an angle sampled from theirs (e.g. tall pieces standing upright, or leaning ~10°)
 *  - its straight edges are squared to the frame by the same small offset they cut with.
 * orient: { axes: [radians from vertical], edges: [radians off square] } from the style profile.
 */
export function orientCut(R, pts, orient, role = 'big') {
  let out = pts;
  let turnedAxis = false;
  const pool = (role === 'small' ? orient?.axesSmall : orient?.axesBig)?.length
    ? (role === 'small' ? orient.axesSmall : orient.axesBig)
    : orient?.axes;
  if (pool?.length) {
    const { fromVertical, elong } = principalAxis(out);
    if (elong > 1.25) {
      out = rotate(out, R.pick(pool) - fromVertical + (R.chance(0.5) ? Math.PI : 0));
      turnedAxis = true;
    }
  }
  if (orient?.edges?.length) {
    const { offset, strength } = edgeAngle(out);
    if (strength > 0.25) {
      const corr = wrapQuarter(R.pick(orient.edges) - offset);
      // after setting the axis only nudge; otherwise square it up fully (cuts lie at any angle on the mat)
      if (!turnedAxis || Math.abs(corr) < 0.35) out = rotate(out, corr);
    }
  }
  return out;
}

// Pose for one cut: learned orientation when there's a style, otherwise a little random tilt
function poseCut(R, cut, style, freeRot, allowFlip = true, role = 'big') {
  const flip = allowFlip && R.chance(0.5);
  if (!style?.orient) return { pts: cut.pts, rot: R.range(-freeRot, freeRot), flip };
  const base = flip ? cut.pts.map(([x, y]) => [-x, y]) : cut.pts;
  return { pts: orientCut(R, base, style.orient, role), rot: R.range(-0.015, 0.015), flip: false };
}

function placeStack(R, picks, style) {
  const layers = [];
  const base = picks[0];
  const P0 = poseCut(R, base, style, 0.12);
  const B = transform(P0.pts, { x: 0, y: 0, scale: 1, rot: P0.rot, flip: P0.flip });
  layers.push({ cut: base, pts: B });
  const bb = bbox(B);
  // Relative sizes: learned from the user's work when available (sizes of layers vs the biggest)
  const learned = style?.scaleSets?.length ? R.pick(style.scaleSets) : null;
  const spread = style?.overlap != null ? 0.35 + (1 - style.overlap) * 0.35 : 0.35; // more overlap → closer to centre
  for (let i = 1; i < picks.length; i++) {
    const accentChance = style?.accent ?? 0.6;
    const isAccent = i === picks.length - 1 && picks.length > 2 && R.chance(accentChance);
    let s = isAccent ? R.range(0.12, 0.25) : R.range(0.55, 0.95);
    if (learned && learned[i] != null) s = Math.max(0.08, Math.min(1.1, learned[i] * R.range(0.85, 1.15)));
    const lo = 0.5 - spread, hi = 0.5 + spread;
    const x = bb.x + bb.w * R.range(isAccent ? 0.3 : lo, isAccent ? 0.7 : hi);
    const y = bb.y + bb.h * R.range(isAccent ? 0.35 : lo, isAccent ? 0.85 : hi);
    const P = poseCut(R, picks[i], style, 0.15, true, isAccent || s < 0.45 ? 'small' : 'big');
    layers.push({ cut: picks[i], pts: transform(P.pts, { x, y, scale: s, rot: P.rot, flip: P.flip }) });
  }
  return layers;
}

function placeScatter(R, picks, style) {
  const layers = [];
  const cols = Math.ceil(Math.sqrt(picks.length));
  const order = R.shuffle(picks.map((_, i) => i));
  picks.forEach((cut, k) => {
    const cell = order[k];
    const cx = (cell % cols) + 0.5 + R.range(-0.15, 0.15);
    const cy = Math.floor(cell / cols) + 0.5 + R.range(-0.15, 0.15);
    const P = poseCut(R, cut, style, 0.35);
    layers.push({ cut, pts: transform(P.pts, { x: cx, y: cy, scale: R.range(0.6, 0.85), rot: P.rot, flip: P.flip }) });
  });
  return layers;
}

function placeMirror(R, picks, style) {
  const a = picks[0];
  const P = poseCut(R, a, style, 0.2, false);
  const one = transform(P.pts, { x: 0, y: 0, scale: 1, rot: P.rot });
  const b = bbox(one);
  const axis = b.x + b.w * R.range(0.85, 1.05); // touch or slightly overlap at the fold
  const mirrored = one.map(([x, y]) => [2 * axis - x, y]).reverse();
  const layers = [{ cut: a, pts: one }, { cut: a, pts: mirrored, mirror: true }];
  if (picks[1]) {
    const P1 = poseCut(R, picks[1], style, 0, false, 'small');
    layers.push({ cut: picks[1], pts: transform(P1.pts, { x: axis, y: b.y + b.h * R.range(0.3, 0.7), scale: R.range(0.3, 0.55), rot: 0 }) });
  }
  return layers;
}

/**
 * Colour the layers and fit them into a frame; returns a finished design.
 * colors: 'paper' | [hex...] | { layers: [hex...], bg: hex|null }   (the last is a learned colour set)
 */
export function finishDesign(R, layers, bg, colors, meta = {}) {
  let bgColor = '#F3EEE4';
  if (colors && !Array.isArray(colors) && typeof colors === 'object' && colors.layers?.length) {
    const set = colors.layers;
    const start = colors.keepOrder ? 0 : R.int(0, set.length - 1);
    layers = layers.map((l, i) => ({ ...l, color: set[(start + i) % set.length] }));
    if (bg !== 'none') bgColor = colors.bg || null;
  } else if (Array.isArray(colors) && colors.length) {
    const pal = R.shuffle(colors);
    bgColor = bg === 'none' ? null : pal[0];
    const avail = bg === 'none' ? pal : pal.slice(1).length ? pal.slice(1) : pal;
    layers = layers.map((l, i) => ({ ...l, color: avail[i % avail.length] }));
  } else {
    layers = layers.map((l) => ({ ...l, color: l.color || l.cut?.color || '#888888' }));
    bgColor = null;
  }
  if (bg !== 'none' && !bgColor) {
    // Cream paper unless a piece would disappear against it, then a dark ground
    const minC = (c) => Math.min(...layers.map((l) => contrast(c, l.color)));
    bgColor = minC('#F3EEE4') >= 1.5 ? '#F3EEE4' : minC('#E2D6C2') >= 1.5 ? '#E2D6C2' : R.pick(['#1F2421', '#2B3A55']);
  }

  const all = layers.flatMap((l) => l.pts);
  const gb = bbox(all);
  let W, H, margin;
  if (bg === 'none') {
    const s = 1 / Math.max(gb.w, gb.h);
    W = gb.w * s;
    H = gb.h * s;
    margin = 0;
  } else if (bg === 'square' || bg === 'circle') {
    W = 1;
    H = 1;
    margin = bg === 'circle' ? 0.2 : 0.1;
  } else {
    const portrait = gb.h >= gb.w;
    W = portrait ? 2 / 3 : 1;
    H = portrait ? 1 : 2 / 3;
    margin = 0.08;
  }
  const iw = W * (1 - 2 * margin), ih = H * (1 - 2 * margin);
  const s = Math.min(iw / (gb.w || 1), ih / (gb.h || 1));
  const ox = (W - gb.w * s) / 2 - gb.x * s;
  const oy = (H - gb.h * s) / 2 - gb.y * s;
  return {
    id: `design_${uid()}`,
    type: 'design',
    ...meta,
    background: { shape: bg, color: bg === 'none' ? null : bgColor },
    W: r4(W),
    H: r4(H),
    layers: layers.map((l) => ({
      color: l.color,
      ...(l.cut?.id ? { cutId: l.cut.id } : {}),
      pts: l.pts.map(([x, y]) => [r4(x * s + ox), r4(y * s + oy)]),
    })),
  };
}

/**
 * opts: { count, layout: 'stack'|'scatter'|'mirror'|'mix', background: 'none'|'square'|'rect'|'circle'|'mix',
 *         colors: 'paper' | 'learned' | [hex...], piecesMin, piecesMax, seed, style }
 * style (from buildProfile): learned weights for layout/background/piece count/sizes/colours/cuts.
 */
export function composeDesigns(cuts, opts = {}) {
  const { count = 12, layout = 'mix', background = 'mix', colors = 'paper', piecesMin = 2, piecesMax = 3, seed = Date.now(), style = null } = opts;
  const R = rng(seed);
  const designs = [];
  if (!cuts.length) return designs;
  const cutWeights = style?.cutWeights || {};
  const pickCut = (exclude) => {
    const pool = cuts.filter((c) => !exclude.has(c.id));
    const from = pool.length ? pool : cuts;
    const w = Object.fromEntries(from.map((c) => [c.id, 1 + (cutWeights[c.id] || 0)]));
    const id = pickWeighted(R, w, from.map((c) => c.id));
    return from.find((c) => c.id === id) || R.pick(from);
  };
  for (let d = 0; d < count; d++) {
    const lay = layout === 'mix'
      ? style ? pickWeighted(R, style.layouts, ['stack']) : R.pick(['stack', 'stack', 'stack', 'scatter', 'mirror', 'mirror'])
      : layout;
    const bg = background === 'mix' ? (style ? pickWeighted(R, style.backgrounds, BACKGROUNDS) : R.pick(BACKGROUNDS)) : background;
    let k;
    if (lay === 'mirror') k = R.int(1, 2);
    else if (style?.pieceCounts?.length) k = Math.max(1, Math.min(piecesMax, R.pick(style.pieceCounts)));
    else k = R.int(piecesMin, Math.max(piecesMin, piecesMax));
    k = Math.min(k, cuts.length * 2);
    const used = new Set();
    const picks = Array.from({ length: k }, () => {
      const c = pickCut(used);
      used.add(c.id);
      return c;
    });
    const layers = lay === 'stack' ? placeStack(R, picks, style) : lay === 'scatter' ? placeScatter(R, picks, style) : placeMirror(R, picks, style);
    let col = colors;
    if (colors === 'learned') col = style?.colorSets?.length ? R.pick(style.colorSets) : 'paper';
    designs.push(finishDesign(R, layers, bg, col, { layout: lay, learned: !!style }));
  }
  return designs;
}

/** SVG for a design. For downloads pass longestIn to size it in inches. */
export function designSvg(design, { longestIn = null } = {}) {
  const { W, H, background, layers } = design;
  const size = longestIn
    ? `width="${r4((W / Math.max(W, H)) * longestIn)}in" height="${r4((H / Math.max(W, H)) * longestIn)}in"`
    : 'width="100%" height="100%" preserveAspectRatio="xMidYMid meet"';
  let bg = '';
  if (background.shape === 'circle') bg = `<circle cx="${W / 2}" cy="${H / 2}" r="${Math.min(W, H) / 2}" fill="${background.color}"/>`;
  else if (background.shape !== 'none') bg = `<rect width="${W}" height="${H}" fill="${background.color}"/>`;
  // background.clip crops pieces at the rug edge; the stored pieces keep their full outline
  const clip = background.clip ? rugOutline(W, H, background) : null;
  const body = layers
    .flatMap((l) => (clip ? cropTo(l.pts, clip) : [l.pts]).map((pts) => `<path d="${toPath(pts, 4)}" fill="${l.color}"/>`))
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" ${size}>${bg}${body}</svg>`;
}

export function cutSvg(cut, color = cut.color) {
  const b = bbox(cut.pts);
  const pad = 0.04;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${b.x - pad} ${b.y - pad} ${b.w + 2 * pad} ${b.h + 2 * pad}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet"><path d="${toPath(cut.pts, 4)}" fill="${color}"/></svg>`;
}
