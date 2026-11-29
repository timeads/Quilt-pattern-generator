// The Rug editor places designs from every tool. Each tool's design is turned into SVG here;
// a new tool only needs an entry in SOURCES to show up in the Rug library.
import { designSvg } from '../cuts/compose.js';
import { isoSvg } from '../iso/render.js';
import { blockSvg, traceSvg, treeSvg } from '../quilt/analyze.js';

/** viewBox numbers and the markup inside an <svg>…</svg> string. */
export function parseSvg(svg) {
  const m = svg.match(/viewBox="\s*([-\d.e]+)[\s,]+([-\d.e]+)[\s,]+([-\d.e]+)[\s,]+([-\d.e]+)\s*"/);
  const vb = m ? m.slice(1, 5).map(Number) : [0, 0, 100, 100];
  const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  return { vb, inner, aspect: vb[2] / vb[3] || 1 };
}

export const KINDS = [
  { id: 'quilt', label: 'Quilts' },
  { id: 'cut', label: 'Paper cuts' },
  { id: 'iso', label: 'Isometric' },
  { id: 'block', label: 'Blocks' },
  { id: 'reference', label: 'References' },
];

/**
 * Everything that can go on a rug. snap: what to keep in the rug so it still draws if the
 * original is deleted. svg(snap, roles): the design as SVG.
 */
export function librarySources({ quilts, cutDesigns, isoDesigns, blocks, layouts, renderQuilt }) {
  return [
    ...quilts.map((r) => ({ kind: 'quilt', id: r.id, name: r.spec.name, at: r.spec.createdAt || r.updatedAt, snap: r.spec, thumb: r.thumbSvg })),
    ...cutDesigns.map((r) => ({ kind: 'cut', id: r.id, name: r.spec.from ? 'Paper-cut variation' : 'Paper-cut design', at: r.spec.createdAt || r.updatedAt, snap: r.spec })),
    ...isoDesigns.map((r) => ({ kind: 'iso', id: r.id, name: `Isometric · ${(r.spec.blocks?.length || 0) + (r.spec.shapes?.length || 0)} pieces`, at: r.spec.createdAt || r.updatedAt, snap: r.spec })),
    ...blocks.map((r) => ({ kind: 'block', id: r.id, name: r.spec.name, at: r.spec.createdAt || r.updatedAt, snap: r.spec.block })),
    ...layouts.map((r) => ({ kind: 'reference', id: r.id, name: r.spec.name, at: r.spec.createdAt || r.updatedAt, snap: { trace: r.spec.trace, tree: r.spec.tree, roles: r.spec.roles, aspect: r.spec.aspect } })),
  ].map((x) => ({ ...x, key: `${x.kind}:${x.id}`, render: renderQuilt }));
}

