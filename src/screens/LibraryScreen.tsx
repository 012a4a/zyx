import React, { useEffect, useMemo, useRef, useState } from 'react';
import { addMusicFiles } from '../data/downloads';
import { GlassScroll } from '../components/glass/scrollContext';
import { useActionSheet } from '../components/ActionSheet';
import { useOffline } from '../data/net';
import { isDownloaded, setOnlyDownloaded, useDownloads, useOnlyDownloaded } from '../data/downloads';
import { getLikedTracks, getPlaylistTracks } from '../data/db';
import { Alert, Image, PixelRatio, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../components/T';
import { holdPortrait, releasePortrait } from '../data/images';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../theme/ThemeProvider';
import { useT } from '../i18n';
import { useContentInsets } from '../components/FloatingDock';
import { LibraryLayout } from '../theme/types';
import { LibraryEntry, useLibrary } from '../data/library';
import { createPlaylist, dismissPublicSwitchNotice, getPlaylists } from '../data/db';
import { SmartImage } from '../components/Cover';
import { useNav } from '../nav/Nav';
import { ensureCoverTone, ImageSlot, PickedImage, pickProfileImage, removeProfileImage, saveCroppedCover, updateProfile, useProfile } from '../data/profile';
import { CoverCropper } from '../components/CoverCropper';
import { ProfileEditSheet } from '../components/ProfileEditSheet';
import { sheet } from '../components/useSongMenu';
import { useFrame } from '../components/layout';
import { Reorderable } from '../components/Reorderable';
import { ReorderableScrollView } from '../components/ReorderableScrollView';
import Animated, { FadeInDown, FadeOut, useReducedMotion, useSharedValue } from 'react-native-reanimated';
import { useRotateEnter } from '../components/rotateEnter';
import { useDockCollapse } from '../components/dockCollapse';
import { useRenderProbe } from '../components/JankMonitor';
import { GlassFill, glassShadow, solidShadow, squareRadius } from '../components/Glass';
import { FrostFill } from '../components/kit/FrostFill';
import { Tap } from '../components/Tap';
import { useDisplayFont } from '../theme/fonts';
import { POP_ACCENTS, popMode, popRow, popThumb } from '../theme/pop';
import { PopButton, PopCard, PopInput } from '../components/PopKit';
import { ProfileHeroCard } from '../components/kit/ProfileHeroCard';
import { getHoursThisMonth, useDbVersion } from '../data/db';
import { CLUSTER_H } from '../components/TopCluster';
import { HEADER_GAP, HEADER_H, TabHeader } from '../components/TabHeader';

const H_PAD = 16;
const NEW_ID = '__new_playlist';
const NEW_ITEM = { id: NEW_ID, key: NEW_ID, kind: 'playlist', title: '' } as unknown as LibraryEntry & { id: string };
const COVER_H = 520; // height of the cover area: covers the page top then fades down into the list

// "#RRGGBB" color with added transparency (0..1)
const withAlpha = (hex: string, a: number) => hex.slice(0, 7) + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, '0');
// Perceived brightness of a "#RRGGBB" color (0 = black, 1 = white)
const lum = (hex: string) => {
  const n = parseInt(hex.slice(1, 7), 16);
  return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
};

const LAYOUT_ORDER: LibraryLayout[] = ['list', 'columns', 'covers2', 'covers3'];
const LAYOUT_ICON: Record<LibraryLayout, keyof typeof Ionicons.glyphMap> = {
  list: 'list',
  columns: 'grid-outline',
  covers2: 'albums-outline',
  covers3: 'apps-outline',
};

type Filter = 'all' | 'playlist' | 'album' | 'artist'; // Seas: the social 'profile' section is gone
type Item = LibraryEntry & { id: string }; // Reorderable needs an id field: use the item's key
type Sort = 'recents' | 'alpha';
type ViewMode = 'custom' | 'az' | 'album' | 'artist';
const VIEW_ORDER: ViewMode[] = ['custom', 'az', 'album', 'artist'];
const VIEW_ICON: Record<Exclude<ViewMode, 'az'>, keyof typeof Ionicons.glyphMap> = { custom: 'reorder-four-outline', album: 'disc-outline', artist: 'mic-outline' };

// A library item's image: the real image if any; Liked Songs is a purple tile with a heart; artists get a round photo
// Pop folder tab colour: picked from the Pop accents by the item's id, so a playlist keeps its colour
const FOLDER_COLORS = [POP_ACCENTS.lilac, POP_ACCENTS.mint, POP_ACCENTS.coral, POP_ACCENTS.yellow, POP_ACCENTS.sky, POP_ACCENTS.pink];
function folderColor(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return FOLDER_COLORS[Math.abs(h) % FOLDER_COLORS.length];
}

function CoverBox({ item, size, radius }: { item: LibraryEntry; size: number; radius: number }) {
  const { theme } = useTheme();
  const r = item.kind === 'artist' ? size / 2 : radius;
  if (item.thumb) {
    return (
      <SmartImage
        url={item.thumb}
        size={Math.round(size * PixelRatio.get())}
        style={[{ width: size, height: size, borderRadius: r, backgroundColor: theme.colors.surface }, popThumb(r)]}
      />
    );
  }
  const liked = item.kind === 'liked';
  const icon: keyof typeof Ionicons.glyphMap = liked ? 'heart' : item.kind === 'album' ? 'disc' : item.kind === 'artist' ? 'person' : 'musical-notes';
  return (
    <View style={[{ width: size, height: size, borderRadius: r, backgroundColor: liked ? '#5B3CC4' : theme.colors.surface, alignItems: 'center', justifyContent: 'center' }, popThumb(r)]}>
      <Ionicons name={icon} size={Math.max(16, size * 0.38)} color={liked ? 'rgba(255,255,255,0.85)' : theme.colors.textSecondary} />
    </View>
  );
}

