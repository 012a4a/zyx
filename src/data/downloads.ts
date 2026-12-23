import { useEffect, useState, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import type { Track } from './mock';
import { getDownloads, kvGet, kvSet, setDownload } from './db';
import { ytmusic } from '../music/lazy';
import { log } from './applog';
import { rangeDownload } from './rangeDownload';
import { readFileTags } from './fileTags';

// Download songs to the device to listen offline.
// Files are saved in the app's Documents/downloads folder (iOS doesn't auto-clear it like the cache folder).
// Downloads the same kind of link the app streams (mp4 with audio, iPhone can play it), so playback is identical to online.

export type DownloadState = 'none' | 'downloading' | 'done';

const busy = new Set<string>();
let files: Map<string, string> | null = null; // song id → file name
const progress = new Map<string, number>(); // id → 0..1 while downloading
const listeners = new Set<() => void>();
let version = 0; // bumps on every change, so lists know when to redraw their rows
const emit = () => {
  version++;
  listeners.forEach((l) => l());
};

// 0..1 for a song being downloaded (0 if unknown)
export const downloadProgress = (id: string) => progress.get(id) ?? 0;

function fs() {
  return require('expo-file-system') as typeof import('expo-file-system');
}
function dir() {
  const { Directory, Paths } = fs();
  const d = new Directory(Paths.document, 'downloads');
  if (!d.exists) d.create({ intermediates: true, idempotent: true });
  return d;
}
function known() {
  if (!files) files = getDownloads();
  return files;
}

export function downloadState(id: string): DownloadState {
  if (busy.has(id)) return 'downloading';
  return known().has(id) ? 'done' : 'none';
}

// Path of the downloaded file (null if not downloaded, or the file is gone)
export function localUri(id: string): string | null {
  if (Platform.OS === 'web') return null;
  const name = known().get(id);
  if (!name) return null;
  try {
    const f = new (fs().File)(dir(), name);
    if (f.exists) return f.uri;
  } catch {}
  return null;
}

export async function download(t: Track): Promise<boolean> {
  if (Platform.OS === 'web' || busy.has(t.id) || known().has(t.id)) return known().has(t.id);
  busy.add(t.id);
  emit();
  try {
    // Audio only (mp4a), no video: 3-4x smaller than the 360p video version, and better sound
    const t0 = Date.now();
    const name = `${t.id.replace(/[^a-zA-Z0-9_-]/g, '_')}.${t.id.startsWith('ia-') ? 'mp3' : 'mp4'}`; // free music is MP3; iOS goes by the extension
    const target = new (fs().File)(dir(), name);
    let bytes = 0;
    // Download in chunks (see rangeDownload.ts).
    // Try 1: AUDIO-ONLY (3–4x smaller). YouTube often blocks downloading this (403) while still allowing playback.
    // Try 2: exactly what the player uses (360p mp4 with video + audio) — if it streams, this downloads
    let kind = 'audio';
    if (t.id.startsWith('sc-')) {
      // SoundCloud: the stream's segments joined into one file (music/soundcloud.ts)
      const { downloadSoundcloud } = require('../music/soundcloud') as typeof import('../music/soundcloud');
      progress.set(t.id, 0);
      bytes = await downloadSoundcloud(t.id, target, (done, total) => {
        progress.set(t.id, done / total);
        emit();
      });
      kind = 'SoundCloud';
    } else if (t.id.startsWith('ia-')) {
      // Free music (Internet Archive): a plain MP3 file
      const { archiveUrl } = require('../music/archive') as typeof import('../music/archive');
      progress.set(t.id, 0);
      bytes = await rangeDownload(archiveUrl(t.id), target, (done, total) => {
        if (!total) return;
        progress.set(t.id, done / total);
        emit();
      });
      kind = 'MP3';
    } else for (let attempt = 0; ; attempt++) {
      const muxed = attempt > 0;
      const info = await ytmusic().getAudio(t.id, undefined, muxed);
      try {
        progress.set(t.id, 0);
        bytes = await rangeDownload(info.url, target, (done, total) => {
          if (!total) return;
          const f = done / total;
          // redraw at most every 5%, so a long song doesn't redraw the list on every chunk
          if (f - (progress.get(t.id) ?? 0) < 0.05 && f < 1) return;
          progress.set(t.id, f);
          emit();
        });
        kind = muxed ? 'video file (mp4 360p)' : 'audio';
        break;
      } catch (e) {
        if (attempt >= 1 || !(e as { status?: number })?.status) throw e;
        log('music', `download: the audio-only file was blocked (${(e as Error).message}), downloading the video file — ${t.title}`);
      }
    }
    known().set(t.id, name);
    setDownload(t, name);
    log('music', `downloaded: ${t.title} (${kind}, ${(bytes / 1e6).toFixed(1)} MB, ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    return true;
  } catch (e) {
    console.warn('[download]', t.title, e);
    log('error', `download failed: ${t.title} — ${e instanceof Error ? e.message : String(e)}`);
    return false;
  } finally {
    busy.delete(t.id);
    progress.delete(t.id);
    emit();
  }
}

export function removeDownload(t: Track) {
  const name = known().get(t.id);
  if (name) {
    try {
      const f = new (fs().File)(dir(), name);
      if (f.exists) f.delete();
    } catch {}
  }
  known().delete(t.id);
  setDownload(t, null);
  emit();
}

// Screens that show download state use this hook to update automatically
export function useDownloads() {
  const [, setV] = useState(0);
  useEffect(() => {
    const l = () => setV((v) => v + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return downloadState;
}

// Changes whenever any download starts, moves or finishes (for list extraData / memo deps)
export function useDownloadVersion() {
  useDownloads();
  return version;
}

// ---- Show downloaded songs only (the "Downloaded" button in Library) ----
// On: Library only shows playlists with downloaded songs (Liked Songs + my playlists), and any opened playlist / album
// only shows downloaded songs. Off shows everything again. Remembered between launches
let onlyDownloaded: boolean | null = null; // read on first use (the database may not be ready when this file loads)
const onlyListeners = new Set<() => void>();
function getOnlyDownloaded(): boolean {
  if (onlyDownloaded === null) {
    try {
      onlyDownloaded = kvGet<boolean>('lib:onlyDownloaded') === true;
    } catch {
      onlyDownloaded = false;
    }
  }
  return onlyDownloaded;
}
export function setOnlyDownloaded(v: boolean) {
  onlyDownloaded = v;
  kvSet('lib:onlyDownloaded', v);
  onlyListeners.forEach((l) => l());
}
export function useOnlyDownloaded(): boolean {
  return useSyncExternalStore(
    (l) => {
      onlyListeners.add(l);
      return () => {
        onlyListeners.delete(l);
      };
    },
    getOnlyDownloaded
  );
}
export const isDownloaded = (id: string) => known().has(id);

// ---- Download a whole album / playlist (download button next to Play on the song list page) ----
// Runs here (outside the screen) so leaving the page keeps downloading. 2 songs at a time, failed ones are skipped and counted.
// key: list id (e.g. "yt:<id>"); each list has only one download run at a time
type Batch = { done: number; failed: number; total: number; cancelled: boolean };
const batches = new Map<string, Batch>();
export function batchOf(key: string): Batch | null {
  return batches.get(key) ?? null;
}
export async function downloadAll(key: string, tracks: Track[], label: string) {
  if (Platform.OS === 'web' || batches.has(key)) return;
  const todo = tracks.filter((t) => !known().has(t.id));
  if (!todo.length) return;
  const b: Batch = { done: 0, failed: 0, total: todo.length, cancelled: false };
  batches.set(key, b);
  emit();
  log('music', `download all "${label}": starting ${todo.length} songs`);
  const t0 = Date.now();
  let next = 0;
  const worker = async () => {
    while (!b.cancelled && next < todo.length) {
      const t = todo[next++];
      if (await download(t)) b.done++;
      else b.failed++;
      emit();
    }
  };
  await Promise.all([worker(), worker()]);
  batches.delete(key);
  emit();
  log(
    'music',
    `download all "${label}": ${b.cancelled ? 'stopped' : 'done'} — ${b.done}/${b.total} songs` +
      `${b.failed ? `, ${b.failed} failed` : ''} (${Math.round((Date.now() - t0) / 1000)} s)`
  );
}
// Stop the download run: the song in progress finishes, the rest are skipped
export function cancelBatch(key: string) {
  const b = batches.get(key);
  if (b) b.cancelled = true;
  emit();
}
// Delete the downloads of the whole list (still streamable)
export function removeAll(tracks: Track[]) {
  let n = 0;
  for (const t of tracks) {
    if (!known().has(t.id)) continue;
    removeDownload(t);
    n++;
  }
  if (n) log('music', `removed downloads: ${n} songs`);
}

// ---------- Your own music files (Seas) ----------
// A file picked from the phone (Files app, iCloud Drive...) is copied into the same folder as downloads and recorded
// like a downloaded song, under an id starting with "file-". Everything that plays a downloaded song then plays it
// too, fully offline: the queue, playlists, likes, the lock screen, and the speed / bass / 8D effects.
// Title, artist, album and cover come from the file's own tags (MP3, M4A, FLAC: data/fileTags.ts); a file without
// tags falls back to its name ("Artist - Title.mp3"). The cover is saved next to the song as <id>.jpg / .png.
export const isMyFile = (id: string) => id.startsWith('file-');
const MY_FILES_COLORS = ['#3B6FD8', '#1FA3A3', '#5B4FD9', '#2A8CC4', '#3C9D7A'];

function nameToTrack(fileName: string): { title: string; artist: string } {
  const base = fileName.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/_/g, ' ').trim();
  const m = base.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  return m ? { artist: m[1].trim(), title: m[2].trim() } : { artist: 'My files', title: base || 'Untitled' };
}

// How long the file plays (seconds), read by loading it in a silent player; 0 if that takes too long
async function fileDuration(uri: string): Promise<number> {
  const { createAudioPlayer } = require('expo-audio') as typeof import('expo-audio');
  const p = createAudioPlayer({ uri });
  try {
    for (let i = 0; i < 30; i++) {
      if (p.isLoaded && p.duration > 0) return Math.round(p.duration);
      await new Promise((r) => setTimeout(r, 100));
    }
    return 0;
  } finally {
    try {
      p.remove();
    } catch {}
  }
}

type AddFilesResult = { added: Track[]; failed: number } | 'cancelled';

// Pick audio files and add them to the library (and to the "My files" playlist, made on first use)
export async function addMusicFiles(): Promise<AddFilesResult> {
  const DocumentPicker = require('expo-document-picker') as typeof import('expo-document-picker');
  const pick = await DocumentPicker.getDocumentAsync({ type: 'audio/*', multiple: true, copyToCacheDirectory: true });
  if (pick.canceled || !pick.assets?.length) return 'cancelled';
  const { File } = fs();
  const added: Track[] = [];
  let failed = 0;
  for (const a of pick.assets) {
    try {
      const ext = (a.name.match(/\.([a-z0-9]{2,5})$/i)?.[1] ?? 'm4a').toLowerCase();
      const id = `file-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      const name = `${id}.${ext}`;
      const target = new File(dir(), name);
      new File(a.uri).copy(target);
      const named = nameToTrack(a.name);
      const tags = await readFileTags(target);
      let thumb: string | undefined;
      if (tags?.cover) {
        try {
          const pic = new File(dir(), `${id}.${tags.cover.mime === 'image/png' ? 'png' : 'jpg'}`);
          pic.write(tags.cover.bytes);
          thumb = pic.uri;
        } catch {}
      }
      const t: Track = {
        id,
        title: tags?.title || named.title,
        artist: tags?.artist || (tags?.title ? 'My files' : named.artist),
        album: tags?.album,
        thumb,
        color: MY_FILES_COLORS[added.length % MY_FILES_COLORS.length],
        duration: await fileDuration(target.uri),
      };
      setDownload(t, name);
      known().set(id, name);
      added.push(t);
    } catch (e) {
      failed++;
      log('error', `add music file "${a.name}": ${String((e as Error)?.message ?? e)}`);
    }
  }
  if (added.length) {
    const { addToPlaylist, createPlaylist, getPlaylists } = require('./db') as typeof import('./db');
    const pl = getPlaylists().find((p) => p.title === MY_FILES_PLAYLIST)?.id ?? createPlaylist(MY_FILES_PLAYLIST);
    for (const t of added) addToPlaylist(pl, t);
    emit();
  }
  log('music', `added ${added.length} music file(s)${failed ? `, ${failed} failed` : ''}`);
  return { added, failed };
}
const MY_FILES_PLAYLIST = 'My files';
