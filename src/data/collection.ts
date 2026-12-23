// My Collection (10/12/2026, Tyson's idea): a globe covered in places for favourite songs and playlists. The globe is a
// surface that wraps both ways; the places are cards of four sizes packed in masonry columns with no gaps. This file is
// the data: the fixed layout of the places, what sits in each, and the changes (add, move, remove). Kept on the device
// only (private for now); the screen is src/screens/MyCollectionScreen.tsx.
import { useSyncExternalStore } from 'react';
import { kvGet, kvSet } from './db';
import { collectionBridge, markBackupDirty } from './backup';
import type { Track } from './mock';

export type CollectionSong = { kind: 'song'; id: string; title: string; artist: string; thumb?: string; color: string; duration: number; album?: string };
// a whole playlist or album as one card. source: where it lives (same values as a collection page in nav/Nav.tsx)
export type CollectionList = { kind: 'list'; source: 'liked' | 'local' | 'yt'; listKind: 'playlist' | 'album'; id: string; title: string; thumb?: string; count?: string };
export type CollectionItem = CollectionSong | CollectionList;
export const itemKey = (it: CollectionItem) => (it.kind === 'song' ? `song:${it.id}` : `list:${it.source}:${it.id}`);
export const songOf = (t: Track): CollectionSong => ({ kind: 'song', id: t.id, title: t.title, artist: t.artist, thumb: t.thumb, color: t.color, duration: t.duration, album: t.album });
export const trackOf = (s: CollectionSong): Track => ({ id: s.id, title: s.title, artist: s.artist, thumb: s.thumb, color: s.color, duration: s.duration, album: s.album });

// ---- layout: the surface is SURF_W x SURF_H points and wraps on both axes. Fixed seed, so every phone gets the same
// places in the same spots and a saved collection always fits.
export type Place = { x: number; y: number; w: number; h: number; cx: number; cy: number };
const U = 30;
const GW = 36;
const GH = 39;
export const SURF_W = GW * U; // 1080
export const SURF_H = GH * U; // 1170
export const PLACE_GAP = 7;
function buildPlaces(): Place[] {
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const out: Place[] = [];
  let colX = 0;
  // each column stacks blocks: one full-width card, or a row of two half-width cards
  for (const cw of [6, 3, 4, 2, 6, 3, 2, 4, 6]) {
    const blocks: { split: boolean; h: number }[] = [];
    let sum = 0;
    while (sum < GH - 1.2) {
      const split = cw >= 4 && rnd() < (cw === 6 ? 0.6 : 0.3);
      const h = split ? (cw / 2) * 1.3 : cw * 1.3;
      blocks.push({ split, h });
      sum += h;
    }
    const k = GH / sum;
    let y = rnd() * GH * U;
    for (const b of blocks) {
      const h = b.h * k * U;
      const x = colX * U;
      const w = cw * U;
      const yy = y % SURF_H;
      const put = (px: number, pw: number) => out.push({ x: px, y: yy, w: pw, h, cx: px + pw / 2, cy: (yy + h / 2) % SURF_H });
      if (b.split) {
        put(x, w / 2);
        put(x + w / 2, w / 2);
      } else put(x, w);
      y += h;
    }
    colX += cw;
  }
  return out;
}
export const PLACES: Place[] = buildPlaces();
export const CAPACITY = PLACES.length;

// ---- what sits in each place
const KEY = 'collection.v1';
let slots: (CollectionItem | null)[] | null = null;
const subs = new Set<() => void>();
function read(): (CollectionItem | null)[] {
  if (slots) return slots;
  const saved = kvGet<(CollectionItem | null)[]>(KEY);
  slots = Array.from({ length: CAPACITY }, (_, i) => (saved && saved[i] ? saved[i] : null));
  return slots;
}
function write(next: (CollectionItem | null)[]) {
  slots = next;
  kvSet(KEY, next);
  subs.forEach((f) => f());
  markBackupDirty();
}
// Account backup (12/12): the collection used to live on the phone only, so reinstalling the app emptied it.
// It now goes up with the library backup and comes back on a phone whose collection is still empty; a collection
// already on the phone is never overwritten.
collectionBridge.get = () => (read().some(Boolean) ? read() : null);
collectionBridge.set = (raw) => {
  if (!Array.isArray(raw) || read().some(Boolean)) return;
  const next = Array.from({ length: CAPACITY }, (_, i) => {
    const it = raw[i];
    return it && typeof it === 'object' && (it.kind === 'song' || it.kind === 'list') && it.id ? (it as CollectionItem) : null;
  });
  slots = next;
  kvSet(KEY, next);
  subs.forEach((f) => f());
};
export const getCollection = () => read();
export function useCollection(): (CollectionItem | null)[] {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    read
  );
}
export const collectionHas = (it: CollectionItem) => read().some((s) => s && itemKey(s) === itemKey(it));

// Put an item into `place` if it is free, else into a random free place. Returns the place index, or -1 when the
// collection is full, or -2 when the item is already in it.
export function addToCollection(it: CollectionItem, place?: number): number {
  const cur = read();
  if (collectionHas(it)) return -2;
  let at = place !== undefined && !cur[place] ? place : -1;
  if (at < 0) {
    const free: number[] = [];
    cur.forEach((s, i) => !s && free.push(i));
    if (!free.length) return -1;
    at = free[Math.floor(Math.random() * free.length)];
  }
  const next = cur.slice();
  next[at] = it;
  write(next);
  return at;
}
export function removeFromCollection(place: number) {
  const next = read().slice();
  next[place] = null;
  write(next);
}
// move an item to another place; if that place holds something, the two swap
export function swapPlaces(a: number, b: number) {
  if (a === b) return;
  const next = read().slice();
  const x = next[a];
  next[a] = next[b];
  next[b] = x;
  write(next);
}
