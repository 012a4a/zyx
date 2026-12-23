import { useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import { cacheDel, cacheGet, cacheSet } from './db';

// App log (Settings → Log): records everything to debug issues while in use
//  - music: the main player (state, stalls, song end, link reloads)
//  - fx: 8D / hall audio modes
//  - error: JS errors, console.error / console.warn
//  - jank: JS thread or UI thread hitches
//  - swipe: swipe back from the left edge
//  - ui: page open / close, tab change, app to background / back
// Kept per day for 14 days (see Day store below), saved every few seconds and right away on errors / jank / going to the background.
//  - perf: periodic performance summary (fps, dropped frames, JS lag, memory) with the current screen + theme / effect / glass
export type LogTag = 'music' | 'fx' | 'error' | 'jank' | 'swipe' | 'ui' | 'motion' | 'perf';
export interface LogLine { t: number; tag: LogTag; msg: string; bg?: boolean }

const KEY = 'applog:v1';
const ALIVE = 'applog:alive';
// Crash catcher (Seas, 22/12): what the app was doing at the last "alive" mark: the page and the JS memory
const ALIVE_INFO = 'applog:aliveInfo';
type AliveInfo = { on: string; heapMb: number | null };
export let previousAlive: AliveInfo | null = null;
const jsHeapMb = (): number | null => {
  try {
    const s = (globalThis as any).HermesInternal?.getInstrumentedStats?.();
    return s?.js_heapSize ? Math.round(s.js_heapSize / 1048576) : null;
  } catch {
    return null;
  }
};
const MAX = 1000;
let lines: LogLine[] | null = null;
let ver = 0;
const subs = new Set<() => void>();

// ---------- Day store ----------
// The log is kept per day for KEEP_DAYS days (Settings › Log shows one entry per day). Each day is stored in chunks of
// CHUNK lines and only the newest chunk is rewritten on save, so saving every few seconds stays cheap.
// `lines` is the in-memory list of the most recent MAX lines (across days) used by the black box and Sentry.
const DAYS_KEY = 'applog:days:v1';
const CHUNK = 500;
export const KEEP_DAYS = 14;
export interface DayMeta { day: string; chunks: number; lines: number; errors: number; jank: number; crashes: number; crashAt?: number[] }
let days: Record<string, DayMeta> | null = null;
let pending: LogLine[] = [];
let tail: { day: string; idx: number; arr: LogLine[] } | null = null; // newest chunk, kept in memory

const p2 = (n: number) => `${n}`.padStart(2, '0');
export function dayOf(t: number) {
  const d = new Date(t);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}
const chunkKey = (day: string, i: number) => `applog:d:${day}:${i}`;

function loadDays(): Record<string, DayMeta> {
  if (days) return days;
  try {
    days = cacheGet<Record<string, DayMeta>>(DAYS_KEY)?.value ?? {};
  } catch {
    days = {};
  }
  // one-time move of the old single list (before logs were kept per day)
  try {
    const old = cacheGet<LogLine[]>(KEY)?.value;
    if (old?.length) {
      pending = old.concat(pending);
      persistPending();
    }
    if (old) cacheDel(KEY);
  } catch {}
  pruneDays();
  return days;
}

function pruneDays() {
  if (!days) return;
  const keep = new Set(Array.from({ length: KEEP_DAYS }, (_, i) => dayOf(Date.now() - i * 86400000)));
  let changedDays = false;
  for (const d of Object.keys(days)) {
    if (keep.has(d)) continue;
    for (let i = 0; i < days[d].chunks; i++) cacheDel(chunkKey(d, i));
    delete days[d];
    changedDays = true;
  }
  if (changedDays) cacheSet(DAYS_KEY, days);
}

function persistPending() {
  if (!pending.length || !days) return;
  const batch = pending;
  pending = [];
  for (const l of batch) {
    const day = dayOf(l.t);
    const m = (days[day] ??= { day, chunks: 0, lines: 0, errors: 0, jank: 0, crashes: 0 });
    if (!tail || tail.day !== day) {
      if (tail) cacheSet(chunkKey(tail.day, tail.idx), tail.arr); // the day changed (midnight): save the old day's chunk
      const idx = Math.max(m.chunks - 1, 0);
      tail = { day, idx, arr: m.chunks ? cacheGet<LogLine[]>(chunkKey(day, idx))?.value ?? [] : [] };
    }
    if (tail.arr.length >= CHUNK) {
      cacheSet(chunkKey(day, tail.idx), tail.arr);
      tail = { day, idx: tail.idx + 1, arr: [] };
    }
    tail.arr.push(l);
    m.chunks = Math.max(m.chunks, tail.idx + 1);
    m.lines++;
    if (l.tag === 'error') m.errors++;
    if (l.tag === 'jank') m.jank++;
  }
  if (tail) cacheSet(chunkKey(tail.day, tail.idx), tail.arr);
  cacheSet(DAYS_KEY, days);
}

function load(): LogLine[] {
  if (!lines) {
    lines = [];
    try {
      const ds = loadDays();
      // the newest MAX lines, from the newest days backwards
      const order = Object.keys(ds).sort().reverse();
      const out: LogLine[][] = [];
      let n = 0;
      for (const d of order) {
        for (let i = ds[d].chunks - 1; i >= 0 && n < MAX; i--) {
          const c = cacheGet<LogLine[]>(chunkKey(d, i))?.value ?? [];
          out.unshift(c);
          n += c.length;
        }
        if (n >= MAX) break;
      }
      lines = out.flat().slice(-MAX);
    } catch {
      lines = [];
    }
  }
  return lines;
}

export function flushLog() {
  if (!pending.length) return;
  try {
    loadDays();
    persistPending();
  } catch {}
}

// Days that have a log, newest first (for Settings › Log)
export function listLogDays(): DayMeta[] {
  const ds = loadDays();
  flushLog();
  return Object.values(ds).sort((a, b) => (a.day < b.day ? 1 : -1));
}

// Every line of one day, oldest first
export function getDayLines(day: string): LogLine[] {
  const ds = loadDays();
  flushLog();
  const m = ds[day];
  if (!m) return [];
  const out: LogLine[] = [];
  for (let i = 0; i < m.chunks; i++) out.push(...(cacheGet<LogLine[]>(chunkKey(day, i))?.value ?? []));
  return out;
}

// The black box found that the run which logged its last line at `t` crashed / was killed
export function markCrash(t: number) {
  const ds = loadDays();
  const day = dayOf(t);
  const m = (ds[day] ??= { day, chunks: 0, lines: 0, errors: 0, jank: 0, crashes: 0 });
  m.crashes++;
  m.crashAt = [...(m.crashAt ?? []), t].slice(-20);
  cacheSet(DAYS_KEY, ds);
  ver++;
  subs.forEach((f) => f());
}

let notifyQueued = false;
function notify() {
  ver++;
  // App in background: the Log screen doesn't need to redraw (it redraws once on return)
  if (notifyQueued || AppState.currentState !== 'active') return;
  notifyQueued = true;
  // batch consecutive lines into one redraw of the Log screen
  setTimeout(() => {
    notifyQueued = false;
    subs.forEach((f) => f());
  }, 250);
}

// Count the work the app does (to find "CPU use in background")
export const bgStats = { status: 0, sync: 0, raf: 0, logs: 0, renders: 0 };

// ---- Trail of "what just ran" (to find the culprit when the JS thread stalls): each log line, each screen redraw, and a few
// heavy jobs that mark themselves with crumb() (lyrics lookup, reading YouTube pages...). On a stall, the crumbs inside that stall are logged with it
const crumbs: { t: number; s: string }[] = [];
export function crumb(s: string) {
  crumbs.push({ t: performance.now(), s });
  if (crumbs.length > 60) crumbs.shift();
}
function crumbsWithin(ms: number) {
  const now = performance.now();
  const list = crumbs.filter((c) => now - c.t <= ms + 300).slice(-8);
  return list.length ? ` · just ran: ${list.map((c) => `${c.s} (${Math.round(now - c.t)}ms ago)`).join(', ')}` : ' · nothing recorded';
}

const SILENT_TAGS = new Set<LogTag>(['jank', 'perf', 'motion']);
export function log(tag: LogTag, msg: string) {
  // Seas: no speed measuring in the log (see components/JankMonitor.tsx)
  if (SILENT_TAGS.has(tag)) return;
  crumb(`[${tag}] ${msg.length > 48 ? `${msg.slice(0, 48)}…` : msg}`);
  bgStats.logs++;
  const arr = load();
  const line: LogLine = { t: Date.now(), tag, msg, bg: AppState.currentState !== 'active' || undefined };
  arr.push(line);
  if (arr.length > MAX) arr.splice(0, arr.length - MAX);
  pending.push(line);
  // Error, or app in background: save now. If iOS kills the app in the background the 5-second-later save never happens → the last lines are lost
  // (once the app died ~1 second after going to background, and the log had no line telling what happened)
  // music lines too (08/12): the last song tapped before a freeze must be on disk even if the app never moves again
  if (tag === 'error' || tag === 'jank' || tag === 'music' || AppState.currentState !== 'active') flushLog();
  notify();
  // black box: warning signs send a log snapshot right away (see blackbox.ts)
  // Not while the app is in the background or just switching: the OS pauses the app there, which only looks like a freeze
  if (tag === 'jank') {
    try {
      (require('../components/glass/autoLens') as typeof import('../components/glass/autoLens')).noteJank(msg, !!line.bg || line.t - lastStateChange <= 3000);
    } catch {}
  }
  // Copy to the system log (Android: logcat) so automated checks on GitHub can read it
  if (tag !== 'music' && tag !== 'fx') console.log(`[zyx][${tag}] ${msg}`);
}

export function clearLog() {
  const ds = loadDays();
  for (const d of Object.keys(ds)) for (let i = 0; i < ds[d].chunks; i++) cacheDel(chunkKey(d, i));
  days = {};
  tail = null;
  pending = [];
  cacheSet(DAYS_KEY, days);
  lines = [];
  notify();
}

export function useLog(): LogLine[] {
  useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => ver
  );
  return load();
}

