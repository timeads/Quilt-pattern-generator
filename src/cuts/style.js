// Learning a style from the user's own work.
// Not machine learning: we measure concrete things in their reference images and kept designs
// (layout, background, piece count, relative sizes, overlap, colour sets, favourite cuts) and the
// generator samples from those measurements instead of fixed random ranges.
import { area, bbox, centroid, isSimple, morph, normalize, transform, r4 } from './geometry.js';
import { rng, finishDesign } from './compose.js';

const uid = () => Math.random().toString(36).slice(2, 10);

/**
 * Detect a background shape in a reference: a big region that frames the picture, or a coloured page.
 * pieces: detected regions (with pixels, outline). Returns { shape, color, removeId }.
 */
export function guessBackground(photo, pieces, bgInfo) {
  const big = [...pieces].sort((x, y) => y.pixels - x.pixels)[0];
  if (big) {
    const b = bbox(big.outline);
    const covers = b.w > photo.w * 0.8 && b.h > photo.h * 0.8;
    if (covers || big.tooBig) {
      const fill = big.pixels / Math.max(1, b.w * b.h);
      const square = Math.abs(b.w / b.h - 1) < 0.1;
      if (fill > 0.9) return { shape: square ? 'square' : 'rect', color: big.color, removeId: big.id };
      if (fill > 0.7 && fill < 0.86 && square) return { shape: 'circle', color: big.color, removeId: big.id };
    }
  }
  if (!bgInfo.plain) {
    const square = Math.abs(photo.w / photo.h - 1) < 0.1;
    return { shape: square ? 'square' : 'rect', color: bgInfo.color, removeId: null };
  }
  return { shape: 'none', color: null, removeId: null };
}

/** Turn a reviewed reference photo into a stored reference design. */
export function makeReference(photo, pieces, background, name, thumb) {
  const layers = pieces
    .map((p) => ({ pts: p.outline, color: p.color, a: area(p.outline) }))
    .sort((x, y) => y.a - x.a); // biggest at the bottom
  if (!layers.length) return null;
  // Frame: the whole picture when there's a background, else the pieces' own extent
  const frame = background.shape === 'none'
    ? bbox(layers.flatMap((l) => l.pts))
    : { x: 0, y: 0, w: photo.w, h: photo.h };
  const s = 1 / Math.max(frame.w, frame.h);
  return {
    id: `ref_${uid()}`,
    type: 'reference',
    name,
    W: r4(frame.w * s),
    H: r4(frame.h * s),
    background: { shape: background.shape, color: background.shape === 'none' ? null : background.color },
    layers: layers.map((l) => ({ color: l.color, pts: l.pts.map(([x, y]) => [r4((x - frame.x) * s), r4((y - frame.y) * s)]) })),
    thumb,
  };
}

function overlapScore(layers) {
  if (layers.length < 2) return null;
  const boxes = layers.map((l) => bbox(l.pts));
  let total = 0, n = 0;
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      const iw = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
      const ih = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
      const small = Math.min(a.w * a.h, b.w * b.h) || 1;
      total += Math.min(1, (iw * ih) / small);
      n++;
    }
  }
  return total / n;
}

/**
 * references: reference specs; saved: [{ spec, favorite }] of kept designs.
 * Returns null when there's nothing to learn from.
 */
