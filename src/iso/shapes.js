// Sizeable, curved and mathematical shapes for the isometric generator.
// A shape: { t: type, x, y, z, w, d, h, axis: 'x'|'y'|'z', turn: 0..3, c?: '#hex' }
// occupying the box [x, x+w] × [y, y+d] × [z, z+h]. Each is built as a mesh of flat faces
// ({ v: [[x,y,z]...], holes?: [[...]], n: [nx,ny,nz] }) in world coordinates.

export const SHAPE_TYPES = {
  box: { label: 'Box', size: [2, 2, 1], axes: [] },
  cylinder: { label: 'Cylinder', size: [2, 2, 2], axes: ['z', 'x', 'y'] },
  tube: { label: 'Tube', size: [2, 2, 1], axes: ['z', 'x', 'y'] },
  holebox: { label: 'Slab with hole', size: [3, 3, 1], axes: ['z', 'x', 'y'] },
  arch: { label: 'Arch', size: [3, 1, 3], axes: ['x', 'y'] },
  halfcyl: { label: 'Half cylinder', size: [2, 2, 1], axes: ['x', 'y', 'z'], turns: 4 },
  quarter: { label: 'Quarter round', size: [2, 2, 2], axes: ['x', 'y', 'z'], turns: 4 },
  cone: { label: 'Cone', size: [2, 2, 2], axes: ['z', 'x', 'y'] },
  dome: { label: 'Dome', size: [2, 2, 1], axes: ['z'] },
  sphere: { label: 'Sphere', size: [2, 2, 2], axes: [] },
  pyramid: { label: 'Pyramid', size: [2, 2, 2], axes: ['z'] },
};

const SEG = 48; // segments around curves

// Local frame: profile in (u, v), extrusion / height along t. Dims (A, B, T).
// axis z: world (u, v, t); axis x: world (t, u, v); axis y: world (u, t, v)
function frame(s) {
  const axis = SHAPE_TYPES[s.t]?.axes?.length ? s.axis || SHAPE_TYPES[s.t].axes[0] : 'z';
  const { x, y, z, w, d, h } = s;
  if (axis === 'x') return { A: d, B: h, T: w, map: ([u, v, t]) => [x + t, y + u, z + v], mapN: ([u, v, t]) => [t, u, v] };
  if (axis === 'y') return { A: w, B: h, T: d, map: ([u, v, t]) => [x + u, y + t, z + v], mapN: ([u, v, t]) => [u, t, v] };
  return { A: w, B: d, T: h, map: ([u, v, t]) => [x + u, y + v, z + t], mapN: ([u, v, t]) => [u, v, t] };
}

const norm = (v) => {
  const l = Math.hypot(...v) || 1;
  return v.map((c) => c / l);
};

function ellipse(cx, cy, rx, ry, a0 = 0, a1 = Math.PI * 2, n = SEG, closed = true) {
  const pts = [];
  const steps = closed ? n : n;
  for (let i = 0; i < (closed ? steps : steps + 1); i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return pts;
}

const signed2 = (pts) => pts.reduce((s, [x0, y0], i) => {
  const [x1, y1] = pts[(i + 1) % pts.length];
  return s + x0 * y1 - x1 * y0;
}, 0) / 2;
const ccw = (pts) => (signed2(pts) < 0 ? pts.slice().reverse() : pts);
const cw = (pts) => (signed2(pts) > 0 ? pts.slice().reverse() : pts);

// Split long edges so faces stay about one unit long (keeps the drawing order right next to blocks)
function densify(pts, maxLen = 1) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / maxLen - 1e-9));
    for (let k = 0; k < n; k++) out.push([x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n]);
  }
  return out;
}

/**
 * Extrude a 2D profile (outer ring + optional holes) along t from 0 to T.
 * Caps at t = 0 and t = T; side walls split into ≤1-unit steps along t.
 */
function extrude(F, outer, holes = []) {
  const faces = [];
  const o = ccw(outer);
  const hs = holes.map(cw);
  const steps = Math.max(1, Math.ceil(F.T - 1e-9));
  const push = (v3, n3, extra = {}) => faces.push({ v: v3.map(F.map), n: norm(F.mapN(n3)), ...extra });
  // caps (bottom faces -t, top faces +t)
  push(o.map(([u, v]) => [u, v, F.T]), [0, 0, 1], hs.length ? { holes: hs.map((h) => h.map(([u, v]) => F.map([u, v, F.T]))) } : {});
  push(o.slice().reverse().map(([u, v]) => [u, v, 0]), [0, 0, -1], hs.length ? { holes: hs.map((h) => h.slice().reverse().map(([u, v]) => F.map([u, v, 0]))) } : {});
  // walls (marked outer / inner so the renderer knows which surfaces can't hide their own outline)
  for (const [ri, ring] of [o, ...hs].entries()) {
    for (let i = 0; i < ring.length; i++) {
      const [u0, v0] = ring[i];
      const [u1, v1] = ring[(i + 1) % ring.length];
      const n2 = norm([v1 - v0, -(u1 - u0)]); // outward for CCW outer, into the hole for CW holes
      for (let s = 0; s < steps; s++) {
        const t0 = (F.T * s) / steps, t1 = (F.T * (s + 1)) / steps;
        push([[u0, v0, t0], [u1, v1, t0], [u1, v1, t1], [u0, v0, t1]], [n2[0], n2[1], 0], { wall: ri === 0 ? 'outer' : 'inner' });
      }
    }
  }
  return faces;
}

