// Vector editor for paper cuts: edit single cuts and combined designs with standard vector tools.
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignStartHorizontal, AlignStartVertical,
  ArrowDownToLine, ArrowUpToLine, ChevronDown, ChevronUp, Circle, Copy, Download, FlipHorizontal2, FlipVertical2, Merge,
  MousePointer2, Redo2, RotateCcw, RotateCw, Save, Scissors, Spline, Square, SquaresIntersect, SquaresSubtract, Trash2, Triangle, Undo2,
} from 'lucide-react';
import { bbox, ellipse, simplify, union, difference, intersection, toPath, r4, edgeTexture } from './geometry.js';
import { designSvg, cutSvg } from './compose.js';
import { downloadText } from '../download.js';

const btn = 'px-2.5 py-1.5 rounded-xl border-2 font-semibold text-xs flex items-center justify-center gap-1.5';
const btnDark = `${btn} bg-stone-900 text-white border-stone-900 disabled:opacity-50`;
const btnLight = `${btn} bg-white text-stone-800 border-stone-300 hover:bg-stone-100 disabled:opacity-40`;
const seg = (on) => `px-3 py-1.5 text-xs font-semibold ${on ? 'bg-stone-900 text-white' : 'bg-white text-stone-700 hover:bg-stone-100'}`;
const label = 'text-[10px] uppercase tracking-wider text-stone-500 font-semibold';
const sec = 'space-y-2 pt-3 border-t border-stone-200';

// ---- geometry on point lists --------------------------------------------------------------
const mapPts = (pts, f) => pts.map((p) => f(p));
const groupBox = (layers, idxs) => bbox(idxs.flatMap((i) => layers[i].pts));
const rotateAbout = (pts, [cx, cy], a) => {
  const c = Math.cos(a), s = Math.sin(a);
  return mapPts(pts, ([x, y]) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c]);
};
const scaleAbout = (pts, [ax, ay], sx, sy) => mapPts(pts, ([x, y]) => [ax + (x - ax) * sx, ay + (y - ay) * sy]);
const translate = (pts, dx, dy) => mapPts(pts, ([x, y]) => [x + dx, y + dy]);
const roundPts = (pts) => pts.map(([x, y]) => [r4(x), r4(y)]);

const BASIC = {
  rect: () => [[0, 0], [1, 0], [1, 0.7], [0, 0.7]],
  circle: () => ellipse(0.5, 0.5, 0.5, 0.5, 0, Math.PI * 2, 48),
  triangle: () => [[0.5, 0], [1, 0.9], [0, 0.9]],
};

function NumField({ label: l, value, onCommit, step = 0.25, suffix = '' }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  return (
    <label className="flex items-center gap-1">
      <span className="w-5 text-stone-500">{l}</span>
      <input
        type="number"
        step={step}
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => { const n = Number(v); if (Number.isFinite(n)) onCommit(n); else setV(String(value)); }}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        className="w-full min-w-0 border border-stone-300 rounded px-1.5 py-1 font-mono text-right"
        aria-label={l}
      />
      {suffix && <span className="text-stone-400">{suffix}</span>}
    </label>
  );
}

/**
 * doc: { W, H, background: { shape, color }, layers: [{ pts, color, cutId?, name? }] }
 * mode: 'design' | 'cut' (editing a single cut from the collection)
 */
