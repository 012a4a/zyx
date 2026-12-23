import { useSyncExternalStore } from 'react';
import { bgStats, flushLog, log as appLog } from '../data/applog';
import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { audio } from '../music/lazy';
import { showToast } from '../components/toastBridge';

// ---- Audio modes: 8D (sound circling the head) and Concert hall (reverb like a big auditorium)
//
// expo-audio (the main player) has no effects, so react-native-audio-api (Web Audio for React Native) is added.
// How: the main player STILL runs as before (queue, lock screen, background, auto-advance, seeking...),
// just turned down to 0. The effects engine here plays THE SAME song, following the main player's time:
//   - song change → download the new song's file (use it directly if already downloaded), decode, then play through the effect chain
//   - pause / play / seek / repeat → on each main player status report (every 0.5 s) compare times, follow if off
//   - while the new song loads, sound still comes from the main player (no silence), then moves gradually to the effects engine once loaded
// Old app builds without this library (need a new build): fxSupported() = false, the mode button says to update the app.

type FxMode = 'off' | '8d' | 'hall';
// Speed: slow / fast also changes the pitch (like slowed / sped up versions online). Slowed + reverb adds a long reverb
// Seas: two gentle steps (Bit slower, Bit faster) between Original and Slowed / Sped up
export type FxSpeed = 'slowedReverb' | 'slowed' | 'bitSlower' | 'normal' | 'bitFaster' | 'spedUp' | 'nightcore';
const FX_SPEEDS: FxSpeed[] = ['slowedReverb', 'slowed', 'bitSlower', 'normal', 'bitFaster', 'spedUp', 'nightcore'];
const SPEED_RATE: Record<FxSpeed, number> = { slowedReverb: 0.85, slowed: 0.85, bitSlower: 0.93, normal: 1, bitFaster: 1.07, spedUp: 1.15, nightcore: 1.25 };

type Api = typeof import('react-native-audio-api');
type Ctx = InstanceType<Api['AudioContext']>;
type Buf = InstanceType<Api['AudioBuffer']>;
type Src = ReturnType<Ctx['createBufferSource']>;
type Node = ReturnType<Ctx['createGain']>;

let api: Api | null | undefined;
function lib(): Api | null {
  if (api !== undefined) return api;
  try {
    api = Platform.OS === 'web' ? null : (require('react-native-audio-api') as Api);
  } catch {
    api = null; // the installed app build doesn't have this native library
  }
  return api;
}
const fxSupported = () => lib() != null;

// ---------- Chosen mode (remembered between launches) ----------
const MODE_KEY = 'zyx:fxMode';
let mode: FxMode = 'off';
const modeListeners = new Set<() => void>();
AsyncStorage.getItem(MODE_KEY)
  .then((v) => {
    // 'hall' was taken out of the sound sheet (05/12, kept in the engine): a saved 'hall' starts as off
    if (v === '8d') {
      mode = v;
      uiMode = v;
      modeListeners.forEach((l) => l());
    }
  })
  .catch(() => {});

// ---------- Speed (Slowed / Sped up), applied to every song until turned off ----------
const SPEED_KEY = 'zyx:fxSpeed';
let speed: FxSpeed = 'normal';
const rate = () => SPEED_RATE[speed];
const reverbOn = () => speed === 'slowedReverb';
// A soft limiter at the very end of the effects output rounds off any peak above ~-2 dB instead of letting it crackle
// (clean below that, so it changes nothing on normal songs).
// The effects engine runs while 8D is on or the speed is changed
export const engineOn = () => mode !== 'off' || speed !== 'normal';
AsyncStorage.getItem(SPEED_KEY)
  .then((v) => {
    if (v && v !== 'normal' && (FX_SPEEDS as string[]).includes(v) && fxSupported()) {
      speed = v as FxSpeed;
      uiSpeed = speed;
      liveRate = rate();
      audio().setRate(rate());
      modeListeners.forEach((l) => l());
    }
  })
  .catch(() => {});
// Bass boost, Clear vocals, Loudness and the equalizer were removed from the app (Seas, 22/12): forget any saved
// setting, so the sound is always the song as it is
AsyncStorage.multiRemove(['seas:fxBass', 'seas:fxVocals', 'seas:fxLoud', 'seas:fxEq']).catch(() => {});
// ---------- What the user picked vs what the engine runs ----------
// Spamming 8D / Slowed / Sped up / Nightcore made the sound crackle (user report 05/12): every tap built a new effect chain
// (reverb impulses computed on the JS thread, a few hundred ms each) and started a morph on top of the one still running.
// Now the sheet shows the pick at once (uiMode / uiSpeed), and the engine follows only once the taps settle (latest wins)
let uiMode: FxMode = 'off';
let uiSpeed: FxSpeed = 'normal';
// 08/12 (Tyson: "spam the 4 speeds, then with 8D on"): wait a little longer for the taps to stop, and never start a
// change while a speed glide is still running; wait for it (at most ~1 s) and then apply only the latest pick
const SETTLE_MS = 300;
const GLIDE_WAIT_MS = 120;
let settleTimer: ReturnType<typeof setTimeout> | null = null;
let settleSince = 0;
function scheduleCommit() {
  if (settleTimer) clearTimeout(settleTimer);
  settleSince = Date.now();
  const run = () => {
    settleTimer = null;
    if (gliding && Date.now() - settleSince < 1300) {
      settleTimer = setTimeout(run, GLIDE_WAIT_MS);
      return;
    }
    if (uiSpeed !== speed) engineSetSpeed(uiSpeed);
    if (uiMode !== mode) engineSetMode(uiMode);
  };
  settleTimer = setTimeout(run, SETTLE_MS);
}
export function setFxSpeed(s: FxSpeed) {
  if (s !== 'normal' && !fxSupported()) {
    showToast('fx.needBuild');
    return;
  }
  if (s === uiSpeed) return;
  uiSpeed = s;
  AsyncStorage.setItem(SPEED_KEY, s).catch(() => {});
  modeListeners.forEach((l) => l());
  scheduleCommit();
}
function engineSetSpeed(s: FxSpeed) {
  if (s === speed) return;
  const wasLive = engineOn() && mix > 0.5 && !!source && source.id === curId;
  speed = s;
  flog(`speed → ${s} (${rate()}x)`);
  if (!wasLive) {
    stopGlide();
    liveRate = rate();
    audio().setRate(rate());
    swellNext = engineOn();
    transTok++;
    if (duck !== 1) rampDuck(1, 0.5);
    applyMode();
    return;
  }
  if (!engineOn()) {
    // Back to normal speed with no mode left: glide the speed to 1× then hand the sound back to the main player
    glideTo(1, () => transition(() => applyMode(true)));
    return;
  }
  // Listening through the effects engine: speed (and pitch) glide like a turntable; turning reverb on / off morphs
  glideTo(rate());
  applyMode();
}