// Box: every face split into unit tiles so blocks set on it draw in the right order
function boxFaces(s) {
  const faces = [];
  const { x, y, z, w, d, h } = s;
  const split = (len) => {
    const n = Math.max(1, Math.ceil(len - 1e-9));
    return Array.from({ length: n + 1 }, (_, i) => (len * i) / n);
  };
  const X = split(w), Y = split(d), Z = split(h);
  const quad = (pts, n) => faces.push({ v: pts, n });
  for (let i = 0; i < X.length - 1; i++)
    for (let j = 0; j < Y.length - 1; j++) {
      const [a, b, c, e] = [X[i], X[i + 1], Y[j], Y[j + 1]];
      quad([[x + a, y + c, z + h], [x + b, y + c, z + h], [x + b, y + e, z + h], [x + a, y + e, z + h]], [0, 0, 1]);
      quad([[x + a, y + c, z], [x + a, y + e, z], [x + b, y + e, z], [x + b, y + c, z]], [0, 0, -1]);
    }
  for (let j = 0; j < Y.length - 1; j++)
    for (let k = 0; k < Z.length - 1; k++) {
      const [c, e, f, g] = [Y[j], Y[j + 1], Z[k], Z[k + 1]];
      quad([[x + w, y + c, z + f], [x + w, y + e, z + f], [x + w, y + e, z + g], [x + w, y + c, z + g]], [1, 0, 0]);
      quad([[x, y + c, z + f], [x, y + c, z + g], [x, y + e, z + g], [x, y + e, z + f]], [-1, 0, 0]);
    }
  for (let i = 0; i < X.length - 1; i++)
    for (let k = 0; k < Z.length - 1; k++) {
      const [a, b, f, g] = [X[i], X[i + 1], Z[k], Z[k + 1]];
      quad([[x + a, y + d, z + f], [x + b, y + d, z + f], [x + b, y + d, z + g], [x + a, y + d, z + g]], [0, 1, 0]);
      quad([[x + a, y, z + f], [x + a, y, z + g], [x + b, y, z + g], [x + b, y, z + f]], [0, -1, 0]);
    }
  return faces;
}

function archProfile(A, B) {
  const leg = Math.max(0.25, Math.min(A * 0.22, 0.75));
  const ow = A - 2 * leg;
  let r = ow / 2;
  const top = Math.max(0.25, Math.min(B * 0.25, 0.75));
  let spring = B - top - r;
  if (spring < 0) {
    r = Math.max(0.2, B - top);
    spring = 0;
  }
  const cx = A / 2;
  const arc = [];
  for (let i = 0; i <= SEG / 2; i++) {
    const a = Math.PI - (Math.PI * i) / (SEG / 2);
    arc.push([cx + r * Math.cos(a), spring + r * Math.sin(a) * (r < ow / 2 ? 1 : 1)]);
  }
  // when the opening is narrower than the space between the legs, step in to meet it
  const inner = cx - r;
  return [[0, 0], [leg, 0], ...(inner > leg + 1e-6 ? [[leg, spring], [inner, spring]] : [[leg, spring]]), ...arc.slice(1, -1), ...(inner > leg + 1e-6 ? [[A - inner, spring], [A - leg, spring]] : [[A - leg, spring]]), [A - leg, 0], [A, 0], [A, B], [0, B]];
}

function turnProfile(pts, A, B, turn) {
  const mu = turn & 1, mv = (turn >> 1) & 1;
  return pts.map(([u, v]) => [mu ? A - u : u, mv ? B - v : v]);
}

