import React from 'react';
import { useSyncExternalStore } from 'react';
import { View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { log } from '../data/applog';

// PO tokens (Proof of Origin) for YouTube, made on the phone.
// When YouTube distrusts a network (a shared or flagged Wi-Fi address, a VPN) it answers every song request with
// "Sign in to confirm you're not a bot". A PO token proves the request comes from a real browser that passed Google's
// BotGuard check. BotGuard only runs in a browser, so a hidden 1×1 web view runs it, with youtube.com as its origin:
//   1. ask Google for a challenge (Create), run its interpreter and program (BotGuard VM)
//   2. send the VM's answer back (GenerateIT) for an integrity token, valid for hours
//   3. mint tokens from it, one per "binding": the visitor ID (session token, added to stream links as &pot=)
//      or a video ID (player token, sent with that song's request)
// The steps follow bgutils-js by LuanRT (MIT, github.com/LuanRT/BgUtils), the reference implementation.
// The web view only starts the first time a token is needed (YouTube refused a song), then stays loaded.

const REQUEST_KEY = 'O43z0dpjhgX20SCx4KAo'; // YouTube's BotGuard request key
const GOOG_API_KEY = 'AIzaSyDyT5W0Jh49F30Pqqtyfdf7pDLFKLJoAnw';

// The page that runs in the web view (plain JS, no template placeholders inside)
const HTML =
  '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><script>' +
  `
(function () {
  var RK = '${REQUEST_KEY}';
  var H = { 'content-type': 'application/json+protobuf', 'x-goog-api-key': '${GOOG_API_KEY}', 'x-user-agent': 'grpc-web-javascript/0.1' };
  function post(m) { window.ReactNativeWebView.postMessage(JSON.stringify(m)); }
  function errText(e) { return String((e && e.message) || e); }
  function b64ToU8(s) {
    s = s.replace(/[-_.]/g, function (c) { return c === '-' ? '+' : c === '_' ? '/' : '='; });
    var b = atob(s), u = new Uint8Array(b.length);
    for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
    return u;
  }
  function u8ToB64(u) {
    var s = '';
    for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
    return btoa(s).replace(/\\+/g, '-').replace(/\\//g, '_');
  }
  function withTimeout(p, ms, what) {
    return Promise.race([p, new Promise(function (_, rej) { setTimeout(function () { rej(new Error(what + ' timed out')); }, ms); })]);
  }
  async function call(name, payload) {
    var urls = ['https://www.youtube.com/api/jnn/v1/' + name, 'https://jnn-pa.googleapis.com/$rpc/google.internal.waa.v1.Waa/' + name];
    var last = '';
    for (var i = 0; i < urls.length; i++) {
      try {
        var r = await fetch(urls[i], { method: 'POST', headers: H, body: JSON.stringify(payload) });
        if (r.ok) return await r.json();
        last = 'HTTP ' + r.status;
      } catch (e) { last = errText(e); }
    }
    throw new Error(name + ': ' + last);
  }
  function parseChallenge(raw) {
    var d = [];
    if (raw.length > 1 && typeof raw[1] === 'string') {
      var buf = b64ToU8(raw[1]).map(function (b) { return b + 97; });
      d = JSON.parse(new TextDecoder().decode(buf) || '[]');
    } else if (raw.length && typeof raw[0] === 'object') d = raw[0];
    var pick = function (v) { return Array.isArray(v) ? v.find(function (x) { return x && typeof x === 'string'; }) : undefined; };
    return { script: pick(d[1]), url: pick(d[2]), program: d[4], globalName: d[5] };
  }
  function loadScript(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = src.indexOf('//') === 0 ? 'https:' + src : src;
      s.onload = res;
      s.onerror = function () { rej(new Error('could not load the BotGuard interpreter')); };
      document.head.appendChild(s);
    });
  }
  (async function () {
    var ch = parseChallenge(await call('Create', [RK]));
    if (ch.script) new Function(ch.script)();
    else if (ch.url) await loadScript(ch.url);
    else throw new Error('no BotGuard interpreter in the challenge');
    var vm = window[ch.globalName];
    if (!vm || !vm.a) throw new Error('BotGuard unavailable');
    var gotFns;
    var fns = new Promise(function (res) { gotFns = res; });
    var noop = function () {};
    vm.a(ch.program, function (asyncSnapshot) { gotFns(asyncSnapshot); }, true, undefined, noop, [[], []], undefined, false, [noop, noop, noop, noop, noop]);
    var asyncSnapshot = await withTimeout(fns, 10000, 'BotGuard start');
    var signal = [];
    var answer = await withTimeout(new Promise(function (res) { asyncSnapshot(res, [undefined, undefined, signal, undefined]); }), 10000, 'BotGuard snapshot');
    var it = await call('GenerateIT', [RK, answer]);
    if (!it || !it[0]) throw new Error('no integrity token');
    var getMinter = signal[0];
    if (typeof getMinter !== 'function') throw new Error('PMD:Undefined');
    var mint = await getMinter(b64ToU8(it[0]));
    if (typeof mint !== 'function') throw new Error('APF:Failed');
    window.seasMint = async function (id, binding) {
      try {
        var r = await mint(new TextEncoder().encode(binding));
        if (!(r instanceof Uint8Array)) throw new Error('ODM:Invalid');
        post({ type: 'minted', id: id, token: u8ToB64(r) });
      } catch (e) { post({ type: 'mintError', id: id, error: errText(e) }); }
    };
    post({ type: 'ready', ttl: Number(it[1]) || 0 });
  })().catch(function (e) { post({ type: 'error', error: errText(e) }); });
})();
` +
  '</script></body></html>';

type State = 'idle' | 'loading' | 'ready' | 'failed';
let state: State = 'idle';
let gen = 0; // bumped to (re)load the web view
let readyAt = 0;
let ttlMs = 0;
let lastError = '';
let startedAt = 0;
let webview: { injectJavaScript(script: string): void } | null = null; // the hidden web view, once loaded
let nextId = 1;
const pending = new Map<number, { resolve: (t: string) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
let waiters: { resolve: () => void; reject: (e: Error) => void }[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function start() {
  if (state === 'loading') return;
  state = 'loading';
  startedAt = Date.now();
  gen++;
  emit();
}

const fresh = () => state === 'ready' && (ttlMs === 0 || Date.now() - readyAt < ttlMs * 0.8);

function whenReady(timeoutMs: number): Promise<void> {
  if (fresh()) return Promise.resolve();
  start();
  return new Promise((resolve, reject) => {
    const w = {
      resolve: () => {
        clearTimeout(timer);
        resolve();
      },
      reject: (e: Error) => {
        clearTimeout(timer);
        reject(e);
      },
    };
    const timer = setTimeout(() => {
      waiters = waiters.filter((x) => x !== w);
      reject(new Error(`PO token: ${lastError || 'BotGuard did not answer in time'}`));
    }, timeoutMs);
    waiters.push(w);
  });
}

// A PO token bound to `binding` (the session's visitor ID, or a video ID). Rejects if BotGuard fails or is too slow.
export async function mintPoToken(binding: string, timeoutMs = 15000): Promise<string> {
  const t0 = Date.now();
  await whenReady(timeoutMs);
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('PO token: minting timed out'));
    }, Math.max(3000, timeoutMs - (Date.now() - t0)));
    pending.set(id, { resolve, reject, timer });
    webview?.injectJavaScript(`window.seasMint && window.seasMint(${id}, ${JSON.stringify(binding)}); true;`);
  });
}

