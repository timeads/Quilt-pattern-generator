// Paper Cuts generator: import photos of cuts → collection → new shapes → designs.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Brain, Camera, Check, Download, Heart, ImagePlus, Images, PenTool, Pencil, Plus, Repeat, Scissors, Shapes, Sparkles, Trash2, WandSparkles } from 'lucide-react';
import VectorEditor from './VectorEditor.jsx';
import { cutToDoc, layersToCutPts } from './docs.js';
import { loadPhoto, detectPieces, pickPiece, backgroundInfo } from './detect.js';
import { normalize } from './geometry.js';
import { newShapes, composeDesigns, designSvg, cutSvg } from './compose.js';
import { downloadText } from '../download.js';
import { buildProfile, guessBackground, makeReference, variationsOf } from './style.js';

const uid = () => Math.random().toString(36).slice(2, 10);


const btn = 'px-3 py-2 rounded border text-xs flex items-center justify-center gap-1.5';
const btnDark = `${btn} bg-stone-900 text-white border-stone-900 disabled:opacity-50`;
const btnLight = `${btn} bg-white text-stone-800 border-stone-300 hover:bg-stone-100 disabled:opacity-50`;
const seg = (on) => `px-3 py-1.5 text-xs ${on ? 'bg-stone-900 text-white' : 'bg-white text-stone-700 hover:bg-stone-100'}`;

