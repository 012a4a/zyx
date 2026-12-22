// SoundCloud (Seas): search, play, "up next" and download, through the same public web API soundcloud.com itself uses.
// Unofficial, like YouTube Music's: it can break when SoundCloud changes its site.
//  - The site's own client id is read from its JavaScript once and kept; asked again when SoundCloud refuses it.
//  - Songs are HLS streams (AAC). The player plays the stream link directly. Effects (speed, bass...) and downloads
//    need a file: the stream's init piece and segments are fetched and joined, which makes a normal .m4a / .mp4 file.
//  - Encrypted (DRM) songs and 30-second previews are left out of results: they cannot be played.
// Song ids are "sc-<number>".
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { File as FsFile } from 'expo-file-system';
import type { Track } from '../data/mock';

const API = 'https://api-v2.soundcloud.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const HEADERS = { 'User-Agent': UA, Origin: 'https://soundcloud.com', Referer: 'https://soundcloud.com/' };
const ID_KEY = 'seas:scClientId';
const COLORS = ['#F26F23', '#D9551B', '#E8833A', '#C4501F'];

export const isSoundcloud = (id: string) => id.startsWith('sc-');
const rawId = (id: string) => id.slice(3);

let clientId: string | null = null;
let clientIdJob: Promise<string> | null = null;
async function getClientId(fresh = false): Promise<string> {
  if (!fresh && clientId) return clientId;
  if (!fresh && !clientId) {
    const saved = await AsyncStorage.getItem(ID_KEY).catch(() => null);
    if (saved) return (clientId = saved);
  }
  clientIdJob ??= (async () => {
    const html = await (await fetch('https://soundcloud.com/', { headers: HEADERS })).text();
    const scripts = [...html.matchAll(/src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)].map((m) => m[1]).reverse();
    for (const s of scripts) {
      const js = await (await fetch(s, { headers: HEADERS })).text();
      const m = /client_id\s*:\s*"([A-Za-z0-9]{32})"/.exec(js) ?? /client_id=([A-Za-z0-9]{32})/.exec(js);
      if (m) {
        clientId = m[1];
        AsyncStorage.setItem(ID_KEY, clientId).catch(() => {});
        return clientId;
      }
    }
    throw new Error('SoundCloud: could not find its client id');
  })().finally(() => (clientIdJob = null));
  return clientIdJob;
}

async function api(path: string, params: Record<string, string | number> = {}): Promise<any> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const id = await getClientId(attempt > 0);
    const q = Object.entries({ ...params, client_id: id })
      .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
      .join('&');
    const r = await fetch(`${API}${path}${path.includes('?') ? '&' : '?'}${q}`, { headers: HEADERS });
    if (r.status === 401 || r.status === 403) continue; // the client id changed: read it again
    if (!r.ok) throw new Error(`SoundCloud: HTTP ${r.status}`);
    return r.json();
  }
  throw new Error('SoundCloud refused the request');
}

type Raw = {
  id: number;
  title: string;
  duration: number;
  full_duration?: number;
  artwork_url?: string | null;
  policy?: string;
  user?: { username?: string; avatar_url?: string };
  publisher_metadata?: { artist?: string; album_title?: string } | null;
  media?: { transcodings?: { url: string; format: { protocol: string; mime_type: string } }[] };
  track_authorization?: string;
};

// a song listed twice would give two rows the same key
const once = (l: Track[]) => l.filter((x, i) => l.findIndex((y) => y.id === x.id) === i);
const playable = (t: Raw) =>
  t.policy !== 'BLOCK' && t.policy !== 'SNIP' && !!t.media?.transcodings?.some((x) => x.format.protocol === 'hls' || x.format.protocol === 'progressive');