export default function VectorEditor({ doc, setDoc, mode, title, palettes, cuts, onKeep, onSaveCut, keepLabel, cutLabel }) {
  const [sel, setSel] = useState([]); // selected layer indexes
  const [tool, setTool] = useState('select'); // select | points
  const [selPoint, setSelPoint] = useState(null);
  const [keepProps, setKeepProps] = useState(true);
  const [snap, setSnap] = useState(true);
  const [multi, setMulti] = useState(false);
  const [past, setPast] = useState([]);
  const [future, setFuture] = useState([]);
  const [paletteId, setPaletteId] = useState(palettes[0]?.id || '');
  const [sizeIn, setSizeIn] = useState(36);
  const [rotDeg, setRotDeg] = useState(15);
  const [showAdd, setShowAdd] = useState(false);
  const svgRef = useRef(null);
  const drag = useRef(null);
  const edges = useRef(null); // { key, base, before, out } while the Edges slider is in use
  const [edgeVal, setEdgeVal] = useState(0);
  const layers = doc.layers;
  const pal = palettes.find((p) => p.id === paletteId);
  const unit = sizeIn / Math.max(doc.W, doc.H); // inches per frame unit

  // ---- history
  const commit = useCallback((next, keepSel = true) => {
    setPast((p) => [...p.slice(-80), doc]);
    setFuture([]);
    setDoc(next);
    if (!keepSel) setSel([]);
  }, [doc, setDoc]);
  const undo = () => {
    if (!past.length) return;
    setFuture((f) => [doc, ...f]);
    setDoc(past[past.length - 1]);
    setPast((p) => p.slice(0, -1));
    setSel([]);
  };
  const redo = () => {
    if (!future.length) return;
    setPast((p) => [...p, doc]);
    setDoc(future[0]);
    setFuture((f) => f.slice(1));
    setSel([]);
  };
  const setLayers = (fn, keepSel = true) => commit({ ...doc, layers: fn(layers) }, keepSel);
  const editSel = (fn) => setLayers((ls) => ls.map((l, i) => (sel.includes(i) ? { ...l, pts: roundPts(fn(l.pts, i)) } : l)));

  // ---- edges: smooth ↔ roughen, always worked out from the outline before the slider moved,
  // so sliding back to 0 restores it and the whole adjustment is one undo step
  const selKey = sel.join(',');
  const edgeLive = edges.current && edges.current.key === selKey && edges.current.out === layers;
  const setEdges = (v) => {
    let t = edges.current;
    if (!t || t.key !== selKey || t.out !== layers) {
      t = { key: selKey, base: layers, out: null };
      setPast((p) => [...p.slice(-80), doc]);
      setFuture([]);
    }
    const out = t.base.map((l, i) => {
      if (!sel.includes(i)) return l;
      const seed = Math.round(Math.abs(l.pts[0][0] * 7919 + l.pts[0][1] * 104729)) + i * 31;
      return { ...l, pts: roundPts(edgeTexture(l.pts, v, seed)) };
    });
    t.out = out;
    edges.current = t;
    setEdgeVal(v);
    setDoc({ ...doc, layers: out });
  };

  // ---- canvas coordinates
  const pad = Math.max(doc.W, doc.H) * 0.12;
  const view = { x: -pad, y: -pad, w: doc.W + 2 * pad, h: doc.H + 2 * pad };
  const toSvg = (e) => {
    const svg = svgRef.current;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    return [p.x, p.y];
  };
  const hs = Math.max(doc.W, doc.H) * 0.018; // handle size
  const box = sel.length ? groupBox(layers, sel) : null;

  // ---- pointer interactions (move / scale / rotate / point drag)
  const begin = (e, kind, extra = {}) => {
    e.stopPropagation();
    svgRef.current.setPointerCapture?.(e.pointerId);
    drag.current = { kind, start: toSvg(e), snapshot: layers, box, ...extra };
  };
  const onMove = (e) => {
    const d = drag.current;
    if (!d) return;
    const [px, py] = toSvg(e);
    const [sx0, sy0] = d.start;
    if (Math.hypot(px - sx0, py - sy0) > 1e-4) d.moved = true;
    const apply = (fn) => setDoc({ ...doc, layers: d.snapshot.map((l, i) => (d.idxs.includes(i) ? { ...l, pts: fn(l.pts, i) } : l)) });
    if (d.kind === 'move') {
      apply((pts) => translate(pts, px - sx0, py - sy0));
    } else if (d.kind === 'scale') {
      const b = d.box;
      const ax = d.hx === 0 ? b.x + b.w : d.hx === 1 ? b.x : null; // anchor on the opposite side
      const ay = d.hy === 0 ? b.y + b.h : d.hy === 1 ? b.y : null;
      let sxf = 1, syf = 1;
      if (ax != null) sxf = (px - ax) / ((d.hx === 0 ? b.x : b.x + b.w) - ax);
      if (ay != null) syf = (py - ay) / ((d.hy === 0 ? b.y : b.y + b.h) - ay);
      if (keepProps && ax != null && ay != null) sxf = syf = Math.max(Math.abs(sxf), Math.abs(syf)) * Math.sign(sxf || 1);
      if (keepProps && ax != null && ay != null) syf = Math.abs(sxf) * Math.sign(syf || 1);
      const lim = (f) => (Math.abs(f) < 0.02 ? 0.02 * Math.sign(f || 1) : f);
      apply((pts) => scaleAbout(pts, [ax ?? b.x, ay ?? b.y], lim(sxf), lim(syf)));
    } else if (d.kind === 'rotate') {
      const c = [d.box.x + d.box.w / 2, d.box.y + d.box.h / 2];
      let a = Math.atan2(py - c[1], px - c[0]) - Math.atan2(sy0 - c[1], sx0 - c[0]);
      if (snap) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
      d.angle = a;
      apply((pts) => rotateAbout(pts, c, a));
    } else if (d.kind === 'point') {
      apply((pts) => pts.map((p, k) => (k === d.k ? [px, py] : p)));
    }
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (!d.moved) return;
    // record the finished drag as one undo step
    setPast((p) => [...p.slice(-80), { ...doc, layers: d.snapshot }]);
    setFuture([]);
    setDoc((cur) => ({ ...cur, layers: cur.layers.map((l) => ({ ...l, pts: roundPts(l.pts) })) }));
  };

  const pickLayer = (e, i) => {
    e.stopPropagation();
    let next = sel;
    if (multi || e.shiftKey) next = sel.includes(i) ? sel.filter((x) => x !== i) : [...sel, i];
    else if (!sel.includes(i)) next = [i];
    setSel(next);
    setSelPoint(null);
    if (tool === 'select' && next.length) begin(e, 'move', { idxs: next });
  };

  // ---- actions
  const reorder = (dir) => {
    if (!sel.length) return;
    const ls = [...layers];
    const picked = sel.slice().sort((a, b) => a - b);
    const moving = picked.map((i) => ls[i]);
    const rest = ls.filter((_, i) => !sel.includes(i));
    let at;
    if (dir === 'front') at = rest.length;
    else if (dir === 'back') at = 0;
    else {
      const first = picked[0];
      const restBefore = ls.slice(0, first).filter((_, i) => !sel.includes(i)).length;
      at = Math.max(0, Math.min(rest.length, restBefore + (dir === 'up' ? 1 : -1)));
    }
    const next = [...rest.slice(0, at), ...moving, ...rest.slice(at)];
    commit({ ...doc, layers: next });
    setSel(moving.map((_, k) => at + k));
  };
  const flip = (axis) => {
    if (!box) return;
    const c = [box.x + box.w / 2, box.y + box.h / 2];
    editSel((pts) => scaleAbout(pts, c, axis === 'h' ? -1 : 1, axis === 'v' ? -1 : 1).reverse());
  };
  const rotateBy = (deg) => {
    if (!box) return;
    const c = [box.x + box.w / 2, box.y + box.h / 2];
    editSel((pts) => rotateAbout(pts, c, (deg * Math.PI) / 180));
  };
  const duplicate = () => {
    if (!sel.length) return;
    const off = Math.max(doc.W, doc.H) * 0.04;
    const copies = sel.map((i) => ({ ...layers[i], pts: translate(layers[i].pts, off, off) }));
    commit({ ...doc, layers: [...layers, ...copies] });
    setSel(copies.map((_, k) => layers.length + k));
  };
  const remove = () => {
    if (!sel.length) return;
    commit({ ...doc, layers: layers.filter((_, i) => !sel.includes(i)) }, false);
  };
  const setBoxField = (field, inches) => {
    if (!box) return;
    const v = inches / unit;
    if (field === 'x') editSel((pts) => translate(pts, v - box.x, 0));
    if (field === 'y') editSel((pts) => translate(pts, 0, v - box.y));
    if (field === 'w' && v > 0.001) {
      const f = v / box.w;
      editSel((pts) => scaleAbout(pts, [box.x, box.y], f, keepProps ? f : 1));
    }
    if (field === 'h' && v > 0.001) {
      const f = v / box.h;
      editSel((pts) => scaleAbout(pts, [box.x, box.y], keepProps ? f : 1, f));
    }
  };
  const align = (how) => {
    if (!sel.length) return;
    const target = sel.length > 1 ? box : { x: 0, y: 0, w: doc.W, h: doc.H };
    editSel((pts) => {
      const b = bbox(pts);
      if (how === 'left') return translate(pts, target.x - b.x, 0);
      if (how === 'right') return translate(pts, target.x + target.w - (b.x + b.w), 0);
      if (how === 'hcenter') return translate(pts, target.x + target.w / 2 - (b.x + b.w / 2), 0);
      if (how === 'top') return translate(pts, 0, target.y - b.y);
      if (how === 'bottom') return translate(pts, 0, target.y + target.h - (b.y + b.h));
      return translate(pts, 0, target.y + target.h / 2 - (b.y + b.h / 2));
    });
  };
  const combine = (op) => {
    if (sel.length < 2) return;
    const order = sel.slice().sort((a, b) => a - b); // back to front
    let res = layers[order[0]].pts;
    try {
      for (const i of order.slice(1)) {
        const p = layers[i].pts;
        res = op === 'union' ? union(res, p) : op === 'subtract' ? difference(res, p) : intersection(res, p);
        if (!res) break;
      }
    } catch {
      res = null;
    }
    if (!res || res.length < 3) {
      window.alert(op === 'intersect' ? "Those pieces don't overlap." : "That didn't leave a shape.");
      return;
    }
    const base = layers[order[0]];
    const merged = { ...base, pts: roundPts(simplify(res, Math.max(doc.W, doc.H) * 0.001)) };
    const rest = layers.filter((_, i) => !sel.includes(i));
    const at = order[0] - order.filter((i) => i < order[0]).length;
    const next = [...rest.slice(0, at), merged, ...rest.slice(at)];
    commit({ ...doc, layers: next });
    setSel([at]);
  };
  const recolor = (color) => {
    if (!sel.length) return;
    setLayers((ls) => ls.map((l, i) => (sel.includes(i) ? { ...l, color } : l)));
  };
  const addPts = (pts, color, extra = {}) => {
    const b = bbox(pts);
    const s = (Math.min(doc.W, doc.H) * 0.4) / Math.max(b.w, b.h);
    const placed = translate(scaleAbout(pts, [b.x, b.y], s, s), doc.W / 2 - (b.x + (b.w * s) / 2), doc.H / 2 - (b.y + (b.h * s) / 2));
    commit({ ...doc, layers: [...layers, { pts: roundPts(placed), color, ...extra }] });
    setSel([layers.length]);
  };

  // ---- point editing on a single selected layer
  const pointLayer = tool === 'points' && sel.length === 1 ? sel[0] : null;
  const addPointAt = (k) => {
    const i = pointLayer;
    setLayers((ls) => ls.map((l, j) => {
      if (j !== i) return l;
      const a = l.pts[k], b = l.pts[(k + 1) % l.pts.length];
      const pts = [...l.pts.slice(0, k + 1), [r4((a[0] + b[0]) / 2), r4((a[1] + b[1]) / 2)], ...l.pts.slice(k + 1)];
      return { ...l, pts };
    }));
    setSelPoint(k + 1);
  };
  const deletePoint = () => {
    if (pointLayer == null || selPoint == null || layers[pointLayer].pts.length <= 3) return;
    setLayers((ls) => ls.map((l, j) => (j === pointLayer ? { ...l, pts: l.pts.filter((_, k) => k !== selPoint) } : l)));
    setSelPoint(null);
  };
  const simplifySel = () => editSel((pts) => {
    const s = simplify(pts, Math.max(doc.W, doc.H) * 0.006);
    return s.length >= 3 ? s : pts;
  });

  // ---- keyboard
  useEffect(() => {
    const onKey = (e) => {
      if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || '')) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
      if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicate(); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        if (pointLayer != null && selPoint != null) deletePoint();
        else remove();
        return;
      }
      if (e.key === 'Escape') { setSel([]); setSelPoint(null); return; }
      const step = (e.shiftKey ? 0.02 : 0.004) * Math.max(doc.W, doc.H);
      const dirs = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (dirs[e.key] && sel.length) { e.preventDefault(); editSel((pts) => translate(pts, ...dirs[e.key])); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const selNames = sel.length === 1 ? (layers[sel[0]]?.name || `Piece ${sel[0] + 1}`) : `${sel.length} pieces`;
  const bg = doc.background || { shape: 'none', color: null };
  const clipOn = mode === 'design' && !!bg.clip;
  const clipId = useId().replace(/:/g, '');
  const swatches = pal ? Object.values(pal.roles) : [];

  const tools = [
    ['select', 'Select', MousePointer2],
    ['points', 'Points', Spline],
  ];

  return (
    <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-y-auto md:overflow-hidden">
      <aside className="order-2 md:order-1 md:w-80 shrink-0 md:m-3 md:mr-0 md:rounded-3xl md:border-2 md:border-stone-900 gen-panel md:overflow-y-auto p-4 space-y-3 text-xs">
        <div className="hidden md:block space-y-2">
          <div className="flex justify-between"><span className={label}>Tools</span><span className={label}>{mode === 'cut' ? 'Editing a cut' : 'Editing a design'}</span></div>
          <div className="grid grid-cols-2 border border-stone-300 rounded overflow-hidden">
            {tools.map(([id, l, Icon]) => (
              <button key={id} type="button" onClick={() => { setTool(id); setSelPoint(null); }} aria-pressed={tool === id} className={`${seg(tool === id)} flex items-center justify-center gap-1.5 py-2`}>
                <Icon className="w-4 h-4" /> {l}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button type="button" className={btnLight} onClick={undo} disabled={!past.length} aria-label="Undo"><Undo2 className="w-4 h-4" /> Undo</button>
            <button type="button" className={btnLight} onClick={redo} disabled={!future.length} aria-label="Redo"><Redo2 className="w-4 h-4" /> Redo</button>
          </div>
        </div>

        <div className={sec}>
          <div className="flex items-center justify-between"><span className={label}>Selection</span><span className="text-stone-500">{sel.length ? selNames : 'Nothing selected'}</span></div>
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={multi} onChange={(e) => setMulti(e.target.checked)} /> Select several</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={keepProps} onChange={(e) => setKeepProps(e.target.checked)} /> Keep proportions</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} /> Snap turns to 15°</label>
          </div>
          <div className="flex gap-1.5">
            <button type="button" className={`${btnLight} flex-1`} onClick={() => setSel(layers.map((_, i) => i))} disabled={!layers.length}>Select all</button>
            <button type="button" className={`${btnLight} flex-1`} onClick={() => setSel([])} disabled={!sel.length}>Clear</button>
          </div>
        </div>

        {sel.length > 0 && (
          <>
            <div className={sec}>
              <div className="flex items-center justify-between"><span className={label}>Position & size</span><span className="text-stone-400">inches</span></div>
              <div className="grid grid-cols-2 gap-1.5">
                <NumField label="X" value={r4(box.x * unit).toFixed(2) * 1} onCommit={(v) => setBoxField('x', v)} />
                <NumField label="Y" value={r4(box.y * unit).toFixed(2) * 1} onCommit={(v) => setBoxField('y', v)} />
                <NumField label="W" value={r4(box.w * unit).toFixed(2) * 1} onCommit={(v) => setBoxField('w', v)} />
                <NumField label="H" value={r4(box.h * unit).toFixed(2) * 1} onCommit={(v) => setBoxField('h', v)} />
              </div>
              <div className="flex items-center gap-1.5">
                <button type="button" className={btnLight} onClick={() => rotateBy(-rotDeg)} aria-label="Rotate left"><RotateCcw className="w-4 h-4" /></button>
                <NumField label="°" value={rotDeg} step={1} onCommit={(v) => setRotDeg(Math.max(-360, Math.min(360, v)))} />
                <button type="button" className={btnLight} onClick={() => rotateBy(rotDeg)} aria-label="Rotate right"><RotateCw className="w-4 h-4" /></button>
              </div>
            </div>

            <div className={sec}>
              <div className="flex items-center justify-between">
                <span className={label}>Edges</span>
                {edgeLive && edgeVal !== 0 && (
                  <button type="button" className="underline text-stone-500" onClick={() => setEdges(0)}>Reset</button>
                )}
              </div>
              <input
                type="range"
                min={-100}
                max={100}
                step={1}
                value={edgeLive ? edgeVal : 0}
                onChange={(e) => setEdges(Number(e.target.value))}
                className="w-full"
                aria-label="Edges: rough to smooth"
                aria-valuetext={!edgeLive || edgeVal === 0 ? 'As cut' : edgeVal < 0 ? `Rough ${-edgeVal}` : `Smooth ${edgeVal}`}
              />
              <div className="flex justify-between text-stone-500">
                <span>Rough</span>
                <span className="font-semibold text-stone-700">{!edgeLive || edgeVal === 0 ? 'As cut' : edgeVal < 0 ? `Rough ${-edgeVal}` : `Smooth ${edgeVal}`}</span>
                <span>Smooth</span>
              </div>
            </div>

            <div className={sec}>
              <span className={label}>Arrange</span>
              <div className="grid grid-cols-4 gap-1.5">
                <button type="button" className={btnLight} onClick={() => reorder('front')} title="Bring to front" aria-label="Bring to front"><ArrowUpToLine className="w-4 h-4" /></button>
                <button type="button" className={btnLight} onClick={() => reorder('up')} title="Bring forward" aria-label="Bring forward"><ChevronUp className="w-4 h-4" /></button>
                <button type="button" className={btnLight} onClick={() => reorder('down')} title="Send backward" aria-label="Send backward"><ChevronDown className="w-4 h-4" /></button>
                <button type="button" className={btnLight} onClick={() => reorder('back')} title="Send to back" aria-label="Send to back"><ArrowDownToLine className="w-4 h-4" /></button>
                <button type="button" className={btnLight} onClick={() => flip('h')} title="Flip horizontally" aria-label="Flip horizontally"><FlipHorizontal2 className="w-4 h-4" /></button>
                <button type="button" className={btnLight} onClick={() => flip('v')} title="Flip vertically" aria-label="Flip vertically"><FlipVertical2 className="w-4 h-4" /></button>
                <button type="button" className={btnLight} onClick={duplicate} title="Duplicate" aria-label="Duplicate"><Copy className="w-4 h-4" /></button>
                <button type="button" className={btnLight} onClick={remove} title="Delete" aria-label="Delete pieces"><Trash2 className="w-4 h-4" /></button>
              </div>
              <span className={`${label} block pt-1`}>Align {sel.length > 1 ? 'to each other' : 'to the frame'}</span>
              <div className="grid grid-cols-6 gap-1">
                {[
                  ['left', AlignStartVertical, 'Align left'], ['hcenter', AlignCenterVertical, 'Align centres'], ['right', AlignEndVertical, 'Align right'],
                  ['top', AlignStartHorizontal, 'Align top'], ['vcenter', AlignCenterHorizontal, 'Align middles'], ['bottom', AlignEndHorizontal, 'Align bottom'],
                ].map(([k, Icon, t]) => (
                  <button key={k} type="button" className={btnLight} onClick={() => align(k)} title={t} aria-label={t}><Icon className="w-4 h-4" /></button>
                ))}
              </div>
            </div>

            <div className={sec}>
              <span className={label}>Combine {sel.length < 2 && <span className="normal-case tracking-normal font-normal text-stone-400">(select 2 or more)</span>}</span>
              <div className="grid grid-cols-3 gap-1.5">
                <button type="button" className={btnLight} onClick={() => combine('union')} disabled={sel.length < 2} title="Merge into one piece"><Merge className="w-4 h-4" /> Union</button>
                <button type="button" className={btnLight} onClick={() => combine('subtract')} disabled={sel.length < 2} title="Cut the front pieces out of the back one"><SquaresSubtract className="w-4 h-4" /> Subtract</button>
                <button type="button" className={btnLight} onClick={() => combine('intersect')} disabled={sel.length < 2} title="Keep only where they overlap"><SquaresIntersect className="w-4 h-4" /> Intersect</button>
              </div>
            </div>
          </>
        )}

        {tool === 'points' && (
          <div className={sec}>
            <span className={label}>Points</span>
            <p className="text-stone-500">{sel.length === 1 ? 'Drag a point to reshape. Tap a + between points to add one. Select a point and delete it.' : 'Select one piece to edit its points.'}</p>
            <div className="grid grid-cols-2 gap-1.5">
              <button type="button" className={btnLight} onClick={deletePoint} disabled={pointLayer == null || selPoint == null}><Trash2 className="w-3.5 h-3.5" /> Delete point</button>
              <button type="button" className={btnLight} onClick={simplifySel} disabled={!sel.length}>Simplify</button>
            </div>
          </div>
        )}

        <div className={sec}>
          <span className={label}>Colour</span>
          <div className="flex items-center gap-2">
            <input type="color" value={(sel.length && layers[sel[0]]?.color) || '#c8a050'} onChange={(e) => recolor(e.target.value)} disabled={!sel.length} className="w-10 h-8 border border-stone-300 rounded" aria-label="Piece colour" />
            <select value={paletteId} onChange={(e) => setPaletteId(e.target.value)} className="flex-1 min-w-0 border border-stone-300 rounded px-2 py-1.5 bg-white" aria-label="Palette">
              {palettes.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div className="flex gap-1">
            {swatches.map((c) => (
              <button key={c} type="button" onClick={() => recolor(c)} disabled={!sel.length} className="w-7 h-7 rounded border border-black/10 disabled:opacity-50" style={{ background: c }} aria-label={`Colour ${c}`} />
            ))}
          </div>
        </div>

        <div className={sec}>
          <div className="flex items-center justify-between"><span className={label}>Add a piece</span>
            <button type="button" className="text-stone-500 underline" onClick={() => setShowAdd((v) => !v)}>{showAdd ? 'Hide cuts' : 'From my cuts'}</button>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            <button type="button" className={btnLight} onClick={() => addPts(BASIC.rect(), swatches[0] || '#1e3148')}><Square className="w-4 h-4" /> Rect</button>
            <button type="button" className={btnLight} onClick={() => addPts(BASIC.circle(), swatches[1] || '#9e3b33')}><Circle className="w-4 h-4" /> Circle</button>
            <button type="button" className={btnLight} onClick={() => addPts(BASIC.triangle(), swatches[3] || '#c89d54')}><Triangle className="w-4 h-4" /> Triangle</button>
          </div>
          {showAdd && (
            <div className="grid grid-cols-4 gap-1 max-h-48 overflow-y-auto">
              {cuts.length === 0 && <p className="col-span-4 text-stone-500">No cuts in your collection yet.</p>}
              {cuts.map((c) => (
                <button key={c.id} type="button" onClick={() => addPts(c.spec.pts, c.spec.color, { cutId: c.id, name: c.spec.name })} className="h-14 card p-1" title={c.spec.name} aria-label={`Add ${c.spec.name}`}>
                  <span className="block w-full h-full" dangerouslySetInnerHTML={{ __html: cutSvg(c.spec) }} />
                </button>
              ))}
            </div>
          )}
        </div>

        {mode === 'design' && (
          <div className={sec}>
            <span className={label}>Background</span>
            <div className="flex flex-wrap border border-stone-300 rounded overflow-hidden w-fit">
              {[['none', 'None'], ['square', 'Square'], ['rect', 'Rect'], ['circle', 'Circle']].map(([k, l]) => (
                <button key={k} type="button" className={seg(bg.shape === k)} onClick={() => {
                  const W = k === 'square' || k === 'circle' ? Math.max(doc.W, doc.H) : doc.W;
                  const H = k === 'square' || k === 'circle' ? Math.max(doc.W, doc.H) : doc.H;
                  commit({ ...doc, W, H, background: { shape: k, color: k === 'none' ? null : bg.color || '#F3EEE4', clip: !!bg.clip } });
                }}>{l}</button>
              ))}
            </div>
            <label className="flex items-start gap-2 pt-0.5">
              <input
                type="checkbox"
                checked={!!bg.clip}
                onChange={(e) => commit({ ...doc, background: { ...bg, clip: e.target.checked } })}
                className="mt-0.5"
              />
              <span>
                Crop at the rug edge
                <span className="block text-stone-500">Pieces stay whole, so you can move them back later. The faint part shows what's cropped.</span>
              </span>
            </label>
            {bg.shape !== 'none' && (
              <div className="flex items-center gap-2">
                <input type="color" value={bg.color || '#F3EEE4'} onChange={(e) => commit({ ...doc, background: { ...bg, color: e.target.value } })} className="w-10 h-8 border border-stone-300 rounded" aria-label="Background colour" />
                {swatches.map((c) => <button key={c} type="button" onClick={() => commit({ ...doc, background: { ...bg, color: c } })} className="w-6 h-6 rounded border border-black/10" style={{ background: c }} aria-label={`Background ${c}`} />)}
              </div>
            )}
          </div>
        )}

        <div className={sec}>
          <span className={label}>Layers (top first)</span>
          <div className="space-y-1 max-h-56 overflow-y-auto">
            {layers.map((l, i) => i).reverse().map((i) => (
              <button
                key={i}
                type="button"
                onClick={(e) => {
                  if (multi || e.shiftKey) setSel((s) => (s.includes(i) ? s.filter((x) => x !== i) : [...s, i]));
                  else setSel([i]);
                }}
                className={`w-full flex items-center gap-2 px-2 py-1.5 rounded border text-left ${sel.includes(i) ? 'border-stone-900 bg-amber-50' : 'border-stone-200 bg-white'}`}
              >
                <span className="w-4 h-4 rounded-sm border border-black/10 shrink-0" style={{ background: layers[i].color }} />
                <span className="truncate">{layers[i].name || `Piece ${i + 1}`}</span>
                <span className="ml-auto text-stone-400 font-mono">{layers[i].pts.length} pts</span>
              </button>
            ))}
          </div>
        </div>

        <div className={`${sec} pb-1`}>
          <span className={label}>Save</span>
          {onKeep && (
            <button type="button" className={`${btnDark} w-full py-2.5 text-sm`} onClick={onKeep} disabled={!layers.length}><Save className="w-4 h-4" /> {keepLabel}</button>
          )}
          <button type="button" className={`${btnLight} w-full`} onClick={() => onSaveCut(sel.length ? sel : layers.map((_, i) => i))} disabled={!layers.length}>
            <Scissors className="w-3.5 h-3.5" /> {cutLabel(sel.length)}
          </button>
          <div className="flex items-center gap-1.5">
            <input type="number" min={4} max={240} value={sizeIn} onChange={(e) => setSizeIn(Math.max(4, Math.min(240, Number(e.target.value) || 36)))} className="w-16 border border-stone-300 rounded px-1.5 py-1 text-right" aria-label="Size in inches" />
            <span className="text-stone-500">in (longest side)</span>
            <button type="button" className={`${btnLight} flex-1`} onClick={() => downloadText('paper-cut.svg', designSvg({ ...doc, layers }, { longestIn: sizeIn }))} disabled={!layers.length}>
              <Download className="w-3.5 h-3.5" /> SVG
            </button>
          </div>
        </div>
      </aside>

      <main className="order-1 md:order-2 flex-1 min-w-0 md:min-h-0 flex flex-col p-3 md:p-5">
        <div className="card p-2 md:p-3 md:flex-1 md:min-h-0 flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <span className="font-serif text-base md:text-lg text-stone-900">{title}</span>
            <span className="font-mono text-[11px] text-stone-500 uppercase">{layers.length} piece{layers.length === 1 ? '' : 's'} · {sizeIn}" longest side</span>
          </div>
          <svg
            ref={svgRef}
            viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
            className="w-full h-[52dvh] md:h-auto md:flex-1 md:min-h-0 bg-gen-soft rounded touch-none select-none"
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onPointerDown={() => { setSel([]); setSelPoint(null); }}
            role="application"
            aria-label="Paper-cut editor"
          >
            {/* frame */}
            <rect x={0} y={0} width={doc.W} height={doc.H} fill="none" stroke="#d6d3d1" strokeWidth={hs * 0.15} strokeDasharray={`${hs * 0.6} ${hs * 0.4}`} />
            {bg.shape === 'circle' && <circle cx={doc.W / 2} cy={doc.H / 2} r={Math.min(doc.W, doc.H) / 2} fill={bg.color} />}
            {(bg.shape === 'square' || bg.shape === 'rect') && <rect x={0} y={0} width={doc.W} height={doc.H} fill={bg.color} />}
            {clipOn && (
              <>
                <defs>
                  <clipPath id={clipId}>
                    {bg.shape === 'circle'
                      ? <circle cx={doc.W / 2} cy={doc.H / 2} r={Math.min(doc.W, doc.H) / 2} />
                      : <rect x={0} y={0} width={doc.W} height={doc.H} />}
                  </clipPath>
                </defs>
                {/* the cropped-off overhang, faint, still grabbable */}
                <g opacity={0.22} aria-hidden="true">
                  {layers.map((l, i) => (
                    <path key={i} d={toPath(l.pts, 4)} fill={l.color} onPointerDown={(e) => pickLayer(e, i)} style={{ cursor: tool === 'select' ? 'move' : 'pointer' }} />
                  ))}
                </g>
              </>
            )}
            {layers.map((l, i) => (
              <path
                key={i}
                d={toPath(l.pts, 4)}
                fill={l.color}
                clipPath={clipOn ? `url(#${clipId})` : undefined}
                onPointerDown={(e) => pickLayer(e, i)}
                style={{ cursor: tool === 'select' ? 'move' : 'pointer' }}
              />
            ))}
            {/* selection outlines sit above the crop so the whole piece stays visible */}
            <g pointerEvents="none">
              {sel.map((i) => layers[i] && (
                <path key={i} d={toPath(layers[i].pts, 4)} fill="none" stroke="#2563eb" strokeWidth={hs * 0.18} />
              ))}
            </g>
            {/* transform box */}
            {box && tool === 'select' && (
              <g>
                <rect x={box.x} y={box.y} width={box.w} height={box.h} fill="none" stroke="#2563eb" strokeWidth={hs * 0.12} strokeDasharray={`${hs * 0.5} ${hs * 0.3}`} pointerEvents="none" />
                {(() => {
                  // rotate handle above the selection, or below it when there's no room above
                  const above = box.y - hs * 3 > view.y + hs;
                  const y0 = above ? box.y : box.y + box.h;
                  const y1 = above ? box.y - hs * 3 : box.y + box.h + hs * 3;
                  return (
                    <>
                      <line x1={box.x + box.w / 2} y1={y0} x2={box.x + box.w / 2} y2={y1} stroke="#2563eb" strokeWidth={hs * 0.12} />
                      <circle cx={box.x + box.w / 2} cy={y1} r={hs * 0.75} fill="#fff" stroke="#2563eb" strokeWidth={hs * 0.15} style={{ cursor: 'grab' }} onPointerDown={(e) => begin(e, 'rotate', { idxs: sel })} aria-label="Rotate handle" />
                    </>
                  );
                })()}
                {[[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]].map(([fx, fy]) => (
                  <rect
                    key={`${fx}${fy}`}
                    x={box.x + box.w * fx - hs / 2}
                    y={box.y + box.h * fy - hs / 2}
                    width={hs}
                    height={hs}
                    fill="#fff"
                    stroke="#2563eb"
                    strokeWidth={hs * 0.15}
                    style={{ cursor: fx === 0.5 ? 'ns-resize' : fy === 0.5 ? 'ew-resize' : fx === fy ? 'nwse-resize' : 'nesw-resize' }}
                    onPointerDown={(e) => begin(e, 'scale', { idxs: sel, hx: fx === 0.5 ? null : fx, hy: fy === 0.5 ? null : fy })}
                  />
                ))}
              </g>
            )}
            {/* point editing */}
            {pointLayer != null && (
              <g>
                {layers[pointLayer].pts.map((p, k) => {
                  const q = layers[pointLayer].pts[(k + 1) % layers[pointLayer].pts.length];
                  return (
                    <g key={`m${k}`} onPointerDown={(e) => { e.stopPropagation(); addPointAt(k); }} style={{ cursor: 'copy' }}>
                      <circle cx={(p[0] + q[0]) / 2} cy={(p[1] + q[1]) / 2} r={hs * 0.45} fill="#fff" stroke="#93c5fd" strokeWidth={hs * 0.1} />
                      <path d={`M${(p[0] + q[0]) / 2 - hs * 0.25} ${(p[1] + q[1]) / 2}h${hs * 0.5}M${(p[0] + q[0]) / 2} ${(p[1] + q[1]) / 2 - hs * 0.25}v${hs * 0.5}`} stroke="#2563eb" strokeWidth={hs * 0.1} />
                    </g>
                  );
                })}
                {layers[pointLayer].pts.map(([x, y], k) => (
                  <circle
                    key={`p${k}`}
                    cx={x}
                    cy={y}
                    r={hs * 0.6}
                    fill={selPoint === k ? '#2563eb' : '#fff'}
                    stroke="#2563eb"
                    strokeWidth={hs * 0.15}
                    style={{ cursor: 'move' }}
                    onPointerDown={(e) => { setSelPoint(k); begin(e, 'point', { idxs: [pointLayer], k }); }}
                  />
                ))}
              </g>
            )}
          </svg>
          {/* phones: tools under the drawing */}
          <div className="md:hidden grid grid-cols-4 gap-1.5 text-xs">
            {tools.map(([id, l, Icon]) => (
              <button key={id} type="button" onClick={() => { setTool(id); setSelPoint(null); }} aria-pressed={tool === id} className={`${btn} ${tool === id ? 'bg-stone-900 text-white border-stone-900' : 'bg-white border-stone-300'}`}>
                <Icon className="w-4 h-4" /> {l}
              </button>
            ))}
            <button type="button" className={btnLight} onClick={undo} disabled={!past.length} aria-label="Undo"><Undo2 className="w-4 h-4" /></button>
            <button type="button" className={btnLight} onClick={redo} disabled={!future.length} aria-label="Redo"><Redo2 className="w-4 h-4" /></button>
          </div>
          <p className="text-[11px] text-stone-500 px-1">
            {tool === 'select'
              ? 'Tap a piece to select it (turn on "Select several" or hold Shift for more). Drag to move, drag the squares to resize, the circle to rotate. Arrow keys nudge.'
              : 'Points: select one piece, drag its points, tap + to add a point.'}
          </p>
        </div>
      </main>
    </div>
  );
}
