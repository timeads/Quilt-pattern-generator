// Isometric block models: unit blocks on an integer 3D grid (z up).
// A block is { x, y, z, k: 'cube' | 'ramp', d: 0..3 (ramp rises toward +x, +y, -x, -y), c?: '#hex' }.
import { rng } from '../cuts/compose.js';
import { newShape } from './shapes.js';

export const key = (x, y, z) => `${x},${y},${z}`;

export function blockMap(blocks) {
  const m = new Map();
  for (const b of blocks) m.set(key(b.x, b.y, b.z), b);
  return m;
}

/** Shift a whole model (blocks and shapes) so its lowest corner sits at 0,0,0, keeping it on the grid. */
export function normalizeModel({ blocks = [], shapes = [] }) {
  const xs = [...blocks.map((b) => b.x), ...shapes.map((s) => Math.floor(s.x))];
  const ys = [...blocks.map((b) => b.y), ...shapes.map((s) => Math.floor(s.y))];
  const zs = [...blocks.map((b) => b.z), ...shapes.map((s) => Math.floor(s.z))];
  if (!xs.length) return { blocks: [], shapes: [] };
  const mx = Math.min(...xs), my = Math.min(...ys), mz = Math.min(...zs);
  return {
    blocks: blocks.map((b) => ({ ...b, x: b.x - mx, y: b.y - my, z: b.z - mz })).sort((a, b) => a.z - b.z || a.y - b.y || a.x - b.x),
    shapes: shapes.map((sh) => ({ ...sh, x: sh.x - mx, y: sh.y - my, z: sh.z - mz })),
  };
}

/** Shift so the lowest corner sits at 0,0,0 and order blocks for stable storage. */
export function normalizeBlocks(blocks) {
  if (!blocks.length) return [];
  let mx = Infinity, my = Infinity, mz = Infinity;
  for (const b of blocks) {
    mx = Math.min(mx, b.x);
    my = Math.min(my, b.y);
    mz = Math.min(mz, b.z);
  }
  return blocks
    .map((b) => ({ ...b, x: b.x - mx, y: b.y - my, z: b.z - mz }))
    .sort((a, b) => a.z - b.z || a.y - b.y || a.x - b.x);
}

export function extent(blocks) {
  let x1 = 0, y1 = 0, z1 = 0;
  for (const b of blocks) {
    x1 = Math.max(x1, b.x + 1);
    y1 = Math.max(y1, b.y + 1);
    z1 = Math.max(z1, b.z + 1);
  }
  return { w: x1, d: y1, h: z1 };
}

// ---- view rotation (90° steps around the vertical axis) ---------------------------------
export function rotCell(x, y, k) {
  let cx = x + 0.5, cy = y + 0.5;
  for (let i = 0; i < ((k % 4) + 4) % 4; i++) [cx, cy] = [-cy, cx];
  return [Math.round(cx - 0.5), Math.round(cy - 0.5)];
}

export function rotateBlocks(blocks, k) {
  const kk = ((k % 4) + 4) % 4;
  if (!kk) return blocks;
  return blocks.map((b) => {
    const [x, y] = rotCell(b.x, b.y, kk);
    return { ...b, x, y, d: b.k === 'ramp' ? (b.d + kk) % 4 : b.d };
  });
}

/** Keep only blocks connected (face to face) to the largest group. */
function largestComponent(blocks) {
  const m = blockMap(blocks);
  const seen = new Set();
  let best = [];
  for (const b of blocks) {
    const k0 = key(b.x, b.y, b.z);
    if (seen.has(k0)) continue;
    const comp = [];
    const stack = [b];
    seen.add(k0);
    while (stack.length) {
      const c = stack.pop();
      comp.push(c);
      for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
        const kk = key(c.x + dx, c.y + dy, c.z + dz);
        if (m.has(kk) && !seen.has(kk)) {
          seen.add(kk);
          stack.push(m.get(kk));
        }
      }
    }
    if (comp.length > best.length) best = comp;
  }
  return best;
}

// Remove blocks floating with nothing under them (shapes stand on the ground like the examples)
function settle(blocks) {
  let cur = blocks;
  for (let pass = 0; pass < 20; pass++) {
    const m = blockMap(cur);
    const next = cur.filter((b) => b.z === 0 || m.has(key(b.x, b.y, b.z - 1)) ||
      // allowed overhang: held up by a side neighbour that is itself supported
      [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => m.has(key(b.x + dx, b.y + dy, b.z)) && (b.z === 0 || m.has(key(b.x + dx, b.y + dy, b.z - 1)))));
    if (next.length === cur.length) break;
    cur = next;
  }
  return cur;
}

