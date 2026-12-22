import './polyfills';
import { Innertube, Platform } from 'youtubei.js';

export interface Song {
  id: string;
  title: string;
  artist: string;
  album?: string;
  duration?: number; // giây
  thumb?: string;
}

export interface AudioInfo {
  url: string;
  client: string; // client của YouTube đã lấy được link
  mime: string;
  host: string;
}

export type Log = (msg: string) => void;

// youtubei.js không có sẵn bộ chạy JavaScript để giải mã link phát, nên mình cung cấp.
// Đây là điểm dễ hỏng nhất trong React Native (phụ thuộc Hermes có hỗ trợ `new Function` không).
Platform.shim.eval = async (data: any) => {
  return new Function(data.output)();
};

// Hai phiên YouTube:
//  - phiên "duyệt" (nhẹ): tìm kiếm, gợi ý, Home, album, nghệ sĩ... Không tải "player" của YouTube nên tạo gần như tức thì.
//  - phiên "phát" (nặng): chỉ dùng để lấy link phát nhạc. Phải tải và phân tích mã JavaScript player của YouTube
//    (để giải mã link) — việc này làm luồng JS bận khoảng 1 giây, nên chỉ làm khi thật sự phát bài đầu tiên,
//    không làm lúc mở app (trước đây làm lúc mở app nên vừa vào app là dock bị đơ một lúc).
let browsePromise: Promise<Innertube> | null = null;
let sessionPromise: Promise<Innertube> | null = null;

export function getBrowseSession(): Promise<Innertube> {
  if (!browsePromise) {
    browsePromise = Innertube.create({ retrieve_player: false }).catch((e) => {
      browsePromise = null; // cho phép thử lại
      throw e;
    });
  }
  return browsePromise;
}

export function getSession(log?: Log): Promise<Innertube> {
  if (!sessionPromise) {
    const t0 = Date.now();
    log?.('Starting an Innertube session...');
    // cache: lưu player đã phân tích vào file, lần mở app sau không phải phân tích lại
    const { FileCache } = require('./ytCache') as typeof import('./ytCache');
    sessionPromise = Innertube.create({ cache: new FileCache() })
      .then((yt) => {
        log?.(`Session ready (${Date.now() - t0} ms)`);
        sessionReady = true;
        return yt;
      })
      .catch((e) => {
        sessionPromise = null; // cho phép thử lại
        throw e;
      });
  }
  return sessionPromise;
}

// True once the play session exists (the YouTube player is ready)
let sessionReady = false;
export function hasSession() {
  return sessionReady;
}

// Startup warm-up: create the play session only when the YouTube player is already analysed, either on this
// phone (cache file) or by the GitHub Action (downloaded, ~70 KB). Otherwise do nothing: analysing it here blocks
// the JS thread for 10-15 s on Android, so that waits until the user plays the first song (Tyson's call, 30/11).
export async function warmSessionIfReady(): Promise<'ready' | 'cached' | 'downloaded' | 'skipped'> {
  if (sessionReady) return 'ready';
  const { FileCache } = require('./ytCache') as typeof import('./ytCache');
  const res = await fetch('https://www.youtube.com/iframe_api');
  const js = await res.text();
  const id = js.match(/player\\\/([0-9a-fA-F]{8})\\\//)?.[1];
  if (!id) return 'skipped';
  const cache = new FileCache();
  let how: 'cached' | 'downloaded' = 'cached';
  if (!cache.has(id)) {
    if (!(await cache.fetchRemote(id))) return 'skipped';
    how = 'downloaded';
  }
  await getSession();
  return how;
}

export async function searchSongs(query: string, log?: Log): Promise<Song[]> {
  const yt = await getBrowseSession();
  const t0 = Date.now();
  const res = await yt.music.search(query, { type: 'song' });
  const items = res.songs?.contents ?? [];
  log?.(`Search "${query}": ${items.length} results (${Date.now() - t0} ms)`);

  const songs: Song[] = [];
  for (const it of items) {
    if (!it.id) continue;
    songs.push({
      id: it.id,
      title: it.title ?? '—',
      artist: it.artists?.map((a) => a.name).join(', ') ?? it.author?.name ?? '',
      album: it.album?.name,
      duration: it.duration?.seconds,
      thumb: it.thumbnails?.[it.thumbnails.length - 1]?.url,
    });
  }
  return songs;
}

// Thử lần lượt vài client của YouTube, client nào cho link phát được thì dùng.
// Việc ghi lại client nào chạy được sẽ giúp biết nên giữ cách nào về sau.
const CLIENTS = ['IOS', 'ANDROID', 'TV', 'YTMUSIC', 'WEB'] as const;

// Chạy một việc nhưng không đợi quá ms: quá thì báo lỗi để chuyển sang cách khác (trước đây có client treo mãi → "Loading..." không dứt)
function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = setTimeout(() => reject(new Error(`${what}: over ${ms / 1000}s`)), ms);
    p.then(
      (v) => {
        clearTimeout(id);
        resolve(v);
      },
      (e) => {
        clearTimeout(id);
        reject(e);
      }
    );
  });
}
const CLIENT_TIMEOUT = 7000; // mỗi client tối đa 7 giây (lấy link + kiểm tra link)

// Nhớ client nào lấy link thành công lần gần nhất, lần sau thử nó ĐẦU TIÊN.
// Trước đây luôn thử theo thứ tự cố định: client đầu mà hỏng thì phải chờ nó hết thời gian (tới 7 giây) mới sang client sau,
// nên bài đầu tiên sau khi mở app hay phát chậm
const CLIENT_KEY = 'zyx:ytClient';
let preferredClient: string | null = null;
let preferredLoaded: Promise<void> | null = null;
function loadPreferredClient() {
  if (!preferredLoaded) {
    preferredLoaded = (async () => {
      try {
        const AsyncStorage = (require('@react-native-async-storage/async-storage') as typeof import('@react-native-async-storage/async-storage')).default;
        preferredClient = await AsyncStorage.getItem(CLIENT_KEY);
      } catch {}
    })();
  }
  return preferredLoaded;
}
function rememberClient(client: string) {
  if (client === preferredClient) return;
  preferredClient = client;
  try {
    const AsyncStorage = (require('@react-native-async-storage/async-storage') as typeof import('@react-native-async-storage/async-storage')).default;
    AsyncStorage.setItem(CLIENT_KEY, client).catch(() => {});
  } catch {}
}

