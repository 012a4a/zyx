import { useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import { supabase } from '../backend/supabase';
import { kvGet, kvSet } from './db';
import { log } from './applog';

// Remote lock switch (app_gate table in Supabase, one row per channel: "beta" / "production" / "lab").
// When the row's min_build is higher than this install's own build number, the app shows a full-screen lock
// (see AppGateLock). The owner locks or unlocks by editing min_build in the Supabase dashboard; no new build needed.
//
// Strict mode: the last result is saved on the phone.
//  - offline and the last result was "locked" -> stays locked
//  - offline and it was never locked -> the user gets in
// The saved lock only counts for the build it was recorded for, so installing a newer build clears it.
// Never locks in development, on web, or when the build number or channel is unknown (nothing to compare).

const KEY = 'zyx.appGate';
const CHECK_EVERY = 30 * 60 * 1000; // coming back to the app checks again, but not more than once in 30 minutes

export type GateState = {
  locked: boolean;
  messageEn: string | null;
  messageVi: string | null;
  url: string | null;
};
type Saved = GateState & { build: number };

const OPEN: GateState = { locked: false, messageEn: null, messageVi: null, url: null };

// The build number of the installed file (Android versionCode / iOS CFBundleVersion), set by CI
// (scripts/ci/build-number.js). Read natively with expo-application, so an OTA update can never change it.
export function appBuildNumber(): number | null {
  try {
    const A = require('expo-application') as typeof import('expo-application');
    const n = parseInt(A.nativeBuildVersion ?? '', 10);
    return Number.isInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

// 11/12 (Tyson): Seas Lab goes out to the closed beta, so it gets a row of its own ("lab"). Lab takes its updates from
// Seas' own server and has no channel name; it is told apart by its app id (scripts/ci/lab-variant.js).
function channelName(): string | null {
  try {
    const A = require('expo-application') as typeof import('expo-application');
    if ((A.applicationId ?? '').endsWith('.zyx.lab')) return 'lab';
  } catch {}
  try {
    const U = require('expo-updates') as typeof import('expo-updates');
    const c = U.channel;
    return c === 'beta' || c === 'production' ? c : null; // other test builds ("preview") have no row
  } catch {
    return null;
  }
}

let state: GateState = OPEN;
const listeners = new Set<() => void>();
function setState(next: GateState) {
  if (next.locked === state.locked && next.messageEn === state.messageEn && next.messageVi === state.messageVi && next.url === state.url) return;
  state = next;
  listeners.forEach((l) => l());
}

// Start from the last saved result (strict offline behaviour), only if it was recorded for this very build.
// Called while the lock component renders for the first time, so a locked phone shows the lock on the very first frame.
let loaded = false;
export function loadSavedGate() {
  if (loaded || Platform.OS === 'web' || __DEV__) return;
  loaded = true;
  try {
    const build = appBuildNumber();
    const saved = kvGet<Saved>(KEY);
    if (build != null && saved && saved.locked && saved.build === build) {
      const { locked, messageEn, messageVi, url } = saved;
      state = { locked, messageEn, messageVi, url };
    }
  } catch {}
}

async function check(): Promise<void> {
  const build = appBuildNumber();
  const channel = channelName();
  if (build == null || channel == null) return;
  try {
    const { data, error } = await supabase
      .from('app_gate')
      .select('min_build, message_en, message_vi, download_url')
      .eq('channel', channel)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) {
      log('ui', `khoá app: kênh ${channel} chưa có dòng nào trong app_gate, không khoá`);
      setState(OPEN);
      kvSet(KEY, { ...OPEN, build } satisfies Saved);
      return;
    }
    const locked = Number(data.min_build) > build;
    const next: GateState = {
      locked,
      messageEn: data.message_en ?? null,
      messageVi: data.message_vi ?? null,
      url: data.download_url ?? null,
    };
    log('ui', `khoá app: kênh ${channel}, build ${build}, tối thiểu ${data.min_build} → ${locked ? 'BỊ KHOÁ' : 'cho vào'}`);
    kvSet(KEY, { ...next, build } satisfies Saved);
    setState(next);
  } catch (e) {
    // Offline or server problem: keep whatever the saved result says (strict mode)
    log('ui', `khoá app: không kiểm tra được (${String((e as Error)?.message ?? e)}), giữ kết quả lần trước: ${state.locked ? 'đang khoá' : 'cho vào'}`);
  }
}

// Check on launch and whenever the app comes back to the foreground (at most every 30 minutes). Returns a cleanup.
export function startAppGate(): () => void {
  if (Platform.OS === 'web' || __DEV__) return () => {};
  loadSavedGate();
  let last = Date.now();
  void check();
  const sub = AppState.addEventListener('change', (s) => {
    if (s !== 'active' || Date.now() - last < CHECK_EVERY) return;
    last = Date.now();
    void check();
  });
  return () => sub.remove();
}

// Module-level so React sees the same functions on every render (no unsubscribe / subscribe on each render)
function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
const getState = () => state;

export function useAppGate(): GateState {
  return useSyncExternalStore(subscribe, getState);
}