// ---- generators --------------------------------------------------------------------------
class Vox {
  constructor() { this.m = new Map(); }
  box(x0, y0, z0, w, d, h, color) {
    for (let x = x0; x < x0 + w; x++)
      for (let y = y0; y < y0 + d; y++)
        for (let z = z0; z < z0 + h; z++) this.m.set(key(x, y, z), { x, y, z, k: 'cube', ...(color ? { c: color } : {}) });
  }
  cut(x0, y0, z0, w, d, h) {
    for (let x = x0; x < x0 + w; x++)
      for (let y = y0; y < y0 + d; y++)
        for (let z = z0; z < z0 + h; z++) this.m.delete(key(x, y, z));
  }
  list() { return [...this.m.values()]; }
}

const GENERATORS = {
  // A solid block with notches taken out of its edges and top
  notched(R, N, pick) {
    const v = new Vox();
    const W = R.int(2, N), D = R.int(2, N), H = R.int(2, Math.max(2, N - 1));
    v.box(0, 0, 0, W, D, H, pick());
    const n = R.int(1, 3);
    for (let i = 0; i < n; i++) {
      const w = R.int(1, Math.max(1, W - 1)), d = R.int(1, Math.max(1, D - 1)), h = R.int(1, Math.max(1, H - 1));
      // anchor the notch to an outer face so it reads as a cut, not a hidden hole
      const x = R.pick([0, W - w]), y = R.chance(0.5) ? R.pick([0, D - d]) : R.int(0, D - d), z = H - h;
      v.cut(x, y, z, w, d, h);
    }
    return v.list();
  },
  // A staircase
  steps(R, N, pick) {
    const v = new Vox();
    const s = R.int(2, Math.max(2, N)), D = R.int(1, N), run = R.int(1, 2);
    for (let i = 0; i < s; i++) v.box(i * run, 0, 0, run, D, s - i, pick());
    if (R.chance(0.3)) v.box(-1, 0, 0, 1, D, s + 1, pick()); // a back wall
    return v.list();
  },
  // A letter-like profile (L, T, U, H, Z…) built from bars, pushed back into depth
  profile(R, N, pick) {
    const v = new Vox();
    const W = R.int(3, Math.max(3, N + 1)), H = R.int(3, Math.max(3, N + 1)), D = R.int(1, Math.max(1, N - 1));
    const t = 1;
    const c = pick();
    const shape = R.pick(['L', 'T', 'U', 'H', 'Z', 'F', 'C']);
    const bar = (x, z, w, h) => v.box(x, 0, z, w, D, h, c);
    if (shape === 'L') { bar(0, 0, t, H); bar(0, 0, W, t); }
    if (shape === 'T') { bar(0, H - t, W, t); bar(Math.floor((W - t) / 2), 0, t, H); }
    if (shape === 'U') { bar(0, 0, t, H); bar(W - t, 0, t, H); bar(0, 0, W, t); }
    if (shape === 'H') { bar(0, 0, t, H); bar(W - t, 0, t, H); bar(0, Math.floor(H / 2), W, t); }
    if (shape === 'Z') { bar(0, H - t, W, t); bar(0, 0, W, t); bar(Math.floor((W - t) / 2), 0, t, H); }
    if (shape === 'F') { bar(0, 0, t, H); bar(0, H - t, W, t); bar(0, Math.floor(H / 2), Math.max(2, W - 1), t); }
    if (shape === 'C') { bar(0, 0, t, H); bar(0, 0, W, t); bar(0, H - t, W, t); }
    return v.list();
  },
  // A base slab with blocks set on top
  stack(R, N, pick) {
    const v = new Vox();
    const W = R.int(2, N + 1), D = R.int(2, N + 1), base = R.int(1, 2);
    v.box(0, 0, 0, W, D, base, pick());
    const n = R.int(1, 2);
    let top = base;
    for (let i = 0; i < n; i++) {
      const w = R.int(1, Math.max(1, W - 1)), d = R.int(1, Math.max(1, D - 1)), h = R.int(1, Math.max(1, N - 1));
      const x = R.int(0, W - w), y = R.int(0, D - d);
      v.box(x, y, i === 0 ? base : top, w, d, h, pick());
      if (i === 0) top = base + h;
    }
    return v.list();
  },
  // Areas of the footprint at a few different heights
  terraces(R, N, pick) {
    const v = new Vox();
    const W = R.int(3, N + 1), D = R.int(2, N + 1);
    const splitX = R.int(1, W - 1), splitY = R.int(1, Math.max(1, D - 1));
    const hs = [R.int(1, N), R.int(1, N), R.int(1, N), R.int(1, N)];
    v.box(0, 0, 0, splitX, splitY, hs[0], pick());
    v.box(splitX, 0, 0, W - splitX, splitY, hs[1], pick());
    if (D - splitY > 0) {
      v.box(0, splitY, 0, splitX, D - splitY, hs[2], pick());
      v.box(splitX, splitY, 0, W - splitX, D - splitY, hs[3], pick());
    }
    return v.list();
  },
  // An arch / table: a slab held up by legs, with an opening underneath
  arch(R, N, pick) {
    const v = new Vox();
    const W = R.int(3, N + 1), D = R.int(1, N), H = R.int(2, N), legW = 1;
    const c = pick();
    v.box(0, 0, 0, legW, D, H, c);
    v.box(W - legW, 0, 0, legW, D, H, c);
    v.box(0, 0, H, W, D, 1, c);
    if (R.chance(0.4)) v.box(Math.floor(W / 2), 0, H + 1, 1, D, R.int(1, 2), pick());
    return v.list();
  },
};