function revolve(F, profile, apexTop = false) {
  // profile: list of [radiusFraction, t] from bottom to top around the t axis, centre (A/2, B/2)
  const faces = [];
  const cx = F.A / 2, cy = F.B / 2;
  const ring = (k) => {
    const [rf, t] = profile[k];
    return Array.from({ length: SEG }, (_, i) => {
      const a = (i / SEG) * Math.PI * 2;
      return [cx + (F.A / 2) * rf * Math.cos(a), cy + (F.B / 2) * rf * Math.sin(a), t];
    });
  };
  // base
  const base = ring(0);
  faces.push({ v: base.slice().reverse().map(F.map), n: norm(F.mapN([0, 0, -1])) });
  for (let k = 0; k < profile.length - 1; k++) {
    const r0 = ring(k), r1 = ring(k + 1);
    for (let i = 0; i < SEG; i++) {
      const j = (i + 1) % SEG;
      const quad = [r0[i], r0[j], r1[j], r1[i]];
      const top = profile[k + 1][0] < 1e-6;
      const pts = top ? [r0[i], r0[j], r1[i]] : quad;
      // surface normal from the two directions along the surface (around, and up the profile)
      const a = ((i + 0.5) / SEG) * Math.PI * 2;
      const drf = profile[k + 1][0] - profile[k][0];
      const dt = profile[k + 1][1] - profile[k][1];
      const rx = F.A / 2 || 1e-6, ry = F.B / 2 || 1e-6;
      const n = norm([ry * Math.cos(a) * dt, rx * Math.sin(a) * dt, -rx * ry * drf]);
      faces.push({ v: pts.map(F.map), n: norm(F.mapN(n)) });
    }
  }
  if (!apexTop && profile[profile.length - 1][0] > 1e-6) {
    faces.push({ v: ring(profile.length - 1).map(F.map), n: norm(F.mapN([0, 0, 1])) });
  }
  return faces;
}

/** Mesh faces for a shape, in world coordinates. */
export function shapeFaces(s) {
  const F = frame(s);
  const { A, B, T } = F;
  switch (s.t) {
    case 'box':
      return boxFaces(s);
    case 'cylinder':
      return extrude(F, ellipse(A / 2, B / 2, A / 2, B / 2));
    case 'tube': {
      const k = 0.55;
      return extrude(F, ellipse(A / 2, B / 2, A / 2, B / 2), [ellipse(A / 2, B / 2, (A / 2) * k, (B / 2) * k)]);
    }
    case 'holebox': {
      const r = Math.min(A, B) * 0.28;
      return extrude(F, densify([[0, 0], [A, 0], [A, B], [0, B]]), [ellipse(A / 2, B / 2, r, r)]);
    }
    case 'arch':
      return extrude(F, densify(archProfile(A, B)));
    case 'halfcyl': {
      const pts = [...ellipse(A / 2, 0, A / 2, B, 0, Math.PI, SEG / 2, false)];
      return extrude(F, turnProfile(pts, A, B, (s.turn || 0) & 2 ? 2 : 0));
    }
    case 'quarter': {
      const pts = [[0, 0], ...ellipse(0, 0, A, B, 0, Math.PI / 2, SEG / 4, false)];
      return extrude(F, turnProfile(pts, A, B, s.turn || 0));
    }
    case 'cone':
      return revolve(F, [[1, 0], [0, T]], true);
    case 'dome': {
      const prof = Array.from({ length: 9 }, (_, i) => {
        const a = (i / 8) * (Math.PI / 2);
        return [Math.cos(a), T * Math.sin(a)];
      });
      return revolve(F, prof, true);
    }
    case 'sphere': {
      const prof = Array.from({ length: 17 }, (_, i) => {
        const a = -Math.PI / 2 + (i / 16) * Math.PI;
        return [Math.max(1e-6, Math.cos(a)), (T / 2) * (1 + Math.sin(a))];
      });
      prof[0][0] = 1e-6;
      const faces = revolve(F, prof, true);
      return faces.slice(1); // no flat base
    }
    case 'pyramid': {
      const apex = [A / 2, B / 2, T];
      const c = [[0, 0, 0], [A, 0, 0], [A, B, 0], [0, B, 0]];
      const faces = [{ v: c.slice().reverse().map(F.map), n: norm(F.mapN([0, 0, -1])) }];
      for (let i = 0; i < 4; i++) {
        const p = c[i], q = c[(i + 1) % 4];
        const e1 = [q[0] - p[0], q[1] - p[1], 0];
        const e2 = [apex[0] - p[0], apex[1] - p[1], apex[2]];
        const n = norm([e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]);
        faces.push({ v: [p, q, apex].map(F.map), n: norm(F.mapN(n)) });
      }
      return faces;
    }
    default:
      return boxFaces(s);
  }
}

export function shapeBounds(s) {
  return { x0: s.x, y0: s.y, z0: s.z, x1: s.x + s.w, y1: s.y + s.d, z1: s.z + s.h };
}

export function newShape(t, x, y, z) {
  const meta = SHAPE_TYPES[t] || SHAPE_TYPES.box;
  const [w, d, h] = meta.size;
  return { t, x, y, z, w, d, h, axis: meta.axes[0] || 'z', turn: 0 };
}
