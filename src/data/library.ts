import { useSyncExternalStore } from 'react';
import { dbVersion, getLikedIds, getPlaylists, getSaved, subscribeDb } from './db';

// Everything in the Library, gathered from SQLite:
//  - Liked Songs
//  - user-made playlists
//  - saved albums / YouTube playlists / artists (Save on album pages, Follow on artist pages)
type LibraryKind = 'liked' | 'local' | 'album' | 'playlist' | 'artist';
export interface LibraryEntry {
  key: string; // unique key, used for custom order: "liked", "local:<id>", "album:<id>"...
  id: string; // original id (local playlist, YouTube album/playlist/channel)
  kind: LibraryKind;
  title: string;
  subtitle: string;
  thumb?: string;
  addedAt: number; // for sorting by "recently added"
}

function getLibrary(): LibraryEntry[] {
  const out: LibraryEntry[] = [
    { key: 'liked', id: 'liked', kind: 'liked', title: 'Liked Songs', subtitle: String(getLikedIds().size), addedAt: Number.MAX_SAFE_INTEGER },
  ];
  for (const p of getPlaylists()) {
    out.push({ key: `local:${p.id}`, id: p.id, kind: 'local', title: p.title, subtitle: String(p.count), thumb: p.thumb, addedAt: p.updatedAt });
  }
  for (const s of getSaved()) {
    out.push({ key: `${s.kind}:${s.id}`, id: s.id, kind: s.kind, title: s.title, subtitle: s.subtitle, thumb: s.thumb, addedAt: s.savedAt });
  }
  return out;
}

// Re-read automatically when data changes (like a song, create a playlist, save an album...)
// Only redraw when the Library content really changes. Before, EVERY SQLite change (playing a song → history write,
// changing a setting...) rebuilt the whole Library page; a hidden tab piled them up until opened → 400-600 ms hitch
let snap: { v: number; data: LibraryEntry[]; json: string } | null = null;
function librarySnapshot(): LibraryEntry[] {
  const v = dbVersion();
  if (snap && snap.v === v) return snap.data;
  const data = getLibrary();
  const json = JSON.stringify(data);
  if (snap && snap.json === json) {
    snap.v = v;
    return snap.data;
  }
  snap = { v, data, json };
  return data;
}
export function useLibrary(): LibraryEntry[] {
  return useSyncExternalStore(subscribeDb, librarySnapshot);
}
