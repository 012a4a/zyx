import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Image, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Track } from '../data/mock';
import { MiniAnchor, Position } from '../theme/types';
import { audio, musicSupported, toTrack, ytmusic } from '../music/lazy';
import { sleepBlocksCrossfade, sleepTick } from './sleepTimer';
import { bigThumb } from '../components/Cover';
import { getLikedIds, inAnyPlaylist, lastPlayedMap, PlayContext, recordPlay, setLastPlaySecs, setLiked as saveLiked } from '../data/db';
import { isMyFile, localUri, removeDownload } from '../data/downloads';
import { Image as ExpoImage } from 'expo-image';
import { showToast } from '../components/toastBridge';
import { isOnline, useOffline as useOfflineState } from '../data/net';
import { engineOn, flog, fxPrefetch, fxTick, getLiveRate, setFxResolver } from './fxEngine';
import { startAutoDownload } from '../data/autoDownload';
import { isSoundcloud, searchSoundcloud, soundcloudRelated, soundcloudStreamUrl } from '../music/soundcloud';
import { archiveRelated, archiveUrl, isArchive } from '../music/archive';
import './crossfade'; // nạp cài đặt Chuyển bài mượt
import { bgStats, checkFrameLoop } from '../data/applog';
import { noteListen, suggestNext, type SuggestReason } from '../music/recommend';
import { useTheme } from '../theme/ThemeProvider';
import { makeT } from '../i18n';

// ---- Link phát của từng bài, lấy sẵn trước khi cần
// Ở chế độ nền (tắt màn hình), iPhone chỉ cho app chạy tiếp khi đang PHÁT âm thanh. Hết bài mà phải đợi vài giây lấy link
// bài sau (gọi mạng) thì lúc đó im lặng → iOS cho app "ngủ" → bài sau không bao giờ phát (nghe được 1 bài rồi tắt).
// Vì vậy bài sau được lấy link sẵn trong lúc bài hiện tại đang phát: hết bài là phát ngay, không có khoảng im lặng.
const URL_TTL = 3 * 60 * 60 * 1000; // link YouTube hết hạn sau ~6 tiếng, giữ 3 tiếng cho chắc
const urlCache = new Map<string, { url: string; at: number }>();
const SC_TTL = 4 * 60 * 1000; // SoundCloud stream links last only minutes
const ttlOf = (id: string) => (isSoundcloud(id) ? SC_TTL : URL_TTL);
const urlPending = new Map<string, Promise<string>>();
function resolveUrl(id: string): Promise<string> {
  const local = localUri(id); // bài đã tải về máy: phát thẳng từ file
  if (local) return Promise.resolve(local);
  const c = urlCache.get(id);
  if (c && Date.now() - c.at < ttlOf(id)) return Promise.resolve(c.url);
  const pending = urlPending.get(id);
  if (pending) return pending; // đang lấy dở (vd. lấy sẵn) thì dùng chung, không gọi lần hai
  if (isArchive(id)) return Promise.resolve(archiveUrl(id)); // a plain MP3 on archive.org
  if (isSoundcloud(id)) {
    const sc = soundcloudStreamUrl(id)
      .then((s) => {
        flog(`link ${id}: SoundCloud · ${s.hls ? 'HLS' : 'MP3'}`, 'music');
        urlCache.set(id, { url: s.url, at: Date.now() });
        return s.url;
      })
      .finally(() => urlPending.delete(id));
    urlPending.set(id, sc);
    return sc;
  }
  // muxed=true: link mp4 có hình, iPhone phát được (link chỉ âm thanh bị lỗi trên iOS)
  const job = ytmusic()
    .getAudio(id, undefined, true)
    .then((a) => {
      // Log which client and format we got: a format without an audio codec (no "mp4a") plays silently
      // while the timeline moves (log 27/11, "Nơi Tình Yêu Kết Thúc")
      flog(`link ${id}: ${a.client} · ${a.mime ?? '?'}${a.mime && !/mp4a|opus|audio/i.test(a.mime) ? ' · NO AUDIO TRACK' : ''}`, 'music');
      urlCache.set(id, { url: a.url, at: Date.now() });
      return a.url;
    })
    .finally(() => urlPending.delete(id));
  urlPending.set(id, job);
  return job;
}
// Get a song's link ahead of time (the top search results), so tapping it starts at once. Skips songs that already
// have one, and keeps it to a few calls so YouTube does not see a burst
export function prefetchLink(id: string) {
  if (!musicSupported || !id || localUri(id) || isArchive(id) || isSoundcloud(id) || cachedUrl(id) || urlPending.has(id)) return;
  resolveUrl(id).catch(() => {});
}
// Seas (22/12, "work on any VPN / Wi-Fi"): when YouTube refuses this network (some VPNs and public Wi-Fi are blocked
// even with PO tokens), play the same song from SoundCloud instead. Only a SoundCloud song of about the same length
// (within 6 s, or 4 % for long ones) counts as the same song; nothing found → the usual error
async function soundcloudStandIn(t: { title: string; artist?: string; duration?: number }): Promise<string | null> {
  const list = await searchSoundcloud(`${t.artist ?? ''} ${t.title}`.trim(), 10);
  const len = t.duration ?? 0;
  const hit = len > 0 ? list.find((x) => Math.abs((x.duration ?? 0) - len) <= Math.max(6, len * 0.04)) : list[0];
  if (!hit) return null;
  const s = await soundcloudStreamUrl(hit.id);
  flog(`YouTube refused → playing "${hit.title}" from SoundCloud`, 'music');
  return s.url;
}
// Link đã có sẵn chưa (không gọi mạng): dùng để xếp bài trước vào trình phát cho nút Bài trước ở màn hình khoá
function cachedUrl(id: string): string | null {
  const local = localUri(id);
  if (local) return local;
  const c = urlCache.get(id);
  return c && Date.now() - c.at < ttlOf(id) ? c.url : null;
}

export type ViewRef = React.ElementRef<typeof View>;
export type DragState = { kind: 'dock' | 'player'; target: Position | MiniAnchor | 'merge' };

// Shown when nothing is playing. The text is translated where the track is picked (see `idleTrack` in PlayerProvider)
const IDLE: Track = { id: 'none', title: '', artist: '', color: '#333333', duration: 0 };

export type Repeat = 'off' | 'all' | 'one';

// Một bài trong hàng đợi. qid là mã riêng của lần xếp hàng này (cùng một bài thêm 2 lần vẫn phân biệt được).
// auto = bài do app tự thêm (radio khi hết hàng đợi).
// ctx = bài này được phát từ đâu (playlist, album, mix...), để ghi vào lịch sử nghe.
// auto: added by suggestions (not chosen by the user); why: reason shown in the Queue for suggested songs
export type QueueItem = Track & { qid: string; auto?: boolean; why?: SuggestReason; ctx: PlayContext };
let qidSeq = 0;
const single = (t: Track): PlayContext => ({ kind: 'search', id: t.id, title: t.title, thumb: t.thumb });
const enqueue = (t: Track, ctx: PlayContext, auto = false): QueueItem => ({ ...t, qid: `q${++qidSeq}`, auto, ctx });

