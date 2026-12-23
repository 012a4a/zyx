import { EASE_SHEET } from '../theme/motion';
import { isLightBg } from '../theme/accents';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Animated as RNAnimated, Image, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Share, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './T';
import { Ionicons } from '@expo/vector-icons';
import { isMat, matChip } from '../theme/skin';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import Animated, { FadeIn, interpolate, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useTheme } from '../theme/ThemeProvider';
import { StringKey, useT } from '../i18n';
import { getToastImpl, setToastImpl } from './toastBridge';
import { log } from '../data/applog';
import type { Track } from '../data/mock';
import { usePlayerPick } from '../player/PlayerProvider';
import { useNav } from '../nav/Nav';
import { addToPlaylist, createPlaylist, getPlaylists, playlistHas, useDbVersion } from '../data/db';
import { download, removeDownload, useDownloads } from '../data/downloads';
import { musicSupported, ytmusic } from '../music/lazy';
import { useScreenSize } from './ScreenSize';
import { FrostFill } from './kit/FrostFill';
import { popupFill } from './kit/popupFill';
import { playerProgress } from './PlayerTransition';
const ORIENTATIONS = ['portrait', 'landscape-left', 'landscape-right'] as const;
import { Tap } from './Tap';

// The app's action sheet (replaces the iOS action sheet / dialogs):
//  - a song's ... button: share, add to Library, add to playlist, play next, add to queue, download, view artist
//  - an album / playlist's ... button (song list page)
// Rounded glass panel floating at the bottom of the screen (like Spotify), swipe down or tap outside to close.
// "Add to playlist" and "New playlist" open inside the panel, no other popup.

type IconName = React.ComponentProps<typeof Ionicons>['name'];
export type SheetAction = {
  label: string;
  icon: IconName;
  run: () => void | Promise<void>;
  on?: boolean; // on: icon in the accent
  busy?: boolean; // running: show a spinner instead of the icon
  destructive?: boolean;
  keepOpen?: boolean; // don't close the panel after tapping
  // Quick-choice row (e.g. Slowed / Sped up speed): label is the small title above, choosing doesn't close the panel
  chips?: { label: string; on: boolean; run: () => void }[];
  closeOnPick?: boolean; // chips only: close the sheet after a chip is picked (so the toast is not hidden behind it)
};
// Kept for older callers that pass their own extra options (e.g. "Remove from playlist")
export type ExtraAction = { label: string; run: () => void; destructive?: boolean; icon?: IconName; on?: boolean };
// frost (11/12, Tyson): draw the panel as a light frost instead of glass (the playlist page's ··· menu)
type Header = { title: string; subtitle?: string; thumb?: string; icon?: IconName; round?: boolean; frost?: boolean };
// Free-form body for sheets that are not a list of rows (e.g. the sound sheet). Render a component that reads its own
// state with hooks: the sheet does not redraw when that state changes. colors follow the sheet (dark glass inside the player)
export type SheetColors = ReturnType<typeof useTheme>['theme']['colors'];
type CustomBody = (o: { close: () => void; colors: SheetColors; dark: boolean }) => React.ReactNode;

type Content =
  | { kind: 'song'; track: Track; extra: ExtraAction[] }
  | { kind: 'actions'; header: Header; actions: SheetAction[] }
  | { kind: 'custom'; header: Header; body: CustomBody }
  | { kind: 'playlists'; track: Track }
  | { kind: 'input'; title: string; initial: string; placeholder: string; submit: string; onSubmit: (v: string) => void; numeric?: boolean };

type Ctx = {
  openSong: (track: Track, extra?: ExtraAction[]) => void;
  openActions: (header: Header, actions: SheetAction[]) => void;
  openCustom: (header: Header, body: CustomBody) => void;
  openInput: (o: { title: string; initial?: string; placeholder?: string; submit?: string; onSubmit: (v: string) => void; numeric?: boolean }) => void;
  toast: (msg: string) => void;
};
const SheetContext = createContext<Ctx | null>(null);
// Whether the sheet is showing (separate so other screens don't redraw on every open / close)
const SheetOpenContext = createContext(false);
export const useSheetOpen = () => useContext(SheetOpenContext);
export const useActionSheet = () => {
  const c = useContext(SheetContext);
  if (!c) throw new Error('useActionSheet must be used inside ActionSheetProvider');
  return c;
};

