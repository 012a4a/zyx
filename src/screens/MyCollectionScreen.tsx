// My Collection (10/12/2026, Tyson's idea and approved HTML prototype): a globe that fills the screen, covered in cards
// for favourite songs and playlists. "+" opens the Library sheet: a tap on a playlist shows its songs to pick from,
// holding a playlist puts the whole playlist on the globe as one card with a "Playlist" tag. A tap on an empty card adds
// into that exact place. A tap on a filled card shows it large with Play / Move / Remove. Edit: tap an item, then tap
// where it goes (two items swap). Private, kept on the device (data/collection.ts).
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTheme } from '../theme/ThemeProvider';
import { landDockStrip } from '../components/layout';
import { useScreenSize } from '../components/ScreenSize';
import { ActivityIndicator, Alert, FlatList, Modal, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from '../components/T';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from '../components/kit/Blur';
import type { SkImage } from '@shopify/react-native-skia';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useT } from '../i18n';
import { useNav } from '../nav/Nav';
import { useAnimatedBack } from '../nav/SwipeBack';
import { usePlayerPick } from '../player/PlayerProvider';
import { useLibrary, type LibraryEntry } from '../data/library';
import { getLikedTracks, getPlaylistTracks } from '../data/db';
import type { Track } from '../data/mock';
import { musicSupported, toTrack, ytmusic } from '../music/lazy';
import { CAPACITY, addToCollection, collectionHas, getCollection, itemKey, removeFromCollection, songOf, swapPlaces, trackOf, useCollection, type CollectionItem, type CollectionList } from '../data/collection';
import { Globe, type GlobeHandle } from '../components/collection/Globe';
import { GlobeTexture } from '../components/collection/globeTexture';
import { Tap } from '../components/Tap';
import { SmartImage } from '../components/Cover';
import { hapticPress, hapticSnap, hapticTick } from '../components/haptics';
import { showToast } from '../components/toastBridge';

const INK = '#FFFFFF';
const SOFT = 'rgba(255,255,255,0.62)';
const GLASS = 'rgba(40,36,56,0.72)';

const listOf = (e: LibraryEntry): CollectionList | null =>
  e.kind === 'artist'
    ? null
    : { kind: 'list', source: e.kind === 'liked' ? 'liked' : e.kind === 'local' ? 'local' : 'yt', listKind: e.kind === 'album' ? 'album' : 'playlist', id: e.id, title: e.title, thumb: e.thumb, count: e.subtitle };

function Thumb({ uri, title, size, radius }: { uri?: string; title: string; size: number; radius: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: radius, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' }}>
      {uri ? <SmartImage url={uri} size={size * 3} style={StyleSheet.absoluteFill} /> : <Text style={{ color: INK, fontSize: size * 0.4, fontWeight: '800' }}>{(title.trim()[0] ?? '♪').toUpperCase()}</Text>}
    </View>
  );
}

