// Rug editor: lay out designs from every tool (quilts, paper cuts, isometric, blocks,
// references) on one rug, arrange them, crop at the rug edge, save and export.
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine, ArrowUpToLine, ChevronDown, ChevronUp, Copy, Download, FlipHorizontal2, FlipVertical2,
  Image as ImageIcon, Lock, Plus, Redo2, Scale, Trash2, Undo2, Unlock, X,
} from 'lucide-react';
import { KINDS, librarySources, sourceSvg, parseSvg, itemMarkup, rugSvg, svgToCanvas, measureColours } from './sources.js';
import { downloadText } from '../download.js';

const btn = 'px-2.5 py-1.5 rounded-xl border-2 font-semibold text-xs flex items-center justify-center gap-1.5 select-none';
const btnLight = `${btn} bg-white text-stone-800 border-stone-300 hover:bg-stone-100 disabled:opacity-40`;
const label = 'text-[10px] uppercase tracking-wider text-stone-500 font-semibold';
const SIZES = [
  { label: '24×36', w: 24, h: 36, shape: 'rect' },
  { label: '36×48', w: 36, h: 48, shape: 'rect' },
  { label: '48×72', w: 48, h: 72, shape: 'rect' },
  { label: '60×84', w: 60, h: 84, shape: 'rect' },
  { label: '24×72 runner', w: 24, h: 72, shape: 'rect' },
  { label: '36" round', w: 36, h: 36, shape: 'round' },
  { label: '30×48 oval', w: 30, h: 48, shape: 'oval' },
];
const CURRENT_KEY = 'prs.rug.current';
const uid = () => Math.random().toString(36).slice(2, 8);
const r2 = (n) => Math.round(n * 100) / 100;

function newRug(name = 'New rug') {
  return { name, rug: { w: 36, h: 48, shape: 'rect', bg: '#F3EEE4', clip: true }, items: [] };
}

function Num({ label: l, value, onCommit, step = 0.5, suffix }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  return (
    <label className="flex items-center gap-1">
      <span className="w-6 text-stone-500">{l}</span>
      <input
        type="number"
        step={step}
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => { const n = Number(v); if (Number.isFinite(n)) onCommit(n); else setV(String(value)); }}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        className="w-full min-w-0 border border-stone-300 rounded px-1.5 py-1 text-right"
        aria-label={l}
      />
      {suffix && <span className="text-stone-400">{suffix}</span>}
    </label>
  );
}

