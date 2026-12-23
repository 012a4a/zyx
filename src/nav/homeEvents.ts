// Tiny emitter: the dock tells Home that its tab was pressed while Home was already open (scroll to top, like iOS apps do)
const subs = new Set<() => void>();
export function emitHomeReselect() {
  subs.forEach((f) => f());
}
export function onHomeReselect(f: () => void) {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
}

// App tells screens which dock tab is showing (11/12: Home's Recently played refreshes itself when Home comes back)
const shownSubs = new Set<(t: string) => void>();
export function emitTabShown(t: string) {
  shownSubs.forEach((f) => f(t));
}
export function onTabShown(f: (t: string) => void) {
  shownSubs.add(f);
  return () => {
    shownSubs.delete(f);
  };
}

// A screen asks Root to switch the dock tab (e.g. Library's avatar menu → Settings)
type RequestableTab = 'home' | 'search' | 'library' | 'settings' | 'live';
const tabSubs = new Set<(t: RequestableTab) => void>();
export function requestTab(t: RequestableTab) {
  tabSubs.forEach((f) => f(t));
}
export function onTabRequest(f: (t: RequestableTab) => void) {
  tabSubs.add(f);
  return () => {
    tabSubs.delete(f);
  };
}