export function MyCollectionScreen() {
  const t = useT();
  const insets = useSafeAreaInsets();
  const { theme: lookTheme, landscape } = useTheme();
  const pageSize = useScreenSize();
  const bleedL = landscape ? insets.left : 0;
  const bleedR = landscape ? insets.right + landDockStrip(lookTheme.dock.mode) + lookTheme.dock.style.margin * 2 : 0;
  const { pop: popPage, push } = useNav();
  const goBack = useAnimatedBack() ?? popPage;
  const { playTrack } = usePlayerPick('playTrack');
  const items = useCollection();
  const used = items.filter(Boolean).length;
  const globe = useRef<GlobeHandle>(null);

  // the flat picture of the surface; rebuilt in small steps as cards change and covers arrive
  const tex = useRef<GlobeTexture | null>(null);
  // places that were just filled and are still raised, waiting for their cover
  const pending = useRef(new Map<number, { at: number; ready: boolean }>());
  const [image, setImage] = useState<SkImage | null>(null);
  useEffect(() => {
    const g = new GlobeTexture();
    tex.current = g;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const snap = () => {
      timer = null;
      setImage(g.image());
      // cards that were waiting for their new content: it is in the picture now, let them clear and sink back
      const now = Date.now();
      pending.current.forEach((p, place) => {
        if (!p.ready) return;
        pending.current.delete(place);
        setTimeout(() => globe.current?.settle(place), Math.max(80, 460 - (now - p.at)));
      });
    };
    g.onCover = (place) => {
      const p = pending.current.get(place);
      if (p) p.ready = true;
    };
    g.onChange = () => {
      if (!timer) timer = setTimeout(snap, 300); // covers arrive in bursts: one new picture per burst
    };
    return () => {
      if (timer) clearTimeout(timer);
      g.dispose();
      tex.current = null;
    };
  }, []);
  const first = useRef(true);
  useEffect(() => {
    if (!first.current) return void tex.current?.sync(items);
    // the first build waits for the page to finish sliding in, so the two do not fight for the JS thread
    first.current = false;
    const id = setTimeout(() => tex.current?.sync(items), 380);
    return () => clearTimeout(id);
  }, [items]);

  const [editing, setEditing] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const [target, setTarget] = useState<number | null>(null); // the empty place a tap chose to fill
  const [libOpen, setLibOpen] = useState(false);
  const [detail, setDetail] = useState<number | null>(null);
  const [listPop, setListPop] = useState<CollectionList | null>(null);

  // 10/12 (Tyson): the Library sheet stays open so several songs can be picked in a row; "+" turns into a green tick.
  // The globe does not move: a free card right where the user is looking (the strip above the sheet) rises, fades to
  // a soft veil, turns into the picked song under it, then clears and sinks back. Tapping a tick takes the song out.
  const { height: screenH } = useScreenSize();
  const add = (it: CollectionItem) => {
    const cur = getCollection();
    const has = cur.findIndex((s) => s && itemKey(s) === itemKey(it));
    if (has >= 0) {
      removeFromCollection(has);
      hapticTick();
      return;
    }
    const free: number[] = [];
    cur.forEach((s, i) => !s && free.push(i));
    const near = target !== null && !cur[target] ? target : globe.current?.nearest(free, libOpen ? screenH * 0.3 : 0) ?? -1;
    const at = addToCollection(it, near >= 0 ? near : undefined);
    setTarget(null);
    if (at === -1) {
      Alert.alert(t('collection.fullTitle'), t('collection.fullMsg', { max: String(CAPACITY) }), [
        { text: 'OK', style: 'cancel' },
        { text: t('collection.edit'), onPress: () => { setLibOpen(false); setEditing(true); } },
      ]);
      return;
    }
    if (at < 0) return;
    hapticSnap();
    globe.current?.raise(at);
    pending.current.set(at, { at: Date.now(), ready: !it.thumb });
    // a cover that never arrives must not leave the card raised
    setTimeout(() => {
      const p = pending.current.get(at);
      if (!p) return;
      pending.current.delete(at);
      globe.current?.settle(at);
    }, 2200);
  };

  const onTap = (place: number) => {
    const it = items[place];
    if (editing) {
      if (picked === null) {
        if (!it) return;
        hapticTick();
        setPicked(place);
        return;
      }
      if (picked !== place) {
        swapPlaces(picked, place);
        hapticSnap();
        globe.current?.pop(place);
      }
      setPicked(null);
      return;
    }
    hapticTick();
    if (!it) {
      setTarget(place);
      globe.current?.face(place);
      setTimeout(() => setLibOpen(true), 260);
      return;
    }
    globe.current?.face(place);
    setTimeout(() => setDetail(place), 320);
  };

  // holding a playlist or album: its songs open in a popup in the middle of the screen (Tyson 10/12)
  const onHold = (place: number) => {
    const it = items[place];
    if (editing || !it || it.kind !== 'list') return;
    hapticPress();
    globe.current?.face(place);
    setListPop(it);
  };

  const shown = detail !== null ? items[detail] : null;
  const play = () => {
    if (!shown) return;
    setDetail(null);
    if (shown.kind === 'song') playTrack(trackOf(shown));
    else push({ type: 'collection', source: shown.source, kind: shown.listKind, id: shown.id, title: shown.title, thumb: shown.thumb });
  };

  return (
    // Sideways the page sits between the notch strip and the dock column; the dark room and the globe reach past both
    // edges so the whole screen is the collection (10/12), while the header stays inside the page
    <View style={{ position: 'absolute', top: 0, bottom: 0, left: -bleedL, right: -bleedR, backgroundColor: '#07060B' }}>
      <Globe ref={globe} image={image} picked={editing ? picked : target} onTap={onTap} onHold={onHold} size={{ width: pageSize.width + bleedL + bleedR, height: pageSize.height }} />
      {/* a fade at the top so the header and the hint (10/12: moved up here, the dock covered it at the bottom) stay
          readable over the cards */}
      <View pointerEvents="none" style={[styles.fadeTop, { height: insets.top + 150 }]} />

      <View pointerEvents="box-none" style={[styles.header, { paddingTop: insets.top + 8, marginLeft: bleedL, marginRight: bleedR }]}>
        <Tap kind="button" radius={20} onPress={goBack} accessibilityLabel={t('common.close')} style={styles.round}>
          <Ionicons name="chevron-back" size={22} color={INK} />
        </Tap>
        <View pointerEvents="none" style={{ flex: 1, marginLeft: 12 }}>
          <Text numberOfLines={1} style={styles.title}>{t('collection.title')}</Text>
          <Text style={styles.count}>{t('collection.count', { n: String(used), max: String(CAPACITY) })}</Text>
        </View>
        <Tap kind="button" radius={20} onPress={() => { setEditing((v) => !v); setPicked(null); setTarget(null); }} accessibilityLabel={t(editing ? 'collection.done' : 'collection.edit')} style={[styles.pill, editing && { backgroundColor: INK }]}>
          <Text style={{ color: editing ? '#111111' : INK, fontSize: 15, fontWeight: '600' }}>{t(editing ? 'collection.done' : 'collection.edit')}</Text>
        </Tap>
        <Tap kind="button" radius={20} onPress={() => { setTarget(null); setLibOpen(true); }} accessibilityLabel={t('collection.add')} style={[styles.round, { backgroundColor: INK, marginLeft: 8 }]}>
          <Ionicons name="add" size={26} color="#111111" />
        </Tap>
      </View>

      {/* 10/12 (Tyson): no "Drag to explore" line any more; only Edit explains itself */}
      {editing && (
        <View pointerEvents="none" style={[styles.hint, { top: insets.top + 74 }]}>
          <Text numberOfLines={1} style={{ color: '#D6D3E2', fontSize: 12, fontWeight: '500' }}>{t('collection.hintEdit')}</Text>
        </View>
      )}

      <LibrarySheet visible={libOpen} forPlace={target !== null} onClose={() => { setLibOpen(false); setTarget(null); }} onAdd={add} />

      <ListPopup item={listPop} onClose={() => setListPop(null)} />

      {/* a filled card, large */}
      <Modal visible={!!shown} transparent animationType="fade" statusBarTranslucent supportedOrientations={['portrait', 'landscape']} onRequestClose={() => setDetail(null)}>
        <View style={styles.center}>
          <BlurView intensity={22} tint="dark" style={StyleSheet.absoluteFill} />
          <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(5,4,10,0.5)' }]} />
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setDetail(null)} accessibilityLabel={t('common.close')} />
          {shown && (
            <Animated.View entering={FadeIn.duration(180)} style={styles.card}>
              <Thumb uri={shown.thumb} title={shown.title} size={216} radius={32} />
              <Text numberOfLines={2} style={{ color: INK, fontSize: 22, fontWeight: '800', marginTop: 16, alignSelf: 'stretch' }}>{shown.title}</Text>
              <Text numberOfLines={1} style={{ color: '#C2BFD0', fontSize: 15, marginTop: 4, alignSelf: 'stretch' }}>
                {shown.kind === 'song'
                  ? shown.artist
                  : [t(shown.listKind === 'album' ? 'collection.tagAlbum' : 'collection.tagPlaylist'), shown.count && /^\d+$/.test(shown.count) ? t('sheet.songsCount', { n: shown.count }) : shown.count].filter(Boolean).join(' · ')}
              </Text>
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 16, alignSelf: 'stretch' }}>
                <Tap kind="button" radius={22} onPress={play} style={[styles.btn, { backgroundColor: INK }]}>
                  <Text style={{ color: '#111111', fontSize: 14, fontWeight: '700' }}>{t(shown.kind === 'song' ? 'collection.play' : 'collection.open')}</Text>
                </Tap>
                <Tap kind="button" radius={22} onPress={() => { const at = detail; setDetail(null); setEditing(true); setPicked(at); }} style={[styles.btn, styles.ghost]}>
                  <Text style={{ color: INK, fontSize: 14, fontWeight: '700' }}>{t('collection.move')}</Text>
                </Tap>
                <Tap kind="button" radius={22} onPress={() => { if (detail !== null) removeFromCollection(detail); hapticPress(); setDetail(null); }} style={[styles.btn, styles.ghost]}>
                  <Text style={{ color: INK, fontSize: 14, fontWeight: '700' }}>{t('collection.remove')}</Text>
                </Tap>
              </View>
            </Animated.View>
          )}
        </View>
      </Modal>
    </View>
  );
}