// ---------- Turntable-style speed glide ----------
// The real speed right now (mid-glide it's between the old and new speed). The main player follows so the time still matches
let liveRate = 1;
export const getLiveRate = () => liveRate;
let glideTimer: ReturnType<typeof setInterval> | null = null;
let gliding = false;
function stopGlide() {
  if (glideTimer) clearInterval(glideTimer);
  glideTimer = null;
  gliding = false;
}
function glideTo(target: number, done?: () => void) {
  stopGlide();
  const src = source && source.id === curId ? source : null;
  const from = liveRate;
  if (!src || Math.abs(from - target) < 0.001) {
    liveRate = target;
    audio().setRate(target);
    done?.();
    return;
  }
  const MS = 1100;
  const STEP = 32;
  const steps = Math.max(1, Math.round(MS / STEP));
  let k = 0;
  gliding = true;
  glideTimer = setInterval(() => {
    k++;
    const x = k / steps;
    const e = x * x * x * (x * (6 * x - 15) + 10); // smootherstep: starts and lands gently
    const r = from + (target - from) * e;
    liveRate = r;
    // The main player (muted) only changes speed once when the glide ends: changing 25 times in a row froze the JS thread
    // for a whole second (the main player blocks on each change), turning a 0.8 s glide into 12 seconds
    const ok = src.setRate(r);
    if (!ok) {
      // The device can't glide the speed: crossfade to a reopened copy at the new speed
      stopGlide();
      liveRate = target;
      audio().setRate(target);
      flog('could not glide the speed → crossfade');
      crossfadeSource().finally(() => done?.());
      return;
    }
    if (k >= steps) {
      stopGlide();
      liveRate = target;
      src.rate = target;
      audio().setRate(target);
      flog(`speed glide done → ${target}x`);
      done?.();
    }
  }, STEP);
}

// Open a new copy of the song at the current speed then blend over (~0.6 s): the old copy fades out, the new one fades in
async function crossfadeSource() {
  const c = ctx;
  const old = source;
  const id = curId;
  if (!c || !old || !id || old.id !== id) {
    reopen();
    return;
  }
  try {
    const uri = await fileFor(id);
    const s = streamSource(c, id, uri);
    if (!s || curId !== id) {
      s?.close();
      reopen();
      return;
    }
    const FADE = 0.6;
    const t0 = c.currentTime;
    s.gain.gain.setValueAtTime(0, t0);
    s.play(expected());
    s.gain.gain.linearRampToValueAtTime(1, t0 + FADE);
    old.gain.gain.cancelScheduledValues(t0);
    old.gain.gain.setValueAtTime(old.gain.gain.value, t0);
    old.gain.gain.linearRampToValueAtTime(0, t0 + FADE);
    source = s;
    stuck = { p: -1, at: Date.now() };
    setTimeout(() => old.close(), FADE * 1000 + 200);
  } catch (e) {
    flog(`crossfade error: ${String(e)}`);
    reopen();
  }
}
export function useFxSpeed(): FxSpeed {
  return useSyncExternalStore(
    (l) => {
      modeListeners.add(l);
      return () => {
        modeListeners.delete(l);
      };
    },
    () => uiSpeed
  );
}
export function setFxMode(m: FxMode) {
  if (m !== 'off' && !fxSupported()) {
    showToast('fx.needBuild');
    return;
  }
  if (m === uiMode) return;
  uiMode = m;
  AsyncStorage.setItem(MODE_KEY, m).catch(() => {});
  modeListeners.forEach((l) => l());
  scheduleCommit();
}
function engineSetMode(m: FxMode) {
  if (m === mode) return;
  const wasOn = engineOn();
  mode = m;
  // Mode change by the user: music dips a little, switch, then rises back over ~1.5 seconds
  // (entering 8D the sound also gradually spreads out to both ears)
  const live = wasOn && mix > 0.5 && !!source && source.id === curId;
  if (!live) {
    // Listening to plain sound (no effects engine running yet): when turning on, wait for the effects engine to be ready before dipping - rising
    swellNext = engineOn();
    transTok++; // cancel any in-progress dip - rise and restore normal volume
    if (duck !== 1) rampDuck(1, 0.5);
    applyMode();
    return;
  }
  // Listening through the effects engine: morph to the new mode (turning fully off to Normal still moves smoothly back to the main player)
  if (!engineOn()) {
    transition(() => applyMode(true));
    return;
  }
  // 08/12: 8D on / off while a speed is running: dip the volume, swap, swell back (was an instant swap, it clicked)
  transition(() => applyMode());
}
export function useFxMode(): FxMode {
  return useSyncExternalStore(
    (l) => {
      modeListeners.add(l);
      return () => {
        modeListeners.delete(l);
      };
    },
    () => uiMode
  );
}