export default function CutsApp({ lib, palettes, intent, onIntentDone, onKept }) {
  const [view, setView] = useState('collection');
  const cuts = useMemo(() => lib.items.filter((r) => r.spec.type === 'cut'), [lib.items]);
  const saved = useMemo(() => lib.items.filter((r) => r.spec.type === 'design'), [lib.items]);
  const references = useMemo(() => lib.items.filter((r) => r.spec.type === 'reference'), [lib.items]);
  const profile = useMemo(() => buildProfile(references.map((r) => r.spec), saved), [references, saved]);
  const [undo, setUndo] = useState(null);
  const [designs, setDesigns] = useState([]); // latest generated, not kept yet
  const [template, setTemplate] = useState(null); // "More like this" source design
  // Vector editor draft: { mode: 'design' | 'cut', doc, sourceId, title }, kept across reloads
  const [edit, setEdit] = useState(() => {
    try {
      const v = JSON.parse(localStorage.getItem('prs.cuts.edit') || 'null');
      return v && v.doc && Array.isArray(v.doc.layers) ? v : null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    try { localStorage.setItem('prs.cuts.edit', JSON.stringify(edit)); } catch { /* ignore */ }
  }, [edit]);
  const savedIds = useMemo(() => new Set(saved.map((x) => x.id)), [saved]);
  const docOf = (d) => ({ W: d.W, H: d.H, background: d.background || { shape: 'none', color: null }, layers: d.layers.map((l) => ({ ...l })) });
  const editDesign = (d, id = null) => {
    setEdit({ mode: 'design', doc: docOf(d), sourceId: id ?? (savedIds.has(d.id) ? d.id : null), title: 'Paper-cut design' });
    setView('edit');
  };
  const editCut = (rec) => {
    setEdit({ mode: 'cut', doc: cutToDoc(rec.spec), sourceId: rec.id, title: rec.spec.name || 'Cut' });
    setView('edit');
  };

  // "More like this" or "Edit" requested from the Gallery
  useEffect(() => {
    if (!intent) return;
    if (intent.template) setTemplate(intent.template);
    if (intent.edit) {
      const r = intent.edit;
      setEdit({ mode: 'design', doc: { W: r.spec.W, H: r.spec.H, background: r.spec.background || { shape: 'none', color: null }, layers: r.spec.layers.map((l) => ({ ...l })) }, sourceId: r.id, title: 'Paper-cut design' });
    }
    setView(intent.view || 'generate');
    onIntentDone?.();
  }, [intent, onIntentDone]);

  useEffect(() => {
    if (!undo) return undefined;
    const t = setTimeout(() => setUndo(null), 7000);
    return () => clearTimeout(t);
  }, [undo]);

  const trash = (ids, label) => {
    const removed = lib.remove(ids);
    if (removed.length) setUndo({ removed, label });
  };

  const tabs = [
    { id: 'import', label: 'Import', icon: Camera },
    { id: 'collection', label: `Cuts ${cuts.length}`, icon: Scissors },
    { id: 'references', label: `My work ${references.length}`, icon: Images },
    { id: 'generate', label: 'Generate', icon: Sparkles },
    { id: 'edit', label: 'Edit', icon: PenTool },
  ];

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="shrink-0 border-b border-stone-300 bg-[#FAF8F4] px-3 md:px-5 py-2 grid grid-cols-5 gap-1 md:flex md:items-center md:gap-2">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setView(id)}
            className={`min-w-0 px-1 md:px-3 py-1.5 rounded border text-[11px] md:text-xs flex items-center justify-center gap-1.5 whitespace-nowrap ${
              view === id ? 'bg-stone-900 text-white border-stone-900' : 'bg-white text-stone-700 border-stone-300'
            }`}
          >
            <Icon className="hidden sm:block w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{label}</span>
          </button>
        ))}
      </div>

      {view === 'edit' ? (
        edit ? (
          <VectorEditor
            doc={edit.doc}
            setDoc={(next) => setEdit((e) => ({ ...e, doc: typeof next === 'function' ? next(e.doc) : next }))}
            mode={edit.mode}
            title={edit.title}
            palettes={palettes}
            cuts={cuts}
            keepLabel={edit.mode === 'cut' ? (edit.sourceId && cuts.some((c) => c.id === edit.sourceId) ? 'Update this cut' : 'Save to my cuts') : edit.sourceId && savedIds.has(edit.sourceId) ? 'Update in Gallery' : 'Keep in Gallery'}
            onKeep={() => {
              const doc = edit.doc;
              if (edit.mode === 'cut') {
                const rec = cuts.find((c) => c.id === edit.sourceId);
                const pts = layersToCutPts(doc.layers);
                if (rec) {
                  lib.update(rec.id, { spec: { ...rec.spec, pts, color: doc.layers[0].color } });
                  onKept?.(1, true, 'cut');
                } else {
                  const id = `cut_${uid()}`;
                  lib.add([{ id, type: 'cut', name: edit.title || 'Edited cut', color: doc.layers[0].color, pts, source: 'generated' }]);
                  setEdit((e) => ({ ...e, sourceId: id }));
                  onKept?.(1, false, 'cut');
                }
                return;
              }
              const spec = { W: doc.W, H: doc.H, background: doc.background, layers: doc.layers, edited: true };
              if (edit.sourceId && savedIds.has(edit.sourceId)) {
                const rec = saved.find((x) => x.id === edit.sourceId);
                lib.update(edit.sourceId, { spec: { ...rec.spec, ...spec } });
                onKept?.(1, true);
              } else {
                const id = `design_${uid()}`;
                lib.add([{ id, type: 'design', layout: 'edited', ...spec }]);
                setEdit((e) => ({ ...e, sourceId: id }));
                onKept?.(1);
              }
            }}
            cutLabel={(n) => (n ? `Save ${n === 1 ? 'selected piece' : `${n} selected pieces merged`} as a new cut` : 'Save all pieces merged as a new cut')}
            onSaveCut={(idxs) => {
              const picked = idxs.map((i) => edit.doc.layers[i]).filter(Boolean);
              if (!picked.length) return;
              lib.add([{ id: `cut_${uid()}`, type: 'cut', name: `Edited cut ${cuts.length + 1}`, color: picked[0].color, pts: layersToCutPts(picked), source: 'generated' }]);
              onKept?.(1, false, 'cut');
            }}
          />
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto p-3 md:p-5">
            <div className="max-w-xl mx-auto text-center py-16 space-y-3">
              <PenTool className="w-8 h-8 mx-auto text-stone-400" />
              <p className="font-serif text-lg">Nothing open to edit</p>
              <p className="text-sm text-stone-500">Tap ✎ on a cut or a generated design, or Edit on a paper cut in the Gallery. Or start from a blank frame.</p>
              <button type="button" className={`${btnDark} mx-auto`} onClick={() => setEdit({ mode: 'design', doc: { W: 1, H: 1, background: { shape: 'square', color: '#F3EEE4' }, layers: [] }, sourceId: null, title: 'New design' })}>
                <Plus className="w-4 h-4" /> Blank design
              </button>
            </div>
          </div>
        )
      ) : (
      <div className="flex-1 min-h-0 overflow-y-auto p-3 md:p-5">
        {view === 'import' && (
          <ImportView
            existing={cuts.length}
            onAdd={(specs) => {
              lib.add(specs);
              setView('collection');
            }}
          />
        )}
        {view === 'collection' && (
          <CollectionView cuts={cuts} onTrash={(ids) => trash(ids, ids.length > 1 ? `${ids.length} cuts deleted` : 'Cut deleted')} onAdd={lib.add} onImport={() => setView('import')} onEdit={editCut} />
        )}
        {view === 'references' && (
          <ReferencesView
            references={references}
            profile={profile}
            cutCount={cuts.length}
            onAdd={(specs) => lib.add(specs)}
            onTrash={(id) => trash([id], 'Reference deleted')}
            onMoreLike={(spec) => { setTemplate(spec); setView('generate'); }}
          />
        )}
        {view === 'generate' && (
          <GenerateView
            cuts={cuts}
            palettes={palettes}
            profile={profile}
            template={template}
            clearTemplate={() => setTemplate(null)}
            designs={designs}
            setDesigns={setDesigns}
            savedIds={new Set(saved.map((s) => s.id))}
            onSave={(ds) => { lib.add(ds); onKept?.(ds.length); }}
            onImport={() => setView('import')}
            onEdit={(d) => editDesign(d)}
          />
        )}
      </div>
      )}

      {undo && (
        <div
          role="status"
          className="fixed z-50 left-1/2 -translate-x-1/2 bottom-[calc(1.5rem+env(safe-area-inset-bottom))] bg-stone-900 text-white text-sm rounded-lg shadow-lg pl-4 pr-1 py-1 flex items-center gap-3"
        >
          <span>{undo.label}</span>
          <button
            type="button"
            onClick={() => { lib.restore(undo.removed); setUndo(null); }}
            className="px-3 py-1.5 rounded font-semibold text-amber-300 hover:bg-white/10"
          >
            Undo
          </button>
        </div>
      )}
      {!lib.storageOk && (
        <div className="shrink-0 bg-amber-50 border-t border-amber-200 text-amber-900 text-xs px-4 py-2">
          This browser isn't letting cuts save (private browsing or storage full).
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------
function ImportView({ existing, onAdd }) {
  const [queue, setQueue] = useState([]); // files waiting
  const [photo, setPhoto] = useState(null);
  const [pieces, setPieces] = useState([]);
  const [sens, setSens] = useState(50);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [tapMode, setTapMode] = useState(false);
  const [added, setAdded] = useState(0);
  const fileRef = useRef(null);
  const svgRef = useRef(null);

  const openFile = async (file) => {
    setError('');
    setBusy('Reading photo…');
    try {
      const ph = await loadPhoto(file);
      setPhoto(ph);
      setBusy('Finding pieces…');
      await new Promise((r) => setTimeout(r, 30));
      setPieces(detectPieces(ph, sens));
    } catch (e) {
      setError(e?.message || String(e));
      setPhoto(null);
    } finally {
      setBusy('');
    }
  };

  const onFiles = (files) => {
    const list = Array.from(files || []).filter((f) => f.type.startsWith('image/'));
    if (!list.length) return;
    setQueue(list.slice(1));
    openFile(list[0]);
  };

  // Re-detect when sensitivity changes (debounced)
  useEffect(() => {
    if (!photo) return undefined;
    const t = setTimeout(() => {
      setBusy('Finding pieces…');
      setTimeout(() => {
        setPieces(detectPieces(photo, sens));
        setBusy('');
      }, 20);
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sens]);

  const selected = pieces.filter((p) => p.selected);

  const toPoint = (e) => {
    const svg = svgRef.current;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    return pt.matrixTransform(svg.getScreenCTM().inverse());
  };

  const onImageTap = (e) => {
    if (!tapMode || !photo) return;
    const { x, y } = toPoint(e);
    const pc = pickPiece(photo, x, y, sens, pieces.length ? Math.max(...pieces.map((p) => p.id)) + 1 : 0);
    if (pc) setPieces((ps) => [...ps, pc]);
    else setError("Couldn't pick a piece there. Try tapping the middle of a piece, or raise the sensitivity.");
  };

  const addToCollection = () => {
    const base = existing + added;
    const specs = selected.map((p, i) => ({
      id: `cut_${uid()}`,
      type: 'cut',
      name: `Cut ${base + i + 1}`,
      color: p.color,
      pts: normalize(p.outline),
      source: 'photo',
    }));
    onAdd(specs);
    setAdded((n) => n + specs.length);
    if (queue.length) {
      const [next, ...rest] = queue;
      setQueue(rest);
      openFile(next);
    } else {
      setPhoto(null);
      setPieces([]);
    }
  };

  if (!photo) {
    return (
      <div className="max-w-2xl mx-auto space-y-4">
        <div className="bg-white border border-stone-200 rounded p-5 space-y-3">
          <h2 className="font-serif text-lg">Import paper cuts</h2>
          <p className="text-sm text-stone-600">
            Photograph your cuts laid flat on a plain surface (your cutting mat is fine), with a little space between pieces. Each
            piece becomes its own shape in your collection, traced in its paper colour.
          </p>
          <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { onFiles(e.target.files); e.target.value = ''; }} />
          <button type="button" onClick={() => fileRef.current?.click()} className={`${btnDark} w-full py-3 text-sm`}>
            <ImagePlus className="w-4 h-4" /> Take or choose photos
          </button>
          {busy && <p className="text-xs text-stone-500">{busy}</p>}
          {error && <p className="text-xs text-red-700">{error}</p>}
          <ul className="text-xs text-stone-500 list-disc pl-4 space-y-1">
            <li>Shoot from straight above in even light; avoid strong shadows.</li>
            <li>Pieces cut off by the photo's edge are left out automatically.</li>
            <li>Pieces that touch and share a colour come out as one shape, so leave a gap.</li>
          </ul>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-[1fr_280px] gap-4">
      <div className="bg-white border border-stone-200 rounded p-2">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${photo.w} ${photo.h}`}
          className={`w-full h-auto max-h-[70dvh] ${tapMode ? 'cursor-crosshair' : ''}`}
          onClick={onImageTap}
          role="img"
          aria-label="Photo with detected pieces"
        >
          <image href={photo.dataUrl} width={photo.w} height={photo.h} opacity={0.55} />
          {pieces.map((p) => (
            <path
              key={p.id}
              d={`M${p.outline.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}Z`}
              fill={p.selected ? p.color : 'transparent'}
              fillOpacity={0.9}
              stroke={p.selected ? '#111' : '#c026d3'}
              strokeWidth={Math.max(1.5, photo.w / 400)}
              strokeDasharray={p.selected ? undefined : `${photo.w / 120} ${photo.w / 180}`}
              style={{ cursor: 'pointer' }}
              onClick={(e) => {
                if (tapMode) return;
                e.stopPropagation();
                setPieces((ps) => ps.map((x) => (x.id === p.id ? { ...x, selected: !x.selected } : x)));
              }}
            />
          ))}
        </svg>
      </div>
      <div className="space-y-3 text-xs">
        <div className="bg-white border border-stone-200 rounded p-3 space-y-3">
          <div className="font-serif text-base">{busy || `${selected.length} of ${pieces.length} pieces selected`}</div>
          <p className="text-stone-500">Tap a piece to include or leave it out. Dashed outlines are left out.</p>
          <div className="space-y-1">
            <div className="flex justify-between text-stone-600">
              <span>Sensitivity</span>
              <span className="font-mono">{sens}</span>
            </div>
            <input type="range" min={0} max={100} value={sens} onChange={(e) => setSens(Number(e.target.value))} className="w-full accent-stone-900" aria-label="Sensitivity" />
            <p className="text-stone-500">Raise it if pale pieces are missed or two colours merge; lower it if the background is picked up.</p>
          </div>
          <button type="button" onClick={() => setTapMode((v) => !v)} className={tapMode ? `${btnDark} w-full` : `${btnLight} w-full`}>
            <WandSparkles className="w-3.5 h-3.5" /> {tapMode ? 'Tap a missed piece on the photo… (tap here when done)' : 'Tap to add a missed piece'}
          </button>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className={btnLight} onClick={() => setPieces((ps) => ps.map((p) => ({ ...p, selected: true })))}>Select all</button>
            <button type="button" className={btnLight} onClick={() => setPieces((ps) => ps.map((p) => ({ ...p, selected: false })))}>Select none</button>
          </div>
          {error && <p className="text-red-700">{error}</p>}
          <button type="button" disabled={!selected.length || !!busy} onClick={addToCollection} className={`${btnDark} w-full py-2.5 text-sm`}>
            <Plus className="w-4 h-4" /> Add {selected.length} cut{selected.length === 1 ? '' : 's'} to collection
          </button>
          <button type="button" onClick={() => { setPhoto(null); setPieces([]); setQueue([]); }} className={`${btnLight} w-full`}>
            Cancel
          </button>
          {queue.length > 0 && <p className="text-stone-500">{queue.length} more photo{queue.length === 1 ? '' : 's'} after this one.</p>}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------
function CutCard({ cut, selected, onToggle, onTrash, actions }) {
  return (
    <div className={`bg-white border rounded p-2 flex flex-col gap-1.5 ${selected ? 'border-stone-900 ring-1 ring-stone-900' : 'border-stone-200'}`}>
      <button type="button" onClick={onToggle} className="h-28 md:h-32 bg-[#F2EFE8] rounded p-2" aria-pressed={!!selected} aria-label={`Select ${cut.name}`}>
        <span className="block w-full h-full" dangerouslySetInnerHTML={{ __html: cutSvg(cut) }} />
      </button>
      <div className="flex items-center justify-between gap-1 text-[11px]">
        <span className="truncate" title={cut.name}>{cut.name}</span>
        <span className="flex items-center shrink-0">
          {actions}
          {onTrash && (
            <button type="button" onClick={onTrash} className="p-1 text-stone-400 hover:text-red-700" aria-label={`Delete ${cut.name}`} title="Delete">
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </span>
      </div>
    </div>
  );
}

function CollectionView({ cuts, onTrash, onAdd, onImport, onEdit }) {
  const [filter, setFilter] = useState('all');
  const [sel, setSel] = useState(() => new Set());
  const [candidates, setCandidates] = useState([]);
  const [count, setCount] = useState(12);
  const shown = cuts.filter((r) => filter === 'all' || r.spec.source === filter);
  const pool = sel.size ? cuts.filter((r) => sel.has(r.id)) : cuts;

  const make = () => {
    const made = newShapes(pool.map((r) => ({ ...r.spec, id: r.id })), { count, seed: `${Date.now()}` });
    setCandidates(made.map((c) => ({ ...c, keep: true })));
  };

  if (!cuts.length) {
    return (
      <div className="max-w-xl mx-auto text-center py-16 space-y-3">
        <Scissors className="w-8 h-8 mx-auto text-stone-400" />
        <p className="font-serif text-lg">No cuts yet</p>
        <p className="text-sm text-stone-500">Import a photo of your paper cuts to start your collection.</p>
        <button type="button" onClick={onImport} className={`${btnDark} mx-auto`}>
          <Camera className="w-4 h-4" /> Import photos
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-4">
      <div className="bg-white border border-stone-200 rounded p-3 flex flex-wrap items-center gap-2 text-xs">
        <div className="flex border border-stone-300 rounded overflow-hidden">
          {[['all', 'All'], ['photo', 'From photos'], ['generated', 'Generated']].map(([id, label]) => (
            <button key={id} type="button" onClick={() => setFilter(id)} className={seg(filter === id)}>{label}</button>
          ))}
        </div>
        <span className="text-stone-500">{sel.size ? `${sel.size} selected` : 'Tap cuts to choose which ones to work with (none = all)'}</span>
        <span className="flex-1" />
        {sel.size > 0 && (
          <>
            <button type="button" className={btnLight} onClick={() => setSel(new Set())}>Clear selection</button>
            <button type="button" className={btnLight} onClick={() => { onTrash([...sel]); setSel(new Set()); }}>
              <Trash2 className="w-3.5 h-3.5" /> Delete {sel.size}
            </button>
          </>
        )}
      </div>

      <div className="bg-white border border-stone-200 rounded p-3 space-y-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <Shapes className="w-4 h-4" />
          <span className="font-medium">Make new shapes</span>
          <span className="text-stone-500">from {sel.size ? 'the selected cuts' : 'all cuts'}: blends, fused pairs, bites, slices and mirrored folds.</span>
          <span className="flex-1" />
          <select value={count} onChange={(e) => setCount(Number(e.target.value))} className="border border-stone-300 rounded px-2 py-1.5 bg-white" aria-label="How many new shapes">
            {[6, 12, 24, 48].map((n) => <option key={n} value={n}>{n} shapes</option>)}
          </select>
          <button type="button" className={btnDark} onClick={make} disabled={!pool.length}>
            <Sparkles className="w-3.5 h-3.5" /> Make
          </button>
        </div>
        {candidates.length > 0 && (
          <div className="space-y-2 pt-2 border-t border-stone-100">
            <p className="text-stone-500">Tap to un-keep the ones you don't want, then add the rest to your collection.</p>
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2">
              {candidates.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCandidates((cs) => cs.map((x) => (x.id === c.id ? { ...x, keep: !x.keep } : x)))}
                  className={`relative h-24 bg-[#F2EFE8] rounded p-1.5 border ${c.keep ? 'border-stone-900' : 'border-transparent opacity-40'}`}
                  title={c.name}
                  aria-pressed={c.keep}
                >
                  <span className="block w-full h-full" dangerouslySetInnerHTML={{ __html: cutSvg(c) }} />
                  {c.keep && <Check className="absolute top-1 right-1 w-3.5 h-3.5 text-stone-900" />}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                className={btnDark}
                disabled={!candidates.some((c) => c.keep)}
                onClick={() => {
                  onAdd(candidates.filter((c) => c.keep).map(({ keep, ...c }) => c)); // eslint-disable-line no-unused-vars
                  setCandidates([]);
                  setFilter('all');
                }}
              >
                <Plus className="w-3.5 h-3.5" /> Add {candidates.filter((c) => c.keep).length} to collection
              </button>
              <button type="button" className={btnLight} onClick={make}>Try again</button>
              <button type="button" className={btnLight} onClick={() => setCandidates([])}>Discard</button>
            </div>
          </div>
        )}
      </div>

      <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-7 gap-2 md:gap-3">
        {shown.map((r) => (
          <CutCard
            key={r.id}
            cut={r.spec}
            selected={sel.has(r.id)}
            onToggle={() => setSel((s) => { const n = new Set(s); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; })}
            onTrash={() => onTrash([r.id])}
            actions={
              <button type="button" onClick={() => onEdit(r)} className="p-1 text-stone-500 hover:text-stone-900" aria-label={`Edit ${r.spec.name}`} title="Edit">
                <Pencil className="w-3.5 h-3.5" />
              </button>
            }
          />
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------
function GenerateView({ cuts, palettes, profile, template, clearTemplate, designs, setDesigns, savedIds, onSave, onImport, onEdit }) {
  const [count, setCount] = useState(12);
  const [layout, setLayout] = useState('mix');
  const [background, setBackground] = useState('mix');
  const [colorMode, setColorMode] = useState(profile ? 'learned' : 'paper');
  const [maxPieces, setMaxPieces] = useState(4);
  const [useSel, setUseSel] = useState('all');
  const [inches, setInches] = useState(36);
  const [styleMode, setStyleMode] = useState(profile ? 'learned' : 'free');
  const [closeness, setCloseness] = useState(50);
  const [likeColors, setLikeColors] = useState('same');

  // Once there's something to learn from, default to it
  const hasProfile = !!profile;
  useEffect(() => {
    if (!hasProfile) return;
    setStyleMode('learned');
    setColorMode((c) => (c === 'paper' ? 'learned' : c));
  }, [hasProfile]);

  const pool = useSel === 'photo' ? cuts.filter((r) => r.spec.source === 'photo') : useSel === 'generated' ? cuts.filter((r) => r.spec.source === 'generated') : cuts;
  const pal = palettes.find((p) => p.id === colorMode);
  const poolCuts = pool.map((r) => ({ ...r.spec, id: r.id }));
  const learnedOn = styleMode === 'learned' && !!profile;

  const generate = () => {
    const seed = `${Date.now()}`;
    if (template) {
      const lp = palettes.find((p) => p.id === likeColors);
      setDesigns(variationsOf(template, poolCuts, {
        count, seed, closeness: closeness / 100,
        colors: lp ? Object.values(lp.roles) : likeColors,
      }));
      return;
    }
    setDesigns(composeDesigns(poolCuts, {
      count,
      layout,
      background,
      colors: colorMode === 'learned' ? (profile ? 'learned' : 'paper') : pal ? Object.values(pal.roles) : 'paper',
      piecesMin: 2,
      piecesMax: maxPieces,
      seed,
      style: learnedOn ? profile : null,
    }));
  };

  if (!cuts.length) {
    return (
      <div className="max-w-xl mx-auto text-center py-16 space-y-3">
        <p className="font-serif text-lg">Import some cuts first</p>
        <p className="text-sm text-stone-500">Designs are built from the cuts in your collection.</p>
        <button type="button" onClick={onImport} className={`${btnDark} mx-auto`}>
          <Camera className="w-4 h-4" /> Import photos
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-4">
      {template ? (
        <div className="bg-white border border-stone-900 rounded p-3 md:p-4 text-xs space-y-3">
          <div className="flex items-center gap-3">
            <div className="relative w-16 h-16 shrink-0 bg-[#F7F4EE] rounded">
              <div className="absolute inset-1" dangerouslySetInnerHTML={{ __html: designSvg(template) }} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="font-serif text-base">More like this</div>
              <p className="text-stone-500">Keeps this design's arrangement, sizes and background, and rebuilds each piece from a similar cut in your collection.</p>
            </div>
            <button type="button" className={btnLight} onClick={() => { clearTemplate(); setDesigns([]); }}>
              <ArrowLeft className="w-3.5 h-3.5" /> Back
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1">
              <div className="flex justify-between text-[10px] uppercase tracking-wider text-stone-500 font-semibold">
                <span>Shapes: new ↔ like the original</span>
                <span className="font-mono">{closeness}</span>
              </div>
              <input type="range" min={0} max={100} value={closeness} onChange={(e) => setCloseness(Number(e.target.value))} className="w-full accent-stone-900" aria-label="How close to the original shapes" />
            </div>
            <div className="space-y-1">
              <div className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">Colours</div>
              <select value={likeColors} onChange={(e) => setLikeColors(e.target.value)} className="border border-stone-300 rounded px-2 py-1.5 bg-white w-full" aria-label="Colours">
                <option value="same">Same as the original</option>
                <option value="paper">Paper colours (as cut)</option>
                {palettes.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            <div className="flex items-end gap-2">
              <select value={count} onChange={(e) => setCount(Number(e.target.value))} className="border border-stone-300 rounded px-2 py-2 bg-white" aria-label="How many designs">
                {[6, 12, 24, 48].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
              <button type="button" onClick={generate} disabled={!pool.length} className={`${btnDark} flex-1 py-2.5 text-sm`}>
                <Repeat className="w-4 h-4" /> Make variations
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-stone-200 rounded p-3 md:p-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="md:col-span-2 space-y-1">
            <div className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">Style</div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex border border-stone-300 rounded overflow-hidden w-fit">
                <button type="button" onClick={() => setStyleMode('learned')} disabled={!profile} className={`${seg(learnedOn)} disabled:opacity-40`}>
                  Learned from my work
                </button>
                <button type="button" onClick={() => setStyleMode('free')} className={seg(!learnedOn)}>Free</button>
              </div>
              <span className="text-stone-500">
                {profile
                  ? `${profile.references} reference${profile.references === 1 ? '' : 's'} + ${profile.saved} kept design${profile.saved === 1 ? '' : 's'}. ${learnedOn ? 'Layout, background, piece count, sizes, overlap, how each cut is turned, colours and favourite cuts follow your work.' : 'Ignoring your style.'}`
                  : 'Add your own designs under My work, or keep some designs (♥), and the generator will learn your style.'}
              </span>
            </div>
          </div>
          <Seg label={learnedOn ? 'Layout (Mix = as learned)' : 'Layout'} value={layout} set={setLayout} options={[['mix', 'Mix'], ['stack', 'Layered'], ['scatter', 'Scattered'], ['mirror', 'Mirrored']]} />
          <Seg label={learnedOn ? 'Background (Mix = as learned)' : 'Background'} value={background} set={setBackground} options={[['mix', 'Mix'], ['none', 'None'], ['square', 'Square'], ['rect', 'Rectangle'], ['circle', 'Circle']]} />
          <div className="space-y-1">
            <div className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">Colours</div>
            <select value={colorMode} onChange={(e) => setColorMode(e.target.value)} className="border border-stone-300 rounded px-2 py-1.5 bg-white w-full md:w-auto" aria-label="Colours">
              {profile && <option value="learned">My colour combinations (learned)</option>}
              <option value="paper">Paper colours (as cut)</option>
              {palettes.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <Seg label="Use cuts" value={useSel} set={setUseSel} options={[['all', `All (${cuts.length})`], ['photo', 'From photos'], ['generated', 'Generated']]} />
          <div className="space-y-1">
            <div className="flex justify-between text-[10px] uppercase tracking-wider text-stone-500 font-semibold">
              <span>Pieces per design (up to)</span>
              <span className="font-mono">{maxPieces}</span>
            </div>
            <input type="range" min={2} max={6} value={maxPieces} onChange={(e) => setMaxPieces(Number(e.target.value))} className="w-full accent-stone-900" aria-label="Pieces per design" />
          </div>
          <div className="flex items-end gap-2">
            <select value={count} onChange={(e) => setCount(Number(e.target.value))} className="border border-stone-300 rounded px-2 py-2 bg-white" aria-label="How many designs">
              {[6, 12, 24, 48].map((n) => <option key={n} value={n}>{n} designs</option>)}
            </select>
            <button type="button" onClick={generate} disabled={!pool.length} className={`${btnDark} flex-1 py-2.5 text-sm`}>
              <Sparkles className="w-4 h-4" /> Generate designs
            </button>
          </div>
        </div>
      )}

      {designs.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-stone-500">{designs.length} designs · ♥ keeps one in the Gallery and teaches the generator</span>
            <span className="flex-1" />
            <label className="flex items-center gap-1.5 text-stone-600">
              Download size
              <input type="number" min={6} max={240} value={inches} onChange={(e) => setInches(Math.max(6, Math.min(240, Number(e.target.value) || 36)))} className="w-16 border border-stone-300 rounded px-2 py-1 text-right" aria-label="Longest side in inches" />
              in
            </label>
            <button type="button" className={btnLight} onClick={() => onSave(designs.filter((d) => !savedIds.has(d.id)))}>
              <Heart className="w-3.5 h-3.5" /> Keep all
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2 md:gap-3">
            {designs.map((d, i) => (
              <DesignCard
                key={d.id}
                design={d}
                label={`#${i + 1}`}
                saved={savedIds.has(d.id)}
                onSave={() => onSave([d])}
                onEdit={() => onEdit(d)}
                onDownload={() => downloadText(`paper-cut-design-${i + 1}.svg`, designSvg(d, { longestIn: inches }))}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function Seg({ value, set, options, label }) {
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

function DesignCard({ design, label, saved, onSave, onDownload, onTrash, onEdit }) {
  return (
    <div className="bg-white border border-stone-200 rounded p-2 flex flex-col gap-1.5">
      <div className="relative aspect-square bg-[#F7F4EE] rounded">
        <div className="absolute inset-2" dangerouslySetInnerHTML={{ __html: designSvg(design) }} />
      </div>
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-stone-500 truncate">{label}</span>
        <span className="flex items-center">
          {onSave && (
            <button type="button" onClick={onSave} disabled={saved} className="p-1 text-rose-600 disabled:opacity-100" aria-label={saved ? 'Kept' : 'Keep this design'} title={saved ? 'Kept' : 'Keep'}>
              <Heart className={`w-3.5 h-3.5 ${saved ? 'fill-rose-600' : ''}`} />
            </button>
          )}
          {onEdit && (
            <button type="button" onClick={onEdit} className="p-1 text-stone-600" aria-label="Edit this design" title="Edit">
              <Pencil className="w-3.5 h-3.5" />
            </button>
          )}
          <button type="button" onClick={onDownload} className="p-1 text-stone-600" aria-label="Download SVG" title="Download SVG">
            <Download className="w-3.5 h-3.5" />
          </button>
          {onTrash && (
            <button type="button" onClick={onTrash} className="p-1 text-stone-400 hover:text-red-700" aria-label="Delete design" title="Delete">
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------
// Small JPEG preview of a reference photo (kept so you can recognise it later)
function makeThumb(dataUrl, max = 240) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s);
      c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/jpeg', 0.7));
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

const BG_LABEL = { none: 'None', square: 'Square', rect: 'Rectangle', circle: 'Circle', mix: 'Mix' };
const LAYOUT_LABEL = { stack: 'Layered', scatter: 'Scattered', mirror: 'Mirrored' };

function Bars({ data, labels }) {
  const total = Object.values(data).reduce((a, b) => a + b, 0) || 1;
  return (
    <div className="space-y-1">
      {Object.entries(data).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
        <div key={k} className="flex items-center gap-2">
          <span className="w-20 shrink-0 text-stone-600">{labels[k] || k}</span>
          <span className="flex-1 h-2 bg-stone-100 rounded overflow-hidden">
            <span className="block h-full bg-stone-800" style={{ width: `${Math.round((v / total) * 100)}%` }} />
          </span>
          <span className="w-9 text-right font-mono text-stone-500">{Math.round((v / total) * 100)}%</span>
        </div>
      ))}
    </div>
  );
}

function StyleSummary({ profile }) {
  if (!profile) {
    return (
      <div className="bg-white border border-stone-200 rounded p-4 text-xs text-stone-600 space-y-1">
        <div className="flex items-center gap-2 font-serif text-base text-stone-900"><Brain className="w-4 h-4" /> Your style</div>
        <p>Nothing to learn from yet. Add images of your own finished pieces below, and keep (♥) designs you like when generating. The generator will copy what they have in common.</p>
      </div>
    );
  }
  const favCuts = Object.keys(profile.cutWeights).length;
  return (
    <div className="bg-white border border-stone-200 rounded p-4 text-xs space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Brain className="w-4 h-4" />
        <span className="font-serif text-base">Your style so far</span>
        <span className="text-stone-500">
          from {profile.references} reference{profile.references === 1 ? '' : 's'} and {profile.saved} kept design{profile.saved === 1 ? '' : 's'} (references count double, favourites too)
        </span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="space-y-1.5">
          <div className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">Layout</div>
          <Bars data={profile.layouts} labels={LAYOUT_LABEL} />
        </div>
        <div className="space-y-1.5">
          <div className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">Background</div>
          <Bars data={profile.backgrounds} labels={BG_LABEL} />
        </div>
        <div className="space-y-1.5">
          <div className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">Pieces, overlap &amp; orientation</div>
          <p className="text-stone-700">
            Usually {profile.typicalPieces ? (profile.typicalPieces[0] === profile.typicalPieces[1] ? profile.typicalPieces[0] : `${profile.typicalPieces[0]}–${profile.typicalPieces[1]}`) : '—'} pieces
            {profile.overlap != null ? `, overlapping ${profile.overlap > 0.6 ? 'heavily' : profile.overlap > 0.3 ? 'a fair amount' : 'a little'}` : ''}
            {profile.accent != null && profile.accent > 0.4 ? ', often with a small accent piece' : ''}.
          </p>
          {(profile.uprightShare != null || profile.edgeOffsetDeg != null) && (
            <p className="text-stone-700">
              {profile.uprightShare != null &&
                (profile.uprightShare >= 0.7
                  ? 'Main pieces stand upright'
                  : profile.uprightShare >= 0.4
                  ? 'Main pieces are a mix of upright and turned'
                  : 'Main pieces are usually turned or lying down')}
              {profile.uprightShare != null && profile.edgeOffsetDeg != null ? '; ' : ''}
              {profile.edgeOffsetDeg != null &&
                (profile.edgeOffsetDeg <= 2
                  ? 'straight edges kept square to the frame'
                  : profile.edgeOffsetDeg <= 8
                  ? `straight edges slightly off square (about ${profile.edgeOffsetDeg}°)`
                  : `straight edges set at an angle (about ${profile.edgeOffsetDeg}°)`)}
              . New designs turn each cut to match.
            </p>
          )}
          {favCuts > 0 && <p className="text-stone-500">{favCuts} cut{favCuts === 1 ? ' is' : 's are'} favoured because you keep designs that use them.</p>}
        </div>
        <div className="space-y-1.5">
          <div className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">Colours you use</div>
          <div className="flex flex-wrap gap-1">
            {profile.palette.map((c) => <span key={c} title={c} className="w-6 h-6 rounded border border-black/10" style={{ background: c }} />)}
          </div>
          <p className="text-stone-500">{profile.distinctColorSets} colour combination{profile.distinctColorSets === 1 ? '' : 's'} learned.</p>
        </div>
      </div>
    </div>
  );
}

function ReferencesView({ references, profile, cutCount, onAdd, onTrash, onMoreLike }) {
  const [queue, setQueue] = useState([]);
  const [photo, setPhoto] = useState(null);
  const [pieces, setPieces] = useState([]);
  const [bg, setBg] = useState({ shape: 'none', color: null, removeId: null });
  const [sens, setSens] = useState(50);
  const [alsoCuts, setAlsoCuts] = useState(true);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const fileRef = useRef(null);
  const fileName = useRef('');

  const analyse = (ph, s) => {
    const ps = detectPieces(ph, s, { bgFromBorder: true });
    const guess = guessBackground(ph, ps, backgroundInfo(ph));
    setBg(guess);
    setPieces(ps.map((p) => ({ ...p, selected: p.id !== guess.removeId })));
  };

  const openFile = async (file) => {
    setError('');
    setBusy('Reading image…');
    try {
      const ph = await loadPhoto(file);
      fileName.current = file.name.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').trim();
      setName(fileName.current || `Reference ${references.length + 1}`);
      setPhoto(ph);
      setBusy('Finding pieces…');
      await new Promise((r) => setTimeout(r, 30));
      analyse(ph, sens);
    } catch (e) {
      setError(e?.message || String(e));
      setPhoto(null);
    } finally {
      setBusy('');
    }
  };

  useEffect(() => {
    if (!photo) return undefined;
    const t = setTimeout(() => analyse(photo, sens), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sens]);

  const onFiles = (files) => {
    const list = Array.from(files || []).filter((f) => f.type.startsWith('image/'));
    if (!list.length) return;
    setQueue(list.slice(1));
    openFile(list[0]);
  };

  const selected = pieces.filter((p) => p.selected);

  const save = async () => {
    setBusy('Saving…');
    const thumb = await makeThumb(photo.dataUrl);
    const ref = makeReference(photo, selected, bg, name.trim() || `Reference ${references.length + 1}`, thumb);
    const specs = [];
    if (ref) specs.push(ref);
    if (alsoCuts) {
      selected.forEach((p, i) => {
        specs.push({ id: `cut_${uid()}`, type: 'cut', name: `${ref?.name || 'Reference'} ${i + 1}`, color: p.color, pts: normalize(p.outline), source: 'photo', fromReference: ref?.id });
      });
    }
    onAdd(specs);
    setBusy('');
    if (queue.length) {
      const [next, ...rest] = queue;
      setQueue(rest);
      openFile(next);
    } else {
      setPhoto(null);
      setPieces([]);
    }
  };

  if (photo) {
    return (
      <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-[1fr_300px] gap-4">
        <div className="bg-white border border-stone-200 rounded p-2">
          <svg viewBox={`0 0 ${photo.w} ${photo.h}`} className="w-full h-auto max-h-[70dvh]" role="img" aria-label="Your design with detected pieces">
            <image href={photo.dataUrl} width={photo.w} height={photo.h} opacity={0.5} />
            {pieces.map((p) => (
              <path
                key={p.id}
                d={`M${p.outline.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}Z`}
                fill={p.selected ? p.color : 'transparent'}
                fillOpacity={0.9}
                stroke={p.selected ? '#111' : '#c026d3'}
                strokeWidth={Math.max(1.5, photo.w / 400)}
                strokeDasharray={p.selected ? undefined : `${photo.w / 120} ${photo.w / 180}`}
                style={{ cursor: 'pointer' }}
                onClick={() => setPieces((ps) => ps.map((x) => (x.id === p.id ? { ...x, selected: !x.selected } : x)))}
              />
            ))}
          </svg>
        </div>
        <div className="space-y-3 text-xs">
          <div className="bg-white border border-stone-200 rounded p-3 space-y-3">
            <div className="font-serif text-base">{busy || `${selected.length} piece${selected.length === 1 ? '' : 's'} found`}</div>
            <p className="text-stone-500">Each colour area is one piece. Tap to leave out anything that isn't part of the design (a shadow, a signature).</p>
            <label className="block space-y-1">
              <span className="text-stone-600">Name</span>
              <input value={name} onChange={(e) => setName(e.target.value)} className="w-full border border-stone-300 rounded px-2 py-1.5" />
            </label>
            <div className="space-y-1">
              <span className="text-stone-600">Background</span>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={bg.shape}
                  onChange={(e) => {
                    const shape = e.target.value;
                    setBg((b) => ({ ...b, shape, color: shape === 'none' ? null : b.color || '#F3EEE4' }));
                  }}
                  className="border border-stone-300 rounded px-2 py-1.5 bg-white"
                  aria-label="Background shape"
                >
                  {['none', 'square', 'rect', 'circle'].map((s) => <option key={s} value={s}>{BG_LABEL[s]}</option>)}
                </select>
                {bg.shape !== 'none' && (
                  <input type="color" value={bg.color || '#F3EEE4'} onChange={(e) => setBg((b) => ({ ...b, color: e.target.value }))} className="w-10 h-8 border border-stone-300 rounded" aria-label="Background colour" />
                )}
              </div>
            </div>
            <div className="space-y-1">
              <div className="flex justify-between text-stone-600"><span>Sensitivity</span><span className="font-mono">{sens}</span></div>
              <input type="range" min={0} max={100} value={sens} onChange={(e) => setSens(Number(e.target.value))} className="w-full accent-stone-900" aria-label="Sensitivity" />
            </div>
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={alsoCuts} onChange={(e) => setAlsoCuts(e.target.checked)} className="mt-0.5" />
              <span>Also add its pieces to my cuts, so new designs can use these shapes</span>
            </label>
            {error && <p className="text-red-700">{error}</p>}
            <button type="button" disabled={!selected.length || !!busy} onClick={save} className={`${btnDark} w-full py-2.5 text-sm`}>
              <Brain className="w-4 h-4" /> Learn from this design
            </button>
            <button type="button" onClick={() => { setPhoto(null); setPieces([]); setQueue([]); }} className={`${btnLight} w-full`}>Cancel</button>
            {queue.length > 0 && <p className="text-stone-500">{queue.length} more image{queue.length === 1 ? '' : 's'} after this one.</p>}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-4">
      <StyleSummary profile={profile} />
      <div className="bg-white border border-stone-200 rounded p-4 space-y-3 text-xs">
        <div className="font-serif text-base">Add your own designs</div>
        <p className="text-stone-600 text-sm">
          Upload images of finished paper-cut pieces you've made (photos or digital files). The generator measures how you
          build them (layering, sizes, backgrounds, colours) and makes new designs the same way.
        </p>
        <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { onFiles(e.target.files); e.target.value = ''; }} />
        <button type="button" onClick={() => fileRef.current?.click()} className={`${btnDark} w-full sm:w-auto`}>
          <ImagePlus className="w-4 h-4" /> Upload my designs
        </button>
        {busy && <p className="text-stone-500">{busy}</p>}
        {error && <p className="text-red-700">{error}</p>}
        <p className="text-stone-500">Clean images work best: a plain background and flat colour pieces.</p>
      </div>

      {references.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2 md:gap-3">
          {references.map((r) => (
            <div key={r.id} className="bg-white border border-stone-200 rounded p-2 flex flex-col gap-1.5">
              <div className="grid grid-cols-2 gap-1">
                <div className="relative aspect-square bg-[#F7F4EE] rounded overflow-hidden">
                  {r.spec.thumb ? <img src={r.spec.thumb} alt="" className="absolute inset-0 w-full h-full object-contain" /> : null}
                </div>
                <div className="relative aspect-square bg-[#F7F4EE] rounded" title="As the generator sees it">
                  <div className="absolute inset-1" dangerouslySetInnerHTML={{ __html: designSvg(r.spec) }} />
                </div>
              </div>
              <div className="text-[11px] truncate" title={r.spec.name}>{r.spec.name}</div>
              <div className="flex items-center justify-between gap-1 text-[11px]">
                <button type="button" onClick={() => onMoreLike(r.spec)} disabled={!cutCount} className="px-2 py-1 rounded border border-stone-300 hover:bg-stone-100 flex items-center gap-1 disabled:opacity-40" title={cutCount ? 'More like this' : 'Import cuts first'}>
                  <Repeat className="w-3 h-3" /> More like this
                </button>
                <button type="button" onClick={() => onTrash(r.id)} className="p-1 text-stone-400 hover:text-red-700" aria-label={`Delete ${r.spec.name}`} title="Delete">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