// Lý do YouTube không cho phát (cần đăng nhập / bị nghi là bot / video bị chặn vùng...): "Streaming data not available"
// không nói gì, nên hỏi thêm thông tin video để ghi vào nhật ký
async function whyUnplayable(yt: Innertube, videoId: string): Promise<string> {
  try {
    const info = await withTimeout(yt.getBasicInfo(videoId, { client: 'IOS' } as any), 5000, 'ask why');
    const ps: any = (info as any).playability_status;
    if (!ps) return 'no reason given';
    return [ps.status, ps.reason, ps.error_screen?.subreason?.toString?.()].filter(Boolean).join(' · ') || 'no reason given';
  } catch (e) {
    return `could not ask why (${String((e as Error)?.message ?? e).slice(0, 80)})`;
  }
}

// Lấy link phát. Mọi client đều hỏng thì: ghi lý do YouTube đưa ra, tạo PHIÊN MỚI rồi thử lại một lần
// (phiên cũ có thể đã bị YouTube từ chối — trước đây phải tắt mở app mới hết)
export async function getAudio(videoId: string, log?: Log, muxed = false): Promise<AudioInfo> {
  try {
    return await getAudioOnce(videoId, log, muxed);
  } catch (e1) {
    let why = '';
    try {
      const yt = await getSession(log);
      why = await whyUnplayable(yt, videoId);
    } catch {}
    // Bài đã bị xoá / để riêng tư / chặn bản quyền: thử lại vô ích (log 21/11 16:40: "LOGIN_REQUIRED · This video is private"
    // → app thử thêm 7 client + tạo phiên mới mất mấy giây rồi vẫn báo lỗi). Báo ngay để trình phát chuyển bài.
    // (KHÔNG tính "Sign in to confirm you're not a bot": đó là YouTube chặn tạm, tạo phiên mới có thể hết)
    if (/private|removed|deleted|terminated|no longer available|not available|unavailable|copyright|riêng tư|bị xoá|không còn/i.test(why) && !/not a bot/i.test(why)) {
      log?.(`YouTube says: ${why}. The song cannot be played any more, not retrying`);
      throw Object.assign(new Error(`The song is no longer on YouTube: ${why}`), { unavailable: true });
    }
    // "Sign in to confirm you're not a bot": YouTube distrusts this network (Wi-Fi address, VPN). From now on every
    // song goes through the web clients with PO tokens (poToken.tsx), which is what passes that check
    if (/not a bot|LOGIN_REQUIRED/i.test(why) || /not a bot|LOGIN_REQUIRED/i.test(String((e1 as Error)?.message ?? e1))) {
      if (!poMode) log?.('YouTube asks to prove this is not a bot: switching to PO tokens');
      poMode = true;
    }
    log?.(`YouTube says: ${why}. New session, trying again...`);
    sessionPromise = null;
    try {
      return await getAudioOnce(videoId, log, muxed);
    } catch (e2) {
      throw new Error(`${String((e2 as Error)?.message ?? e2)}\nYouTube says: ${why}`);
    }
  }
}

// ---------- PO tokens (see poToken.tsx) ----------
// Turned on the first time YouTube answers "Sign in to confirm you're not a bot"; stays on until the app is closed
let poMode = false;
const PO_CLIENTS = ['MWEB', 'WEB'] as const;
const poSessions = new WeakSet<Innertube>(); // sessions that already carry a session token

// Give the play session a token bound to its visitor ID: YouTube then trusts its stream links (&pot=...)
async function ensureSessionPoToken(yt: Innertube, log?: Log) {
  if (poSessions.has(yt)) return;
  const visitor = yt.session.context.client.visitorData;
  if (!visitor) throw new Error('the session has no visitor ID');
  const { mintPoToken } = require('./poToken') as typeof import('./poToken');
  const t0 = Date.now();
  const token = await mintPoToken(visitor);
  yt.session.po_token = token;
  if (yt.session.player) yt.session.player.po_token = token;
  poSessions.add(yt);
  log?.(`PO token: session token ready (${Date.now() - t0} ms)`);
}

async function getAudioWithPoToken(yt: Innertube, videoId: string, log?: Log, muxed = false): Promise<AudioInfo> {
  await ensureSessionPoToken(yt, log);
  const { mintPoToken } = require('./poToken') as typeof import('./poToken');
  const videoToken = await mintPoToken(videoId); // bound to this song
  const errs: string[] = [];
  for (const client of PO_CLIENTS) {
    const t0 = Date.now();
    try {
      const format = await withTimeout(
        yt.getStreamingData(
          videoId,
          muxed
            ? { type: 'video+audio', quality: '360p', format: 'mp4', client, po_token: videoToken }
            : { type: 'audio', quality: 'best', format: 'mp4', client, po_token: videoToken }
        ),
        CLIENT_TIMEOUT,
        'get link'
      );
      const url = format.url;
      if (!url) throw new Error('no url');
      const ctrl = new AbortController();
      const probe = await withTimeout(fetch(url, { headers: { Range: 'bytes=0-1' }, signal: ctrl.signal }), 5000, 'check link').catch((e) => {
        ctrl.abort();
        throw e;
      });
      if (!probe.ok) throw new Error(`HTTP ${probe.status}`);
      log?.(`Client ${client} + PO token: got link (${Date.now() - t0} ms), ${format.mime_type}`);
      return { url, client: `${client}+PO`, mime: format.mime_type, host: new URL(url).host };
    } catch (e) {
      errs.push(`${client}: ${String((e as Error)?.message ?? e).slice(0, 100)}`);
    }
  }
  throw new Error(errs.join(' · '));
}

