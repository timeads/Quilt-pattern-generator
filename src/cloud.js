// Cloud sync for the gallery (Supabase). Each signed-in user only ever sees their own rows
// (row-level security on public.patterns). The URL and publishable key are public by design.
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || 'https://aybshdmasgiedllffttj.supabase.co';
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_RxTwJcCQt3QvIKhTDxbWyQ_BOSDRC7J';

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
});

const ts = (v) => (v ? new Date(v).getTime() : 0);

/**
 * Two-way merge, newest change wins per design.
 * local:      [{ id, spec, favorite, constraints, updatedAt }]
 * tombstones: { [id]: deletedAtMs }   (designs trashed on this device)
 * remote:     rows from public.patterns
 * Returns the merged library/tombstones and the rows that must be pushed up.
 */
export function mergeLibraries(local, tombstones, remote) {
  const remoteById = new Map(remote.map((r) => [r.id, r]));
  const localById = new Map(local.map((r) => [r.id, r]));
  const ids = new Set([...remoteById.keys(), ...localById.keys(), ...Object.keys(tombstones)]);
  const library = [];
  const nextTombs = {};
  const push = [];

  for (const id of ids) {
    const r = remoteById.get(id);
    const l = localById.get(id);
    const tomb = tombstones[id] || 0;
    const remoteTime = r ? ts(r.updated_at) : -1;
    const localTime = l ? l.updatedAt || 0 : -1;
    const localDeleteWins = tomb > Math.max(localTime, remoteTime);

    if (localDeleteWins) {
      nextTombs[id] = tomb;
      if (r && !r.deleted_at) push.push({ id, spec: r.spec, favorite: r.favorite, constraints: r.constraints, deleted_at: new Date(tomb).toISOString(), updated_at: new Date(tomb).toISOString() });
      continue;
    }
    if (l && localTime > remoteTime) {
      library.push(l);
      push.push({ id, spec: l.spec, favorite: !!l.favorite, constraints: l.constraints ?? null, deleted_at: null, updated_at: new Date(localTime).toISOString() });
      continue;
    }
    if (r) {
      if (r.deleted_at) continue; // deleted on another device
      library.push({ id, spec: r.spec, favorite: !!r.favorite, constraints: r.constraints ?? undefined, updatedAt: remoteTime });
    }
  }
  return { library, tombstones: nextTombs, push };
}

export async function fetchRemote(table = 'patterns') {
  const rows = [];
  const page = 500;
  for (let from = 0; ; from += page) {
    const { data, error } = await supabase
      .from(table)
      .select('id, spec, favorite, constraints, deleted_at, updated_at')
      .order('id')
      .range(from, from + page - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < page) break;
  }
  return rows;
}

export async function pushRows(table, rows) {
  if (Array.isArray(table)) { rows = table; table = 'patterns'; }
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await supabase.from(table).upsert(rows.slice(i, i + 200), { onConflict: 'user_id,id' });
    if (error) throw error;
  }
}