const SPRING = { damping: 30, stiffness: 260, mass: 1, overshootClamping: true };
const DANGER = '#FF453A';

// Get the main artist name ("A, B", "A & B", "A feat. B", "A x B" → "A")
const mainArtist = (s: string) => s.split(/,|&| feat\.? | ft\.? | x | và /i)[0].trim();

export function ActionSheetProvider({ children, closePlayer }: { children: React.ReactNode; closePlayer?: () => void }) {
  const { theme } = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const { width: winW, height: winH } = useScreenSize();
  // Landscape: the sheet is narrower (centered, not full width) and the content scrolls within the remaining height
  const landscape = winW > winH;
  const bodyMax = Math.max(150, Math.min(winH * 0.5, winH - insets.top - insets.bottom - 150)); // about half the screen, never covers it all
  const { liked, toggleLike, playNext, addToQueue } = usePlayerPick('liked', 'toggleLike', 'playNext', 'addToQueue');
  const { push } = useNav();
  const dlState = useDownloads();
  useDbVersion(); // redraw when playlists change (checks, song counts)
  // Opened from the player: dark frosted glass like the queue sheet (white text), instead of theme colors
  const [dark, setDark] = useState(false);
  const colors = useMemo(
    () =>
      dark
        ? { ...theme.colors, text: '#FFFFFF', textSecondary: 'rgba(255,255,255,0.62)', border: 'rgba(255,255,255,0.14)', surface: 'rgba(255,255,255,0.1)', accentText: theme.colors.accent }
        : theme.colors,
    [dark, theme.colors]
  );
  const { text, textSecondary, accent, accentText, border } = colors;

  const [content, setContent] = useState<Content | null>(null);
  const [shown, setShown] = useState(false); // open (unlike content: content is kept while sliding down)
  const [busyArtist, setBusyArtist] = useState(false);
  const cardH = useSharedValue(600);
  const y = useSharedValue(2000);

  // ---- Open / close
  const mountedRef = useRef(false); // the panel is on screen (including while sliding down)
  mountedRef.current = !!content;
  const present = useCallback(
    (c: Content) => {
      if (!mountedRef.current) setDark(playerProgress.value > 0.5);
      setContent(c);
      setShown(true);
      if (mountedRef.current) y.value = withSpring(0, SPRING); // reopened while closing: pull it back up
      else y.value = 2000; // not there yet: wait to measure the height, then slide up (onCardLayout)
    },
    [y]
  );
  const unmount = useCallback(() => {
    setContent(null);
    setBusyArtist(false);
  }, []);
  // Close: from a button, a quick ease-out slide (iOS sheet curve); from a swipe, a spring that keeps the finger's speed
  const dismiss = useCallback(
    (velocity: number) => {
      setShown(false);
      const to = cardH.value + 60;
      const done = (finished?: boolean) => {
        'worklet';
        if (finished) scheduleOnRN(unmount);
      };
      y.value =
        velocity > 0
          ? withSpring(to, { duration: 300, dampingRatio: 1, velocity, overshootClamping: true }, done)
          : withTiming(to, { duration: 220, easing: EASE_SHEET }, done);
    },
    [y, cardH, unmount]
  );
  const close = useCallback(() => dismiss(0), [dismiss]);

  // Card height measured for the first time: slide up from the bottom
  const onCardLayout = (h: number) => {
    const first = y.value >= 1999;
    cardH.value = h;
    if (first) {
      y.value = h + 40;
      y.value = withSpring(0, SPRING);
    }
  };

  // ---- Small notice (toast)
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastA = useRef(new RNAnimated.Value(0)).current;
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toast = useCallback(
    (msg: string) => {
      log('ui', `notice: ${msg}`); // so a log shows whether a toast was asked for (Android toasts went missing, 30/11)
      setToastMsg(msg);
      if (toastTimer.current) clearTimeout(toastTimer.current);
      RNAnimated.timing(toastA, { toValue: 1, duration: 180, useNativeDriver: true }).start();
      toastTimer.current = setTimeout(() => {
        RNAnimated.timing(toastA, { toValue: 0, duration: 150, useNativeDriver: true }) /* out faster than in */.start(({ finished }) => finished && setToastMsg(null));
      }, 1800);
    },
    [toastA]
  );
  useEffect(() => () => void (toastTimer.current && clearTimeout(toastTimer.current)), []);
  useEffect(() => {
    // Lets PlayerProvider (outside this panel) show a small notice
    const fn = (key: StringKey) => toast(t(key));
    setToastImpl(fn);
    return () => {
      if (getToastImpl() === fn) setToastImpl(null);
    };
  }, [toast, t]);

  // ---- Actions for a song
  const goArtist = async (track: Track) => {
    if (!musicSupported) return;
    setBusyArtist(true);
    try {
      const name = mainArtist(track.artist);
      const r = await ytmusic().searchMusic(name, 'artist');
      const list = r.artists;
      const hit = list.find((a) => a.title.toLowerCase() === name.toLowerCase()) ?? list[0];
      if (!hit) throw new Error('not found');
      close();
      closePlayer?.();
      push({ type: 'artist', id: hit.id, name: hit.title, thumb: hit.thumb });
    } catch {
      setBusyArtist(false);
      toast(t('toast.artistNotFound'));
    }
  };

  const songActions = (track: Track, extra: ExtraAction[]): SheetAction[] => {
    const isLiked = liked.has(track.id);
    const dl = dlState(track.id);
    return [
      {
        label: t('sheet.share'),
        icon: 'share-outline',
        run: () => {
          Share.share({ message: `${track.title} - ${track.artist}\nhttps://music.youtube.com/watch?v=${track.id}` }).catch(() => {});
        },
      },
      {
        label: t(isLiked ? 'sheet.removeLibrary' : 'sheet.addLibrary'),
        icon: isLiked ? 'checkmark-circle' : 'add-circle-outline',
        on: isLiked,
        run: () => {
          toggleLike(track.id, track);
          toast(t(isLiked ? 'toast.unliked' : 'toast.liked'));
        },
      },
      {
        label: t('sheet.addPlaylist'),
        icon: 'albums-outline',
        keepOpen: true,
        run: () => setContent({ kind: 'playlists', track }),
      },
      {
        label: t('menu.playNext'),
        icon: 'play-forward-circle-outline',
        run: () => {
          playNext(track);
          toast(t('toast.next'));
        },
      },
      {
        label: t('menu.addQueue'),
        icon: 'list-outline',
        run: () => {
          addToQueue(track);
          toast(t('toast.queued'));
        },
      },
      {
        label: t(dl === 'done' ? 'sheet.downloaded' : dl === 'downloading' ? 'sheet.downloading' : 'sheet.download'),
        icon: dl === 'done' ? 'arrow-down-circle' : 'arrow-down-circle-outline',
        on: dl === 'done',
        busy: dl === 'downloading',
        run: () => {
          if (dl === 'downloading') return;
          if (dl === 'done') {
            removeDownload(track);
            toast(t('toast.downloadRemoved'));
            return;
          }
          // Download runs in the background: close the panel now, notify when done
          download(track).then((ok) => toast(ok ? t('toast.downloaded', { title: track.title }) : t('toast.downloadFailed')));
        },
      },
      {
        label: t('sheet.goArtist'),
        icon: 'person-outline',
        busy: busyArtist,
        keepOpen: true,
        run: () => goArtist(track),
      },
      ...extra.map<SheetAction>((e) => ({ label: e.label, icon: e.icon ?? (e.destructive ? 'remove-circle-outline' : 'ellipsis-horizontal-circle-outline'), run: e.run, destructive: e.destructive, on: e.on })),
    ];
  };

  // ---- API for screens
  const ctx = useMemo<Ctx>(
    () => ({
      openSong: (track, extra = []) => present({ kind: 'song', track, extra }),
      openActions: (header, actions) => present({ kind: 'actions', header, actions }),
      openCustom: (header, body) => present({ kind: 'custom', header, body }),
      openInput: (o) =>
        present({
          kind: 'input',
          title: o.title,
          initial: o.initial ?? '',
          placeholder: o.placeholder ?? '',
          submit: o.submit ?? t('common.done'),
          onSubmit: o.onSubmit,
          numeric: o.numeric,
        }),
      toast,
    }),
    [present, toast, t]
  );

  // ---- Swipe down to close (runs on the UI thread)
  const onUpdate = (e: { translationY: number }) => {
    'worklet';
    y.value = e.translationY < 0 ? e.translationY * 0.15 : e.translationY;
  };
  const onDeactivate = (e: { translationY: number; velocityY: number }) => {
    'worklet';
    if (e.translationY > 90 || e.velocityY > 900) scheduleOnRN(dismiss, Math.max(0, e.velocityY));
    else y.value = withSpring(0, { ...SPRING, velocity: e.velocityY });
  };
  const drag = usePanGesture({ activeOffsetY: 8, failOffsetX: [-20, 20], onUpdate, onDeactivate });

  const cardStyle = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }));
  const backdropStyle = useAnimatedStyle(() => ({
    opacity: interpolate(y.value, [0, Math.max(1, cardH.value)], [1, 0], 'clamp'),
  }));

  // ---- Render
  const headerOf = (c: Content): Header | null => {
    if (c.kind === 'song') return { title: c.track.title, subtitle: c.track.artist, thumb: c.track.thumb };
    if (c.kind === 'actions' || c.kind === 'custom') return c.header;
    return null;
  };

  const renderBody = (c: Content) => {
    if (c.kind === 'custom') return c.body({ close, colors, dark });
    if (c.kind === 'song' || c.kind === 'actions') {
      const actions = c.kind === 'song' ? songActions(c.track, c.extra) : c.actions;
      // Bento grid (Tyson 07/12): two tiles a row; a lone last tile, chip rows and destructive actions take the full width
      return (
        <View style={styles.bento}>
          {actions.map((a, i) => {
            const wide = !!a.chips || !!a.destructive || (i === actions.length - 1 && i % 2 === 0 && !actions.slice(0, i).some((x) => x.chips || x.destructive));
            return <BentoTile key={`${i}:${a.label}`} a={a} colors={colors} onClose={close} wide={wide} dark={dark} />;
          })}
        </View>
      );
    }
    if (c.kind === 'playlists') {
      const lists = getPlaylists();
      const track = c.track;
      const create = () =>
        setContent({
          kind: 'input',
          title: t('sheet.newPlaylist'),
          initial: '',
          placeholder: t('menu.newPlaylistHint'),
          submit: t('sheet.create'),
          onSubmit: (name) => {
            const title = name.trim() || t('home.newPlaylistName', { n: getPlaylists().length + 1 });
            const id = createPlaylist(title);
            addToPlaylist(id, track);
            toast(t('toast.added', { name: title }));
          },
        });
      return (
        <>
          <Tap kind="row" radius={12} onPress={create} style={styles.listRow}>
            <View style={[styles.listThumb, { backgroundColor: accent, alignItems: 'center', justifyContent: 'center' }]}>
              <Ionicons name="add" size={28} color={theme.colors.onAccent} />
            </View>
            <Text style={[styles.rowLabel, { color: text }]}>{t('sheet.newPlaylist')}</Text>
          </Tap>
          <ScrollView style={{ maxHeight: landscape ? bodyMax : winH * 0.45 }} bounces={false} showsVerticalScrollIndicator={false}>
            {lists.map((p) => {
              const has = playlistHas(p.id, track.id);
              return (
                <Tap
                  kind="row"
                  radius={12}
                  key={p.id}
                  onPress={() => {
                    close();
                    if (has) return toast(t('toast.already', { name: p.title }));
                    addToPlaylist(p.id, track);
                    toast(t('toast.added', { name: p.title }));
                  }}
                  style={styles.listRow}
                >
                  <Thumb uri={p.thumb} icon="musical-notes" size={48} colors={colors} />
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={1} style={{ color: text, fontSize: 16, fontWeight: '600' }}>{p.title}</Text>
                    <Text style={{ color: textSecondary, fontSize: 13, marginTop: 2 }}>{t('sheet.songsCount', { n: p.count })}</Text>
                  </View>
                  {has && <Ionicons name="checkmark-circle" size={24} color={accentText} />}
                </Tap>
              );
            })}
          </ScrollView>
        </>
      );
    }
    return <InputBody key={c.title} c={c} onDone={close} colors={colors} cancel={t('common.cancel')} />;
  };

  const header = content && headerOf(content);
  const titleBar = (title: string, back?: () => void) => (
    <View style={styles.titleBar}>
      {back ? (
        <Tap kind="button" radius={16} onPress={back} hitSlop={12} style={{ width: 32 }}>
          <Ionicons name="chevron-back" size={24} color={text} />
        </Tap>
      ) : (
        <View style={{ width: 32 }} />
      )}
      <Text numberOfLines={1} style={{ flex: 1, textAlign: 'center', color: text, fontSize: 17, fontWeight: '800' }}>{title}</Text>
      <View style={{ width: 32 }} />
    </View>
  );

  const sheetView = content ? (
        <View style={[StyleSheet.absoluteFill, { zIndex: 300 }]} pointerEvents={shown ? 'auto' : 'none'}>
          {/* dim behind the sheet: 45% black turned light themes a muddy grey (07/12) — light themes get a soft dim */}
          <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: !dark && isLightBg(theme.colors.bg) ? 'rgba(0,0,0,0.16)' : 'rgba(0,0,0,0.4)' }, backdropStyle]}>
            <Pressable style={{ flex: 1 }} onPress={close} />
          </Animated.View>
          <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.kav} pointerEvents="box-none">
            <Animated.View
              onLayout={(e) => onCardLayout(e.nativeEvent.layout.height)}
              style={[styles.card, { marginBottom: Math.max(8, insets.bottom - 26) }, landscape && { width: Math.min(winW - 32, 560), alignSelf: 'center', marginHorizontal: 0 }, cardStyle]}
            >
              {/* The glass panel (Liquid Glass on iOS 26+): opened in the player it's dark glass with white text; the sheet holds text so keep a readable tint */}
              {/* 11/12 (Tyson): every menu is a frosted panel now (was glass) */}
              <FrostFill radius={32} wash={0.72} dark={dark} />

              {/* Header: drag bar + the song / album being acted on. Swipe down here to close */}
              <GestureDetector gesture={drag}>
                <View collapsable={false}>
                  <View style={[styles.grab, { backgroundColor: textSecondary }]} />
                  {header ? (
                    <View style={[styles.header, { borderBottomColor: border }]}>
                      <Thumb uri={header.thumb} icon={header.icon} round={header.round} colors={colors} />
                      <View style={{ flex: 1 }}>
                        <Text numberOfLines={1} style={{ color: text, fontSize: 16, fontWeight: '800' }}>{header.title}</Text>
                        {!!header.subtitle && <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 14, marginTop: 2 }}>{header.subtitle}</Text>}
                      </View>
                    </View>
                  ) : content.kind === 'playlists' ? (
                    titleBar(t('sheet.addPlaylist'), () => setContent({ kind: 'song', track: content.track, extra: [] }))
                  ) : content.kind === 'input' ? (
                    titleBar(content.title)
                  ) : null}
                </View>
              </GestureDetector>

              <Animated.View key={content.kind} entering={FadeIn.duration(160)} style={{ paddingVertical: 6 }}>
                {landscape && content.kind !== 'playlists' ? (
                  <ScrollView style={{ maxHeight: bodyMax }} bounces={false} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                    {renderBody(content)}
                  </ScrollView>
                ) : (
                  renderBody(content)
                )}
              </Animated.View>
            </Animated.View>
          </KeyboardAvoidingView>
        </View>
  ) : null;

  return (
    <SheetContext.Provider value={ctx}>
      <SheetOpenContext.Provider value={!!content}>{children}</SheetOpenContext.Provider>

      {/* Small notice at the bottom of the screen. The view stays mounted (only its text and opacity change): mounting it in the
          same moment its native-driven fade-in starts could leave it at opacity 0 on Android, so toasts never showed */}
      <RNAnimated.View
        pointerEvents="none"
        style={[
          styles.toast,
          { bottom: insets.bottom + 96, opacity: toastA, transform: [{ translateY: toastA.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }] },
          !toastMsg && styles.toastIdle,
        ]}
      >
        <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '700' }}>{toastMsg ?? ''}</Text>
      </RNAnimated.View>

      {content &&
        (dark ? (
          // Opened in the player: the sheet lives in its own window (Modal) always on top. So the landscape player's two 3D-tilted pages
          // don't cover it, and they no longer need flattening (cover and lyrics stay put while the sheet is open)
          <Modal visible transparent animationType="none" statusBarTranslucent supportedOrientations={ORIENTATIONS} onRequestClose={close}>
            <GestureHandlerRootView style={{ flex: 1 }}>{sheetView}</GestureHandlerRootView>
          </Modal>
        ) : (
          sheetView
        ))}
    </SheetContext.Provider>
  );
}