async function getAudioOnce(videoId: string, log?: Log, muxed = false): Promise<AudioInfo> {
  // First session on a slow Android phone can take 15 s to analyse the player (log OPPO CPH1911, 29/11): allow 45 s then
  const [yt] = await Promise.all([withTimeout(getSession(log), sessionReady ? 15000 : 45000, 'start session'), loadPreferredClient()]);
  const errors: string[] = [];

  // Lần 1: mọi client với chất lượng 360p. Lần 2 (bài không có bản 360p, ví dụ vài bài trong album): lấy bản tốt nhất có sẵn
  const attempts: { client: (typeof CLIENTS)[number]; quality: string }[] = [
    ...CLIENTS.map((client) => ({ client, quality: '360p' })),
    ...(muxed ? (['IOS', 'ANDROID'] as const).map((client) => ({ client, quality: 'best' })) : []),
  ];
  // Client chạy được lần trước lên đầu (giữ nguyên thứ tự còn lại)
  if (preferredClient) attempts.sort((a, b) => Number(b.client === preferredClient) - Number(a.client === preferredClient));
  const start = Date.now();
  // PO token mode: try the web clients with tokens first (the others keep failing while YouTube distrusts the network)
  if (poMode) {
    try {
      return await getAudioWithPoToken(yt, videoId, log, muxed);
    } catch (e) {
      const msg = String((e as Error)?.message ?? e).slice(0, 160);
      log?.(`PO token: ${msg}`);
      errors.push(`PO token: ${msg}`);
    }
  }
  for (const { client, quality } of attempts) {
    if (Date.now() - start > 25000) break; // tổng cộng tối đa ~25 giây rồi báo lỗi
    const t0 = Date.now();
    try {
      // type 'audio' và format 'mp4' (mp4a): định dạng iPhone phát được. webm/opus thì iOS không phát.
      const format = await withTimeout(
        yt.getStreamingData(
          videoId,
          muxed
            ? { type: 'video+audio', quality, format: 'mp4', client }
            : { type: 'audio', quality: 'best', format: 'mp4', client }
        ),
        CLIENT_TIMEOUT,
        'get link'
      );
      const url = format.url;
      if (!url) throw new Error('no url');
      // Kiểm tra link có tải được không (lấy 2 byte đầu). Link treo thì bỏ sau vài giây
      const ctrl = new AbortController();
      const probe = await withTimeout(
        fetch(url, { headers: { Range: 'bytes=0-1' }, signal: ctrl.signal }),
        Math.max(2500, CLIENT_TIMEOUT - (Date.now() - t0)),
        'check link'
      ).catch((e) => {
        ctrl.abort();
        throw e;
      });
      log?.(`Client ${client}: link check, HTTP ${probe.status}`);
      if (!probe.ok) throw new Error(`HTTP ${probe.status}`);
      const host = new URL(url).host;
      log?.(`Client ${client}: got link (${Date.now() - t0} ms), ${format.mime_type}`);
      rememberClient(client);
      return { url, client, mime: format.mime_type, host };
    } catch (e) {
      const msg = String((e as Error)?.message ?? e).slice(0, 120);
      log?.(`Client ${client} (${quality}): error - ${msg}`);
      errors.push(`${client}/${quality}: ${msg}`);
    }
  }
  throw new Error('No client could get a playback link.\n' + errors.join('\n'));
}

// ---------- Gợi ý trong lúc gõ (giống ô tìm kiếm của YouTube Music) ----------
// Trả về hai thứ: các từ khoá gợi ý, và các bài hát / nghệ sĩ / album khớp luôn với chữ đang gõ.
export type SuggestKind = 'song' | 'video' | 'artist' | 'album' | 'playlist';

export interface SuggestItem {
  kind: SuggestKind;
  id: string;
  title: string;
  subtitle: string;
  thumb?: string;
  song?: Song; // chỉ có với bài hát / video (phát được ngay)
}

export interface Suggestions {
  queries: string[];
  items: SuggestItem[];
}

const SUGGEST_KINDS: SuggestKind[] = ['song', 'video', 'artist', 'album', 'playlist'];

export async function getSuggestions(input: string): Promise<Suggestions> {
  const yt = await getBrowseSession();
  const sections = await yt.music.getSearchSuggestions(input);
  const queries: string[] = [];
  const items: SuggestItem[] = [];
  for (const section of sections) {
    for (const node of section.contents as any[]) {
      if (node.type === 'SearchSuggestion' || node.type === 'HistorySuggestion') {
        const q: string = node.suggestion?.toString?.() ?? '';
        if (q && !queries.includes(q)) queries.push(q);
        continue;
      }
      if (node.type !== 'MusicResponsiveListItem') continue;
      const kind = node.item_type as SuggestKind;
      if (!SUGGEST_KINDS.includes(kind) || !node.id) continue;
      const title: string = node.title ?? node.name ?? '';
      const artist: string = node.artists?.map((a: { name: string }) => a.name).join(', ') ?? node.author?.name ?? '';
      const thumbs = node.thumbnails ?? [];
      const thumb: string | undefined = thumbs[thumbs.length - 1]?.url;
      const subtitle: string = node.subtitle?.toString?.() || artist;
      const playable = kind === 'song' || kind === 'video';
      items.push({
        kind,
        id: node.id,
        title,
        subtitle,
        thumb,
        song: playable ? { id: node.id, title, artist, duration: node.duration?.seconds, thumb } : undefined,
      });
    }
  }
  return { queries, items };
}

// ---------- Danh sách "Up next" / radio của YouTube Music ----------
// Dùng để tự phát tiếp các bài liên quan khi hết hàng đợi. Bài đầu tiên thường chính là bài đang phát.
// Words in a title that say a user-uploaded video is still a song (cover, live, remix, lyric video, karaoke…)
const MUSIC_WORDS = /\b(official|mv|m\/v|audio|lyrics?|lyric video|cover|remix|live|acoustic|karaoke|instrumental|ft\.?|feat\.?|prod\.?|sped up|slowed|nightcore|beat|ost|music video|vietsub|lofi|lo-fi)\b/i;