export default function RugApp({ lib, quilts, cutDesigns, isoDesigns, blocks, layouts, roles, renderQuilt, onNotice }) {
  const rugs = lib.items;
  const [currentId, setCurrentId] = useState(() => { try { return localStorage.getItem(CURRENT_KEY) || null; } catch { return null; } });
  const rec = rugs.find((r) => r.id === currentId) || rugs[0] || null;
  useEffect(() => { try { if (rec) localStorage.setItem(CURRENT_KEY, rec.id); } catch { /* fine */ } }, [rec]);

  const [sel, setSel] = useState(null); // selected item id
  const [kind, setKind] = useState('all');
  const [lockAspect, setLockAspect] = useState(true);
  const [past, setPast] = useState([]);
  const [future, setFuture] = useState([]);
  const [yarn, setYarn] = useState(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState(null); // live document while dragging (saved on release)
  const svgRef = useRef(null);
  const drag = useRef(null);
  const clipId = useId().replace(/:/g, '');

  const createRug = useCallback((base = newRug(`Rug ${rugs.length + 1}`)) => {
    const id = `rug_${uid()}`;
    lib.add([{ id, ...base }]);
    setCurrentId(id);
    setSel(null);
    setPast([]);
    setFuture([]);
    return id;
  }, [lib, rugs.length]);

  const doc = draft || (rec ? { name: rec.spec.name, rug: rec.spec.rug, items: rec.spec.items } : null);
  const save = (next, record = true) => {
    if (!rec) return;
    if (record) { setPast((p) => [...p.slice(-60), { rug: rec.spec.rug, items: rec.spec.items, name: rec.spec.name }]); setFuture([]); }
    lib.update(rec.id, { spec: { ...rec.spec, ...next } });
    setYarn(null);
  };
  const undo = () => {
    if (!past.length || !rec) return;
    const last = past[past.length - 1];
    setFuture((f) => [{ rug: rec.spec.rug, items: rec.spec.items, name: rec.spec.name }, ...f]);
    setPast((p) => p.slice(0, -1));
    lib.update(rec.id, { spec: { ...rec.spec, ...last } });
  };
  const redo = () => {
    if (!future.length || !rec) return;
    const next = future[0];
    setPast((p) => [...p, { rug: rec.spec.rug, items: rec.spec.items, name: rec.spec.name }]);
    setFuture((f) => f.slice(1));
    lib.update(rec.id, { spec: { ...rec.spec, ...next } });
  };

  // ---- library of everything that can be placed
  const sources = useMemo(() => librarySources({ quilts, cutDesigns, isoDesigns, blocks, layouts, renderQuilt }), [quilts, cutDesigns, isoDesigns, blocks, layouts, renderQuilt]);
  const byKey = useMemo(() => new Map(sources.map((s) => [s.key, s])), [sources]);
  const shown = useMemo(() => sources.filter((s) => kind === 'all' || s.kind === kind).sort((a, b) => (b.at || 0) - (a.at || 0)), [sources, kind]);

  // parsed SVG per placed item (live original if it still exists, else the copy kept in the rug)
  const parsedCache = useRef(new Map());
  const parsedOf = useCallback((it) => {
    const live = byKey.get(`${it.kind}:${it.sourceId}`);
    const snap = live ? live.snap : it.snap;
    const roleSet = it.kind === 'block' || it.kind === 'reference' ? it.roles || roles : roles;
    const key = `${it.kind}:${it.sourceId}:${live ? 'live' : 'snap'}:${JSON.stringify(snap).length}:${JSON.stringify(roleSet)}`;
    if (!parsedCache.current.has(key)) {
      const svg = sourceSvg(it.kind, snap, roleSet, renderQuilt);
      parsedCache.current.set(key, svg ? parseSvg(svg) : null);
    }
    return parsedCache.current.get(key);
  }, [byKey, roles, renderQuilt]);

  const add = (src) => {
    if (!doc) return;
    const svg = sourceSvg(src.kind, src.snap, roles, renderQuilt);
    const { aspect } = parseSvg(svg || '<svg viewBox="0 0 1 1"></svg>');
    const { w: RW, h: RH } = doc.rug;
    let w = RW * 0.5, h = w / aspect;
    if (h > RH * 0.5) { h = RH * 0.5; w = h * aspect; }
    const n = doc.items.length;
    const it = {
      id: `it_${uid()}`,
      kind: src.kind,
      sourceId: src.id,
      name: src.name,
      snap: src.snap,
      roles: src.kind === 'block' || src.kind === 'reference' ? { ...roles } : undefined,
      x: r2((RW - w) / 2 + (n % 5) * 1.5),
      y: r2((RH - h) / 2 + (n % 5) * 1.5),
      w: r2(w),
      h: r2(h),
      rot: 0,
    };
    save({ items: [...doc.items, it] });
    setSel(it.id);
  };

  // ---- canvas
  const selItem = doc?.items.find((i) => i.id === sel) || null;
  const editItem = (patch) => save({ items: doc.items.map((i) => (i.id === sel ? { ...i, ...patch } : i)) });
  const toSvg = (e) => {
    const svg = svgRef.current;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    return [p.x, p.y];
  };
  const begin = (e, mode, it) => {
    e.stopPropagation();
    svgRef.current.setPointerCapture?.(e.pointerId);
    setSel(it.id);
    drag.current = { mode, it: { ...it }, start: toSvg(e), base: doc };
  };
  const move = (e) => {
    const d = drag.current;
    if (!d) return;
    const [px, py] = toSvg(e);
    const it = d.it;
    const cx = it.x + it.w / 2, cy = it.y + it.h / 2;
    let next = it;
    if (d.mode === 'move') next = { ...it, x: r2(it.x + px - d.start[0]), y: r2(it.y + py - d.start[1]) };
    else if (d.mode === 'scale') {
      const k = Math.max(0.05, Math.hypot(px - cx, py - cy) / Math.max(0.01, Math.hypot(d.start[0] - cx, d.start[1] - cy)));
      const w = Math.max(1, it.w * k), h = Math.max(1, it.h * k);
      next = { ...it, w: r2(w), h: r2(h), x: r2(cx - w / 2), y: r2(cy - h / 2) };
    } else if (d.mode === 'rotate') {
      let a = (Math.atan2(py - cy, px - cx) - Math.atan2(d.start[1] - cy, d.start[0] - cx)) * (180 / Math.PI) + (it.rot || 0);
      if (!e.altKey) a = Math.round(a / 15) * 15;
      next = { ...it, rot: ((Math.round(a) % 360) + 360) % 360 };
    }
    d.moved = true;
    setDraft({ ...d.base, items: d.base.items.map((i) => (i.id === it.id ? next : i)) });
  };
  const end = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.moved && draft) save({ items: draft.items });
    setDraft(null);
  };

  const reorder = (dir) => {
    const idx = doc.items.findIndex((i) => i.id === sel);
    if (idx < 0) return;
    const list = [...doc.items];
    const [it] = list.splice(idx, 1);
    const to = dir === 'front' ? list.length : dir === 'back' ? 0 : Math.max(0, Math.min(list.length, idx + (dir === 'up' ? 1 : -1)));
    list.splice(to, 0, it);
    save({ items: list });
  };
  const duplicate = () => {
    if (!selItem) return;
    const copy = { ...selItem, id: `it_${uid()}`, x: r2(selItem.x + 2), y: r2(selItem.y + 2) };
    save({ items: [...doc.items, copy] });
    setSel(copy.id);
  };
  const remove = () => {
    if (!selItem) return;
    save({ items: doc.items.filter((i) => i.id !== sel) });
    setSel(null);
  };

  useEffect(() => {
    const onKey = (e) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { e.preventDefault(); remove(); }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      if (sel && e.key.startsWith('Arrow')) {
        e.preventDefault();
        const step = e.shiftKey ? 2 : 0.5;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        editItem({ x: r2(selItem.x + dx), y: r2(selItem.y + dy) });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ---- exports
  const exportSvg = () => downloadText(`${(doc.name || 'rug').replace(/[^\w-]+/g, '-')}.svg`, rugSvg(doc.rug, doc.items, parsedOf, { forFile: true }), 'image/svg+xml');
  const exportPng = async () => {
    setBusy(true);
    try {
      const ppi = Math.max(10, Math.min(40, Math.floor(4000 / Math.max(doc.rug.w, doc.rug.h))));
      const W = Math.round(doc.rug.w * ppi), H = Math.round(doc.rug.h * ppi);
      const svg = rugSvg(doc.rug, doc.items, parsedOf).replace('width="100%" height="100%"', `width="${W}" height="${H}"`);
      const c = await svgToCanvas(svg, W, H);
      const a = document.createElement('a');
      a.href = c.toDataURL('image/png');
      a.download = `${(doc.name || 'rug').replace(/[^\w-]+/g, '-')}.png`;
      a.click();
    } catch (err) {
      onNotice?.(err.message || 'The picture could not be made');
    } finally {
      setBusy(false);
    }
  };
  const measure = async () => {
    setBusy(true);
    try { setYarn(await measureColours(doc.rug, doc.items, parsedOf)); } finally { setBusy(false); }
  };

  if (!rec) {
    return (
      <div className="flex-1 flex items-center justify-center p-6">
        <div className="card p-6 max-w-md text-center space-y-3">
          <h2 className="font-display font-extrabold text-2xl tracking-tight">Make a rug from anything</h2>
          <p className="text-sm text-stone-600">Lay out your quilt patterns, paper cuts, isometric designs, blocks and references on one rug. Arrange them, crop at the rug's edge, then export it.</p>
          <button type="button" onClick={() => createRug(newRug('My first rug'))} className="btn-cta px-5 py-3 text-base mx-auto flex items-center gap-2"><Plus className="w-4 h-4" /> Start a rug</button>
        </div>
      </div>
    );
  }

  const { rug, items } = doc;
  const pad = Math.max(rug.w, rug.h) * 0.08;
  const hs = Math.max(rug.w, rug.h) * 0.018;
  const outline = (props) => (rug.shape === 'round' || rug.shape === 'oval'
    ? <ellipse cx={rug.w / 2} cy={rug.h / 2} rx={rug.w / 2} ry={rug.h / 2} {...props} />
    : <rect x={0} y={0} width={rug.w} height={rug.h} {...props} />);
  const itemG = (it, extra = {}) => {
    const parsed = parsedOf(it);
    return <g key={it.id} {...extra} dangerouslySetInnerHTML={{ __html: parsed ? itemMarkup(it, parsed) : '' }} />;
  };
  const swatches = Object.values(roles);

  return (
    <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-y-auto md:overflow-hidden">
      {/* library */}
      <aside className="order-3 md:order-1 md:w-80 shrink-0 md:m-3 md:mr-0 md:rounded-3xl md:border-2 md:border-stone-900 gen-panel md:overflow-y-auto p-4 space-y-3 text-xs">
        <div className="space-y-1.5">
          <span className={label}>Rug</span>
          <div className="flex gap-1">
            <select value={rec.id} onChange={(e) => { setCurrentId(e.target.value); setSel(null); setPast([]); setFuture([]); }} className="flex-1 min-w-0 border border-stone-300 rounded px-2 py-1.5" aria-label="Rug">
              {rugs.map((r) => <option key={r.id} value={r.id}>{r.spec.name}</option>)}
            </select>
            <button type="button" className={btnLight} onClick={() => createRug()} aria-label="New rug" title="New rug"><Plus className="w-4 h-4" /></button>
          </div>
        </div>
        <div className="space-y-1.5 pt-2 border-t border-stone-200">
          <span className={label}>Add to the rug</span>
          <div className="flex flex-wrap gap-1">
            {[{ id: 'all', label: 'All' }, ...KINDS].map((k) => (
              <button key={k.id} type="button" onClick={() => setKind(k.id)} aria-pressed={kind === k.id} className={`px-2 py-1 rounded-full border ${kind === k.id ? 'bg-stone-900 text-white border-stone-900' : 'bg-white border-stone-300'}`}>
                {k.label}
              </button>
            ))}
          </div>
          {shown.length === 0 ? (
            <p className="text-stone-500 leading-snug">Nothing here yet. Designs you keep in the Gallery, your blocks and references all show up here.</p>
          ) : (
            <div className="grid grid-cols-3 gap-1.5">
              {shown.slice(0, 120).map((s) => (
                <button key={s.key} type="button" onClick={() => add(s)} title={`Add ${s.name}`} aria-label={`Add ${s.name}`} className="bg-white rounded-lg p-1 border border-stone-200 hover:border-stone-900 flex flex-col gap-0.5">
                  <span className="aspect-square w-full flex items-center justify-center [&>svg]:max-w-full [&>svg]:max-h-full" dangerouslySetInnerHTML={{ __html: s.thumb || sourceSvg(s.kind, s.snap, roles, renderQuilt) || '' }} />
                  <span className="truncate text-[10px] text-stone-600">{s.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </aside>

      {/* canvas */}
      <main className="order-1 md:order-2 md:flex-1 min-w-0 md:min-h-0 flex flex-col p-3 md:p-4 gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            value={doc.name}
            onChange={(e) => lib.update(rec.id, { spec: { ...rec.spec, name: e.target.value } })}
            className="font-display font-extrabold text-xl md:text-2xl tracking-tight bg-transparent border-2 border-transparent hover:border-stone-300 focus:border-stone-900 rounded-xl px-2 py-0.5 min-w-0 w-56 md:w-72"
            aria-label="Rug name"
          />
          <span className="text-stone-500 text-xs">{rug.w} × {rug.h} in · {items.length} design{items.length === 1 ? '' : 's'}</span>
          <span className="flex-1" />
          <button type="button" className={btnLight} onClick={undo} disabled={!past.length} aria-label="Undo"><Undo2 className="w-4 h-4" /></button>
          <button type="button" className={btnLight} onClick={redo} disabled={!future.length} aria-label="Redo"><Redo2 className="w-4 h-4" /></button>
          <button type="button" className={btnLight} onClick={exportSvg}><Download className="w-4 h-4" /> SVG</button>
          <button type="button" className={btnLight} onClick={exportPng} disabled={busy}><ImageIcon className="w-4 h-4" /> PNG</button>
        </div>
        <div className="card h-[62dvh] md:h-auto md:flex-1 md:min-h-0 p-2 md:p-3">
          <svg
            ref={svgRef}
            viewBox={`${-pad} ${-pad} ${rug.w + 2 * pad} ${rug.h + 2 * pad}`}
            className="w-full h-full bg-gen-soft rounded-2xl touch-none select-none"
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
            onPointerDown={() => setSel(null)}
            role="application"
            aria-label="Rug canvas"
          >
            <defs><clipPath id={clipId}>{outline({})}</clipPath></defs>
            {outline({ fill: rug.bg })}
            {/* the parts outside the rug, faint, still grabbable */}
            {rug.clip !== false && <g opacity={0.18}>{items.map((it) => itemG(it))}</g>}
            <g clipPath={rug.clip !== false ? `url(#${clipId})` : undefined}>{items.map((it) => itemG(it))}</g>
            {outline({ fill: 'none', stroke: '#141518', strokeWidth: hs * 0.12, strokeDasharray: `${hs * 0.6} ${hs * 0.4}`, pointerEvents: 'none' })}
            {/* hit areas and the selection frame */}
            {items.map((it) => {
              const cx = it.x + it.w / 2, cy = it.y + it.h / 2;
              const on = it.id === sel;
              return (
                <g key={`h${it.id}`} transform={`rotate(${it.rot || 0} ${cx} ${cy})`}>
                  <rect
                    x={it.x}
                    y={it.y}
                    width={it.w}
                    height={it.h}
                    fill="transparent"
                    stroke={on ? '#2563eb' : 'none'}
                    strokeWidth={hs * 0.12}
                    strokeDasharray={`${hs * 0.5} ${hs * 0.3}`}
                    style={{ cursor: 'move' }}
                    onPointerDown={(e) => begin(e, 'move', it)}
                    aria-label={`Move ${it.name}`}
                  />
                  {on && (
                    <>
                      {[[it.x, it.y], [it.x + it.w, it.y], [it.x, it.y + it.h], [it.x + it.w, it.y + it.h]].map(([hx, hy], k) => (
                        <rect key={k} x={hx - hs / 2} y={hy - hs / 2} width={hs} height={hs} fill="#fff" stroke="#2563eb" strokeWidth={hs * 0.15} style={{ cursor: 'nwse-resize' }} onPointerDown={(e) => begin(e, 'scale', it)} aria-label="Resize handle" />
                      ))}
                      {(() => {
                        // the turn handle sits above the design, or below it when there's no room above
                        const above = it.y - hs * 3 > -pad + hs;
                        const y0 = above ? it.y : it.y + it.h;
                        const y1 = above ? it.y - hs * 3 : it.y + it.h + hs * 3;
                        return <line x1={cx} y1={y0} x2={cx} y2={y1} stroke="#2563eb" strokeWidth={hs * 0.12} />;
                      })()}
                      <circle cx={cx} cy={it.y - hs * 3 > -pad + hs ? it.y - hs * 3 : it.y + it.h + hs * 3} r={hs * 0.7} fill="#fff" stroke="#2563eb" strokeWidth={hs * 0.15} style={{ cursor: 'grab' }} onPointerDown={(e) => begin(e, 'rotate', it)} aria-label="Rotate handle" />
                    </>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
        <p className="text-[11px] text-stone-500">Tap a design in the library to add it. Drag to move, the corner squares to resize, the circle to turn (snaps to 15°). Arrow keys nudge.</p>
      </main>

      {/* inspector */}
      <section className="order-2 md:order-3 md:w-72 shrink-0 p-3 md:p-4 md:pl-0 space-y-3 text-xs md:overflow-y-auto" aria-label="Inspector">
        {selItem ? (
          <div className="card p-3 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-display font-extrabold text-base truncate">{selItem.name}</span>
              <button type="button" onClick={() => setSel(null)} className="p-1 rounded hover:bg-stone-100" aria-label="Deselect"><X className="w-4 h-4" /></button>
            </div>
            {!byKey.get(`${selItem.kind}:${selItem.sourceId}`) && <p className="text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2">The original was deleted; the rug keeps its own copy.</p>}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between"><span className={label}>Position & size</span><span className="text-stone-400">inches</span></div>
              <div className="grid grid-cols-2 gap-1.5">
                <Num label="X" value={selItem.x} onCommit={(v) => editItem({ x: r2(v) })} />
                <Num label="Y" value={selItem.y} onCommit={(v) => editItem({ y: r2(v) })} />
                <Num label="W" value={selItem.w} onCommit={(v) => { const w = Math.max(0.5, v); editItem(lockAspect ? { w: r2(w), h: r2((w * selItem.h) / selItem.w) } : { w: r2(w) }); }} />
                <Num label="H" value={selItem.h} onCommit={(v) => { const h = Math.max(0.5, v); editItem(lockAspect ? { h: r2(h), w: r2((h * selItem.w) / selItem.h) } : { h: r2(h) }); }} />
                <Num label="°" value={selItem.rot || 0} step={15} onCommit={(v) => editItem({ rot: ((Math.round(v) % 360) + 360) % 360 })} />
                <button type="button" className={btnLight} onClick={() => setLockAspect((v) => !v)} aria-pressed={lockAspect} title="Keep proportions when typing a size">
                  {lockAspect ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />} {lockAspect ? 'Kept' : 'Free'}
                </button>
              </div>
            </div>
            <div className="space-y-1.5">
              <span className={label}>Arrange</span>
              <div className="grid grid-cols-4 gap-1.5">
                <button type="button" className={btnLight} onClick={() => reorder('front')} aria-label="Bring to front" title="Bring to front"><ArrowUpToLine className="w-4 h-4" /></button>
                <button type="button" className={btnLight} onClick={() => reorder('up')} aria-label="Bring forward" title="Bring forward"><ChevronUp className="w-4 h-4" /></button>
                <button type="button" className={btnLight} onClick={() => reorder('down')} aria-label="Send backward" title="Send backward"><ChevronDown className="w-4 h-4" /></button>
                <button type="button" className={btnLight} onClick={() => reorder('back')} aria-label="Send to back" title="Send to back"><ArrowDownToLine className="w-4 h-4" /></button>
                <button type="button" className={btnLight} onClick={() => editItem({ flipX: !selItem.flipX })} aria-label="Flip horizontally" title="Flip horizontally"><FlipHorizontal2 className="w-4 h-4" /></button>
                <button type="button" className={btnLight} onClick={() => editItem({ flipY: !selItem.flipY })} aria-label="Flip vertically" title="Flip vertically"><FlipVertical2 className="w-4 h-4" /></button>
                <button type="button" className={btnLight} onClick={duplicate} aria-label="Duplicate" title="Duplicate"><Copy className="w-4 h-4" /></button>
                <button type="button" className={btnLight} onClick={remove} aria-label="Remove from rug" title="Remove from rug"><Trash2 className="w-4 h-4" /></button>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button type="button" className={btnLight} onClick={() => editItem({ x: r2((rug.w - selItem.w) / 2), y: r2((rug.h - selItem.h) / 2) })}>Centre on rug</button>
                <button type="button" className={btnLight} onClick={() => { const k = Math.min(rug.w / selItem.w, rug.h / selItem.h); editItem({ w: r2(selItem.w * k), h: r2(selItem.h * k), x: r2((rug.w - selItem.w * k) / 2), y: r2((rug.h - selItem.h * k) / 2) }); }}><Scale className="w-3.5 h-3.5" /> Fit rug</button>
              </div>
            </div>
          </div>
        ) : (
          <div className="card p-3 space-y-3">
            <span className="font-display font-extrabold text-base">Rug</span>
            <div className="space-y-1.5">
              <span className={label}>Size & shape</span>
              <div className="flex flex-wrap gap-1">
                {SIZES.map((sz) => (
                  <button
                    key={sz.label}
                    type="button"
                    onClick={() => save({ rug: { ...rug, w: sz.w, h: sz.h, shape: sz.shape } })}
                    aria-pressed={rug.w === sz.w && rug.h === sz.h && rug.shape === sz.shape}
                    className={`px-2 py-1 rounded-lg border ${rug.w === sz.w && rug.h === sz.h && rug.shape === sz.shape ? 'bg-stone-900 text-white border-stone-900' : 'bg-white border-stone-300'}`}
                  >
                    {sz.label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <Num label="W" value={rug.w} step={1} suffix="in" onCommit={(v) => save({ rug: { ...rug, w: Math.max(6, Math.min(240, Math.round(v))) } })} />
                <Num label="H" value={rug.h} step={1} suffix="in" onCommit={(v) => save({ rug: { ...rug, h: Math.max(6, Math.min(240, Math.round(v))) } })} />
              </div>
              <div className="flex rounded-lg border border-stone-300 overflow-hidden w-fit">
                {[['rect', 'Rectangle'], ['round', 'Round'], ['oval', 'Oval']].map(([k, l]) => (
                  <button key={k} type="button" onClick={() => save({ rug: { ...rug, shape: k } })} aria-pressed={rug.shape === k} className={`px-2.5 py-1 ${rug.shape === k ? 'bg-stone-900 text-white' : 'bg-white'}`}>{l}</button>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <span className={label}>Background</span>
              <div className="flex flex-wrap items-center gap-1.5">
                <input type="color" value={rug.bg} onChange={(e) => save({ rug: { ...rug, bg: e.target.value } })} className="w-9 h-8 border border-stone-300 rounded" aria-label="Background colour" />
                {swatches.map((c) => <button key={c} type="button" onClick={() => save({ rug: { ...rug, bg: c } })} className="w-6 h-6 rounded border border-black/10" style={{ background: c }} aria-label={`Background ${c}`} />)}
              </div>
            </div>
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-0.5" checked={rug.clip !== false} onChange={(e) => save({ rug: { ...rug, clip: e.target.checked } })} />
              <span>Crop at the rug edge<span className="block text-stone-500">Designs stay whole; the faint part shows what's cropped.</span></span>
            </label>
            <div className="flex gap-1.5">
              <button type="button" className={`${btnLight} flex-1`} onClick={() => createRug({ ...newRug(`${doc.name} copy`), rug: { ...rug }, items: items.map((i) => ({ ...i, id: `it_${uid()}` })) })}><Copy className="w-3.5 h-3.5" /> Duplicate rug</button>
              <button
                type="button"
                className={`${btnLight} text-red-700`}
                onClick={() => { if (window.confirm(`Delete “${doc.name}”?`)) { lib.remove([rec.id]); setCurrentId(null); } }}
                aria-label="Delete rug"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
        <div className="card p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-display font-extrabold text-base">Colours & yarn</span>
            <button type="button" className={btnLight} onClick={measure} disabled={busy || !items.length}>{yarn ? 'Update' : 'Measure'}</button>
          </div>
          {yarn ? (
            <table className="w-full text-[11px]">
              <thead><tr className="text-stone-500 text-left"><th className="font-medium pb-1">Colour</th><th className="font-medium text-right">sq in</th><th className="font-medium text-right">Cut</th><th className="font-medium text-right">Loop</th></tr></thead>
              <tbody>
                {yarn.map((y) => (
                  <tr key={y.hex} className="border-t border-stone-100">
                    <td className="py-1"><span className="inline-block w-3 h-3 rounded-sm border border-black/15 align-[-2px] mr-1.5" style={{ background: y.hex }} />{y.hex}</td>
                    <td className="text-right">{y.sqIn}</td>
                    <td className="text-right">{y.cutG}g</td>
                    <td className="text-right">{y.loopG}g</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-stone-500">Measures every colour on the finished rug, with yarn weights for cut and loop pile.</p>
          )}
        </div>
      </section>
    </div>
  );
}