const styles = StyleSheet.create({
  kav: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, justifyContent: 'flex-end' },
  card: { marginHorizontal: 8, borderRadius: 32, borderCurve: 'continuous', paddingBottom: 10, boxShadow: '0px 2px 4px rgba(0,0,0,0.35), 0px 14px 36px rgba(0,0,0,0.3)' },
  edge: { borderRadius: 32, borderWidth: StyleSheet.hairlineWidth },
  grab: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, opacity: 0.5, marginTop: 8, marginBottom: 10 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingBottom: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  titleBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingBottom: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 20, height: 56 },
  bento: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingHorizontal: 16, paddingTop: 6, paddingBottom: 8 },
  tile: { flexBasis: '46%', flexGrow: 1, height: 84, borderRadius: 20, borderCurve: 'continuous', padding: 14, justifyContent: 'space-between' },
  tileWide: { flexBasis: '100%' },
  tileLabel: { fontSize: 15, fontWeight: '700' },
  rowIcon: { width: 28, alignItems: 'center' },
  rowLabel: { flex: 1, fontSize: 17, fontWeight: '600' },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingVertical: 8 },
  listThumb: { width: 48, height: 48, borderRadius: 6 },
  input: { height: 50, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, fontSize: 17, fontWeight: '600' },
  btn: { flex: 1, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  toast: {
    position: 'absolute', alignSelf: 'center', zIndex: 400, paddingHorizontal: 18, paddingVertical: 12, borderRadius: 22,
    backgroundColor: 'rgba(30,30,30,0.92)',
  },
  // no message: nothing to show, and no padding box left on screen
  toastIdle: { paddingHorizontal: 0, paddingVertical: 0, backgroundColor: 'transparent' },
});