// Core of a title for spotting versions of the same song: "Ravyn Lenae - Love Me Not [Slowed + Reverb]" → "lovemenot"
export function coreTitle(t: string): string {
  const noise = /\b(official|music video|mv|m\/v|audio|lyrics?|lyric video|visuali[sz]er|sped up|slowed|reverb|nightcore|remix|cover|ft\.?|feat\.?).*$/i;
  const clean = (x: string) => x.replace(noise, '').replace(/đ/g, 'd').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');
  const parts = t.toLowerCase().replace(/[\[(（【][^\])）】]*[\])）】]/g, ' ').split(' - ').map(clean).filter(Boolean);
  return parts[parts.length - 1] ?? ''; // "artist - title": the title is the last part that is not just "lyrics" etc.
}

export async function getUpNext(videoId: string): Promise<Song[]> {
  const yt = await getBrowseSession();
  const panel = await yt.music.getUpNext(videoId, true);
  const out: Song[] = [];
  const dropped: string[] = [];
  // 08/12 (Tyson): the radio of a song is full of re-uploads of that same song (slowed, sped up, lyrics videos).
  // Skip anything whose title is the seed's title, and keep only one item per title
  const items = ((panel?.contents ?? []) as any[]).map((raw) => (raw?.type === 'PlaylistPanelVideoWrapper' ? raw.primary : raw));
  const seed = items.find((v) => v?.video_id === videoId);
  const seen = new Set<string>();
  const seedCore = seed ? coreTitle(seed.title?.toString?.() ?? '') : '';
  if (seedCore.length >= 3) seen.add(seedCore);
  let variants = 0;
  for (const v of items) {
    if (!v || v.type !== 'PlaylistPanelVideo' || !v.video_id) continue;
    if (v.video_id === videoId) continue;
    const core = coreTitle(v.title?.toString?.() ?? '');
    if (core.length >= 3 && (seen.has(core) || (seedCore.length >= 6 && core.includes(seedCore)))) {
      variants++;
      continue;
    }
    // Music only (reports 07/12: after a song, Autoplay went on to a podcast, a film review, a vlog).
    // youtubei.js counts any channel in the byline as an "artist", so a talk video also has artists: the reliable signal
    // is YouTube Music's own type of the item: ATV = song, OMV = official video, OFFICIAL_SOURCE_MUSIC = label upload,
    // UGC = anyone's upload (covers, but also vlogs and reviews), PODCAST_EPISODE = podcast.
    const secs = v.duration?.seconds ?? 0;
    const title: string = v.title?.toString?.() ?? '';
    const type: string | undefined = v.endpoint?.payload?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType;
    let keep: boolean;
    if (type === 'MUSIC_VIDEO_TYPE_PODCAST_EPISODE') keep = false;
    else if (type === 'MUSIC_VIDEO_TYPE_UGC') keep = !!v.album || (MUSIC_WORDS.test(title) && secs >= 60 && secs <= 10 * 60);
    else if (type) keep = !!v.album || secs <= 15 * 60; // a song / official video; very long ones are compilations
    else keep = (!!v.album || secs <= 8 * 60) && secs <= 15 * 60; // type missing: the old rule
    if (!keep) {
      dropped.push(`${title.slice(0, 24)} [${(type ?? '?').replace('MUSIC_VIDEO_TYPE_', '')} ${Math.round(secs / 60)}m]`);
      continue;
    }
    if (core.length >= 3) seen.add(core);
    const thumbs = v.thumbnail ?? [];
    out.push({
      id: v.video_id,
      title: title || '—',
      artist: v.artists?.map((a: { name: string }) => a.name).join(', ') || v.author || '',
      album: v.album?.name,
      duration: v.duration?.seconds,
      thumb: thumbs[thumbs.length - 1]?.url,
    });
  }
  // so the log shows what was skipped and why (and whether the type is there at all)
  if (variants) {
    try {
      (require('../data/applog') as typeof import('../data/applog')).log('music', `radio: skipped ${variants} versions of the same song`);
    } catch {}
  }
  if (dropped.length) {
    try {
      (require('../data/applog') as typeof import('../data/applog')).log('music', `radio: skipped ${dropped.length} non-music: ${dropped.slice(0, 5).join(' · ')}`);
    } catch {}
  }
  return out;
}
// ---------- Dữ liệu cho Home và trang playlist/album ----------
// Viết kiểu "chịu lỗi": YouTube đổi cấu trúc thì phần nào không đọc được sẽ bị bỏ qua, không làm sập cả trang.
export type CardKind = 'song' | 'video' | 'album' | 'playlist' | 'artist';

export interface Card {
  kind: CardKind;
  id: string;
  title: string;
  subtitle: string;
  thumb?: string;
  song?: Song; // chỉ có với bài hát / video
}

export interface Shelf {
  title: string;
  cards: Card[];
}

export interface Collection {
  title: string;
  subtitle: string; // ví dụ "EP • 2025" hoặc "Playlist • 50 bài"
  thumb?: string;
  songs: Song[];
  // Nghệ sĩ / người tạo hiện dưới tên (ảnh tròn nhỏ + tên, bấm để mở trang nghệ sĩ)
  owner?: { name: string; id?: string; thumb?: string };
}

// Người tạo / nghệ sĩ trong phần đầu trang album / playlist
function ownerOf(h: any): Collection['owner'] {
  const t = h?.strapline_text_one;
  const name = str(t);
  if (!name) return undefined;
  const ep = t?.endpoint ?? t?.runs?.find((r: any) => r?.endpoint)?.endpoint;
  const id: string | undefined = ep?.payload?.browseId;
  return { name, id, thumb: lastThumb(h?.strapline_thumbnail) };
}

const CARD_KINDS: CardKind[] = ['song', 'video', 'album', 'playlist', 'artist'];
const str = (v: any): string => (v == null ? '' : typeof v === 'string' ? v : v.toString?.() ?? '');
const lastThumb = (v: any): string | undefined => {
  const arr: any[] = Array.isArray(v) ? v : v?.contents ?? [];
  return arr[arr.length - 1]?.url;
};
const artistsOf = (n: any): string =>
  n?.artists?.map((a: { name: string }) => a.name).join(', ') || n?.author?.name || n?.authors?.map((a: { name: string }) => a.name).join(', ') || '';

