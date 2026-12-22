// Last.fm logging ("scrobbling"), Seas. Off until you turn it on in Settings › Last.fm.
// When a song starts: "now playing". After you have heard half of it (or 4 minutes, whichever is first; songs under
// 30 s never count, as Last.fm asks): "played". Plays made with no internet wait in a queue on the phone and are sent
// later, 50 at a time. With it on, Discord's .fmbot (`/fm`) can show what you play.
//
// Last.fm needs an API account of your own (free, a one-minute form: last.fm/api/account/create). Its API key and
// shared secret are typed into Seas once; signing in then happens on last.fm's own page (Seas never sees the password).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import type { Track } from '../data/mock';
import { log } from '../data/applog';

const API = 'https://ws.audioscrobbler.com/2.0/';
const KEY = 'seas:lastfm';
const QUEUE_KEY = 'seas:lastfm:queue';
const CALLBACK = 'seas://lastfm';

type Settings = { on: boolean; apiKey?: string; secret?: string; session?: string; user?: string };
type Scrobble = { artist: string; track: string; album?: string; timestamp: number; duration?: number };

let settings: Settings = { on: false };
let queue: Scrobble[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const save = () => AsyncStorage.setItem(KEY, JSON.stringify(settings)).catch(() => {});
const saveQueue = () => AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(queue.slice(-2000))).catch(() => {});

AsyncStorage.multiGet([KEY, QUEUE_KEY])
  .then(([[, s], [, q]]) => {
    if (s) settings = { ...settings, ...JSON.parse(s) };
    if (q) queue = JSON.parse(q);
    emit();
    if (queue.length) void flush();
  })
  .catch(() => {});

export type LastfmState = { on: boolean; connected: boolean; user?: string; waiting: number };
let snap: LastfmState = { on: false, connected: false, waiting: 0 };
function state(): LastfmState {
  const next = { on: settings.on, connected: !!settings.session, user: settings.user, waiting: queue.length };
  if (next.on !== snap.on || next.connected !== snap.connected || next.user !== snap.user || next.waiting !== snap.waiting) snap = next;
  return snap;
}
export function useLastfm(): LastfmState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    state
  );
}

export function setLastfmOn(on: boolean) {
  settings = { ...settings, on };
  save();
  emit();
  log('music', `Last.fm logging ${on ? 'on' : 'off'}`);
}