type Colors = ReturnType<typeof useTheme>['theme']['colors'];

function ChipsRow({ a, colors, onClose }: { a: SheetAction; colors: Colors; onClose: () => void }) {
  const chips = a.chips ?? [];
  const [sel, setSel] = useState(() => chips.findIndex((c) => c.on));
  return (
    <View style={{ paddingHorizontal: 20, paddingTop: 10, paddingBottom: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 }}>
        <Ionicons name={a.icon} size={18} color={a.on ? colors.accentText : colors.textSecondary} />
        <Text style={{ color: colors.textSecondary, fontSize: 13, fontWeight: '700' }}>{a.label}</Text>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {chips.map((c, i) => {
          const on = i === sel;
          return (
            <Tap
              kind="button"
              radius={16}
              haptic="select"
              key={c.label}
              onPress={() => {
                setSel(i);
                c.run();
                if (a.closeOnPick) onClose();
              }}
              style={[{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, backgroundColor: on ? colors.accent : popupFill(isLightBg(colors.bg)) }, matChip(on)]}
            >
              {isMat() && on && <Ionicons name="checkmark" size={14} color={colors.text} />}
              <Text style={{ color: on ? (isMat() ? colors.text : colors.onAccent) : colors.text, fontWeight: '700', fontSize: 13 }}>{c.label}</Text>
            </Tap>
          );
        })}
      </View>
    </View>
  );
}