// Smart shuffle (Seas, 22/12), instead of a plain random pick:
//  - no song comes back until every song in the queue has played once
//  - never the same artist twice in a row (when the queue has someone else)
//  - songs you have not heard for a while come up more often: played today counts 0.3, a week ago 1, a month ago 3.3,
//    never played 3
const shuffledPlayed = new Set<string>(); // queue items already played while shuffle is on
const mainArtist = (x: Track) => (x.artist ?? '').split(/,|&| x | feat\.? | ft\.? /i)[0].trim().toLowerCase();
function smartPick(q: QueueItem[], cur: number): number {
  const now = q[cur];
  if (now) shuffledPlayed.add(now.qid);
  const all = q.map((_, i) => i).filter((i) => i !== cur);
  let pool = all.filter((i) => !shuffledPlayed.has(q[i].qid));
  if (!pool.length) {
    // the whole queue has played: start a new round
    shuffledPlayed.clear();
    if (now) shuffledPlayed.add(now.qid);
    pool = all;
  }
  const a = now ? mainArtist(now) : '';
  const other = a ? pool.filter((i) => mainArtist(q[i]) !== a) : pool;
  if (other.length) pool = other;
  if (pool.length === 1) return pool[0];
  const last = lastPlayedMap(pool.map((i) => q[i].id));
  const t = Date.now();
  const w = pool.map((i) => {
    const at = last.get(q[i].id);
    return at ? 0.3 + Math.min((t - at) / 86_400_000, 30) / 10 : 3;
  });
  let r = Math.random() * w.reduce((s, x) => s + x, 0);
  for (let k = 0; k < pool.length; k++) if ((r -= w[k]) <= 0) return pool[k];
  return pool[pool.length - 1];
}
const AUTOPLAY_KEY = 'zyx:autoplay';
// Phiên nghe gần nhất (hàng đợi, bài đang phát, đang nghe tới giây nào, trộn/lặp) để mở lại app nghe tiếp
const SESSION_KEY = 'zyx:session';
const SESSION_MAX = 300; // lưu tối đa 300 bài quanh bài đang phát
type SavedSession = { queue: QueueItem[]; index: number; position: number; shuffle: boolean; repeat: Repeat };

// Thông tin bài cho màn hình khoá / thông báo nhạc chạy nền.
// Ảnh: lấy bản lớn (600px). Trước đây đưa thẳng ảnh nhỏ của danh sách (60–120px) nên ảnh trên thông báo bị mờ
const nowPlayingMeta = (t: Track) => ({ title: t.title, artist: t.artist, artworkUrl: t.thumb ? bigThumb(t.thumb, 600) : undefined });

// Còn mạng không: hỏi một địa chỉ siêu nhẹ của Google (trả về rỗng), quá 3 giây coi như mất mạng

interface PlayerContextValue {
  track: Track;
  isPlaying: boolean;
  duration: number; // tổng giây
  loading: boolean;
  togglePlay: () => void;
  pause: () => void; // stop playback if it is playing, without logging it as a user action (used by the app lock)
  failed: boolean; // bài hiện tại không lấy được link phát (bấm nút phát để thử lại)
  next: () => void;
  prev: () => void;
  seekTo: (seconds: number) => void;
  shuffle: boolean;
  repeat: Repeat;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  liked: Set<string>;
  toggleLike: (id: string, t?: Track) => void; // t: thông tin bài (khi bài không nằm trong hàng đợi)
  // ctx: phát từ đâu (để hiện ở mục Recent). Bỏ trống = bài lẻ.
  playTrack: (t: Track, list?: Track[], ctx?: PlayContext) => void;
  // Hàng đợi
  queue: QueueItem[];
  index: number; // vị trí bài đang phát trong queue
  playNext: (t: Track) => void; // chèn ngay sau bài đang phát
  addToQueue: (t: Track) => void; // thêm vào cuối phần người dùng tự thêm (trước các bài radio)
  removeFromQueue: (qid: string) => void;
  reorderUpNext: (qids: string[]) => void; // thứ tự mới của các bài phía sau bài đang phát
  jumpTo: (qid: string) => void;
  autoplay: boolean; // hết hàng đợi thì tự phát bài liên quan
  setAutoplay: (v: boolean) => void;
  radioLoading: boolean;
  loadMoreSuggestions: () => void; // Queue scrolled to the bottom: add the next batch of suggestions
  // Phần dưới dùng cho kéo thả / hợp nhất / tách dock và mini player
  dockRef: React.RefObject<ViewRef | null>;
  playerRef: React.RefObject<ViewRef | null>;
  emergeFrom: { cx: number; cy: number } | null;
  setEmergeFrom: (o: { cx: number; cy: number } | null) => void;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);
// Thời gian đã phát nằm riêng một chỗ: nó đổi liên tục (vài lần mỗi giây). Trước đây nằm chung với mọi thứ khác
// nên mỗi lần đổi là cả app (mọi màn hình dùng usePlayer) vẽ lại → tụt khung hình khi đang phát nhạc.
// Giờ chỉ thanh tiến trình đọc nó (useProgress)
const ProgressContext = createContext(0);
// Đồng hồ phát nhạc phía JS: lần báo gần nhất của trình phát (thời gian, lúc báo, đang phát?).
// Lời bài hát nội suy từ đây thay vì hỏi thẳng trình phát 12 lần/giây (hỏi trình phát có lúc bị chặn cả giây
// khi đang nạp bài dài → luồng JS đứng hình)
export const playClock = { t: 0, at: 0, playing: false };

// Kho trạng thái phát nhạc để màn hình "chọn" đúng phần mình cần (usePlayerPick).
// usePlayer() kiểu cũ làm màn hình vẽ lại mỗi khi BẤT KỲ thứ gì đổi (hàng chờ, đang tải, trộn bài...);
// usePlayerPick('track', 'playTrack') chỉ vẽ lại khi đúng hai thứ đó đổi
type Store = { value: PlayerContextValue | null; listeners: Set<() => void>; subscribe: (l: () => void) => () => void };
function makeStore(): Store {
  const st: Store = {
    value: null,
    listeners: new Set(),
    subscribe: (l) => {
      st.listeners.add(l);
      return () => st.listeners.delete(l);
    },
  };
  return st;
}
const StoreContext = createContext<Store | null>(null);

// Trạng thái đang kéo dock/mini player tách riêng: nó đổi liên tục lúc kéo, để chung thì cả app vẽ lại theo từng cử động ngón tay
interface DragContextValue {
  drag: DragState | null;
  setDrag: (d: DragState | null) => void;
}
const DragContext = createContext<DragContextValue | null>(null);

