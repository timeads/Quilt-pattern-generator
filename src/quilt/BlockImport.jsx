// Upload a quilt image → read it as a repeating block, or as a one-off whole-quilt composition
// → add it to the quilt maker (blocks) or to the references the Reference style works from.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ImagePlus, LayoutTemplate, Minus, Plus, Repeat, Scan, Sparkles, X } from 'lucide-react';
import { UNITS, transformUnitPoint } from './units.js';
import { loadImage, quantize, autoRegion, snapRegion, makeMasks, fitBlock, bestGrid, paletteFrom, blockSvg, roleMap, decompose, treeSvg, neighbourPattern } from './analyze.js';

const MASKS = makeMasks(UNITS, transformUnitPoint);
const btn = 'px-3 py-2 rounded-xl border-2 font-semibold text-xs flex items-center justify-center gap-1.5';
const btnLight = `${btn} bg-white text-stone-800 border-stone-300 hover:bg-stone-100 disabled:opacity-40`;

export default function BlockImport({ onAdd, onClose, initialKind = null }) {
  const [img, setImg] = useState(null);
  const [q, setQ] = useState(null);
  const [region, setRegion] = useState(null);
  const [n, setN] = useState(null);
  const [autoN, setAutoN] = useState(null);
  const [name, setName] = useState('');
  const [addPal, setAddPal] = useState(true);
  const [snap, setSnap] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [over, setOver] = useState(false);
  const [blocks, setBlocks] = useState(null); // separate blocks found on a sampler sheet
  const [bi, setBi] = useState(0);
  const [kind, setKind] = useState('block'); // 'block' (repeating) | 'layout' (one-off whole quilt)
  const [detail, setDetail] = useState(30);
  const [nb, setNb] = useState(null); // how neighbouring blocks relate (turned, recoloured)
  const [useTurn, setUseTurn] = useState(true);
  const [useVary, setUseVary] = useState(true);
  const fileRef = useRef(null);
  const svgRef = useRef(null);
  const drag = useRef(null);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const analyse = (qq, reg) => {
    const best = bestGrid(qq, reg, MASKS);
    setRegion(reg);
    setAutoN(best.n);
    setN(best.n);
    setNb(neighbourPattern(qq, reg));
    return best;
  };
  const wholeQuilt = (qq) => {
    const f = autoRegion(qq);
    return f.trimmed || { x: 0, y: 0, w: qq.w, h: qq.h };
  };
  const switchKind = (k, qq = q) => {
    setKind(k);
    if (!qq) return;
    if (k === 'layout') setRegion(wholeQuilt(qq));
    else {
      const f = autoRegion(qq);
      setBlocks(f.blocks || null);
      setBi(0);
      analyse(qq, f);
    }
  };

  const open = async (file) => {
    if (!file) return;
    setError('');
    setBusy(true);
    try {
      const im = await loadImage(file);
      const qq = quantize(im);
      setImg(im);
      setQ(qq);
      setName(file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').slice(0, 40) || 'Imported block');
      const found = autoRegion(qq);
      setBlocks(found.blocks || null);
      setBi(0);
      const best = analyse(qq, found);
      // a clean repeat or a sheet of blocks reads as blocks; anything else as a whole quilt
      const k = initialKind || (found.blocks || (found.repeats && best.fit >= 0.88) ? 'block' : 'layout');
      setKind(k);
      if (k === 'layout') setRegion(wholeQuilt(qq));
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setBusy(false);
    }
  };

  const result = useMemo(() => (kind === 'block' && q && region && n ? fitBlock(q, region, n, MASKS) : null), [kind, q, region, n]);
  const layout = useMemo(() => (kind === 'layout' && q && region ? decompose(q, region, detail / 100) : null), [kind, q, region, detail]);
  const palette = useMemo(() => (q ? paletteFrom(q) : null), [q]);
  const foundRoles = useMemo(() => (q ? new Set(roleMap(q.colors)) : new Set()), [q]);

  // ---- crop box: drag inside to move, drag a corner to resize
  const toImg = (e) => {
    const svg = svgRef.current;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    return [p.x, p.y];
  };
  const begin = (e, kind) => {
    e.stopPropagation();
    e.preventDefault();
    svgRef.current.setPointerCapture?.(e.pointerId);
    drag.current = { kind, start: toImg(e), box: { ...region } };
  };
  const move = (e) => {
    const d = drag.current;
    if (!d) return;
    const [x, y] = toImg(e);
    const dx = x - d.start[0], dy = y - d.start[1];
    const b = d.box;
    const clampBox = (nb) => {
      const w = Math.max(8, Math.min(img.w, nb.w)), h = Math.max(8, Math.min(img.h, nb.h));
      return { x: Math.max(0, Math.min(img.w - w, nb.x)), y: Math.max(0, Math.min(img.h - h, nb.y)), w, h };
    };
    let nb;
    if (d.kind === 'move') nb = { ...b, x: b.x + dx, y: b.y + dy };
    else {
      const left = d.kind.includes('w'), top = d.kind.includes('n');
      const x0 = left ? Math.min(b.x + b.w - 8, b.x + dx) : b.x;
      const y0 = top ? Math.min(b.y + b.h - 8, b.y + dy) : b.y;
      const x1 = left ? b.x + b.w : Math.max(b.x + 8, b.x + b.w + dx);
      const y1 = top ? b.y + b.h : Math.max(b.y + 8, b.y + b.h + dy);
      nb = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }
    d.moved = true;
    setRegion(clampBox(nb));
  };
  const end = () => {
    const d = drag.current;
    drag.current = null;
    if (!d?.moved) return;
    const r = { x: Math.round(region.x), y: Math.round(region.y), w: Math.round(region.w), h: Math.round(region.h) };
    if (kind === 'layout') setRegion(r);
    else analyse(q, snap ? snapRegion(q, r) : r);
  };

  const fit = result?.fit ?? 0;
  const add = () => {
    const base = { name: name.trim() || (kind === 'layout' ? 'Reference quilt' : 'Imported block'), palette: addPal ? palette : null, image: img.thumb };
    if (kind === 'layout') {
      if (!layout) return;
      onAdd({ ...base, kind: 'layout', tree: layout.tree, roles: roleMap(q.colors), pieces: layout.pieces, aspect: layout.aspect });
      return;
    }
    if (!result) return;
    onAdd({
      ...base,
      kind: 'block',
      block: result.block,
      setting: nb && useTurn && nb.setting !== 'straight' ? nb.setting : null,
      colourVary: !!(nb && useVary && nb.colourVary),
    });
  };
  const fills = q ? q.colors.map((c) => c.hex) : [];
  const hs = img ? Math.max(img.w, img.h) * 0.022 : 4;

  return (
    <div className="fixed inset-0 z-[60] flex items-end md:items-center justify-center">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} aria-hidden="true" />
      <div role="dialog" aria-modal="true" aria-label="Add a reference from an image" className="relative w-full md:w-[920px] max-h-[94dvh] overflow-y-auto bg-white border-2 border-stone-900 rounded-t-3xl md:rounded-3xl shadow-chunky-lg p-4 md:p-6 pb-[calc(1rem+env(safe-area-inset-bottom))] text-sm space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display font-extrabold text-2xl tracking-tight">Add a reference from an image</h2>
            <p className="text-stone-500 text-xs mt-0.5">A photo of a quilt, a single block, or a page of block drawings. Repeating blocks join your blocks; one-off quilts are read as a whole composition you can rebuild or vary.</p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-xl hover:bg-stone-100" aria-label="Close"><X className="w-5 h-5" /></button>
        </div>

        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => { open(e.target.files?.[0]); e.target.value = ''; }} aria-label="Upload a quilt or block image" />

        {!img ? (
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); open(e.dataTransfer.files?.[0]); }}
            className={`w-full rounded-2xl border-2 border-dashed ${over ? 'border-stone-900 bg-teal-soft' : 'border-stone-300 bg-stone-50'} py-14 flex flex-col items-center gap-3`}
          >
            <ImagePlus className="w-8 h-8 text-stone-500" />
            <span className="btn-cta px-5 py-2.5 text-base">{busy ? 'Reading the image…' : 'Upload an image'}</span>
            <span className="text-xs text-stone-500">or drop one here · JPG, PNG, WebP or AVIF</span>
          </button>
        ) : (
          <div className="grid md:grid-cols-[1fr_300px] gap-4 md:gap-6">
            <div className="space-y-2">
              <div className="flex rounded-xl bg-stone-100 p-1 w-fit" role="radiogroup" aria-label="What this image is">
                {[['block', 'Repeating block', Repeat], ['layout', 'Whole quilt (one-off)', LayoutTemplate]].map(([k, label, Icon]) => (
                  <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => switchKind(k)} className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${kind === k ? 'bg-stone-900 text-white' : 'text-stone-700'}`}>
                    <Icon className="w-4 h-4" /> {label}
                  </button>
                ))}
              </div>
              {kind === 'block' && <div className="flex flex-wrap items-center gap-1.5">
                <button type="button" className={btnLight} onClick={() => { const f = autoRegion(q); setBlocks(f.blocks || null); setBi(0); analyse(q, f); }}><Scan className="w-4 h-4" /> {blocks ? 'Find blocks' : 'Find the repeat'}</button>
                <button type="button" className={btnLight} onClick={() => analyse(q, { x: 0, y: 0, w: img.w, h: img.h })}>Whole image</button>
                <button type="button" className={btnLight} onClick={() => fileRef.current?.click()}><ImagePlus className="w-4 h-4" /> Another image</button>
                {blocks && (
                  <span className="flex items-center gap-1 ml-auto">
                    <button type="button" className={btnLight} onClick={() => { const k = (bi - 1 + blocks.length) % blocks.length; setBi(k); analyse(q, snapRegion(q, blocks[k])); }} aria-label="Previous block"><ChevronLeft className="w-4 h-4" /></button>
                    <span className="text-xs font-semibold whitespace-nowrap">Block {bi + 1} of {blocks.length}</span>
                    <button type="button" className={btnLight} onClick={() => { const k = (bi + 1) % blocks.length; setBi(k); analyse(q, snapRegion(q, blocks[k])); }} aria-label="Next block"><ChevronRight className="w-4 h-4" /></button>
                  </span>
                )}
              </div>}
              {kind === 'layout' && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button type="button" className={btnLight} onClick={() => setRegion(wholeQuilt(q))}><Scan className="w-4 h-4" /> Fit to the quilt</button>
                  <button type="button" className={btnLight} onClick={() => setRegion({ x: 0, y: 0, w: img.w, h: img.h })}>Whole image</button>
                  <button type="button" className={btnLight} onClick={() => fileRef.current?.click()}><ImagePlus className="w-4 h-4" /> Another image</button>
                </div>
              )}
              <div className="relative rounded-2xl bg-stone-100 p-2">
                <svg
                  ref={svgRef}
                  viewBox={`${-hs} ${-hs} ${img.w + 2 * hs} ${img.h + 2 * hs}`}
                  className="w-full max-h-[56dvh] touch-none select-none"
                  onPointerMove={move}
                  onPointerUp={end}
                  onPointerCancel={end}
                  role="application"
                  aria-label="Crop the image"
                >
                  <image href={img.url} x={0} y={0} width={img.w} height={img.h} />
                  {region && (
                    <>
                      <path
                        d={`M0 0H${img.w}V${img.h}H0Z M${region.x} ${region.y}v${region.h}h${region.w}v${-region.h}Z`}
                        fill="rgba(20,21,24,0.45)"
                        fillRule="evenodd"
                        pointerEvents="none"
                      />
                      {kind === 'block' && n > 1 && Array.from({ length: n - 1 }, (_, k) => (
                        <g key={k} stroke="#FFC43D" strokeWidth={hs * 0.08} opacity={0.9} pointerEvents="none">
                          <line x1={region.x + ((k + 1) * region.w) / n} y1={region.y} x2={region.x + ((k + 1) * region.w) / n} y2={region.y + region.h} />
                          <line x1={region.x} y1={region.y + ((k + 1) * region.h) / n} x2={region.x + region.w} y2={region.y + ((k + 1) * region.h) / n} />
                        </g>
                      ))}
                      <rect x={region.x} y={region.y} width={region.w} height={region.h} fill="transparent" stroke="#FFC43D" strokeWidth={hs * 0.2} style={{ cursor: 'move' }} onPointerDown={(e) => begin(e, 'move')} />
                      {[['nw', 0, 0], ['ne', 1, 0], ['sw', 0, 1], ['se', 1, 1]].map(([k, fx, fy]) => (
                        <rect
                          key={k}
                          x={region.x + fx * region.w - hs / 2}
                          y={region.y + fy * region.h - hs / 2}
                          width={hs}
                          height={hs}
                          fill="#fff"
                          stroke="#141518"
                          strokeWidth={hs * 0.12}
                          style={{ cursor: k === 'nw' || k === 'se' ? 'nwse-resize' : 'nesw-resize' }}
                          onPointerDown={(e) => begin(e, k)}
                          aria-label={`Resize from the ${k} corner`}
                        />
                      ))}
                    </>
                  )}
                </svg>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-500">
                <span>{kind === 'layout' ? 'Box the quilt itself, leaving out any wall or mat behind it.' : 'Drag the box onto one block or one repeat. Drag a corner to resize.'}</span>
                {kind === 'block' && <label className="flex items-center gap-1.5"><input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} /> Snap to seams</label>}
              </div>
            </div>

            <div className="space-y-3">
              {kind === 'layout' && layout && (
                <div className="space-y-2">
                  <figure className="space-y-1">
                    <div className="h-64 rounded-xl bg-stone-100 p-2 flex items-center justify-center [&>svg]:max-h-full" dangerouslySetInnerHTML={{ __html: treeSvg(layout.tree, fills, layout.aspect) }} />
                    <figcaption className="text-xs text-stone-500 text-center">Read as {layout.pieces} pieces</figcaption>
                  </figure>
                  <div className="space-y-0.5">
                    <div className="flex justify-between text-xs"><span className="eyebrow text-[11px] text-stone-500">Detail</span><span className="text-stone-500">{detail < 34 ? 'bold shapes' : detail < 67 ? 'medium' : 'fine detail'}</span></div>
                    <input type="range" min={0} max={100} value={detail} onChange={(e) => setDetail(Number(e.target.value))} className="w-full" aria-label="Detail" />
                    <p className="text-[11px] text-stone-500 leading-snug">The quilt is read as straight cuts, the way it was pieced. In the maker, choose From a reference to rebuild it, or turn up Variation for new quilts in its style.</p>
                  </div>
                </div>
              )}
              {kind === 'block' && <>
              <div className="grid grid-cols-2 gap-2">
                <figure className="space-y-1">
                  <div className="aspect-square rounded-xl bg-stone-100 p-1.5" dangerouslySetInnerHTML={{ __html: result ? blockSvg(result.block, palette) : '' }} />
                  <figcaption className="text-xs text-stone-500 text-center">Block</figcaption>
                </figure>
                <figure className="space-y-1">
                  <div className="aspect-square rounded-xl bg-stone-100 p-1.5" dangerouslySetInnerHTML={{ __html: result ? blockSvg(result.block, palette, { tile: 2 }) : '' }} />
                  <figcaption className="text-xs text-stone-500 text-center">Repeated</figcaption>
                </figure>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="eyebrow text-[11px] text-stone-500">Grid</span>
                  <span className={`text-xs font-semibold ${fit >= 0.9 ? 'text-emerald-700' : fit >= 0.8 ? 'text-amber-700' : 'text-red-700'}`}>{Math.round(fit * 100)}% match</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button type="button" className={btnLight} onClick={() => setN((v) => Math.max(1, v - 1))} disabled={!n || n <= 1} aria-label="Fewer squares"><Minus className="w-4 h-4" /></button>
                  <span className="flex-1 text-center font-display font-extrabold text-lg">{n ? `${n} × ${n}` : '–'}</span>
                  <button type="button" className={btnLight} onClick={() => setN((v) => Math.min(24, v + 1))} disabled={!n || n >= 24} aria-label="More squares"><Plus className="w-4 h-4" /></button>
                  <button type="button" className={btnLight} onClick={() => setN(autoN)} disabled={n === autoN} title="Use the grid that fits best"><Sparkles className="w-4 h-4" /> Auto</button>
                </div>
                {result && fit < 0.82 && (
                  <p className="text-xs text-stone-600 bg-amber-50 border border-amber-200 rounded-xl p-2">
                    This doesn't break into a pieced grid cleanly. Try boxing a single block, or change the grid. If the quilt has no repeat, choose Whole quilt above.
                  </p>
                )}
              </div>
              {nb && (nb.setting !== 'straight' || nb.colourVary) && (
                <div className="space-y-1.5">
                  <span className="eyebrow text-[11px] text-stone-500">How the blocks sit</span>
                  {nb.setting !== 'straight' && (
                    <label className="flex items-start gap-1.5 text-xs">
                      <input type="checkbox" className="mt-0.5" checked={useTurn} onChange={(e) => setUseTurn(e.target.checked)} />
                      <span>{nb.setting === 'fence-rail' ? 'Neighbouring blocks turn a quarter: use the fence rail setting' : 'Neighbouring blocks turn half round: use the light and dark setting'}</span>
                    </label>
                  )}
                  {nb.colourVary && (
                    <label className="flex items-start gap-1.5 text-xs">
                      <input type="checkbox" className="mt-0.5" checked={useVary} onChange={(e) => setUseVary(e.target.checked)} />
                      <span>Colours change from block to block: vary colours per block</span>
                    </label>
                  )}
                </div>
              )}
              </>}

              <div className="space-y-1.5">
                <span className="eyebrow text-[11px] text-stone-500">Colours found</span>
                <div className="flex flex-wrap gap-1.5">
                  {palette && Object.entries(palette).filter(([role]) => foundRoles.has(role)).map(([role, c]) => (
                    <span key={role} className="flex items-center gap-1 text-xs text-stone-600"><span className="w-5 h-5 rounded-md border border-black/15" style={{ background: c }} />{role}</span>
                  ))}
                </div>
                <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={addPal} onChange={(e) => setAddPal(e.target.checked)} /> Also add these colours as a palette</label>
              </div>

              <label className="block space-y-1">
                <span className="eyebrow text-[11px] text-stone-500">Name</span>
                <input value={name} onChange={(e) => setName(e.target.value)} className="w-full border-2 border-stone-200 rounded-xl px-3 py-2" maxLength={40} aria-label="Name" />
              </label>

              <button type="button" onClick={add} disabled={kind === 'layout' ? !layout : !result} className="btn-cta w-full py-3 text-base flex items-center justify-center gap-2">
                {kind === 'layout' ? <><LayoutTemplate className="w-4 h-4" /> Add to my references</> : <><Repeat className="w-4 h-4" /> Add to my blocks</>}
              </button>
            </div>
          </div>
        )}
        {error && <p role="alert" className="text-red-700 text-sm">{error}</p>}
      </div>
    </div>
  );
}
