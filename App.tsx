import React, { startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { installAppLog, log, previousSession, setLogContext } from './src/data/applog';
import { reportPreviousRun } from './src/data/blackbox';
import { beginMotion, endMotion, setPerfInfo, useRenderProbe, heapMB } from './src/components/JankMonitor';
import { updateCoverTint } from './src/theme/coverTint';
import { HomeEditScreen } from './src/screens/HomeEditScreen';
import { AppleDock } from './src/components/AppleDock';
import { AppleDockLand } from './src/components/AppleDockLand';
import { ZyxDock } from './src/components/ZyxDock';
import { OfflineBanner } from './src/components/OfflineBanner';
import { AppState, BackHandler, Image, Linking, Platform, StatusBar, StyleSheet, View } from 'react-native';
import { pageForLink } from './src/data/shareLink';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ScreenSizeProvider } from './src/components/ScreenSize';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { landDockStrip } from './src/components/layout';
import { ThemeProvider, useTheme } from './src/theme/ThemeProvider';
import { PlayerProvider, usePlayerPick } from './src/player/PlayerProvider';
import { FloatingDock } from './src/components/FloatingDock';
import { MiniPlayer } from './src/components/MiniPlayer';
import { HomeScreen } from './src/screens/HomeScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { NowPlayingScreen } from './src/screens/NowPlayingScreen';
import { ActionSheetProvider } from './src/components/ActionSheet';
import { Freeze } from './src/components/Freeze';
import { GenreScreen } from './src/screens/GenreScreen';
import { SectionScreen } from './src/screens/SectionScreen';
import { AudioModeHost } from './src/components/AudioModeSheet';
import { AccountDrawer } from './src/components/AccountDrawer';
import { TabId } from './src/theme/types';
import { DropPreview } from './src/components/DropPreview';
import { LibraryScreen } from './src/screens/LibraryScreen';
import { SearchScreen } from './src/screens/SearchScreen';
import * as ScreenOrientation from 'expo-screen-orientation';
import { PlayerTransition } from './src/components/PlayerTransition';
import { BackdropBlur } from './src/components/BackdropBlur';
import { NavProvider, Page, useNav, useNavStack } from './src/nav/Nav';
import { emitHomeReselect, onTabRequest, emitTabShown } from './src/nav/homeEvents';
import { Prof } from './src/components/JankMonitor';
import { CollectionScreen } from './src/screens/CollectionScreen';
import { ArtistScreen } from './src/screens/ArtistScreen';
import { FadeLayer, SwipeBack } from './src/nav/SwipeBack';
import RAnimated, { cancelAnimation, Easing as REasing, FadeIn, FadeOut, makeMutable, SharedValue, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { GlassInside } from './src/components/Glass';
// one refraction canvas per tab / page (native only: the web build has no Skia lens)
const GlassLayer: React.ComponentType<{ children: React.ReactNode; fade?: SharedValue<number>; shift?: SharedValue<number>; awake?: boolean }> =
  Platform.OS === 'web' ? ({ children }) => <>{children}</> : require('./src/components/glass/GlassLayer').GlassLayer;
import { bumpLiquid, LiquidTabCtx, setLiquidTab } from './src/components/glass/liquidEpoch';
// Skia only on iOS / Android
const GlassBackdropProvider: typeof import('./src/components/glass/backdrop').GlassBackdropProvider =
  Platform.OS === 'web' ? ({ children }: { children: React.ReactNode }) => <>{children}</> : require('./src/components/glass/backdrop').GlassBackdropProvider;
import { scheduleOnRN } from 'react-native-worklets';
import { AppBackground } from './src/components/AppBackground';
import { AmbientEffect } from './src/components/AmbientLayer';
import { musicSupported, ytmusic } from './src/music/lazy';
import { ThemeTransition } from './src/theme/ThemeTransition';
import { AppUpdater } from './src/components/AppUpdater';
import { PoTokenHost } from './src/music/poToken';
import { loadFonts } from './src/theme/fonts';

// Pop title font: start loading as soon as the bundle runs (does not block the first screen)
import { lazyScreen } from './src/nav/lazyScreen';
import { TabFadeCtx } from './src/components/tabFade';
// Pages most sessions never open: their modules load on first use, not at app start (src/nav/lazyScreen.tsx)
const LogScreen = lazyScreen(() => (require('./src/screens/LogScreen') as typeof import('./src/screens/LogScreen')).LogScreen);
const MuseumScreen = lazyScreen(() => (require('./src/screens/MuseumScreen') as typeof import('./src/screens/MuseumScreen')).MuseumScreen);
const ThemeStudioScreen = lazyScreen(() => (require('./src/screens/ThemeStudioScreen') as typeof import('./src/screens/ThemeStudioScreen')).ThemeStudioScreen);
const ImportScreen = lazyScreen(() => (require('./src/screens/ImportScreen') as typeof import('./src/screens/ImportScreen')).ImportScreen);
const MyCollectionScreen = lazyScreen(() => (require('./src/screens/MyCollectionScreen') as typeof import('./src/screens/MyCollectionScreen')).MyCollectionScreen);
const DockSettingsScreen = lazyScreen(() => (require('./src/screens/DockSettingsScreen') as typeof import('./src/screens/DockSettingsScreen')).DockSettingsScreen);

loadFonts();

// Tab screens take no props: wrapped in memo so App redraws (tab change, page open...) don't redraw them too.
// They still update themselves when theme, data, player... change (via context)
const HomeTab = React.memo(HomeScreen);
// The player screen is heavy (~55 ms per render): before, every app frame redraw (tab change, player open / close, background effect toggle)
// redrew the player too, 2–3 times per open / close → JS thread stalled ~300 ms. Now it only redraws when it needs to
const NowPlayingMemo = React.memo(NowPlayingScreen);
const SearchTab = React.memo(SearchScreen);
const LibraryTab = React.memo(LibraryScreen);
const SettingsTab = React.memo(SettingsScreen);

// Rotate with the phone: portrait, landscape left, landscape right (not upside down)
ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.DEFAULT).catch(() => {});

