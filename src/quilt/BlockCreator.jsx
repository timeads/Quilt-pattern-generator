// Block creator: draw a block on an N×N grid from pieced units, add free shapes on top (a shape
// library, your own drawn outlines, paper cuts and isometric designs), and turn, flip and
// recolour any square, section or shape. Saved blocks repeat in every setting.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine, ArrowUpToLine, BoxSelect, Check, Copy, Eraser, FlipHorizontal2, FlipVertical2, Move, MousePointerClick,
  Paintbrush, PenTool, Redo2, RotateCcw, RotateCw, Save, Shapes, Trash2, Undo2, X,
} from 'lucide-react';
import { UNITS, transformUnitPoint } from './units.js';
import { blockSvg } from './analyze.js';
import { FREE_SHAPES, bounds, partsFromCutDesign, partsFromCut, partsFromIso } from './freeShapes.js';
import { designSvg, cutSvg } from '../cuts/compose.js';
import { isoSvg } from '../iso/render.js';

const UNIT_LABELS = {
  square: 'Square', hst: 'Half-square triangle', 'rect-half': 'Two rectangles', qst: 'Quarter-square triangle',
  'flying-geese': 'Flying geese', 'square-in-square': 'Square in a square', snowball: 'Snowball', 'drunkards-path': "Drunkard's path",
  'quarter-circle-fan': 'Quarter circles', diamond: 'Diamond', kite: 'Kite', 'strip-n': 'Strips', 'log-cabin-n': 'Log cabin',
  'courthouse-steps': 'Courthouse steps', hexagon: 'Hexagon', 'octagon-corner': 'Octagon',
};
const btn = 'px-2.5 py-1.5 rounded-xl border-2 font-semibold text-xs flex items-center justify-center gap-1.5 select-none';
const btnLight = `${btn} bg-white text-stone-800 border-stone-300 hover:bg-stone-100 disabled:opacity-40`;
const eyebrow = 'eyebrow text-[11px] text-stone-500';

// moving a cell's contents (same rules as the quilt engine)
const mirrorH = (c) => ({ ...c, flipX: !c.flipX, rotation: (360 - c.rotation) % 360 });
const mirrorV = (c) => ({ ...c, flipX: !c.flipX, rotation: (180 - c.rotation + 360) % 360 });
const turn = (c, d) => ({ ...c, rotation: (c.rotation + d) % 360 });
const plain = (role) => ({ unit: 'square', rotation: 0, flipX: false, roles: [role] });
const gid = () => Math.random().toString(36).slice(2, 8);