// ---------- Log (to debug "sound drops out while listening") ----------
// Records the effects engine state about every 2 seconds + events; the user sends it from the Audio mode sheet
const LOG: string[] = [];
export function flog(msg: string, tag: 'fx' | 'music' = 'fx') {
  const d = new Date();
  const hh = `${d.getHours()}`.padStart(2, '0');
  const mm = `${d.getMinutes()}`.padStart(2, '0');
  const ss = `${d.getSeconds()}`.padStart(2, '0');
  LOG.push(`${hh}:${mm}:${ss} [${AppState.currentState}] ${msg}`);
  if (LOG.length > 400) LOG.shift();
  appLog(tag, msg);
}
export const fxLogText = () => LOG.join('\n');
AppState.addEventListener('change', (st) => {
  flog(`app → ${st}; mode=${mode} ctx=${ctx?.state ?? '-'}`);
  if (st !== 'active' && engineOn() && ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
});

// ---------- Get the song file to decode ----------
// The song's playback link (same as the main player uses); PlayerProvider attaches it at startup
let resolver: ((id: string) => Promise<string>) | null = null;
export function setFxResolver(r: (id: string) => Promise<string>) {
  resolver = r;
}

function fs() {
  return require('expo-file-system') as typeof import('expo-file-system');
}
let dirReady = false;
function cacheDir() {
  const { Directory, Paths } = fs();
  const d = new Directory(Paths.cache, 'fx');
  if (!dirReady) {
    // Each launch cleans up the previous run's old files (just temporary copies, downloaded music lives elsewhere)
    try {
      if (d.exists) d.delete();
    } catch {}
    dirReady = true;
  }
  if (!d.exists) d.create({ intermediates: true, idempotent: true });
  return d;
}
const KEEP_FILES = 4; // keep the few most recent files (previous / next song) to avoid re-downloading
const fileOrder: string[] = [];
const filePending = new Map<string, Promise<string>>();
const safeName = (id: string) => `${id.replace(/[^a-zA-Z0-9_-]/g, '_')}.${id.startsWith('ia-') ? 'mp3' : 'mp4'}`; // free music is MP3

function fileFor(id: string): Promise<string> {
  const pending = filePending.get(id);
  if (pending) return pending;
  const job = (async () => {
    if (!resolver) throw new Error('no resolver');
    const uri = await resolver(id);
    if (uri.startsWith('file:')) return uri; // song already downloaded
    const { File } = fs();
    const target = new File(cacheDir(), safeName(id));
    if (!(target.exists && (target.size ?? 0) > 0) && id.startsWith('sc-')) {
      // SoundCloud: a stream of segments, joined into one file (music/soundcloud.ts)
      const { downloadSoundcloud } = require('../music/soundcloud') as typeof import('../music/soundcloud');
      await downloadSoundcloud(id, target);
    } else if (!(target.exists && (target.size ?? 0) > 0)) {
      // download in chunks: asking for the whole file at once makes YouTube's media server return 403
      const { rangeDownload } = require('../data/rangeDownload') as typeof import('../data/rangeDownload');
      await rangeDownload(uri, target);
    }
    const k = fileOrder.indexOf(id);
    if (k >= 0) fileOrder.splice(k, 1);
    fileOrder.push(id);
    while (fileOrder.length > KEEP_FILES) {
      const old = fileOrder.shift()!;
      try {
        const f = new File(cacheDir(), safeName(old));
        if (f.exists) f.delete();
      } catch {}
    }
    return target.uri;
  })().finally(() => filePending.delete(id));
  filePending.set(id, job);
  return job;
}

// Preload the next song's file (only while a mode is on), so the next song has effects right away
export function fxPrefetch(id: string | null) {
  if (!id || !engineOn() || !fxSupported()) return;
  // Wait for the current song's file to finish before loading the next (loading both at once can clog the main player's network)
  setTimeout(async () => {
    const cur = curId ? filePending.get(curId) : undefined;
    if (cur) await cur.catch(() => {});
    if (engineOn()) fileFor(id).catch(() => {});
  }, 4000);
}

// ---------- Âm thanh ----------
let ctx: Ctx | null = null;
let input: Node | null = null; // source → input → (effect chain) → master → duckNode → speaker
let master: Node | null = null;
let duckNode: Node | null = null;
// A soft limiter: straight line up to 0.8, then rounds off smoothly to 1 (a peak is squashed, not cut off with a crackle)
function limiterCurve() {
  const n = 2048;
  const curve = new Float32Array(n);
  const knee = 0.8;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    const y = a <= knee ? a : knee + (1 - knee) * Math.tanh((a - knee) / (1 - knee));
    curve[i] = Math.sign(x) * y;
  }
  return curve;
}
let chain: { key: string; exit: Node; stop: () => void } | null = null;
const chainKey = () => `${mode}|${reverbOn() ? 'reverb' : ''}`;

function context(): Ctx | null {
  const A = lib();
  if (!A) return null;
  if (ctx) return ctx;
  try {
    // iPhone: let expo-audio manage the audio session (background, lock screen, interruption on calls). This library doesn't touch it
    if (Platform.OS === 'ios') A.AudioManager.disableSessionManagement();
    ctx = new A.AudioContext();
    input = ctx.createGain();
    master = ctx.createGain();
    master.gain.value = 0;
    duckNode = ctx.createGain();
    duckNode.gain.value = duck;
    const limiter = ctx.createWaveShaper();
    limiter.curve = limiterCurve();
    limiter.oversample = '2x';
    master.connect(limiter);
    limiter.connect(duckNode);
    duckNode.connect(ctx.destination);
    audio().onUserVolume(() => setMix(mix, 0.05));
  } catch (e) {
    console.warn('[fx] AudioContext', e);
    ctx = null;
  }
  return ctx;
}

// Simulated reverb: noise decaying exponentially, highs decaying faster than lows (like a real room),
// plus a few early wall reflections in the first 80 ms. The two channels differ slightly so the sound widens
// Built once per audio context and reused: generating one took a few hundred ms on the JS thread, on every mode change
const impulses = new Map<string, Buf>();
let impulseCtx: Ctx | null = null;
function impulse(c: Ctx, seconds: number, early: number, damp: number): Buf {
  if (impulseCtx !== c) {
    impulses.clear();
    impulseCtx = c;
  }
  const key = `${seconds}|${early}|${damp}`;
  const hit = impulses.get(key);
  if (hit) return hit;
  const b = makeImpulse(c, seconds, early, damp);
  impulses.set(key, b);
  return b;
}
function makeImpulse(c: Ctx, seconds: number, early: number, damp: number): Buf {
  const rate = c.sampleRate;
  const len = Math.floor(rate * seconds);
  const buf = c.createBuffer(2, len, rate);
  for (let ch = 0; ch < 2; ch++) {
    const data = new Float32Array(len);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / rate;
      const env = Math.exp((-6.9 * t) / seconds); // -60dB at the end
      // filter coefficient decreasing over time: the reverb tail darkens
      const a = Math.max(0.04, 1 - damp * (t / seconds));
      lp += a * (Math.random() * 2 - 1 - lp);
      data[i] = lp * env;
    }
    // Early reflections
    for (let k = 0; k < 9; k++) {
      const at = Math.floor(rate * (0.008 + Math.random() * 0.075));
      if (at < len) data[at] += (Math.random() > 0.5 ? 1 : -1) * early * (1 - k / 10);
    }
    buf.copyToChannel(data, ch);
  }
  return buf;
}

