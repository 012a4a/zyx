// Data the Home blocks and the section pages (··· on a Home block) share: YouTube Music shelves loaded once and
// kept for 30 minutes, the disk-cached loader hook, the Trending chart, and the artist lookup by name.
import { useEffect, useState } from 'react';
import { cacheGet, cacheSet } from './db';
import { musicSupported, ytmusic } from '../music/lazy';
import type { TrendingRange, TrendingRegion } from '../theme/types';
import type { Track } from './mock';

// ---------------------------------------------------------------------------
// Data from YouTube Music: load once, reuse for 30 minutes (switching tabs doesn't reload)
// ---------------------------------------------------------------------------
export const TTL = 30 * 60 * 1000;
const remote = new Map<string, { at: number; p: Promise<any> }>();
export function once<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = remote.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.p;
  const p = load();
  p.catch(() => remote.delete(key));
  remote.set(key, { at: Date.now(), p });
  return p;
}
export const homeFeed = () => once('home', () => ytmusic().getHomeShelves());
export const explore = () => once('explore', () => ytmusic().getExploreShelves());

// Shared by the blocks loaded over the network.
// If a saved copy exists, show it instantly (like Spotify), then fetch a new one in the background when the saved one is older than `fresh`.
// If loading fails while a saved copy exists, keep the saved copy, no error.
export function useRemote<T>(key: string, load: () => Promise<T>, enabled = true, fresh = 60 * 60 * 1000) {
  const [state, setState] = useState<{ status: 'loading' | 'done' | 'error'; data?: T }>(() => {
    const disk = cacheGet<T>(`home:${key}`);
    return disk ? { status: 'done', data: disk.value } : { status: 'loading' };
  });
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const disk = cacheGet<T>(`home:${key}`);
    if (disk) setState({ status: 'done', data: disk.value });
    if (!musicSupported) return setState((s) => (s.data ? s : { status: 'error' }));
    if (disk && Date.now() - disk.at < fresh && retry === 0) return; // saved copy still fresh: no need to load
    let dead = false;
    if (!disk) setState({ status: 'loading' });
    const run = () =>
      load()
        .then((data) => {
          if (data != null) cacheSet(`home:${key}`, data);
          if (!dead) setState({ status: 'done', data });
        })
        .catch((e) => {
          console.warn(`[home:${key}]`, e);
          if (!dead) setState((s) => (s.data ? s : { status: 'error' }));
        });
    // With a saved copy (even old), wait 4 seconds before updating in the background, so nothing heavy freezes the dock right at launch.
    // Nothing to show yet: load now.
    const timer = disk && retry === 0 ? setTimeout(run, 4000) : (run(), null);
    return () => {
      dead = true;
      if (timer) clearTimeout(timer);
    };
  }, [key, retry, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ...state, retry: () => setRetry((r) => r + 1) };
}

type TrendingData = { title: string; playlistId?: string; songs: Track[]; gathering?: { have: number; need: number } };
export async function loadTrending(_range: TrendingRange, _region: TrendingRegion): Promise<TrendingData | null> {
  // Seas: the charts came from ZYX's server (YouTube Music's own Charts page no longer lists them), so no Trending
  return null;
}

// Top artists (Home redesign 07/12): the artists you played most in the last 30 days, from the play history on this
// phone (getTopArtists), so it also works offline. The history keeps only the artist's name: the YouTube Music page
// (id + photo) is looked up by name once, a few seconds after Home opens, then kept in the cache. Until then the card
// shows the cover of the artist's most played song.
export type ArtistRef = { id: string; thumb?: string };
export const artistRefKey = (name: string) => `home:artistRef:${name.toLowerCase()}`;
export async function findArtist(name: string): Promise<ArtistRef | null> {
  const hit = cacheGet<ArtistRef>(artistRefKey(name));
  if (hit) return hit.value;
  if (!musicSupported) return null;
  const res = await ytmusic().searchMusic(name, 'artist');
  // 09/12: small channels are often missing from the artist-only search but show up in the general one
  const a = res.artists[0] ?? (await ytmusic().searchMusic(name, 'all').catch(() => null))?.artists[0];
  if (!a) return null;
  const ref = { id: a.id, thumb: a.thumb };
  cacheSet(artistRefKey(name), ref);
  return ref;
}

