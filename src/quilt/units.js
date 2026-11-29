// Pieced units: each fills a unit square with numbered slots (fabric roles are chosen per slot).
// Shared by the quilt engine and the block importer.

export function round(n, decimals = 4) {
  const f = 10 ** decimals;
  const r = Math.round(n * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

export function closeRing(ring, decimals = 4) {
  if (!ring || ring.length === 0) return [];
  const out = ring.map(([x, y]) => [round(x, decimals), round(y, decimals)]);
  const first = out[0];
  const last = out[out.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    out.push([first[0], first[1]]);
  }
  return out;
}

export function sampleArc(cx, cy, rx, ry, startRad, endRad, segments = 16) {
  const pts = [];
  for (let i = 0; i <= segments; i++) {
    const t = startRad + ((endRad - startRad) * i) / segments;
    pts.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]);
  }
  return pts;
}

export function transformUnitPoint([x, y], rotation, flipX = false) {
  const px = flipX ? 1 - x : x;
  const py = y;
  switch (rotation) {
    case 90:
      return [1 - py, px];
    case 180:
      return [1 - px, 1 - py];
    case 270:
      return [py, 1 - px];
    default:
      return [px, py];
  }
}

export const mkPoly = (pts, slot) => ({ ring: closeRing(pts), slot });

