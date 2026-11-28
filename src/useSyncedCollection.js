// A list of { id, spec, favorite, updatedAt } kept in this browser and, when signed in,
// synced with a Supabase table (same rules as the gallery: newest change wins, deletes travel).
import { useCallback, useEffect, useRef, useState } from 'react';
import { mergeLibraries, fetchRemote, pushRows } from './cloud.js';

function load(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key) || 'null');
    return v ?? fallback;
  } catch {
    return fallback;
  }
}

const sig = (items, tombs) =>
  items.map((r) => `${r.id}:${r.updatedAt || 0}:${r.favorite ? 1 : 0}`).sort().join('|') +
  '#' + Object.keys(tombs).sort().map((k) => `${k}:${tombs[k]}`).join('|');

export function useSyncedCollection({ storageKey, table, session }) {
  const [items, setItems] = useState(() => {
    const v = load(storageKey, []);
    return Array.isArray(v) ? v.filter((r) => r && r.id && r.spec) : [];
  });
  const [tombs, setTombs] = useState(() => load(`${storageKey}.tomb`, {}));
  const [status, setStatus] = useState({ state: 'idle', error: '' });
  const [storageOk, setStorageOk] = useState(true);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(items));
      setStorageOk(true);
    } catch {
      setStorageOk(false);
    }
  }, [items, storageKey]);
  useEffect(() => {
    try { localStorage.setItem(`${storageKey}.tomb`, JSON.stringify(tombs)); } catch { /* memory only */ }
  }, [tombs, storageKey]);

  const itemsRef = useRef(items);
  const tombsRef = useRef(tombs);
  const syncedRef = useRef('');
  const busyRef = useRef(false);
  const againRef = useRef(false);
  useEffect(() => {
    itemsRef.current = items;
    tombsRef.current = tombs;
  }, [items, tombs]);

  const sync = useCallback(async () => {
    if (!session) return;
    if (busyRef.current) { againRef.current = true; return; }
    busyRef.current = true;
    setStatus({ state: 'syncing', error: '' });
    try {
      do {
        againRef.current = false;
        const remote = await fetchRemote(table);
        const merged = mergeLibraries(itemsRef.current, tombsRef.current, remote);
        if (merged.push.length) await pushRows(table, merged.push);
        const next = merged.library
          .map(({ id, spec, favorite, updatedAt }) => ({ id, spec, favorite, updatedAt }))
          .sort((a, b) => (b.spec.createdAt || 0) - (a.spec.createdAt || 0));
        const s = sig(next, merged.tombstones);
        if (s !== sig(itemsRef.current, tombsRef.current)) {
          setItems(next);
          setTombs(merged.tombstones);
        }
        syncedRef.current = s;
      } while (againRef.current);
      setStatus({ state: 'ok', error: '' });
    } catch (e) {
      setStatus({ state: 'error', error: e?.message || String(e) });
    } finally {
      busyRef.current = false;
    }
  }, [session, table]);

  useEffect(() => {
    if (!session) return undefined;
    sync();
    const onFront = () => { if (document.visibilityState === 'visible') sync(); };
    document.addEventListener('visibilitychange', onFront);
    window.addEventListener('focus', onFront);
    const iv = setInterval(onFront, 60000);
    return () => {
      document.removeEventListener('visibilitychange', onFront);
      window.removeEventListener('focus', onFront);
      clearInterval(iv);
    };
  }, [session, sync]);

  useEffect(() => {
    if (!session || sig(items, tombs) === syncedRef.current) return undefined;
    const t = setTimeout(sync, 1200);
    return () => clearTimeout(t);
  }, [items, tombs, session, sync]);

  const add = useCallback((specs) => {
    const now = Date.now();
    const recs = specs.map((spec, i) => ({ id: spec.id, spec: { ...spec, createdAt: spec.createdAt || now + i }, favorite: false, updatedAt: now }));
    setItems((prev) => [...recs.reverse(), ...prev.filter((p) => !recs.some((r) => r.id === p.id))]);
    return recs;
  }, []);

  const remove = useCallback((ids) => {
    const set = new Set(Array.isArray(ids) ? ids : [ids]);
    const now = Date.now();
    // Work out what's removed from the current list (state updaters may run later)
    const removed = itemsRef.current
      .map((rec, index) => ({ rec, index }))
      .filter(({ rec }) => set.has(rec.id));
    setItems((prev) => prev.filter((r) => !set.has(r.id)));
    setTombs((t) => {
      const n = { ...t };
      for (const id of set) n[id] = now;
      return n;
    });
    return removed;
  }, []);

  const restore = useCallback((removed) => {
    const now = Date.now();
    setItems((prev) => {
      const next = [...prev];
      for (const { rec, index } of [...removed].sort((a, b) => a.index - b.index)) {
        if (!next.some((x) => x.id === rec.id)) next.splice(Math.min(index, next.length), 0, { ...rec, updatedAt: now });
      }
      return next;
    });
    setTombs((t) => {
      const n = { ...t };
      for (const { rec } of removed) delete n[rec.id];
      return n;
    });
  }, []);

  const update = useCallback((id, patch) => {
    setItems((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch, updatedAt: Date.now() } : r)));
  }, []);

  return { items, add, remove, restore, update, status, storageOk, sync };
}
