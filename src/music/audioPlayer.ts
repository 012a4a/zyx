import { createAudioPlayer, createAudioPlaylist, setAudioModeAsync, AudioMetadata, AudioPlayer, AudioPlaylist } from 'expo-audio';
import { AppState } from 'react-native';

// ---- The app's main player: a "playlist" (AudioPlaylist) instead of a single song.
// Why: the lock screen / Dynamic Island / Android notification only show Previous / Next when the player has a previous / next song.
// The playlist here is a small "window" following the app's queue:
//   [ ...played songs | playing song | next song (link fetched ahead) ]
//  - song ends: the player moves to the next song immediately (no silence, works with the screen off)
//  - Next / Previous on the lock screen: the player switches itself, then tells the app (onTrackChange) so it follows
//  - the app picks a song (tapping another song, Next in the app...): the app calls startTrack()
// Each slot in the playlist has a "key" = the song's queue id (qid), to know which slot is which song.

let pl: AudioPlaylist | null = null;
let keys: string[] = [];
let uris: string[] = []; // link of each slot (parallel to keys) — so crossfade reopens the right playing song
let currentKey: string | null = null;
let lockScreenOn = false;
let trackListener: ((key: string) => void) | null = null;

// ---- Volume
// userVol = volume the user drags in the player. fxMix = share of sound moving to the effects engine (Audio mode, 0..1):
// with 8D / Concert hall on, the main player keeps running (lock screen, background, song changes) but muted,
// the real sound comes from the effects engine (src/player/fxEngine.ts)
let userVol = 1;
let fxMix = 0;
let duck = 1; // temporary dip when switching audio mode (down then gradually back up)
let xIn = 1; // crossfade: the new song rises from 0 to 1
let sleepFade = 1; // sleep timer: fades to 0 over the last 30 s before it pauses (sleepTimer.ts)
const volListeners = new Set<(v: number) => void>();
function applyVolume() {
  if (pl) pl.volume = userVol * (1 - fxMix) * duck * xIn * sleepFade;
}
export function getUserVolume() {
  return userVol;
}
export function setUserVolume(v: number) {
  userVol = Math.max(0, Math.min(1, v));
  applyVolume();
  volListeners.forEach((l) => l(userVol));
}
export function onUserVolume(cb: (v: number) => void) {
  volListeners.add(cb);
  return () => {
    volListeners.delete(cb);
  };
}
// Sleep timer fade (0..1). Listeners are told too, so the effects engine (8D / hall) follows; the volume slider keeps
// showing the user's own volume
export function setSleepFade(f: number) {
  const v = Math.max(0, Math.min(1, f));
  if (Math.abs(v - sleepFade) < 0.005) return;
  sleepFade = v;
  applyVolume();
  volListeners.forEach((l) => l(userVol));
}
export function getSleepFade() {
  return sleepFade;
}
export function setDuck(d: number) {
  duck = Math.max(0, Math.min(1, d));
  applyVolume();
}
// Diagnostics: the main player's real volume and what it is made of (log 27/11: a song played with the timeline
// moving but no sound while the effects source was stuck at 0 s)
export function volumeDebug(): string {
  const v = (n: number) => n.toFixed(2);
  return `main=${pl ? v(pl.volume) : '-'} (user ${v(userVol)} · fx ${v(fxMix)} · duck ${v(duck)} · fadeIn ${v(xIn)})`;
}

export function setFxMix(m: number) {
  fxMix = Math.max(0, Math.min(1, m));
  applyVolume();
}

// Playback speed (Slowed / Sped up). The main player runs at the same speed so time, lock screen and song changes match
// the effects engine (the real sound — pitch changed too — comes from the effects engine, see fxEngine)
let rate = 1;
export function setRate(r: number) {
  rate = r;
  if (pl) {
    try {
      pl.playbackRate = r;
    } catch {}
  }
}

// While an effect plays, the main player is silent and only keeps time (lock screen, progress bar, next song).
// fxEngine moves it to the position the effects source is really at, so the music you hear never has to jump.
export function seekMain(t: number) {
  pl?.seekTo(Math.max(0, t)).catch(() => {});
}

export function getPlayer(): AudioPlaylist {
  if (!pl) {
    // shouldPlayInBackground: keeps playing with the screen off / in another app
    // interruptionMode 'doNotMix': the main music app (stops other playing apps), required for lock screen controls
    setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: 'doNotMix' }).catch(() => {});
    pl = createAudioPlaylist({ updateInterval: 500, loop: 'none' });
    applyVolume();
    if (rate !== 1) {
      try {
        pl.playbackRate = rate;
      } catch {}
    }
    // The player changed song itself (song ended, or lock screen button): tell the app
    pl.addListener('trackChanged', ({ currentIndex }) => {
      const key = keys[currentIndex];
      if (!key || key === currentKey) return; // the app itself just asked for it → it already knows
      currentKey = key;
      trackListener?.(key);
    });
  }
  return pl;
}