export const UNITS = {
  square: { slots: 1, build: () => [mkPoly([[0, 0], [1, 0], [1, 1], [0, 1]], 0)] },
  'rect-half': {
    slots: 2,
    build: () => [
      mkPoly([[0, 0], [0.5, 0], [0.5, 1], [0, 1]], 0),
      mkPoly([[0.5, 0], [1, 0], [1, 1], [0.5, 1]], 1),
    ],
  },
  hst: {
    slots: 2,
    build: () => [
      mkPoly([[0, 0], [1, 0], [0, 1]], 0),
      mkPoly([[1, 0], [1, 1], [0, 1]], 1),
    ],
  },
  qst: {
    slots: 4,
    build: () => [
      mkPoly([[0, 0], [1, 0], [0.5, 0.5]], 0),
      mkPoly([[1, 0], [1, 1], [0.5, 0.5]], 1),
      mkPoly([[1, 1], [0, 1], [0.5, 0.5]], 2),
      mkPoly([[0, 1], [0, 0], [0.5, 0.5]], 3),
    ],
  },
  'flying-geese': {
    slots: 2,
    build: () => [
      mkPoly([[0, 1], [0.5, 0], [1, 1]], 0),
      mkPoly([[0, 0], [0.5, 0], [0, 1]], 1),
      mkPoly([[0.5, 0], [1, 0], [1, 1]], 1),
    ],
  },
  'square-in-square': {
    slots: 2,
    build: () => [
      mkPoly([[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]], 0),
      mkPoly([[0, 0], [0.5, 0], [0, 0.5]], 1),
      mkPoly([[0.5, 0], [1, 0], [1, 0.5]], 1),
      mkPoly([[1, 0.5], [1, 1], [0.5, 1]], 1),
      mkPoly([[0, 0.5], [0.5, 1], [0, 1]], 1),
    ],
  },
  snowball: {
    slots: 2,
    build: () => {
      const c = 0.25;
      return [
        mkPoly([[c, 0], [1 - c, 0], [1, c], [1, 1 - c], [1 - c, 1], [c, 1], [0, 1 - c], [0, c]], 0),
        mkPoly([[0, 0], [c, 0], [0, c]], 1),
        mkPoly([[1 - c, 0], [1, 0], [1, c]], 1),
        mkPoly([[1, 1 - c], [1, 1], [1 - c, 1]], 1),
        mkPoly([[0, 1 - c], [c, 1], [0, 1]], 1),
      ];
    },
  },
  'drunkards-path': {
    slots: 2,
    build: () => {
      const r = 0.65;
      const arc = sampleArc(0, 0, r, r, 0, Math.PI / 2, 12);
      return [
        mkPoly([[0, 0], ...arc], 0),
        mkPoly([...arc.slice().reverse(), [1, 0], [1, 1], [0, 1]], 1),
      ];
    },
  },
  'quarter-circle-fan': {
    slots: 3,
    build: () => {
      const a1 = sampleArc(0, 0, 0.4, 0.4, 0, Math.PI / 2, 10);
      const a2 = sampleArc(0, 0, 0.8, 0.8, 0, Math.PI / 2, 12);
      return [
        mkPoly([[0, 0], ...a1], 0),
        mkPoly([...a1, ...a2.slice().reverse()], 1),
        mkPoly([...a2, [0, 1], [1, 1], [1, 0]], 2),
      ];
    },
  },
  diamond: {
    slots: 2,
    build: () => [
      mkPoly([[0.5, 0], [0.85, 0.5], [0.5, 1], [0.15, 0.5]], 0),
      mkPoly([[0, 0], [0.5, 0], [0.15, 0.5], [0, 0.5]], 1),
      mkPoly([[0.5, 0], [1, 0], [1, 0.5], [0.85, 0.5]], 1),
      mkPoly([[0.85, 0.5], [1, 0.5], [1, 1], [0.5, 1]], 1),
      mkPoly([[0, 0.5], [0.15, 0.5], [0.5, 1], [0, 1]], 1),
    ],
  },
  kite: {
    slots: 2,
    build: () => [
      mkPoly([[0, 0], [0.7, 0.3], [1, 1], [0.3, 0.7]], 0),
      mkPoly([[0, 0], [1, 0], [1, 1], [0.7, 0.3]], 1),
      mkPoly([[0, 0], [0.3, 0.7], [1, 1], [0, 1]], 1),
    ],
  },
  'strip-n': {
    slots: 2,
    build: (n = 3) => {
      const k = Math.max(2, Math.min(5, n));
      const w = 1 / k;
      return Array.from({ length: k }, (_, i) =>
        mkPoly([[i * w, 0], [(i + 1) * w, 0], [(i + 1) * w, 1], [i * w, 1]], i % 2)
      );
    },
  },
  'log-cabin-n': {
    slots: 3,
    build: (rounds = 2) => {
      const s = 1 / (2 * rounds + 1);
      const c0 = rounds * s;
      const c1 = (rounds + 1) * s;
      const out = [mkPoly([[c0, c0], [c1, c0], [c1, c1], [c0, c1]], 2)];
      for (let r = 1; r <= rounds; r++) {
        const lo = (rounds - r) * s;
        const hi = (rounds + r + 1) * s;
        const inLo = lo + s;
        const inHi = hi - s;
        out.push(mkPoly([[lo, lo], [inHi, lo], [inHi, inLo], [lo, inLo]], 0));
        out.push(mkPoly([[inHi, lo], [hi, lo], [hi, inHi], [inHi, inHi]], 0));
        out.push(mkPoly([[inLo, inHi], [hi, inHi], [hi, hi], [inLo, hi]], 1));
        out.push(mkPoly([[lo, inLo], [inLo, inLo], [inLo, hi], [lo, hi]], 1));
      }
      return out;
    },
  },
  'courthouse-steps': {
    slots: 3,
    build: (rounds = 2) => {
      const s = 1 / (2 * rounds + 1);
      const c0 = rounds * s;
      const c1 = (rounds + 1) * s;
      const out = [mkPoly([[c0, c0], [c1, c0], [c1, c1], [c0, c1]], 2)];
      for (let r = 1; r <= rounds; r++) {
        const lo = (rounds - r) * s;
        const hi = (rounds + r + 1) * s;
        const inLo = lo + s;
        const inHi = hi - s;
        out.push(mkPoly([[inLo, lo], [inHi, lo], [inHi, inLo], [inLo, inLo]], 0));
        out.push(mkPoly([[inLo, inHi], [inHi, inHi], [inHi, hi], [inLo, hi]], 0));
        out.push(mkPoly([[lo, lo], [inLo, lo], [inLo, hi], [lo, hi]], 1));
        out.push(mkPoly([[inHi, lo], [hi, lo], [hi, hi], [inHi, hi]], 1));
      }
      return out;
    },
  },
  hexagon: {
    slots: 2,
    build: () => [
      mkPoly([[0.25, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0.25, 1], [0, 0.5]], 0),
      mkPoly([[0, 0], [0.25, 0], [0, 0.5]], 1),
      mkPoly([[0.75, 0], [1, 0], [1, 0.5]], 1),
      mkPoly([[1, 0.5], [1, 1], [0.75, 1]], 1),
      mkPoly([[0, 0.5], [0.25, 1], [0, 1]], 1),
    ],
  },
  'octagon-corner': {
    slots: 2,
    build: () => {
      const k = 0.2929;
      return [
        mkPoly([[k, 0], [1 - k, 0], [1, k], [1, 1 - k], [1 - k, 1], [k, 1], [0, 1 - k], [0, k]], 0),
        mkPoly([[0, 0], [k, 0], [0, k]], 1),
        mkPoly([[1 - k, 0], [1, 0], [1, k]], 1),
        mkPoly([[1, 1 - k], [1, 1], [1 - k, 1]], 1),
        mkPoly([[0, 1 - k], [k, 1], [0, 1]], 1),
      ];
    },
  },
};