function buildChain(c: Ctx, m: FxMode, reverb: boolean, startGain = 1) {
  // Each chain has its own input / output: two chains can overlap while switching modes (morph)
  const entry = c.createGain();
  const exit = c.createGain();
  exit.gain.value = startGain;
  input!.connect(entry);
  exit.connect(master!);
  let inp: Node = entry;
  const out = exit;
  const nodes: { disconnect: () => void }[] = [];
  const sources: { stop: (when?: number) => void }[] = [];
  const keep = <T extends { disconnect: () => void }>(n: T) => (nodes.push(n), n);

  // Slowed + reverb: a long, warm reverb stage (dark tail) placed before the audio mode
  if (reverb) {
    const stage = keep(c.createGain());
    const dry = keep(c.createGain());
    dry.gain.value = 0.72;
    entry.connect(dry);
    dry.connect(stage);
    const pre = keep(c.createDelay(0.2));
    pre.delayTime.value = 0.045;
    const verb = keep(c.createConvolver());
    verb.buffer = impulse(c, 3.2, 0.35, 0.95);
    const tone = keep(c.createBiquadFilter());
    tone.type = 'lowpass';
    tone.frequency.value = 5200;
    const wet = keep(c.createGain());
    wet.gain.value = 0.5;
    entry.connect(pre);
    pre.connect(verb);
    verb.connect(tone);
    tone.connect(wet);
    wet.connect(stage);
    inp = stage;
  }

  if (m === '8d') {
    // Sound circling the head (about one turn every 9 seconds):
    //  - left ↔ right: StereoPanner swings on a sine wave
    //  - when circling behind the head: gradually move to a branch with highs filtered out (muffled, quieter), on a cosine wave (a quarter turn off).
    //    The filter stays fixed, only the volume between the two branches changes. (The earlier version swept the filter frequency constantly → crackling)
    //  - plus a little small-room reverb for space
    //  - total volume always stays a margin below max (no distortion in loud passages)
    const RATE = 1 / 9;
    const pan = keep(c.createStereoPanner());
    const sin = c.createOscillator();
    sin.frequency.value = RATE;
    const panDepth = keep(c.createGain());
    // Gradually spreads out to both ears: the rotation depth rises from 0 to full in ~2.5 seconds
    panDepth.gain.setValueAtTime(0, c.currentTime);
    panDepth.gain.linearRampToValueAtTime(0.9, c.currentTime + 2.5);
    sin.connect(panDepth);
    panDepth.connect(pan.pan);

    // Front branch (clear) and behind-the-head branch (muffled)
    const front = keep(c.createGain());
    const back = keep(c.createGain());
    const lp = keep(c.createBiquadFilter());
    lp.type = 'lowpass';
    lp.frequency.value = 3800;
    lp.Q.value = 0.6;
    front.gain.value = 0.42; // 0.42 ± 0.4 → 0.82 (front) .. 0.02 (behind)
    back.gain.value = 0.32; // 0.32 ∓ 0.3 → 0.02 (front) .. 0.62 (behind)
    const cos = c.createOscillator();
    cos.setPeriodicWave(c.createPeriodicWave(new Float32Array([0, 1]), new Float32Array([0, 0])));
    cos.frequency.value = RATE;
    const fDepth = keep(c.createGain());
    fDepth.gain.value = 0.4;
    const bDepth = keep(c.createGain());
    bDepth.gain.value = -0.3;
    cos.connect(fDepth);
    fDepth.connect(front.gain);
    cos.connect(bDepth);
    bDepth.connect(back.gain);
    keep(sin);
    keep(cos);
    sources.push(sin, cos);
    sin.start();
    cos.start();

    const mixBus = keep(c.createGain());
    mixBus.gain.value = 1;
    inp.connect(pan);
    pan.connect(front);
    pan.connect(lp);
    lp.connect(back);
    front.connect(mixBus);
    back.connect(mixBus);
    mixBus.connect(out);

    const room = keep(c.createConvolver());
    room.buffer = impulse(c, 0.8, 0.3, 0.75);
    const wet = keep(c.createGain());
    wet.gain.value = 0.12;
    mixBus.connect(room);
    room.connect(wet);
    wet.connect(out);
  } else if (m === 'hall') {
    // Auditorium: the original sound + a long ~2.4 s reverb arriving slightly later (big room), slightly dark reverb
    const dry = keep(c.createGain());
    dry.gain.value = 0.7; // leave volume headroom for the added reverb (no distortion)
    inp.connect(dry);
    dry.connect(out);

    const pre = keep(c.createDelay(0.2));
    pre.delayTime.value = 0.03;
    const hall = keep(c.createConvolver());
    hall.buffer = impulse(c, 2.4, 0.5, 0.92);
    const tone = keep(c.createBiquadFilter());
    tone.type = 'lowpass';
    tone.frequency.value = 6500;
    const wet = keep(c.createGain());
    wet.gain.value = 0.42;
    inp.connect(pre);
    pre.connect(hall);
    hall.connect(tone);
    tone.connect(wet);
    wet.connect(out);
  } else {
    inp.connect(out);
  }

  return {
    key: `${m}|${reverb ? 'reverb' : ''}`,
    exit,
    stop: () => {
      sources.forEach((s) => {
        try {
          s.stop();
        } catch {}
      });
      try {
        (input as any)?.disconnect(entry);
      } catch {}
      [entry, exit, inp].forEach((n) => {
        try {
          n.disconnect();
        } catch {}
      });
      nodes.forEach((n) => {
        try {
          n.disconnect();
        } catch {}
      });
    },
  };
}