// The Library as a sheet from the bottom. Rows: Liked Songs, my playlists, saved albums and playlists.
function LibrarySheet({ visible, forPlace, onClose, onAdd }: { visible: boolean; forPlace: boolean; onClose: () => void; onAdd: (it: CollectionItem) => void }) {
  const t = useT();
  const insets = useSafeAreaInsets();
  const library = useLibrary();
  const collection = useCollection(); // so the "in Collection" marks stay current
  const [inside, setInside] = useState<LibraryEntry | null>(null);
  useEffect(() => {
    if (!visible) setInside(null);
  }, [visible]);
  const lists = useMemo(() => library.filter((e) => e.kind !== 'artist'), [library]);
  const tracks: Track[] = useMemo(() => {
    if (!inside) return [];
    return inside.kind === 'liked' ? getLikedTracks() : inside.kind === 'local' ? getPlaylistTracks(inside.id) : [];
  }, [inside]);
  const canOpen = (e: LibraryEntry) => e.kind === 'liked' || e.kind === 'local';

  return (
    <Modal visible={visible} transparent animationType="slide" statusBarTranslucent supportedOrientations={['portrait', 'landscape']} onRequestClose={() => (inside ? setInside(null) : onClose())}>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={t('common.close')} />
        <View style={styles.sheet}>
          <BlurView flat="panel" intensity={60} tint="dark" style={StyleSheet.absoluteFill} />
          <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(30,27,42,0.86)' }]} />
          <View style={styles.grab} />
          <View style={styles.sheetTop}>
            {inside && (
              <Tap kind="button" radius={18} onPress={() => setInside(null)} accessibilityLabel={t('collection.library')} style={{ flexDirection: 'row', alignItems: 'center', height: 36, marginRight: 4 }}>
                <Ionicons name="chevron-back" size={22} color={INK} />
              </Tap>
            )}
            <Text numberOfLines={1} style={{ flex: 1, color: INK, fontSize: 22, fontWeight: '800' }}>{inside ? inside.title : t('collection.library')}</Text>
            <Tap kind="button" radius={18} onPress={onClose} accessibilityLabel={t('common.close')} style={styles.close}>
              <Ionicons name="close" size={18} color={INK} />
            </Tap>
          </View>
          <Text style={{ color: SOFT, fontSize: 13, paddingHorizontal: 16, paddingBottom: 8 }}>
            {inside ? t('collection.songs', { n: String(tracks.length) }) : t(forPlace ? 'collection.libSubPlace' : 'collection.libSub')}
          </Text>
          {inside ? (
            <FlatList
              data={tracks}
              extraData={collection}
              keyExtractor={(x, i) => `${x.id}:${i}`}
              contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 16 }}
              ListEmptyComponent={<Text style={{ color: SOFT, fontSize: 14, textAlign: 'center', marginTop: 40 }}>{t('collection.noSongs')}</Text>}
              renderItem={({ item }) => {
                const it = songOf(item);
                const has = collectionHas(it);
                return (
                  <Pressable onPress={() => onAdd(it)} style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]} accessibilityLabel={`${item.title}, ${item.artist}`}>
                    <Thumb uri={item.thumb} title={item.title} size={52} radius={10} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text numberOfLines={1} style={styles.rowTitle}>{item.title}</Text>
                      <Text numberOfLines={1} style={styles.rowSub}>{item.artist}</Text>
                    </View>
                    <View style={[styles.plus, has && { backgroundColor: '#34C759' }]}>
                      <Ionicons name={has ? 'checkmark' : 'add'} size={18} color={INK} />
                    </View>
                  </Pressable>
                );
              }}
            />
          ) : (
            <FlatList
              data={lists}
              extraData={collection}
              keyExtractor={(x) => x.key}
              contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 16 }}
              renderItem={({ item }) => {
                const it = listOf(item)!;
                const has = collectionHas(it);
                const n = /^\d+$/.test(item.subtitle) ? t('sheet.songsCount', { n: item.subtitle }) : item.subtitle;
                return (
                  <Pressable
                    onPress={() => (canOpen(item) ? setInside(item) : showToast('collection.holdToAdd'))}
                    onLongPress={() => { hapticPress(); onAdd(it); }}
                    delayLongPress={450}
                    style={({ pressed }) => [styles.row, pressed && { transform: [{ scale: 0.97 }], opacity: 0.85 }]}
                    accessibilityLabel={item.title}
                    accessibilityHint={t('collection.holdToAdd')}
                  >
                    <Thumb uri={item.thumb} title={item.title} size={52} radius={10} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text numberOfLines={1} style={styles.rowTitle}>{item.kind === 'liked' ? t('lib.liked') : item.title}</Text>
                      <Text numberOfLines={1} style={styles.rowSub}>
                        {t(item.kind === 'album' ? 'collection.tagAlbum' : 'collection.tagPlaylist')}
                        {n ? ` · ${n}` : ''}
                        {has ? ` · ${t('collection.inCollection')}` : ''}
                      </Text>
                    </View>
                    {canOpen(item) && <Ionicons name="chevron-forward" size={18} color="#6F6C7E" />}
                  </Pressable>
                );
              }}
            />
          )}
        </View>
      </View>
    </Modal>
  );
}

