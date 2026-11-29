// Block creator: draw a block on an N×N grid from pieced units, colour each piece, save it to
// My blocks. Saved blocks repeat in every setting like the built-in ones.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Eraser, FlipHorizontal2, MousePointerClick, Paintbrush, Redo2, RotateCw, Save, Undo2, X } from 'lucide-react';
import { UNITS, transformUnitPoint } from './units.js';
import { blockSvg } from './analyze.js';

const UNIT_LABELS = {
  square: 'Square',
  hst: 'Half-square triangle',
  'rect-half': 'Two rectangles',
  qst: 'Quarter-square triangle',
  'flying-geese': 'Flying geese',
  'square-in-square': 'Square in a square',
  snowball: 'Snowball',
  'drunkards-path': "Drunkard's path",
  'quarter-circle-fan': 'Quarter circles',
  diamond: 'Diamond',
  kite: 'Kite',
  'strip-n': 'Strips',
  'log-cabin-n': 'Log cabin',
  'courthouse-steps': 'Courthouse steps',
  hexagon: 'Hexagon',
  'octagon-corner': 'Octagon',
};
const btn = 'px-2.5 py-1.5 rounded-xl border-2 font-semibold text-xs flex items-center justify-center gap-1.5';
const btnLight = `${btn} bg-white text-stone-800 border-stone-300 hover:bg-stone-100 disabled:opacity-40`;

// moving a cell's contents (same rules as the quilt engine)
const mirrorH = (c) => ({ ...c, flipX: !c.flipX, rotation: (360 - c.rotation) % 360 });
const mirrorV = (c) => ({ ...c, flipX: !c.flipX, rotation: (180 - c.rotation + 360) % 360 });
const turn = (c, d) => ({ ...c, rotation: (c.rotation + d) % 360 });
const plain = (role) => ({ unit: 'square', rotation: 0, flipX: false, roles: [role] });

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

