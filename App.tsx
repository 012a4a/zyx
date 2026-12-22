import React, { startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { installAppLog, log, previousSession, setLogContext } from './src/data/applog';
import { reportPreviousRun } from './src/data/blackbox';
import { beginMotion, endMotion, JankMonitor, setPerfInfo, useRenderProbe, heapMB } from './src/components/JankMonitor';
import { updateCoverTint } from './src/theme/coverTint';
import { HomeEditScreen } from './src/screens/HomeEditScreen';
import { AppleDock } from './src/components/AppleDock';
import { AppleDockLand } from './src/components/AppleDockLand';
import { ZyxDock } from './src/components/ZyxDock';
import { OfflineBanner } from './src/components/OfflineBanner';
import { ActivityIndicator, Animated, AppState, BackHandler, Image, Linking, Platform, StatusBar, StyleSheet, useColorScheme, View } from 'react-native';
import { Text } from './src/components/T';
import { pageForLink } from './src/data/shareLink';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ScreenSizeProvider } from './src/components/ScreenSize';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { landDockStrip } from './src/components/layout';
import { ThemeProvider, useTheme } from './src/theme/ThemeProvider';
import { PlayerProvider, usePlayerPick } from './src/player/PlayerProvider';
import { FloatingDock, useContentInsets } from './src/components/FloatingDock';
import { MiniPlayer } from './src/components/MiniPlayer';
import { HomeScreen } from './src/screens/HomeScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { NowPlayingScreen } from './src/screens/NowPlayingScreen';
import { ActionSheetProvider } from './src/components/ActionSheet';
import { Freeze } from './src/components/Freeze';
import { GenreScreen } from './src/screens/GenreScreen';
import { SectionScreen } from './src/screens/SectionScreen';
import { AudioModeHost } from './src/components/AudioModeSheet';
import { QrSheetHost } from './src/components/QrSheet';
import { AccountDrawer } from './src/components/AccountDrawer';
import { QrScannerHost } from './src/components/QrScanner';
import { PresenceReporter } from './src/components/PresenceReporter';
import { TabId } from './src/theme/types';
import { DropPreview } from './src/components/DropPreview';
import { LibraryScreen } from './src/screens/LibraryScreen';
import { SearchScreen } from './src/screens/SearchScreen';
import * as ScreenOrientation from 'expo-screen-orientation';
import { UserScreen } from './src/screens/UserScreen';
import { FeedScreen } from './src/screens/FeedScreen';
import { ComposerHost } from './src/components/PostComposer';
import { syncSharedPlaylists } from './src/data/sharedSync';
import { startBackup } from './src/data/backup';
import { useDbVersion } from './src/data/db';
import { useSession } from './src/data/auth';
import { PlayerTransition } from './src/components/PlayerTransition';
import { BackdropBlur } from './src/components/BackdropBlur';
import { NavProvider, Page, useNav, useNavStack } from './src/nav/Nav';
import { emitHomeReselect, onTabRequest, emitTabShown } from './src/nav/homeEvents';
import { Prof } from './src/components/JankMonitor';
import { FpsMeter } from './src/debug/FpsMeter';
import { usePerfFlags } from './src/debug/perfFlags';
import { CreateRoomScreen } from './src/screens/CreateRoomScreen';
import { getActiveRoom } from './src/data/rooms';
import { CollectionScreen } from './src/screens/CollectionScreen';
import { ArtistScreen } from './src/screens/ArtistScreen';
import { FadeLayer, SwipeBack } from './src/nav/SwipeBack';
import RAnimated, { cancelAnimation, Easing as REasing, FadeOut, makeMutable, SharedValue, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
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
import { AppGateLock } from './src/components/AppGateLock';
import { UpdateNotice } from './src/components/UpdateNotice';
import { AuthGate } from './src/screens/AuthGate';
import { AdminDeviceScreen, AdminScreen } from './src/screens/AdminScreen';
import { NotificationsScreen } from './src/screens/NotificationsScreen';
import { LiveTabScreen } from './src/screens/LiveTabScreen';
import { AlexMessageHost } from './src/components/AlexMessage';
import { RoomSync } from './src/components/RoomSync';
import { loadFonts } from './src/theme/fonts';
import { installDeviceReport } from './src/data/deviceReport';

// Pop title font: start loading as soon as the bundle runs (does not block the first screen)
import { lazyScreen } from './src/nav/lazyScreen';
import { TabFadeCtx } from './src/components/tabFade';
// Pages most sessions never open: their modules load on first use, not at app start (src/nav/lazyScreen.tsx)
const LogScreen = lazyScreen(() => (require('./src/screens/LogScreen') as typeof import('./src/screens/LogScreen')).LogScreen);
const MuseumScreen = lazyScreen(() => (require('./src/screens/MuseumScreen') as typeof import('./src/screens/MuseumScreen')).MuseumScreen);
const ThemeStudioScreen = lazyScreen(() => (require('./src/screens/ThemeStudioScreen') as typeof import('./src/screens/ThemeStudioScreen')).ThemeStudioScreen);
const AppIconScreen = lazyScreen(() => (require('./src/screens/AppIconScreen') as typeof import('./src/screens/AppIconScreen')).AppIconScreen);
const SupportScreen = lazyScreen(() => (require('./src/screens/SupportScreen') as typeof import('./src/screens/SupportScreen')).SupportScreen);
const ImportScreen = lazyScreen(() => (require('./src/screens/ImportScreen') as typeof import('./src/screens/ImportScreen')).ImportScreen);
const AlexScreen = lazyScreen(() => (require('./src/screens/AlexScreen') as typeof import('./src/screens/AlexScreen')).AlexScreen);
const MyCollectionScreen = lazyScreen(() => (require('./src/screens/MyCollectionScreen') as typeof import('./src/screens/MyCollectionScreen')).MyCollectionScreen);
const BordersScreen = lazyScreen(() => (require('./src/screens/BordersScreen') as typeof import('./src/screens/BordersScreen')).BordersScreen);
const EditProfileScreen = lazyScreen(() => (require('./src/screens/EditProfileScreen') as typeof import('./src/screens/EditProfileScreen')).EditProfileScreen);
const DockSettingsScreen = lazyScreen(() => (require('./src/screens/DockSettingsScreen') as typeof import('./src/screens/DockSettingsScreen')).DockSettingsScreen);
const RoomScreen = lazyScreen(() => (require('./src/screens/RoomScreen') as typeof import('./src/screens/RoomScreen')).RoomScreen);

loadFonts();

// Các màn hình tab không nhận props: bọc memo để App vẽ lại (đổi tab, mở trang...) thì chúng không phải vẽ lại theo.
// Chúng vẫn tự cập nhật khi theme, dữ liệu, player... đổi (qua context)
const HomeTab = React.memo(HomeScreen);
// Màn player nặng (~55ms mỗi lần vẽ): trước đây mỗi lần khung app vẽ lại (đổi tab, mở / đóng player, bật tắt hiệu ứng nền)
// là player vẽ lại theo, 2–3 lần cho mỗi lần mở / đóng → luồng JS khựng ~300ms. Giờ chỉ vẽ lại khi chính nó cần
const NowPlayingMemo = React.memo(NowPlayingScreen);
const SearchTab = React.memo(SearchScreen);
const LibraryTab = React.memo(LibraryScreen);
const SettingsTab = React.memo(SettingsScreen);
const LiveTab = React.memo(LiveTabScreen); // 08/12: the rooms list; Go live opens CreateRoomScreen as a page // 07/12: Live is a tab of its own (start a room), not a popup

// Xoay theo điện thoại: dọc, ngang trái, ngang phải (không lộn ngược)
ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.DEFAULT).catch(() => {});