// A playlist or album from the collection, opened by holding its card: the cover, the name and its songs; tapping a
// song plays it with the rest of the list queued after it
function ListPopup({ item, onClose }: { item: CollectionList | null; onClose: () => void }) {
  const t = useT();
  const { height } = useWindowDimensions();
  const { track, playTrack } = usePlayerPick('track', 'playTrack');
  const [songs, setSongs] = useState<Track[]>([]);
  const [status, setStatus] = useState<'loading' | 'done' | 'error'>('loading');
  useEffect(() => {
    if (!item) return;
    if (item.source !== 'yt') {
      setSongs(item.source === 'liked' ? getLikedTracks() : getPlaylistTracks(item.id));
      setStatus('done');
      return;
    }
    if (!musicSupported) return setStatus('error');
    let dead = false;
    setSongs([]);
    setStatus('loading');
    ytmusic()
      .getCollection(item.listKind, item.id)
      .then((c) => {
        if (dead) return;
        setSongs(c.songs.map(toTrack));
        setStatus('done');
      })
      .catch(() => !dead && setStatus('error'));
    return () => {
      dead = true;
    };
  }, [item?.source, item?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const play = (tr: Track) => {
    playTrack(tr, songs);
    onClose();
  };
  return (
    <Modal visible={!!item} transparent animationType="fade" statusBarTranslucent supportedOrientations={['portrait', 'landscape']} onRequestClose={onClose}>
      <View style={styles.center}>
        <BlurView intensity={22} tint="dark" style={StyleSheet.absoluteFill} />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(5,4,10,0.5)' }]} />
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={t('common.close')} />
        {item && (
          <Animated.View entering={FadeIn.duration(180)} style={[styles.listCard, { maxHeight: Math.round(height * 0.68) }]}>
            <View style={styles.listHead}>
              <Thumb uri={item.thumb} title={item.title} size={64} radius={14} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={2} style={{ color: INK, fontSize: 18, fontWeight: '600' }}>{item.title}</Text>
                <Text numberOfLines={1} style={{ color: '#C2BFD0', fontSize: 13, marginTop: 2 }}>
                  {status === 'done' ? t('sheet.songsCount', { n: String(songs.length) }) : t(item.listKind === 'album' ? 'collection.tagAlbum' : 'collection.tagPlaylist')}
                </Text>
              </View>
              <Tap kind="button" radius={22} haptic="light" disabled={!songs.length} onPress={() => songs[0] && play(songs[0])} accessibilityLabel={t('collection.play')} style={[styles.listPlay, { opacity: songs.length ? 1 : 0.4 }]}>
                <Ionicons name="play" size={18} color="#111111" style={{ marginLeft: 2 }} />
              </Tap>
            </View>
            {status === 'loading' && <ActivityIndicator color={INK} style={{ marginVertical: 28 }} />}
            {status === 'error' && <Text style={{ color: '#C2BFD0', fontSize: 14, textAlign: 'center', marginVertical: 28 }}>{t('common.loadFailed')}</Text>}
            {status === 'done' && !songs.length && <Text style={{ color: '#C2BFD0', fontSize: 14, textAlign: 'center', marginVertical: 28 }}>{t('collection.listEmpty')}</Text>}
            {status === 'done' && songs.length > 0 && (
              <FlatList
                data={songs}
                keyExtractor={(s, i) => `${s.id}:${i}`}
                showsVerticalScrollIndicator={false}
                initialNumToRender={10}
                contentContainerStyle={{ paddingBottom: 8 }}
                renderItem={({ item: s }) => (
                  <Tap kind="row" radius={12} onPress={() => play(s)} style={styles.listRow}>
                    <SmartImage url={s.thumb ?? ''} size={120} style={styles.listThumb} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text numberOfLines={1} style={{ color: s.id === track.id ? '#8BE0A4' : INK, fontSize: 15, fontWeight: '500' }}>{s.title}</Text>
                      <Text numberOfLines={1} style={{ color: '#C2BFD0', fontSize: 12, marginTop: 1 }}>{s.artist}</Text>
                    </View>
                  </Tap>
                )}
              />
            )}
          </Animated.View>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fadeTop: { position: 'absolute', left: 0, right: 0, top: 0, experimental_backgroundImage: 'linear-gradient(180deg, rgba(7,6,11,0.92) 0%, rgba(7,6,11,0) 100%)' },
  header: { position: 'absolute', left: 0, right: 0, top: 0, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center' },
  title: { color: INK, fontSize: 26, fontWeight: '800', letterSpacing: -0.3 },
  count: { color: '#A9A6B8', fontSize: 13, marginTop: 2, fontVariant: ['tabular-nums'] },
  round: { width: 40, height: 40, borderRadius: 20, backgroundColor: GLASS, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.14)' },
  pill: { height: 40, paddingHorizontal: 16, borderRadius: 20, backgroundColor: GLASS, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.14)' },
  hint: { position: 'absolute', alignSelf: 'center', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 16, backgroundColor: 'rgba(20,18,30,0.78)', maxWidth: '92%' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  listCard: { width: '86%', maxWidth: 420, borderRadius: 32, borderCurve: 'continuous', paddingTop: 16, paddingHorizontal: 12, backgroundColor: 'rgba(58,54,72,0.96)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.16)', overflow: 'hidden' },
  listHead: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 4, paddingBottom: 12 },
  listPlay: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6, paddingHorizontal: 4 },
  listThumb: { width: 44, height: 44, borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.08)' },
  card: { width: 248, borderRadius: 44, borderCurve: 'continuous', padding: 16, backgroundColor: 'rgba(58,54,72,0.94)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.18)', alignItems: 'center' },
  btn: { flex: 1, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  ghost: { backgroundColor: 'rgba(255,255,255,0.14)' },
  sheet: { height: '74%', borderTopLeftRadius: 28, borderTopRightRadius: 28, borderCurve: 'continuous', overflow: 'hidden' },
  grab: { width: 36, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.3)', alignSelf: 'center', marginTop: 8 },
  sheetTop: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8 },
  close: { width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'rgba(255,255,255,0.08)' },
  rowTitle: { color: INK, fontSize: 16, fontWeight: '600' },
  rowSub: { color: '#A9A6B8', fontSize: 13, marginTop: 2 },
  plus: { width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
});
