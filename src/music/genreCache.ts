import { PixelRatio } from 'react-native';
import { cacheGet, cacheSet } from '../data/db';
import { prefetchThumbs } from '../components/Cover';
import { ytmusic } from './lazy';
import type { Shelf } from './ytmusic';

// Cache for genre pages:
//  - in session: Map (reopening is instant)
//  - on device: saved in SQLite, next app start still shows instantly, then refreshes in the background (after 12 hours)
//  - prefetch: when Search opens, preload the first few genres (data + covers only) so tapping is instant
export const GENRE_CARD = 150;
const TTL = 12 * 3600 * 1000;
const mem = new Map<string, Shelf[]>();
const inflight = new Map<string, Promise<Shelf[]>>();
const key = (params: string) => `genre:${params}`;

export function cachedGenre(params: string): { shelves: Shelf[]; fresh: boolean } | null {
  const m = mem.get(params);
  if (m) return { shelves: m, fresh: true };
  const d = cacheGet<Shelf[]>(key(params));
  if (!d) return null;
  mem.set(params, d.value);
  return { shelves: d.value, fresh: Date.now() - d.at < TTL };
}

export function loadGenre(params: string): Promise<Shelf[]> {
  const running = inflight.get(params);
  if (running) return running;
  const p = ytmusic()
    .getGenre(params)
    .then((s) => {
      mem.set(params, s);
      cacheSet(key(params), s);
      // Covers of the first 2 shelves (the part visible right when the page opens)
      prefetchThumbs(s.slice(0, 2).flatMap((x) => x.cards.slice(0, 6).map((c) => c.thumb)), Math.round(GENRE_CARD * PixelRatio.get()));
      return s;
    })
    .finally(() => inflight.delete(params));
  inflight.set(params, p);
  return p;
}

// Prefetch genres not yet on the device one at a time (don't clog the network)
export async function warmGenres(list: string[]) {
  for (const params of list) {
    const c = cachedGenre(params);
    if (c?.fresh) continue;
    try {
      await loadGenre(params);
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
}