// mix: 0 = sound from the main player, 1 = sound from the effects engine. Moved gradually to avoid jumps
let mix = 0;
let mixTimer: ReturnType<typeof setInterval> | null = null;
function setMix(target: number, seconds = 0.35) {
  const c = ctx;
  const vol = audio().getUserVolume() * audio().getSleepFade();
  if (c && master) {
    const now = c.currentTime;
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(master.gain.value, now);
    master.gain.linearRampToValueAtTime(vol * target, now + Math.max(0.01, seconds));
  }
  // Main player: change volume in small steps at the same time
  if (mixTimer) clearInterval(mixTimer);
  const from = mix;
  const steps = Math.max(1, Math.round(seconds / 0.04));
  let k = 0;
  mix = target;
  if (steps === 1) {
    audio().setFxMix(target);
    return;
  }
  mixTimer = setInterval(() => {
    k++;
    audio().setFxMix(from + ((target - from) * k) / steps);
    if (k >= steps && mixTimer) {
      clearInterval(mixTimer);
      mixTimer = null;
    }
  }, 40);
}

// ---------- Dip - rise when switching modes ----------
let duck = 1;
let duckTimer: ReturnType<typeof setInterval> | null = null;
let transTok = 0;
let swellNext = false; // next time the effects engine is ready, switch over with a dip - rise
let wantMix = 0;

// Lower / raise the shared volume of both sound paths (main player and effects engine) to target over seconds
function rampDuck(target: number, seconds: number): Promise<void> {
  if (duckTimer) clearInterval(duckTimer);
  duckTimer = null;
  const c = ctx;
  if (c && duckNode) {
    const now = c.currentTime;
    duckNode.gain.cancelScheduledValues(now);
    duckNode.gain.setValueAtTime(duck, now);
    duckNode.gain.linearRampToValueAtTime(target, now + seconds);
  }
  const from = duck;
  const steps = Math.max(1, Math.round(seconds / 0.04));
  let k = 0;
  return new Promise((resolve) => {
    duckTimer = setInterval(() => {
      k++;
      // rise on a smooth curve (slowing at the end), dip evenly
      const x = k / steps;
      const e = target > from ? 1 - (1 - x) * (1 - x) : x;
      duck = from + (target - from) * e;
      audio().setDuck(duck);
      if (k >= steps) {
        if (duckTimer) clearInterval(duckTimer);
        duckTimer = null;
        duck = target;
        audio().setDuck(target);
        resolve();
      }
    }, 40);
  });
}

// Dip to ~30% in 0.3 s → make the change (swap effect chain / switch sound path) → rise back over 1.5 s
async function transition(change: () => void) {
  const tok = ++transTok;
  await rampDuck(0.3, 0.3);
  if (tok !== transTok) return;
  change();
  await rampDuck(1, 1.5);
}

// ---------- Following the main player ----------
// The effects engine's playback source. Prefers STREAMING the file (decoding chunks while playing, like an <audio> tag): only a few MB.
// Before it decoded the whole song into memory (~80-100MB per song): during long background playback the iPhone saw the RAM use and killed the app
// → music gone, even the Dynamic Island player gone. Only if the device can't stream this format is the whole song decoded as before
interface FxSource {
  id: string;
  rate: number; // speed the source is running at
  gain: Node; // the source's own volume (to blend two sources during crossfade)
  setRate(r: number): boolean; // change speed while playing; false = can't change
  playing: boolean;
  pos(): number; // playing position in the song (seconds)
  ended(): boolean; // reached the end of the file (a streaming source that finished the file can't seek / replay anymore, must reopen)
  play(at: number): void; // play from position at
  pause(): void;
  close(): void;
}