function toCard(n: any): Card | null {
  if (!n || (n.type !== 'MusicTwoRowItem' && n.type !== 'MusicResponsiveListItem')) return null;
  const kind = n.item_type as CardKind;
  if (!CARD_KINDS.includes(kind) || !n.id) return null;
  const title = str(n.title) || str(n.name);
  const artist = artistsOf(n);
  const thumb = n.type === 'MusicTwoRowItem' ? lastThumb(n.thumbnail) : lastThumb(n.thumbnails);
  const subtitle = str(n.subtitle) || artist;
  const playable = kind === 'song' || kind === 'video';
  return {
    kind,
    id: n.id,
    title,
    subtitle,
    thumb,
    song: playable ? { id: n.id, title, artist, duration: n.duration?.seconds, thumb } : undefined,
  };
}

function toShelves(sections: any[] | undefined): Shelf[] {
  const out: Shelf[] = [];
  for (const s of sections ?? []) {
    if (s?.type !== 'MusicCarouselShelf') continue;
    const cards = (s.contents ?? []).map(toCard).filter((c: Card | null): c is Card => !!c);
    if (cards.length) out.push({ title: str(s.header?.title) || 'YouTube Music', cards });
  }
  return out;
}

// Trang chủ YouTube Music (chưa đăng nhập: nội dung chung theo khu vực)
export async function getHomeShelves(): Promise<Shelf[]> {
  const yt = await getBrowseSession();
  const feed = await yt.music.getHomeFeed();
  return toShelves(feed.sections as any[]);
}

// Trang Khám phá: mới phát hành, tâm trạng & thể loại...
export async function getExploreShelves(): Promise<Shelf[]> {
  const yt = await getBrowseSession();
  const ex = await yt.music.getExplore();
  return toShelves(ex.sections as any[]);
}

// Bảng xếp hạng theo quốc gia (mặc định Việt Nam). Trả về các kệ trên trang Charts của YouTube Music.
export async function getChartShelves(country = 'VN'): Promise<Shelf[]> {
  const yt = await getBrowseSession();
  const res: any = await yt.actions.execute('/browse', {
    browseId: 'FEmusic_charts',
    formData: { selectedValues: [country] },
    client: 'YTMUSIC',
    parse: true,
  });
  return toShelves(res?.contents_memo?.get('MusicCarouselShelf'));
}

// ---------- Thể loại & tâm trạng (Moods & genres của YouTube Music) ----------
export interface Genre {
  title: string;
  params: string; // mã để mở trang của thể loại
  color: string; // màu dải bên trái ô trên YouTube Music, dùng làm màu ô
}
export interface GenreGroup {
  title: string; // ví dụ "Moods & moments", "Genres"
  items: Genre[];
}

const txt = (t: any): string => (t?.runs ? t.runs.map((r: any) => r?.text ?? '').join('') : t?.simpleText ?? '');
// Màu YouTube gửi dạng số ARGB (ví dụ 4282023999) → "#rrggbb"
const argb = (n: any): string | null => (typeof n === 'number' ? '#' + (n & 0xffffff).toString(16).padStart(6, '0') : null);

function genreOf(b: any): Genre | null {
  const ep = b?.clickCommand?.browseEndpoint;
  const title = txt(b?.buttonText);
  if (!ep?.params || !title) return null;
  return { title, params: ep.params, color: argb(b?.solid?.leftStripeColor) ?? '#555555' };
}

// Danh sách thể loại và tâm trạng. Đọc thẳng dữ liệu gốc (thư viện bỏ mất màu của ô)
export async function getGenres(): Promise<GenreGroup[]> {
  const yt = await getBrowseSession();
  const res: any = await yt.actions.execute('/browse', { browseId: 'FEmusic_moods_and_genres', client: 'YTMUSIC' });
  const data = res?.data ?? res;
  const sections: any[] =
    data?.contents?.singleColumnBrowseResultsTabRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents ?? [];
  const groups: GenreGroup[] = [];
  for (const s of sections) {
    const g = s?.gridRenderer;
    if (!g) continue;
    const items = (g.items ?? []).map((i: any) => genreOf(i?.musicNavigationButtonRenderer)).filter(Boolean) as Genre[];
    if (items.length) groups.push({ title: txt(g.header?.gridHeaderRenderer?.title), items });
  }
  // Cấu trúc khác dự kiến: gom hết các nút tìm được thành một nhóm
  if (!groups.length) {
    const found: Genre[] = [];
    const walk = (o: any) => {
      if (!o || typeof o !== 'object') return;
      if (o.musicNavigationButtonRenderer) {
        const g = genreOf(o.musicNavigationButtonRenderer);
        if (g) found.push(g);
        return;
      }
      for (const k in o) walk(o[k]);
    };
    walk(data);
    if (found.length) groups.push({ title: '', items: found });
  }
  if (!groups.length) throw new Error('No genres');
  return groups;
}

// Một ô playlist / album / nghệ sĩ dạng dữ liệu gốc (musicTwoRowItemRenderer)
function rawCard(r: any): Card | null {
  const ep = r?.navigationEndpoint?.browseEndpoint;
  const id: string | undefined = ep?.browseId;
  const flex = (i: number) => r?.flexColumns?.[i]?.musicResponsiveListItemFlexColumnRenderer?.text;
  const title = txt(r?.title) || txt(flex(0));
  if (!id || !title) return null;
  const pageType: string = ep?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType ?? '';
  const kind: CardKind | null =
    pageType.includes('ALBUM') || id.startsWith('MPRE') ? 'album'
    : pageType.includes('ARTIST') || id.startsWith('UC') ? 'artist'
    : pageType.includes('PLAYLIST') || id.startsWith('VL') ? 'playlist'
    : null;
  if (!kind) return null;
  const thumbs: any[] = (r?.thumbnailRenderer ?? r?.thumbnail)?.musicThumbnailRenderer?.thumbnail?.thumbnails ?? [];
  return { kind, id: kind === 'playlist' ? id.replace(/^VL/, '') : id, title, subtitle: txt(r?.subtitle) || txt(flex(1)), thumb: thumbs[thumbs.length - 1]?.url };
}