function onMessage(e: WebViewMessageEvent) {
  let m: any;
  try {
    m = JSON.parse(e.nativeEvent.data);
  } catch {
    return;
  }
  if (m.type === 'ready') {
    state = 'ready';
    readyAt = Date.now();
    ttlMs = (Number(m.ttl) || 0) * 1000;
    lastError = '';
    log('music', `PO token: BotGuard ready (${readyAt - startedAt} ms, valid ${Math.round(ttlMs / 60000)} min)`);
    const w = waiters;
    waiters = [];
    w.forEach((x) => x.resolve());
  } else if (m.type === 'error') {
    fail(String(m.error));
  } else if (m.type === 'minted' || m.type === 'mintError') {
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    clearTimeout(p.timer);
    if (m.type === 'minted' && m.token) p.resolve(String(m.token));
    else p.reject(new Error(`PO token: ${m.error ?? 'no token'}`));
  }
}

function fail(why: string) {
  state = 'failed';
  lastError = why;
  log('error', `PO token: BotGuard failed: ${why}`);
  const w = waiters;
  waiters = [];
  w.forEach((x) => x.reject(new Error(`PO token: ${why}`)));
}

// Mounted once at the app root. Draws nothing until a token is first needed.
export function PoTokenHost() {
  const g = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    () => gen
  );
  if (!g) return null;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, width: 1, height: 1, opacity: 0, overflow: 'hidden' }}>
      <WebView
        key={g}
        ref={(r) => {
          webview = r as unknown as { injectJavaScript(script: string): void } | null;
        }}
        source={{ html: HTML, baseUrl: 'https://www.youtube.com/' }}
        originWhitelist={['*']}
        javaScriptEnabled
        onMessage={onMessage}
        onError={(ev) => fail(`web view: ${ev.nativeEvent.description}`)}
        onContentProcessDidTerminate={() => {
          // iOS killed the web view (memory): load it again next time a token is needed
          state = 'idle';
        }}
      />
    </View>
  );
}
