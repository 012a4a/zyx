import { useEffect, useState } from 'react';
import type { Track } from '../data/mock';
import { crumb } from '../data/applog';

export type LyricLine = { t: number | null; text: string };
export type Lyrics = { synced: boolean; lines: LyricLine[]; source?: string }; // source: where the lyrics came from (shown small at the end)
type Status = 'idle' | 'loading' | 'done';

const BASE = 'https://lrclib.net/api';
// SimpMusic lyrics store: keyed by the exact YouTube videoId, so timestamps match the playing version
const SIMP = 'https://api-lyrics.simpmusic.org/v1';
const cache = new Map<string, Lyrics | null>();
const inflight = new Map<string, Promise<Lyrics | null>>();
const MAX_DURATION_DIFF = 3; // seconds

// Strip parts like (feat. ...), (Remix), (Remastered) to match titles more easily
const cleanTitle = (s: string) => s.replace(/\s*[\(\[](?:feat|ft|with|remaster|live|version|remix)[^\)\]]*[\)\]]/gi, '').trim();

function parseLrc(lrc: string): LyricLine[] {
  const out: LyricLine[] = [];
  for (const raw of lrc.split('\n')) {
    const m = raw.match(/^\s*((?:\[\d+:\d+(?:\.\d+)?\])+)\s*(.*)$/);
    if (!m) continue;
    const text = m[2].trim();
    for (const tm of m[1].matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)) {
      out.push({ t: Number(tm[1]) * 60 + Number(tm[2]), text });
    }
  }
  return out.sort((a, b) => (a.t ?? 0) - (b.t ?? 0));
}

function fromItem(it: any): Lyrics | null {
  if (it?.syncedLyrics) {
    const lines = parseLrc(it.syncedLyrics);
    if (lines.length) return { synced: true, lines };
  }
  if (it?.plainLyrics) {
    return { synced: false, lines: String(it.plainLyrics).split('\n').map((text) => ({ t: null, text: text.trim() })) };
  }
  return null;
}

async function getJson(url: string): Promise<any | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Lyrics from lrclib.net (free, no key, has time-synced lyrics)
// duration: the REAL length of the playing version (read from the player), not the number in the song info
// (many search results have no length, or are MV versions longer than the original because of an intro).
//
// Lookup order, best match to worst:
//  1. YouTube Music's own timed lyrics, tied to the playing video (LyricFind / Musixmatch)
//  2. SimpMusic store by videoId: lyrics community-timed for this exact video
//  3. LRCLIB by title + artist + real length (only accepts versions within 3 seconds)
//  4. Zing MP3 by title + artist (within 4 seconds)
//  5. No timed lyrics: show plain lyrics (YouTube Music's preferred)
async function fetchLyrics(t: Track, duration: number): Promise<Lyrics | null> {
  let plainFallback: Lyrics | null = null;
  const keepPlain = (l: Lyrics) => {
    if (!plainFallback && l.lines.some((x) => x.text)) plainFallback = { ...l, synced: false, lines: l.lines.map((x) => ({ t: null, text: x.text })) };
  };

  // 1. YouTube Music
  try {
    const { ytmusic, musicSupported } = require('./lazy') as typeof import('./lazy');
    if (musicSupported) {
      const y = await ytmusic().getYTLyrics(t.id);
      if (y?.synced && y.lines.length) return { synced: true, lines: y.lines, source: y.source };
      if (y) keepPlain({ synced: false, lines: y.lines, source: y.source });
    }
  } catch (e) {
    console.warn('[lyrics] youtube', e);
  }

  // 2. SimpMusic
  const sm = await getJson(`${SIMP}/${encodeURIComponent(t.id)}`);
  const item = Array.isArray(sm?.data) ? sm.data[0] : sm?.data ?? null;
  if (item?.syncedLyrics) {
    const lines = parseLrc(String(item.syncedLyrics));
    if (lines.length) return { synced: true, lines, source: 'SimpMusic Lyrics' };
  }
  if (item?.plainLyric) {
    keepPlain({ synced: false, lines: String(item.plainLyric).split('\n').map((text) => ({ t: null, text: text.trim() })), source: 'SimpMusic Lyrics' });
  }

  // 3. LRCLIB
  const title = cleanTitle(t.title);
  const artist = t.artist.split(',')[0].trim();
  const qs = `track_name=${encodeURIComponent(title)}&artist_name=${encodeURIComponent(artist)}`;
  const len = duration > 0 ? duration : t.duration;
  const exact = await getJson(`${BASE}/get?${qs}${len ? `&duration=${Math.round(len)}` : ''}`);
  const a = fromItem(exact);
  if (a?.synced && len && Math.abs((exact?.duration ?? len) - len) <= MAX_DURATION_DIFF) return { ...a, source: 'LRCLIB' };
  if (a) keepPlain({ ...a, source: 'LRCLIB' });

  const list = await getJson(`${BASE}/search?${qs}`);
  if (Array.isArray(list)) {
    // Only accept versions close to the playing song's length. A big difference is usually another version (MV with intro, live, remix...)
    const diff = (x: any) => Math.abs((x.duration ?? 0) - len);
    const near = len ? list.filter((x) => diff(x) <= MAX_DURATION_DIFF) : [];
    const sorted = [...near].sort((x, y) => diff(x) - diff(y));
    for (const it of sorted.slice(0, 8)) {
      if (it?.syncedLyrics) {
        const r = fromItem(it);
        if (r?.synced) return { ...r, source: 'LRCLIB' };
      }
    }
    for (const it of [...sorted, ...list].slice(0, 8)) {
      const r = fromItem(it);
      if (r) keepPlain({ ...r, source: 'LRCLIB' });
    }
  }

  // 4. Zing MP3 (second source, strong on Vietnamese music): only asked when the sources above have no timed lyrics
  try {
    const { zingLyrics } = require('./zing') as typeof import('./zing');
    const z = await zingLyrics(title, artist, len || 0);
    if (z?.synced) return { ...z, source: 'Zing MP3' };
  } catch (e) {
    console.warn('[lyrics] zing', e);
  }

  // 5. Plain lyrics
  return plainFallback;
}