// Tìm chữ tiêu đề đầu tiên trong phần header của một kệ (cấu trúc header mỗi loại kệ mỗi khác)
function headerTitle(h: any): string {
  if (!h || typeof h !== 'object') return '';
  if (h.title && (h.title.runs || h.title.simpleText)) return txt(h.title);
  for (const k in h) {
    const v = headerTitle(h[k]);
    if (v) return v;
  }
  return '';
}

// Đi khắp dữ liệu gốc, gom mọi danh sách có ô playlist / album (musicTwoRowItemRenderer) thành từng kệ.
// Không phụ thuộc đường dẫn cố định nên YouTube đổi bố cục trang (một cột / hai cột, kệ thường / kệ ảnh lớn / lưới) vẫn đọc được
function rawShelves(root: any): Shelf[] {
  const out: Shelf[] = [];
  const walk = (o: any) => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) return o.forEach(walk);
    const list: any[] | undefined = Array.isArray(o.contents) ? o.contents : Array.isArray(o.items) ? o.items : undefined;
    const itemOf = (i: any) => i?.musicTwoRowItemRenderer ?? i?.musicResponsiveListItemRenderer;
    if (list && list.some(itemOf)) {
      const cards = list.map((i) => rawCard(itemOf(i))).filter((c): c is Card => !!c);
      if (cards.length) out.push({ title: headerTitle(o.header), cards });
      return;
    }
    for (const k in o) walk(o[k]);
  };
  walk(root);
  return out;
}

// Trang một thể loại: các kệ playlist (nổi bật, cộng đồng...) của thể loại đó.
export async function getGenre(params: string): Promise<Shelf[]> {
  const yt = await getBrowseSession();
  const res: any = await yt.actions.execute('/browse', { browseId: 'FEmusic_moods_and_genres_category', params, client: 'YTMUSIC' });
  const data = res?.data ?? res;
  let shelves = rawShelves(data?.contents ?? data);
  // Dự phòng: đọc qua thư viện
  if (!shelves.length) {
    try {
      const parsed: any = await yt.actions.execute('/browse', { browseId: 'FEmusic_moods_and_genres_category', params, client: 'YTMUSIC', parse: true });
      const memo = parsed?.contents_memo;
      shelves = toShelves(memo?.get('MusicCarouselShelf'));
      for (const g of (memo?.get('Grid') ?? []) as any[]) {
        const cards = (g.items ?? []).map(toCard).filter((c: Card | null): c is Card => !!c);
        if (cards.length) shelves.push({ title: str(g.header?.title) || '', cards });
      }
    } catch {}
  }
  if (!shelves.length) {
    // In ra một đoạn dữ liệu để biết YouTube đang trả về gì (gửi đoạn log này để sửa)
    console.warn('[genre] raw', JSON.stringify(data).slice(0, 1500));
    throw new Error('The genre page is empty');
  }
  return shelves;
}

function songsFrom(items: any[] | undefined): Song[] {
  const out: Song[] = [];
  for (const n of items ?? []) {
    if (n?.type !== 'MusicResponsiveListItem' || !n.id) continue;
    out.push({
      id: n.id,
      title: str(n.title),
      artist: artistsOf(n),
      album: n.album?.name,
      duration: n.duration?.seconds,
      thumb: lastThumb(n.thumbnails),
    });
  }
  return out;
}

// Danh sách bài của một playlist hoặc album trên YouTube Music
export async function getCollection(kind: 'playlist' | 'album', id: string, maxSongs = 200): Promise<Collection> {
  const yt = await getBrowseSession();
  if (kind === 'album') {
    let a: any;
    try {
      a = await yt.music.getAlbum(id);
    } catch (e) {
      // Some albums come back in a layout youtubei.js can't read ("No contents found in the response", log 07/12:
      // GREY D's "ÁNH SÁNG • MÀN ĐÊM"). Every album also has an audio playlist (OLAK5uy_…): find it in the raw
      // album page and open the album as that playlist
      const raw: any = await yt.actions.execute('/browse', { browseId: id, client: 'YTMUSIC' }).catch(() => null);
      const m = raw ? JSON.stringify(raw.data ?? raw).match(/"playlistId":"(OLAK5uy_[A-Za-z0-9_-]+)"/) : null;
      if (!m) throw e;
      return getCollection('playlist', m[1], maxSongs);
    }
    const h = a.header;
    const thumb = lastThumb(h?.thumbnail);
    // Bài trong album thường không có ảnh riêng: dùng ảnh album
    const songs = songsFrom(a.contents).map((s) => ({ ...s, thumb: s.thumb ?? thumb, album: s.album ?? str(h?.title) }));
    return { title: str(h?.title), subtitle: str(h?.subtitle), thumb, songs, owner: ownerOf(h) };
  }
  const p: any = await yt.music.getPlaylist(id);
  const h = p.header;
  let songs = songsFrom(p.items);
  // Playlist dài: tải thêm vài trang (tối đa ~200 bài) để đủ dùng mà không quá chậm
  let page = p;
  for (let i = 0; i < Math.ceil(maxSongs / 100) && page.has_continuation && songs.length < maxSongs; i++) {
    try {
      page = await page.getContinuation();
      songs = songs.concat(songsFrom(page.items));
    } catch {
      break;
    }
  }
  return {
    title: str(h?.title),
    subtitle: str(h?.subtitle) || str(h?.second_subtitle),
    thumb: lastThumb(h?.thumbnail),
    songs: songs.slice(0, maxSongs), // the last page can run past the limit
    owner: ownerOf(h),
  };
}