// A fixed key for each page in the stack (by position + content), so opening another page doesn't rebuild the old ones
function pageKey(pg: Page, i: number) {
  if (pg.type === 'collection') return `${i}:col:${pg.source}:${pg.id}`;
  if (pg.type === 'artist') return `${i}:artist:${pg.id}`;
  if (pg.type === 'genre') return `${i}:genre:${pg.params}`;
  if (pg.type === 'section') return `${i}:section:${pg.section}`;
  return `${i}:${pg.type}`;
}

// ---- Tab switch on the dock: slight slide + fade (Android 14 / Material "shared axis" style)
// The 4 tabs count as a horizontal row: Home, Search, Library, Settings.
//  - to a tab on the right: the old tab slides left ~30px and fades, the new tab slides in 30px from the right and fades in (and vice versa)
//  - far jumps (Home → Settings): go directly, only 2 tabs shown, the tabs in between stay frozen
//  - rapid taps: each tab has its own opacity / position, each tap continues from where it was (no jump, no restart)
// All on the UI thread. A fully hidden tab (fade done) freezes as before.
type PageTab = Exclude<TabId, 'player'>;
const TAB_ORDER: PageTab[] = ['home', 'search', 'library', 'live', 'settings'];
// Feel pass 05/12: tabs are peers, so no slide any more (TAB_SHIFT 0), only a short cross-fade
const TAB_SHIFT = 0;
const TAB_IN = { duration: 180, easing: REasing.out(REasing.cubic) };
const TAB_OUT = { duration: 140, easing: REasing.out(REasing.quad) };

const PARKED = { left: 20000, right: -20000 } as const; // a hidden tab that keeps its size: far off screen
function TabPane({ id, o, x, visible, active, pre, keepLayout, children }: { id: string; o: SharedValue<number>; x: SharedValue<number>; visible: boolean; active: boolean; pre?: boolean; keepLayout?: boolean; children: React.ReactNode }) {
  const style = useAnimatedStyle(() => ({ opacity: o.value, transform: [{ translateX: x.value }] }));
  return (
    // the refraction canvas sits outside the hidden view (see GlassLayer: fade / shift / awake)
    <GlassLayer fade={o} shift={x} awake={visible || !!pre}>
      {/* keepLayout (Home), 08/12 log 17:22: coming back to Home froze the screen ~140 ms. Not the glass: expo-image
          reloads every picture whose view goes from an empty size to a real one, and both display: none and a frozen
          (suspended) subtree give every view inside an empty size — Home has ~50 covers. So Home is never display:
          none and never frozen: while hidden it is parked off screen at full size (nothing is drawn there). The 07/12
          try "kept its layout" but still froze it, and freezing hides with display: none again, so it could not help. */}
      <RAnimated.View
        pointerEvents={active ? 'auto' : 'none'}
        accessibilityElementsHidden={!active}
        importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
        style={[StyleSheet.absoluteFill, keepLayout ? (visible ? null : PARKED) : { display: visible ? 'flex' : 'none' }, style]}
      >
        {/* Hidden tab: frozen, no redraw until returning to it */}
        {/* Home keeps its layout while hidden (opacity 0, frozen): putting its big tree back from display none stalled the
            screen ~110 ms on every return to Home (log 07/12 20:10) */}
        {/* pre: being prebuilt while idle → allowed to render once (still hidden), then frozen like other hidden tabs */}
        {/* Glass inside tabs uses self-drawn glass (see GlassInside in Glass.tsx) */}
        <GlassInside>
          <LiquidTabCtx.Provider value={id}>
            <TabFadeCtx.Provider value={o}>
              <Freeze freeze={!keepLayout && !visible && !pre}>{children}</Freeze>
            </TabFadeCtx.Provider>
          </LiquidTabCtx.Provider>
        </GlassInside>
      </RAnimated.View>
    </GlassLayer>
  );
}

