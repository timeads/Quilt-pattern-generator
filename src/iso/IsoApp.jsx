// Isometric illustration generator + editor.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Boxes, Copy, Download, Eraser, Heart, MousePointer2, Paintbrush, Palette, Pencil, Plus, Redo2, RotateCcw, RotateCw, Save, Scaling, Shapes, Sparkles, Trash2, Triangle, Undo2,
} from 'lucide-react';
import { generateModels, GENERATOR_TYPES, TYPE_LABELS, rotCell, normalizeModel, key } from './model.js';
import { isoFaces, isoSvg, worksheetSvg, facesBounds, faceD, project, gridSvg, STYLES, SEAM_W, LINE_W } from './render.js';
import { SHAPE_TYPES, newShape } from './shapes.js';
import { downloadText } from '../download.js';

const uid = () => Math.random().toString(36).slice(2, 10);
const btn = 'px-3 py-2 rounded border text-xs flex items-center justify-center gap-1.5';
const btnDark = `${btn} bg-stone-900 text-white border-stone-900 disabled:opacity-50`;
const btnLight = `${btn} bg-white text-stone-800 border-stone-300 hover:bg-stone-100 disabled:opacity-50`;
const seg = (on) => `px-3 py-1.5 text-xs ${on ? 'bg-stone-900 text-white' : 'bg-white text-stone-700 hover:bg-stone-100'}`;

function Seg({ label, value, set, options }) {
  return (
    <div className="space-y-1">
      <div className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">{label}</div>
      <div className="flex flex-wrap border border-stone-300 rounded overflow-hidden w-fit">
        {options.map(([id, l]) => (
          <button key={id} type="button" onClick={() => set(id)} className={seg(value === id)}>{l}</button>
        ))}
      </div>
    </div>
  );
}

const STARTER = [{ x: 0, y: 0, z: 0, k: 'cube' }];
const DRAFT_KEY = 'prs.iso.draft';