function inPoly([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const pieces = (cell) => (UNITS[cell.unit] || UNITS.square).build(cell.count).map((p) => ({ slot: p.slot, ring: p.ring.map((pt) => transformUnitPoint(pt, cell.rotation, cell.flipX)) }));
const slotsOf = (unit) => (UNITS[unit] || UNITS.square).slots;
const mapPts = (pts, f) => pts.map((p) => f(p));

export default function BlockCreator({ roles, presets = [], initial = null, onSave, onClose, cutDesigns = [], cuts = [], isoDesigns = [] }) {
  const roleNames = Object.keys(roles);
  const ground = roleNames.includes('light') ? 'light' : roleNames[0];
  const [n, setN] = useState(initial?.block?.grid || 4);
  const [cells, setCells] = useState(() => initial?.block?.cells?.map((c) => ({ ...c, roles: [...c.roles] })) || Array.from({ length: 16 }, () => plain(ground)));
  const [free, setFree] = useState(() => (initial?.block?.free || []).map((f) => ({ ...f, g: f.g || gid() })));
  const [name, setName] = useState(initial?.name || 'My block');
  const [tool, setTool] = useState('shape'); // shape | paint | turn | flip | erase | section | move | draw
  const [panel, setPanel] = useState('pieced'); // pieced | free | import
  const [unit, setUnit] = useState('hst');
  const [role, setRole] = useState(roleNames.includes('dark') ? 'dark' : roleNames[0]);
  const [sym, setSym] = useState('none');
  const [past, setPast] = useState([]);
  const [future, setFuture] = useState([]);
  const [hover, setHover] = useState(null);
  const [region, setRegion] = useState(null); // selected section { r0, c0, r1, c1 }
  const [selG, setSelG] = useState(null); // selected free shape group
  const [drawPts, setDrawPts] = useState([]); // outline being drawn (block units)
  const [snapDraw, setSnapDraw] = useState(true);
  const [importKind, setImportKind] = useState('cuts');
  const [live, setLive] = useState(null); // free shapes while dragging
  const svgRef = useRef(null);
  const drag = useRef(null);
  const justDragged = useRef(false); // a drag ends with a click; don't treat it as a tap

  const freeNow = live || free;

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') { if (drawPts.length) setDrawPts([]); else onClose(); }
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && selG) { e.preventDefault(); deleteFree(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ---- history (grid and free shapes together)
  const commit = (next) => {
    setPast((p) => [...p.slice(-60), { cells, n, free }]);
    setFuture([]);
    if (next.cells) setCells(next.cells);
    if (next.n) setN(next.n);
    if (next.free) setFree(next.free);
  };
  const undo = () => {
    if (!past.length) return;
    const last = past[past.length - 1];
    setFuture((f) => [{ cells, n, free }, ...f]);
    setPast((p) => p.slice(0, -1));
    setCells(last.cells); setN(last.n); setFree(last.free);
  };
  const redo = () => {
    if (!future.length) return;
    const nx = future[0];
    setPast((p) => [...p, { cells, n, free }]);
    setFuture((f) => f.slice(1));
    setCells(nx.cells); setN(nx.n); setFree(nx.free);
  };

  const resize = (m) => {
    m = Math.max(1, Math.min(8, m));
    if (m === n) return;
    const next = [];
    for (let r = 0; r < m; r++) for (let c = 0; c < m; c++) next.push(r < n && c < n ? cells[r * n + c] : plain(ground));
    setRegion(null);
    commit({ cells: next, n: m });
  };

  // ---- grid squares
  const place = (r, c, cell) => {
    const next = [...cells];
    const put = (rr, cc, v) => { next[rr * n + cc] = v; };
    const R = n - 1 - r, C = n - 1 - c;
    put(r, c, cell);
    if (sym === 'mirrorH' || sym === 'quad') put(r, C, mirrorH(cell));
    if (sym === 'mirrorV' || sym === 'quad') put(R, c, mirrorV(cell));
    if (sym === 'quad') put(R, C, turn(cell, 180));
    if (sym === 'rot4') { put(c, R, turn(cell, 90)); put(R, C, turn(cell, 180)); put(C, r, turn(cell, 270)); }
    commit({ cells: next });
  };

  const pointAt = (e) => {
    const svg = svgRef.current;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    const c = Math.min(n - 1, Math.max(0, Math.floor(p.x)));
    const r = Math.min(n - 1, Math.max(0, Math.floor(p.y)));
    return { r, c, u: p.x - c, v: p.y - r, x: p.x, y: p.y };
  };

  const gridClick = (e) => {
    if (justDragged.current) { justDragged.current = false; return; }
    const { r, c, u, v, x, y } = pointAt(e);
    if (tool === 'draw') {
      const s = snapDraw ? 4 : 0; // snap to quarter squares
      const q = s ? [Math.round(x * s) / s, Math.round(y * s) / s] : [x, y];
      const first = drawPts[0];
      if (first && drawPts.length >= 3 && Math.hypot(q[0] - first[0], q[1] - first[1]) < 0.15) { finishDraw(); return; }
      setDrawPts((d) => [...d, [Math.min(n, Math.max(0, q[0])), Math.min(n, Math.max(0, q[1]))]]);
      return;
    }
    if (tool === 'move') { setSelG(null); return; }
    if (tool === 'section') return;
    const cur = cells[r * n + c];
    if (tool === 'shape') {
      if (cur.unit === unit) { place(r, c, turn(cur, 90)); return; }
      const k = slotsOf(unit);
      const back = cur.roles[cur.roles.length - 1] || ground;
      const rs = Array.from({ length: k }, (_, i) => (i % 2 === 0 ? role : back === role ? ground : back));
      place(r, c, { unit, rotation: 0, flipX: false, roles: rs });
    } else if (tool === 'paint') {
      const hit = pieces(cur).find((pc) => inPoly([u, v], pc.ring));
      const slot = hit ? hit.slot : 0;
      const rs = Array.from({ length: slotsOf(cur.unit) }, (_, i) => cur.roles[i % cur.roles.length] || ground);
      if (rs[slot] === role) return;
      rs[slot] = role;
      place(r, c, { ...cur, roles: rs });
    } else if (tool === 'turn') place(r, c, turn(cur, 90));
    else if (tool === 'flip') place(r, c, { ...cur, flipX: !cur.flipX });
    else if (tool === 'erase') place(r, c, plain(ground));
  };

  // ---- sections (a box of squares): select by dragging, then turn / flip / clear
  const sectionDown = (e) => {
    justDragged.current = false; // a fresh press on the grid itself
    if (tool !== 'section') return;
    const { r, c } = pointAt(e);
    svgRef.current.setPointerCapture?.(e.pointerId);
    drag.current = { kind: 'section', r, c };
    setRegion({ r0: r, c0: c, r1: r, c1: c });
  };
  const reg = region && { r0: Math.min(region.r0, region.r1), r1: Math.max(region.r0, region.r1), c0: Math.min(region.c0, region.c1), c1: Math.max(region.c0, region.c1) };
  const regSquare = reg && reg.r1 - reg.r0 === reg.c1 - reg.c0;
  const sectionOp = (op) => {
    if (!reg) return;
    const next = [...cells];
    const { r0, r1, c0, c1 } = reg;
    const s = r1 - r0 + 1;
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const cell = cells[r * n + c];
      if (op === 'flipH') next[r * n + (c0 + c1 - c)] = mirrorH(cell);
      else if (op === 'flipV') next[(r0 + r1 - r) * n + c] = mirrorV(cell);
      else if (op === 'cw') next[(r0 + (c - c0)) * n + (c0 + (s - 1 - (r - r0)))] = turn(cell, 90);
      else if (op === 'ccw') next[(r0 + (s - 1 - (c - c0))) * n + (c0 + (r - r0))] = turn(cell, 270);
      else if (op === 'clear') next[r * n + c] = plain(ground);
      else if (op === 'fill') next[r * n + c] = { unit: 'square', rotation: 0, flipX: false, roles: [role] };
    }
    commit({ cells: next });
  };

  // ---- whole block: turn or flip everything (squares and free shapes)
  const wholeOp = (op) => {
    const next = new Array(n * n);
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      const cell = cells[r * n + c];
      if (op === 'cw') next[c * n + (n - 1 - r)] = turn(cell, 90);
      else if (op === 'flipH') next[r * n + (n - 1 - c)] = mirrorH(cell);
      else next[(n - 1 - r) * n + c] = mirrorV(cell);
    }
    const f = op === 'cw' ? ([x, y]) => [1 - y, x] : op === 'flipH' ? ([x, y]) => [1 - x, y] : ([x, y]) => [x, 1 - y];
    commit({ cells: next, free: free.map((p) => ({ ...p, pts: mapPts(p.pts, f) })) });
  };

  // ---- free shapes
  const addParts = (parts) => {
    const g = gid();
    commit({ free: [...free, ...parts.map((p) => ({ g, pts: p.pts, role: p.role }))] });
    setSelG(g);
    setTool('move');
  };
  const addShape = (id) => {
    const shape = FREE_SHAPES[id];
    const size = 0.5;
    addParts(shape.parts.map((p) => ({
      role: p.slot ? ground : role,
      pts: p.pts.map(([x, y]) => [0.5 - size / 2 + x * size, 0.5 - size / 2 + y * size]),
    })));
  };
  const finishDraw = () => {
    if (drawPts.length >= 3) addParts([{ role, pts: drawPts.map(([x, y]) => [x / n, y / n]) }]);
    setDrawPts([]);
  };
  const groupParts = (g, list = freeNow) => list.filter((p) => p.g === g);
  const groupBox = (g, list = freeNow) => { const ps = groupParts(g, list); return ps.length ? bounds(ps.flatMap((p) => p.pts)) : null; };
  const editGroup = (f) => commit({ free: free.map((p) => (p.g === selG ? { ...p, pts: mapPts(p.pts, f) } : p)) });
  const groupCentre = () => { const b = groupBox(selG, free); return [b.x + b.w / 2, b.y + b.h / 2]; };
  const turnGroup = (deg) => {
    const [cx, cy] = groupCentre();
    const a = (deg * Math.PI) / 180, co = Math.cos(a), si = Math.sin(a);
    editGroup(([x, y]) => [cx + (x - cx) * co - (y - cy) * si, cy + (x - cx) * si + (y - cy) * co]);
  };
  const flipGroup = (axis) => { const [cx, cy] = groupCentre(); editGroup(([x, y]) => (axis === 'h' ? [2 * cx - x, y] : [x, 2 * cy - y])); };
  const orderGroup = (where) => {
    const mine = free.filter((p) => p.g === selG), rest = free.filter((p) => p.g !== selG);
    commit({ free: where === 'front' ? [...rest, ...mine] : [...mine, ...rest] });
  };
  const duplicateGroup = () => {
    const g = gid();
    commit({ free: [...free, ...groupParts(selG, free).map((p) => ({ ...p, g, pts: mapPts(p.pts, ([x, y]) => [x + 0.05, y + 0.05]) }))] });
    setSelG(g);
  };
  const deleteFree = () => { commit({ free: free.filter((p) => p.g !== selG) }); setSelG(null); };
  const colourGroup = (rl) => commit({ free: free.map((p) => (p.g === selG ? { ...p, role: rl } : p)) });

  const freeDown = (e, part) => {
    if (tool === 'paint') {
      e.stopPropagation();
      commit({ free: free.map((p) => (p === part ? { ...p, role } : p)) });
      return;
    }
    if (tool !== 'move') return;
    e.stopPropagation();
    justDragged.current = true; // the click that ends this press lands on the grid; ignore it
    setSelG(part.g);
    svgRef.current.setPointerCapture?.(e.pointerId);
    const { x, y } = pointAt(e);
    drag.current = { kind: 'move', g: part.g, start: [x / n, y / n], base: free };
  };
  const handleDown = (e, kind) => {
    e.stopPropagation();
    justDragged.current = true;
    svgRef.current.setPointerCapture?.(e.pointerId);
    const { x, y } = pointAt(e);
    const b = groupBox(selG, free);
    drag.current = { kind, g: selG, start: [x / n, y / n], base: free, c: [b.x + b.w / 2, b.y + b.h / 2] };
  };
  const pointerMove = (e) => {
    const { r, c, x, y } = pointAt(e);
    setHover(r * n + c);
    const d = drag.current;
    if (!d) return;
    if (d.kind === 'section') { setRegion((g) => ({ ...g, r1: r, c1: c })); return; }
    const px = x / n, py = y / n;
    const [sx, sy] = d.start;
    let f;
    if (d.kind === 'move') f = ([u, v]) => [u + px - sx, v + py - sy];
    else if (d.kind === 'scale') {
      const k = Math.max(0.05, Math.hypot(px - d.c[0], py - d.c[1]) / Math.max(1e-3, Math.hypot(sx - d.c[0], sy - d.c[1])));
      f = ([u, v]) => [d.c[0] + (u - d.c[0]) * k, d.c[1] + (v - d.c[1]) * k];
    } else if (d.kind === 'rotate') {
      let a = Math.atan2(py - d.c[1], px - d.c[0]) - Math.atan2(sy - d.c[1], sx - d.c[0]);
      if (!e.altKey) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
      const co = Math.cos(a), si = Math.sin(a);
      f = ([u, v]) => [d.c[0] + (u - d.c[0]) * co - (v - d.c[1]) * si, d.c[1] + (u - d.c[0]) * si + (v - d.c[1]) * co];
    }
    d.moved = true;
    setLive(d.base.map((p) => (p.g === d.g ? { ...p, pts: mapPts(p.pts, f) } : p)));
  };
  const pointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.moved) justDragged.current = true;
    if (d && d.kind !== 'section' && d.moved && live) commit({ free: live });
    setLive(null);
  };

  const block = useMemo(() => ({ grid: n, symmetry: 'none', cells, ...(free.length ? { free: free.map(({ pts, role: rl }) => ({ pts: pts.map(([x, y]) => [Math.round(x * 10000) / 10000, Math.round(y * 10000) / 10000]), role: rl })) } : {}) }), [n, cells, free]);
  const unitIds = Object.keys(UNITS);
  const selBox = selG ? groupBox(selG) : null;
  const toolBtn = (id, label, Icon) => (
    <button key={id} type="button" onClick={() => { setTool(id); if (id !== 'move') setSelG(null); if (id !== 'section') setRegion(null); }} aria-pressed={tool === id} className={`${btn} ${tool === id ? 'bg-stone-900 text-white border-stone-900' : 'bg-white text-stone-800 border-stone-300 hover:bg-stone-100'}`}>
      <Icon className="w-4 h-4" /> {label}
    </button>
  );
  const hs = 0.035 * n;
  const imports = importKind === 'cuts'
    ? [...cutDesigns.map((r) => ({ id: r.id, svg: designSvg(r.spec), parts: () => partsFromCutDesign(r.spec, roles), name: 'Paper-cut design' })), ...cuts.map((r) => ({ id: r.id, svg: cutSvg(r.spec), parts: () => partsFromCut(r.spec, roles), name: r.spec.name || 'Cut' }))]
    : isoDesigns.map((r) => ({ id: r.id, svg: isoSvg(r.spec, { bare: true }), parts: () => partsFromIso(r.spec, roles), name: 'Isometric design' }));

  return (
    <div className="fixed inset-0 z-[60] flex items-end md:items-center justify-center">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} aria-hidden="true" />
      <div role="dialog" aria-modal="true" aria-label="Block creator" className="relative w-full md:w-[1080px] max-h-[95dvh] overflow-y-auto bg-white border-2 border-stone-900 rounded-t-3xl md:rounded-3xl shadow-chunky-lg p-4 md:p-6 pb-[calc(1rem+env(safe-area-inset-bottom))] text-sm space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display font-extrabold text-2xl tracking-tight">{initial?.id ? 'Edit block' : 'Create a block'}</h2>
            <p className="text-stone-500 text-xs mt-0.5">Build the grid from pieced shapes, then add free shapes, drawings, paper cuts or isometric designs on top. Saved blocks repeat in every setting.</p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-xl hover:bg-stone-100" aria-label="Close"><X className="w-5 h-5" /></button>
        </div>

        <div className="grid md:grid-cols-[230px_1fr_250px] gap-4">
          {/* left: what to add */}
          <div className="space-y-2 order-2 md:order-1">
            <div className="flex rounded-xl bg-stone-100 p-1" role="tablist" aria-label="Add">
              {[['pieced', 'Pieced'], ['free', 'Free shapes'], ['import', 'Import']].map(([k, l]) => (
                <button key={k} type="button" role="tab" aria-selected={panel === k} onClick={() => setPanel(k)} className={`flex-1 px-1.5 py-1.5 rounded-lg text-[11px] font-semibold ${panel === k ? 'bg-stone-900 text-white' : 'text-stone-700'}`}>{l}</button>
              ))}
            </div>
            {panel === 'pieced' && (
              <div className="grid grid-cols-4 md:grid-cols-3 gap-1.5">
                {unitIds.map((u) => {
                  const sample = { grid: 1, cells: [{ unit: u, rotation: 0, flipX: false, roles: Array.from({ length: slotsOf(u) }, (_, i) => (i % 2 === 0 ? role : ground)) }] };
                  return (
                    <button key={u} type="button" onClick={() => { setUnit(u); setTool('shape'); setSelG(null); }} aria-pressed={unit === u && tool === 'shape'} title={UNIT_LABELS[u] || u} aria-label={UNIT_LABELS[u] || u}
                      className={`aspect-square rounded-xl border-2 p-1 bg-white ${unit === u && tool === 'shape' ? 'border-stone-900 shadow-chunky' : 'border-stone-200 hover:border-stone-400'}`}
                      dangerouslySetInnerHTML={{ __html: blockSvg(sample, roles) }} />
                  );
                })}
              </div>
            )}
            {panel === 'free' && (
              <div className="space-y-2">
                <div className="grid grid-cols-4 md:grid-cols-3 gap-1.5">
                  {Object.entries(FREE_SHAPES).map(([id, sh]) => (
                    <button key={id} type="button" onClick={() => addShape(id)} title={`Add ${sh.label}`} aria-label={`Add ${sh.label}`} className="aspect-square rounded-xl border-2 border-stone-200 hover:border-stone-900 bg-white p-1.5">
                      <svg viewBox="-0.05 -0.05 1.1 1.1" className="w-full h-full">
                        {sh.parts.map((p, i) => <polygon key={i} points={p.pts.map(([x, y]) => `${x},${y}`).join(' ')} fill={roles[p.slot ? ground : role]} />)}
                      </svg>
                    </button>
                  ))}
                </div>
                <button type="button" onClick={() => { setTool('draw'); setSelG(null); setDrawPts([]); }} aria-pressed={tool === 'draw'} className={`${btn} w-full ${tool === 'draw' ? 'bg-stone-900 text-white border-stone-900' : 'bg-white text-stone-800 border-stone-300'}`}><PenTool className="w-4 h-4" /> Draw your own shape</button>
                {tool === 'draw' && (
                  <div className="space-y-1.5 text-xs">
                    <p className="text-stone-500">Tap points on the block. Tap the first point again, or Finish, to close the shape.</p>
                    <label className="flex items-center gap-1.5"><input type="checkbox" checked={snapDraw} onChange={(e) => setSnapDraw(e.target.checked)} /> Snap to quarter squares</label>
                    <div className="flex gap-1.5">
                      <button type="button" className={`${btnLight} flex-1`} onClick={finishDraw} disabled={drawPts.length < 3}><Check className="w-4 h-4" /> Finish</button>
                      <button type="button" className={btnLight} onClick={() => setDrawPts((d) => d.slice(0, -1))} disabled={!drawPts.length}>Back</button>
                    </div>
                  </div>
                )}
              </div>
            )}
            {panel === 'import' && (
              <div className="space-y-2">
                <div className="flex gap-1">
                  {[['cuts', 'Paper cuts'], ['iso', 'Isometric']].map(([k, l]) => (
                    <button key={k} type="button" onClick={() => setImportKind(k)} aria-pressed={importKind === k} className={`flex-1 px-2 py-1 rounded-full border text-[11px] font-semibold ${importKind === k ? 'bg-stone-900 text-white border-stone-900' : 'bg-white border-stone-300'}`}>{l}</button>
                  ))}
                </div>
                {imports.length ? (
                  <div className="grid grid-cols-4 md:grid-cols-3 gap-1.5 max-h-72 overflow-y-auto">
                    {imports.map((it) => (
                      <button key={it.id} type="button" onClick={() => { const parts = it.parts(); if (parts.length) addParts(parts); }} title={`Add ${it.name}`} aria-label={`Add ${it.name}`} className="aspect-square rounded-xl border-2 border-stone-200 hover:border-stone-900 bg-white p-1 [&>svg]:w-full [&>svg]:h-full" dangerouslySetInnerHTML={{ __html: it.svg }} />
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-stone-500">{importKind === 'cuts' ? 'Keep paper-cut designs or add cuts in Paper Cuts and they show up here.' : 'Keep isometric designs in Isometric and they show up here.'}</p>
                )}
                <p className="text-[11px] text-stone-500 leading-snug">Imported colours are matched to the palette by lightness, so light and dark stay where they were.</p>
              </div>
            )}
            <span className={`${eyebrow} block pt-1`}>Colour</span>
            <div className="flex flex-wrap gap-1.5">
              {roleNames.map((rn) => (
                <button key={rn} type="button" onClick={() => { setRole(rn); if (selG) colourGroup(rn); }} aria-pressed={role === rn} aria-label={`Colour ${rn}`} title={selG ? `Colour the selected shape ${rn}` : rn}
                  className={`w-8 h-8 rounded-lg border-2 ${role === rn ? 'border-stone-900 ring-2 ring-offset-1 ring-stone-900' : 'border-black/15'}`} style={{ background: roles[rn] }} />
              ))}
            </div>
          </div>

          {/* middle: the block */}
          <div className="space-y-2 order-1 md:order-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {toolBtn('shape', 'Place', MousePointerClick)}
              {toolBtn('paint', 'Paint', Paintbrush)}
              {toolBtn('turn', 'Turn', RotateCw)}
              {toolBtn('flip', 'Flip', FlipHorizontal2)}
              {toolBtn('erase', 'Clear', Eraser)}
              {toolBtn('section', 'Section', BoxSelect)}
              {toolBtn('move', 'Shapes', Move)}
              <span className="flex-1" />
              <button type="button" className={btnLight} onClick={undo} disabled={!past.length} aria-label="Undo"><Undo2 className="w-4 h-4" /></button>
              <button type="button" className={btnLight} onClick={redo} disabled={!future.length} aria-label="Redo"><Redo2 className="w-4 h-4" /></button>
            </div>
            <div className="rounded-2xl bg-stone-100 p-3">
              <svg
                ref={svgRef}
                viewBox={`${-0.08 * n} ${-0.08 * n} ${n * 1.16} ${n * 1.16}`}
                className="w-full max-h-[52dvh] aspect-square touch-none select-none cursor-pointer"
                onClick={gridClick}
                onPointerDown={sectionDown}
                onPointerMove={pointerMove}
                onPointerUp={pointerUp}
                onPointerCancel={pointerUp}
                onPointerLeave={() => setHover(null)}
                role="application"
                aria-label="Block grid"
              >
                {cells.map((cell, i) => {
                  const r = Math.floor(i / n), c = i % n;
                  return (
                    <g key={i} transform={`translate(${c} ${r})`}>
                      {pieces(cell).map((pc, j) => {
                        const f = roles[cell.roles[pc.slot % cell.roles.length]] || '#ccc';
                        return <polygon key={j} points={pc.ring.map(([x, y]) => `${x},${y}`).join(' ')} fill={f} stroke={f} strokeWidth={0.01} />;
                      })}
                    </g>
                  );
                })}
                {Array.from({ length: n + 1 }, (_, k) => (
                  <g key={k} stroke="#141518" strokeOpacity={0.18} strokeWidth={0.015} pointerEvents="none">
                    <line x1={k} y1={0} x2={k} y2={n} />
                    <line x1={0} y1={k} x2={n} y2={k} />
                  </g>
                ))}
                {/* free shapes on top of the grid */}
                <g data-free="1" pointerEvents={tool === 'move' || tool === 'paint' ? 'auto' : 'none'}>
                  {freeNow.map((p, i) => (
                    <polygon key={i} points={p.pts.map(([x, y]) => `${x * n},${y * n}`).join(' ')} fill={roles[p.role] || '#999'} stroke={roles[p.role] || '#999'} strokeWidth={0.01}
                      onPointerDown={(e) => freeDown(e, p)} onClick={(e) => e.stopPropagation()} style={{ cursor: tool === 'move' ? 'move' : 'pointer' }} />
                  ))}
                </g>
                {/* outside the block: free shapes are cropped there in the quilt */}
                <path d={`M${-0.08 * n} ${-0.08 * n}h${n * 1.16}v${n * 1.16}h${-n * 1.16}Z M0 0v${n}h${n}v${-n}Z`} fill="rgba(238,240,234,0.78)" fillRule="evenodd" pointerEvents="none" />
                {hover != null && !['move', 'section', 'draw'].includes(tool) && <rect x={hover % n} y={Math.floor(hover / n)} width={1} height={1} fill="none" stroke="#FFC43D" strokeWidth={0.05} pointerEvents="none" />}
                {reg && <rect x={reg.c0} y={reg.r0} width={reg.c1 - reg.c0 + 1} height={reg.r1 - reg.r0 + 1} fill="rgba(255,196,61,0.18)" stroke="#FFC43D" strokeWidth={0.06} pointerEvents="none" />}
                {drawPts.length > 0 && (
                  <g pointerEvents="none">
                    <polyline points={drawPts.map(([x, y]) => `${x},${y}`).join(' ')} fill={roles[role]} fillOpacity={0.4} stroke="#2563eb" strokeWidth={0.04} />
                    {drawPts.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={i === 0 ? 0.09 : 0.06} fill={i === 0 ? '#2563eb' : '#fff'} stroke="#2563eb" strokeWidth={0.03} />)}
                  </g>
                )}
                {selBox && tool === 'move' && (
                  <g>
                    <rect x={selBox.x * n} y={selBox.y * n} width={selBox.w * n} height={selBox.h * n} fill="none" stroke="#2563eb" strokeWidth={0.03} strokeDasharray="0.12 0.08" pointerEvents="none" />
                    {[[0, 0], [1, 0], [0, 1], [1, 1]].map(([fx, fy], k) => (
                      <rect key={k} x={(selBox.x + fx * selBox.w) * n - hs / 2} y={(selBox.y + fy * selBox.h) * n - hs / 2} width={hs} height={hs} fill="#fff" stroke="#2563eb" strokeWidth={0.03} style={{ cursor: 'nwse-resize' }} onPointerDown={(e) => handleDown(e, 'scale')} onClick={(e) => e.stopPropagation()} aria-label="Resize shape" />
                    ))}
                    <circle cx={(selBox.x + selBox.w / 2) * n} cy={selBox.y * n - hs * 2 < -0.06 * n ? (selBox.y + selBox.h) * n + hs * 2 : selBox.y * n - hs * 2} r={hs * 0.6} fill="#fff" stroke="#2563eb" strokeWidth={0.03} style={{ cursor: 'grab' }} onPointerDown={(e) => handleDown(e, 'rotate')} onClick={(e) => e.stopPropagation()} aria-label="Turn shape" />
                  </g>
                )}
              </svg>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-stone-500">Grid</span>
                <button type="button" className={btnLight} onClick={() => resize(n - 1)} disabled={n <= 1} aria-label="Smaller grid">−</button>
                <span className="font-display font-extrabold text-lg w-14 text-center">{n} × {n}</span>
                <button type="button" className={btnLight} onClick={() => resize(n + 1)} disabled={n >= 8} aria-label="Larger grid">+</button>
              </div>
              <label className="flex items-center gap-1.5 text-xs">
                <span className="text-stone-500">Symmetry</span>
                <select value={sym} onChange={(e) => setSym(e.target.value)} className="border-2 border-stone-200 rounded-lg px-2 py-1" aria-label="Symmetry">
                  <option value="none">None</option>
                  <option value="mirrorH">Mirror left–right</option>
                  <option value="mirrorV">Mirror top–bottom</option>
                  <option value="quad">Mirror both ways</option>
                  <option value="rot4">Turn four ways (pinwheel)</option>
                </select>
              </label>
            </div>
          </div>

          {/* right: selection tools, preview, save */}
          <div className="space-y-3 order-3">
            {tool === 'section' && (
              <div className="rounded-2xl border-2 border-stone-200 p-2.5 space-y-1.5" aria-label="Section">
                <span className={eyebrow}>Section</span>
                {reg ? (
                  <>
                    <p className="text-xs text-stone-500">{reg.c1 - reg.c0 + 1} × {reg.r1 - reg.r0 + 1} squares selected</p>
                    <div className="grid grid-cols-3 gap-1.5">
                      <button type="button" className={btnLight} onClick={() => sectionOp('ccw')} disabled={!regSquare} aria-label="Turn section left" title={regSquare ? 'Turn left' : 'Select a square section to turn it'}><RotateCcw className="w-4 h-4" /></button>
                      <button type="button" className={btnLight} onClick={() => sectionOp('cw')} disabled={!regSquare} aria-label="Turn section right" title={regSquare ? 'Turn right' : 'Select a square section to turn it'}><RotateCw className="w-4 h-4" /></button>
                      <button type="button" className={btnLight} onClick={() => sectionOp('flipH')} aria-label="Flip section left to right"><FlipHorizontal2 className="w-4 h-4" /></button>
                      <button type="button" className={btnLight} onClick={() => sectionOp('flipV')} aria-label="Flip section top to bottom"><FlipVertical2 className="w-4 h-4" /></button>
                      <button type="button" className={btnLight} onClick={() => sectionOp('fill')} aria-label="Fill section with the colour" title="Fill with the chosen colour"><Paintbrush className="w-4 h-4" /></button>
                      <button type="button" className={btnLight} onClick={() => sectionOp('clear')} aria-label="Clear section"><Eraser className="w-4 h-4" /></button>
                    </div>
                  </>
                ) : <p className="text-xs text-stone-500">Drag across the block to select a section of squares.</p>}
              </div>
            )}
            {tool === 'move' && (
              <div className="rounded-2xl border-2 border-stone-200 p-2.5 space-y-1.5" aria-label="Shape">
                <span className={eyebrow}>Shape</span>
                {selG ? (
                  <div className="grid grid-cols-4 gap-1.5">
                    <button type="button" className={btnLight} onClick={() => turnGroup(-90)} aria-label="Turn shape left"><RotateCcw className="w-4 h-4" /></button>
                    <button type="button" className={btnLight} onClick={() => turnGroup(90)} aria-label="Turn shape right"><RotateCw className="w-4 h-4" /></button>
                    <button type="button" className={btnLight} onClick={() => flipGroup('h')} aria-label="Flip shape left to right"><FlipHorizontal2 className="w-4 h-4" /></button>
                    <button type="button" className={btnLight} onClick={() => flipGroup('v')} aria-label="Flip shape top to bottom"><FlipVertical2 className="w-4 h-4" /></button>
                    <button type="button" className={btnLight} onClick={() => orderGroup('front')} aria-label="Bring shape to front"><ArrowUpToLine className="w-4 h-4" /></button>
                    <button type="button" className={btnLight} onClick={() => orderGroup('back')} aria-label="Send shape to back"><ArrowDownToLine className="w-4 h-4" /></button>
                    <button type="button" className={btnLight} onClick={duplicateGroup} aria-label="Duplicate shape"><Copy className="w-4 h-4" /></button>
                    <button type="button" className={btnLight} onClick={deleteFree} aria-label="Delete shape"><Trash2 className="w-4 h-4" /></button>
                  </div>
                ) : <p className="text-xs text-stone-500">{free.length ? 'Tap a free shape to select it. Drag to move, corners to resize, the circle to turn.' : 'Add free shapes from Free shapes or Import.'}</p>}
              </div>
            )}
            <div className="rounded-2xl border-2 border-stone-200 p-2.5 space-y-1.5">
              <span className={eyebrow}>Whole block</span>
              <div className="grid grid-cols-3 gap-1.5">
                <button type="button" className={btnLight} onClick={() => wholeOp('cw')} aria-label="Turn whole block"><RotateCw className="w-4 h-4" /></button>
                <button type="button" className={btnLight} onClick={() => wholeOp('flipH')} aria-label="Flip whole block left to right"><FlipHorizontal2 className="w-4 h-4" /></button>
                <button type="button" className={btnLight} onClick={() => wholeOp('flipV')} aria-label="Flip whole block top to bottom"><FlipVertical2 className="w-4 h-4" /></button>
              </div>
            </div>
            <figure className="space-y-1">
              <div className="aspect-square rounded-xl bg-stone-100 p-1.5" dangerouslySetInnerHTML={{ __html: blockSvg(block, roles, { tile: 3 }) }} />
              <figcaption className="text-xs text-stone-500 text-center flex items-center justify-center gap-1"><Shapes className="w-3.5 h-3.5" /> Repeated</figcaption>
            </figure>
            {presets.length > 0 && (
              <label className="block space-y-1">
                <span className={eyebrow}>Start from</span>
                <select value="" onChange={(e) => {
                  const pr = presets.find((x) => x.id === e.target.value);
                  if (!pr) return;
                  commit({ cells: pr.block.cells.map((c) => ({ ...c, roles: [...c.roles] })), n: pr.block.grid, free: (pr.block.free || []).map((f) => ({ ...f, g: f.g || gid() })) });
                }} className="w-full border-2 border-stone-200 rounded-xl px-2 py-1.5" aria-label="Start from an existing block">
                  <option value="">Choose a block to copy…</option>
                  {presets.map((pr) => <option key={pr.id} value={pr.id}>{pr.name}</option>)}
                </select>
              </label>
            )}
            <label className="block space-y-1">
              <span className={eyebrow}>Name</span>
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} className="w-full border-2 border-stone-200 rounded-xl px-3 py-2" aria-label="Block name" />
            </label>
            <button type="button" onClick={() => onSave({ name: name.trim() || 'My block', block })} className="btn-cta w-full py-3 text-base flex items-center justify-center gap-2">
              <Save className="w-4 h-4" /> {initial?.id ? 'Update block' : 'Save to my blocks'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