function BentoTile({ a, colors, onClose, wide, dark }: { a: SheetAction; colors: Colors; onClose: () => void; wide: boolean; dark: boolean }) {
  const fill = popupFill(!dark && isLightBg(colors.bg)); // lighter than the frosted panel (11/12)
  if (a.chips) {
    return (
      <View style={[styles.tile, styles.tileWide, { backgroundColor: fill, paddingHorizontal: 0, paddingVertical: 4, height: undefined }]}>
        <ChipsRow a={a} colors={colors} onClose={onClose} />
      </View>
    );
  }
  const color = a.destructive ? DANGER : colors.text;
  return (
    <Tap
      kind="card"
      radius={20}
      haptic={a.destructive ? 'medium' : false}
      onPress={() => {
        if (a.busy) return;
        if (!a.keepOpen) onClose();
        a.run();
      }}
      accessibilityLabel={a.label}
      accessibilityState={{ selected: !!a.on }}
      style={[
        styles.tile,
        wide && styles.tileWide,
        { backgroundColor: a.destructive ? 'rgba(229,72,77,0.14)' : fill },
        a.on && { borderWidth: 1.5, borderColor: colors.accentText },
        wide && { flexDirection: 'row', alignItems: 'center', height: 60, gap: 12 },
      ]}
    >
      {a.busy ? (
        <ActivityIndicator color={colors.textSecondary} />
      ) : (
        <Ionicons name={a.icon} size={24} color={a.on ? colors.accentText : a.destructive ? DANGER : colors.text} />
      )}
      <Text numberOfLines={2} style={[styles.tileLabel, { color }, wide && { flex: 1 }]}>{a.label}</Text>
    </Tap>
  );
}
void ActionRow;

