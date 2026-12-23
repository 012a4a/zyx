// Asks the Search page to open the keyboard (the dock's "Search" bar). The Search page may not be built yet
// (first time the tab opens) → the request is remembered and picked up once the page is built
type Fn = () => void;
let listener: Fn | null = null;
let pending = false;

export function requestSearchFocus() {
  if (listener) {
    // wait for the Search page to show (tab change) before opening the keyboard; log it if this blocks the JS thread for long
    setTimeout(() => {
      const t0 = Date.now();
      listener?.();
      const dt = Date.now() - t0;
      if (dt > 50) {
        const { log } = require('../data/applog') as typeof import('../data/applog');
        log('jank', `opening the Search keyboard: ${dt}ms`);
      }
    }, 120);
  } else pending = true;
}

export function onSearchFocusRequest(fn: Fn) {
  listener = fn;
  if (pending) {
    pending = false;
    setTimeout(fn, 200);
  }
  return () => {
    if (listener === fn) listener = null;
  };
}