export default function BlockCreator({ roles, presets = [], initial = null, onSave, onClose }) {
  const roleNames = Object.keys(roles);
  const ground = roleNames.includes('light') ? 'light' : roleNames[0];
  const [n, setN] = useState(initial?.block?.grid || 4);
  const [cells, setCells] = useState(() => initial?.block?.cells?.map((c) => ({ ...c, roles: [...c.roles] })) || Array.from({ length: 16 }, () => plain(ground)));
  const [name, setName] = useState(initial?.name || 'My block');
  const [tool, setTool] = useState('shape'); // shape | paint | turn | flip | erase
  const [unit, setUnit] = useState('hst');
  const [role, setRole] = useState(roleNames.includes('dark') ? 'dark' : roleNames[0]);
  const [sym, setSym] = useState('none'); // none | mirrorH | mirrorV | quad | rot4
  const [past, setPast] = useState([]);
  const [future, setFuture] = useState([]);
  const [hover, setHover] = useState(null);
  const svgRef = useRef(null);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const commit = (nextCells, nextN = n) => {
    setPast((p) => [...p.slice(-60), { cells, n }]);
    setFuture([]);
    setCells(nextCells);
    setN(nextN);
  };
  const undo = () => {
    if (!past.length) return;
    const last = past[past.length - 1];
    setFuture((f) => [{ cells, n }, ...f]);
    setPast((p) => p.slice(0, -1));
    setCells(last.cells);
    setN(last.n);
  };
  const redo = () => {
    if (!future.length) return;
    const next = future[0];
    setPast((p) => [...p, { cells, n }]);
    setFuture((f) => f.slice(1));
    setCells(next.cells);
    setN(next.n);
  };

  const resize = (m) => {
    m = Math.max(1, Math.min(8, m));
    if (m === n) return;
    const next = [];
    for (let r = 0; r < m; r++) for (let c = 0; c < m; c++) next.push(r < n && c < n ? cells[r * n + c] : plain(ground));
    commit(next, m);
  };

  // apply an edit to one cell, and to its mirror images when symmetry is on
  const place = (r, c, cell) => {
    const next = [...cells];
    const put = (rr, cc, v) => { next[rr * n + cc] = v; };
    const R = n - 1 - r, C = n - 1 - c;
    put(r, c, cell);
    if (sym === 'mirrorH' || sym === 'quad') put(r, C, mirrorH(cell));
    if (sym === 'mirrorV' || sym === 'quad') put(R, c, mirrorV(cell));
    if (sym === 'quad') put(R, C, turn(cell, 180));
    if (sym === 'rot4') {
      put(c, R, turn(cell, 90));
      put(R, C, turn(cell, 180));
      put(C, r, turn(cell, 270));
    }
    commit(next);
  };

  const pointAt = (e) => {
    const svg = svgRef.current;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    const c = Math.min(n - 1, Math.max(0, Math.floor(p.x)));
    const r = Math.min(n - 1, Math.max(0, Math.floor(p.y)));
    return { r, c, u: p.x - c, v: p.y - r };
  };

  const click = (e) => {
    const { r, c, u, v } = pointAt(e);
    const cur = cells[r * n + c];
    if (tool === 'shape') {
      if (cur.unit === unit) { place(r, c, turn(cur, 90)); return; }
      const k = slotsOf(unit);
      const back = cur.roles[cur.roles.length - 1] || ground;
      // first piece in the chosen colour, the rest keep the square's background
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

  const block = useMemo(() => ({ grid: n, symmetry: 'none', cells }), [n, cells]);
  const unitIds = Object.keys(UNITS);
  const toolBtn = (id, label, Icon) => (
    <button key={id} type="button" onClick={() => setTool(id)} aria-pressed={tool === id} className={`${btn} ${tool === id ? 'bg-stone-900 text-white border-stone-900' : 'bg-white text-stone-800 border-stone-300 hover:bg-stone-100'}`}>
      <Icon className="w-4 h-4" /> {label}
    </button>
  );

  return (
    <div className="fixed inset-0 z-[60] flex items-end md:items-center justify-center">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} aria-hidden="true" />
      <div role="dialog" aria-modal="true" aria-label="Block creator" className="relative w-full md:w-[1000px] max-h-[95dvh] overflow-y-auto bg-white border-2 border-stone-900 rounded-t-3xl md:rounded-3xl shadow-chunky-lg p-4 md:p-6 pb-[calc(1rem+env(safe-area-inset-bottom))] text-sm space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display font-extrabold text-2xl tracking-tight">{initial?.id ? 'Edit block' : 'Create a block'}</h2>
            <p className="text-stone-500 text-xs mt-0.5">Pick a shape and a colour, then tap squares. Tap a shape again to turn it. Saved blocks repeat in every setting like the built-in ones.</p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-xl hover:bg-stone-100" aria-label="Close"><X className="w-5 h-5" /></button>
        </div>

        <div className="grid md:grid-cols-[220px_1fr_240px] gap-4">
          {/* left: shapes */}
          <div className="space-y-2 order-2 md:order-1">
            <span className="eyebrow text-[11px] text-stone-500">Shapes</span>
            <div className="grid grid-cols-4 md:grid-cols-3 gap-1.5">
              {unitIds.map((u) => {
                const sample = { grid: 1, cells: [{ unit: u, rotation: 0, flipX: false, roles: Array.from({ length: slotsOf(u) }, (_, i) => (i % 2 === 0 ? role : ground)) }] };
                return (
                  <button
                    key={u}
                    type="button"
                    onClick={() => { setUnit(u); setTool('shape'); }}
                    aria-pressed={unit === u && tool === 'shape'}
                    title={UNIT_LABELS[u] || u}
                    aria-label={UNIT_LABELS[u] || u}
                    className={`aspect-square rounded-xl border-2 p-1 bg-white ${unit === u && tool === 'shape' ? 'border-stone-900 shadow-chunky' : 'border-stone-200 hover:border-stone-400'}`}
                    dangerouslySetInnerHTML={{ __html: blockSvg(sample, roles) }}
                  />
                );
              })}
            </div>
            <span className="eyebrow text-[11px] text-stone-500 block pt-1">Colour</span>
            <div className="flex flex-wrap gap-1.5">
              {roleNames.map((rn) => (
                <button
                  key={rn}
                  type="button"
                  onClick={() => setRole(rn)}
                  aria-pressed={role === rn}
                  aria-label={`Colour ${rn}`}
                  title={rn}
                  className={`w-8 h-8 rounded-lg border-2 ${role === rn ? 'border-stone-900 ring-2 ring-offset-1 ring-stone-900' : 'border-black/15'}`}
                  style={{ background: roles[rn] }}
                />
              ))}
            </div>
            <p className="text-[11px] text-stone-500 leading-snug">Colours are roles, so the block follows whichever palette the quilt uses.</p>
          </div>

          {/* middle: the block */}
          <div className="space-y-2 order-1 md:order-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {toolBtn('shape', 'Place', MousePointerClick)}
              {toolBtn('paint', 'Paint', Paintbrush)}
              {toolBtn('turn', 'Turn', RotateCw)}
              {toolBtn('flip', 'Flip', FlipHorizontal2)}
              {toolBtn('erase', 'Clear', Eraser)}
              <span className="flex-1" />
              <button type="button" className={btnLight} onClick={undo} disabled={!past.length} aria-label="Undo"><Undo2 className="w-4 h-4" /></button>
              <button type="button" className={btnLight} onClick={redo} disabled={!future.length} aria-label="Redo"><Redo2 className="w-4 h-4" /></button>
            </div>
            <div className="rounded-2xl bg-stone-100 p-3">
              <svg
                ref={svgRef}
                viewBox={`-0.04 -0.04 ${n + 0.08} ${n + 0.08}`}
                className="w-full max-h-[52dvh] aspect-square touch-none select-none cursor-pointer"
                onClick={click}
                onPointerMove={(e) => { const { r, c } = pointAt(e); setHover(r * n + c); }}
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
                  <g key={k} stroke="#141518" strokeOpacity={0.18} strokeWidth={0.015}>
                    <line x1={k} y1={0} x2={k} y2={n} />
                    <line x1={0} y1={k} x2={n} y2={k} />
                  </g>
                ))}
                {hover != null && <rect x={hover % n} y={Math.floor(hover / n)} width={1} height={1} fill="none" stroke="#FFC43D" strokeWidth={0.05} pointerEvents="none" />}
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

          {/* right: preview, start from, save */}
          <div className="space-y-3 order-3">
            <figure className="space-y-1">
              <div className="aspect-square rounded-xl bg-stone-100 p-1.5" dangerouslySetInnerHTML={{ __html: blockSvg(block, roles, { tile: 3 }) }} />
              <figcaption className="text-xs text-stone-500 text-center">Repeated</figcaption>
            </figure>
            {presets.length > 0 && (
              <label className="block space-y-1">
                <span className="eyebrow text-[11px] text-stone-500">Start from</span>
                <select
                  value=""
                  onChange={(e) => {
                    const pr = presets.find((x) => x.id === e.target.value);
                    if (!pr) return;
                    commit(pr.block.cells.map((c) => ({ ...c, roles: [...c.roles] })), pr.block.grid);
                  }}
                  className="w-full border-2 border-stone-200 rounded-xl px-2 py-1.5"
                  aria-label="Start from an existing block"
                >
                  <option value="">Choose a block to copy…</option>
                  {presets.map((pr) => <option key={pr.id} value={pr.id}>{pr.name}</option>)}
                </select>
              </label>
            )}
            <label className="block space-y-1">
              <span className="eyebrow text-[11px] text-stone-500">Name</span>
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