// Stacked pages (playlist, album...): glass inside uses self-drawn glass like in tabs (see GlassInside in Glass.tsx)
function PageGlass({ children }: { children: React.ReactNode }) {
  return (
    <GlassInside>
      <GlassLayer>{children}</GlassLayer>
    </GlassInside>
  );
}

function TabStage({ shown, render, pre }: { shown: PageTab; render: (id: PageTab) => React.ReactNode; pre?: PageTab | null }) {
  const sv = {
    home: { o: useSharedValue(shown === 'home' ? 1 : 0), x: useSharedValue(0) },
    search: { o: useSharedValue(shown === 'search' ? 1 : 0), x: useSharedValue(0) },
    library: { o: useSharedValue(shown === 'library' ? 1 : 0), x: useSharedValue(0) },
    settings: { o: useSharedValue(shown === 'settings' ? 1 : 0), x: useSharedValue(0) },
    live: { o: useSharedValue(shown === 'live' ? 1 : 0), x: useSharedValue(0) },
  };
  // Tabs currently on screen (target tab + tabs still fading)
  const [visible, setVisible] = useState<Set<PageTab>>(() => new Set([shown]));
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const fadeInFor = useRef<PageTab | null>(shown); // the tab whose fade-in has been started (once per switch)
  // the tab is fully opaque again: now (not on a fixed timer from the tap) its Liquid Glass can be re-created
  const fadeDone = useCallback(() => bumpLiquid('tab', 60, 'screen'), []);
  const startFadeIn = (id: PageTab) => {
    if (fadeInFor.current === id) return;
    fadeInFor.current = id;
    sv[id].o.value = withTiming(1, TAB_IN, (done) => {
      if (done) scheduleOnRN(fadeDone);
    });
    sv[id].x.value = withTiming(0, TAB_IN);
  };
  const shownRef = useRef(shown);
  const prev = useRef(shown);
  const hide = useCallback((id: PageTab) => {
    if (id === shownRef.current) return;
    setVisible((v) => {
      if (!v.has(id)) return v;
      const n = new Set(v);
      n.delete(id);
      return n;
    });
  }, []);

  useLayoutEffect(() => {
    shownRef.current = shown;
    const from = prev.current;
    prev.current = shown;
    if (from === shown) return;
    const dir = Math.sign(TAB_ORDER.indexOf(shown) - TAB_ORDER.indexOf(from)) || 1;
    // New tab: if fully hidden, put it on the side it enters from; if mid-fade, continue from there
    const t = sv[shown];
    if (t.o.value < 0.01) t.x.value = dir * TAB_SHIFT;
    // 08/12 (Tyson's recording: tabs cut over with no fade): the fade-in used to start here, one render BEFORE the
    // tab is put back on screen (display none -> flex, unfreeze). Putting a big tab back stalls the UI thread for
    // ~100 ms or more, and that stall swallowed most of the 180 ms fade. The fade now starts in the effect below,
    // after the tab is really there. A tab that is still on screen (fading out) turns round at once.
    fadeInFor.current = null;
    if (visibleRef.current.has(shown)) startFadeIn(shown);
    // Every other shown tab: slide out the opposite way and fade, then hide + freeze once faded
    for (const id of TAB_ORDER) {
      if (id === shown) continue;
      const s = sv[id];
      if (s.o.value < 0.01) continue;
      s.x.value = withTiming(-dir * TAB_SHIFT, TAB_OUT);
      s.o.value = withTiming(0, TAB_OUT, (done) => {
        if (done) scheduleOnRN(hide, id);
      });
    }
    setVisible((v) => {
      const n = new Set(v);
      n.add(shown);
      return n;
    });
  }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps
  // the shown tab has been put on screen (this render committed display: flex): now fade it in
  useLayoutEffect(() => {
    if (visible.has(shown)) startFadeIn(shown);
  }, [visible, shown]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      {TAB_ORDER.map((id) => {
        const el = render(id);
        if (!el) return null;
        return (
          <TabPane key={id} id={id} o={sv[id].o} x={sv[id].x} visible={visible.has(id)} active={id === shown} pre={pre === id} keepLayout={id === 'home'}>
            <Prof id={`tab ${id}`}>{el}</Prof>
          </TabPane>
        );
      })}
    </>
  );
}

// "From cover art" palette: on each song change take colors from the new cover
function CoverTintSync() {
  const { theme } = useTheme();
  const { track } = usePlayerPick('track');
  // also for the Pop player, whose background is a pastel of the cover colour, and for smoke with the "cover" tone
  // (that one never got a colour before: it was missing here)
  const on = theme.preset === 'cover' || theme.style === 'pop' || theme.effects.smokeTone === 'cover';
  // A short wait, so tapping Next many times in a row reads the cover colour once, for the song the user stops on
  useEffect(() => {
    if (!on || track.id === 'none') return;
    const id = setTimeout(() => updateCoverTint(track.thumb), 400);
    return () => clearTimeout(id);
  }, [on, track.id, track.thumb]);
  return null;
}

function Root() {
  const { theme, landscape } = useTheme();
  const [tab, setTab] = useState<TabId>('home');
  useEffect(() => emitTabShown(tab), [tab]);
  const [lastTab, setLastTab] = useState<TabId>('home');
  // Player showing (including while shrinking back to the bubble)
  const [playerUp, setPlayerUp] = useState(false);
  useEffect(() => {
    if (tab === 'player') {
      setPlayerUp(true);
      return;
    }
    // The background effect starts again once the player has finished closing (onClosed below), not at the start of
    // the close: running the Skia particles while the GPU animates the closing player dropped frames on Android
    // (user feedback 30/11). Fallback in case the close animation never reports back.
    const id = setTimeout(() => setAmbientOff(false), 1500);
    return () => clearTimeout(id);
  }, [tab]);
  // The background effect only stops once the player has fully zoomed in (still runs while zooming, just faded)
  const [ambientOff, setAmbientOff] = useState(false);
  const navActions = useNav();
  const stack = useNavStack();
  const nav = { ...navActions, stack };
  // Opacity of the tab under the stacked pages (1 = fully shown, 0 = hidden). SwipeBack drives this on the UI thread
  const tabFade = useSharedValue(1);
  const depth = nav.stack.length;
  // Liquid (iOS) glass: re-create every glass view once things above it are fully opaque again (liquidEpoch.ts).
  // Delays = the transition length + a margin: tab fade 180ms, page slide 350ms, player close ~500ms, rotation ~800ms
  const liquidPrevTab = useRef(tab);
  useEffect(() => {
    if (tab === 'player') bumpLiquid('player opened', 550);
    else if (liquidPrevTab.current === 'player') bumpLiquid('player closed', 650);
    else {
      // the dock stays put on a tab switch: only the new tab's glass is rebuilt, and only once its fade-in has ended
      // (TabStage calls bumpLiquid('tab', 60) then, replacing this timer). This long delay is only a safety net
      setLiquidTab(tab);
      bumpLiquid('tab', 900, 'screen');
    }
    liquidPrevTab.current = tab;
  }, [tab]);
  useEffect(() => {
    bumpLiquid('page', 450, 'screen');
  }, [depth]);
  useEffect(() => {
    bumpLiquid('rotate', 900);
  }, [landscape]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') {
        bumpLiquid('app active', 300);
        bumpLiquid('app active (late)', 1200);
      }
    });
    // App start (06/12 00:50: every glass came up solid dark after opening the app): the first re-create at 260ms ran while
    // the launch screen was still fading out, so the glass was made under a see-through parent again. Re-create a few more
    // times once the launch has surely finished
    bumpLiquid('launch 1', 900);
    bumpLiquid('launch 2', 2000);
    bumpLiquid('launch 3', 4000);
    return () => sub.remove();
  }, []);
  // Opacity of each page in the stack (the page above drives the opacity of the page just below it)
  const pageFades = useRef(new Map<string, SharedValue<number>>()).current;
  const fadeOf = (k: string) => {
    let v = pageFades.get(k);
    if (!v) {
      v = makeMutable(1);
      pageFades.set(k, v);
    }
    return v;
  };
  // Drop the value of a closed page (reopening shows it fully from the start)
  useEffect(() => {
    const alive = new Set(nav.stack.map((pg, i) => pageKey(pg, i)));
    for (const k of [...pageFades.keys()]) if (!alive.has(k)) pageFades.delete(k);
  }, [nav.stack, pageFades]);
  useLayoutEffect(() => {
    // All pages closed (tab change on the dock, or back to the tab): the tab shows fully right away
    if (depth === 0) {
      cancelAnimation(tabFade);
      tabFade.value = 1;
    }
  }, [depth, tabFade]);
  const go = (t: TabId) => {
    // Home pressed while Home is already showing (no page open on top): Home scrolls itself to the top
    if (t === 'home' && tab === 'home' && depth === 0) emitHomeReselect();
    if (t !== 'player') {
      setLastTab(t);
      nav.reset(); // changing tabs closes open pages (playlist, album...)
    }
    setTab(t);
  };
  // Screens can ask for a dock tab (Library's avatar menu → Settings); the ref keeps the latest go()
  const goRef = useRef(go);
  goRef.current = go;
  useEffect(() => onTabRequest((t) => goRef.current(t)), []);
  // Android back button, one step at a time: close the player, then the top page, then go back to Home; on Home the
  // system default runs (leave the app). It used to handle only open pages, so Back on the player or on a tab left
  // the app (user report 30/11). The single handler lives here because the player and the tabs are state of Root.
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (tab === 'player') {
        setTab(lastTab);
        return true;
      }
      if (depth > 0) {
        nav.pop();
        return true;
      }
      if (tab !== 'home') {
        go('home');
        return true;
      }
      return false;
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, lastTab, depth]);
  const page = nav.stack[nav.stack.length - 1];
  // Log which tab / page we're on (to know where stalls and errors happen)
  useEffect(() => {
    setLogContext(tab === 'player' ? 'player' : page ? `${tab} › ${page.type}${'title' in page ? ` "${page.title}"` : 'name' in page ? ` "${page.name}"` : ''}` : tab);
  }, [tab, page]);
  // Tab change on the dock (not counting the player — measured separately): measured as a motion (tab fade, slide in)
  const prevTab = useRef(tab);
  useEffect(() => {
    const from = prevTab.current;
    prevTab.current = tab;
    if (from === tab || tab === 'player' || from === 'player') return;
    beginMotion('switch tab', `${from} → ${tab}`);
    const id = setTimeout(() => endMotion(), 600);
    return () => clearTimeout(id);
  }, [tab]);
  // Info attached to each "Performance" line in the Log: theme, background effect, glass, player style, orientation
  useEffect(() => {
    const fx = theme.background.type !== 'preset' ? `background ${theme.background.type}` : (theme.effects.ambient as Record<string, boolean>)[theme.preset] ? 'effect on' : 'effect off';
    setPerfInfo(
      `theme ${theme.preset}${theme.preset === 'smoke' ? `/${theme.effects.smokeTone}` : ''} (${fx}${ambientOff ? ', paused' : ''}) · glass ${theme.glass.material} · player ${theme.player.look ?? 'classic'} · ${landscape ? 'landscape' : 'portrait'}`
    );
  }, [theme, ambientOff, landscape]);
  const shown = tab === 'player' ? lastTab : tab; // with the player open, keep drawing the tab behind
  // Stable close-player function (not recreated each render) so the player screen doesn't redraw with the app frame
  const lastTabRef = useRef(lastTab);
  lastTabRef.current = lastTab;
  const closePlayer = useCallback(() => setTab(lastTabRef.current), []);
  useRenderProbe('khung app', { tab, lastTab, playerUp, ambientOff, stack: nav.stack, theme, landscape });
  // Opened tabs are kept (just hidden), not rebuilt from scratch on every dock tap.
  // Before, each tab change rebuilt the whole screen (Home, Library...), the JS thread was busy a while so the next dock tap "froze"
  const visited = useRef(new Set<TabId>()).current;
  visited.add(shown);
  // Prebuild unopened tabs while the app is idle (from ~4 seconds after launch, ~1 second apart), so the first dock tap
  // to Library / Search / Settings doesn't wait for the whole page to build (Library's first open used to take ~1.1 seconds).
  // startTransition: React builds bit by bit, yielding while you touch / scroll → no hitches
  const [preTab, setPreTab] = useState<PageTab | null>(null);
  useEffect(() => {
    let off = false;
    let timer: ReturnType<typeof setTimeout>;
    // Wait for idle, but at most 1.5 seconds: requestIdleCallback may NEVER run when the screen always has motion
    // (background effect, spinning disc...) → before, the last prebuilt tab (Search) got stuck "prebuilding", never
    // frozen, so it redrew 3 times on every rotation / theme change even though no one saw it (60–80 ms each)
    const ric = (cb: () => void) => {
      let done = false;
      const once = () => {
        if (done) return;
        done = true;
        cb();
      };
      const r = (globalThis as { requestIdleCallback?: (cb: () => void) => void }).requestIdleCallback;
      if (r) r(once);
      setTimeout(once, r ? 1500 : 0);
    };
    const step = () => {
      if (off) return;
      const id = TAB_ORDER.find((t) => !visited.has(t));
      if (!id) {
        log('ui', 'tabs prebuilt, frozen');
        setPreTab(null);
        return;
      }
      visited.add(id);
      log('ui', `prebuilding tab: ${id}`);
      startTransition(() => setPreTab(id));
      timer = setTimeout(() => ric(step), 1000);
    };
    timer = setTimeout(() => ric(step), 4000);
    return () => {
      off = true;
      clearTimeout(timer);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const tabEl = (id: PageTab) =>
    !visited.has(id) ? null : id === 'home' ? <HomeTab /> : id === 'search' ? <SearchTab /> : id === 'library' ? <LibraryTab /> : <SettingsTab />;

  return (
    // The action sheet (a song's / album's ... button) sits on top, even above the Player
    // Glass refraction: one off-screen copy of the app background that every glass samples (components/glass/backdrop.tsx)
    <GlassBackdropProvider>
    <ActionSheetProvider closePlayer={() => tab === 'player' && setTab(lastTab)}>
    <View style={{ flex: 1, backgroundColor: theme.background.color }}>
      <StatusBar barStyle={theme.colors.statusBar} />
      {/* Shared background: palette color, image/GIF or video the user picked */}
      <AppBackground />
      {/* Background effect (snow, leaves, fish, coffee beans): runs constantly behind every page, stops only when the Player is open */}
      <AmbientEffect paused={ambientOff} />
      <CoverTintSync />
      {/* Hidden web view that makes YouTube PO tokens when a network gets the bot check (src/music/poToken.tsx) */}
      {Platform.OS !== 'web' && <PoTokenHost />}
      <AudioModeHost />
      <AccountDrawer />
      <View style={{ flex: 1 }}>
        <ContentArea>
        {/* The current tab. With a stacked page, the tab fades with the page position (swiping back brings it back gradually),
            so the transparent page above only shows the shared background, not the tab's text underneath */}
        <FadeLayer value={tabFade} pointerEvents={page ? 'none' : 'auto'} style={{ flex: 1 }}>
          <TabStage shown={shown as PageTab} render={tabEl} pre={preTab} />
        </FadeLayer>
        {/* Pages stacked on the tab (playlist, album, artist, genre...). The dock and mini player stay on top.
            Every page in the stack is kept (not rebuilt when going back), but only the top page is fully shown:
            the page below fades out fully, and comes back gradually with the finger when swiping the top page back.
            (Before, only the top page was drawn: swiping back showed nothing below, and the old page rebuilt on release → jank) */}
        {nav.stack.map((pg, i) => {
          const k = pageKey(pg, i);
          const top = i === nav.stack.length - 1;
          return (
            <FadeLayer key={k} value={fadeOf(k)} pointerEvents={top ? 'box-none' : 'none'} style={StyleSheet.absoluteFill}>
              {/* Pages deeper than the one just below the top page can't be seen: frozen */}
              <PageGlass>
              <Freeze freeze={i < nav.stack.length - 2}>
              <SwipeBack onBack={nav.pop} fade={i === 0 ? tabFade : fadeOf(pageKey(nav.stack[i - 1], i - 1))}>
                {pg.type === 'collection' ? (
                  <CollectionScreen page={pg} />
                ) : pg.type === 'artist' ? (
                  <ArtistScreen page={pg} />
                ) : pg.type === 'genre' ? (
                  <GenreScreen page={pg} />
                ) : pg.type === 'section' ? (
                  <SectionScreen page={pg} />
                ) : pg.type === 'log' ? (
                  <LogScreen day={pg.day} />
                ) : pg.type === 'stats' ? (
                  // Your Museum replaces the listening stats page (redesign 07/12); StatsScreen stays in the repo
                  <MuseumScreen />
                ) : pg.type === 'homeEdit' ? (
                  <HomeEditScreen />
                ) : pg.type === 'dock' ? (
                  <DockSettingsScreen />
                ) : pg.type === 'myCollection' ? (
                  <MyCollectionScreen />
                ) : pg.type === 'settings' ? (
                  <SettingsScreen asPage />
                ) : pg.type === 'import' ? (
                  <ImportScreen />
                ) : (
                  <ThemeStudioScreen />
                )}
              </SwipeBack>
              </Freeze>
              </PageGlass>
            </FadeLayer>
          );
        })}
        </ContentArea>
        <DropPreview />
        <DeepLinks />
        {/* The bubble hides from tapping to open the player until the player fully shrinks back (playerUp), so two images never show at once */}
        {/* Opening the player: the background (tab + effect) fades with openness; closing brings it back gradually */}
        {/* Always mounted (transparent when the player is closed): no building / removing the frosted layer on every player open, close */}
        <BackdropBlur />
        <OfflineBanner />
        {/* The Apple Music dock has its own mini player (pill) → don't build the mini player bubble */}
        {!(theme.dock.mode === 'apple' || theme.dock.mode === 'zyx') && <MiniPlayer hidden={tab === 'player' || playerUp} onOpen={() => setTab('player')} />}
          {/* Dock: Apple Music style or bar style (draggable) — Settings → Dock style */}
          {theme.dock.mode === 'apple' && !landscape ? (
            <AppleDock active={tab} onChange={go} onOpenPlayer={() => setTab('player')} hidden={tab === 'player' || playerUp} />
          ) : theme.dock.mode === 'apple' ? (
            // landscape: vertical dock on the right, search button bottom-right, pill mini player centered at the bottom
            <AppleDockLand active={tab} onChange={go} onOpenPlayer={() => setTab('player')} hidden={tab === 'player' || playerUp} />
          ) : theme.dock.mode === 'zyx' && !landscape ? (
            <ZyxDock active={tab} onChange={go} onOpenPlayer={() => setTab('player')} hidden={tab === 'player' || playerUp} />
          ) : theme.dock.mode === 'zyx' ? (
            // landscape: same layout as Apple Music, with Seas's square corners
            <AppleDockLand square active={tab} onChange={go} onOpenPlayer={() => setTab('player')} hidden={tab === 'player' || playerUp} />
          ) : (
            <FloatingDock active={tab} onChange={go} hidden={tab === 'player'} />
          )}
          <PlayerTransition open={tab === 'player'} onReopen={() => setTab('player')} onClose={() => setTab(lastTab)} onClosed={() => { setPlayerUp(false); setAmbientOff(false); }} onOpened={() => setAmbientOff(true)}>
          <NowPlayingMemo onClose={closePlayer} />
        </PlayerTransition>
      </View>
      {/* My QR code: last, so it sits over the docks and the player */}
    </View>
    </ActionSheetProvider>
    </GlassBackdropProvider>
  );
}

// Content area (tab + stacked pages). Landscape: reserve the notch on the left and room for the vertical dock on the right,

// seas:// links (shared playlists, 05/12): open the page they point to, when the app starts from a link and while it runs
function DeepLinks() {
  const { push } = useNav();
  const pushRef = React.useRef(push);
  pushRef.current = push;
  React.useEffect(() => {
    const open = (url?: string | null) => {
      if (!url) return;
      const page = pageForLink(url);
      if (!page) return;
      log('ui', `open link: ${url}`);
      pushRef.current(page);
    };
    Linking.getInitialURL().then(open).catch(() => {});
    const sub = Linking.addEventListener('url', (e) => open(e.url));
    return () => sub.remove();
  }, []);
  return null;
}

// then re-measure the remaining area (nested ScreenSizeProvider) → every inner screen lays out to the exact remaining width,
// content centered, not covered by the dock
function ContentArea({ children }: { children: React.ReactNode }) {
  const { theme, landscape } = useTheme();
  const insets = useSafeAreaInsets();
  const side = landscape;
  const padL = landscape ? insets.left : 0;
  const padR = landscape ? insets.right + (side ? landDockStrip(theme.dock.mode) + theme.dock.style.margin * 2 : 0) : 0;
  return (
    <View style={{ flex: 1, paddingLeft: padL, paddingRight: padR }}>
      <ScreenSizeProvider>{children}</ScreenSizeProvider>
    </View>
  );
}

// Launch screen: prepare everything for YouTube Music before showing the UI.
//  - load the youtubei.js library (heavy)
//  - create the browse session (search, Home...) and the playback session (download + parse YouTube's player to decode links)
// So when the UI shows: dock taps don't freeze, tapping a song plays right away.
// The parsed player is saved to a file, so from the second launch it's usually much faster.
// Wait at most BOOT_MAX_MS (slow network): past that, enter the app anyway, the rest keeps running behind.
// Faster launch: only wait for what's NEEDED to show Home (youtubei.js library + browse session), at most BOOT_MAX_MS.
// The playback session (download + parse YouTube's player, the heaviest) runs AFTER the UI has shown and settled a moment,
// so the launch screen is much shorter; tapping a song too early just creates the playback session then, as usual.
// Each part's time is written to the Log ("startup: ...") to know which part is slow.
// 12/12: the launch screen of the installed app (same logo, same background) stays up until the opening screen below has
// its logo decoded. Without this the launch screen left first, the opening screen showed its background with no logo for
// a few frames, then the logo popped in: one logo, a blink, the logo again. Builds from before the launch screen was
// configured have no such module: the calls are skipped there.
let Splash: { preventAutoHideAsync: () => Promise<unknown>; hide?: () => void; hideAsync: () => Promise<unknown> } | null = null;
try {
  Splash = require('expo-splash-screen');
  Splash?.preventAutoHideAsync().catch(() => {});
} catch {
  Splash = null;
}
let splashGone = false;
function dropSplash() {
  if (splashGone) return;
  splashGone = true;
  try {
    if (Splash?.hide) Splash.hide();
    else Splash?.hideAsync().catch(() => {});
  } catch {}
}
const BOOT_MAX_MS = 2500;
const OPEN_MIN_MS = 1000; // the opening screen is seen for at least this long
function Boot({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(!musicSupported);
  useEffect(() => {
    if (ready) return;
    let done = false;
    const t0 = Date.now();
    const parts: string[] = [];
    const finish = (why: string) => {
      if (done) return;
      done = true;
      setReady(true);
      const shownAt = Date.now() - t0;
      // playback session: wait until the UI has drawn and settled before creating it
      setTimeout(() => {
        const idle: (cb: () => void) => void = (globalThis as any).requestIdleCallback ?? ((cb: () => void) => setTimeout(cb, 0));
        idle(() => {
          const s0 = Date.now();
          const h0 = heapMB();
          // Only when the YouTube player is already analysed (on the phone or by the GitHub Action); otherwise the
          // analysis waits for the first song instead of freezing the app for 10-15 s right after it opens (30/11)
          try {
            let how = 'skipped';
            ytmusic()
              .warmSessionIfReady()
              .then((h) => (how = h))
              .catch((e) => (how = `failed: ${String(e?.message ?? e).slice(0, 80)}`))
              .finally(() => log('ui', `startup: ${parts.join(', ')}; app shown after ${shownAt}ms (${why}); music session ${how} ${Date.now() - s0}ms (in the background after the app opened) · JS memory ${h0 || '?'} → ${heapMB() || '?'}`));
          } catch {}
        });
      }, 1200);
    };
    const cap = setTimeout(() => finish('timed out'), BOOT_MAX_MS);
    // Wait one frame so the launch screen shows first, then load
    const id = setTimeout(() => {
      try {
        const r0 = Date.now();
        const yt = ytmusic();
        parts.push(`load youtubei ${Date.now() - r0}ms`);
        const b0 = Date.now();
        yt.getBrowseSession()
          .then(() => parts.push(`browse session ${Date.now() - b0}ms`))
          .catch(() => parts.push('browse session failed'))
          .finally(() => finish('enough to show Home'));
      } catch (e) {
        console.warn('[boot] preload', e);
        finish('load failed');
      }
    }, 16);
    return () => {
      clearTimeout(id);
      clearTimeout(cap);
    };
  }, [ready]);
  // 12/12 (Tyson): the opening screen. The default ZX AL icon, 200 pt, on the icon's own background fills the screen
  // (cream by day, near-black when the phone is in dark mode, the same pair iOS uses for the icon). It stays at least
  // OPEN_MIN_MS and until the app is ready to show Home (never past BOOT_MAX_MS), then fades softly into the app.
  const [minOk, setMinOk] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setMinOk(true), OPEN_MIN_MS);
    const safety = setTimeout(dropSplash, 1500); // never keep the launch screen if the logo fails to load
    return () => {
      clearTimeout(id);
      clearTimeout(safety);
    };
  }, []);
  // same as the native splash (app.json): the Seas art on deep sea blue, light or dark
  return (
    <>
      {ready && children}
      {(!ready || !minOk) && (
        <RAnimated.View exiting={FadeOut.duration(360)} style={[StyleSheet.absoluteFill, { zIndex: 2000, elevation: 2000, backgroundColor: '#061A24', alignItems: 'center', justifyContent: 'center' }]} accessibilityLabel="Seas">
          <Image source={require('./assets/splash-art.png')} fadeDuration={0} onLoadEnd={dropSplash} style={{ width: 200, height: 200 }} />
        </RAnimated.View>
      )}
    </>
  );
}

// Debug log: start as early as possible to catch startup errors too
installAppLog();
// Daily device health for the admin dashboard (only with "Send diagnostics" on)
// Black box: if the previous run crashed or was killed in the foreground, send its log (after startup settles)
setTimeout(() => reportPreviousRun(previousSession), 4000);

export default function App() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ScreenSizeProvider>
        <ThemeProvider>
          <PlayerProvider>
            <NavProvider>
              {/* Smooth palette change for the whole app (snapshot then dissolve) */}
              <Boot>
                {/* Check for and download updates automatically (no reinstall needed) */}
                <AppUpdater />
                <RAnimated.View entering={FadeIn.duration(350)} style={{ flex: 1 }}>
                  <ThemeTransition>
                    <Root />
                  </ThemeTransition>
                </RAnimated.View>
              </Boot>
            </NavProvider>
          </PlayerProvider>
        </ThemeProvider>
        </ScreenSizeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}