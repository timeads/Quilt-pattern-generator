// Isometric illustration generator + editor.
import React, { useEffect, useMemo, useState } from 'react';
import {
  Boxes, Download, Eraser, FileDown, Heart, Paintbrush, Pencil, Plus, Redo2, RotateCcw, RotateCw, Save, Sparkles, Trash2, Triangle, Undo2,
} from 'lucide-react';
import { generateModels, GENERATOR_TYPES, TYPE_LABELS, rotCell, normalizeBlocks, key } from './model.js';
import { isoFaces, isoSvg, worksheetSvg, facesBounds, project, gridSvg, STYLES } from './render.js';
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

export default function IsoApp({ lib, palettes, intent, onIntentDone, onKept }) {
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
      setDraft({ blocks: s.blocks, style: { mode: 'line', grid: 'lines', rot: 0, ...(s.style || {}) }, sourceId: intent.record.id, name: s.name });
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
    setDraft({ blocks: design.blocks, style: { mode: 'line', grid: 'lines', rot: 0, ...(design.style || {}) }, sourceId: savedIds.has(design.id) ? design.id : null });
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
      <div className="flex-1 min-h-0 overflow-y-auto p-3 md:p-5">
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
          />
        )}
      </div>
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
  };

  // Changing the look restyles what's already generated
  useEffect(() => {
    setResults((rs) => rs.map((r) => ({ ...r, style: { ...r.style, mode, grid } })));
  }, [mode, grid, setResults]);

  return (
    <div className="max-w-6xl mx-auto space-y-4">
      <div className="bg-white border border-stone-200 rounded p-3 md:p-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        <div className="md:col-span-2 space-y-1">
          <div className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">Shapes</div>
          <div className="flex flex-wrap gap-1.5">
            {GENERATOR_TYPES.map((t) => {
              const on = types.includes(t);
              return (
                <button
                  key={t}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setTypes((ts) => (on ? (ts.length > 1 ? ts.filter((x) => x !== t) : ts) : [...ts, t]))}
                  className={`px-3 py-1.5 rounded-full border ${on ? 'bg-stone-900 text-white border-stone-900' : 'bg-white text-stone-700 border-stone-300'}`}
                >
                  {TYPE_LABELS[t]}
                </button>
              );
            })}
          </div>
        </div>
        <div className="space-y-1">
          <div className="flex justify-between text-[10px] uppercase tracking-wider text-stone-500 font-semibold">
            <span>Size (blocks across, up to)</span>
            <span className="font-mono">{size}</span>
          </div>
          <input type="range" min={2} max={7} value={size} onChange={(e) => setSize(Number(e.target.value))} className="w-full accent-stone-900" aria-label="Size" />
        </div>
        <Seg label="Ramps" value={ramps} set={setRamps} options={[['none', 'None'], ['some', 'Some'], ['lots', 'Lots']]} />
        <Seg label="Look" value={mode} set={setMode} options={Object.entries(STYLES).map(([k, v]) => [k, v.label])} />
        <Seg label="Grid" value={grid} set={setGrid} options={[['lines', 'Triangle grid'], ['dots', 'Dots'], ['none', 'None']]} />
        {mode === 'color' && (
          <div className="space-y-1">
            <div className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">Colours</div>
            <select value={paletteId} onChange={(e) => setPaletteId(e.target.value)} className="border border-stone-300 rounded px-2 py-1.5 bg-white" aria-label="Palette">
              {palettes.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
        )}
        <div className="flex items-end gap-2 md:col-start-2">
          <select value={count} onChange={(e) => setCount(Number(e.target.value))} className="border border-stone-300 rounded px-2 py-2 bg-white" aria-label="How many">
            {[6, 12, 24, 48].map((n) => <option key={n} value={n}>{n} shapes</option>)}
          </select>
          <button type="button" onClick={generate} className={`${btnDark} flex-1 py-2.5 text-sm`}>
            <Sparkles className="w-4 h-4" /> Generate shapes
          </button>
        </div>
      </div>

      {results.length > 0 && (
        <>
          <div className="bg-white border border-stone-200 rounded p-3 flex flex-wrap items-center gap-2 text-xs">
            <FileDown className="w-4 h-4" />
            <span className="font-medium">Worksheet</span>
            <label className="flex items-center gap-1">
              <select value={cols} onChange={(e) => setCols(Number(e.target.value))} className="border border-stone-300 rounded px-1.5 py-1 bg-white" aria-label="Columns">
                {[2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n} across</option>)}
              </select>
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={numbers} onChange={(e) => setNumbers(e.target.checked)} /> Numbers
            </label>
            <label className="flex items-center gap-1.5">
              <input type="number" min={3} max={48} value={inches} onChange={(e) => setInches(Math.max(3, Math.min(48, Number(e.target.value) || 8)))} className="w-14 border border-stone-300 rounded px-1.5 py-1 text-right" aria-label="Sheet width in inches" /> in wide
            </label>
            <button
              type="button"
              className={btnDark}
              onClick={() => downloadText('isometric-worksheet.svg', worksheetSvg(results, { cols, mode, grid: grid === 'none' ? 'none' : grid, numbers, widthIn: inches }))}
            >
              <Download className="w-3.5 h-3.5" /> Download worksheet
            </button>
            <span className="flex-1" />
            <button type="button" className={btnLight} onClick={() => onKeep(results)}>
              <Heart className="w-3.5 h-3.5" /> Keep all
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2 md:gap-3">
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
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------
const RAMP_CYCLE = [2, 3, 0, 1]; // view-relative ramp directions, slopes you can see first

function Editor({ draft, setDraft, palettes, onSave, isSaved }) {
  const [tool, setTool] = useState('add');
  const [color, setColor] = useState('#c8a050');
  const [paletteId, setPaletteId] = useState(palettes[0]?.id || '');
  const [hover, setHover] = useState(null);
  const [past, setPast] = useState([]);
  const [future, setFuture] = useState([]);
  const { blocks, style } = draft;
  const rot = style.rot || 0;
  const pal = palettes.find((p) => p.id === paletteId);

  const commit = (next) => {
    setPast((p) => [...p.slice(-99), blocks]);
    setFuture([]);
    setDraft((d) => ({ ...d, blocks: next }));
  };
  const undo = () => {
    if (!past.length) return;
    setFuture((f) => [blocks, ...f]);
    setDraft((d) => ({ ...d, blocks: past[past.length - 1] }));
    setPast((p) => p.slice(0, -1));
  };
  const redo = () => {
    if (!future.length) return;
    setPast((p) => [...p, blocks]);
    setDraft((d) => ({ ...d, blocks: future[0] }));
    setFuture((f) => f.slice(1));
  };
  const setStyle = (patch) => setDraft((d) => ({ ...d, style: { ...d.style, ...patch } }));

  // view coords → stored coords
  const toModel = (x, y) => rotCell(x, y, 4 - rot);
  const occupied = useMemo(() => new Set(blocks.map((b) => key(b.x, b.y, b.z))), [blocks]);

  const addAt = (vx, vy, z) => {
    if (z < 0 || blocks.length >= 3000) return;
    const [x, y] = toModel(vx, vy);
    if (occupied.has(key(x, y, z))) return;
    commit([...blocks, { x, y, z, k: 'cube', ...(style.mode === 'color' ? { c: color } : {}) }]);
  };

  const onFace = (f) => {
    const b = blocks[f.block];
    if (!b) return;
    if (tool === 'add') addAt(f.cell[0] + f.n[0], f.cell[1] + f.n[1], f.cell[2] + f.n[2]);
    else if (tool === 'remove') commit(blocks.filter((_, i) => i !== f.block));
    else if (tool === 'paint') commit(blocks.map((x, i) => (i === f.block ? { ...x, c: color } : x)));
    else if (tool === 'ramp') {
      let next;
      if (b.k !== 'ramp') next = { ...b, k: 'ramp', d: (RAMP_CYCLE[0] - rot + 8) % 4 };
      else {
        const viewD = (b.d + rot) % 4;
        const idx = RAMP_CYCLE.indexOf(viewD);
        next = idx === RAMP_CYCLE.length - 1 ? { ...b, k: 'cube', d: undefined } : { ...b, d: (RAMP_CYCLE[idx + 1] - rot + 8) % 4 };
      }
      commit(blocks.map((x, i) => (i === f.block ? next : x)));
    }
  };

  // Faces of the model in the current view, plus a clickable floor around it
  const faces = useMemo(
    () => isoFaces(blocks.map((b, i) => ({ ...b, i })), { rot, style: style.mode }),
    [blocks, rot, style.mode]
  );
  const floor = useMemo(() => {
    const vb = blocks.map((b) => rotCell(b.x, b.y, rot));
    const xs = vb.map(([x]) => x), ys = vb.map(([, y]) => y);
    const x0 = Math.min(0, ...xs) - 3, x1 = Math.max(4, ...xs) + 3;
    const y0 = Math.min(0, ...ys) - 3, y1 = Math.max(4, ...ys) + 3;
    const cells = [];
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++) cells.push({ x, y, pts: [project(x, y, 0), project(x + 1, y, 0), project(x + 1, y + 1, 0), project(x, y + 1, 0)] });
    return cells;
  }, [blocks, rot]);
  const box = useMemo(() => {
    const b = facesBounds([...faces, ...floor.map((c) => ({ pts: c.pts }))]);
    return { x: b.x - 0.5, y: b.y - 0.5, w: b.w + 1, h: b.h + 1 };
  }, [faces, floor]);

  const pts = (p) => p.map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`).join(' ');
  const stroke = STYLES[style.mode]?.stroke || '#1c1917';
  const tools = [
    ['add', 'Add', Plus],
    ['remove', 'Remove', Eraser],
    ['paint', 'Paint', Paintbrush],
    ['ramp', 'Ramp', Triangle],
  ];
  const spec = () => ({ blocks: normalizeBlocks(blocks), style: { ...style }, name: draft.name || 'Isometric shape' });

  return (
    <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-[1fr_280px] gap-4">
      <div className="bg-white border border-stone-200 rounded p-2 space-y-2">
        <svg
          viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}
          className="w-full h-[52dvh] md:h-[66dvh] touch-manipulation select-none"
          role="application"
          aria-label="Isometric editor: tap a face to build on it, or the floor to start"
          onMouseLeave={() => setHover(null)}
        >
          <g dangerouslySetInnerHTML={{ __html: gridSvg(box, style.grid || 'lines', '#e7e5e4') }} />
          {floor.map((c) => (
            <polygon
              key={`g${c.x},${c.y}`}
              points={pts(c.pts)}
              fill={hover === `g${c.x},${c.y}` && tool === 'add' ? 'rgba(37,99,235,0.18)' : 'rgba(0,0,0,0)'}
              stroke="none"
              onMouseEnter={() => setHover(`g${c.x},${c.y}`)}
              onClick={() => tool === 'add' && addAt(c.x, c.y, 0)}
              style={{ cursor: tool === 'add' ? 'copy' : 'default' }}
            />
          ))}
          {faces.map((f, i) => {
            const k = `f${f.block}:${f.n.join(',')}:${i}`;
            return (
              <g key={k} onMouseEnter={() => setHover(k)} onClick={() => onFace(f)} style={{ cursor: 'pointer' }}>
                <polygon points={pts(f.pts)} fill={f.fill} stroke={f.fill} strokeWidth={0.07} strokeLinejoin="round" />
                {f.edges.length > 0 && (
                  <path d={f.edges.map(([a, b]) => `M${a[0].toFixed(3)} ${a[1].toFixed(3)}L${b[0].toFixed(3)} ${b[1].toFixed(3)}`).join('')} stroke={stroke} strokeWidth={0.045} strokeLinecap="round" fill="none" />
                )}
                {hover === k && <polygon points={pts(f.pts)} fill={tool === 'remove' ? 'rgba(220,38,38,0.3)' : 'rgba(37,99,235,0.25)'} />}
              </g>
            );
          })}
        </svg>
        <div className="space-y-1.5 text-xs">
          <div className="grid grid-cols-4 border border-stone-300 rounded overflow-hidden">
            {tools.map(([id, label, Icon]) => (
              <button key={id} type="button" onClick={() => setTool(id)} aria-pressed={tool === id} className={`${seg(tool === id)} flex flex-col items-center gap-0.5 py-2`}>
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
        <p className="text-[11px] text-stone-500 px-1">
          {tool === 'add' && 'Tap a face to add a block onto it, or tap the floor.'}
          {tool === 'remove' && 'Tap a block to remove it.'}
          {tool === 'paint' && 'Tap a block to paint it (shows in the Colour look).'}
          {tool === 'ramp' && 'Tap a block to make it a ramp; tap again to turn it, a fifth tap makes it a block again.'}
          {' '}Turn the view to reach the back.
        </p>
      </div>

      <div className="space-y-3 text-xs">
        <div className="bg-white border border-stone-200 rounded p-3 space-y-3">
          {(tool === 'paint' || style.mode === 'color') && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="w-10 h-8 border border-stone-300 rounded" aria-label="Block colour" />
                <select value={paletteId} onChange={(e) => setPaletteId(e.target.value)} className="flex-1 border border-stone-300 rounded px-2 py-1.5 bg-white" aria-label="Palette">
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
            </div>
          )}
          <Seg label="Look" value={style.mode} set={(m) => setStyle({ mode: m })} options={Object.entries(STYLES).map(([k, v]) => [k, v.label])} />
          <Seg label="Grid" value={style.grid || 'lines'} set={(g) => setStyle({ grid: g })} options={[['lines', 'Triangle'], ['dots', 'Dots'], ['none', 'None']]} />
          <div className="text-stone-500 font-mono">{blocks.length} block{blocks.length === 1 ? '' : 's'}</div>
        </div>
        <div className="bg-white border border-stone-200 rounded p-3 space-y-2">
          <button type="button" className={`${btnDark} w-full py-2.5 text-sm`} onClick={() => onSave(spec())} disabled={!blocks.length}>
            <Save className="w-4 h-4" /> {isSaved ? 'Update in Gallery' : 'Keep in Gallery'}
          </button>
          {isSaved && (
            <button type="button" className={`${btnLight} w-full`} onClick={() => setDraft((d) => ({ ...d, sourceId: null }))}>
              Save as a new copy next time
            </button>
          )}
          <button type="button" className={`${btnLight} w-full`} onClick={() => downloadText('isometric.svg', isoSvg(spec(), { widthIn: 6 }))} disabled={!blocks.length}>
            <Download className="w-3.5 h-3.5" /> Download SVG
          </button>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className={btnLight} onClick={() => { commit(STARTER); setDraft((d) => ({ ...d, sourceId: null, name: undefined })); }}>
              <Boxes className="w-3.5 h-3.5" /> New
            </button>
            <button type="button" className={btnLight} onClick={() => commit([])} disabled={!blocks.length}>
              <Trash2 className="w-3.5 h-3.5" /> Clear
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
