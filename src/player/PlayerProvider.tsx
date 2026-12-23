import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, View } from 'react-native';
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
import './crossfade'; // load the crossfade setting
import { bgStats, checkFrameLoop } from '../data/applog';
import { noteListen, suggestNext, type SuggestReason } from '../music/recommend';
import { useTheme } from '../theme/ThemeProvider';
import { makeT } from '../i18n';

// ---- Each song's playback link, fetched ahead of time
// In the background (screen off), the iPhone only lets the app keep running while it's PLAYING audio. If a song ends and we wait seconds for the next
// song's link (network call), there's silence → iOS puts the app to "sleep" → the next song never plays (one song then stops).
// So the next song's link is fetched while the current one plays: the song ends and the next plays right away, no silence.
const URL_TTL = 3 * 60 * 60 * 1000; // YouTube links expire after ~6 hours, keep 3 hours to be safe
const urlCache = new Map<string, { url: string; at: number }>();
const SC_TTL = 4 * 60 * 1000; // SoundCloud stream links last only minutes
const ttlOf = (id: string) => (isSoundcloud(id) ? SC_TTL : URL_TTL);
const urlPending = new Map<string, Promise<string>>();
function resolveUrl(id: string): Promise<string> {
  const local = localUri(id); // downloaded song: play straight from the file
  if (local) return Promise.resolve(local);
  const c = urlCache.get(id);
  if (c && Date.now() - c.at < ttlOf(id)) return Promise.resolve(c.url);
  const pending = urlPending.get(id);
  if (pending) return pending; // already being fetched (e.g. prefetch): share it, don't call twice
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
  // muxed=true: mp4 link with video, the iPhone plays it (audio-only links failed on iOS)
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
// Whether the link is already available (no network call): used to queue the previous song in the player for the lock screen Previous button
function cachedUrl(id: string): string | null {
  const local = localUri(id);
  if (local) return local;
  const c = urlCache.get(id);
  return c && Date.now() - c.at < ttlOf(id) ? c.url : null;
}

export type ViewRef = React.ElementRef<typeof View>;
type DragState = { kind: 'dock' | 'player'; target: Position | MiniAnchor | 'merge' };

// Shown when nothing is playing. The text is translated where the track is picked (see `idleTrack` in PlayerProvider)
const IDLE: Track = { id: 'none', title: '', artist: '', color: '#333333', duration: 0 };

export type Repeat = 'off' | 'all' | 'one';

// A song in the queue. qid is this queue entry's own id (the same song added twice is still distinguishable).
// auto = a song the app added itself (radio when the queue runs out).
// ctx = where this song was played from (playlist, album, mix...), for the listening history.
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
// The last listening session (queue, playing song, position, shuffle/repeat) to resume on app reopen
const SESSION_KEY = 'zyx:session';
const SESSION_MAX = 300; // save at most 300 songs around the playing one
type SavedSession = { queue: QueueItem[]; index: number; position: number; shuffle: boolean; repeat: Repeat };

// Song info for the lock screen / background music notification.
// Image: take the big version (600px). Before the small list image (60–120px) was passed directly so the notification image was blurry
const nowPlayingMeta = (t: Track) => ({ title: t.title, artist: t.artist, artworkUrl: t.thumb ? bigThumb(t.thumb, 600) : undefined });

// Still online: ping a tiny Google address (returns empty), over 3 seconds counts as offline

interface PlayerContextValue {
  track: Track;
  isPlaying: boolean;
  duration: number; // total seconds
  loading: boolean;
  togglePlay: () => void;
  pause: () => void; // stop playback if it is playing, without logging it as a user action (used by the app lock)
  failed: boolean; // couldn't get a playback link for the current song (tap play to retry)
  next: () => void;
  prev: () => void;
  seekTo: (seconds: number) => void;
  shuffle: boolean;
  repeat: Repeat;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  liked: Set<string>;
  toggleLike: (id: string, t?: Track) => void; // t: song info (when the song isn't in the queue)
  // ctx: where it was played from (shown under Recent). Empty = single song.
  playTrack: (t: Track, list?: Track[], ctx?: PlayContext) => void;
  // Queue
  queue: QueueItem[];
  index: number; // position of the playing song in the queue
  playNext: (t: Track) => void; // insert right after the playing song
  addToQueue: (t: Track) => void; // add to the end of the user-added part (before the radio songs)
  removeFromQueue: (qid: string) => void;
  reorderUpNext: (qids: string[]) => void; // new order of the songs after the playing one
  jumpTo: (qid: string) => void;
  autoplay: boolean; // when the queue runs out, play related songs automatically
  setAutoplay: (v: boolean) => void;
  radioLoading: boolean;
  loadMoreSuggestions: () => void; // Queue scrolled to the bottom: add the next batch of suggestions
  // The rest is for dragging / merging / detaching the dock and mini player
  dockRef: React.RefObject<ViewRef | null>;
  playerRef: React.RefObject<ViewRef | null>;
  emergeFrom: { cx: number; cy: number } | null;
  setEmergeFrom: (o: { cx: number; cy: number } | null) => void;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);
// Played time lives on its own: it changes constantly (several times per second). Before it lived with everything else
// so each change redrew the whole app (every screen using usePlayer) → dropped frames while music played.
// Now only the progress bar reads it (useProgress)
const ProgressContext = createContext(0);
// JS-side playback clock: the player's last report (time, when reported, playing?).
// Lyrics interpolate from here instead of asking the player 12 times/second (asking the player sometimes blocked for a whole second
// while loading a long song → JS thread froze)
export const playClock = { t: 0, at: 0, playing: false };

// Playback state store so screens "pick" just the part they need (usePlayerPick).
// The old usePlayer() redraws a screen whenever ANYTHING changes (queue, loading, shuffle...);
// usePlayerPick('track', 'playTrack') only redraws when exactly those two change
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

// Dock/mini player drag state is separate: it changes constantly while dragging, sharing it would redraw the whole app on every finger move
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
  bgStats.renders++; // count redraws (background log)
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

  // Copies used in callbacks to avoid reading stale values
  const queueRef = useRef<QueueItem[]>([]);
  const indexRef = useRef(0);
  const loadingRef = useRef(false);
  const endedFor = useRef(-1); // which load already reported song end, avoids skipping twice
  const reqId = useRef(0); // guards against races when tapping songs rapidly
  const shuffleRef = useRef(false);
  // Shuffling: the next song is picked ahead (to fetch its link early), and that exact song is used at the switch
  const shuffleNext = useRef<{ from: number; to: number } | null>(null);
  const repeatRef = useRef<Repeat>('off');
  const advanceRef = useRef<(auto: boolean) => void>(() => {});
  const autoplayRef = useRef(true);
  const radioBusy = useRef<Promise<boolean> | null>(null);
  // App reopened: the old queue is shown again but music is NOT loaded yet (loads on play, then seeks to where you left off)
  const needsLoad = useRef(false);
  const resumeAt = useRef(0);
  const pendingSeek = useRef<{ qid: string; at: number } | null>(null);
  const goToRef = useRef<(i: number) => void>(() => {});
  const skipStreak = useRef(0); // number of broken songs (deleted / private) skipped in a row

  // Change the queue: always update both the copy (ref) and the state
  const commitQueue = useCallback((q: QueueItem[], i = indexRef.current) => {
    queueRef.current = q;
    indexRef.current = i;
    setQueue(q);
    setIndex(i);
  }, []);

  // Remember the autoplay choice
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

  // Watch for stalled music (see "Safety net" below). Declared before load() so load() can reset it
  const stallRef = useRef({ t: -1, at: 0 });
  const loadAtRef = useRef(0); // when the link was just handed to the player (0 = not waiting for any load)
  const load = useCallback(async (t: QueueItem) => {
    if (!musicSupported) return;
    needsLoad.current = false;
    if (pendingSeek.current && pendingSeek.current.qid !== t.qid) pendingSeek.current = null;
    const id = ++reqId.current;
    loadingRef.current = true;
    // Preload the big cover so it's ready when the player opens, no jerk
    if (t.thumb && musicSupported) ExpoImage.prefetch(bigThumb(t.thumb, 1200), 'memory-disk').catch(() => {});
    setLoading(true);
    setFailed(false);
    failedRef.current = false;
    setProgress(0);
    setDuration(t.duration);
    const t0 = Date.now();
    // New song: the "stalled" clock restarts (before it kept the mark from app launch → tapping a song immediately reported a 12 s stall)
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
      if (id !== reqId.current) return; // another song was tapped
      flog(`got link after ${Date.now() - t0}ms${uri.startsWith('file:') ? ' (downloaded song)' : ''}`, 'music');
      // The song right before in the queue (if its link is ready) is also queued in the player, so the lock screen Previous button works
      const q = queueRef.current;
      const k = q.findIndex((x) => x.qid === t.qid);
      const before = k > 0 ? q[k - 1] : null;
      const beforeUri = before ? cachedUrl(before.id) : null;
      audio().startTrack(t.qid, uri, before && beforeUri ? { key: before.qid, uri: beforeUri } : null);
      loadAtRef.current = Date.now();
      skipStreak.current = 0;
      stallRef.current = { t: -1, at: loadAtRef.current };
      // Lock screen / notification bar (Android: needed for long background playback)
      audio().showNowPlaying(nowPlayingMeta(t));
      // Write listening history after the song has played a few seconds (skimming through many songs doesn't log them:
      // each write makes Home / Library recompute, skimming 10 songs fast stalled for several seconds)
      setTimeout(() => {
        if (id === reqId.current) recordPlay({ ...t, duration: t.duration }, t.ctx);
      }, 4000);
    } catch (e) {
      console.warn('Could not play', t.title, e);
      // Song deleted / private on YouTube: say so clearly and move to the next song in the queue (at most the queue length, to avoid
      // looping forever when the whole list is broken)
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
      // Offline: automatically move to the next DOWNLOADED song in the queue (if any), otherwise tell the user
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

  // Tapping Next / Previous repeatedly: the UI changes song right away, but only the last song's music loads after ~0.3 s of no taps.
  // (Before, each tap loaded the song, wrote history, updated the lock screen... → fast taps stalled the JS thread up to 8 seconds)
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
      ++reqId.current; // drop the in-progress load of the song just skimmed past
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
      // Like Spotify: user-added songs go before the radio songs the app appends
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
      if (k < 0 || k === i) return; // don't remove the playing song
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
      // Songs missing from the new list (just in case) stay at the end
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

  // Near the end of the queue, fetch related songs ahead so the switch doesn't wait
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

  // The song that plays next: fetch its link ahead and queue it right after the playing song in the player. So:
  //  - the song ends and switches immediately, even with the screen off (no silence for the iPhone to put the app to "sleep")
  //  - the Next button on the lock screen / Dynamic Island works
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
    // Offline: the next song is the nearest DOWNLOADED song after (undownloaded songs can't play, skip them)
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
    fxPrefetch(nextTrackId); // Audio mode on: preload the next song's file
    const items = next2Item ? [nextItem, next2Item] : [nextItem];
    // App open: wait until the current song has played a bit before fetching the next link (don't compete for the network with the song just opened).
    // App in background (lock screen): fetch right away, so the lock screen Next button works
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

  // auto=true: the song ended by itself; auto=false: the user tapped Next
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
        // Queue ran out: append related songs and keep playing. If that fails, Next goes back to the start, while an auto end stops.
        extendRadio().then((ok) => {
          if (ok) goTo(indexRef.current + 1);
          else if (!auto) goTo(0);
        });
        return;
      }
      if (auto && repeatRef.current === 'off' && atEnd) return; // queue finished: stop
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
    // Repeat one: let the player itself loop, more reliable than seeking back to the start
    if (musicSupported) audio().setLoopOne(repeatRef.current === 'one');
  }, []);
  // Like: save on the device (SQLite) so it survives app restarts, and to have the Liked Songs playlist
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
    // Queue restored from the last session: load the song then seek to where you left off
    if (needsLoad.current) {
      const cur = queueRef.current[indexRef.current];
      if (!cur) return;
      pendingSeek.current = resumeAt.current > 3 ? { qid: cur.qid, at: resumeAt.current } : null;
      load(cur);
      return;
    }
    // The previous song couldn't play: tapping play retries loading it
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
    // Song not loaded yet (app just reopened): just remember the wanted position, play will seek there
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
  // Safety net when music stalls on its own:
  //  - the song is loaded, the player is "playing" (or waiting to load) but the time hasn't moved for 12 seconds → link cut / expired
  //  - the link was handed over but still hasn't loaded after 25 seconds
  // → fetch a new link and continue from the current position.
  // Runs both on status reports and every 3 seconds (when truly stuck, the player stops reporting so relying on reports alone misses it).
  // Not counted when no song is loaded (just opened the app, play not tapped yet).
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
    } // not loaded: keep the old resume position (if any)
    load(cur);
  };
  useEffect(() => {
    if (!musicSupported) return;
    const id = setInterval(() => checkStallRef.current(), 3000);
    return () => clearInterval(id);
  }, []);
  const listenRef = useRef<{ id: string | null; secs: number; t: number }>({ id: null, secs: 0, t: 0 });
  // Going to background / closing the app: save the seconds listened for the playing song (in case the app gets killed)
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
  // Track the player's real state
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
      // Resume from last time: once the song has loaded, seek to where you left off
      const ps = pendingSeek.current;
      if (ps && s.isLoaded && s.duration > 0 && queueRef.current[indexRef.current]?.qid === ps.qid) {
        pendingSeek.current = null;
        // If last time you were near the end of the song (< 8 s left), start over instead of seeking near the end and finishing immediately
        if (ps.at > 0.5 && ps.at < s.duration - 8) {
          const curTitle = queueRef.current[indexRef.current]?.title ?? '?';
          flog(`auto seek (resume / new link) ${curTitle} [${ps.qid}]: ${s.currentTime.toFixed(1)} → ${ps.at.toFixed(1)}s`, 'music');
          p.seekTo(ps.at).catch(() => {});
        } else if (ps.at >= s.duration - 8) flog(`stopped at ${ps.at.toFixed(1)}s (near the end) → playing from the start`, 'music');
      }
      // Log (debugging "music stops by itself"): write each change between playing / paused / waiting to load
      const pst = `${s.playing ? 'playing' : 'paused'}${s.isBuffering ? '+buffering' : ''}${s.isLoaded ? '' : '+not loaded'}`;
      if (pst !== lastPst.current) {
        flog(`player: ${lastPst.current || '-'} → ${pst} at ${s.currentTime.toFixed(1)}/${(s.duration ?? 0).toFixed(1)}s (${queueRef.current[indexRef.current]?.title ?? '?'})`, 'music');
        lastPst.current = pst;
      }
      bgStats.status++;
      setIsPlaying(s.playing);
      // App in background: don't update the progress bar / lyrics (no one sees them) — before the whole player redrew every 0.5 s
      // even with the screen off, adding up until iOS killed the app for excessive CPU use (cpu_resource_fatal)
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
      if (s.isLoaded) loadAtRef.current = 0; // the song finished loading
      checkStallRef.current();
      // Audio mode (8D / Concert hall) follows the main player
      fxTick(queueRef.current[indexRef.current]?.id ?? null, s.playing, s.currentTime, s.duration ?? 0, s.isBuffering);
      // Last.fm logging (Seas, off unless turned on in Settings)
      // Crossfade (6 seconds) — only when the effects engine is off
      if (s.isLoaded) audio().crossfadeTick(s.currentTime, s.duration ?? 0, s.playing, !engineOn() && !sleepBlocksCrossfade(), (m) => flog(m, 'music'));
      // Sleep timer (fade out, then pause; or pause at the end of this song). Counted as an app pause, not "stopped by the system"
      if (s.isLoaded) {
        const why = sleepTick(s.playing, s.currentTime, s.duration ?? 0, () => {
          userToggleAt.current = Date.now();
          p.pause();
        });
        if (why) flog(why, 'music');
      }
      // Count the seconds actually listened to this song (for the Stats page); on song change write them for the previous song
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
      // When streaming, the song length often wobbles by a few hundredths of a second per report:
      // only update on a real difference (> 0.5 s), otherwise the whole app keeps redrawing over a rounding digit
      if (s.isLoaded && s.duration > 0) setDuration((d) => (Math.abs(d - s.duration) > 0.5 ? s.duration : d));
      // Song ended and the player has NO next song queued (if it has, it switches itself and the app just follows in onTrackChange):
      // the library's report, or detect it ourselves when it reached the end and stopped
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

  // The player changed song itself (song ended and moved to the queued one, or Previous / Next on the lock screen):
  // the app follows (playing song, time, lock screen, history) WITHOUT reloading the song
  useEffect(() => {
    if (!musicSupported) return;
    audio().onTrackChange((key) => {
      flog('the player moved to another song by itself', 'music');
      const q = queueRef.current;
      const k = q.findIndex((x) => x.qid === key);
      if (k < 0) return;
      const t = q[k];
      ++reqId.current; // ignore any in-progress loads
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

  // ---- Remember the listening session to resume on app reopen
  const restored = useRef(false);
  const progressRef = useRef(0);
  if (AppState.currentState === 'active') progressRef.current = progress;
  // Back in the app: the progress bar jumps to the exact playing position
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') setProgress(progressRef.current);
    });
    return () => sub.remove();
  }, []);
  const saveSession = useCallback(() => {
    if (!restored.current) return; // don't overwrite before the old session has been read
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

  // App open: read the old session, show the song you were on (paused) + the queue, don't load music until play is tapped
  useEffect(() => {
    AsyncStorage.getItem(SESSION_KEY)
      .then((raw) => {
        if (!raw || queueRef.current.length > 0) return; // already started another song: skip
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
        // Fetch that song's link ahead so tapping play starts right away
        if (musicSupported) setTimeout(() => resolveUrl(q[i].id).catch(() => {}), 2500);
      })
      .catch(() => {})
      .finally(() => {
        restored.current = true;
      });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Save on song / queue / shuffle / repeat changes, every 10 seconds while playing, and when the app goes to background
  useEffect(() => {
    saveSession();
  }, [queue, index, shuffle, repeat, saveSession]);
  useEffect(() => {
    if (!isPlaying) {
      saveSession(); // just paused: save the exact paused position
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


// Only take some parts of the playback state; the screen only redraws when exactly those parts change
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

// Seconds played of the current song (only used where the time really needs to be shown)
export function useProgress() {
  return useContext(ProgressContext);
}

export function useDrag() {
  const ctx = useContext(DragContext);
  if (!ctx) throw new Error('useDrag must be used inside PlayerProvider');
  return ctx;
}