// Sideways: width of the fixed profile column on the left (10/12)
const LAND_LEFT = (w: number) => Math.round(Math.min(290, Math.max(240, w * 0.33)));

export function LibraryScreen() {
  const df = useDisplayFont();
  const pop = useTheme().theme.style === 'pop';
  const { theme, landscape, setLibraryLayout, setLibraryOrder } = useTheme();
  const t = useT();
  const profile = useProfile();
  // End of the cover strip: color background blends into the background color, image/video background fades out fully to show the shared background
  const [cropImg, setCropImg] = useState<PickedImage | null>(null); // cover image waiting to be cropped
  const [editOpen, setEditOpen] = useState(false); // name / hashtag edit popup
  const cropping = useRef(false);
  // Closing the cover crop screen: re-enable auto-rotate
  useEffect(() => {
    if (cropImg) return;
    if (cropping.current) {
      cropping.current = false;
      releasePortrait();
    }
  }, [cropImg]);

  // Tapping the avatar / change cover button: pick a photo, take a photo, or remove
  const editImage = (slot: ImageSlot) => {
    // iOS: wait for the menu to fully close before opening the photo picker, opening right away is often blocked by the system
    // Lock portrait while picking / cropping (the crop screen is cut off in landscape), then re-enable auto-rotate
    const run = (source: 'library' | 'camera') =>
      new Promise((ok) => setTimeout(ok, Platform.OS === 'ios' ? 350 : 0)).then(() => holdPortrait()).then(() => pickProfileImage(slot, source, (img) => { cropping.current = !!img; setCropImg(img); })).then((r) => {
        if (!cropping.current) releasePortrait();
        if (r === 'denied') Alert.alert(t('profile.takePhoto'), t('profile.cameraDenied'));
        else if (r === 'failed') Alert.alert(t(slot === 'avatar' ? 'profile.avatar' : 'profile.cover'), t('profile.failed'));
      });
    sheet(t, t(slot === 'avatar' ? 'profile.avatar' : 'profile.cover'), undefined, [
      { label: t('profile.fromLibrary'), run: () => run('library') },
      { label: t('profile.takePhoto'), run: () => run('camera') },
      ...(profile[slot] ? [{ label: t('profile.remove'), destructive: true, run: () => removeProfileImage(slot) }] : []),
    ]);
  };
  const pad = useContentInsets();
  const { width, height } = useFrame();
  const scrollY = useSharedValue(0); // so the cover stretches when overscrolling past the top
  useDockCollapse(scrollY); // Apple Music dock: scroll down collapses it

  const [filter, setFilter] = useState<Filter>('playlist'); // opening Library: Playlists by default (chip lit)
  const [sort, setSort] = useState<Sort>('recents');
  const library = useLibrary();
  const { push } = useNav();
  const actions = useActionSheet();
  const libDbv = useDbVersion();
  const hoursMonth = useMemo(() => getHoursThisMonth(), [libDbv]);
  // Your own music files (MP3, M4A, FLAC, WAV...) from the Files app: copied into Seas and played offline
  const addFiles = async () => {
    try {
      const r = await addMusicFiles();
      if (r === 'cancelled') return;
      actions.toast(r.added.length ? t('myFiles.added', { n: r.added.length }) + (r.failed ? ' · ' + t('myFiles.failed', { n: r.failed }) : '') : t('myFiles.failed', { n: r.failed }));
    } catch (e) {
      actions.toast(t('myFiles.failed', { n: 1 }));
    }
  };
  const [publicNote, setPublicNote] = useState(0); // Seas: no public playlists, so no notice about them
  const [query, setQuery] = useState('');

  const layout = theme.library.layout;
  // sideways: the grid lives in the right column, beside the fixed profile column (10/12)
  const innerW = (landscape ? width - LAND_LEFT(width) : width) - H_PAD * 2;
  const { text, textSecondary, accent } = theme.colors;

  // Text color on the cover: follows the image brightness (dark image → white text, light image → dark text).
  // No cover yet: use the theme text color like everywhere else.
  useEffect(() => {
    ensureCoverTone();
  }, [profile.cover]);
  const hasCover = !!profile.cover;
  const lightCover = hasCover && profile.coverTone === 'light';
  // Use exactly two theme colors: the light one and the dark one (the palette's text and background, whichever is brighter is "light").
  // Dark cover → the theme's light color for text; light cover → the theme's dark color
  const [themeLight, themeDark] = lum(theme.colors.text) > lum(theme.colors.bg) ? [theme.colors.text, theme.colors.bg] : [theme.colors.bg, theme.colors.text];
  const onCover = lightCover ? themeDark : themeLight; // text color on the image
  const underCover = lightCover ? themeLight : themeDark; // light tint over the image and text shadow
  const hero = !hasCover
    ? { text, sub: textSecondary, shadow: 'transparent' }
    : { text: onCover, sub: withAlpha(onCover, 0.75), shadow: withAlpha(underCover, 0.5) };
  const heroShadow = hasCover ? { textShadowColor: hero.shadow, textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 6 } : null;

  // Apply the user's custom order. New items (not in the order yet: just saved, just created) go to the top
  const ordered = useMemo<Item[]>(() => {
    const order = theme.library.order;
    const pos = new Map(order.map((id, i) => [id, i] as const));
    return library
      .map((it, i) => ({ it: { ...it, id: it.key }, rank: pos.get(it.key) ?? i - library.length }))
      .sort((a, b) => a.rank - b.rank)
      .map((x) => x.it);
  }, [theme.library.order, library]);

  const matches = (i: Item) =>
    filter === 'all' ||
    (filter === 'playlist' ? i.kind === 'liked' || i.kind === 'local' || i.kind === 'playlist' : i.kind === filter);

  // Each item's subtitle: type + song count / creator
  const subtitleOf = (i: Item) => {
    if (i.kind === 'liked' || i.kind === 'local') return `${t('kind.playlist')} • ${t('col.songs', { n: Number(i.subtitle) || 0 })}`;
    if (i.kind === 'artist') return t('kind.artist');
    const kind = t(i.kind === 'album' ? 'kind.album' : 'kind.playlist');
    return i.subtitle && !i.subtitle.startsWith(kind) ? `${kind} • ${i.subtitle}` : i.subtitle || kind;
  };
  const titleOf = (i: Item) => (i.kind === 'liked' ? t('lib.liked') : i.title);

  const open = (i: Item) => {
    if (i.kind === 'liked') push({ type: 'collection', source: 'liked', kind: 'playlist', id: 'liked', title: t('home.liked') });
    else if (i.kind === 'local') push({ type: 'collection', source: 'local', kind: 'playlist', id: i.id.replace(/^local:/, ''), title: i.title, thumb: i.thumb });
    else if (i.kind === 'artist') push({ type: 'artist', id: i.id.replace(/^artist:/, ''), name: i.title, thumb: i.thumb });
    else push({ type: 'collection', source: 'yt', kind: i.kind, id: i.id.replace(/^(album|playlist):/, ''), title: i.title, thumb: i.thumb });
  };

  const newPlaylist = () => {
    const name = t('home.newPlaylistName', { n: getPlaylists().length + 1 });
    const id = createPlaylist(name);
    push({ type: 'collection', source: 'local', kind: 'playlist', id, title: name });
  };

  // "Downloaded" button: only keep Liked Songs / my playlists with at least one downloaded song
  // (saved YouTube albums / playlists and artists have no songs on the device, so they're hidden)
  // Offline: automatically show only downloaded songs (without changing the saved "Downloaded" choice)
  const offlineNow = useOffline();
  const onlyDl = useOnlyDownloaded() || offlineNow;
  const enter = useRotateEnter();
  useRenderProbe('Library', { theme, landscape, t, profile, pad, width, height, library, push, onlyDl });
  useDownloads(); // redraw when a download finishes / a song is deleted, list filtered by the new state
  const hasDownloads = (i: Item) => {
    if (i.kind === 'liked') return getLikedTracks().some((x) => isDownloaded(x.id));
    if (i.kind === 'local') return getPlaylistTracks(i.id.replace(/^local:/, '')).some((x) => isDownloaded(x.id));
    return false;
  };
  const baseItems = useMemo(() => {
    let list = ordered.filter(matches);
    const q = query.trim().toLowerCase();
    if (q) list = list.filter((i) => titleOf(i).toLowerCase().includes(q));
    if (sort === 'alpha') list = [...list].sort((a, b) => titleOf(a).localeCompare(titleOf(b)));
    return list;
  }, [ordered, filter, query, sort, t]); // eslint-disable-line react-hooks/exhaustive-deps
  const items = onlyDl ? baseItems.filter(hasDownloads) : baseItems;

  // Only allow drag reordering when viewing the full list in my order
  const reorderable = (filter === 'all' || filter === 'playlist') && query.trim() === '' && sort === 'recents' && !onlyDl;

  // Changing the layout builds the list again (each cell is measured anew), so for a moment it has no height and the
  // scroll view snapped back to the top (05/12). Hold the old height until the new list has measured itself
  const listH = useRef(0);
  const [holdH, setHoldH] = useState(0);
  useEffect(() => {
    if (!holdH) return;
    const id = setTimeout(() => setHoldH(0), 600);
    return () => clearTimeout(id);
  }, [holdH]);

  const cycleLayout = () => {
    setHoldH(listH.current);
    const next = LAYOUT_ORDER[(LAYOUT_ORDER.indexOf(layout) + 1) % LAYOUT_ORDER.length];
    setLibraryLayout(next);
  };

  // Reordering while filtered (e.g. Playlists only): put the shown items back into their own slots
  // in the overall order, hidden items (albums, artists) keep their old slots
  const reorderSubset = (raw: string[]) => {
    const ids = raw.filter((x) => x !== NEW_ID); // the New playlist tile is not part of the order
    const full = ordered.map((x) => x.id);
    const shown = new Set(ids);
    let k = 0;
    setLibraryOrder(full.map((id) => (shown.has(id) ? ids[k++] : id)));
  };
  const toggleFilter = (f: Exclude<Filter, 'all'>) => setFilter((cur) => (cur === f ? 'all' : f));
  // 11/12 (Tyson): the list's view is one round button between "downloaded only" and the layout button. Each tap moves
  // on: your own order (top to bottom) → A–Z → albums → artists → back. The button keeps its size, only its icon changes
  const viewMode: ViewMode = filter === 'album' ? 'album' : filter === 'artist' ? 'artist' : sort === 'alpha' ? 'az' : 'custom';
  const cycleView = () => {
    const next = VIEW_ORDER[(VIEW_ORDER.indexOf(viewMode) + 1) % VIEW_ORDER.length];
    setHoldH(listH.current);
    setFilter(next === 'album' ? 'album' : next === 'artist' ? 'artist' : 'playlist');
    setSort(next === 'az' ? 'alpha' : 'recents');
  };
  const viewLabel = { custom: t('lib.customOrder'), az: t('lib.az'), album: t('lib.albums'), artist: t('lib.artists') }[viewMode];
  const viewIcon = (color: string) =>
    viewMode === 'az' ? (
      <Text style={{ color, fontSize: 13, fontWeight: '800', letterSpacing: -0.3 }}>A–Z</Text>
    ) : (
      <Ionicons name={VIEW_ICON[viewMode]} size={22} color={color} />
    );
  const openAddMenu = () =>
    actions.openActions({ title: t('lib.addTitle'), icon: 'add' }, [
      { label: t('lib.create'), icon: 'add-circle-outline', run: newPlaylist },
      { label: t('myFiles.add'), icon: 'musical-notes-outline', run: () => void setTimeout(addFiles, 250) },
      { label: t('import.title'), icon: 'download-outline', run: () => push({ type: 'import' }) },
    ]);
  const addRow = (
    <View style={{ paddingHorizontal: H_PAD, marginTop: 14 }}>
      <PopButton height={52} style={{ width: '100%' }} accessibilityLabel={t('lib.addTitle')} onPress={openAddMenu} icon={<Ionicons name="add" size={24} color={text} />} label={t('lib.create')} />
    </View>
  );

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const filterBtn = (label: string, on: boolean, onPress: () => void) => (
    <View key={label} style={{ flex: 1, minWidth: 0 }}>
      <PopButton height={44} fill={on ? (pop ? POP_ACCENTS.yellow : accent) : undefined} accessibilityLabel={label} onPress={onPress} style={{ width: '100%', paddingHorizontal: 4 }}>
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={{ color: on && pop ? '#111111' : on ? theme.colors.onAccent : text, fontSize: 13.5, fontWeight: '800' }}>
          {label}
        </Text>
      </PopButton>
    </View>
  );

  // ----- View styles -----
  const reducedMotion = useReducedMotion();
  // the New playlist tile ends the cover grids (direction A); list layouts keep the button under the list
  // every Default layout ends with the New playlist cell (07/12: the full-width button under the list didn't fit A)
  const withNewTile = !pop && !query.trim() && !onlyDl;
  const shortSubOf = (i: Item) =>
    i.kind === 'liked' || i.kind === 'local' ? t('col.songs', { n: Number(i.subtitle) || 0 }) : i.kind === 'artist' ? t('kind.artist') : subtitleOf(i);
  const renderItems = () => {
    if (items.length === 0) {
      return <Text style={{ color: textSecondary, marginTop: 24 }}>{t(library.length <= 1 && filter === 'all' && !query.trim() ? 'lib.empty' : 'lib.noResults')}</Text>;
    }
    // Quick tap: open the item. Long press: lift to drag-reorder (empty onLongPress so releasing after a drag doesn't count as a tap)
    const tap = (it: Item, node: React.ReactNode, kind: 'card' | 'row' = 'card') => (
      <Tap kind={kind} radius={12} onPress={() => open(it)} onLongPress={() => {}} delayLongPress={300}>
        {node}
      </Tap>
    );

    // Grid description for Reorderable (columns = 1 is the list view)
    let grid: { columns: number; cellWidth: number; gapX: number; gapY: number };
    let renderItem: (it: Item) => React.ReactNode;

    const dashed = { borderWidth: 1.5, borderStyle: 'dashed' as const, borderColor: theme.colors.textSecondary + '66', alignItems: 'center' as const, justifyContent: 'center' as const };
    if (layout === 'list') {
      grid = { columns: 1, cellWidth: innerW, gapX: 0, gapY: 4 };
      renderItem = (it) =>
        it.id === NEW_ID ? (
          <Tap kind="row" radius={12} onPress={openAddMenu} accessibilityLabel={t('lib.addTitle')}>
            <View style={styles.listRow}>
              <View style={[{ width: 56, height: 56, borderRadius: 12 }, dashed]}>
                <Ionicons name="add" size={24} color={text} />
              </View>
              <View style={{ flex: 1 }}>
                <Text numberOfLines={1} style={{ color: text, fontSize: 16, fontWeight: '600' }}>{t('lib.newPlaylist')}</Text>
                <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 13, marginTop: 2 }}>{t('lib.newPlaylistSub')}</Text>
              </View>
            </View>
          </Tap>
        ) : tap(
          it,
          <View style={[styles.listRow, popRow()]}>
            <CoverBox item={it} size={pop ? 50 : 56} radius={pop ? 9 : 4} />
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ color: text, fontSize: 16, fontWeight: '600' }}>{titleOf(it)}</Text>
              <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 13, marginTop: 2 }}>{subtitleOf(it)}</Text>
            </View>
          </View>,
          'row'
        );
    } else if (layout === 'columns') {
      const cols = Math.max(2, Math.floor(innerW / 220));
      const w = (innerW - 8 * (cols - 1)) / cols;
      grid = { columns: cols, cellWidth: w, gapX: 8, gapY: 8 };
      // Glass cells on the Default style too (07/12: the flat cells looked unfinished over a photo background).
      // 11/12: flat frost (no live blur). Every cell is mounted and moves with the scroll, so each one was a live blur
      // redrawn every frame (suspected cause: Library was the last page dropping to 60 fps on a 16 Pro Max)
      renderItem = (it) =>
        it.id === NEW_ID ? (
          <Tap kind="card" radius={14} onPress={openAddMenu} accessibilityLabel={t('lib.addTitle')}>
            <View style={styles.chipRow}>
              <FrostFill radius={14} flat />
              <View style={[{ width: 48, height: 48, borderRadius: 9 }, dashed]}>
                <Ionicons name="add" size={22} color={text} />
              </View>
              <Text numberOfLines={2} style={{ color: text, flex: 1, marginHorizontal: 10, fontSize: 13, fontWeight: '700' }}>{t('lib.newPlaylist')}</Text>
            </View>
          </Tap>
        ) : tap(
          it,
          <View style={styles.chipRow}>
            <FrostFill radius={14} flat />
            <CoverBox item={it} size={48} radius={9} />
            <Text numberOfLines={2} style={{ color: text, flex: 1, marginHorizontal: 10, fontSize: 13, fontWeight: '600' }}>
              {titleOf(it)}
            </Text>
          </View>
        );
    } else if (pop) {
      // Pop (approved cards mockup 27/11): playlists as folder cards — a coloured tab on top, the cover in the corner,
      // the count top-right and the name at the bottom. Covers 3 just makes the folders smaller
      const base = layout === 'covers2' ? 2 : 3;
      const cols = Math.max(base, Math.floor(innerW / (layout === 'covers2' ? 200 : 140)));
      const gapX = 12;
      const w = (innerW - gapX * (cols - 1)) / cols;
      const small = cols >= 3;
      grid = { columns: cols, cellWidth: w, gapX, gapY: 16 };
      renderItem = (it) =>
        tap(
          it,
          <View style={{ paddingTop: 12 }}>
            <View style={[styles.folderTab, { backgroundColor: folderColor(it.id), borderColor: theme.colors.border, borderWidth: Math.min(popMode.line, 2.5) }]} />
            <View style={[styles.folderCard, { minHeight: small ? 104 : 124, padding: small ? 8 : 10 }, glassShadow(1)]}>
              <GlassFill radius={14} solid={0.5} slab />
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <CoverBox item={it} size={small ? 38 : 46} radius={9} />
                {!small && (
                  <Text numberOfLines={2} style={{ color: textSecondary, fontSize: 12, fontWeight: '700', textAlign: 'right', flexShrink: 1, marginLeft: 6 }}>
                    {subtitleOf(it)}
                  </Text>
                )}
              </View>
              <Text numberOfLines={2} style={{ color: text, fontSize: small ? 13 : 14.5, fontWeight: '800', marginTop: 10 }}>
                {titleOf(it)}
              </Text>
            </View>
          </View>
        );
    } else {
      const base = layout === 'covers2' ? 2 : 3;
      const targetW = layout === 'covers2' ? 200 : 140;
      const cols = Math.max(base, Math.floor(innerW / targetW));
      const gap = 14;
      const w = (innerW - gap * (cols - 1)) / cols;
      grid = { columns: cols, cellWidth: w, gapX: gap, gapY: gap };
      // direction A (07/12): big covers, no frame or shadow, name + count under; the last cell is "New playlist".
      // Cells come in one after another when the grid is built (Reduce Motion: they just appear)
      renderItem = (it) => {
        const k = it.id === NEW_ID ? Math.min(items.length, 7) : items.indexOf(it);
        const enterAnim = !reducedMotion && k >= 0 && k < 8 ? FadeInDown.delay(k * 40).duration(260) : undefined;
        if (it.id === NEW_ID) {
          return (
            <Animated.View entering={enterAnim}>
              <Tap kind="card" radius={16} onPress={openAddMenu} accessibilityLabel={t('lib.addTitle')}>
                <View style={[styles.newTile, { width: w, height: w, borderColor: theme.colors.textSecondary + '66' }]}>
                  <Ionicons name="add" size={30} color={text} />
                </View>
                <Text numberOfLines={1} style={[styles.gridTitle, { color: text }]}>{t('lib.newPlaylist')}</Text>
                <Text numberOfLines={1} style={[styles.gridSub, { color: textSecondary }]}>{t('lib.newPlaylistSub')}</Text>
              </Tap>
            </Animated.View>
          );
        }
        const align = it.kind === 'artist' ? ('center' as const) : ('left' as const);
        return (
          <Animated.View entering={enterAnim}>
            {tap(
              it,
              <View>
                <CoverBox item={it} size={w} radius={16} />
                <Text numberOfLines={1} style={[styles.gridTitle, { color: text, textAlign: align }]}>{titleOf(it)}</Text>
                <Text numberOfLines={1} style={[styles.gridSub, { color: textSecondary, textAlign: align }]}>{shortSubOf(it)}</Text>
              </View>
            )}
          </Animated.View>
        );
      };
    }

    return (
      <View style={{ minHeight: holdH || undefined }} onLayout={(e) => (listH.current = e.nativeEvent.layout.height)}>
      <Reorderable
        // Changing the view style or width rebuilds it to measure cell heights from scratch
        key={`${layout}:${Math.round(grid.cellWidth)}`}
        data={withNewTile ? [...items, NEW_ITEM] : items}
        enabled={reorderable}
        columns={grid.columns}
        cellWidth={grid.cellWidth}
        gapX={grid.gapX}
        gapY={grid.gapY}
        renderItem={renderItem}
        onReorder={reorderSubset}
      />
      </View>
    );
  };

  const listControls = (
    <>
        {/* Bento toolbar (04/12): row 1 = search (3) + add (1), row 2 = sort (2) + downloaded only (1) + layout (1).
            Cells are sized with flex, never fixed widths, so nothing runs past the right edge at any phone width */}
        <View style={{ paddingHorizontal: H_PAD, marginTop: pop ? 16 : 12, gap: 12 }}>
          <View style={{ flexDirection: 'row', gap: pop ? 12 : 6, alignItems: 'center' }}>
            {pop ? (
              <>
            <View style={{ flex: 1, minWidth: 0, justifyContent: 'center' }}>
              <PopInput
                value={query}
                onChangeText={setQuery}
                height={48}
                placeholder={t('lib.searchPlaceholder')}
                placeholderTextColor={textSecondary}
                returnKeyType="search"
                autoCorrect={false}
                style={{ paddingLeft: 42, paddingRight: query ? 44 : 14 }}
              />
              <View pointerEvents="none" style={{ position: 'absolute', left: 14, top: 0, bottom: 0, justifyContent: 'center' }}>
                <Ionicons name="search" size={19} color={textSecondary} />
              </View>
              {query.length > 0 && (
                <View style={{ position: 'absolute', right: 8, top: 0, bottom: 0, justifyContent: 'center' }}>
                  <PopButton square height={32} accessibilityLabel="clear" onPress={() => setQuery('')} icon={<Ionicons name="close" size={18} color={text} />} />
                </View>
              )}
            </View>
            {/* 07/12: search + "downloaded only" + layout on one row. Live left (it is on the dock), sort moved into the
                filter menu of the top-right capsule, "+" moved under the list */}
            <PopButton
              height={48}
              square
              fill={onlyDl ? POP_ACCENTS.lime : undefined}
              accessibilityLabel={t('lib.onlyDownloaded')}
              onPress={() => setOnlyDownloaded(!onlyDl)}
              icon={<Ionicons name={onlyDl ? 'arrow-down-circle' : 'arrow-down-circle-outline'} size={23} color={onlyDl && popMode.on ? '#111111' : text} />}
            />
            <PopButton height={48} square onPress={cycleView} accessibilityLabel={viewLabel} icon={viewIcon(text)} />
            <PopButton height={48} square onPress={cycleLayout} accessibilityLabel="layout" icon={<Ionicons name={LAYOUT_ICON[layout]} size={21} color={text} />} />
              </>
            ) : (
              <>
                {/* glass search field + two round glass buttons (07/12: flat ones disappeared over photo backgrounds) */}
                {/* 11/12 (Tyson): search field and the three round buttons are a light frost (were glass) */}
                <View style={styles.flatField}>
                  <FrostFill radius={21} sunk />
                  <Ionicons name="search" size={17} color={textSecondary} />
                  <TextInput
                    value={query}
                    onChangeText={setQuery}
                    placeholder={t('lib.searchPlaceholder')}
                    placeholderTextColor={textSecondary}
                    returnKeyType="search"
                    autoCorrect={false}
                    style={{ flex: 1, color: text, fontSize: 15, paddingVertical: 0 }}
                  />
                  {query.length > 0 && (
                    <Tap kind="button" radius={12} onPress={() => setQuery('')} hitSlop={8} accessibilityLabel="clear">
                      <Ionicons name="close-circle" size={18} color={textSecondary} />
                    </Tap>
                  )}
                </View>
                <Tap kind="button" radius={22} onPress={() => setOnlyDownloaded(!onlyDl)} accessibilityLabel={t('lib.onlyDownloaded')} accessibilityState={{ selected: onlyDl }} style={styles.iconBtn}>
                  <FrostFill radius={22} />
                  <Ionicons name={onlyDl ? 'arrow-down-circle' : 'arrow-down-circle-outline'} size={25} color={onlyDl ? theme.colors.accentText : text} />
                </Tap>
                <Tap kind="button" radius={22} haptic="select" onPress={cycleView} accessibilityLabel={viewLabel} style={styles.iconBtn}>
                  <FrostFill radius={22} />
                  {viewIcon(text)}
                </Tap>
                <Tap kind="button" radius={22} onPress={cycleLayout} accessibilityLabel="layout" style={styles.iconBtn}>
                  <FrostFill radius={22} />
                  <Ionicons name={LAYOUT_ICON[layout]} size={22} color={text} />
                </Tap>
              </>
            )}
          </View>
        </View>
        {/* One-time note: playlists became public by default (04/12) */}
        {publicNote > 0 && (
          <Animated.View entering={FadeInDown.duration(220)} exiting={FadeOut.duration(150)} style={{ paddingHorizontal: H_PAD, marginTop: 12 }}>
            <PopCard radius={18} fill={POP_ACCENTS.sky} innerStyle={{ padding: 12, gap: 8 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Ionicons name="earth" size={18} color={popMode.on ? '#111111' : text} />
                <Text style={{ flex: 1, color: popMode.on ? '#111111' : text, fontSize: 14.5, fontWeight: '900' }}>{t('lib.publicNote.title')}</Text>
              </View>
              <Text style={{ color: popMode.on ? '#222222' : textSecondary, fontSize: 13, lineHeight: 18 }}>{t('lib.publicNote.body', { n: publicNote })}</Text>
              <PopButton
                height={38}
                label={t('lib.publicNote.ok')}
                style={{ alignSelf: 'flex-end' }}
                onPress={() => {
                  dismissPublicSwitchNotice();
                  setPublicNote(0);
                }}
              />
            </PopCard>
          </Animated.View>
        )}

    </>
  );
  const overlays = (
    <>
      {cropImg && (
        <CoverCropper
          uri={cropImg.uri}
          imageWidth={cropImg.width}
          imageHeight={cropImg.height}
          aspect={Math.min(width, height) / COVER_H}
          onCancel={() => setCropImg(null)}
          onDone={async (rect) => {
            const r = await saveCroppedCover(cropImg, rect);
            setCropImg(null);
            if (r === 'failed') Alert.alert(t('profile.cover'), t('profile.failed'));
          }}
        />
      )}
      <ProfileEditSheet
        visible={editOpen}
        name={profile.name}
        tag={profile.tag}
        onClose={() => setEditOpen(false)}
        onSave={async (name, tag) => {
          updateProfile({ name, tag });
          setEditOpen(false);
        }}
      />
    </>
  );

  // ================= Pop profile header (27/11) =================
  // Pop is flat, so the cover doesn't fade into the page: it sits in an outlined card with a hard shadow,
  // the avatar overlaps its bottom-left corner, and the name is set in the title font on the page colour
  const popBtn = [styles.popBtn, { borderRadius: squareRadius(36), backgroundColor: theme.colors.surface, borderColor: theme.colors.border, borderWidth: Math.min(popMode.line, 2.5) }, solidShadow(0.6)];
  const popHero = (
    <View style={{ paddingTop: pad.top + 10, paddingHorizontal: H_PAD }}>
      <View style={[styles.popCover, solidShadow(1), { backgroundColor: profile.wallColor, borderColor: theme.colors.border, borderWidth: popMode.line }]}>
        <View style={[StyleSheet.absoluteFill, { borderRadius: 18, overflow: 'hidden' }]}>
          {!!profile.cover && <Image source={{ uri: profile.cover }} resizeMode="cover" style={StyleSheet.absoluteFill} />}
        </View>
        <Tap kind="button" radius={squareRadius(36)} shadow="self" onPress={() => editImage('cover')} hitSlop={8} style={[popBtn, { position: 'absolute', top: 10, right: 10 }]}>
          <Ionicons name="camera-outline" size={18} color={theme.colors.text} />
        </Tap>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 14, marginTop: -46, paddingLeft: 14 }}>
        <Tap
          kind="button"
          radius={14}
          shadow="self"
          onPress={() => editImage('avatar')}
          style={[styles.avatar, solidShadow(1), { width: 96, height: 96, overflow: 'visible', backgroundColor: profile.avatarColor, borderColor: theme.colors.border, borderWidth: popMode.line }]}
        >
          <View style={[StyleSheet.absoluteFill, { borderRadius: 12, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }]}>
            {profile.avatar ? (
              <Image source={{ uri: profile.avatar }} resizeMode="cover" style={StyleSheet.absoluteFill} />
            ) : (
              <Ionicons name="person" size={46} color="rgba(255,255,255,0.85)" />
            )}
          </View>
        </Tap>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, paddingBottom: 4 }}>
          <View style={{ flex: 1 }} />
          <Tap kind="button" radius={squareRadius(36)} shadow="self" onPress={() => setEditOpen(true)} hitSlop={8} style={popBtn}>
            <Ionicons name="pencil-outline" size={18} color={theme.colors.text} />
          </Tap>
        </View>
      </View>
      <Text numberOfLines={1} style={[{ color: theme.colors.text, fontSize: 30, fontWeight: '800', marginTop: 14 }, df]}>
        {profile.name}
        <Text style={{ color: theme.colors.textSecondary, fontSize: 20 }}> #{profile.tag}</Text>
      </Text>
    </View>
  );

  void popHero;
  void filterBtn;
  void toggleFilter;
  void underCover;
  void heroShadow;
  // ================= Landscape =================
  // Left: profile card (cover as background, frosted glass over it) with avatar, name, #tag; below it the sections
  // (Profile, Playlists, Albums, Artists) stacked vertically. Right: the selected section's content. Each side scrolls on its own
  if (landscape) {
    // 10/12 (approved sideways mock): left = the same profile card as upright + the Profile / Playlists switch, in a
    // fixed column with a hairline; right = search row + the grid, each side scrolling on its own
    return (
      <View style={{ flex: 1, flexDirection: 'row' }}>
        <ScrollView
          style={{ width: LAND_LEFT(width), flexGrow: 0, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: theme.colors.border }}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingTop: pad.top + 4 + CLUSTER_H + 8, paddingBottom: pad.bottom + pad.endPadding, paddingHorizontal: H_PAD }}
        >
          <Animated.View entering={enter(0, 'left')}>
            <ProfileHeroCard
              bare
              cover={profile.cover}
              wall={profile.wallColor}
              avatar={profile.avatar}
              avatarColor={profile.avatarColor}
              name={profile.name}
              tag={profile.tag}
              stats={[]}
              sub={t('profile.hoursMonthLine', { n: String(hoursMonth) })}
              rounds={[]}
              compact
            />
          </Animated.View>
        </ScrollView>
        <Animated.View entering={enter(1, 'right')} style={{ flex: 1 }}>
          <ReorderableScrollView bounces contentContainerStyle={{ paddingTop: pad.top + 4 + CLUSTER_H + 8, paddingBottom: pad.bottom + pad.endPadding }}>
            <>
                {listControls}
                <View style={{ paddingHorizontal: H_PAD, marginTop: 16 }}>{renderItems()}</View>
                {!withNewTile && addRow}
            </>
          </ReorderableScrollView>
        </Animated.View>
        {overlays}
        <TabHeader top={pad.top + 4} title={t('tab.library')} right={undefined} />
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
    <GlassScroll y={scrollY}>
    <ReorderableScrollView bounces scrollYOut={scrollY} contentContainerStyle={{ paddingBottom: pad.bottom + pad.endPadding }}>
      {/* just rotated back to portrait: slide up into place (rotateEnter.ts) */}
      <Animated.View entering={enter(0, 'up')} style={{ width: '100%' }}>
        {/* Profile card (redesign 07/12): the cover fills the card; Edit profile, my QR code, Share profile. The old
            glass / Pop headers above stay in the file, unused, until the card has been tried on phones */}
        <View style={{ paddingTop: pad.top + HEADER_GAP, paddingHorizontal: H_PAD }}>
          {/* 08/12 header: Alex · "Library" · filter float over this spot (TabHeader below), so they stay while scrolling */}
          <View style={{ height: HEADER_H }} />
          <View style={{ marginTop: 14 }}>
            <ProfileHeroCard
              bare
              cover={profile.cover}
              wall={profile.wallColor}
              avatar={profile.avatar}
              avatarColor={profile.avatarColor}
              name={profile.name}
              tag={profile.tag}
              stats={[]}
              sub={t('profile.hoursMonthLine', { n: String(hoursMonth) })}
              // 09/12: Edit profile left the card — tapping the avatar offers it (and the photo); it is in Settings too.
              // My QR and Share are in Home's side panel (AccountDrawer)
              rounds={[]}
              // 09/12: the avatar opens a small menu in the middle of the screen (Edit profile / Share / Scan QR); the
              // camera button on the cover is gone — pictures change on the Edit profile page
            />
          </View>
        </View>

        <View style={{ height: 12 }} />
        <>
        {listControls}
        {/* List */}
        <View style={{ paddingHorizontal: H_PAD, marginTop: 16 }}>
          {renderItems()}
        </View>
        {!withNewTile && addRow}
        </>
      </Animated.View>
      {overlays}
    </ReorderableScrollView>
    </GlassScroll>
    <TabHeader top={pad.top + HEADER_GAP} title={t('tab.library')} y={scrollY} right={undefined} />
    </View>
  );
}