function Placeholder({ name }: { name: string }) {
  const { theme } = useTheme();
  const pad = useContentInsets();
  return (
    <View style={{ flex: 1, paddingTop: pad.top + 16, paddingLeft: pad.left + 16 }}>
      <Text style={{ color: theme.colors.text, fontSize: 26, fontWeight: '700' }}>{name}</Text>
    </View>
  );
}

// Khoá cố định cho mỗi trang trong chồng (theo vị trí + nội dung), để mở thêm trang không làm trang cũ bị dựng lại
function pageKey(pg: Page, i: number) {
  if (pg.type === 'collection') return `${i}:col:${pg.source}:${pg.id}`;
  if (pg.type === 'artist') return `${i}:artist:${pg.id}`;
  if (pg.type === 'genre') return `${i}:genre:${pg.params}`;
  if (pg.type === 'user') return `${i}:user:${pg.id}`;
  if (pg.type === 'section') return `${i}:section:${pg.section}`;
  return `${i}:${pg.type}`;
}

// ---- Chuyển tab trên dock: trượt nhẹ + mờ (kiểu Android 14 / Material "shared axis")
// 4 tab coi như nằm thành hàng ngang: Home, Search, Library, Settings.
//  - sang tab bên phải: tab cũ trượt sang trái ~30px và mờ đi, tab mới từ bên phải 30px trượt vào và hiện dần (và ngược lại)
//  - nhảy xa (Home → Settings): đi thẳng, chỉ thấy 2 tab, các tab ở giữa vẫn đóng băng
//  - bấm liên tục: mỗi tab có độ mờ / vị trí riêng, mỗi lần bấm là chạy tiếp từ đúng chỗ đang dở (không giật, không chạy lại từ đầu)
// Tất cả chạy trên UI thread. Tab ẩn hẳn (mờ xong) thì đóng băng lại như trước.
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
        {/* Tab đang ẩn: đóng băng, không vẽ lại cho tới khi quay lại tab đó */}
        {/* Home keeps its layout while hidden (opacity 0, frozen): putting its big tree back from display none stalled the
            screen ~110 ms on every return to Home (log 07/12 20:10) */}
        {/* pre: đang được dựng sẵn lúc rảnh → cho vẽ một lần (vẫn ẩn), xong thì đóng băng như tab ẩn khác */}
        {/* Kính trong tab dùng kính tự vẽ (xem GlassInside trong Glass.tsx) */}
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