// The app subscribes to know when the player changes song itself
export function onTrackChange(cb: ((key: string) => void) | null) {
  trackListener = cb;
}

// The app picks a song to play. If it's right after / right before in the playlist, just switch (fast, no reload).
// Otherwise rebuild the playlist: [previous song (if its link is ready)], this song
// ---- restarting the JS (an update) while there is sound (09/12)
// A restart only replaces the JS: the native player it made keeps playing, and the new JS starts with its own
// player, paused. That left a song playing that nothing on screen controlled ("the mini player shows another song,
// paused, while music plays"): the Lab app restarted into a fresh update 360 ms after Play was pressed.
let lastStartAt = 0;
// true while a song is playing, loading, or was asked for in the last seconds: not the moment to restart the app
export function audioBusy(): boolean {
  try {
    return (!!pl && (pl.playing || (pl as unknown as { isBuffering?: boolean }).isBuffering === true)) || Date.now() - lastStartAt < 15000;
  } catch {
    return false;
  }
}
// just before the JS is restarted: stop and release every native player, so nothing is left playing on its own
export function releaseForReload() {
  endCrossfade();
  const p = pl;
  pl = null;
  if (!p) return;
  try {
    p.pause();
  } catch {}
  try {
    (p as unknown as { remove?: () => void }).remove?.();
  } catch {}
}

export function startTrack(key: string, uri: string, prev?: { key: string; uri: string } | null) {
  lastStartAt = Date.now();
  const p = getPlayer();
  const cur = p.currentIndex;
  currentKey = key;
  endCrossfade(); // user picked a song: drop any running crossfade
  if (keys[cur] === key && p.trackCount > 0) {
    p.seekTo(0).catch(() => {});
  } else if (keys[cur + 1] === key && cur + 1 < p.trackCount) {
    p.next();
  } else if (cur > 0 && keys[cur - 1] === key) {
    p.previous();
  } else {
    p.clear();
    keys = [];
    uris = [];
    if (prev) {
      p.add({ uri: prev.uri });
      keys.push(prev.key);
      uris.push(prev.uri);
    }
    p.add({ uri });
    keys.push(key);
    uris.push(uri);
    if (prev) p.skipTo(1);
  }
  p.play();
}

// Songs queued after the current one (links already fetched), in order; [] or null = nothing after it.
// Up to two are queued so pressing Next twice on the lock screen works before the app has fetched the next link
// (4/12: with only one queued, Next on the lock screen went a → b and then stopped).
// Songs already queued in the right order are kept (re-adding them would throw away what they buffered).
export function setNext(next: { key: string; uri: string } | { key: string; uri: string }[] | null) {
  const p = getPlayer();
  const cur = p.currentIndex;
  if (p.trackCount === 0) return;
  const want = next == null ? [] : Array.isArray(next) ? next : [next];
  let same = 0;
  while (same < want.length && keys[cur + 1 + same] === want[same].key && cur + 1 + same < p.trackCount) same++;
  if (same === want.length && p.trackCount === cur + 1 + want.length) return; // already correct
  // Remove slots after the correct part (from the end backwards: removing later slots doesn't interrupt the playing song)
  for (let i = p.trackCount - 1; i > cur + same; i--) p.remove(i);
  keys = keys.slice(0, cur + 1 + same);
  uris = uris.slice(0, cur + 1 + same);
  for (const n of want.slice(same)) {
    p.add({ uri: n.uri });
    keys.push(n.key);
    uris.push(n.uri);
  }
}

// Whether a next song is queued in the player (to know if a song end is handled by the player or the app)
export function hasNext() {
  const p = getPlayer();
  return p.currentIndex < p.trackCount - 1;
}

// Remember the loop mode in JS: READING `player.loop` on Android throws "Player is accessed on the wrong thread" (expo-audio calls
// ExoPlayer.getRepeatMode from the JS thread) — 300+ times in crossfadeTick every 0.5 s
let loopOne = false;
export function setLoopOne(one: boolean) {
  loopOne = one;
  getPlayer().loop = one ? 'single' : 'none';
}

// Show the playing song on the lock screen / Dynamic Island / notification bar (title, artist, image, play/pause, prev/next, seek bar).
// On Android this is also what keeps music playing in the background: without it the OS stops music after about 3 minutes.
// Enable controls the first time, later songs only update the info. Errors (e.g. unsupported in Expo Go) are ignored, music keeps playing
export function showNowPlaying(meta: AudioMetadata) {
  const p = getPlayer();
  try {
    if (!lockScreenOn) {
      p.setActiveForLockScreen(true, meta, { showNextTrack: true, showPreviousTrack: true });
      lockScreenOn = true;
    } else {
      p.updateLockScreenMetadata(meta);
    }
  } catch (e) {
    console.warn('[lockscreen]', e);
  }
}