function ActionRow({ a, colors, onClose }: { a: SheetAction; colors: Colors; onClose: () => void }) {
  if (a.chips) return <ChipsRow a={a} colors={colors} onClose={onClose} />;
  const color = a.destructive ? DANGER : colors.text;
  return (
    <Tap
      kind="row"
      radius={12}
      haptic={a.destructive ? 'medium' : false}
      onPress={() => {
        if (a.busy) return;
        if (!a.keepOpen) onClose();
        a.run();
      }}
      style={styles.row}
    >
      <View style={styles.rowIcon}>
        {a.busy ? (
          <ActivityIndicator color={colors.textSecondary} />
        ) : (
          <Ionicons name={a.icon} size={26} color={a.on ? colors.accentText : a.destructive ? DANGER : colors.textSecondary} />
        )}
      </View>
      <Text numberOfLines={1} style={[styles.rowLabel, { color }]}>{a.label}</Text>
    </Tap>
  );
}

function Thumb({ uri, icon, round, size = 52, colors }: { uri?: string; icon?: IconName; round?: boolean; size?: number; colors: Colors }) {
  const box = { width: size, height: size, borderRadius: round ? size / 2 : 6, backgroundColor: colors.surface };
  return uri ? (
    <Image source={{ uri }} style={box} />
  ) : (
    <View style={[box, { alignItems: 'center', justifyContent: 'center' }]}>
      <Ionicons name={icon ?? 'musical-notes'} size={size * 0.42} color={colors.textSecondary} />
    </View>
  );
}

