// Network state (no native module): pings a tiny Google address when something hints the connection is gone
// (no song link, Home failed to load...). While offline it asks again every ~8 s (only while the app is open) to notice when it's back.
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { log } from './applog';

let offline = false;
let probing: Promise<boolean> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function set(v: boolean) {
  if (offline === v) return;
  offline = v;
  log('ui', v ? 'no internet → offline mode (downloaded songs only)' : 'back online');
  listeners.forEach((l) => l());
  schedule();
}

function schedule() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (!offline || AppState.currentState !== 'active') return;
  timer = setTimeout(() => {
    isOnline().catch(() => {});
  }, 8000);
}

// Pings the network (3 s at most). Several calls at once share one ping
export function isOnline(): Promise<boolean> {
  if (probing) return probing;
  probing = (async () => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 3000);
    try {
      const r = await fetch('https://www.gstatic.com/generate_204', { method: 'HEAD', signal: ctrl.signal });
      const ok = r.ok || r.status === 204;
      set(!ok);
      return ok;
    } catch {
      set(true);
      return false;
    } finally {
      clearTimeout(t);
      probing = null;
    }
  })();
  return probing;
}

// Something failed to load: check whether the connection is gone
export function checkNetwork() {
  isOnline().catch(() => {});
}
export function useOffline() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    () => offline
  );
}

AppState.addEventListener('change', (s) => {
  if (s === 'active' && offline) checkNetwork();
  else schedule();
});