// Sign in: last.fm's page in an in-app browser, which hands back a token to seas://lastfm; the token buys a session key
export async function connectLastfm(apiKey: string, secret: string): Promise<{ ok: true; user: string } | { ok: false; error: string }> {
  apiKey = apiKey.trim();
  secret = secret.trim();
  if (!/^[0-9a-f]{32}$/i.test(apiKey) || !/^[0-9a-f]{32}$/i.test(secret)) return { ok: false, error: 'The API key and shared secret are 32 letters and numbers each.' };
  const WebBrowser = require('expo-web-browser') as typeof import('expo-web-browser');
  const url = `https://www.last.fm/api/auth/?api_key=${apiKey}&cb=${encodeURIComponent(CALLBACK)}`;
  const r = await WebBrowser.openAuthSessionAsync(url, CALLBACK);
  if (r.type !== 'success') return { ok: false, error: 'Sign-in was cancelled.' };
  const token = /[?&]token=([^&#]+)/.exec(r.url)?.[1];
  if (!token) return { ok: false, error: 'Last.fm did not send a sign-in token back.' };
  try {
    const res = await call({ method: 'auth.getSession', token: decodeURIComponent(token) }, apiKey, secret);
    const key = res?.session?.key;
    if (!key) return { ok: false, error: res?.message ?? 'Last.fm refused the sign-in.' };
    settings = { on: true, apiKey, secret, session: key, user: res.session.name };
    save();
    emit();
    log('music', `Last.fm: signed in as ${res.session.name}`);
    void flush();
    return { ok: true, user: res.session.name };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

export function disconnectLastfm() {
  settings = { on: false };
  queue = [];
  save();
  saveQueue();
  emit();
  log('music', 'Last.fm: signed out');
}

// ---------- the player calls this on every time update ----------
let cur: { id: string; startedAt: number; heard: number; lastTime: number; nowSent: boolean; done: boolean } | null = null;
export function lastfmTick(t: Track | null | undefined, playing: boolean, time: number, duration: number) {
  if (!settings.on || !settings.session || !t) return;
  if (!cur || cur.id !== t.id || time + 2 < cur.lastTime - 5) {
    // a new song, or the same one started over (repeat): counts again
    cur = { id: t.id, startedAt: Math.floor(Date.now() / 1000), heard: 0, lastTime: time, nowSent: false, done: false };
  }
  const dt = time - cur.lastTime;
  if (playing && dt > 0 && dt < 5) cur.heard += dt;
  cur.lastTime = time;
  const artist = t.artist?.trim();
  if (!artist || artist === 'My files' || !t.title) return;
  if (playing && !cur.nowSent) {
    cur.nowSent = true;
    void call({ method: 'track.updateNowPlaying', artist, track: t.title, ...(t.album ? { album: t.album } : {}), ...(duration > 0 ? { duration: String(Math.round(duration)) } : {}), sk: settings.session }).catch(() => {});
  }
  const len = duration > 0 ? duration : t.duration;
  if (!cur.done && len >= 30 && cur.heard >= Math.min(len / 2, 240)) {
    cur.done = true;
    queue.push({ artist, track: t.title, album: t.album, timestamp: cur.startedAt, duration: Math.round(len) });
    saveQueue();
    emit();
    void flush();
  }
}

let flushing = false;
async function flush() {
  if (flushing || !settings.session || !queue.length) return;
  flushing = true;
  try {
    while (queue.length && settings.session) {
      const batch = queue.slice(0, 50);
      const p: Record<string, string> = { method: 'track.scrobble', sk: settings.session };
      batch.forEach((s, i) => {
        p[`artist[${i}]`] = s.artist;
        p[`track[${i}]`] = s.track;
        p[`timestamp[${i}]`] = String(s.timestamp);
        if (s.album) p[`album[${i}]`] = s.album;
        if (s.duration) p[`duration[${i}]`] = String(s.duration);
      });
      const res = await call(p);
      if (res?.error) {
        // 9 = the session was revoked on last.fm: stop and ask to sign in again; 11 / 16 = try later
        if (res.error === 9) {
          settings = { ...settings, session: undefined };
          save();
        }
        log('music', `Last.fm: ${res.message ?? `error ${res.error}`}`);
        break;
      }
      queue.splice(0, batch.length);
      saveQueue();
      emit();
      log('music', `Last.fm: sent ${batch.length} play(s)`);
    }
  } catch {
    // no internet: the queue stays and goes with the next play
  } finally {
    flushing = false;
    emit();
  }
}

// A signed POST to the Last.fm API (api_sig = md5 of the sorted parameters + the secret)
async function call(params: Record<string, string>, apiKey = settings.apiKey, secret = settings.secret): Promise<any> {
  if (!apiKey || !secret) throw new Error('Last.fm is not set up');
  const p: Record<string, string> = { ...params, api_key: apiKey };
  const sig = md5(
    Object.keys(p)
      .sort()
      .map((k) => k + p[k])
      .join('') + secret
  );
  const body = Object.entries({ ...p, api_sig: sig, format: 'json' })
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  return r.json();
}

// ---------- MD5 (RFC 1321) of a string's UTF-8 bytes, as hex ----------
export function md5(str: string): string {
  const bytes: number[] = [];
  for (const ch of str) {
    const cp = ch.codePointAt(0)!;
    if (cp < 0x80) bytes.push(cp);
    else if (cp < 0x800) bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 63));
    else if (cp < 0x10000) bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
    else bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
  }
  const n = bytes.length;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  const bits = n * 8;
  for (let i = 0; i < 8; i++) bytes.push(i < 4 ? (bits >>> (8 * i)) & 0xff : i === 4 ? Math.floor(bits / 2 ** 32) & 0xff : 0);
  const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);
  const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  for (let off = 0; off < bytes.length; off += 64) {
    const M = Array.from({ length: 16 }, (_, i) => bytes[off + i * 4] | (bytes[off + i * 4 + 1] << 8) | (bytes[off + i * 4 + 2] << 16) | (bytes[off + i * 4 + 3] << 24));
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i++) {
      let f: number, g: number;
      if (i < 16) (f = (b & c) | (~b & d)), (g = i);
      else if (i < 32) (f = (d & b) | (~d & c)), (g = (5 * i + 1) % 16);
      else if (i < 48) (f = b ^ c ^ d), (g = (3 * i + 5) % 16);
      else (f = c ^ (b | ~d)), (g = (7 * i) % 16);
      const tmp = d;
      d = c;
      c = b;
      const x = (a + f + K[i] + M[g]) | 0;
      const s = S[(i >> 4) * 4 + (i % 4)];
      b = (b + ((x << s) | (x >>> (32 - s)))) | 0;
      a = tmp;
    }
    a0 = (a0 + a) | 0;
    b0 = (b0 + b) | 0;
    c0 = (c0 + c) | 0;
    d0 = (d0 + d) | 0;
  }
  return [a0, b0, c0, d0].map((v) => Array.from({ length: 4 }, (_, i) => ((v >>> (8 * i)) & 0xff).toString(16).padStart(2, '0')).join('')).join('');
}