// ---------- Tìm kiếm theo loại: Tất cả / Bài hát / Album / Nghệ sĩ ----------
export type SearchKind = 'all' | 'song' | 'album' | 'artist' | 'youtube' | 'soundcloud' | 'free'; // soundcloud / free (Internet Archive): Seas, see SearchScreen // youtube: video thường trên YouTube (mix, remix tổng hợp...)
export interface SearchResults {
  top?: Card; // "Kết quả hàng đầu" của YouTube Music (thường đúng nhất)
  songs: Song[]; // bài hát chính thức
  videos: Song[]; // video ca nhạc (nhiều bài Việt chỉ có dạng video, không có bản "bài hát")
  albums: Card[];
  artists: Card[];
}

// Một dòng kết quả (MusicResponsiveListItem) thành thẻ album / nghệ sĩ / playlist
function listCard(n: any): Card | null {
  if (n?.type !== 'MusicResponsiveListItem' || !n.id) return null;
  const kind = n.item_type as CardKind;
  if (kind !== 'album' && kind !== 'artist' && kind !== 'playlist') return null;
  const title = str(n.title) || str(n.name) || str(n.author?.name);
  if (!title) return null;
  const thumb = lastThumb(n.thumbnails);
  let subtitle = '';
  if (kind === 'album') subtitle = [artistsOf(n), n.year].filter(Boolean).join(' • ');
  else if (kind === 'artist') subtitle = n.subscribers || '';
  else subtitle = artistsOf(n) || str(n.item_count);
  return { kind, id: n.id, title, subtitle, thumb };
}

const toSong = (n: any): Song => ({
  id: n.id,
  title: str(n.title) || '—',
  artist: artistsOf(n),
  album: n.album?.name,
  duration: n.duration?.seconds,
  thumb: lastThumb(n.thumbnails),
});

// Chia các dòng kết quả vào bài hát / video / album / nghệ sĩ theo loại của từng dòng
// (không dựa vào tên kệ "Songs", "Albums"... vì tên kệ đổi theo ngôn ngữ)
function collect(nodes: any[], into: SearchResults) {
  for (const n of nodes) {
    if (n?.type !== 'MusicResponsiveListItem' || !n.id) continue;
    if (n.item_type === 'song' || n.item_type === 'video') {
      const list = n.item_type === 'song' ? into.songs : into.videos;
      if (!list.some((s) => s.id === n.id)) list.push(toSong(n));
      continue;
    }
    const c = listCard(n);
    if (!c) continue;
    const list = c.kind === 'album' ? into.albums : c.kind === 'artist' ? into.artists : null;
    if (list && !list.some((x) => x.id === c.id)) list.push(c);
  }
}

// Thẻ "Kết quả hàng đầu" (MusicCardShelf): đọc xem nó là bài/video (có videoId) hay nghệ sĩ/album (có browseId)
function topCard(shelf: any): Card | undefined {
  const p = shelf?.on_tap?.payload ?? {};
  const title = str(shelf?.title);
  if (!title) return undefined;
  const subtitle = str(shelf?.subtitle);
  const thumb = lastThumb(shelf?.thumbnail?.contents ?? shelf?.thumbnail);
  if (p.videoId) {
    // Dòng phụ dạng "Bài hát • Ca sĩ • Album" hoặc "Video • Ca sĩ • 12 Tr lượt xem"
    const parts = subtitle.split(' • ');
    const artist = parts.length > 1 ? parts[1] : parts[0] ?? '';
    return { kind: 'song', id: p.videoId, title, subtitle, thumb, song: { id: p.videoId, title, artist, thumb } };
  }
  const pageType: string = p.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType ?? '';
  if (p.browseId && pageType.includes('ARTIST')) return { kind: 'artist', id: p.browseId, title, subtitle, thumb };
  if (p.browseId && pageType.includes('ALBUM')) return { kind: 'album', id: p.browseId, title, subtitle, thumb };
  return undefined;
}

// Tìm theo một loại, kèm thêm một trang nữa nếu có (mỗi trang YouTube trả khoảng 20 kết quả)
async function searchFiltered(yt: Innertube, query: string, type: 'song' | 'video' | 'album' | 'artist', into: SearchResults, pages = 1) {
  let res: any = await yt.music.search(query, { type });
  for (const section of (res.contents ?? []) as any[]) {
    if (section?.type === 'MusicShelf') collect(section.contents ?? [], into);
  }
  for (let i = 1; i < pages && res?.has_continuation; i++) {
    try {
      res = await res.getContinuation();
      collect((res.contents?.contents ?? []) as any[], into);
    } catch {
      break;
    }
  }
}