export function PlayerProvider({ children }: { children: React.ReactNode }) {
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [index, setIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  bgStats.renders++; // đếm số lần vẽ lại (nhật ký nền)
  const [duration, setDuration] = useState(0);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const failedRef = useRef(false);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<Repeat>('off');
  const [liked, setLiked] = useState<Set<string>>(() => getLikedIds());
  const [drag, setDrag] = useState<DragState | null>(null);
  const [emergeFrom, setEmergeFrom] = useState<{ cx: number; cy: number } | null>(null);
  const [autoplay, setAutoplayState] = useState(true);
  const [radioLoading, setRadioLoading] = useState(false);
  const dockRef = useRef<ViewRef>(null);
  const playerRef = useRef<ViewRef>(null);

  // Bản sao dùng trong callback để không bị đọc giá trị cũ
  const queueRef = useRef<QueueItem[]>([]);
  const indexRef = useRef(0);
  const loadingRef = useRef(false);
  const endedFor = useRef(-1); // lần tải nào đã báo hết bài rồi, tránh nhảy bài hai lần
  const reqId = useRef(0); // chống chạy lộn khi bấm bài liên tục
  const shuffleRef = useRef(false);
  // Đang trộn bài: bài kế tiếp được chọn sẵn (để lấy link trước), tới lúc chuyển bài thì dùng đúng bài đó
  const shuffleNext = useRef<{ from: number; to: number } | null>(null);
  const repeatRef = useRef<Repeat>('off');
  const advanceRef = useRef<(auto: boolean) => void>(() => {});
  const autoplayRef = useRef(true);
  const radioBusy = useRef<Promise<boolean> | null>(null);
  // Mở lại app: hàng đợi cũ đã hiện lại nhưng CHƯA nạp nhạc (bấm phát mới nạp, rồi tua tới chỗ đang nghe dở)
  const needsLoad = useRef(false);
  const resumeAt = useRef(0);
  const pendingSeek = useRef<{ qid: string; at: number } | null>(null);
  const goToRef = useRef<(i: number) => void>(() => {});
  const skipStreak = useRef(0); // số bài hỏng (đã xoá / riêng tư) bị bỏ qua liên tiếp

  // Đổi hàng đợi: luôn cập nhật cả bản sao (ref) lẫn state
  const commitQueue = useCallback((q: QueueItem[], i = indexRef.current) => {
    queueRef.current = q;
    indexRef.current = i;
    setQueue(q);
    setIndex(i);
  }, []);

  // Nhớ lựa chọn tự phát
  useEffect(() => {
    AsyncStorage.getItem(AUTOPLAY_KEY)
      .then((v) => {
        if (v != null) {
          autoplayRef.current = v === '1';
          setAutoplayState(v === '1');
        }
      })
      .catch(() => {});
  }, []);
  const setAutoplay = useCallback((v: boolean) => {
    autoplayRef.current = v;
    setAutoplayState(v);
    AsyncStorage.setItem(AUTOPLAY_KEY, v ? '1' : '0').catch(() => {});
  }, []);

  // "Nothing playing" text in the app language. Only the language string is a dependency, so the track keeps the
  // same identity (and the context value is not republished) until the language changes.
  const language = useTheme().theme.language;
  const idleTrack = useMemo<Track>(() => {
    const t = makeT(language);
    return { ...IDLE, title: t('np.idleTitle'), artist: t('np.idleArtist') };
  }, [language]);
  const track = queue[index] ?? idleTrack;

  // Canh nhạc bị đứng (xem phần "Lưới an toàn" ở dưới). Khai báo trước load() để load() đặt lại được
  const stallRef = useRef({ t: -1, at: 0 });
  const loadAtRef = useRef(0); // lúc vừa đưa link vào trình phát (0 = không chờ bài nào nạp)
  const load = useCallback(async (t: QueueItem) => {
    if (!musicSupported) return;
    needsLoad.current = false;
    if (pendingSeek.current && pendingSeek.current.qid !== t.qid) pendingSeek.current = null;
    const id = ++reqId.current;
    loadingRef.current = true;
    // Tải trước ảnh bìa lớn để lúc mở player ảnh đã sẵn, không bị giật
    if (t.thumb && musicSupported) ExpoImage.prefetch(bigThumb(t.thumb, 1200), 'memory-disk').catch(() => {});
    setLoading(true);
    setFailed(false);
    failedRef.current = false;
    setProgress(0);
    setDuration(t.duration);
    const t0 = Date.now();
    // Bài mới: đồng hồ "đứng im" tính lại từ đầu (trước đây còn giữ mốc từ lúc mở app → vừa bấm bài đã báo đứng im 12s)
    stallRef.current = { t: -1, at: t0 };
    loadAtRef.current = 0;
    flog(`loading: ${t.title}${t.artist ? ` — ${t.artist}` : ''}`, 'music');
    loadStartedAt.current = Date.now();
    try {
      // First song while the YouTube player is not analysed yet: the analysis can block the app for 10-15 s on Android.
      // Tell the user first and give the toast a moment to show before the JS thread gets busy (30/11)
      if (!localUri(t.id) && !isSoundcloud(t.id) && !isArchive(t.id) && !ytmusic().hasSession() && !cachedUrl(t.id)) {
        showToast('player.firstPrepare');
        flog('preparing the player for the first time (reading YouTube\'s player on the phone)', 'music');
        await new Promise((r) => setTimeout(r, 120));
        if (id !== reqId.current) return;
      }
      let uri: string;
      try {
        uri = await resolveUrl(t.id);
      } catch (e) {
        // YouTube refused (not a removed song, and we are online): try the same song on SoundCloud
        if (id !== reqId.current || (e as { unavailable?: boolean })?.unavailable || localUri(t.id) || isSoundcloud(t.id) || isArchive(t.id) || !(await isOnline())) throw e;
        const alt = await soundcloudStandIn(t).catch(() => null);
        if (!alt) throw e;
        if (id === reqId.current) showToast('player.scStandIn');
        uri = alt;
      }
      if (id !== reqId.current) return; // đã bấm bài khác
      flog(`got link after ${Date.now() - t0}ms${uri.startsWith('file:') ? ' (downloaded song)' : ''}`, 'music');
      // Bài ngay trước trong hàng đợi (nếu đã có link) cũng được xếp vào trình phát, để nút Bài trước ở màn hình khoá dùng được
      const q = queueRef.current;
      const k = q.findIndex((x) => x.qid === t.qid);
      const before = k > 0 ? q[k - 1] : null;
      const beforeUri = before ? cachedUrl(before.id) : null;
      audio().startTrack(t.qid, uri, before && beforeUri ? { key: before.qid, uri: beforeUri } : null);
      loadAtRef.current = Date.now();
      skipStreak.current = 0;
      stallRef.current = { t: -1, at: loadAtRef.current };
      // Màn hình khoá / thanh thông báo (Android: cần cái này để nhạc chạy nền lâu dài)
      audio().showNowPlaying(nowPlayingMeta(t));
      // Ghi lịch sử nghe sau khi bài đã phát được vài giây (bấm lướt qua nhiều bài liên tục thì không ghi:
      // mỗi lần ghi làm Home / Thư viện tính lại, lướt nhanh 10 bài là khựng cả mấy giây)
      setTimeout(() => {
        if (id === reqId.current) recordPlay({ ...t, duration: t.duration }, t.ctx);
      }, 4000);
    } catch (e) {
      console.warn('Could not play', t.title, e);
      // Bài đã bị xoá / riêng tư trên YouTube: báo rõ và tự sang bài kế trong hàng đợi (tối đa bằng độ dài hàng đợi, tránh
      // lặp mãi khi cả danh sách đều hỏng)
      if (id === reqId.current && (e as { unavailable?: boolean })?.unavailable) {
        const q = queueRef.current;
        const k = q.findIndex((x) => x.qid === t.qid);
        skipStreak.current += 1;
        flog(`song no longer on YouTube (removed / private): ${t.title}`, 'music');
        if (q.length > 1 && k >= 0 && skipStreak.current < q.length) {
          showToast('player.unavailableSkip');
          loadingRef.current = false;
          goToRef.current((k + 1) % q.length);
          return;
        }
        showToast('player.unavailable');
      }
      // Mất mạng: tự chuyển sang bài kế tiếp ĐÃ TẢI VỀ trong hàng đợi (nếu có), không thì báo cho người dùng biết
      if (id === reqId.current && !(await isOnline()) && id === reqId.current) {
        const q = queueRef.current;
        const k = q.findIndex((x) => x.qid === t.qid);
        for (let j = 1; j < q.length; j++) {
          const c = (k + j) % q.length;
          if (localUri(q[c].id)) {
            showToast('player.offlineSkip');
            loadingRef.current = false;
            goToRef.current(c);
            return;
          }
        }
        showToast('player.offline');
      }
      if (id === reqId.current) {
        setFailed(true);
        failedRef.current = true;
      }
    } finally {
      if (id === reqId.current) {
        setLoading(false);
        loadingRef.current = false;
      }
    }
  }, []);

  // Bấm Bài sau / Bài trước liên tục: giao diện đổi bài ngay, nhưng chỉ nạp nhạc bài cuối cùng khi ngừng bấm ~0,3s.
  // (Trước đây mỗi lần bấm đều nạp bài, ghi lịch sử, đổi màn hình khoá... → bấm nhanh là luồng JS khựng tới 8 giây)
  const lastGo = useRef(0);
  const goTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const goTo = useCallback(
    (i: number) => {
      const q = queueRef.current;
      if (q.length === 0) return;
      const n = ((i % q.length) + q.length) % q.length;
      indexRef.current = n;
      setIndex(n);
      progressRef.current = 0; // the saved session must not pair the new song with the old song's position
      const now = Date.now();
      const rapid = now - lastGo.current < 400;
      lastGo.current = now;
      if (goTimer.current) clearTimeout(goTimer.current);
      goTimer.current = null;
      if (!rapid) {
        load(q[n]);
        return;
      }
      ++reqId.current; // bỏ lần tải đang dở của bài vừa lướt qua
      loadingRef.current = true;
      setLoading(true);
      goTimer.current = setTimeout(() => {
        goTimer.current = null;
        const cur = queueRef.current[indexRef.current];
        if (cur) load(cur);
      }, 300);
    },
    [load]
  );
  goToRef.current = goTo;

  const playTrack = useCallback(
    (t: Track, list?: Track[], ctx?: PlayContext) => {
            const l = (list ?? [t]).map((x) => enqueue(x, ctx ?? single(x)));
      // Same object first: a playlist can hold the same song twice (Spotify import keeps repeats), start at the one tapped
      const at = list ? list.indexOf(t) : -1;
      const i = at >= 0 ? at : Math.max(0, l.findIndex((x) => x.id === t.id));
      commitQueue(l, i);
      goTo(i);
    },
    [goTo, commitQueue]
  );

  const playNext = useCallback(
    (t: Track) => {
      const q = queueRef.current;
      if (q.length === 0) return playTrack(t);
      const i = indexRef.current;
      commitQueue([...q.slice(0, i + 1), enqueue(t, single(t)), ...q.slice(i + 1)]);
    },
    [playTrack, commitQueue]
  );

  const addToQueue = useCallback(
    (t: Track) => {
      const q = queueRef.current;
      if (q.length === 0) return playTrack(t);
      // Giống Spotify: bài tự thêm vào nằm trước các bài radio app tự nối
      const i = indexRef.current;
      let at = q.findIndex((x, k) => k > i && x.auto);
      if (at < 0) at = q.length;
      commitQueue([...q.slice(0, at), enqueue(t, single(t)), ...q.slice(at)]);
    },
    [playTrack, commitQueue]
  );

  const removeFromQueue = useCallback(
    (qid: string) => {
      const q = queueRef.current;
      const k = q.findIndex((x) => x.qid === qid);
      const i = indexRef.current;
      if (k < 0 || k === i) return; // không xoá bài đang phát
      commitQueue(
        q.filter((x) => x.qid !== qid),
        k < i ? i - 1 : i
      );
    },
    [commitQueue]
  );

  const reorderUpNext = useCallback(
    (qids: string[]) => {
      const q = queueRef.current;
      const i = indexRef.current;
      const byId = new Map(q.map((x) => [x.qid, x]));
      const head = q.slice(0, i + 1);
      const moved = qids.map((id) => byId.get(id)).filter((x): x is QueueItem => !!x && !head.includes(x));
      // Bài nào không có trong danh sách mới (phòng hờ) thì giữ ở cuối
      const rest = q.slice(i + 1).filter((x) => !qids.includes(x.qid));
      commitQueue([...head, ...moved, ...rest]);
    },
    [commitQueue]
  );

  const jumpTo = useCallback(
    (qid: string) => {
      const k = queueRef.current.findIndex((x) => x.qid === qid);
      if (k >= 0) goTo(k);
    },
    [goTo]
  );

  // Add the next batch of suggestions (src/music/recommend.ts: 10 songs picked from the user's taste) to the end of
  // the queue. If that finds too little (no network for some seeds, a brand-new user…), fall back to the plain
  // radio of the last song like before. Returns true if songs were added.
  const extendRadio = useCallback((): Promise<boolean> => {
    if (radioBusy.current) return radioBusy.current;
    const q = queueRef.current;
    const cur = q[indexRef.current];
    const last = q[q.length - 1] ?? cur;
    if (!musicSupported || !cur) return Promise.resolve(false);
    setRadioLoading(true);
    const chosen = [...q].reverse().find((x) => !x.auto);
    const mixCtx = (seed: Track) => ({ kind: 'mix' as const, id: seed.id, title: `Mix ${seed.artist.split(',')[0]}`, thumb: seed.thumb });
    const job = suggestNext({
      seeds: [cur, ...(chosen ? [chosen] : [])],
      exclude: new Set(q.map((x) => x.id)),
      count: 10,
      fetchRadio: (id) => (isMyFile(id) ? Promise.resolve([]) : isSoundcloud(id) ? soundcloudRelated(id) : isArchive(id) ? archiveRelated(id) : ytmusic().getUpNext(id)), // your own files have no radio; SoundCloud songs get SoundCloud's related songs
    })
      .then(async (picks) => {
        // 08/12: never queue another version (slowed, lyrics video, re-upload) of a song already in the queue
        const titles = new Set(queueRef.current.map((x) => ytmusic().coreTitle(x.title)).filter((c) => c.length >= 3));
        const fresh = (title: string) => {
          const c = ytmusic().coreTitle(title);
          if (c.length < 3) return true;
          if (titles.has(c)) return false;
          titles.add(c);
          return true;
        };
        let add: QueueItem[] = picks.filter((p) => fresh(p.song.title)).map((p) => ({ ...enqueue(toTrack(p.song), mixCtx(p.seed), true), why: p.reason }));
        if (add.length < 3) {
          const songs = isMyFile(last.id) ? [] : isSoundcloud(last.id) ? await soundcloudRelated(last.id) : isArchive(last.id) ? await archiveRelated(last.id) : await ytmusic().getUpNext(last.id);
          const have = new Set([...queueRef.current.map((x) => x.id), ...add.map((x) => x.id)]);
          add = [...add, ...songs.filter((s) => !have.has(s.id) && fresh(s.title)).slice(0, 10 - add.length).map((s) => enqueue(toTrack(s), mixCtx(last), true))];
        }
        if (add.length) commitQueue([...queueRef.current, ...add]);
        return add.length > 0;
      })
      .catch((e) => {
        flog(`suggestions failed: ${String(e?.message ?? e)}`, 'music');
        return false;
      })
      .finally(() => {
        radioBusy.current = null;
        setRadioLoading(false);
      });
    radioBusy.current = job;
    return job;
  }, [commitQueue]);

  const loadMoreSuggestions = useCallback(() => {
    if (autoplayRef.current && repeatRef.current === 'off') extendRadio();
  }, [extendRadio]);

  // Sắp hết hàng đợi thì lấy sẵn bài liên quan, để chuyển bài không phải chờ
  useEffect(() => {
    if (!autoplay || repeat !== 'off' || queue.length === 0) return;
    // 4 songs left (song 6 of a batch of 10): get the next batch ready so it never runs dry.
    // Wait until the user stops skipping: each batch parses the radio of the current song on the JS thread, and
    // tapping Next ~40 times in a row parsed a new one every few taps → the app froze up to 15 s (iPhone log 30/11).
    // The timer restarts on every song change, so it only fires once the current song has stayed for 1.2 s.
    if (index < queue.length - 5) return;
    const id = setTimeout(() => extendRadio(), Date.now() - lastGo.current < 1500 ? 1200 : 0);
    return () => clearTimeout(id);
  }, [index, queue.length, autoplay, repeat, extendRadio]);

  // Bài sẽ phát tiếp: lấy sẵn link rồi xếp ngay sau bài đang phát trong trình phát. Nhờ vậy:
  //  - hết bài là chuyển ngay, kể cả khi tắt màn hình (không có khoảng im lặng để iPhone cho app "ngủ")
  //  - nút Bài sau ở màn hình khoá / Dynamic Island dùng được
  const offline = useOfflineState();
  const offlineRef = useRef(offline);
  offlineRef.current = offline;
  const nextItem = (() => {
    if (queue.length < 2 || repeat === 'one') return null;
    if (shuffle) {
      const pick = shuffleNext.current;
      if (pick && pick.from === index && pick.to < queue.length) return queue[pick.to];
      const n = smartPick(queue, index);
      shuffleNext.current = { from: index, to: n };
      return queue[n];
    }
    // Offline: bài sau là bài ĐÃ TẢI gần nhất phía sau (bài chưa tải không phát được, bỏ qua luôn)
    if (offline) {
      for (let j = 1; j < queue.length; j++) {
        const c = index + j;
        if (c >= queue.length && repeat !== 'all') break;
        const it = queue[c % queue.length];
        if (localUri(it.id)) return it;
      }
      return null;
    }
    if (index + 1 < queue.length) return queue[index + 1];
    return repeat === 'all' ? queue[0] : null;
  })();
  // The song after nextItem, so two songs are queued in the player (lock-screen Next pressed twice in a row).
  // Normal order only: with shuffle the one after is not picked yet, and offline mode skips songs not downloaded.
  const next2Item = (() => {
    if (!nextItem || shuffle || offline || repeat === 'one') return null;
    const k = queue.findIndex((x) => x.qid === nextItem.qid);
    if (k < 0) return null;
    const n = k + 1 < queue.length ? queue[k + 1] : repeat === 'all' ? queue[0] : null;
    return n && n.qid !== queue[index]?.qid && n.qid !== nextItem.qid ? n : null;
  })();
  const nextQid = nextItem?.qid ?? null;
  const nextTrackId = nextItem?.id ?? null;
  const next2Qid = next2Item?.qid ?? null;
  const curQid = queue[index]?.qid ?? null;
  // Fetch the links of the songs after `forQid` and queue them in the player, in order. Shared by the effect below and
  // by the lock-screen track change (which must not wait for React: in the background a re-render can be held back,
  // log 4/12 13:56: after Next on the lock screen nothing was queued until the app was opened again)
  const queueUpcomingRef = useRef<(forQid: string, items: QueueItem[], why: string) => void>(() => {});
  const lastQueueReq = useRef({ key: '', at: 0 });
  queueUpcomingRef.current = (forQid: string, items: QueueItem[], why: string) => {
    if (!musicSupported || items.length === 0) return;
    // The track-change handler and the effect often ask for the same songs a moment apart: skip the repeat. Only a request
    // that is running or finished counts: one that gave up (song changed, still loading, link error) is cleared, otherwise
    // the effect's retry after loading ends would be skipped and nothing would be queued for the lock screen
    const reqKey = `${forQid}|${items.map((x) => x.qid).join(',')}`;
    if (lastQueueReq.current.key === reqKey && Date.now() - lastQueueReq.current.at < 3000) return;
    lastQueueReq.current = { key: reqKey, at: Date.now() };
    const t0 = Date.now();
    const giveUp = () => {
      if (lastQueueReq.current.key === reqKey) lastQueueReq.current = { key: '', at: 0 };
    };
    (async () => {
      const ready: { key: string; uri: string }[] = [];
      for (const it of items) {
        let uri: string;
        try {
          uri = await resolveUrl(it.id);
        } catch (e) {
          // Not fatal: when the song ends the app fetches the link again. But a lock-screen Next before that does nothing
          flog(`next song not queued (${it.title}): could not get link (${String((e as Error)?.message ?? e).slice(0, 80)})`, 'music');
          giveUp();
          break;
        }
        if (queueRef.current[indexRef.current]?.qid !== forQid) {
          flog(`next song not queued (${it.title}): the song changed`, 'music');
          giveUp();
          return;
        }
        if (loadingRef.current) {
          flog(`next song not queued (${it.title}): the current song is still loading`, 'music'); // the effect runs again when loading ends
          giveUp();
          return;
        }
        ready.push({ key: it.qid, uri });
        audio().setNext(ready);
      }
      if (ready.length) flog(`queued ${ready.length} next songs (${why}): ${items.slice(0, ready.length).map((x) => x.title).join(' · ')} · ${Date.now() - t0}ms`, 'music');
    })();
  };
  useEffect(() => {
    if (!musicSupported || !curQid) return;
    if (!nextItem || !nextTrackId) {
      audio().setNext(null);
      return;
    }
    fxPrefetch(nextTrackId); // Chế độ âm thanh đang bật: tải trước file bài sau
    const items = next2Item ? [nextItem, next2Item] : [nextItem];
    // App đang mở: đợi bài hiện tại chạy được một chút rồi mới lấy link bài sau (không tranh mạng với bài đang mở).
    // App ở nền (màn hình khoá): lấy ngay, để nút Bài sau ở màn hình khoá dùng được
    const run = (why: string) => queueUpcomingRef.current(curQid, items, why);
    if (AppState.currentState !== 'active') {
      run('app in background');
      return;
    }
    const timer = setTimeout(() => run('after 1.5 s'), 1500);
    const bg = AppState.addEventListener('change', (st) => {
      if (st === 'background') {
        clearTimeout(timer);
        run('app went to background');
      }
    });
    return () => {
      clearTimeout(timer);
      bg.remove();
    };
  }, [curQid, nextQid, nextTrackId, next2Qid, loading]);

  // auto=true: bài tự hết; auto=false: người dùng bấm Next
  const advance = useCallback(
    (auto: boolean) => {
      const q = queueRef.current;
      if (q.length === 0) return;
      const cur = indexRef.current;
      if (auto && repeatRef.current === 'one') {
        const p = audio().getPlayer();
        p.seekTo(0);
        p.play();
        return;
      }
      if (shuffleRef.current && q.length > 1) {
        const pick = shuffleNext.current;
        shuffledPlayed.add(q[cur].qid);
        const n = pick && pick.from === cur && pick.to < q.length && pick.to !== cur ? pick.to : smartPick(q, cur);
        shuffleNext.current = null;
        goTo(n);
        return;
      }
      const atEnd = cur === q.length - 1;
      if (atEnd && repeatRef.current !== 'all' && autoplayRef.current) {
        // Hết hàng đợi: nối bài liên quan rồi phát tiếp. Không lấy được thì bấm Next quay về đầu, còn tự hết thì dừng.
        extendRadio().then((ok) => {
          if (ok) goTo(indexRef.current + 1);
          else if (!auto) goTo(0);
        });
        return;
      }
      if (auto && repeatRef.current === 'off' && atEnd) return; // hết hàng chờ thì dừng
      goTo(cur + 1);
    },
    [goTo, extendRadio]
  );
  advanceRef.current = advance;
  const next = useCallback(() => {
    flog('tapped Next', 'music');
    advance(false);
  }, [advance]);

  const toggleShuffle = useCallback(() => {
    shuffleRef.current = !shuffleRef.current;
    shuffledPlayed.clear(); // a new round each time shuffle is turned on
    setShuffle(shuffleRef.current);
  }, []);
  const cycleRepeat = useCallback(() => {
    repeatRef.current = repeatRef.current === 'off' ? 'all' : repeatRef.current === 'all' ? 'one' : 'off';
    setRepeat(repeatRef.current);
    // Lặp một bài: để chính trình phát lặp, chắc chắn hơn tự tua về đầu
    if (musicSupported) audio().setLoopOne(repeatRef.current === 'one');
  }, []);
  // Thả tim: lưu vào máy (SQLite) để tắt app mở lại vẫn còn, và để có playlist Liked Songs
  const likedRef = useRef(liked);
  likedRef.current = liked;
  const toggleLike = useCallback((id: string, track?: Track) => {
    const t = track ?? queueRef.current.find((x) => x.id === id);
    const n = new Set(likedRef.current);
    const on = !n.has(id);
    if (on) n.add(id);
    else n.delete(id);
    likedRef.current = n;
    setLiked(n);
    if (t) saveLiked(t, on);
    // Seas (22/12): unliking a song frees its download, after 8 s (liking it again in that time keeps it). Your own
    // files and songs that are in one of your playlists keep theirs
    if (!on && t && localUri(id) && !isMyFile(id)) {
      setTimeout(() => {
        if (likedRef.current.has(id) || !localUri(id)) return;
        if (inAnyPlaylist(id)) return;
        removeDownload(t);
        flog(`unliked → removed the download of ${t.title}`, 'music');
      }, 8000);
    }
  }, []);

  const prev = useCallback(() => {
    if (!musicSupported || queueRef.current.length === 0) return;
    const p = audio().getPlayer();
    flog('tapped Previous', 'music');
    pausedAt.current = null; // back to the start on purpose
    if (p.currentTime > 3) p.seekTo(0);
    else goTo(indexRef.current - 1);
  }, [goTo]);

  const togglePlay = useCallback(() => {
    if (!musicSupported || queueRef.current.length === 0) return;
    flog('tapped play / pause in the app', 'music');
    userToggleAt.current = Date.now();
    // Hàng đợi khôi phục từ lần mở app trước: nạp bài rồi tua tới chỗ đang nghe dở
    if (needsLoad.current) {
      const cur = queueRef.current[indexRef.current];
      if (!cur) return;
      pendingSeek.current = resumeAt.current > 3 ? { qid: cur.qid, at: resumeAt.current } : null;
      load(cur);
      return;
    }
    // Bài trước đó không phát được: bấm phát là thử tải lại
    if (failedRef.current) {
      const cur = queueRef.current[indexRef.current];
      if (cur) load(cur);
      return;
    }
    const p = audio().getPlayer();
    if (p.playing) p.pause();
    else p.play();
  }, [load]);

  const pause = useCallback(() => {
    if (!musicSupported) return;
    try {
      const p = audio().getPlayer();
      if (!p.playing) return;
      userToggleAt.current = Date.now(); // the app asked for this pause, so it is not logged as "stopped by the system"
      p.pause();
    } catch {}
  }, []);

  const seekTo = useCallback((s: number) => {
    if (!musicSupported || queueRef.current.length === 0) return;
    // Chưa nạp bài (vừa mở lại app): chỉ nhớ chỗ muốn nghe, bấm phát sẽ tua tới đó
    if (needsLoad.current) {
      resumeAt.current = Math.max(0, s);
      setProgress(resumeAt.current);
      return;
    }
    pausedAt.current = null; // the user picked a new position
    stallRef.current = { t: -1, at: Date.now() }; // a seek moves the clock on purpose, so it is not "stuck"
    audio().getPlayer().seekTo(Math.max(0, s));
  }, []);

  const lastPst = useRef('');
  // Lưới an toàn khi nhạc tự đứng:
  //  - bài đã nạp, trình phát đang "phát" (hoặc đang chờ tải) mà thời gian không nhích suốt 12 giây → link bị ngắt / hết hạn
  //  - đưa link vào rồi mà 25 giây vẫn chưa nạp xong
  // → lấy link mới rồi phát tiếp đúng chỗ đang nghe.
  // Chạy cả khi có báo trạng thái lẫn mỗi 3 giây (lúc kẹt thật, trình phát không báo gì nữa nên chỉ dựa vào báo là không bắt được).
  // Chưa nạp bài (vừa mở app, chưa bấm phát) thì không tính.
  const checkStallRef = useRef(() => {});
  checkStallRef.current = () => {
    const s = lastStatus.current;
    if (!s || loadingRef.current || failedRef.current) return;
    const now = Date.now();
    const st = stallRef.current;
    const cur = queueRef.current[indexRef.current];
    if (!cur) return;
    let why = '';
    if (!s.isLoaded) {
      if (loadAtRef.current && now - loadAtRef.current > 25000) why = 'loading took over 25s';
    } else if (!(s.playing || s.isBuffering) || Math.abs(s.currentTime - st.t) > 0.05) {
      st.t = s.currentTime;
      st.at = now;
    } else if (now - st.at > 12000) {
      why = `stuck ${Math.round((now - st.at) / 1000)}s at ${s.currentTime.toFixed(1)}s`;
    }
    if (!why) return;
    st.at = now;
    loadAtRef.current = 0;
    if (localUri(cur.id)) {
      flog(`player ${why} (downloaded song, no new link)`, 'music');
      return;
    }
    flog(`player ${why} → getting a new link (${cur.title})`, 'music');
    urlCache.delete(cur.id);
    if (s.isLoaded) {
      // Only keep the position when the status really belongs to this song. A status from the song before would make the
      // new song start at the old song's second
      if (s.qid === cur.qid) pendingSeek.current = { qid: cur.qid, at: s.currentTime };
      else {
        pendingSeek.current = null;
        flog(`player status is for another song (${s.qid ?? '?'} ≠ ${cur.qid}) → reloading from the start, no seek`, 'music');
      }
    } // chưa nạp thì giữ chỗ nghe dở cũ (nếu có)
    load(cur);
  };
  useEffect(() => {
    if (!musicSupported) return;
    const id = setInterval(() => checkStallRef.current(), 3000);
    return () => clearInterval(id);
  }, []);
  const listenRef = useRef<{ id: string | null; secs: number; t: number }>({ id: null, secs: 0, t: 0 });
  // Xuống nền / tắt app: ghi tạm số giây đã nghe của bài đang phát (lỡ app bị tắt hẳn)
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      const L = listenRef.current;
      if (st !== 'active' && L.id && L.secs >= 5) setLastPlaySecs(L.id, L.secs);
    });
    return () => sub.remove();
  }, []);
  // qid = the song the app had selected when this status arrived (a later check can tell the status is from an older song)
  const lastStatus = useRef<{ playing: boolean; isBuffering: boolean; isLoaded: boolean; currentTime: number; qid: string | null } | null>(null);
  const userToggleAt = useRef(0); // when the user last pressed play / pause inside the app
  // Where the song was when it was paused (cleared by any seek or song change)
  const pausedAt = useRef<{ qid: string | null; t: number } | null>(null);
  const loadStartedAt = useRef(0); // when the current song started loading
  // Theo dõi trạng thái thật của trình phát
  useEffect(() => {
    if (!musicSupported) return;
    setFxResolver(resolveUrl);
    // Seas (22/12, "songs are slow to start"): the play session was only made on the first tap, so the first song of
    // every launch waited for it. The iPhone reads YouTube's player in a moment: make the session soon after start-up
    const warm = setTimeout(() => {
      if (!ytmusic().hasSession()) ytmusic().getSession().catch(() => {});
    }, 2500);
    startAutoDownload(); // liked songs download on Wi-Fi (Settings › Listening)
    const p = audio().getPlayer();
    const sub = p.addListener('playlistStatusUpdate', (s) => {
      // Nghe tiếp từ lần trước: bài đã nạp xong thì tua tới chỗ đang nghe dở
      const ps = pendingSeek.current;
      if (ps && s.isLoaded && s.duration > 0 && queueRef.current[indexRef.current]?.qid === ps.qid) {
        pendingSeek.current = null;
        // Lần trước nghe gần hết bài (còn < 8s) thì nghe lại từ đầu, không tua tới sát cuối rồi hết bài ngay
        if (ps.at > 0.5 && ps.at < s.duration - 8) {
          const curTitle = queueRef.current[indexRef.current]?.title ?? '?';
          flog(`auto seek (resume / new link) ${curTitle} [${ps.qid}]: ${s.currentTime.toFixed(1)} → ${ps.at.toFixed(1)}s`, 'music');
          p.seekTo(ps.at).catch(() => {});
        } else if (ps.at >= s.duration - 8) flog(`stopped at ${ps.at.toFixed(1)}s (near the end) → playing from the start`, 'music');
      }
      // Nhật ký (dò lỗi "nhạc tự dừng"): ghi mỗi lần đổi giữa phát / dừng / đang chờ tải
      const pst = `${s.playing ? 'playing' : 'paused'}${s.isBuffering ? '+buffering' : ''}${s.isLoaded ? '' : '+not loaded'}`;
      if (pst !== lastPst.current) {
        flog(`player: ${lastPst.current || '-'} → ${pst} at ${s.currentTime.toFixed(1)}/${(s.duration ?? 0).toFixed(1)}s (${queueRef.current[indexRef.current]?.title ?? '?'})`, 'music');
        lastPst.current = pst;
      }
      bgStats.status++;
      setIsPlaying(s.playing);
      // App ở nền: không cập nhật thanh thời gian / lời bài hát (không ai thấy) — trước đây cả player vẽ lại mỗi 0,5 giây
      // ngay cả khi tắt màn hình, cộng dồn làm iOS tắt app vì dùng CPU quá mức (cpu_resource_fatal)
      // While the next song is loading, the player still reports the OLD song: keep its time out of the progress (the
      // saved session would pair the new song with the old song's second, and the new song's bar would show it)
      if (!loadingRef.current) progressRef.current = s.currentTime;
      playClock.t = s.currentTime;
      playClock.at = Date.now();
      playClock.playing = s.playing;
      if (AppState.currentState === 'active' && !loadingRef.current) {
        setProgress(s.currentTime);
        checkFrameLoop('player (time updates)');
      }
      // The song stopped and the app didn't ask for it: iOS / Android paused it (call, notification sound, Siri, alarm,
      // headphones or Bluetooth disconnected, or pause pressed on the lock screen / headphones). Logged so we can tell
      // these apart from bugs (log 24/11 00:40: music stopped at 193/205 s in the background and never came back).
      const prev = lastStatus.current;
      // Playback just (re)started after a pause or a load: the "stuck" clock starts now. Without this, time spent paused
      // or in the background counted as "stuck" and the first check after play reloaded the link for nothing
      if (s.playing && (!prev || !prev.playing || !prev.isLoaded)) stallRef.current = { t: s.currentTime, at: Date.now() };
      if (prev?.playing && !s.playing && !s.isBuffering && s.isLoaded && !loadingRef.current && Date.now() - userToggleAt.current > 1500 && !(s.duration > 0 && s.currentTime >= s.duration - 1)) {
        flog(`paused from outside the app (call / notification / Siri, headphones or Bluetooth disconnected, or pause on the lock screen / headphones) · ${AppState.currentState === 'active' ? 'app open' : 'app in background'}`, 'music');
      }
      // Paused, left the app (another app, Control Center), came back and pressed play: on iOS the same song sometimes
      // starts again from 0 (logs 28/11: paused at 9.7 s → play at 0.0 s; user report from TikTok 30/11). Remember where
      // it was paused and, when the same song resumes near 0, seek back there. Works for the lock screen too.
      const qidNow = queueRef.current[indexRef.current]?.qid ?? null;
      if (prev?.playing && !s.playing && s.isLoaded && !loadingRef.current && s.currentTime > 3 && !(s.duration > 0 && s.currentTime >= s.duration - 2)) {
        pausedAt.current = { qid: qidNow, t: s.currentTime };
      } else if (prev && !prev.playing && s.playing) {
        const pa = pausedAt.current;
        pausedAt.current = null;
        if (pa && pa.qid === qidNow && s.currentTime < 1 && !loadingRef.current) {
          flog(`auto seek (playback jumped back to the start) ${queueRef.current[indexRef.current]?.title ?? '?'} [${pa.qid}]: ${s.currentTime.toFixed(1)} → ${pa.t.toFixed(1)}s`, 'music');
          p.seekTo(pa.t).catch(() => {});
        }
      }
      lastStatus.current = { playing: s.playing, isBuffering: s.isBuffering, isLoaded: s.isLoaded, currentTime: s.currentTime, qid: qidNow };
      if (s.isLoaded) loadAtRef.current = 0; // bài đã nạp xong
      checkStallRef.current();
      // Chế độ âm thanh (8D / Phòng hoà nhạc) bám theo trình phát chính
      fxTick(queueRef.current[indexRef.current]?.id ?? null, s.playing, s.currentTime, s.duration ?? 0, s.isBuffering);
      // Last.fm logging (Seas, off unless turned on in Settings)
      // Chuyển bài mượt (crossfade 6 giây) — chỉ khi không bật bộ hiệu ứng
      if (s.isLoaded) audio().crossfadeTick(s.currentTime, s.duration ?? 0, s.playing, !engineOn() && !sleepBlocksCrossfade(), (m) => flog(m, 'music'));
      // Sleep timer (fade out, then pause; or pause at the end of this song). Counted as an app pause, not "stopped by the system"
      if (s.isLoaded) {
        const why = sleepTick(s.playing, s.currentTime, s.duration ?? 0, () => {
          userToggleAt.current = Date.now();
          p.pause();
        });
        if (why) flog(why, 'music');
      }
      // Đếm số giây thật sự nghe của bài này (cho trang Thống kê); đổi bài thì ghi lại cho bài trước
      const curId = queueRef.current[indexRef.current]?.id ?? null;
      const L = listenRef.current;
      if (L.id !== curId) {
        if (L.id && L.secs >= 5) setLastPlaySecs(L.id, L.secs);
        // Suggestions learn from this: songs left early make their artist less likely for the rest of the session
        const left = L.id ? queueRef.current.find((x) => x.id === L.id) : undefined;
        if (left) noteListen(left, L.secs);
        listenRef.current = { id: curId, secs: 0, t: s.currentTime };
      } else {
        const dt = s.currentTime - L.t;
        if (s.playing && dt > 0 && dt < 3) L.secs += dt / (getLiveRate() || 1);
        L.t = s.currentTime;
      }
      // Độ dài bài khi phát qua mạng hay nhích lên xuống vài phần trăm giây mỗi lần báo:
      // chỉ cập nhật khi lệch thật (> 0,5s), không thì cả app vẽ lại liên tục chỉ vì con số lẻ
      if (s.isLoaded && s.duration > 0) setDuration((d) => (Math.abs(d - s.duration) > 0.5 ? s.duration : d));
      // Hết bài mà trình phát KHÔNG có bài kế tiếp xếp sẵn (có thì nó tự chuyển, app chỉ cập nhật theo ở onTrackChange):
      // báo của thư viện, hoặc tự nhận biết khi đã chạy tới cuối và dừng
      // Android: when a new song is loaded, the player sometimes reports "finished" for it after 0.2 s
      // (log 23/11, Galaxy S21 FE: the app skipped through songs on its own, several times a second).
      // Trust "finished" only near the real end of the song.
      // Length unknown (0.0/0.0s, seen right after a new song loads on Android, log 23/11): only trust "finished" once the
      // song has had time to really play, otherwise the app skipped 2-3 songs after one tap (user report 27/11)
      const nearEnd = s.duration > 0 ? s.currentTime >= s.duration - 2 : Date.now() - loadStartedAt.current > 10000;
      if (s.didJustFinish && !nearEnd) flog(`false song-end report (at ${s.currentTime.toFixed(1)}/${(s.duration ?? 0).toFixed(1)}s) → ignored`, 'music');
      const ended =
        (s.didJustFinish && nearEnd) ||
        (!audio().hasNext() && s.isLoaded && s.duration > 0 && !s.playing && s.currentTime >= s.duration - 0.3);
      if (ended && !loadingRef.current && endedFor.current !== reqId.current) {
        endedFor.current = reqId.current;
        flog(`song ended (${s.didJustFinish ? 'reported' : 'worked out'}) → next song`, 'music');
        advanceRef.current(true);
      }
    });
    return () => {
      clearTimeout(warm);
      sub.remove();
    };
  }, []);

  // Trình phát tự đổi bài (hết bài thì sang bài đã xếp sẵn, hoặc bấm Bài trước / Bài sau ở màn hình khoá):
  // app cập nhật theo (bài đang phát, thời gian, màn hình khoá, lịch sử) mà KHÔNG tải lại bài
  useEffect(() => {
    if (!musicSupported) return;
    audio().onTrackChange((key) => {
      flog('the player moved to another song by itself', 'music');
      const q = queueRef.current;
      const k = q.findIndex((x) => x.qid === key);
      if (k < 0) return;
      const t = q[k];
      ++reqId.current; // bỏ qua mọi lần tải đang dở
      loadingRef.current = false;
      setLoading(false);
      failedRef.current = false;
      setFailed(false);
      shuffleNext.current = null;
      indexRef.current = k;
      setIndex(k);
      setProgress(0);
      progressRef.current = 0; // same reason as in goTo: no old position with the new song
      setDuration(t.duration);
      if (t.thumb) ExpoImage.prefetch(bigThumb(t.thumb, 1200), 'memory-disk').catch(() => {});
      audio().showNowPlaying(nowPlayingMeta(t));
      recordPlay({ ...t, duration: t.duration }, t.ctx);
      // Queue the next two songs right now, without waiting for a re-render (normal order only; shuffle and offline
      // mode are left to the effect, which picks those songs)
      if (repeatRef.current !== 'one' && !shuffleRef.current && !offlineRef.current && q.length > 1) {
        const after = (j: number) => (j < q.length ? q[j] : repeatRef.current === 'all' ? q[j % q.length] : null);
        const ups = [after(k + 1), after(k + 2)].filter((x, i, a): x is QueueItem => !!x && x.qid !== t.qid && a.findIndex((y) => y?.qid === x.qid) === i);
        queueUpcomingRef.current(t.qid, ups, 'song just changed in the player');
      }
    });
    return () => audio().onTrackChange(null);
  }, []);

  // ---- Nhớ phiên nghe để mở lại app nghe tiếp
  const restored = useRef(false);
  const progressRef = useRef(0);
  if (AppState.currentState === 'active') progressRef.current = progress;
  // Quay lại app: thanh thời gian nhảy tới đúng chỗ đang phát
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') setProgress(progressRef.current);
    });
    return () => sub.remove();
  }, []);
  const saveSession = useCallback(() => {
    if (!restored.current) return; // chưa đọc xong phiên cũ thì đừng ghi đè
    const q = queueRef.current;
    if (q.length === 0) return;
    const i = indexRef.current;
    const from = Math.max(0, i - Math.floor(SESSION_MAX / 3));
    const data: SavedSession = {
      queue: q.slice(from, from + SESSION_MAX),
      index: i - from,
      position: needsLoad.current ? resumeAt.current : progressRef.current,
      shuffle: shuffleRef.current,
      repeat: repeatRef.current,
    };
    AsyncStorage.setItem(SESSION_KEY, JSON.stringify(data)).catch(() => {});
  }, []);

  // Mở app: đọc phiên cũ, hiện lại bài đang nghe (đang dừng) + hàng đợi, chưa nạp nhạc cho tới khi bấm phát
  useEffect(() => {
    AsyncStorage.getItem(SESSION_KEY)
      .then((raw) => {
        if (!raw || queueRef.current.length > 0) return; // đã kịp bấm phát bài khác thì thôi
        const d = JSON.parse(raw) as SavedSession;
        if (!Array.isArray(d.queue) || d.queue.length === 0) return;
        const q = d.queue.map(({ qid: _q, auto, ctx, ...tr }) => enqueue(tr as Track, ctx ?? single(tr as Track), !!auto));
        const i = Math.min(Math.max(0, d.index | 0), q.length - 1);
        commitQueue(q, i);
        shuffleRef.current = !!d.shuffle;
        setShuffle(!!d.shuffle);
        if (d.repeat === 'all' || d.repeat === 'one' || d.repeat === 'off') {
          repeatRef.current = d.repeat;
          setRepeat(d.repeat);
          if (musicSupported) audio().setLoopOne(d.repeat === 'one');
        }
        needsLoad.current = true;
        resumeAt.current = Math.max(0, Number(d.position) || 0);
        setDuration(q[i].duration);
        setProgress(resumeAt.current);
        // Lấy sẵn link bài đó để bấm phát là chạy ngay
        if (musicSupported) setTimeout(() => resolveUrl(q[i].id).catch(() => {}), 2500);
      })
      .catch(() => {})
      .finally(() => {
        restored.current = true;
      });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Ghi lại khi đổi bài / hàng đợi / trộn / lặp, mỗi 10 giây khi đang phát, và khi app chuyển xuống nền
  useEffect(() => {
    saveSession();
  }, [queue, index, shuffle, repeat, saveSession]);
  useEffect(() => {
    if (!isPlaying) {
      saveSession(); // vừa dừng: ghi đúng chỗ đang dừng
      return;
    }
    const id = setInterval(saveSession, 10000);
    return () => clearInterval(id);
  }, [isPlaying, saveSession]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      if (st !== 'active') saveSession();
    });
    return () => sub.remove();
  }, [saveSession]);

  const value = useMemo<PlayerContextValue>(
    () => ({
      track, isPlaying, duration, loading, failed, togglePlay, pause, next, prev, seekTo, playTrack,
      shuffle, repeat, toggleShuffle, cycleRepeat, liked, toggleLike,
      queue, index, playNext, addToQueue, removeFromQueue, reorderUpNext, jumpTo, autoplay, setAutoplay, radioLoading, loadMoreSuggestions,
      dockRef, playerRef, emergeFrom, setEmergeFrom,
    }),
    [
      track, isPlaying, duration, loading, failed, togglePlay, pause, next, prev, seekTo, playTrack, shuffle, repeat, toggleShuffle,
      cycleRepeat, liked, toggleLike, queue, index, playNext, addToQueue, removeFromQueue, reorderUpNext, jumpTo, autoplay,
      setAutoplay, radioLoading, loadMoreSuggestions, emergeFrom,
    ]
  );

  const dragValue = useMemo<DragContextValue>(() => ({ drag, setDrag }), [drag]);

  const store = useRef<Store>(makeStore()).current;
  store.value = value;
  useLayoutEffect(() => {
    store.listeners.forEach((l) => l());
  }, [value, store]);

  return (
    <PlayerContext.Provider value={value}>
      <StoreContext.Provider value={store}>
      <ProgressContext.Provider value={progress}>
        <DragContext.Provider value={dragValue}>{children}</DragContext.Provider>
      </ProgressContext.Provider>
      </StoreContext.Provider>
    </PlayerContext.Provider>
  );
}

export function usePlayer() {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error('usePlayer must be used inside PlayerProvider');
  return ctx;
}


// Chỉ lấy vài phần của trạng thái phát nhạc; màn hình chỉ vẽ lại khi đúng những phần đó đổi
export function usePlayerPick<K extends keyof PlayerContextValue>(...keys: K[]): Pick<PlayerContextValue, K> {
  const store = useContext(StoreContext);
  if (!store) throw new Error('usePlayerPick must be used inside PlayerProvider');
  const cache = useRef<Pick<PlayerContextValue, K> | null>(null);
  const get = () => {
    const v = store.value!;
    const prev = cache.current;
    if (prev && keys.every((k) => prev[k] === v[k])) return prev;
    const next = {} as Pick<PlayerContextValue, K>;
    for (const k of keys) next[k] = v[k];
    cache.current = next;
    return next;
  };
  return useSyncExternalStore(store.subscribe, get);
}

// Số giây đã phát của bài hiện tại (chỉ dùng ở chỗ thật sự cần hiện thời gian)
export function useProgress() {
  return useContext(ProgressContext);
}

export function useDrag() {
  const ctx = useContext(DragContext);
  if (!ctx) throw new Error('useDrag must be used inside PlayerProvider');
  return ctx;
}