// duration: real length of the playing song (from the player). Wait for it before searching lyrics (up to 4 seconds)
export function useLyrics(track: Track, enabled: boolean, duration = 0) {
  // Lyrics already loaded (this session): ready from the first render, no "loading" step (open the player and the text is there)
  const [state, setState] = useState<{ status: Status; lyrics: Lyrics | null }>(() =>
    cache.has(track.id) ? { status: 'done', lyrics: cache.get(track.id) ?? null } : { status: 'idle', lyrics: null }
  );
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    setWaited(false);
    const id = setTimeout(() => setWaited(true), 4000);
    return () => clearTimeout(id);
  }, [track.id]);
  const known = duration > 0;

  useEffect(() => {
    if (!enabled || track.id === 'none') return;
    if (cache.has(track.id)) {
      const l = cache.get(track.id) ?? null;
      setState((s) => (s.status === 'done' && s.lyrics === l ? s : { status: 'done', lyrics: l }));
      return;
    }
    let dead = false;
    setState({ status: 'loading', lyrics: null });
    if (!known && !waited) return; // still waiting for the player to report the length
    // the same song loads only ONCE even if called again while loading (player opened / closed repeatedly) — before, each call was
    // a new load (log: Zing looked up twice in a row for the same song)
    // Start the search only once the track has stayed the same for 600 ms, so a burst of Next presses searches (and
    // parses lyrics) only for the song the user lands on. A search already running is joined at once.
    const start = () => {
      let job = inflight.get(track.id);
      if (!job) {
        const t0 = Date.now();
        crumb('lyrics search: start');
        job = fetchLyrics(track, duration)
          .catch(() => null)
          .then((l) => {
            crumb(`lyrics search: done after ${Date.now() - t0}ms`);
            cache.set(track.id, l);
            inflight.delete(track.id);
            return l;
          });
        inflight.set(track.id, job);
      }
      job.then((l) => {
        if (!dead) setState({ status: 'done', lyrics: l });
      });
    };
    const timer = inflight.has(track.id) ? null : setTimeout(start, 600);
    if (!timer) start();
    return () => {
      dead = true;
      if (timer) clearTimeout(timer);
    };
  }, [track.id, enabled, known, waited]); // eslint-disable-line react-hooks/exhaustive-deps

  return state;
}
