// Download liked songs on Wi-Fi (Seas). On by default; Settings › Listening has the switch.
// While the app is open and the phone is on Wi-Fi, every liked song that isn't on the phone yet is downloaded (two at
// a time, like "Download all"), so liked songs always play offline and on mobile data with no waiting. Leaving Wi-Fi
// stops it after the songs already started; it goes on next time Wi-Fi is back. Your own files are already local.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import { log } from './applog';
import { getLikedTracks, subscribeDb } from './db';
import { batchOf, cancelBatch, downloadAll, isDownloaded, isMyFile } from './downloads';

const KEY = 'seas:autoDownloadLiked';
const BATCH = 'auto:liked';
let on = true;
let wifi = false;
let started = false;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();
const Network = () => require('expo-network') as typeof import('expo-network');

export function setAutoDownload(v: boolean) {
  on = v;
  AsyncStorage.setItem(KEY, v ? '1' : '0').catch(() => {});
  listeners.forEach((l) => l());
  log('music', `download liked songs on Wi-Fi: ${v ? 'on' : 'off'}`);
  if (v) soon(1000);
  else cancelBatch(BATCH);
}
export function useAutoDownload() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    () => on
  );
}

// Check again in a moment (several triggers at once — a like, the app opening, Wi-Fi coming back — make one run)
function soon(ms = 4000) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(run, ms);
}

function run() {
  timer = null;
  if (!on || !wifi || AppState.currentState !== 'active' || batchOf(BATCH)) return;
  const todo = getLikedTracks().filter((t) => !isMyFile(t.id) && !isDownloaded(t.id));
  if (!todo.length) return;
  void downloadAll(BATCH, todo, 'Liked songs (Wi-Fi)').then(() => soon()); // songs liked meanwhile go next
}

export function startAutoDownload() {
  if (started || Platform.OS === 'web') return;
  started = true;
  AsyncStorage.getItem(KEY)
    .then((v) => {
      if (v === '0') on = false;
      listeners.forEach((l) => l());
    })
    .catch(() => {});
  const setWifi = (type?: string) => {
    const now = type === Network().NetworkStateType.WIFI || type === Network().NetworkStateType.ETHERNET;
    if (now === wifi) return;
    wifi = now;
    if (wifi) soon(8000); // give the start-up (Home, the first song) the network first
    else cancelBatch(BATCH);
  };
  try {
    Network()
      .getNetworkStateAsync()
      .then((s) => setWifi(s.type))
      .catch(() => {});
    Network().addNetworkStateListener((s) => setWifi(s.type));
  } catch {
    return; // a build without the native module (an older install updated over the air)
  }
  AppState.addEventListener('change', (s) => s === 'active' && soon());
  subscribeDb(() => soon()); // a new like
}