// Trang mở chồng (playlist, album...): kính bên trong dùng kính tự vẽ như trong tab (xem GlassInside trong Glass.tsx)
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
  // Các tab đang hiện trên màn hình (tab đích + các tab đang mờ dần)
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
    // Tab mới: đang ẩn hẳn thì đặt ở bên phía nó đi vào; đang mờ dở thì chạy tiếp từ chỗ đó
    const t = sv[shown];
    if (t.o.value < 0.01) t.x.value = dir * TAB_SHIFT;
    // 08/12 (Tyson's recording: tabs cut over with no fade): the fade-in used to start here, one render BEFORE the
    // tab is put back on screen (display none -> flex, unfreeze). Putting a big tab back stalls the UI thread for
    // ~100 ms or more, and that stall swallowed most of the 180 ms fade. The fade now starts in the effect below,
    // after the tab is really there. A tab that is still on screen (fading out) turns round at once.
    fadeInFor.current = null;
    if (visibleRef.current.has(shown)) startFadeIn(shown);
    // Mọi tab khác đang hiện: trượt ra phía ngược lại và mờ đi, mờ xong thì ẩn + đóng băng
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

// Bộ màu "Theo ảnh bìa": mỗi lần đổi bài thì lấy màu từ ảnh bìa mới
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
  const perf = usePerfFlags(); // Lab-only fps hunt switches (src/debug/perfFlags.ts)
  useEffect(() => emitTabShown(tab), [tab]);
  const [lastTab, setLastTab] = useState<TabId>('home');
  // Player đang hiện (kể cả lúc đang thu nhỏ về bong bóng)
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
  // Hiệu ứng nền chỉ dừng khi player đã phóng to xong hẳn (đang phóng to vẫn chạy, chỉ bị mờ đi)
  const [ambientOff, setAmbientOff] = useState(false);
  const navActions = useNav();
  const stack = useNavStack();
  const nav = { ...navActions, stack };
  // Độ hiện của tab phía dưới các trang mở chồng (1 = hiện rõ, 0 = ẩn). SwipeBack điều khiển giá trị này trên UI thread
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
  // Độ hiện của từng trang trong chồng (trang phía trên điều khiển độ hiện của trang ngay dưới nó)
  const pageFades = useRef(new Map<string, SharedValue<number>>()).current;
  const fadeOf = (k: string) => {
    let v = pageFades.get(k);
    if (!v) {
      v = makeMutable(1);
      pageFades.set(k, v);
    }
    return v;
  };
  // Trang đã đóng thì bỏ giá trị của nó (mở lại sẽ hiện đầy đủ từ đầu)
  useEffect(() => {
    const alive = new Set(nav.stack.map((pg, i) => pageKey(pg, i)));
    for (const k of [...pageFades.keys()]) if (!alive.has(k)) pageFades.delete(k);
  }, [nav.stack, pageFades]);
  useLayoutEffect(() => {
    // Đóng hết trang (đổi tab trên dock, hoặc quay lại tới tab): tab hiện rõ ngay
    if (depth === 0) {
      cancelAnimation(tabFade);
      tabFade.value = 1;
    }
  }, [depth, tabFade]);
  const go = (t: TabId) => {
    if (t === 'live') {
      // already in a live room (one per person): the dock's red button goes back to it; otherwise start one
      // already in a live room (one per person): the dock's live button goes back to it; otherwise the Live tab
      const room = getActiveRoom();
      if (room) {
        nav.push({ type: 'room', id: room.id });
        return;
      }
    }
    // Home pressed while Home is already showing (no page open on top): Home scrolls itself to the top
    if (t === 'home' && tab === 'home' && depth === 0) emitHomeReselect();
    if (t !== 'player') {
      setLastTab(t);
      nav.reset(); // đổi tab thì đóng các trang đang mở (playlist, album...)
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
  // Ghi vào nhật ký đang ở tab / trang nào (để biết chỗ khựng, chỗ lỗi)
  useEffect(() => {
    setLogContext(tab === 'player' ? 'player' : page ? `${tab} › ${page.type}${'title' in page ? ` "${page.title}"` : 'name' in page ? ` "${page.name}"` : ''}` : tab);
  }, [tab, page]);
  // Đổi tab trên dock (không tính mở player — đã có đo riêng): đo như một chuyển động (tab mờ dần, trượt vào)
  const prevTab = useRef(tab);
  useEffect(() => {
    const from = prevTab.current;
    prevTab.current = tab;
    if (from === tab || tab === 'player' || from === 'player') return;
    beginMotion('đổi tab', `${from} → ${tab}`);
    const id = setTimeout(() => endMotion(), 600);
    return () => clearTimeout(id);
  }, [tab]);
  // Thông tin kèm theo mỗi dòng "Hiệu năng" trong Nhật ký: theme, hiệu ứng nền, kính, kiểu player, hướng màn hình
  useEffect(() => {
    const fx = theme.background.type !== 'preset' ? `nền ${theme.background.type}` : (theme.effects.ambient as Record<string, boolean>)[theme.preset] ? 'hiệu ứng bật' : 'hiệu ứng tắt';
    setPerfInfo(
      `theme ${theme.preset}${theme.preset === 'smoke' ? `/${theme.effects.smokeTone}` : ''} (${fx}${ambientOff ? ', đang tạm dừng' : ''}) · kính ${theme.glass.material} · player ${theme.player.look ?? 'classic'} · ${landscape ? 'ngang' : 'dọc'}`
    );
  }, [theme, ambientOff, landscape]);
  const shown = tab === 'player' ? lastTab : tab; // đang mở player thì vẫn vẽ tab phía sau
  // Hàm đóng player cố định (không tạo mới mỗi lần vẽ) để màn player không phải vẽ lại theo khung app
  const lastTabRef = useRef(lastTab);
  lastTabRef.current = lastTab;
  const closePlayer = useCallback(() => setTab(lastTabRef.current), []);
  useRenderProbe('khung app', { tab, lastTab, playerUp, ambientOff, stack: nav.stack, theme, landscape });
  // Tab đã mở thì giữ lại (chỉ ẩn đi), không dựng lại từ đầu mỗi lần bấm dock.
  // Trước đây mỗi lần đổi tab là dựng lại cả màn hình (Home, Thư viện...), luồng JS bận một lúc nên bấm dock tiếp bị "đơ"
  const visited = useRef(new Set<TabId>()).current;
  visited.add(shown);
  // Dựng sẵn các tab chưa mở lúc app rảnh (từ ~4 giây sau khi mở app, mỗi tab cách nhau ~1 giây), để lần đầu bấm dock
  // sang Thư viện / Tìm kiếm / Cài đặt không phải đợi dựng cả trang (Thư viện lần đầu từng mất ~1,1 giây).
  // startTransition: React dựng từng chút một, nhường máy khi cậu đang chạm / cuộn → không gây khựng
  const [preTab, setPreTab] = useState<PageTab | null>(null);
  useEffect(() => {
    let off = false;
    let timer: ReturnType<typeof setTimeout>;
    // Chờ lúc rảnh, nhưng tối đa 1,5 giây: requestIdleCallback có thể KHÔNG BAO GIỜ chạy khi màn hình luôn có chuyển động
    // (hiệu ứng nền, đĩa xoay...) → trước đây tab dựng sẵn cuối cùng (Tìm kiếm) bị kẹt ở trạng thái "đang dựng sẵn", không được
    // đóng băng, nên bị vẽ lại 3 lần mỗi lần xoay máy / đổi theme dù không ai thấy (log 20/11 12:29: 60–80ms mỗi lần)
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
        log('ui', 'dựng sẵn tab: xong, đóng băng lại');
        setPreTab(null);
        return;
      }
      visited.add(id);
      log('ui', `dựng sẵn tab: ${id}`);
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
    !visited.has(id) ? null : id === 'home' ? <HomeTab /> : id === 'search' ? <SearchTab /> : id === 'library' ? <LibraryTab /> : id === 'live' ? <LiveTab /> : <SettingsTab />;

  return (
    // Bảng thao tác (nút ... của bài hát / album) nằm trên cùng, kể cả trên Player
    // Glass refraction: one off-screen copy of the app background that every glass samples (components/glass/backdrop.tsx)
    <GlassBackdropProvider>
    <ActionSheetProvider closePlayer={() => tab === 'player' && setTab(lastTab)}>
    <View style={{ flex: 1, backgroundColor: theme.background.color }}>
      <StatusBar barStyle={theme.colors.statusBar} />
      {/* Nền chung: màu của bộ màu, ảnh/GIF hoặc video người dùng chọn */}
      <AppBackground />
      {/* Hiệu ứng nền (tuyết, lá, cá, hạt cà phê): chạy liên tục sau mọi trang, chỉ dừng khi mở Player */}
      {perf.ambient && <AmbientEffect paused={ambientOff} />}
      {Platform.OS !== 'web' && <JankMonitor />}
      <CoverTintSync />
      <RoomSync />
      <UpdateNotice />
      <AudioModeHost />
      <AccountDrawer />
      <AlexMessageHost />
      <QrScannerHost />
      <PresenceReporter />
      <View style={{ flex: 1 }}>
        <ContentArea>
        {/* Tab hiện tại. Có trang mở chồng thì tab mờ dần đi theo vị trí trang (vuốt quay lại thì hiện lại dần),
            để trang trong suốt phía trên chỉ thấy nền chung, không thấy chữ của tab chồng lên */}
        <FadeLayer value={tabFade} pointerEvents={page ? 'none' : 'auto'} style={{ flex: 1 }}>
          <TabStage shown={shown as PageTab} render={tabEl} pre={preTab} />
        </FadeLayer>
        {/* Các trang mở chồng lên tab (playlist, album, nghệ sĩ, thể loại...). Dock và mini player vẫn nằm trên.
            Mọi trang trong chồng đều được giữ lại (không dựng lại khi quay về), nhưng chỉ trang trên cùng hiện rõ:
            trang bên dưới mờ hẳn đi, và hiện lại dần theo ngón tay khi vuốt trang trên cùng để quay lại.
            (Trước đây chỉ vẽ trang trên cùng: vuốt quay lại thì phía dưới trống trơn, thả tay ra trang cũ mới dựng lại → giật) */}
        {nav.stack.map((pg, i) => {
          const k = pageKey(pg, i);
          const top = i === nav.stack.length - 1;
          return (
            <FadeLayer key={k} value={fadeOf(k)} pointerEvents={top ? 'box-none' : 'none'} style={StyleSheet.absoluteFill}>
              {/* Trang nằm sâu hơn trang ngay dưới trang trên cùng thì không nhìn thấy được: đóng băng */}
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
                ) : pg.type === 'user' ? (
                  <UserScreen page={pg} />
                ) : pg.type === 'feed' ? (
                  <FeedScreen />
                ) : pg.type === 'log' ? (
                  <LogScreen day={pg.day} />
                ) : pg.type === 'stats' ? (
                  // Your Museum replaces the listening stats page (redesign 07/12); StatsScreen stays in the repo
                  <MuseumScreen />
                ) : pg.type === 'homeEdit' ? (
                  <HomeEditScreen />
                ) : pg.type === 'dock' ? (
                  <DockSettingsScreen />
                ) : pg.type === 'appIcon' ? (
                  <AppIconScreen />
                ) : pg.type === 'support' ? (
                  <SupportScreen />
                ) : pg.type === 'notifications' ? (
                  <NotificationsScreen />
                ) : pg.type === 'alex' ? (
                  <AlexScreen />
                ) : pg.type === 'editProfile' ? (
                  <EditProfileScreen />
                ) : pg.type === 'borders' ? (
                  <BordersScreen />
                ) : pg.type === 'myCollection' ? (
                  <MyCollectionScreen />
                ) : pg.type === 'goLive' ? (
                  <CreateRoomScreen asPage />
                ) : pg.type === 'settings' ? (
                  <SettingsScreen asPage />
                ) : pg.type === 'room' ? (
                  <RoomScreen id={pg.id} />
                ) : pg.type === 'import' ? (
                  <ImportScreen />
                ) : pg.type === 'admin' ? (
                  <AdminScreen />
                ) : pg.type === 'adminDevice' ? (
                  <AdminDeviceScreen id={pg.id} />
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
        <ComposerHost />
        <DeepLinks />
        <SharedSyncer />
        {/* Bong bóng ẩn từ lúc bấm mở player tới khi player thu hẳn về (playerUp), để không thấy hai ảnh cùng lúc */}
        {/* Bấm mở player: nền phía sau (tab + hiệu ứng) mờ dần theo độ mở; đóng thì từ mờ trở lại rõ dần */}
        {/* Luôn nằm sẵn (trong suốt khi player đóng): không phải dựng / gỡ lớp kính mờ mỗi lần mở, đóng player */}
        <BackdropBlur />
        <OfflineBanner />
        {/* Dock Apple Music có mini player riêng (viên thuốc) → không dựng bong bóng mini player */}
        {!(theme.dock.mode === 'apple' || theme.dock.mode === 'zyx') && <MiniPlayer hidden={tab === 'player' || playerUp} onOpen={() => setTab('player')} />}
          {/* Dock: kiểu Apple Music hoặc dạng thanh (kéo đổi chỗ được) — Cài đặt → Kiểu dock */}
          {theme.dock.mode === 'apple' && !landscape ? (
            <AppleDock active={tab} onChange={go} onOpenPlayer={() => setTab('player')} hidden={tab === 'player' || playerUp} />
          ) : theme.dock.mode === 'apple' ? (
            // xoay ngang: dock dọc bên phải, nút tìm kiếm góc dưới phải, mini player viên thuốc giữa đáy
            <AppleDockLand active={tab} onChange={go} onOpenPlayer={() => setTab('player')} hidden={tab === 'player' || playerUp} />
          ) : theme.dock.mode === 'zyx' && !landscape ? (
            <ZyxDock active={tab} onChange={go} onOpenPlayer={() => setTab('player')} hidden={tab === 'player' || playerUp} />
          ) : theme.dock.mode === 'zyx' ? (
            // xoay ngang: cùng bố cục với Apple Music, góc vuông vức của Seas
            <AppleDockLand square active={tab} onChange={go} onOpenPlayer={() => setTab('player')} hidden={tab === 'player' || playerUp} />
          ) : (
            <FloatingDock active={tab} onChange={go} hidden={tab === 'player'} />
          )}
          <PlayerTransition open={tab === 'player'} onReopen={() => setTab('player')} onClose={() => setTab(lastTab)} onClosed={() => { setPlayerUp(false); setAmbientOff(false); }} onOpened={() => setAmbientOff(true)}>
          <NowPlayingMemo onClose={closePlayer} />
        </PlayerTransition>
      </View>
      {/* My QR code: last, so it sits over the docks and the player */}
      <QrSheetHost />
      {/* Lab-only fps meter (Log → fps hunt) */}
      {Platform.OS !== 'web' && <FpsMeter />}
    </View>
    </ActionSheetProvider>
    </GlassBackdropProvider>
  );
}

// Vùng nội dung (tab + các trang mở chồng). Màn hình ngang: chừa tai thỏ bên trái và chỗ của dock dọc bên phải,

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
      log('ui', `mở link: ${url}`);
      pushRef.current(page);
    };
    Linking.getInitialURL().then(open).catch(() => {});
    const sub = Linking.addEventListener('url', (e) => open(e.url));
    return () => sub.remove();
  }, []);
  return null;
}

// rồi đo lại kích thước vùng còn lại (ScreenSizeProvider lồng bên trong) → mọi màn hình bên trong tự xếp theo đúng bề rộng
// còn lại, nội dung nằm giữa, không bị dock che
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

// Playlist công khai: dữ liệu trong máy đổi (thêm bài, đổi tên, bật Công khai...) → vài giây sau đồng bộ lên server.
// Tách thành thành phần riêng để mỗi lần dữ liệu đổi chỉ chỗ này chạy lại, không vẽ lại cả app
function SharedSyncer() {
  const dbv = useDbVersion();
  const session = useSession();
  const acc = session?.mode === 'account' ? session.id : undefined;
  // Sao lưu / khôi phục thư viện theo tài khoản (src/data/backup.ts)
  useEffect(() => {
    startBackup(acc ?? null);
  }, [acc]);
  useEffect(() => {
    if (!acc) return;
    const id = setTimeout(syncSharedPlaylists, 2500);
    return () => clearTimeout(id);
  }, [dbv, acc]);
  return null;
}

// Màn hình chờ lúc mở app: chuẩn bị sẵn mọi thứ của YouTube Music trước khi hiện giao diện.
//  - nạp thư viện youtubei.js (nặng)
//  - tạo phiên duyệt (tìm kiếm, Home...) và phiên phát nhạc (tải + phân tích player của YouTube để giải mã link)
// Nhờ vậy khi giao diện hiện ra: bấm dock không đơ, bấm bài là phát ngay.
// Player đã phân tích được lưu vào file, nên từ lần mở app thứ hai thường nhanh hơn hẳn.
// Chờ tối đa BOOT_MAX_MS (mạng chậm): quá thì vẫn vào app, phần còn lại chạy tiếp phía sau.
// Mở app nhanh hơn: chỉ chờ phần CẦN để hiện Home (thư viện youtubei.js + phiên duyệt), tối đa BOOT_MAX_MS.
// Phiên phát nhạc (tải + phân tích player của YouTube, nặng nhất) chạy SAU khi giao diện đã hiện và đứng yên một chút,
// nên màn chờ ngắn hơn hẳn; bấm bài sớm quá thì phiên phát tự được tạo lúc đó như bình thường.
// Thời gian từng phần được ghi vào Nhật ký ("khởi động: ...") để biết phần nào chậm.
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
      // phiên phát nhạc: đợi giao diện vẽ xong và đứng yên rồi mới tạo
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
              .finally(() => log('ui', `khởi động: ${parts.join(', ')}; vào app sau ${shownAt}ms (${why}); phiên phát nhạc ${how} ${Date.now() - s0}ms (chạy nền sau khi vào app) · bộ nhớ JS ${h0 || '?'} → ${heapMB() || '?'}`));
          } catch {}
        });
      }, 1200);
    };
    const cap = setTimeout(() => finish('hết giờ chờ'), BOOT_MAX_MS);
    // Chờ một khung hình để màn hình chờ hiện ra trước, rồi mới nạp
    const id = setTimeout(() => {
      try {
        const r0 = Date.now();
        const yt = ytmusic();
        parts.push(`nạp youtubei ${Date.now() - r0}ms`);
        const b0 = Date.now();
        yt.getBrowseSession()
          .then(() => parts.push(`phiên duyệt ${Date.now() - b0}ms`))
          .catch(() => parts.push('phiên duyệt lỗi'))
          .finally(() => finish('đủ để hiện Home'));
      } catch (e) {
        console.warn('[boot] preload', e);
        finish('lỗi nạp');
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
  const night = useColorScheme() === 'dark';
  return (
    <>
      {ready && children}
      {(!ready || !minOk) && (
        <RAnimated.View exiting={FadeOut.duration(360)} style={[StyleSheet.absoluteFill, { zIndex: 2000, elevation: 2000, backgroundColor: night ? '#0B0B0F' : '#F2E7C9', alignItems: 'center', justifyContent: 'center' }]} accessibilityLabel="Seas">
          <Image source={night ? require('./assets/app-icons/zxal-teal-dark.png') : require('./assets/icon.png')} fadeDuration={0} onLoadEnd={dropSplash} style={{ width: 200, height: 200 }} />
        </RAnimated.View>
      )}
    </>
  );
}

// Nhật ký dò lỗi: bật sớm nhất có thể để bắt cả lỗi lúc khởi động
installAppLog();
// Daily device health for the admin dashboard (only with "Send diagnostics" on)
installDeviceReport();
// Black box: if the previous run crashed or was killed in the foreground, send its log (after startup settles)
setTimeout(() => void reportPreviousRun(previousSession), 4000);

export default function App() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ScreenSizeProvider>
        <ThemeProvider>
          <PlayerProvider>
            <NavProvider>
              {/* Đổi bộ màu mượt cho cả app (chụp màn hình rồi tan dần) */}
              <Boot>
                {/* Tự kiểm tra và tải bản cập nhật (không cần cài lại app) */}
                <AppUpdater />
                {/* Chưa đăng nhập: màn đăng nhập (Khách / Tài khoản Seas / Google) */}
                <AuthGate>
                  <ThemeTransition>
                    <Root />
                  </ThemeTransition>
                </AuthGate>
                {/* Remote lock switch: covers everything when this build is below the minimum in Supabase (app_gate) */}
                <AppGateLock />
              </Boot>
            </NavProvider>
          </PlayerProvider>
        </ThemeProvider>
        </ScreenSizeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}