/** The SVG for a placed item: from the live original when it still exists, else from the copy kept in the rug. */
export function sourceSvg(kind, snap, roles, renderQuilt) {
  if (!snap) return null;
  if (kind === 'quilt') return renderQuilt(snap);
  if (kind === 'cut') return designSvg(snap);
  if (kind === 'iso') return isoSvg(snap, { bare: true });
  if (kind === 'block') return blockSvg(snap, roles);
  if (kind === 'reference') {
    const fills = (snap.roles || []).map((r) => roles[r] || '#999');
    return snap.trace ? traceSvg(snap.trace, (r) => roles[r.role] || '#999', snap.aspect || 1) : treeSvg(snap.tree, fills, snap.aspect || 1);
  }
  return null;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');

export function rugOutline(rug) {
  const { w, h, shape } = rug;
  if (shape === 'round' || shape === 'oval') return `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${w / 2}" ry="${h / 2}"/>`;
  return `<rect x="0" y="0" width="${w}" height="${h}"/>`;
}

/** One placed item as SVG markup in rug inches. */
export function itemMarkup(it, parsed) {
  if (!parsed) return '';
  const [vx, vy, vw, vh] = parsed.vb;
  const cx = it.x + it.w / 2, cy = it.y + it.h / 2;
  const t = `translate(${cx} ${cy}) rotate(${it.rot || 0}) scale(${it.flipX ? -1 : 1} ${it.flipY ? -1 : 1}) translate(${-it.w / 2} ${-it.h / 2})`;
  return `<g transform="${t}"><svg x="0" y="0" width="${it.w}" height="${it.h}" viewBox="${vx} ${vy} ${vw} ${vh}" preserveAspectRatio="none" overflow="visible">${parsed.inner}</svg></g>`;
}

/** The whole rug as a standalone SVG (sized in inches when forFile). */
export function rugSvg(rug, items, parsedOf, { forFile = false } = {}) {
  const size = forFile ? `width="${rug.w}in" height="${rug.h}in"` : 'width="100%" height="100%" preserveAspectRatio="xMidYMid meet"';
  const body = items.map((it) => itemMarkup(it, parsedOf(it))).join('');
  const clip = rug.clip !== false;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${rug.w} ${rug.h}" ${size}><title>${esc(rug.name || 'Rug')}</title>`
    + `<defs><clipPath id="rugEdge">${rugOutline(rug)}</clipPath></defs>`
    + `<g clip-path="url(#rugEdge)"><g fill="${rug.bg}">${rugOutline(rug)}</g>${clip ? body : ''}</g>${clip ? '' : body}</svg>`;
}

/** Draw an SVG string onto a canvas (for PNG export and yarn measuring). */
export async function svgToCanvas(svg, w, h) {
  const img = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(new Error('The rug could not be drawn.')); img.src = url; });
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * How much of each colour the rug uses, measured from a drawing of it: square inches and yarn
 * by weight (same rates as the quilt maker: 1.8 g per sq in cut pile, 1.4 loop pile).
 */
export async function measureColours(rug, items, parsedOf) {
  const ppi = Math.max(2, Math.min(8, Math.floor(1600 / Math.max(rug.w, rug.h))));
  const W = Math.round(rug.w * ppi), H = Math.round(rug.h * ppi);
  const svg = rugSvg(rug, items, parsedOf, { forFile: false }).replace('width="100%" height="100%"', `width="${W}" height="${H}"`);
  const c = await svgToCanvas(svg, W, H);
  const d = c.getContext('2d').getImageData(0, 0, W, H).data;
  const counts = new Map();
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 128) continue; // outside a round or oval rug
    const key = ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  // merge near colours (anti-aliased edges) into the colours that cover real area
  const total = [...counts.values()].reduce((a, b) => a + b, 0) || 1;
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const main = [];
  const rgb = (k) => [((k >> 10) & 31) * 8 + 4, ((k >> 5) & 31) * 8 + 4, (k & 31) * 8 + 4];
  for (const [k, n] of sorted) {
    const c0 = rgb(k);
    const near = main.find((m) => Math.abs(m.rgb[0] - c0[0]) + Math.abs(m.rgb[1] - c0[1]) + Math.abs(m.rgb[2] - c0[2]) < 40);
    if (near) near.n += n;
    else if (n / total > 0.002) main.push({ rgb: c0, n });
    else {
      let best = main[0];
      for (const m of main) if (Math.abs(m.rgb[0] - c0[0]) + Math.abs(m.rgb[1] - c0[1]) + Math.abs(m.rgb[2] - c0[2]) < Math.abs(best.rgb[0] - c0[0]) + Math.abs(best.rgb[1] - c0[1]) + Math.abs(best.rgb[2] - c0[2])) best = m;
      if (best) best.n += n;
    }
  }
  const hex = (v) => '#' + v.map((x) => Math.min(255, x).toString(16).padStart(2, '0')).join('').toUpperCase();
  return main.map((m) => {
    const sqIn = m.n / (ppi * ppi);
    return { hex: hex(m.rgb), sqIn: Math.round(sqIn), cutG: Math.round(sqIn * 1.8), loopG: Math.round(sqIn * 1.4) };
  }).sort((a, b) => b.sqIn - a.sqIn);
}