function toTrack(t: Raw, i = 0): Track {
  const art = t.artwork_url || t.user?.avatar_url || undefined;
  return {
    id: `sc-${t.id}`,
    title: t.title,
    artist: t.publisher_metadata?.artist?.trim() || t.user?.username?.trim() || 'SoundCloud',
    album: t.publisher_metadata?.album_title || undefined,
    color: COLORS[i % COLORS.length],
    duration: Math.round((t.duration || 0) / 1000),
    thumb: art ? art.replace('-large.', '-t500x500.') : undefined,
  };
}

export async function searchSoundcloud(query: string, limit = 30): Promise<Track[]> {
  const r = await api('/search/tracks', { q: query, limit, linked_partitioning: 1 });
  return once(((r?.collection ?? []) as Raw[]).filter(playable).map(toTrack));
}

// "Up next" for a SoundCloud song: SoundCloud's own related songs
export async function soundcloudRelated(id: string, limit = 20): Promise<Track[]> {
  const r = await api(`/tracks/${rawId(id)}/related`, { limit });
  return once(((r?.collection ?? []) as Raw[]).filter(playable).map(toTrack));
}

// The song's stream link (an HLS playlist; a progressive MP3 when SoundCloud still has one). Valid for a few minutes
export async function soundcloudStreamUrl(id: string): Promise<{ url: string; hls: boolean }> {
  const list = (await api('/tracks', { ids: rawId(id) })) as Raw[];
  const t = list?.[0];
  if (!t) throw Object.assign(new Error('The song is no longer on SoundCloud'), { unavailable: true });
  const tcs = t.media?.transcodings ?? [];
  const tc =
    tcs.find((x) => x.format.protocol === 'progressive') ??
    tcs.find((x) => x.format.protocol === 'hls' && /mp4a|aac/.test(x.format.mime_type)) ??
    tcs.find((x) => x.format.protocol === 'hls');
  if (!tc) throw Object.assign(new Error('This SoundCloud song cannot be played outside SoundCloud (protected)'), { unavailable: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    const cid = await getClientId(attempt > 0);
    const r = await fetch(`${tc.url}${tc.url.includes('?') ? '&' : '?'}client_id=${cid}${t.track_authorization ? `&track_authorization=${t.track_authorization}` : ''}`, { headers: HEADERS });
    if (r.status === 401 || r.status === 403) continue;
    const j = await r.json().catch(() => null);
    if (j?.url) return { url: j.url, hls: tc.format.protocol === 'hls' };
    throw new Error(`SoundCloud: no stream link (HTTP ${r.status})`);
  }
  throw new Error('SoundCloud refused the stream link');
}

// Save the song as one file (for effects and downloads): init piece + every segment of the HLS playlist, in order
export async function downloadSoundcloud(id: string, target: FsFile, onProgress?: (done: number, total: number) => void): Promise<number> {
  const s = await soundcloudStreamUrl(id);
  const get = async (url: string) => {
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await fetch(url);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return new Uint8Array(await r.arrayBuffer());
      } catch (e) {
        if (attempt >= 2) throw e;
        await new Promise((res) => setTimeout(res, 600));
      }
    }
  };
  let parts: string[];
  if (!s.hls) parts = [s.url];
  else {
    const m3u8 = await (await fetch(s.url)).text();
    const base = s.url.slice(0, s.url.lastIndexOf('/') + 1);
    const abs = (u: string) => (/^https?:/.test(u) ? u : base + u);
    const init = /#EXT-X-MAP:URI="([^"]+)"/.exec(m3u8)?.[1];
    const segs = m3u8.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
    if (/#EXT-X-KEY:METHOD=(?!NONE)/.test(m3u8)) throw new Error('This SoundCloud song is encrypted');
    parts = [...(init ? [abs(init)] : []), ...segs.map(abs)];
  }
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for (let i = 0; i < parts.length; i++) {
    const b = await get(parts[i]);
    chunks.push(b);
    bytes += b.length;
    onProgress?.(i + 1, parts.length);
  }
  const all = new Uint8Array(bytes);
  let off = 0;
  for (const c of chunks) {
    all.set(c, off);
    off += c.length;
  }
  if (target.exists) target.delete();
  target.write(all);
  return bytes;
}
