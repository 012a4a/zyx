import { createContext, useContext, useSyncExternalStore } from 'react';
import { log } from '../../data/applog';

// Real iOS Liquid Glass everywhere (material 'liquid', Tyson 05/12: "use the dock's glass on everything").
// The bug that made us drop it on 20/11: iOS does not draw a glass view that was created while one of its parents was
// see-through (a tab or page fading in, the player covering the screen, the app coming back) and never draws it later.
// This time every Liquid Glass view is simply re-created (React key) a moment after each of those moments has settled,
// when everything above it is fully opaque again: App.tsx calls bumpLiquid on tab switch, page push / pop, player close,
// app return and rotation. Re-creating ~30 small native views is cheap.
// 06/12: two counters. Re-creating the dock on every tab switch made it blink and re-morph (Tyson's screen recording):
// the dock, mini player and landscape columns sit above the tabs and never fade with them, so a tab switch or a page
// push / pop ('screen') only rebuilds glass inside the screens; the player, app return, rotation and launch ('all')
// rebuild everything, the app chrome included
// 08/12 (log 17:11: every return to Home stalled twice, ~90 ms as the tab came back and ~135 ms in the middle of its
// fade): the 'screen' counter was shared by every tab. A hidden (frozen) tab therefore saw a changed counter the moment
// it came back and re-created all its glass right then, during the fade — and again when its own rebuild fired. Now
// each tab has its own counter: a tab's glass is rebuilt once, after that tab has finished fading in.
let epoch = 0; // all glass
let screenEpoch = 0; // glass in pages (outside the tabs)
const tabEpoch: Record<string, number> = {}; // glass inside each tab
let activeTab = 'home';
export const setLiquidTab = (id: string) => {
  activeTab = id;
};
// which tab a glass sits in (App.tsx TabPane); null = a page or the app chrome
export const LiquidTabCtx = createContext<string | null>(null);
const subs = new Set<() => void>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

export function bumpLiquid(reason: string, delayMs = 0, scope: 'all' | 'screen' = 'all') {
  const old = timers.get(reason);
  if (old) clearTimeout(old);
  timers.set(
    reason,
    setTimeout(() => {
      timers.delete(reason);
      if (scope === 'all') epoch += 1;
      else {
        screenEpoch += 1;
        tabEpoch[activeTab] = (tabEpoch[activeTab] ?? 0) + 1; // only the tab on screen, never the hidden ones
      }
      // in the app's own Log (Settings → Log) too, so a report of black glass can be matched to the last rebuild
      log('ui', `iOS glass: rebuilt #${epoch}.${screenEpoch} (${reason}${scope === 'screen' ? ', in page' : ''})`);
      subs.forEach((f) => f());
    }, delayMs)
  );
}

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};
const getAll = () => `${epoch}`;
const getScreen = () => `${epoch}.${screenEpoch}`;
// chrome: the dock / mini player (rebuilt only by 'all' bumps); everything else also follows 'screen' bumps
export const useLiquidEpoch = (chrome = false) => {
  const tab = useContext(LiquidTabCtx);
  const get = chrome ? getAll : tab ? () => `${epoch}.t${tabEpoch[tab] ?? 0}` : getScreen;
  return useSyncExternalStore(subscribe, get, get);
};