const pad = (n: number, w = 2) => `${n}`.padStart(w, '0');
export function fmtTime(t: number) {
  const d = new Date(t);
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}
export function logToText(arr: LogLine[]) {
  return arr.map((l) => `${fmtTime(l.t)} [${l.tag}]${l.bg ? ' (bg)' : ''} ${l.msg}`).join('\n');
}

let lastStateChange = 0; // when the app last went to / came back from the background

let lastInfo: AliveInfo = { on: '', heapMb: null };
// The previous run's log lines (everything after the previous "— app opened" marker), read before this run logs anything
export let previousSession: LogLine[] = [];

// ---------- Auto-catch errors, warnings, stalls ----------
let installed = false;
export function installAppLog() {
  if (installed || Platform.OS === 'web') return;
  installed = true;
  const ver0 = (() => {
    try {
      const U = require('expo-updates') as typeof import('expo-updates');
      return U.updateId ? `update ${U.updateId.slice(0, 8)}` : 'built-in';
    } catch {
      return '';
    }
  })();
  // How long the previous run stayed alive: if the system killed / crashed the app (native error, nothing written) then
  // this line tells when it died and the gap to the previous run's last line
  let lastAlive: number | null = null;
  try {
    lastAlive = cacheGet<number>(ALIVE)?.value ?? null;
    previousAlive = cacheGet<AliveInfo>(ALIVE_INFO)?.value ?? null;
  } catch {}
  try {
    const prev = load();
    let start = 0;
    for (let i = prev.length - 1; i >= 0; i--) if (prev[i].msg.startsWith('— app opened')) { start = i; break; }
    previousSession = prev.slice(start);
  } catch {}
  log('ui', `— app opened ${ver0} (${Platform.OS} ${Platform.Version}) —${lastAlive ? ` last time it ran until ${fmtTime(lastAlive)}` : ''}`);
  // Previous session ended while the app was in the background with music playing (the 20 s background lines count
  // player status events only while it plays): say so once, with the gap between its last log line and the last "alive" mark
  try {
    const stateLines = previousSession.filter((l) => l.msg.startsWith('app → '));
    const lastState = stateLines[stateLines.length - 1];
    const lastLine = previousSession[previousSession.length - 1];
    const lastBg = [...previousSession].reverse().find((l) => l.msg.startsWith('background 20s'));
    const played = lastBg ? Number(/music status (\d+)/.exec(lastBg.msg)?.[1] ?? 0) > 0 : false;
    if (lastState && lastState.msg !== 'app → active' && lastBg && lastBg.t >= lastState.t && played && lastLine && lastAlive) {
      log('ui', `the last session ended while music played in the background (${Math.max(0, Math.round((lastAlive - lastLine.t) / 60000))} min after the last line)`);
    }
  } catch {}

  // Periodic save + "still alive" mark (runs in the background too while music plays)
  setInterval(() => {
    flushLog(); // every 3 s: the black box keeps at most ~3 s of ordinary lines unsaved when the app dies
    try {
      cacheSet(ALIVE, Date.now());
      const info: AliveInfo = { on: ctx, heapMb: jsHeapMb() };
      if (info.on !== lastInfo.on || info.heapMb !== lastInfo.heapMb) {
        lastInfo = info;
        cacheSet(ALIVE_INFO, info);
      }
    } catch {}
  }, 3000);

  // App to background / back
  AppState.addEventListener('change', (st) => {
    lastStateChange = Date.now();
    log('ui', `app → ${st}`);
    if (st !== 'active') flushLog();
  });
  // iOS memory warning: if the app is killed / restarts right after this line → killed for RAM use, not a code bug
  AppState.addEventListener('memoryWarning', () => {
    log('error', 'warning: iOS says the app is low on memory (RAM)');
  });

  // Uncaught JS errors (including ones that close the app): log + save now, then let RN handle it as usual
  const EU = (globalThis as any).ErrorUtils;
  if (EU?.getGlobalHandler) {
    const prev = EU.getGlobalHandler();
    EU.setGlobalHandler((e: any, fatal?: boolean) => {
      try {
        log('error', `${fatal ? 'FATAL ERROR (app closed)' : 'error'}: ${e?.message ?? e}\n${String(e?.stack ?? '').split('\n').slice(0, 6).join('\n')}`);
        flushLog();
      } catch {}
      prev?.(e, fatal);
    });
  }

  // console.error / console.warn
  const HARMLESS_WARNINGS = ['WebCrypto API is not supported'];
  const wrap = (k: 'error' | 'warn') => {
    const orig = console[k].bind(console);
    console[k] = (...a: any[]) => {
      try {
        const msg = a.map((x) => (x instanceof Error ? `${x.message}` : typeof x === 'string' ? x : safeJson(x))).join(' ');
        // youtubei.js reports "found a new YouTube data type" (harmless, it handles it) — not logged, keeps the log clean
        if (msg.includes('[YOUTUBEJS][Parser]')) return orig(...a);
        // Known harmless warnings: kept in the log, but not in red, so users do not read them as errors (30/11).
        // WebCrypto: Supabase sign-in falls back to the "plain" code check on React Native; signing in still works
        if (k === 'warn' && HARMLESS_WARNINGS.some((w) => msg.includes(w))) {
          log('ui', `warning (harmless): ${msg.slice(0, 200)}`);
          return orig(...a);
        }
        log('error', `${k === 'warn' ? 'warning' : 'console.error'}: ${msg.slice(0, 500)}`);
      } catch {}
      orig(...a);
    };
  };
  wrap('error');
  wrap('warn');

  // JS thread stalls: measure the gap between frames (requestAnimationFrame). ONLY while the app is open:
  // in the background React Native still calls requestAnimationFrame constantly on a timer → wasted CPU
  let last = 0;
  let rafOn = false;
  rafLoopOn = () => rafOn;
  const loop = (now: number) => {
    if (AppState.currentState !== 'active') {
      rafOn = false;
      last = 0;
      return;
    }
    bgStats.raf++;
    rafAt = Date.now();
    if (last) {
      const gap = now - last;
      if (gap > 150 && !justResumed()) log('jank', `JS thread stalled ${Math.round(gap)}ms${ctx ? ` · ${ctx}` : ''}${gap > 400 ? crumbsWithin(gap) : ''}`);
    }
    last = now;
    requestAnimationFrame(loop);
  };
  const startRaf = () => {
    // Seas: the frame-gap watcher (a callback on every frame while the app is open) is off; it only wrote [jank] lines
    if (!WATCH_FRAMES) return;
    if (rafOn) return;
    rafOn = true;
    last = 0;
    requestAnimationFrame(loop);
  };
  startRaf();
  AppState.addEventListener('change', (st) => {
    if (st === 'active') {
      startRaf();
      // back in the app: redraw the Log screen once
      ver++;
      subs.forEach((f) => f());
    }
  });

  // In background: every 20 seconds log a line of what the app is doing + timer lag (lots of lag = JS thread busy)
  let lastTick = Date.now();
  let lateSum = 0;
  let ticks = 0;
  setInterval(() => {
    const now = Date.now();
    lateSum += Math.max(0, now - lastTick - 1000);
    lastTick = now;
    ticks++;
    if (ticks < 20) return;
    if (AppState.currentState !== 'active') {
      // JS heap in the line: a rising trend before the app is killed points to memory (same value as the [perf] line)
      let mem = '';
      try {
        const st = (globalThis as any).HermesInternal?.getInstrumentedStats?.();
        const b = st?.js_heapSize ?? st?.js_allocatedBytes;
        if (typeof b === 'number') mem = `, JS memory ${Math.round(b / 1048576)}MB`;
      } catch {}
      log('ui', `background 20s: timer lag ${lateSum}ms, music status ${bgStats.status}, fx sync ${bgStats.sync}, JS frames ${bgStats.raf}, log lines ${bgStats.logs}, player renders ${bgStats.renders}${mem}`);
    }
    ticks = 0;
    lateSum = 0;
    bgStats.status = bgStats.sync = bgStats.raf = bgStats.logs = bgStats.renders = 0;
  }, 1000);
}