function streamSource(c: Ctx, id: string, uri: string): FxSource | null {
  const A = lib();
  if (!A || !input) return null;
  let path = uri.replace(/^file:\/\//, '');
  try {
    path = decodeURI(path);
  } catch {}
  const r = liveRate;
  const node: any = (c as any).context?.createFileSource?.({ source: path, loop: false, volume: 1, playbackRate: r, preservesPitch: false });
  if (!node) return null;
  // Connect the source into the effect chain (otherwise the library connects it straight to the speaker)
  const media = new A.MediaElementAudioSourceNode(c as any, { mediaElement: { getFileSourceNode: () => node } as any });
  const g = c.createGain();
  media.connect(g);
  g.connect(input);
  const src: FxSource = {
    id,
    rate: r,
    gain: g,
    setRate(v) {
      try {
        node.playbackRate = v;
        return Math.abs((node.playbackRate ?? v) - v) < 0.01;
      } catch {
        return false;
      }
    },
    playing: false,
    pos: () => (typeof node.currentTime === 'number' ? node.currentTime : -1),
    ended: () => typeof node.duration === 'number' && node.duration > 0 && node.currentTime >= node.duration - 0.3,
    play(at) {
      // seeking to near / past the end of the file: skip (a streaming source can get stuck looping at the end of the file)
      if (typeof node.duration === 'number' && node.duration > 0 && at >= node.duration - 0.5) return;
      try {
        node.seekToTime(Math.max(0, at));
        node.start(c.currentTime);
        (c as any).markRunningOnSourceStart?.();
        src.playing = true;
      } catch (e) {
        console.warn('[fx] play', e);
      }
    },
    pause() {
      try {
        node.pause();
      } catch {}
      src.playing = false;
    },
    close() {
      src.pause();
      try {
        media.disconnect();
      } catch {}
      try {
        g.disconnect();
      } catch {}
      try {
        node.onended = '0';
        node.disconnect(undefined);
      } catch {}
      bury(node, media, g);
    },
  };
  return src;
}

// Sentry REACT-NATIVE-A: when Hermes garbage-collects a closed source, react-native-audio-api tears the
// node down on the GC thread while the audio graph is still running and crashes (EXC_BAD_ACCESS in
// AudioFileSourceNode::releaseMediaElementSource). Keep closed sources referenced for a while so they are
// not collected right after a track change; only the oldest ones are released.
const graveyard: unknown[][] = [];
const GRAVEYARD_MAX = 30;
function bury(...objs: unknown[]) {
  graveyard.push(objs);
  if (graveyard.length > GRAVEYARD_MAX) graveyard.shift();
}

// Fallback: decode the whole song into memory (the old way)
async function bufferSource(c: Ctx, id: string, uri: string): Promise<FxSource> {
  const A = lib()!;
  const buffer: Buf = await A.decodeAudioData(uri);
  const r = liveRate;
  const g = c.createGain();
  g.connect(input!);
  let node: Src | null = null;
  let start = 0; // ctx.currentTime at start
  let offset = 0; // position in the song at that time
  const stopNode = () => {
    if (!node) return;
    try {
      node.stop();
    } catch {}
    try {
      node.disconnect();
    } catch {}
    node = null;
  };
  const src: FxSource = {
    id,
    rate: r,
    gain: g,
    setRate: () => false, // whole-song decoded source: change speed by reopening (crossfade)
    playing: false,
    pos: () => (node ? offset + (c.currentTime - start) * r : -1),
    ended: () => !!node && offset + (c.currentTime - start) * r >= buffer.duration - 0.3,
    play(at) {
      stopNode();
      if (!input || at >= buffer.duration - 0.05) return;
      const n = c.createBufferSource();
      n.buffer = buffer;
      n.playbackRate.value = r; // changes both speed and pitch
      n.connect(g);
      const when = c.currentTime + 0.03;
      n.start(when, Math.max(0, at + 0.03 * r));
      node = n;
      start = when;
      offset = Math.max(0, at + 0.03 * r);
      src.playing = true;
    },
    pause() {
      stopNode();
      src.playing = false;
    },
    close() {
      stopNode();
      try {
        g.disconnect();
      } catch {}
    },
  };
  return src;
}

let curId: string | null = null; // song the main player is playing
let source: FxSource | null = null; // ready source (only used if it's song curId)
let loadToken = 0;
let failedId: string | null = null;
let driftCount = 0;
let stuck = { p: -1, at: 0 }; // the effect source's last position that was still moving
let deadSince = 0;
let lastLog = 0; // when the audio engine stopped running (0 = running normally)
let last = { playing: false, time: 0, at: 0 };
let lastSeekAt = 0;
let lastLagLog = 0; // the main player's latest report
// Whether the effect source has really started (position advancing steadily, not jumping from a seek). If not, DON'T move the sound to
// the effects engine: before, tapping play while the app was going to the background left the new source stuck at 0 s but the sound was still
// moved to it → ~10 seconds of silence until the source was reopened more than 4 times and the sound returned to the main player
let prog: { src: FxSource | null; p: number; ok: boolean } = { src: null, p: -1, ok: false };

// Position in the song right now per the main player (while changing speed, song time runs faster / slower than the clock)
const expected = () => (last.playing ? last.time + ((Date.now() - last.at) / 1000) * liveRate : last.time);

// ---- Which player keeps time ----
// The effects source is what you hear; the main player is silent. They run on separate clocks and slowly drift apart,
// and the main player's reported time arrives late whenever the JS thread is busy. Seeking the effects source to
// follow the main player made the music skip mid-song. Now the effects source is never moved for drift: the silent
// main player is moved to it instead (inaudible). The effects source only follows a real jump of the main player:
// a seek, scrubbing on the lock screen, repeating the song.
const JUMP_SEC = 1.5; // the main player moved this much more (or less) than the clock says: a real seek
let mainJumped = false;
let mainStalled = false; // the main player is waiting for data while the effects source keeps playing
let nudgeAt = 0; // when the main player was last moved to the effects source (its next reports jump on purpose)
function nudgeMain(t: number) {
  nudgeAt = Date.now();
  last = { playing: last.playing, time: t, at: nudgeAt };
  audio().seekMain(t);
}
// ---- Song changes ----
// The next song's effects source is usually ready within a moment (its file was fetched ahead). Handing the sound to
// the main player meanwhile played the new song without the effect, then faded into the effect version slightly
// out of step: a stutter / echo at every song change. Now there is a short silence instead, up to HOLD_MS, and the
// new source fades in. Only a song that is not ready by then is heard through the main player.
const HOLD_MS = 2500;
const FADE_IN_SEC = 0.25;
let trackChangedAt = 0;

function dropSource() {
  source?.close();
  source = null;
}

let loadingId: string | null = null; // song whose source is being opened (spam taps must not restart it)
let loadingTok = -1; // its load token: a newer load or a cancel (loadToken++) makes the guard lapse by itself
async function loadTrack(id: string) {
  const token = ++loadToken;
  const c = context();
  if (!c) return;
  loadingId = id;
  loadingTok = token;
  try {
    const uri = await fileFor(id);
    if (token !== loadToken) return;
    let s: FxSource | null = null;
    try {
      s = streamSource(c, id, uri);
    } catch (e) {
      console.warn('[fx] stream', e);
      flog(`stream error: ${String(e)}`);
    }
    flog(`opening ${id} as ${s ? 'stream' : 'buffer'}`);
    if (!s) {
      // Decoding the whole song into RAM is only for short songs while the app is open. Decoding a long song (1-2 hour mix) whole
      // takes GBs of RAM and blocks the JS thread for a minute → iOS kills the app (cpu_resource_fatal). If it can't, use plain sound
      const dur = lastDuration;
      if (AppState.currentState !== 'active' || !(dur > 0) || dur > 600) {
        throw new Error(`will not decode the whole song (${AppState.currentState}, ${Math.round(dur)}s long)`);
      }
      flushLog();
      s = await bufferSource(c, id, uri);
    }
    if (token !== loadToken) {
      s.close();
      return;
    }
    dropSource();
    source = s;
    if (wantMix === 1) {
      // the effect is already what you hear (song change): bring the new song in softly instead of with a click
      const t0 = c.currentTime;
      s.gain.gain.setValueAtTime(0, t0);
      s.gain.gain.linearRampToValueAtTime(1, t0 + FADE_IN_SEC);
    }
    sync(true);
  } catch (e) {
    if (token !== loadToken) return;
    console.warn('[fx] could not set up the song', id, e);
    flog(`could not set up ${id}: ${String(e)}`);
    if (failedId !== id) showToast('fx.trackFail');
    failedId = id;
  } finally {
    if (loadingTok === token) loadingId = null;
  }
}

let morphUntil = 0; // a morph between two chains runs until then
let morphTimer: ReturnType<typeof setTimeout> | null = null;

// Reset everything to the current mode
// instant: switch immediately (no morph)
function applyMode(instant = false) {
  if (!engineOn()) {
    wantMix = 0;
    setMix(0, instant ? 0.05 : 0.35);
    const c = ctx;
    setTimeout(() => {
      if (engineOn()) return;
      dropSource();
      chain?.stop();
      chain = null;
      loadToken++;
      c?.suspend().catch(() => {});
    }, 450);
    return;
  }
  const c = context();
  if (!c) return;
  if (chain?.key !== chainKey() && Date.now() < morphUntil) {
    // A morph is still running: never stack a third chain on it (its gain would jump mid-ramp → a click).
    // Come back when it ends; whatever is picked by then is what gets built
    if (!morphTimer) {
      morphTimer = setTimeout(() => {
        morphTimer = null;
        if (engineOn()) applyMode();
      }, morphUntil - Date.now() + 30);
    }
  } else if (chain?.key !== chainKey()) {
    const old = chain;
    const live = !!old && mix > 0.5 && !!source && source.id === curId && last.playing && !instant;
    if (old && live) {
      // Morph: the old chain fades out, the new chain fades in (~1.2 s). 8D gradually spreads to both ears, the old reverb tail fades rather than being cut
      const MORPH = 1.2;
      const nw = buildChain(c, mode, reverbOn(), 0);
      const t0 = c.currentTime;
      old.exit.gain.cancelScheduledValues(t0);
      old.exit.gain.setValueAtTime(old.exit.gain.value, t0);
      old.exit.gain.linearRampToValueAtTime(0, t0 + MORPH);
      nw.exit.gain.setValueAtTime(0, t0);
      nw.exit.gain.linearRampToValueAtTime(1, t0 + MORPH);
      chain = nw;
      morphUntil = Date.now() + MORPH * 1000;
      flog(`morph ${old.key} → ${nw.key}`);
      setTimeout(() => old.stop(), MORPH * 1000 + 300);
    } else {
      old?.stop();
      chain = buildChain(c, mode, reverbOn());
    }
  }
  if (curId && source?.id !== curId && !(loadingId === curId && loadingTok === loadToken)) loadTrack(curId);
  sync(true);
}

// Reopen the playing song's source (sound temporarily back to the main player meanwhile)
// Reopen limit: over 4 times / minute for the same song, give up and use plain sound (avoids a CPU-heavy reopen loop)
let reopenLog: number[] = [];
let reopenFor: string | null = null;
let deadOpens = 0; // sources in a row for this song that never moved at all
function reopen() {
  const now = Date.now();
  if (reopenFor !== curId) {
    reopenFor = curId;
    reopenLog = [];
    deadOpens = 0;
  }
  reopenLog = reopenLog.filter((t) => now - t < 60000);
  reopenLog.push(now);
  // A source that never played a single frame twice in a row will not start on a third try either: give up sooner
  deadOpens = source && prog.src === source && !prog.ok ? deadOpens + 1 : 0;
  if ((reopenLog.length > 4 || deadOpens >= 2) && curId) {
    flog(deadOpens >= 2 ? 'the effect source would not run (stuck at the start twice) → normal sound for this song' : 'reopened the source too many times → normal sound for this song');
    flushLog();
    failedId = curId;
    loadToken++;
    dropSource();
    if (wantMix !== 0) {
      wantMix = 0;
      setMix(0, 0.2);
    }
    return;
  }
  if (wantMix !== 0) {
    wantMix = 0;
    setMix(0, 0.15);
  }
  dropSource();
  if (curId) loadTrack(curId);
}

// Sync with the main player. force: run again even if not off
function sync(force = false) {
  bgStats.sync++;
  if (!engineOn()) return;
  const c = ctx;
  if (!c || !chain) return;
  const src = source && source.id === curId ? source : null;
  if (!src) {
    // New song not ready: sound goes back to the main player, the old source stops
    if (source?.playing) source.pause();
    stuck = { p: -1, at: Date.now() };
    // song change while the effect is on: stay silent for a moment while the new source opens (see HOLD_MS)
    const holding = wantMix === 1 && loadingId === curId && Date.now() - trackChangedAt < HOLD_MS;
    if (!holding && wantMix !== 0) {
      wantMix = 0;
      setMix(0, 0.15);
    }
    return;
  }
  if (!last.playing) {
    // Pause: only stop the source, DON'T stop the audio engine (stopping and restarting it while the app is in the background may never produce sound again)
    if (src.playing) src.pause();
    deadSince = 0;
    stuck = { p: -1, at: Date.now() };
    return;
  }
  // Audio engine not running (stopped by the system in the background, a call...): try restarting; if still not running after 1.5 seconds
  // hand the sound back to the main player to avoid silence, and switch back to effects automatically once it runs again
  if (c.state !== 'running') {
    c.resume().catch((e) => flog(`resume error: ${String(e)}`));
    if (!deadSince) {
      deadSince = Date.now();
      flog(`audio context not running: ${c.state}`);
    }
    if (Date.now() - deadSince > 1500 && wantMix !== 0) {
      flog('→ sound back to the main player (audio context not running)');
      wantMix = 0;
      setMix(0, 0.2);
    }
    stuck = { p: -1, at: Date.now() };
    return;
  }
  deadSince = 0;
  // Speed just changed: the source is open at the old speed → reopen at the new speed
  if (gliding) return; // gliding speed: don't seek (both sides' times are changing in step)
  if (Math.abs(src.rate - liveRate) > 0.001) {
    flog(`source at ${src.rate}x, needs ${liveRate}x → crossfade`);
    src.rate = liveRate; // avoid calling again repeatedly while waiting
    crossfadeSource();
    return;
  }
  const want = expected();
  const now = Date.now();
  // The source finished the file but the main player went back to the start (repeat, seek back after the end...): a streaming source
  // can't seek back anymore → reopen the source from the file (already on the device, very fast). Meanwhile sound temporarily goes to the main player
  // The song reached the end (main player sitting at the end, waiting for the next song): DON'T reopen the source. The source file is usually slightly longer
  // than the seconds the main player reports (e.g. 261.4 vs 260.0) so before this was mistaken for "back to the start" → reopened
  // the source and seeked near the end of the file → JS thread at 100% for almost a minute, iOS killed the app during background listening (cpu_resource_fatal)
  const atEnd = lastDuration > 0 && want >= lastDuration - 2;
  if (atEnd && src.ended()) {
    if (src.playing) src.pause();
    return;
  }
  if (src.ended() && want < src.pos() - 1) {
    flog(`source reached the end of the file (pos=${src.pos().toFixed(1)}) but the music is at ${want.toFixed(1)}s → reopening`);
    reopen();
    return;
  }
  const drift = Math.abs(src.pos() - want);
  // A big difference (seek, repeat) is followed right away; a small one must happen twice in a row to follow (avoids jumps from delayed reports).
  // In the background reports are sparser and later → only follow a clear difference (seeking from the lock screen), avoiding back-and-forth seeks that lose sound
  const bg = AppState.currentState !== 'active';
  driftCount = drift > (bg ? 2.5 : 0.35) ? driftCount + 1 : 0;
  // Just seeked: wait ~0.6 s for the source to jump to the new spot (before, looping back at song end seeked 4 times in a row)
  const settling = now - lastSeekAt < 600;
  // How far the effects source is behind the main player (only logged: a source that fell behind is no longer pulled
  // forward, which skipped part of the song; the silent main player is moved back to it instead, below)
  const lag = want - src.pos();
  if (src.playing && lag > 0.6 && now - lastLagLog > 3000) {
    lastLagLog = now;
    // tens of seconds off right at song open = the main player just jumped to the resume position (not the device being busy)
    flog(lag > 5 ? `music jumped to ${want.toFixed(1)}s (resume / seek) → effect source follows` : `source ${lag.toFixed(2)}s behind the music (phone busy / data missing)`);
  }
  // The source was told to play but has not moved yet: seeking it again every tick does not help and blocks the JS
  // thread (iOS logs 27/11: stuck at 0.0 s, re-seeked every ~0.9 s for 13 s). Wait for the stuck check below instead
  const neverMoved = prog.src === src && !prog.ok;
  const reseekTooSoon = src.playing && neverMoved && now - lastSeekAt < 2500;
  // A real jump of the main player (seek, repeat), or a gap so big it can only be one: the effects source follows.
  // Plain drift between the two players: the silent main player follows the music you hear (see JUMP_SEC)
  const jumped = (mainJumped && !settling) || drift > 4;
  if (!src.playing || force || (jumped && !reseekTooSoon)) {
    if (src.playing) flog(`resync: off by ${drift.toFixed(2)}s`);
    mainJumped = false;
    driftCount = 0;
    lastSeekAt = now;
    src.play(want);
  } else if (drift > (bg ? 2.5 : 1) && driftCount >= 2 && !settling && prog.ok) {
    // (a silent player a little off only shifts the progress bar; moving it makes it fetch data again, so only when
    // the gap is clear)
    flog(`main player follows the effects source: drift ${drift.toFixed(2)}s`);
    driftCount = 0;
    lastSeekAt = now;
    nudgeMain(src.pos());
  }
  // The source hasn't moved for 2.5 seconds while music is playing (even after telling it to play / seek) → broken: reopen the source.
  // (The earlier version reset the mark on each seek, so a fully stuck source was never detected)
  const p = src.pos();
  if (prog.src !== src) prog = { src, p, ok: false };
  else {
    const dp = p - prog.p;
    if (dp > 0.02 && dp < 3) prog.ok = true;
    prog.p = p;
  }
  if (Math.abs(p - stuck.p) > 0.05) stuck = { p, at: now };
  else if (now - stuck.at > 2500) {
    flog(`source stuck at ${p.toFixed(1)}s → reopening`);
    stuck = { p, at: now };
    reopen();
    return;
  }
  if (now - lastLog > (bg ? 10000 : 2000)) { // app in background: log less often to stay light
    lastLog = now;
    flog(`ctx=${c.state} t=${c.currentTime.toFixed(1)} pos=${p.toFixed(1)} want=${want.toFixed(1)} mix=${mix.toFixed(2)} duck=${duck.toFixed(2)} vol=${audio().getUserVolume().toFixed(2)} · ${audio().volumeDebug()}`);
  }
  if (wantMix !== 1 && !prog.ok) {
    // source not running yet: sound stays with the main player (next sync, once the source moves, it switches)
    if (wantMix !== 0) {
      wantMix = 0;
      setMix(0, 0.15);
    }
    return;
  }
  if (wantMix !== 1) {
    flog('→ switched to the effects engine');
    wantMix = 1;
    if (swellNext) {
      // Mode just turned on: dip, move to the effects engine, rise back
      swellNext = false;
      transition(() => setMix(1, 0.05));
    } else setMix(1, 0.6); // new song: move smoothly to the effects engine
  }
}

// Called on each main player status report (PlayerProvider)
let waitId: string | null = null; // song waiting for play to be tapped before opening
let lastDuration = 0; // playing song length (seconds), per the main player
export function fxTick(id: string | null, playing: boolean, time: number, duration = 0, buffering = false) {
  const now = Date.now();
  // The main player stopped to wait for data (network hiccup) while the effects source plays the song from a file on
  // the phone: keep the music going instead of pausing it with the main player. Its clock keeps running from the last
  // report; once the main player moves again, the drift check above brings it back in step
  if (!playing && buffering && id === curId && last.playing && engineOn() && source?.id === id && source.playing) {
    mainStalled = true;
    return;
  }
  const changed = id !== curId;
  // The main player just came back from waiting for data: it is behind the music you hear. That is not a seek
  // backwards, so move it up to the effects source instead of pulling the music back
  const resumed = mainStalled && !changed && playing;
  mainStalled = false;
  if (changed) {
    trackChangedAt = now;
    mainJumped = false;
  } else if (!resumed && last.playing && playing && now - nudgeAt > 1500) {
    const clock = last.time + ((now - last.at) / 1000) * liveRate;
    if (Math.abs(time - clock) > JUMP_SEC) mainJumped = true;
  }
  last = { playing, time, at: now };
  if (resumed && source?.id === id && source.playing && prog.ok && Math.abs(source.pos() - time) > 1) nudgeMain(source.pos());
  if (duration > 0) lastDuration = duration;
  else if (changed) lastDuration = 0;
  curId = id;
  if (!engineOn() || !fxSupported()) return;
  if (changed && id && source?.id !== id) dropSource(); // drop the old song before opening the new one
  // Not playing yet: don't open the file / build the effects engine (opening a stream right at launch → ~1 s hitch at startup)
  if (!playing && !chain) {
    if (id && source?.id !== id) waitId = id;
    return;
  }
  if (id && source?.id !== id && (changed || waitId === id)) {
    waitId = null;
    loadTrack(id);
  }
  if (!chain) applyMode();
  else sync();
}
