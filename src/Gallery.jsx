// One gallery for both generators: quilt patterns and kept paper-cut designs.
import React, { useEffect, useMemo, useState } from 'react';
import { Box, Download, Grid, Pencil, Repeat, Scissors, Star, Trash2, X } from 'lucide-react';
import { isoSvg } from './iso/render.js';
import { designSvg } from './cuts/compose.js';
import { downloadText } from './download.js';

const seg = (on) => `px-3 py-1.5 text-xs ${on ? 'bg-stone-900 text-white' : 'bg-white text-stone-700 hover:bg-stone-100'}`;

export default function Gallery({
  quilts, cutDesigns, isoDesigns = [], onOpenQuilt, onFavQuilt, onTrashQuilt, onFavCut, onTrashCut, onRestoreCut,
  onOpenIso, onFavIso, onTrashIso, onRestoreIso, onMoreLike, onEditCut, onGoQuilt, onGoCuts, onGoIso,
}) {
  const [kind, setKind] = useState('all');
  const [favOnly, setFavOnly] = useState(false);
  const [open, setOpen] = useState(null); // paper-cut detail
  const [undo, setUndo] = useState(null);
  const [inches, setInches] = useState(36);

  useEffect(() => {
    if (!undo) return undefined;
    const t = setTimeout(() => setUndo(null), 7000);
    return () => clearTimeout(t);
  }, [undo]);

  const items = useMemo(() => {
    const q = quilts.map((r) => ({ kind: 'quilt', id: r.id, rec: r, fav: !!r.favorite, at: r.spec.createdAt || r.updatedAt || 0 }));
    const c = cutDesigns.map((r) => ({ kind: 'cut', id: r.id, rec: r, fav: !!r.favorite, at: r.spec.createdAt || r.updatedAt || 0 }));
    const s = isoDesigns.map((r) => ({ kind: 'iso', id: r.id, rec: r, fav: !!r.favorite, at: r.spec.createdAt || r.updatedAt || 0 }));
    return [...q, ...c, ...s]
      .filter((x) => kind === 'all' || x.kind === kind)
      .filter((x) => !favOnly || x.fav)
      .sort((a, b) => b.at - a.at);
  }, [quilts, cutDesigns, isoDesigns, kind, favOnly]);

  const trashCut = (id) => {
    const removed = onTrashCut(id);
    if (removed?.length) setUndo({ removed, kind: 'cut' });
    setOpen(null);
  };
  const trashIso = (id) => {
    const removed = onTrashIso(id);
    if (removed?.length) setUndo({ removed, kind: 'iso' });
  };
  const total = quilts.length + cutDesigns.length + isoDesigns.length;
  const empty = !total;
  const thumb = (x) => (x.kind === 'quilt' ? x.rec.thumbSvg : x.kind === 'cut' ? designSvg(x.rec.spec) : isoSvg(x.rec.spec));
  const openItem = (x) => (x.kind === 'quilt' ? onOpenQuilt(x.rec) : x.kind === 'cut' ? setOpen(x.rec) : onOpenIso(x.rec));

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="shrink-0 px-3 md:px-4 py-2.5 border-b border-stone-300 bg-[#FAF8F4] flex flex-wrap items-center gap-2 md:gap-3 text-xs">
        <div className="flex flex-wrap border border-stone-300 rounded overflow-hidden">
          {[
            ['all', `All ${total}`],
            ['quilt', `Quilt ${quilts.length}`],
            ['cut', `Paper cuts ${cutDesigns.length}`],
            ['iso', `Isometric ${isoDesigns.length}`],
          ].map(([id, label]) => (
            <button key={id} type="button" onClick={() => setKind(id)} className={seg(kind === id)}>{label}</button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setFavOnly((v) => !v)}
          className={`px-3 py-1.5 rounded border flex items-center gap-1.5 ${favOnly ? 'bg-amber-50 border-amber-400 text-amber-800' : 'bg-white border-stone-300 text-stone-700'}`}
          aria-pressed={favOnly}
        >
          <Star className={`w-3.5 h-3.5 ${favOnly ? 'fill-amber-500 text-amber-600' : ''}`} /> Favourites
        </button>
        <span className="ml-auto font-mono text-stone-500">{items.length} shown</span>
      </div>

      <div className="flex-1 overflow-y-auto p-3 md:p-4">
        {empty ? (
          <div className="max-w-md mx-auto text-center py-16 space-y-3 text-stone-600">
            <p className="font-serif text-lg text-stone-900">Nothing here yet</p>
            <p className="text-sm">Quilt patterns you generate, and paper-cut and isometric designs you keep (♥), all collect here.</p>
            <div className="flex flex-wrap justify-center gap-2">
              <button type="button" onClick={onGoQuilt} className="px-3 py-2 rounded border border-stone-300 bg-white text-xs flex items-center gap-1.5"><Grid className="w-3.5 h-3.5" /> Quilt generator</button>
              <button type="button" onClick={onGoCuts} className="px-3 py-2 rounded border border-stone-300 bg-white text-xs flex items-center gap-1.5"><Scissors className="w-3.5 h-3.5" /> Paper cuts</button>
              <button type="button" onClick={onGoIso} className="px-3 py-2 rounded border border-stone-300 bg-white text-xs flex items-center gap-1.5"><Box className="w-3.5 h-3.5" /> Isometric</button>
            </div>
          </div>
        ) : items.length === 0 ? (
          <p className="text-center py-16 text-stone-500 font-serif">No designs match these filters.</p>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3 md:gap-4 content-start">
            {items.map((x) => (
              <div
                key={x.id}
                onClick={() => openItem(x)}
                className="cursor-pointer bg-white border border-stone-200 hover:border-stone-500 rounded p-2.5 flex flex-col gap-2"
              >
                <div className="relative aspect-square bg-[#F2EFE8] rounded">
                  <div
                    className="absolute inset-2 flex items-center justify-center [&>svg]:max-w-full [&>svg]:max-h-full [&>svg]:w-auto [&>svg]:h-full"
                    dangerouslySetInnerHTML={{ __html: thumb(x) }}
                  />
                  <span className="absolute top-1.5 left-1.5 text-[10px] px-1.5 py-0.5 rounded bg-white/90 border border-stone-200 flex items-center gap-1 text-stone-600">
                    {x.kind === 'quilt' ? <Grid className="w-3 h-3" /> : x.kind === 'cut' ? <Scissors className="w-3 h-3" /> : <Box className="w-3 h-3" />}
                    {x.kind === 'quilt' ? 'Quilt' : x.kind === 'cut' ? 'Paper cut' : 'Isometric'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-1 text-[11px]">
                  <span className="min-w-0 truncate">
                    {x.kind === 'quilt' ? (
                      <><span className="font-mono text-stone-500">No. {x.rec.spec.catalogNo}</span> <span className="font-medium">{x.rec.spec.name}</span></>
                    ) : x.kind === 'cut' ? (
                      <span className="text-stone-600">{x.rec.spec.from ? 'Variation' : x.rec.spec.learned ? 'Your style' : 'Design'} · {new Date(x.at).toLocaleDateString()}</span>
                    ) : (
                      <span className="text-stone-600">{x.rec.spec.blocks?.length || 0} blocks · {new Date(x.at).toLocaleDateString()}</span>
                    )}
                  </span>
                  <span className="flex items-center shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (x.kind === 'quilt') onFavQuilt(x.id);
                        else if (x.kind === 'cut') onFavCut(x.id, !x.fav);
                        else onFavIso(x.id, !x.fav);
                      }}
                      className="p-1 text-amber-600"
                      aria-label={x.fav ? 'Remove from favourites' : 'Add to favourites'}
                      title={x.fav ? 'Remove from favourites' : 'Add to favourites'}
                    >
                      <Star className={`w-3.5 h-3.5 ${x.fav ? 'fill-amber-500' : ''}`} />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (x.kind === 'quilt') onTrashQuilt(x.rec);
                        else if (x.kind === 'cut') trashCut(x.id);
                        else trashIso(x.id);
                      }}
                      className="p-1 text-stone-400 hover:text-red-700"
                      aria-label="Delete this design"
                      title="Delete"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {open && (
        <div className="fixed inset-0 z-[60] flex items-end md:items-center justify-center">
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(null)} aria-hidden="true" />
          <div role="dialog" aria-modal="true" aria-label="Paper-cut design" className="relative w-full md:w-[520px] max-h-[92dvh] overflow-y-auto bg-[#FAF8F4] rounded-t-2xl md:rounded-xl shadow-2xl p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-serif text-lg">Paper-cut design</span>
              <button type="button" onClick={() => setOpen(null)} className="p-1.5 rounded hover:bg-stone-200" aria-label="Close"><X className="w-4 h-4" /></button>
            </div>
            <div className="relative aspect-square bg-[#F2EFE8] rounded">
              <div className="absolute inset-3" dangerouslySetInnerHTML={{ __html: designSvg(open.spec) }} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => { onMoreLike(open.spec); setOpen(null); }} className="px-3 py-2 rounded bg-stone-900 text-white flex items-center gap-1.5">
                <Repeat className="w-3.5 h-3.5" /> More like this
              </button>
              {onEditCut && (
                <button type="button" onClick={() => { onEditCut(open); setOpen(null); }} className="px-3 py-2 rounded border border-stone-300 bg-white flex items-center gap-1.5">
                  <Pencil className="w-3.5 h-3.5" /> Edit
                </button>
              )}
              <label className="flex items-center gap-1.5 text-stone-600">
                <input type="number" min={6} max={240} value={inches} onChange={(e) => setInches(Math.max(6, Math.min(240, Number(e.target.value) || 36)))} className="w-16 border border-stone-300 rounded px-2 py-1.5 text-right" aria-label="Longest side in inches" />
                in
              </label>
              <button type="button" onClick={() => downloadText(`paper-cut-design.svg`, designSvg(open.spec, { longestIn: inches }))} className="px-3 py-2 rounded border border-stone-300 bg-white flex items-center gap-1.5">
                <Download className="w-3.5 h-3.5" /> Download SVG
              </button>
              <span className="flex-1" />
              <button type="button" onClick={() => trashCut(open.id)} className="px-3 py-2 rounded border border-stone-300 bg-white text-red-700 flex items-center gap-1.5">
                <Trash2 className="w-3.5 h-3.5" /> Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {undo && (
        <div role="status" className="fixed z-50 left-1/2 -translate-x-1/2 bottom-[calc(1.5rem+env(safe-area-inset-bottom))] bg-stone-900 text-white text-sm rounded-lg shadow-lg pl-4 pr-1 py-1 flex items-center gap-3">
          <span>Design deleted</span>
          <button type="button" onClick={() => { (undo.kind === 'iso' ? onRestoreIso : onRestoreCut)(undo.removed); setUndo(null); }} className="px-3 py-1.5 rounded font-semibold text-amber-300 hover:bg-white/10">Undo</button>
        </div>
      )}
    </div>
  );
}