function safeJson(x: unknown) {
  try {
    return JSON.stringify(x)?.slice(0, 300) ?? String(x);
  } catch {
    return String(x);
  }
}

// Just opened / just back from background: the first frame is always far from the previous one → not a hitch
let activeAt = Date.now();
AppState.addEventListener('change', (st) => {
  if (st === 'active') activeAt = Date.now();
});
const WATCH_FRAMES = false;
const justResumed = () => Date.now() - activeAt < 1200;

// Where we are (tab / page) — attached to stall lines to know which screen stalled
let ctx = '';
export function setLogContext(c: string) {
  if (c === ctx) return;
  ctx = c;
  log('ui', `on: ${c}`);
}
const getLogContext = () => ctx;

// ---- Detect "JS frames stopped running" (reopening the player while it was closing → disc + smoke froze ~11 seconds though music
// kept playing). The log showed the JS thread's requestAnimationFrame / setTimeout NOT running, but player events
// (time reports every 0.5 s) still arrived and the screen still redrew → timer-based work (disc spin, smoke...) hung until the next touch.
// The player calls this on every time report: JS frames silent for over 1.5 s while the app is open → log 1 line (once per hang)
let rafAt = Date.now();
let rafLoopOn: () => boolean = () => false;
let stuckLogged = 0;
export function checkFrameLoop(src: string) {
  if (!rafLoopOn() || AppState.currentState !== 'active' || justResumed()) return;
  const gap = Date.now() - rafAt;
  if (gap < 1500) {
    stuckLogged = 0;
    return;
  }
  if (stuckLogged && rafAt <= stuckLogged) return;
  stuckLogged = Date.now();
  log('jank', `JS frames stopped ${gap}ms (setTimeout / requestAnimationFrame not running) while ${src} kept going${getLogContext() ? ` · ${getLogContext()}` : ''}${crumbsWithin(gap)}`);
}