// Mã video trong link YouTube (youtube.com/watch?v=, youtu.be/, /shorts/, music.youtube.com...) hoặc mã 11 ký tự
export function youtubeId(text: string): string | null {
  const q = text.trim();
  const m = q.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

// Một video YouTube thường → Song (chỉ lấy tiếng + ảnh khi phát, không lấy hình)
function videoSong(v: any): Song | null {
  // Video (kiểu cũ) có video_id; LockupView (kiểu mới của YouTube) có content_id + metadata.title
  const id: string | undefined = v?.video_id ?? v?.content_id ?? v?.id;
  if (!id || typeof id !== 'string' || id.length !== 11) return null;
  if (v?.content_type && v.content_type !== 'VIDEO') return null;
  const title = v.title?.toString?.() ?? v.title?.text ?? v.metadata?.title?.toString?.() ?? '';
  if (!title) return null;
  const secs = Number(v.duration?.seconds ?? 0);
  return {
    id,
    title,
    artist: v.author?.name ?? v.short_byline_text?.toString?.() ?? 'YouTube',
    duration: Number.isFinite(secs) && secs > 0 ? secs : undefined,
    thumb: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
  };
}

// Tìm video trên YouTube thường (không phải YouTube Music). Dán link thì trả về đúng video đó (đứng đầu)
async function searchYouTube(yt: Innertube, query: string, out: SearchResults) {
  const id = youtubeId(query);
  const seen = new Set<string>();
  const add = (list: any[]) => {
    for (const v of list) {
      const sng = videoSong(v);
      if (sng && !seen.has(sng.id)) {
        seen.add(sng.id);
        out.videos.push(sng);
      }
    }
  };
  let res: any = await yt.search(id ?? query, { type: 'video' });
  add(res.videos ?? []);
  if (id) {
    // Video của link lên đầu; tìm không ra thì vẫn cho phát bằng mã video
    const k = out.videos.findIndex((x) => x.id === id);
    if (k > 0) out.videos.unshift(out.videos.splice(k, 1)[0]);
    else if (k < 0) out.videos.unshift({ id, title: 'YouTube video', artist: 'YouTube', thumb: `https://i.ytimg.com/vi/${id}/mqdefault.jpg` });
    return;
  }
  for (let i = 0; i < 2 && res?.has_continuation; i++) {
    try {
      res = await res.getContinuation();
      add(res.videos ?? []);
    } catch {
      break;
    }
  }
  if (!out.videos.length) throw Object.assign(new Error('No results'), { noResults: true });
}

export async function searchMusic(query: string, kind: SearchKind): Promise<SearchResults> {
  const out: SearchResults = { songs: [], videos: [], albums: [], artists: [] };
  const yt = await getBrowseSession();
  if (kind === 'youtube') {
    await searchYouTube(yt, query, out);
    return out;
  }
  if (kind === 'song') {
    // Bài hát và video ca nhạc tìm song song: nhiều bài chỉ có trên YouTube dưới dạng video
    await Promise.all([
      searchFiltered(yt, query, 'song', out, 2).catch(() => {}),
      searchFiltered(yt, query, 'video', out, 1).catch(() => {}),
    ]);
    if (!out.songs.length && !out.videos.length) throw Object.assign(new Error('No results'), { noResults: true });
    return out;
  }
  if (kind === 'album' || kind === 'artist') {
    await searchFiltered(yt, query, kind, out, 2);
    return out;
  }
  const res: any = await yt.music.search(query);
  for (const section of (res.contents ?? []) as any[]) {
    if (section?.type === 'MusicCardShelf') {
      out.top = out.top ?? topCard(section);
      collect(section.contents ?? [], out);
    } else if (section?.type === 'MusicShelf') {
      collect(section.contents ?? [], out);
    }
  }
  return out;
}

// Playlists for a query (Home "For right now", 08/12): YouTube Music's playlist filter, playlist cards only
export async function searchPlaylists(query: string): Promise<Card[]> {
  const yt = await getBrowseSession();
  const res: any = await yt.music.search(query, { type: 'playlist' });
  const out: Card[] = [];
  for (const section of (res.contents ?? []) as any[]) {
    if (section?.type !== 'MusicShelf') continue;
    for (const n of (section.contents ?? []) as any[]) {
      const c = listCard(n);
      if (c && c.kind === 'playlist' && !out.some((x) => x.id === c.id)) out.push(c);
    }
  }
  return out;
}

// ---------- Trang nghệ sĩ ----------
export interface ArtistPage {
  name: string;
  thumb?: string;
  songs: Song[]; // bài nổi bật
  shelves: Shelf[]; // Album, Đĩa đơn, Video, Nghệ sĩ tương tự...
}

export async function getArtist(id: string): Promise<ArtistPage> {
  const yt = await getBrowseSession();
  const a: any = await yt.music.getArtist(id);
  const h = a.header;
  const thumb = lastThumb(h?.thumbnail?.contents ?? h?.thumbnail) ?? lastThumb(h?.foreground_thumbnail);
  const sections = (a.sections ?? []) as any[];
  const songShelf = sections.find((s) => s?.type === 'MusicShelf');
  return {
    name: str(h?.title),
    thumb,
    songs: songsFrom(songShelf?.contents).slice(0, 10),
    shelves: toShelves(sections),
  };
}

// ---------- Lời có giờ của chính YouTube Music ----------
// YouTube Music có lời chạy theo thời gian (từ LyricFind / Musixmatch) gắn đúng vào từng video.
// Cách lấy (giống thư viện ytmusicapi):
//  1. /next của bài → tìm mã trang lời (browseId bắt đầu bằng "MPLYt")
//  2. /browse trang lời đó bằng client của app YouTube Music trên Android → có thêm mốc thời gian từng dòng
// Bài không có lời có giờ thì trả về lời thường (nếu có), hoặc null.
export interface YTLyrics {
  synced: boolean;
  lines: { t: number | null; text: string }[];
  source: string;
}

export async function getYTLyrics(videoId: string): Promise<YTLyrics | null> {
  const yt = await getBrowseSession();
  const next: any = await yt.actions.execute('/next', { videoId, client: 'YTMUSIC' });
  const m = JSON.stringify(next?.data ?? {}).match(/"browseId":"(MPLYt[^"]+)"/);
  if (!m) return null;

  const client: any = (yt.session as any).context?.client ?? {};
  const res = await fetch('https://music.youtube.com/youtubei/v1/browse?prettyPrint=false', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(client.visitorData ? { 'X-Goog-Visitor-Id': client.visitorData } : {}) },
    body: JSON.stringify({
      context: {
        client: {
          clientName: 'ANDROID_MUSIC',
          clientVersion: '7.21.50',
          hl: client.hl ?? 'en',
          gl: client.gl ?? 'US',
          ...(client.visitorData ? { visitorData: client.visitorData } : {}),
        },
      },
      browseId: m[1],
    }),
  });
  if (!res.ok) return null;
  const d: any = await res.json();
  const data = d?.contents?.elementRenderer?.newElement?.type?.componentType?.model?.timedLyricsModel?.lyricsData;
  const raw: any[] | undefined = data?.timedLyricsData;
  if (!Array.isArray(raw) || !raw.length) return null;
  const timed = raw.every((x) => x?.cueRange?.startTimeMilliseconds != null);
  return {
    synced: timed,
    lines: raw.map((x) => ({
      t: timed ? Number(x.cueRange.startTimeMilliseconds) / 1000 : null,
      text: String(x?.lyricLine ?? '').trim(),
    })),
    source: String(data?.sourceMessage ?? 'YouTube Music'),
  };
}