export default function IsoApp({ lib, palettes, intent, onIntentDone, onKept, onAddPalette }) {
  const [view, setView] = useState('generate');
  const [results, setResults] = useState([]);
  const [draft, setDraft] = useState(() => {
    try {
      const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
      if (d && Array.isArray(d.blocks)) return d;
    } catch { /* ignore */ }
    return { blocks: STARTER, style: { mode: 'line', grid: 'lines', rot: 0 }, sourceId: null };
  });
  const saved = useMemo(() => lib.items.filter((r) => r.spec.type === 'iso'), [lib.items]);
  const savedIds = useMemo(() => new Set(saved.map((r) => r.id)), [saved]);

  useEffect(() => {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch { /* ignore */ }
  }, [draft]);

  // Opening a saved design from the Gallery
  useEffect(() => {
    if (!intent) return;
    if (intent.record) {
      const s = intent.record.spec;
      setDraft({ blocks: s.blocks || [], shapes: s.shapes || [], style: { mode: 'line', grid: 'lines', rot: 0, ...(s.style || {}) }, sourceId: intent.record.id, name: s.name });
      setView('edit');
    }
    onIntentDone?.();
  }, [intent, onIntentDone]);

  const keep = (designs) => {
    const specs = designs.filter((d) => !savedIds.has(d.id)).map((d) => ({ ...d, type: 'iso' }));
    if (!specs.length) return;
    lib.add(specs);
    onKept?.(specs.length);
  };

  const edit = (design) => {
    setDraft({ blocks: design.blocks || [], shapes: design.shapes || [], style: { mode: 'line', grid: 'lines', rot: 0, ...(design.style || {}) }, sourceId: savedIds.has(design.id) ? design.id : null });
    setView('edit');
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="shrink-0 border-b border-stone-300 bg-[#FAF8F4] px-3 md:px-5 py-2 grid grid-cols-2 gap-1.5 md:flex md:items-center md:gap-2">
        {[
          ['generate', 'Generate', Sparkles],
          ['edit', 'Editor', Pencil],
        ].map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setView(id)}
            className={`px-3 py-1.5 rounded border text-xs flex items-center justify-center gap-1.5 ${view === id ? 'bg-stone-900 text-white border-stone-900' : 'bg-white text-stone-700 border-stone-300'}`}
          >
            <Icon className="w-3.5 h-3.5" /> {label}
          </button>
        ))}
      </div>
      {view === 'generate' ? (
        <GenerateView palettes={palettes} results={results} setResults={setResults} savedIds={savedIds} onKeep={keep} onEdit={edit} />
      ) : (
          <Editor
            draft={draft}
            setDraft={setDraft}
            palettes={palettes}
            onSave={(spec) => {
              if (draft.sourceId && savedIds.has(draft.sourceId)) {
                const rec = saved.find((r) => r.id === draft.sourceId);
                lib.update(draft.sourceId, { spec: { ...rec.spec, ...spec } });
                onKept?.(1, true);
              } else {
                const id = `iso_${uid()}`;
                lib.add([{ id, type: 'iso', ...spec }]);
                setDraft((d) => ({ ...d, sourceId: id }));
                onKept?.(1);
              }
            }}
            isSaved={!!draft.sourceId && savedIds.has(draft.sourceId)}
            onAddPalette={onAddPalette}
          />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------
function GenerateView({ palettes, results, setResults, savedIds, onKeep, onEdit }) {
  const [count, setCount] = useState(12);
  const [size, setSize] = useState(4);
  const [types, setTypes] = useState(GENERATOR_TYPES);
  const [ramps, setRamps] = useState('some');
  const [mode, setMode] = useState('line');
  const [grid, setGrid] = useState('lines');
  const [paletteId, setPaletteId] = useState(palettes[0]?.id || '');
  const [cols, setCols] = useState(4);
  const [numbers, setNumbers] = useState(true);
  const [inches, setInches] = useState(8);
  const resultsRef = useRef(null);

  const generate = () => {
    const pal = palettes.find((p) => p.id === paletteId);
    const models = generateModels({
      count,
      size,
      types,
      ramps: ramps === 'none' ? 0 : ramps === 'some' ? 0.15 : 0.35,
      colors: mode === 'color' && pal ? Object.values(pal.roles) : null,
      seed: `${Date.now()}`,
    });
    setResults(models.map((m) => ({ ...m, style: { mode, grid, rot: 0 } })));
    // On phones the results sit below the options: bring them into view
    if (window.matchMedia?.('(max-width: 767px)').matches) setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  // Changing the look restyles what's already generated
  useEffect(() => {
    setResults((rs) => rs.map((r) => ({ ...r, style: { ...r.style, mode, grid } })));
  }, [mode, grid, setResults]);

  // Same layout as the quilt studio: options in the left edit bar, results on the right
  const sec = 'space-y-2 pt-3 border-t border-stone-200';
  return (
    <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-y-auto md:overflow-hidden">
      <aside className="md:w-72 shrink-0 md:border-r border-b md:border-b-0 border-stone-300 bg-[#FAF8F4] md:overflow-y-auto p-4 space-y-3 text-xs">
        <div className="space-y-2">
          <div className="flex justify-between"><div className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">Shapes</div><span className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">Blocks ↔ Curves</span></div>
          <div className="flex flex-wrap gap-1.5">
            {GENERATOR_TYPES.map((t) => {
              const on = types.includes(t);
              return (
                <button
                  key={t}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setTypes((ts) => (on ? (ts.length > 1 ? ts.filter((x) => x !== t) : ts) : [...ts, t]))}
                  className={`px-2.5 py-1.5 rounded-full border ${on ? 'bg-stone-900 text-white border-stone-900' : 'bg-white text-stone-700 border-stone-300'}`}
                >
                  {TYPE_LABELS[t]}
                </button>
              );
            })}
          </div>
        </div>
        <div className={sec}>
          <div className="space-y-1">
            <div className="flex justify-between text-[10px] uppercase tracking-wider text-stone-500 font-semibold">
              <span>Size (blocks across, up to)</span>
              <span className="font-mono">{size}</span>
            </div>
            <input type="range" min={2} max={7} value={size} onChange={(e) => setSize(Number(e.target.value))} className="w-full accent-stone-900" aria-label="Size" />
          </div>
          <Seg label="Ramps" value={ramps} set={setRamps} options={[['none', 'None'], ['some', 'Some'], ['lots', 'Lots']]} />
        </div>
        <div className={sec}>
          <Seg label="Look" value={mode} set={setMode} options={Object.entries(STYLES).map(([k, v]) => [k, v.label])} />
          <Seg label="Grid" value={grid} set={setGrid} options={[['lines', 'Triangle'], ['dots', 'Dots'], ['none', 'None']]} />
          {mode === 'color' && (
            <div className="space-y-1">
              <div className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">Colours</div>
              <select value={paletteId} onChange={(e) => setPaletteId(e.target.value)} className="w-full border border-stone-300 rounded px-2 py-1.5 bg-white" aria-label="Palette">
                {palettes.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              {palettes.find((p) => p.id === paletteId) && (
                <div className="flex gap-1">
                  {Object.values(palettes.find((p) => p.id === paletteId).roles).map((c) => <span key={c} className="w-6 h-6 rounded border border-black/10" style={{ background: c }} />)}
                </div>
              )}
            </div>
          )}
        </div>
        <div className={sec}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-stone-600">How many</span>
            <select value={count} onChange={(e) => setCount(Number(e.target.value))} className="w-32 border border-stone-300 rounded px-2 py-1.5 bg-white" aria-label="How many">
              {[6, 12, 24, 48].map((n) => <option key={n} value={n}>{n} shapes</option>)}
            </select>
          </div>
          <button type="button" onClick={generate} className={`${btnDark} w-full py-2.5 text-sm`}>
            <Sparkles className="w-4 h-4" /> Generate shapes
          </button>
        </div>
        {results.length > 0 && (
          <div className={sec}>
            <div className="flex items-center gap-1.5"><div className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">Worksheet</div></div>
            <div className="grid grid-cols-2 gap-2">
              <select value={cols} onChange={(e) => setCols(Number(e.target.value))} className="border border-stone-300 rounded px-2 py-1.5 bg-white" aria-label="Columns">
                {[2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n} across</option>)}
              </select>
              <label className="flex items-center gap-1.5 justify-end">
                <input type="number" min={3} max={48} value={inches} onChange={(e) => setInches(Math.max(3, Math.min(48, Number(e.target.value) || 8)))} className="w-14 border border-stone-300 rounded px-1.5 py-1 text-right" aria-label="Sheet width in inches" /> in wide
              </label>
            </div>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={numbers} onChange={(e) => setNumbers(e.target.checked)} /> Number each shape
            </label>
            <button
              type="button"
              className={`${btnDark} w-full`}
              onClick={() => downloadText('isometric-worksheet.svg', worksheetSvg(results, { cols, mode, grid: grid === 'none' ? 'none' : grid, numbers, widthIn: inches }))}
            >
              <Download className="w-3.5 h-3.5" /> Download worksheet
            </button>
            <button type="button" className={`${btnLight} w-full`} onClick={() => onKeep(results)}>
              <Heart className="w-3.5 h-3.5" /> Keep all
            </button>
          </div>
        )}
      </aside>

      <main ref={resultsRef} className="flex-1 min-w-0 md:min-h-0 md:overflow-y-auto p-3 md:p-5 scroll-mt-2">
        {results.length === 0 ? (
          <div className="h-full min-h-[200px] flex items-center justify-center text-center text-stone-500 font-serif px-6">
            <span className="hidden md:inline">Choose shapes and a look on the left, then Generate shapes.</span>
            <span className="md:hidden">Choose shapes and a look above, then Generate shapes.</span>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-serif text-base md:text-lg text-stone-900">Generated shapes</span>
              <span className="font-mono text-[11px] text-stone-500 uppercase">{results.length} shapes · tap one to edit</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2 md:gap-3">
              {results.map((d, i) => (
                <div key={d.id} className="bg-white border border-stone-200 rounded p-2 flex flex-col gap-1.5">
                  <button type="button" onClick={() => onEdit(d)} className="relative aspect-square rounded overflow-hidden" title="Edit this shape" aria-label={`Edit shape ${i + 1}`}>
                    <span className="absolute inset-0" dangerouslySetInnerHTML={{ __html: isoSvg(d) }} />
                  </button>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-stone-500 truncate">#{i + 1} · {TYPE_LABELS[d.kind] || 'Shape'}</span>
                    <span className="flex items-center">
                      <button type="button" onClick={() => onKeep([d])} disabled={savedIds.has(d.id)} className="p-1 text-rose-600" aria-label={savedIds.has(d.id) ? 'Kept' : 'Keep this shape'} title="Keep">
                        <Heart className={`w-3.5 h-3.5 ${savedIds.has(d.id) ? 'fill-rose-600' : ''}`} />
                      </button>
                      <button type="button" onClick={() => onEdit(d)} className="p-1 text-stone-600" aria-label="Edit" title="Edit">
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button type="button" onClick={() => downloadText(`isometric-${i + 1}.svg`, isoSvg(d, { widthIn: 4 }))} className="p-1 text-stone-600" aria-label="Download SVG" title="Download SVG">
                        <Download className="w-3.5 h-3.5" />
                      </button>
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

// ---------------------------------------------------------------------------------
const RAMP_CYCLE = [2, 3, 0, 1]; // view-relative ramp directions, slopes you can see first
const ROLE_KEYS = ['dark', 'medium', 'light', 'accent', 'ground'];

// Shape picker icon: the shape itself, drawn small
function ShapeIcon({ t }) {
  const svg = useMemo(() => isoSvg({ blocks: [], shapes: [{ ...newShape(t, 0, 0, 0) }], style: { mode: 'shaded', grid: 'none' } }, { pad: 0.2 }), [t]);
  return <span className="block w-9 h-9" dangerouslySetInnerHTML={{ __html: svg }} />;
}

// A labelled − value + control
function Stepper({ label, value, onChange, step = 0.5, min = -50, max = 50 }) {
  const clamp = (v) => Math.max(min, Math.min(max, Math.round(v / step) * step));
  return (
    <div className="flex items-center justify-between gap-1">
      <span className="w-12 text-stone-600">{label}</span>
      <div className="flex items-center border border-stone-300 rounded overflow-hidden">
        <button type="button" className="px-2.5 py-1 bg-white hover:bg-stone-100" onClick={() => onChange(clamp(value - step))} aria-label={`${label} smaller`}>−</button>
        <span className="w-12 text-center font-mono">{Number(value.toFixed(2))}</span>
        <button type="button" className="px-2.5 py-1 bg-white hover:bg-stone-100" onClick={() => onChange(clamp(value + step))} aria-label={`${label} bigger`}>+</button>
      </div>
    </div>
  );
}

// Size of a shape along its own axis-relative directions, so changing the axis turns the shape
function axisDims(sh) {
  const axis = sh.axis || 'z';
  if (axis === 'x') return { A: sh.d, B: sh.h, T: sh.w };
  if (axis === 'y') return { A: sh.w, B: sh.h, T: sh.d };
  return { A: sh.w, B: sh.d, T: sh.h };
}
function withAxis(sh, axis) {
  const { A, B, T } = axisDims(sh);
  if (axis === 'x') return { ...sh, axis, w: T, d: A, h: B };
  if (axis === 'y') return { ...sh, axis, w: A, d: T, h: B };
  return { ...sh, axis, w: A, d: B, h: T };
}

function Editor({ draft, setDraft, palettes, onSave, isSaved, onAddPalette }) {
  const [tool, setTool] = useState('add');
  const [shapeType, setShapeType] = useState('cylinder');
  const [paintScope, setPaintScope] = useState('block');
  const [color, setColor] = useState('#c8a050');
  const [paletteId, setPaletteId] = useState(palettes[0]?.id || '');
  const [hover, setHover] = useState(null);
  const [selected, setSelected] = useState(null); // { kind: 'shape' | 'block', i }
  const [past, setPast] = useState([]);
  const [future, setFuture] = useState([]);
  const [newPal, setNewPal] = useState(null); // { name, roles } while creating a palette
  const blocks = useMemo(() => draft.blocks || [], [draft.blocks]);
  const shapes = useMemo(() => draft.shapes || [], [draft.shapes]);
  const { style } = draft;
  const rot = style.rot || 0;
  const pal = palettes.find((p) => p.id === paletteId);

  const model = { blocks, shapes };
  const commit = (next) => {
    setPast((p) => [...p.slice(-99), model]);
    setFuture([]);
    setDraft((d) => ({ ...d, blocks: next.blocks ?? d.blocks, shapes: next.shapes ?? d.shapes ?? [] }));
  };
  const undo = () => {
    if (!past.length) return;
    setFuture((f) => [model, ...f]);
    const prev = past[past.length - 1];
    setDraft((d) => ({ ...d, blocks: prev.blocks, shapes: prev.shapes || [] }));
    setPast((p) => p.slice(0, -1));
    setSelected(null);
  };
  const redo = () => {
    if (!future.length) return;
    setPast((p) => [...p, model]);
    setDraft((d) => ({ ...d, blocks: future[0].blocks, shapes: future[0].shapes || [] }));
    setFuture((f) => f.slice(1));
    setSelected(null);
  };
  const setStyle = (patch) => setDraft((d) => ({ ...d, style: { ...d.style, ...patch } }));

  // view coords → stored coords
  const toModel = (x, y) => rotCell(x, y, 4 - rot);
  const occupied = useMemo(() => new Set(blocks.map((b) => key(b.x, b.y, b.z))), [blocks]);
  const colored = style.mode === 'color' || tool === 'paint';

  const placeAt = ([x, y, z]) => {
    if (z < 0 || blocks.length >= 3000) return;
    if (tool === 'shape') {
      const sh = { ...newShape(shapeType, x, y, z), ...(colored ? { c: color } : {}) };
      commit({ shapes: [...shapes, sh] });
      setSelected({ kind: 'shape', i: shapes.length });
      return;
    }
    if (occupied.has(key(x, y, z))) return;
    commit({ blocks: [...blocks, { x, y, z, k: 'cube', ...(colored ? { c: color } : {}) }] });
  };
  const placeAtView = (vx, vy, z) => {
    const [x, y] = toModel(vx, vy);
    placeAt([x, y, z]);
  };

  // Paint a whole connected area of one colour (a "section"), or one block
  const paintBlocks = (start) => {
    if (paintScope === 'block') return blocks.map((b, i) => (i === start ? { ...b, c: color } : b));
    const target = blocks[start].c || null;
    const at = new Map(blocks.map((b, i) => [key(b.x, b.y, b.z), i]));
    const hit = new Set([start]);
    const stack = [start];
    while (stack.length) {
      const b = blocks[stack.pop()];
      for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
        const j = at.get(key(b.x + dx, b.y + dy, b.z + dz));
        if (j != null && !hit.has(j) && (blocks[j].c || null) === target) {
          hit.add(j);
          stack.push(j);
        }
      }
    }
    return blocks.map((b, i) => (hit.has(i) ? { ...b, c: color } : b));
  };

  const onFace = (f) => {
    if (f.shape != null) {
      const sh = shapes[f.shape];
      if (!sh) return;
      if (tool === 'add' || tool === 'shape') placeAt(f.place);
      else if (tool === 'select') setSelected({ kind: 'shape', i: f.shape });
      else if (tool === 'remove') {
        commit({ shapes: shapes.filter((_, i) => i !== f.shape) });
        setSelected(null);
      } else if (tool === 'paint') {
        const target = sh.c || null;
        commit({ shapes: shapes.map((x, i) => (i === f.shape || (paintScope === 'section' && (x.c || null) === target && x.t === sh.t) ? { ...x, c: color } : x)) });
      }
      return;
    }
    const b = blocks[f.block];
    if (!b) return;
    if (tool === 'add' || tool === 'shape') placeAtView(f.cell[0] + f.n[0], f.cell[1] + f.n[1], f.cell[2] + f.n[2]);
    else if (tool === 'select') setSelected({ kind: 'block', i: f.block });
    else if (tool === 'remove') {
      commit({ blocks: blocks.filter((_, i) => i !== f.block) });
      setSelected(null);
    } else if (tool === 'paint') commit({ blocks: paintBlocks(f.block) });
    else if (tool === 'ramp') {
      let next;
      if (b.k !== 'ramp') next = { ...b, k: 'ramp', d: (RAMP_CYCLE[0] - rot + 8) % 4 };
      else {
        const idx = RAMP_CYCLE.indexOf((b.d + rot) % 4);
        next = idx === RAMP_CYCLE.length - 1 ? { ...b, k: 'cube', d: undefined } : { ...b, d: (RAMP_CYCLE[idx + 1] - rot + 8) % 4 };
      }
      commit({ blocks: blocks.map((x, i) => (i === f.block ? next : x)) });
    }
  };

  // Faces in the current view, plus a clickable floor around the model
  const faces = useMemo(
    () => isoFaces({ blocks: blocks.map((b, i) => ({ ...b, i })), shapes }, { rot, style: style.mode }),
    [blocks, shapes, rot, style.mode]
  );
  const floor = useMemo(() => {
    const cellsXY = [
      ...blocks.map((b) => rotCell(b.x, b.y, rot)),
      ...shapes.flatMap((sh) => [rotCell(Math.floor(sh.x), Math.floor(sh.y), rot), rotCell(Math.ceil(sh.x + sh.w) - 1, Math.ceil(sh.y + sh.d) - 1, rot)]),
    ];
    const xs = cellsXY.map(([x]) => x), ys = cellsXY.map(([, y]) => y);
    const x0 = Math.min(0, ...xs) - 3, x1 = Math.max(4, ...xs) + 3;
    const y0 = Math.min(0, ...ys) - 3, y1 = Math.max(4, ...ys) + 3;
    const cells = [];
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++) cells.push({ x, y, pts: [project(x, y, 0), project(x + 1, y, 0), project(x + 1, y + 1, 0), project(x, y + 1, 0)] });
    return cells;
  }, [blocks, shapes, rot]);
  const box = useMemo(() => {
    const b = facesBounds([...faces.filter((f) => !f.lines), ...floor.map((c) => ({ pts: c.pts }))]);
    return { x: b.x - 0.5, y: b.y - 0.5, w: b.w + 1, h: b.h + 1 };
  }, [faces, floor]);

  const pts = (p) => p.map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`).join(' ');
  const stroke = STYLES[style.mode]?.stroke || '#1c1917';
  const tools = [
    ['add', 'Block', Plus],
    ['shape', 'Shape', Shapes],
    ['select', 'Select', MousePointer2],
    ['remove', 'Remove', Eraser],
    ['paint', 'Paint', Paintbrush],
    ['ramp', 'Ramp', Triangle],
  ];
  const spec = () => ({ ...normalizeModel({ blocks, shapes }), style: { ...style }, name: draft.name || 'Isometric shape' });
  const isSelected = (f) => selected && ((selected.kind === 'shape' && f.shape === selected.i) || (selected.kind === 'block' && f.block === selected.i && f.shape == null));

  // ---- selection editing
  const selShape = selected?.kind === 'shape' ? shapes[selected.i] : null;
  const selBlock = selected?.kind === 'block' ? blocks[selected.i] : null;
  const updateShape = (patch) => commit({ shapes: shapes.map((x, i) => (i === selected.i ? { ...x, ...patch } : x)) });

  // Same layout as the quilt studio: an edit bar on the left with every option, the drawing on the right
  const sec = 'space-y-2 pt-3 border-t border-stone-200';
  return (
    <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-y-auto md:overflow-hidden">
      <aside className="order-2 md:order-1 md:w-72 shrink-0 md:border-r border-t md:border-t-0 border-stone-300 bg-[#FAF8F4] md:overflow-y-auto p-4 space-y-3 text-xs">
        {/* Tools (on phones these sit under the drawing instead) */}
        <div className="hidden md:block space-y-2">
          <div className="flex justify-between"><div className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">Tools</div><span className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">Build ↔ Edit</span></div>
          <div className="grid grid-cols-3 border border-stone-300 rounded overflow-hidden">
            {tools.map(([id, label, Icon]) => (
              <button key={id} type="button" onClick={() => setTool(id)} aria-pressed={tool === id} className={`${seg(tool === id)} flex flex-col items-center gap-0.5 py-2 px-0.5`}>
                <Icon className="w-4 h-4" />
                {label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            <button type="button" className={btnLight} onClick={() => setStyle({ rot: (rot + 3) % 4 })} aria-label="Turn view left" title="Turn view left"><RotateCcw className="w-4 h-4" /></button>
            <button type="button" className={btnLight} onClick={() => setStyle({ rot: (rot + 1) % 4 })} aria-label="Turn view right" title="Turn view right"><RotateCw className="w-4 h-4" /></button>
            <button type="button" className={btnLight} onClick={undo} disabled={!past.length} aria-label="Undo" title="Undo"><Undo2 className="w-4 h-4" /></button>
            <button type="button" className={btnLight} onClick={redo} disabled={!future.length} aria-label="Redo" title="Redo"><Redo2 className="w-4 h-4" /></button>
          </div>
        </div>
        {tool === 'shape' && (
          <div className="hidden md:block space-y-2 pt-3 border-t border-stone-200">
            <div className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">Shape</div>
            <div className="grid grid-cols-3 gap-1">
              {Object.entries(SHAPE_TYPES).map(([t, meta]) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setShapeType(t)}
                  aria-pressed={shapeType === t}
                  className={`flex flex-col items-center gap-0.5 p-1 rounded border text-[10px] ${shapeType === t ? 'border-stone-900 bg-amber-50' : 'border-stone-200 bg-white'}`}
                >
                  <ShapeIcon t={t} />
                  <span className="leading-tight text-center">{meta.label}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {(selShape || selBlock) && (
          <div className="space-y-2 pt-3 md:border-t border-stone-200">
            <div className="rounded border border-amber-300 bg-white p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-serif text-base">Selected: {selShape ? SHAPE_TYPES[selShape.t]?.label : selBlock.k === 'ramp' ? 'Ramp block' : 'Block'}</span>
                  <button type="button" onClick={() => setSelected(null)} className="text-stone-500 underline">Done</button>
                </div>
                {selShape && (
                  <>
                    <select value={selShape.t} onChange={(e) => updateShape({ t: e.target.value, axis: SHAPE_TYPES[e.target.value].axes.includes(selShape.axis) ? selShape.axis : SHAPE_TYPES[e.target.value].axes[0] || 'z' })} className="w-full border border-stone-300 rounded px-2 py-1.5 bg-white" aria-label="Shape type">
                      {Object.entries(SHAPE_TYPES).map(([t, m]) => <option key={t} value={t}>{m.label}</option>)}
                    </select>
                    <div className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold pt-1">Size</div>
                    <Stepper label="Width" value={selShape.w} min={0.5} max={24} onChange={(v) => updateShape({ w: v })} />
                    <Stepper label="Depth" value={selShape.d} min={0.5} max={24} onChange={(v) => updateShape({ d: v })} />
                    <Stepper label="Height" value={selShape.h} min={0.5} max={24} onChange={(v) => updateShape({ h: v })} />
                    <div className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold pt-1">Position</div>
                    <Stepper label="X" value={selShape.x} onChange={(v) => updateShape({ x: v })} />
                    <Stepper label="Y" value={selShape.y} onChange={(v) => updateShape({ y: v })} />
                    <Stepper label="Up" value={selShape.z} min={0} onChange={(v) => updateShape({ z: v })} />
                    {SHAPE_TYPES[selShape.t]?.axes.length > 1 && (
                      <Seg label="Runs along" value={selShape.axis} set={(a) => commit({ shapes: shapes.map((x, i) => (i === selected.i ? withAxis(x, a) : x)) })} options={SHAPE_TYPES[selShape.t].axes.map((a) => [a, a === 'z' ? 'Up' : a === 'x' ? 'Right' : 'Left'])} />
                    )}
                    {SHAPE_TYPES[selShape.t]?.turns && (
                      <button type="button" className={`${btnLight} w-full`} onClick={() => updateShape({ turn: ((selShape.turn || 0) + 1) % 4 })}>
                        <RotateCw className="w-3.5 h-3.5" /> Turn the curve
                      </button>
                    )}
                  </>
                )}
                <div className="flex items-center gap-2 pt-1">
                  <span className="text-stone-600">Colour</span>
                  <input
                    type="color"
                    value={(selShape || selBlock).c || '#c8a050'}
                    onChange={(e) => (selShape ? updateShape({ c: e.target.value }) : commit({ blocks: blocks.map((b, i) => (i === selected.i ? { ...b, c: e.target.value } : b)) }))}
                    className="w-10 h-8 border border-stone-300 rounded"
                    aria-label="Selected colour"
                  />
                  {pal && Object.values(pal.roles).map((c) => (
                    <button key={c} type="button" onClick={() => (selShape ? updateShape({ c }) : commit({ blocks: blocks.map((b, i) => (i === selected.i ? { ...b, c } : b)) }))} className="w-6 h-6 rounded border border-black/10" style={{ background: c }} aria-label={`Colour ${c}`} />
                  ))}
                </div>
                {style.mode !== 'color' && <p className="text-stone-500">Colours show in the Colour look.</p>}
                <div className="grid grid-cols-2 gap-1.5 pt-1">
                  {selShape ? (
                    <button type="button" className={btnLight} onClick={() => { commit({ shapes: [...shapes, { ...selShape, x: selShape.x + 1 }] }); setSelected({ kind: 'shape', i: shapes.length }); }}>
                      <Copy className="w-3.5 h-3.5" /> Duplicate
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={btnLight}
                      onClick={() => {
                        const b = selBlock;
                        commit({ blocks: blocks.filter((_, i) => i !== selected.i), shapes: [...shapes, { ...newShape('box', b.x, b.y, b.z), w: 1, d: 1, h: 1, ...(b.c ? { c: b.c } : {}) }] });
                        setSelected({ kind: 'shape', i: shapes.length });
                      }}
                      title="Turn this block into a box you can resize"
                    >
                      <Scaling className="w-3.5 h-3.5" /> Make resizable
                    </button>
                  )}
                  <button
                    type="button"
                    className={btnLight}
                    onClick={() => {
                      if (selShape) commit({ shapes: shapes.filter((_, i) => i !== selected.i) });
                      else commit({ blocks: blocks.filter((_, i) => i !== selected.i) });
                      setSelected(null);
                    }}
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete
                  </button>
                </div>
            </div>
          </div>
        )}

        <div className={sec}>
          {tool === 'paint' && (
            <Seg label="Paint" value={paintScope} set={setPaintScope} options={[['block', 'One piece'], ['section', 'Whole section']]} />
          )}
          <div className="space-y-1.5">
            <div className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">Colour</div>
            <div className="flex items-center gap-2">
              <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="w-10 h-8 border border-stone-300 rounded" aria-label="Paint colour" />
              <select value={paletteId} onChange={(e) => setPaletteId(e.target.value)} className="flex-1 min-w-0 border border-stone-300 rounded px-2 py-1.5 bg-white" aria-label="Palette">
                {palettes.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            {pal && (
              <div className="flex gap-1">
                {Object.values(pal.roles).map((c) => (
                  <button key={c} type="button" onClick={() => setColor(c)} className={`w-7 h-7 rounded border ${color === c ? 'border-stone-900 ring-1 ring-stone-900' : 'border-black/10'}`} style={{ background: c }} aria-label={`Use colour ${c}`} />
                ))}
              </div>
            )}
            {!newPal ? (
              <button
                type="button"
                className={`${btnLight} w-full`}
                onClick={() => setNewPal({ name: `My palette ${palettes.length + 1}`, roles: { ...(pal?.roles || { dark: '#1e3148', medium: '#9e3b33', light: '#efe8d8', accent: '#c89d54', ground: '#dfd5c0' }) } })}
              >
                <Palette className="w-3.5 h-3.5" /> New palette
              </button>
            ) : (
              <div className="border border-stone-200 rounded p-2 space-y-2">
                <input value={newPal.name} onChange={(e) => setNewPal((n) => ({ ...n, name: e.target.value }))} className="w-full border border-stone-300 rounded px-2 py-1.5" aria-label="Palette name" />
                <div className="grid grid-cols-5 gap-1">
                  {ROLE_KEYS.map((r) => (
                    <label key={r} className="flex flex-col items-center gap-0.5 text-[10px] text-stone-500">
                      <input type="color" value={newPal.roles[r]} onChange={(e) => setNewPal((n) => ({ ...n, roles: { ...n.roles, [r]: e.target.value } }))} className="w-full h-8 border border-stone-300 rounded" aria-label={`${r} colour`} />
                      {r}
                    </label>
                  ))}
                </div>
                <p className="text-stone-500">Saved palettes appear in the Quilt, Paper Cuts and Isometric generators.</p>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    className={btnDark}
                    disabled={!newPal.name.trim()}
                    onClick={() => {
                      const id = onAddPalette?.({ name: newPal.name.trim().slice(0, 40), roles: newPal.roles });
                      if (id) setPaletteId(id);
                      setNewPal(null);
                    }}
                  >
                    <Save className="w-3.5 h-3.5" /> Save palette
                  </button>
                  <button type="button" className={btnLight} onClick={() => setNewPal(null)}>Cancel</button>
                </div>
              </div>
            )}
          </div>
        </div>
        <div className={sec}>
          <Seg label="Look" value={style.mode} set={(m) => setStyle({ mode: m })} options={Object.entries(STYLES).map(([k, v]) => [k, v.label])} />
          <Seg label="Grid" value={style.grid || 'lines'} set={(g) => setStyle({ grid: g })} options={[['lines', 'Triangle'], ['dots', 'Dots'], ['none', 'None']]} />
        </div>
        <div className={`${sec} pb-1`}>
          <div className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">Save</div>
          <button type="button" className={`${btnDark} w-full py-2.5 text-sm`} onClick={() => onSave(spec())} disabled={!blocks.length && !shapes.length}>
            <Save className="w-4 h-4" /> {isSaved ? 'Update in Gallery' : 'Keep in Gallery'}
          </button>
          {isSaved && (
            <button type="button" className={`${btnLight} w-full`} onClick={() => setDraft((d) => ({ ...d, sourceId: null }))}>
              Save as a new copy next time
            </button>
          )}
          <button type="button" className={`${btnLight} w-full`} onClick={() => downloadText('isometric.svg', isoSvg(spec(), { widthIn: 6 }))} disabled={!blocks.length && !shapes.length}>
            <Download className="w-3.5 h-3.5" /> Download SVG
          </button>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className={btnLight} onClick={() => { commit({ blocks: STARTER, shapes: [] }); setSelected(null); setDraft((d) => ({ ...d, sourceId: null, name: undefined })); }}>
              <Boxes className="w-3.5 h-3.5" /> New
            </button>
            <button type="button" className={btnLight} onClick={() => { commit({ blocks: [], shapes: [] }); setSelected(null); }} disabled={!blocks.length && !shapes.length}>
              <Trash2 className="w-3.5 h-3.5" /> Clear
            </button>
          </div>
        </div>
      </aside>

      <main className="order-1 md:order-2 flex-1 min-w-0 md:min-h-0 flex flex-col p-3 md:p-5">
        <div className="bg-white border border-stone-200 rounded p-2 md:p-3 md:flex-1 md:min-h-0 flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <span className="font-serif text-base md:text-lg text-stone-900">{draft.name || 'Isometric editor'}</span>
            <span className="font-mono text-[11px] text-stone-500 uppercase">
              {['Front', 'Turned right', 'Back', 'Turned left'][rot]} view · {blocks.length} block{blocks.length === 1 ? '' : 's'} · {shapes.length} shape{shapes.length === 1 ? '' : 's'}
            </span>
          </div>
        <svg
          viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}
          className="w-full h-[52dvh] md:h-auto md:flex-1 md:min-h-0 touch-manipulation select-none"
          role="application"
          aria-label="Isometric editor: tap a face to build on it, or the floor to start"
          onMouseLeave={() => setHover(null)}
        >
          <g dangerouslySetInnerHTML={{ __html: gridSvg(box, style.grid || 'lines', '#e7e5e4') }} />
          {floor.map((c) => (
            <polygon
              key={`g${c.x},${c.y}`}
              points={pts(c.pts)}
              fill={hover === `g${c.x},${c.y}` && (tool === 'add' || tool === 'shape') ? 'rgba(37,99,235,0.18)' : 'rgba(0,0,0,0)'}
              stroke="none"
              onMouseEnter={() => setHover(`g${c.x},${c.y}`)}
              onClick={() => {
                if (tool === 'add' || tool === 'shape') placeAtView(c.x, c.y, 0);
                else if (tool === 'select') setSelected(null);
              }}
              style={{ cursor: tool === 'add' || tool === 'shape' ? 'copy' : 'default' }}
            />
          ))}
          {faces.map((f, i) => {
            const { fillD, seamD, edgeD, seamsByFill } = faceD(f);
            if (f.lines) {
              return (
                <g key={`l${f.shape}:${i}`} pointerEvents="none">
                  {Object.entries(seamsByFill).map(([fill, d]) => d && <path key={fill} d={d} stroke={fill} strokeWidth={SEAM_W} fill="none" />)}
                  {edgeD && <path d={edgeD} stroke={stroke} strokeWidth={LINE_W} strokeLinecap="round" strokeLinejoin="round" fill="none" />}
                </g>
              );
            }
            const k = `${f.shape != null ? 's' + f.shape : 'b' + f.block}:${i}`;
            const hk = f.shape != null ? `s${f.shape}` : `b${f.block}:${f.n?.join(',')}`;
            return (
              <g key={k} onMouseEnter={() => setHover(hk)} onClick={() => onFace(f)} style={{ cursor: 'pointer' }}>
                <path d={fillD} fill={f.fill} fillRule="evenodd" />
                {seamD && <path d={seamD} stroke={f.fill} strokeWidth={SEAM_W} fill="none" />}
                {edgeD && <path d={edgeD} stroke={stroke} strokeWidth={LINE_W} strokeLinecap="round" strokeLinejoin="round" fill="none" />}
                {(hover === hk || isSelected(f)) && (
                  <path d={fillD} fillRule="evenodd" fill={tool === 'remove' ? 'rgba(220,38,38,0.3)' : isSelected(f) ? 'rgba(234,179,8,0.28)' : 'rgba(37,99,235,0.22)'} />
                )}
              </g>
            );
          })}
        </svg>
          <div className="md:hidden space-y-1.5 text-xs">
            <div className="grid grid-cols-6 border border-stone-300 rounded overflow-hidden">
              {tools.map(([id, label, Icon]) => (
                <button key={id} type="button" onClick={() => setTool(id)} aria-pressed={tool === id} className={`${seg(tool === id)} flex flex-col items-center gap-0.5 py-2 px-0.5`}>
                  <Icon className="w-4 h-4" />
                  {label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              <button type="button" className={btnLight} onClick={() => setStyle({ rot: (rot + 3) % 4 })} aria-label="Turn view left" title="Turn view left"><RotateCcw className="w-4 h-4" /></button>
              <button type="button" className={btnLight} onClick={() => setStyle({ rot: (rot + 1) % 4 })} aria-label="Turn view right" title="Turn view right"><RotateCw className="w-4 h-4" /></button>
              <button type="button" className={btnLight} onClick={undo} disabled={!past.length} aria-label="Undo" title="Undo"><Undo2 className="w-4 h-4" /></button>
              <button type="button" className={btnLight} onClick={redo} disabled={!future.length} aria-label="Redo" title="Redo"><Redo2 className="w-4 h-4" /></button>
            </div>
            {tool === 'shape' && (
              <div className="grid grid-cols-4 gap-1">
                {Object.entries(SHAPE_TYPES).map(([t, meta]) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setShapeType(t)}
                    aria-pressed={shapeType === t}
                    className={`flex flex-col items-center gap-0.5 p-1 rounded border text-[10px] ${shapeType === t ? 'border-stone-900 bg-amber-50' : 'border-stone-200 bg-white'}`}
                  >
                    <ShapeIcon t={t} />
                    <span className="leading-tight text-center">{meta.label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        <p className="text-[11px] text-stone-500 px-1">
          {tool === 'add' && 'Tap a face to add a block onto it, or tap the floor.'}
          {tool === 'shape' && `Pick a shape, then tap a face or the floor to place a ${SHAPE_TYPES[shapeType].label.toLowerCase()}. Size it under Selected.`}
          {tool === 'select' && 'Tap a shape or block to change its size, position and colour.'}
          {tool === 'remove' && 'Tap a block or shape to remove it.'}
          {tool === 'paint' && (paintScope === 'section' ? 'Tap to paint the whole connected area of that colour.' : 'Tap a block or shape to paint it.')}
          {tool === 'ramp' && 'Tap a block to make it a ramp; tap again to turn it, a fifth tap makes it a block again.'}
          {' '}Turn the view to reach the back.
        </p>
        </div>
      </main>
    </div>
  );
}