// Name field (new playlist, rename): inside the panel, the keyboard pushes the panel up
function InputBody({ c, onDone, colors, cancel }: { c: Extract<Content, { kind: 'input' }>; onDone: () => void; colors: Colors; cancel: string }) {
  const [v, setV] = useState(c.initial);
  const submit = () => {
    onDone();
    c.onSubmit(v);
  };
  return (
    <View style={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: 8 }}>
      <TextInput
        value={v}
        onChangeText={setV}
        autoFocus
        placeholder={c.placeholder}
        placeholderTextColor={colors.textSecondary}
        onSubmitEditing={submit}
        // a number pad with a return key type makes iOS add its own "Done" bar over the keyboard; the sheet
        // already has a Done button, so the number pad gets none (10/12)
        returnKeyType={c.numeric ? undefined : 'done'}
        keyboardType={c.numeric ? 'number-pad' : 'default'}
        selectionColor={colors.accent}
        style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.border }]}
      />
      <View style={{ flexDirection: 'row', gap: 12, marginTop: 16 }}>
        <Tap kind="button" radius={24} onPress={onDone} style={[styles.btn, { backgroundColor: colors.border }]}>
          <Text style={{ color: colors.text, fontSize: 16, fontWeight: '700' }}>{cancel}</Text>
        </Tap>
        <Tap kind="button" radius={24} onPress={submit} style={[styles.btn, { backgroundColor: colors.accent }]}>
          <Text style={{ color: colors.onAccent, fontSize: 16, fontWeight: '800' }}>{c.submit}</Text>
        </Tap>
      </View>
    </View>
  );
}
