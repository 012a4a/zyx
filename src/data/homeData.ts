// Data the Home blocks and the section pages (··· on a Home block) share: YouTube Music shelves loaded once and
// kept for 30 minutes, the disk-cached loader hook, the Trending chart, and the artist lookup by name.
import { useEffect, useState } from 'react';
import { loadTrendingSummed, trendingId, loadTrendingWeek } from './trending';
import { ONLINE } from '../backend/online';
import { cacheGet, cacheSet } from './db';
import { musicSupported, toTrack, ytmusic } from '../music/lazy';
import type { TrendingRange, TrendingRegion } from '../theme/types';
import type { Track } from './mock';

// ---------------------------------------------------------------------------
// Dữ liệu từ YouTube Music: tải một lần, dùng lại 30 phút (đổi tab qua lại không tải lại)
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
export const charts = (region: TrendingRegion) => once(`charts:${region}`, () => ytmusic().getChartShelves(region));
export const homeFeed = () => once('home', () => ytmusic().getHomeShelves());
export const explore = () => once('explore', () => ytmusic().getExploreShelves());

// Dùng chung cho các khối tải qua mạng.
// Có bản đã lưu trong máy thì hiện ngay (như Spotify), rồi tải bản mới chạy ngầm khi bản lưu đã cũ hơn `fresh`.
// Tải lỗi mà đang có bản lưu thì cứ giữ bản lưu, không báo lỗi.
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
    if (disk && Date.now() - disk.at < fresh && retry === 0) return; // bản lưu còn mới: không cần tải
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
    // Đã có bản lưu (dù cũ) thì chờ 4 giây rồi mới cập nhật ngầm, để lúc vừa mở app không có việc nặng nào làm dock bị đơ.
    // Chưa có gì để hiện thì tải ngay.
    const timer = disk && retry === 0 ? setTimeout(run, 4000) : (run(), null);
    return () => {
      dead = true;
      if (timer) clearTimeout(timer);
    };
  }, [key, retry, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ...state, retry: () => setRetry((r) => r + 1) };
}

// Trending: tìm playlist bảng xếp hạng hợp với khoảng thời gian trên trang Charts của YouTube Music
const RANGE_MATCH: Record<TrendingRange, RegExp> = {
  week: /week|tuần|weekly/i,
  month: /month|tháng|monthly/i,
  year: /year|năm|yearly|20\d\d/i,
};
export type TrendingData = { title: string; playlistId?: string; songs: Track[]; gathering?: { have: number; need: number } };
// 09/12: the region is the listener's country. A country without a chart (YouTube Music has one for about 60
// countries) answers with nothing or an error: the weekly chart then falls back to the global one.
export async function loadTrending(range: TrendingRange, region: TrendingRegion): Promise<TrendingData | null> {
  // Seas: the charts came from ZYX's server (YouTube Music's own Charts page no longer lists them), so no Trending
  if (!ONLINE) return null;
  if (range === 'week' && region !== 'ZZ') {
    const own = await loadTrendingIn(range, region).catch(() => null);
    if (own?.songs.length) return own;
  }
  const fresh = await loadTrendingIn(range, range === 'week' ? 'ZZ' : region).catch(() => null);
  if (fresh?.songs.length || range !== 'week') return fresh;
  // 09/12, later: YouTube Music's Charts page now answers with a notice instead of charts, so "nothing newer" is the
  // normal case until the server sync is repaired. An old week is better than an empty Trending row: the country's
  // last stored week, else the global one.
  for (const r of region === 'ZZ' ? ['ZZ'] : [region, 'ZZ']) {
    const old = await loadTrendingWeek(r, 50, true).catch(() => null);
    if (old?.songs.length) return { title: '', playlistId: trendingId(r, 'week'), songs: old.songs };
  }
  return null;
}
async function loadTrendingIn(range: TrendingRange, region: TrendingRegion): Promise<TrendingData | null> {
  if (range !== 'week') {
    const r = await loadTrendingSummed(range, region);
    return r && { title: '', playlistId: trendingId(region, range), ...r };
  }
  // Tuần: ưu tiên bảng "Top songs" của YouTube Charts server đã lưu; chưa có thì lấy từ trang Charts của YouTube Music
  try {
    const r = await loadTrendingSummed('week', region);
    if (r?.songs.length) return { title: '', playlistId: trendingId(region, 'week'), songs: r.songs };
  } catch (e) {
    console.warn('[trending] week', e);
  }
  const shelves = await charts(region);
  const cards = shelves.flatMap((s) => s.cards.map((c) => ({ ...c, shelf: s.title })));
  const lists = cards.filter((c) => c.kind === 'playlist');
  // Chọn đúng bảng BÀI HÁT (trang Charts còn có Top video, Top live performances...): bài hát được cộng điểm, video / live bị trừ
  const score = (c: (typeof lists)[number]) => {
    const txt = `${c.title} ${c.subtitle} ${c.shelf}`;
    return (/songs?|bài hát/i.test(txt) ? 3 : 0) + (RANGE_MATCH[range].test(txt) ? 1 : 0) - (/video|live|performance|shorts?|trending/i.test(txt) ? 5 : 0);
  };
  const best = [...lists].sort((a, b) => score(b) - score(a))[0];
  const pick = best && score(best) > 0 ? best : lists.find((c) => !/video|live|performance/i.test(`${c.title} ${c.shelf}`));
  if (pick) {
    const col = await ytmusic().getCollection('playlist', pick.id);
    return { title: pick.title, playlistId: pick.id, songs: col.songs.slice(0, 50).map(toTrack) };
  }
  // Có trang hiện thẳng bài hát thay vì playlist
  if (range === 'week') {
    const songs = cards.filter((c) => c.song).map((c) => toTrack(c.song!));
    if (songs.length) return { title: '', songs }; // tên hiển thị lấy từ bộ chữ (home.topWeekSongs)
  }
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