// ---------------- Crossfade between songs (6 seconds) ----------------
// 6 seconds before the end: open a second player to play out the old song's tail (from the current spot), then let the main player
// move to the next song right away (lock screen, background, history... follow the new song as usual). During those 6 seconds the old tail
// fades out and the new song fades in ("equal power": total volume doesn't dip in the middle).
// The second player opens at ~10 seconds left to have time to load; if it isn't loaded in time, skip it and change songs normally.
// Doesn't run when: off in Settings, Audio mode / speed change on (the effects engine handles the sound), repeat one, song < 30 seconds.
const CROSSFADE_SEC = 6;
let xfadeOn = false;
let tail: AudioPlayer | null = null;
let xState: 'idle' | 'prep' | 'fading' = 'idle';
let xFor: string | null = null; // song (key) already crossfaded / being prepared — once per song
let xTimer: ReturnType<typeof setInterval> | null = null;

export function setCrossfadeEnabled(on: boolean) {
  xfadeOn = on;
  if (!on) endCrossfade();
}

function releaseTail() {
  const t = tail;
  tail = null;
  if (!t) return;
  try {
    t.pause();
  } catch {}
  try {
    t.remove();
  } catch {}
}

function endCrossfade() {
  if (xTimer) clearInterval(xTimer);
  xTimer = null;
  releaseTail();
  xState = 'idle';
  if (xIn !== 1) {
    xIn = 1;
    applyVolume();
  }
}

// Called on every main player status report (~0.5 s). allowed = effects engine / speed change off
// One step of the fade, from the clock: called by the 120 ms timer and also by every player status update, because
// with the screen off Android can stop JS timers. Then the new song stayed at volume 0 while it kept playing
// (Infinix report 30/11: the song plays on with the screen off but there is no sound)
let xT0 = 0;
let xMs = 0;
function stepFade() {
  const t = tail;
  if (xState !== 'fading' || !xMs) return;
  const k = Math.min(1, (Date.now() - xT0) / xMs);
  const b = userVol * duck;
  try {
    if (t) t.volume = b * Math.cos((k * Math.PI) / 2);
  } catch {}
  xIn = Math.sin((k * Math.PI) / 2);
  applyVolume();
  if (k >= 1) endCrossfade();
}
// Leaving the app (screen off, another app) in the middle of a fade: finish it now, new song at full volume
AppState.addEventListener('change', (s) => {
  if (s !== 'active' && xState !== 'idle') endCrossfade();
});

export function crossfadeTick(time: number, duration: number, playing: boolean, allowed: boolean, log?: (m: string) => void) {
  if (xState === 'fading') {
    if (!playing) endCrossfade(); // paused midway: end now, don't leave the old tail playing alone
    else stepFade();
    return;
  }
  const p = pl;
  // Not in the background: the fade needs steady updates that Android does not give with the screen off
  const bg = AppState.currentState !== 'active';
  if (!p || !xfadeOn || !allowed || !playing || bg || !(duration >= 30) || loopOne || rate !== 1) {
    if (xState === 'prep') endCrossfade();
    return;
  }
  const cur = p.currentIndex;
  const key = keys[cur];
  const remaining = duration - time;
  const nextReady = cur < p.trackCount - 1;
  if (xState === 'idle') {
    if (!nextReady || !key || xFor === key || !uris[cur]) return;
    if (remaining <= CROSSFADE_SEC + 4 && remaining > CROSSFADE_SEC + 0.6) {
      xFor = key;
      xState = 'prep';
      try {
        tail = createAudioPlayer({ uri: uris[cur] }, { updateInterval: 1000 });
        tail.volume = 0;
      } catch {
        endCrossfade();
      }
    }
    return;
  }
  // prep
  if (!nextReady || keys[cur] !== xFor || remaining > CROSSFADE_SEC + 4.5) {
    endCrossfade(); // seek back / song change / next song removed: stop
    return;
  }
  if (remaining > CROSSFADE_SEC) return;
  const t = tail;
  if (!t || !t.isLoaded) {
    log?.('crossfade: the end of the song was not loaded in time → normal song change');
    endCrossfade();
    return;
  }
  xState = 'fading';
  const from = time + 0.12;
  t.seekTo(from)
    .catch(() => {})
    .then(() => {
      if (xState !== 'fading' || tail !== t) return;
      const base = userVol * duck;
      t.volume = base;
      t.play();
      xIn = 0;
      applyVolume();
      p.next(); // main player moves to the next song (the app is told via trackChanged as on song end)
      log?.(`crossfade ${CROSSFADE_SEC}s from ${from.toFixed(1)}s`);
      xT0 = Date.now();
      xMs = Math.max(1000, (duration - from) * 1000);
      xTimer = setInterval(stepFade, 120);
    });
}
