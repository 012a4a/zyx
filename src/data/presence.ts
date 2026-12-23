// Profile card extras (redesign 07/12), on Supabase (supabase/017_profile_presence.sql):
//  - Listening now: the song a user plays right now. Sent when the song changes (a few seconds later, so skipping
//    through songs sends only the last one), only while "Show what I'm listening to" is on (Settings, on by default).
//    Turning it off deletes the row. Others only see rows from the last 10 minutes; under 5 minutes = online dot.
//  - Mutuals: how many people both I and the other user follow.
// Until 017 is run on the server these calls fail quietly and the card simply leaves the parts out.
import { useSyncExternalStore } from 'react';
import { currentAccount } from './auth';
import { kvGet, kvSet } from './db';
import type { Track } from './mock';

const sb = () => (require('../backend/supabase') as typeof import('../backend/supabase')).supabase;
const SHOW_KEY = 'privacy:showListening';

let show: boolean | null = null;
const subs = new Set<() => void>();
export function getShowListening() {
  if (show === null) show = kvGet<boolean>(SHOW_KEY) ?? true;
  return show;
}
export function setShowListening(v: boolean) {
  show = v;
  kvSet(SHOW_KEY, v);
  subs.forEach((f) => f());
  if (!v) clearListening();
}
export const useShowListening = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), getShowListening);

let timer: ReturnType<typeof setTimeout> | null = null;
let lastSent = '';
export function reportListening(track: Track | null, playing: boolean) {
  if (timer) clearTimeout(timer);
  timer = null;
  if (!track || track.id === 'none' || !playing || !getShowListening() || !currentAccount()) return;
  const key = track.id;
  timer = setTimeout(async () => {
    // the same song again within 4 minutes: no need to write (readers treat 10 minutes as "now")
    if (lastSent === key + ':' + Math.floor(Date.now() / 240_000)) return;
    lastSent = key + ':' + Math.floor(Date.now() / 240_000);
    const { error } = await sb()
      .from('listening_now')
      .upsert({ track_id: track.id.slice(0, 64), title: track.title.slice(0, 200), artist: (track.artist ?? '').slice(0, 200), thumb: track.thumb?.slice(0, 600) ?? null, updated_at: new Date().toISOString() });
    if (error) console.warn('[presence]', error.message);
  }, 4000);
}

async function clearListening() {
  const acc = currentAccount();
  if (!acc) return;
  lastSent = '';
  const { error } = await sb().from('listening_now').delete().eq('user_id', acc.id);
  if (error) console.warn('[presence] clear', error.message);
}

export type Listening = { title: string; artist: string; thumb?: string; trackId: string; at: number; online: boolean };