// Generators that use curved and mathematical shapes return { blocks, shapes }
const SHAPE_GENERATORS = {
  // Round arches: a single arch, an arch bridging a base, or a row of arches
  curved(R, N, pick) {
    const v = new Vox();
    const shapes = [];
    const axis = R.pick(['x', 'y']);
    // an arch's span (its width across the opening) runs across its axis; its depth runs along it
    const len = (span, depth) => (axis === 'x' ? { w: depth, d: span } : { w: span, d: depth });
    const style = R.next();
    const H = R.int(2, Math.max(2, N));
    const span = R.int(3, Math.max(3, N + 1));
    const depth = R.int(1, 2);
    if (style < 0.45) {
      shapes.push({ ...newShape('arch', 0, 0, 0), axis, ...len(span, depth), h: H, c: pick() });
    } else if (style < 0.75) {
      const c = pick();
      const base = axis === 'x' ? [depth + 2, span + 2] : [span + 2, depth + 2];
      v.box(0, 0, 0, base[0], base[1], 1, c);
      shapes.push({ ...newShape('arch', 1, 1, 1), axis, ...len(span, depth), h: H, c: pick() });
    } else {
      const n = R.int(2, 3);
      const c = pick();
      for (let i = 0; i < n; i++) {
        const off = i * span;
        // side by side across the axis: an arcade
        shapes.push({ ...newShape('arch', axis === 'x' ? 0 : off, axis === 'x' ? off : 0, 0), axis, ...len(span, depth), h: H, c });
      }
    }
    return { blocks: v.list(), shapes };
  },
  // Cylinders, tubes and slabs with round holes
  round(R, N, pick) {
    const v = new Vox();
    const shapes = [];
    const kind = R.pick(['washer', 'plate', 'stack', 'lying', 'quarter']);
    if (kind === 'washer') {
      const S = R.int(3, Math.max(3, N + 1));
      v.box(0, 0, 0, S, S, 1, pick());
      const r = R.int(2, S - 1);
      shapes.push({ ...newShape('tube', (S - r) / 2, (S - r) / 2, 1), w: r, d: r, h: R.int(1, 2), c: pick() });
    } else if (kind === 'plate') {
      const S = R.int(3, Math.max(3, N + 1));
      const axis = R.pick(['z', 'x', 'y']);
      const thick = R.int(1, 2);
      const dims = axis === 'z' ? { w: S, d: S, h: thick } : axis === 'x' ? { w: thick, d: S, h: S } : { w: S, d: thick, h: S };
      shapes.push({ ...newShape('holebox', 0, 0, 0), axis, ...dims, c: pick() });
    } else if (kind === 'stack') {
      let r = R.int(3, Math.max(3, N + 1));
      let z = 0;
      const n = R.int(2, 3);
      for (let i = 0; i < n && r >= 1; i++) {
        const h = R.int(1, 2);
        const off = (R.int(3, Math.max(3, N + 1)) - r) / 2;
        shapes.push({ ...newShape('cylinder', off, off, z), w: r, d: r, h, c: pick() });
        z += h;
        r -= R.int(1, 2);
      }
      if (R.chance(0.4)) shapes.push({ ...newShape('cone', shapes[shapes.length - 1].x, shapes[shapes.length - 1].y, z), w: shapes[shapes.length - 1].w, d: shapes[shapes.length - 1].d, h: R.int(1, 2), c: pick() });
    } else if (kind === 'lying') {
      const L = R.int(3, Math.max(3, N + 1));
      v.box(0, 0, 0, L, 2, 1, pick());
      shapes.push({ ...newShape('cylinder', 0, 0, 1), axis: 'x', w: L, d: 2, h: 2, c: pick() });
    } else {
      const W = R.int(2, Math.max(2, N)), D = R.int(1, Math.max(1, N - 1));
      v.box(0, 0, 0, W, D, 2, pick());
      shapes.push({ ...newShape('quarter', W, 0, 0), axis: 'y', turn: 1, w: 2, d: D, h: 2, c: pick() });
    }
    return { blocks: v.list(), shapes };
  },
  // Blocks topped with a dome, cone, pyramid or sphere
  caps(R, N, pick) {
    const v = new Vox();
    const shapes = [];
    const S = R.int(2, Math.max(2, N));
    const H = R.int(1, Math.max(1, N - 1));
    const c = pick();
    if (R.chance(0.5)) v.box(0, 0, 0, S, S, H, c);
    else shapes.push({ ...newShape('cylinder', 0, 0, 0), w: S, d: S, h: H, c });
    const top = R.pick(['dome', 'cone', 'pyramid', 'sphere']);
    const hh = top === 'sphere' ? S : R.int(1, Math.max(1, S));
    shapes.push({ ...newShape(top, 0, 0, H), w: S, d: S, h: hh, c: pick() });
    return { blocks: v.list(), shapes };
  },
};