const styles = StyleSheet.create({
  flatField: { flex: 1, height: 42, borderRadius: 21, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14 },
  iconBtn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  newTile: { borderRadius: 16, borderCurve: 'continuous', borderWidth: 1.5, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' },
  gridTitle: { fontSize: 14, fontWeight: '700', marginTop: 8 },
  gridSub: { fontSize: 12, fontWeight: '600', marginTop: 2 },
  libHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 44 },
  libMore: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  popCover: { height: 180, borderRadius: 18, borderCurve: 'continuous' },
  popBtn: { width: 36, height: 36, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center' },
  avatar: { width: 112, height: 112, borderRadius: 14, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  avatarEdit: {
    position: 'absolute', right: 6, bottom: 6, width: 26, height: 26,
    backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center',
  },
  // Same size and style as the change cover button (coverBtn)
  penBtn: {
    width: 34, height: 34,
    backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center',
  },
  coverBtn: {
    position: 'absolute', zIndex: 2, width: 34, height: 34,
    backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center',
  },
  landCard: { borderRadius: 22, overflow: 'hidden', padding: 16, paddingTop: 22 },
  menuRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 14 },
  followersRow: { flexDirection: 'row', alignItems: 'center', marginTop: 12 },
  plusBtn: { width: 30, height: 30, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  follower: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18, borderCurve: 'continuous' },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  folderTab: { position: 'absolute', top: 0, left: 8, width: '58%', height: 24, borderBottomWidth: 0, borderTopLeftRadius: 10, borderTopRightRadius: 14 },
  folderCard: { borderRadius: 14, justifyContent: 'space-between' },
  chipRow: { height: 60, borderRadius: 14, borderCurve: 'continuous', flexDirection: 'row', alignItems: 'center', paddingLeft: 6 },
});