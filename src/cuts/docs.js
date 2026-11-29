// Converting between stored cuts and editable documents
import { bbox, normalize, union, r4 } from './geometry.js';

/** Turn a stored cut into an editable one-piece document, and back. */
export function cutToDoc(cut) {
  const b = bbox(cut.pts);
  return { W: r4(b.w || 1), H: r4(b.h || 1), background: { shape: 'none', color: null }, layers: [{ pts: cut.pts.map(([x, y]) => [r4(x - b.x), r4(y - b.y)]), color: cut.color, name: cut.name }] };
}

/** One outline from several pieces (merged), normalised like a cut. */
export function layersToCutPts(layers) {
  let res = layers[0].pts;
  for (const l of layers.slice(1)) {
    const u = union(res, l.pts);
    if (u) res = u;
  }
  return normalize(res);
}