export const GENERATOR_TYPES = [...Object.keys(GENERATORS), ...Object.keys(SHAPE_GENERATORS)];
export const TYPE_LABELS = {
  notched: 'Notched', steps: 'Steps', profile: 'Letter forms', stack: 'Stacks', terraces: 'Terraces', arch: 'Block arches',
  curved: 'Round arches', round: 'Cylinders & holes', caps: 'Domes & cones',
};

// Turn some exposed top edges into ramps that slope down and away from the rest of the shape
function addRamps(R, blocks, chance) {
  const m = blockMap(blocks);
  const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  for (const b of blocks) {
    if (b.k !== 'cube' || m.has(key(b.x, b.y, b.z + 1)) || !R.chance(chance)) continue;
    // rise toward a side that has a neighbour at the same height; fall toward an open side
    const options = dirs
      .map(([dx, dy], d) => ({ d, inward: m.has(key(b.x + dx, b.y + dy, b.z)), outward: !m.has(key(b.x - dx, b.y - dy, b.z)) }))
      .filter((o) => o.inward && o.outward);
    if (!options.length) continue;
    b.k = 'ramp';
    b.d = R.pick(options).d;
  }
  return blocks;
}

/**
 * Make `count` models.
 * opts: { size: max extent (2–7), types: [...], ramps: 0–1 chance, colors: [hex...] | null, seed }
 */
export function generateModels({ count = 12, size = 4, types = GENERATOR_TYPES, ramps = 0.15, colors = null, seed = Date.now() } = {}) {
  const R = rng(seed);
  const out = [];
  for (let i = 0, tries = 0; i < count && tries < count * 10; tries++) {
    const type = R.pick(types.length ? types : GENERATOR_TYPES);
    const pal = colors && colors.length ? R.shuffle(colors) : null;
    let ci = 0;
    const pick = () => (pal ? pal[ci++ % pal.length] : undefined);
    if (SHAPE_GENERATORS[type]) {
      const made = SHAPE_GENERATORS[type](R, size, pick);
      out.push({ id: `iso_${Math.random().toString(36).slice(2, 10)}`, type: 'iso', kind: type, ...normalizeModel(made) });
      i++;
      continue;
    }
    let blocks = GENERATORS[type](R, size, pick);
    blocks = settle(largestComponent(blocks));
    if (blocks.length < 3) continue;
    if (ramps > 0) blocks = addRamps(R, blocks, ramps);
    if (R.chance(0.5)) blocks = rotateBlocks(blocks, R.int(1, 3));
    out.push({ id: `iso_${Math.random().toString(36).slice(2, 10)}`, type: 'iso', kind: type, blocks: normalizeBlocks(blocks), shapes: [] });
    i++;
  }
  return out;
}
