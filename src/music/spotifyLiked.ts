// Spotify Liked Songs import (Seas). Liked Songs is private, so it needs you to sign in to Spotify:
//  1. once: make a free Spotify developer app (developer.spotify.com/dashboard › Create app), add the redirect URI
//     seas://spotify and tick "Web API". Its Client ID is typed into Seas (kept on the phone).
//  2. each import: sign in on Spotify's own page (Seas never sees the password). The sign-in is PKCE, so there is no
//     secret; Seas only asks to read your library (user-library-read). The token is used for this import and dropped.
// The songs then go through the same matching as a playlist import (spotifyImport.matchAll).
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { SpotifyList, SpotifyTrack } from './spotifyImport';

const ID_KEY = 'seas:spotifyClientId';
const REDIRECT = 'seas://spotify';
const MAX = 5000;

export const getSpotifyClientId = () => AsyncStorage.getItem(ID_KEY).catch(() => null);
export const forgetSpotifyClientId = () => AsyncStorage.removeItem(ID_KEY).catch(() => {});

export async function fetchLikedSongs(clientIdIn: string, onPage?: (got: number, total: number) => void): Promise<{ ok: true; list: SpotifyList } | { ok: false; error: string }> {
  const clientId = clientIdIn.trim();
  if (!/^[0-9a-f]{32}$/i.test(clientId)) return { ok: false, error: 'A Spotify Client ID is 32 letters and numbers.' };
  AsyncStorage.setItem(ID_KEY, clientId).catch(() => {});
  const WebBrowser = require('expo-web-browser') as typeof import('expo-web-browser');
  const verifier = randomString(64);
  const challenge = base64url(sha256(ascii(verifier)));
  const state = randomString(16);
  const url =
    'https://accounts.spotify.com/authorize?' +
    Object.entries({ client_id: clientId, response_type: 'code', redirect_uri: REDIRECT, code_challenge_method: 'S256', code_challenge: challenge, scope: 'user-library-read', state })
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join('&');
  const r = await WebBrowser.openAuthSessionAsync(url, REDIRECT);
  if (r.type !== 'success') return { ok: false, error: 'Sign-in was cancelled.' };
  const q = (k: string) => {
    const m = new RegExp(`[?&]${k}=([^&#]+)`).exec(r.url);
    return m ? decodeURIComponent(m[1]) : null;
  };
  if (q('error')) return { ok: false, error: `Spotify said: ${q('error')}` };
  const code = q('code');
  if (!code || q('state') !== state) return { ok: false, error: 'Spotify did not send a sign-in code back.' };
  const tokRes = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: Object.entries({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: clientId, code_verifier: verifier })
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join('&'),
  });
  const tok = await tokRes.json().catch(() => null);
  if (!tok?.access_token) return { ok: false, error: tok?.error_description ?? `Spotify refused the sign-in (HTTP ${tokRes.status}).` };

  const tracks: SpotifyTrack[] = [];
  let total = 0;
  let next: string | null = 'https://api.spotify.com/v1/me/tracks?limit=50&offset=0';
  while (next && tracks.length < MAX) {
    const res: Response = await fetch(next, { headers: { Authorization: `Bearer ${tok.access_token}` } });
    if (res.status === 429) {
      const wait = Number(res.headers.get('Retry-After') ?? '2');
      if (wait > 30) break;
      await new Promise((w) => setTimeout(w, wait * 1000));
      continue;
    }
    if (!res.ok) {
      if (!tracks.length) return { ok: false, error: `Spotify refused to list your Liked Songs (HTTP ${res.status}).` };
      break;
    }
    const page: any = await res.json();
    total = page.total ?? total;
    for (const it of page.items ?? []) {
      const t = it?.track;
      if (!t?.name) continue;
      tracks.push({ title: t.name, artists: (t.artists ?? []).map((a: { name: string }) => a.name).filter(Boolean), duration: Math.round((t.duration_ms ?? 0) / 1000) });
    }
    onPage?.(tracks.length, total);
    next = page.next ?? null;
  }
  return { ok: true, list: { kind: 'playlist', id: 'liked', name: 'Liked Songs (Spotify)', tracks, total: total || tracks.length } };
}

function randomString(n: number) {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
  const bytes = new Uint8Array(n);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < n; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => abc[b % abc.length]).join('');
}
const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
function base64url(b: Uint8Array) {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let out = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    out += abc[(n >> 18) & 63] + abc[(n >> 12) & 63] + (i + 1 < b.length ? abc[(n >> 6) & 63] : '') + (i + 2 < b.length ? abc[n & 63] : '');
  }
  return out;
}

// SHA-256 (FIPS 180-4)
export function sha256(msg: Uint8Array): Uint8Array {
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const len = msg.length;
  const padded = new Uint8Array(Math.ceil((len + 9) / 64) * 64);
  padded.set(msg);
  padded[len] = 0x80;
  const bits = len * 8;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 8, Math.floor(bits / 2 ** 32));
  dv.setUint32(padded.length - 4, bits >>> 0);
  const W = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + W[i]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    H[0] = (H[0] + a) | 0;
    H[1] = (H[1] + b) | 0;
    H[2] = (H[2] + c) | 0;
    H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0;
    H[5] = (H[5] + f) | 0;
    H[6] = (H[6] + g) | 0;
    H[7] = (H[7] + h) | 0;
  }
  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  H.forEach((v, i) => ov.setUint32(i * 4, v >>> 0));
  return out;
}

export const _test = { base64url, ascii };