export function buildProfile(references, saved) {
  const sources = [
    ...references.map((spec) => ({ spec, weight: 2, kind: 'reference' })),
    ...saved.map((r) => ({ spec: r.spec, weight: r.favorite ? 2 : 1, kind: 'saved' })),
  ].filter((s) => s.spec?.layers?.length);
  if (!sources.length) return null;

  const layouts = {}, backgrounds = {};
  const pieceCounts = [], scaleSets = [], colorSets = [], overlaps = [];
  const cutWeights = {};
  let accentHits = 0, accentOf = 0;
  const colorCount = new Map();

  for (const { spec, weight, kind } of sources) {
    const ov = overlapScore(spec.layers);
    const layout = spec.layout || (ov != null && ov > 0.1 ? 'stack' : spec.layers.length > 1 ? 'scatter' : 'stack');
    layouts[layout] = (layouts[layout] || 0) + weight;
    const bg = spec.background?.shape || 'none';
    backgrounds[bg] = (backgrounds[bg] || 0) + weight;
    if (layout !== 'mirror') for (let w = 0; w < weight; w++) pieceCounts.push(spec.layers.length);
    if (layout === 'stack' && spec.layers.length > 1) {
      const sizes = spec.layers.map((l) => Math.sqrt(area(l.pts)));
      const max = Math.max(...sizes) || 1;
      const rel = sizes.map((x) => r4(x / max)).sort((a, b) => b - a);
      for (let w = 0; w < weight; w++) scaleSets.push(rel);
      if (ov != null) overlaps.push(ov);
      if (spec.layers.length >= 3) {
        accentOf++;
        if (rel[rel.length - 1] < 0.3) accentHits++;
      }
    }
    const set = { layers: spec.layers.map((l) => l.color), bg: spec.background?.color || null };
    for (let w = 0; w < weight; w++) colorSets.push(set);
    for (const c of set.layers) colorCount.set(c, (colorCount.get(c) || 0) + weight);
    if (set.bg) colorCount.set(set.bg, (colorCount.get(set.bg) || 0) + weight);
    if (kind === 'saved') for (const l of spec.layers) if (l.cutId) cutWeights[l.cutId] = (cutWeights[l.cutId] || 0) + weight;
  }

  const palette = [...colorCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([c]) => c);
  const sortedCounts = [...pieceCounts].sort((a, b) => a - b);
  return {
    references: references.length,
    saved: saved.length,
    layouts,
    backgrounds,
    pieceCounts,
    scaleSets,
    colorSets,
    distinctColorSets: new Set(colorSets.map((c) => `${c.layers.join(',')}|${c.bg || ''}`)).size,
    overlap: overlaps.length ? overlaps.reduce((a, b) => a + b, 0) / overlaps.length : null,
    accent: accentOf ? accentHits / accentOf : null,
    cutWeights,
    palette,
    typicalPieces: sortedCounts.length ? [sortedCounts[Math.floor(sortedCounts.length * 0.2)], sortedCounts[Math.floor(sortedCounts.length * 0.8)]] : null,
  };
}

const aspect = (pts) => {
  const b = bbox(pts);
  return (b.w || 1e-6) / (b.h || 1e-6);
};

/**
 * "More like this": keep a design's arrangement (where each piece sits, how big, its colour, the background)
 * and rebuild each piece from a similar cut in the collection, blended toward the original shape.
 * colors: 'same' | 'paper' | [hex...]
 */
export function variationsOf(template, cuts, { count = 12, seed = Date.now(), colors = 'same', closeness = 0.5 } = {}) {
  const R = rng(seed);
  const out = [];
  if (!template?.layers?.length || !cuts.length) return out;
  const tLayers = template.layers.map((l) => {
    const b = bbox(l.pts);
    return { ...l, b, c: centroid(l.pts), asp: aspect(l.pts), norm: normalize(l.pts) };
  });
  for (let d = 0; d < count; d++) {
    const layers = tLayers.map((tl) => {
      // Cuts with a similar shape outline (aspect ratio), with some randomness so variations differ
      const ranked = cuts
        .map((c) => ({ c, score: Math.abs(Math.log(aspect(c.pts) / tl.asp)) + R.next() * 0.6 }))
        .sort((a, b) => a.score - b.score);
      const cut = ranked[Math.min(ranked.length - 1, R.int(0, 3))].c;
      // closeness 1 = stay near the original piece, 0 = mostly the new cut
      const t = Math.max(0.05, Math.min(0.95, 1 - closeness + R.range(-0.15, 0.15)));
      let shape = morph(tl.norm, cut.pts, t);
      if (!isSimple(shape)) shape = cut.pts;
      const sb = bbox(shape);
      const scale = Math.max(tl.b.w, tl.b.h) / (Math.max(sb.w, sb.h) || 1);
      const pts = transform(shape, { x: tl.c[0], y: tl.c[1], scale, rot: R.range(-0.08, 0.08), flip: R.chance(0.25) });
      return { cut, pts, color: colors === 'paper' ? cut.color : tl.color };
    });
    const col = colors === 'same'
      ? { layers: tLayers.map((l) => l.color), bg: template.background?.color || null, keepOrder: true }
      : colors;
    out.push(finishDesign(R, layers, template.background?.shape || 'none', col, { layout: template.layout || 'stack', from: template.id }));
  }
  return out;
}
