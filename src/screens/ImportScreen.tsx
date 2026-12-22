// Import from Spotify (28/11): paste a public playlist / album link, Seas looks up every song in its own catalogue and
// builds a new playlist in the same order. Songs it can't find are listed so the user can look for them by hand.
// Opened from the + button on the profile (Library) and from Settings
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Keyboard, ScrollView, View } from 'react-native';
import { Text, TextInput } from '../components/T';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../theme/ThemeProvider';
import { useContentInsets } from '../components/FloatingDock';
import { useT } from '../i18n';
import { useNav } from '../nav/Nav';
import { Chevron, Group, GROUP_COLORS, PageHeader, Row } from '../components/SettingsUI';
import { log } from '../data/applog';
import { addToPlaylist, createPlaylist, setPlaylistDescription } from '../data/db';
import { fetchSpotifyList, matchAll, wasLikedSongsLink, type SpotifyList, type SpotifyTrack } from '../music/spotifyImport';
import { fetchLikedSongs, forgetSpotifyClientId, getSpotifyClientId } from '../music/spotifyLiked';
import { musicSupported, toTrack, ytmusic } from '../music/lazy';
import { Tap } from '../components/Tap';

// music.youtube.com / youtube.com links: playlist?list=ID (playlists and album playlists OLAK5uy_…), browse/MPREb_… (albums)
function parseYouTubeList(text: string): { kind: 'playlist' | 'album'; id: string } | null {
  const s = text.trim();
  if (!/(?:music\.)?youtube\.com|youtu\.be/i.test(s)) return null;
  const album = s.match(/\/browse\/(MPREb_[A-Za-z0-9_-]+)/);
  if (album) return { kind: 'album', id: album[1] };
  const list = s.match(/[?&]list=([A-Za-z0-9_-]{10,})/);
  if (list && !list[1].startsWith('RD')) return { kind: 'playlist', id: list[1] }; // RD… = auto mixes, not a real list
  return null;
}

type Step =
  | { s: 'idle' }
  | { s: 'reading' }
  | { s: 'matching'; list: SpotifyList; done: number; found: number }
  // added = every match, repeats included; repeats = a Seas song that was already added earlier in this list
  | { s: 'done'; list: SpotifyList; playlistId: string; added: number; repeats: { from: SpotifyTrack; same: string }[]; missing: SpotifyTrack[] }
  | { s: 'error'; msg: string };

export function ImportScreen() {
  const { theme } = useTheme();
  const t = useT();
  const pad = useContentInsets();
  const { push } = useNav();
  const { text, textSecondary, accent, onAccent, border, surface } = theme.colors;
  const pop = theme.style === 'pop';
  const [link, setLink] = useState('');
  const [step, setStep] = useState<Step>({ s: 'idle' });
  const gone = useRef(false);
  useEffect(() => {
    // Keyboard and page lifetime go to the log too: the Library felt frozen after leaving this page (28/11)
    const a = Keyboard.addListener('keyboardDidShow', () => log('ui', 'import: keyboard shown'));
    const b = Keyboard.addListener('keyboardDidHide', () => log('ui', 'import: keyboard hidden'));
    return () => {
      gone.current = true;
      a.remove();
      b.remove();
      log('ui', `import: page closed (keyboard ${Keyboard.isVisible() ? 'still shown' : 'hidden'})`);
    };
  }, []);
  const busy = step.s === 'reading' || step.s === 'matching';

  const start = async () => {
    if (busy || !link.trim()) return;
    if (!musicSupported) return setStep({ s: 'error', msg: t('import.unsupported') });
    setStep({ s: 'reading' });
    const yt = parseYouTubeList(link);
    if (yt) return importYouTube(yt);
    let list: SpotifyList | null = null;
    try {
      list = await fetchSpotifyList(link);
    } catch (e) {
      log('error', `spotify import: ${String(e)}`);
    }
    if (gone.current) return;
    if (!list && wasLikedSongsLink()) {
      // a Liked Songs link: private, so go straight to the Spotify sign-in (Import my Liked Songs)
      log('music', 'spotify import: that link is your Liked Songs → Spotify sign-in');
      setStep({ s: 'idle' });
      return importLiked();
    }
    if (!list) return setStep({ s: 'error', msg: t('import.badLink') });
    if (!list.tracks.length) return setStep({ s: 'error', msg: t('import.empty') });
    await importList(list);
  };

  // Match a Spotify list's songs in Seas and save them as a new playlist (a playlist / album link, or Liked Songs)
  const importList = async (list: SpotifyList) => {
    setStep({ s: 'matching', list, done: 0, found: 0 });
    const t0 = Date.now();
    const got = await matchAll(list.tracks, (done, found) => !gone.current && setStep({ s: 'matching', list: list!, done, found }), () => gone.current);
    if (gone.current) return;
    const id = createPlaylist(list.name);
    setPlaylistDescription(id, t('import.desc'));
    // Keep the playlist exactly as on Spotify: a song that shows up again (a real repeat, or another version that
    // matched the same Seas song) is added again too, and listed so the user knows (29/11)
    const missing: SpotifyTrack[] = [];
    const repeats: { from: SpotifyTrack; same: string }[] = [];
    const seen = new Map<string, string>();
    let added = 0;
    got.forEach((tr, i) => {
      if (!tr) return void missing.push(list!.tracks[i]);
      const first = seen.get(tr.id);
      if (first) repeats.push({ from: list!.tracks[i], same: first });
      else seen.set(tr.id, tr.title);
      addToPlaylist(id, tr);
      added++;
    });
    log('music', `spotify import: "${list.name}" added ${added}/${got.length} (${added - repeats.length} new, ${repeats.length} repeats, ${missing.length} not found)${list.cut ? ` · Spotify stopped at ${list.cut.at}, wait ${list.cut.waitSec ?? '?'}s` : ''} in ${Math.round((Date.now() - t0) / 1000)}s`);
    setStep({ s: 'done', list, playlistId: id, added, repeats, missing });
  };

  // Spotify Liked Songs (Seas): sign in to Spotify with your own free developer app's Client ID (asked once)
  const importLiked = async (askId = false) => {
    if (busy) return;
    if (!musicSupported) return setStep({ s: 'error', msg: t('import.unsupported') });
    const saved = askId ? null : await getSpotifyClientId();
    if (!saved) {
      return Alert.prompt(t('import.likedIdTitle'), t('import.likedIdAsk'), [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('import.likedSignIn'), onPress: (id?: string) => id?.trim() && runLiked(id) },
      ]);
    }
    runLiked(saved);
  };
  const runLiked = async (clientId: string) => {
    setStep({ s: 'reading' });
    let r: Awaited<ReturnType<typeof fetchLikedSongs>>;
    try {
      r = await fetchLikedSongs(clientId);
    } catch (e) {
      r = { ok: false, error: String((e as Error)?.message ?? e) };
    }
    if (gone.current) return;
    if (!r.ok) {
      log('error', `spotify liked: ${r.error}`);
      return setStep({ s: 'error', msg: r.error });
    }
    if (!r.list.tracks.length) return setStep({ s: 'error', msg: t('import.empty') });
    log('music', `spotify liked: read ${r.list.tracks.length} of ${r.list.total} songs`);
    await importList(r.list);
  };

  // YouTube Music (05/12): the songs are already in Seas' catalogue, so no matching: copy them in order (up to 1000)
  const importYouTube = async (ref: { kind: 'playlist' | 'album'; id: string }) => {
    const t0 = Date.now();
    let col: Awaited<ReturnType<ReturnType<typeof ytmusic>['getCollection']>> | null = null;
    try {
      col = await ytmusic().getCollection(ref.kind, ref.id, 1000);
    } catch (e) {
      log('error', `youtube import: ${String(e)}`);
    }
    if (gone.current) return;
    if (!col) return setStep({ s: 'error', msg: t('import.badLink') });
    if (!col.songs.length) return setStep({ s: 'error', msg: t('import.empty') });
    const name = col.title || 'YouTube Music';
    const id = createPlaylist(name);
    setPlaylistDescription(id, t('import.descYT'));
    col.songs.forEach((s) => addToPlaylist(id, toTrack(s)));
    log('music', `youtube import: ${ref.kind} "${name}" added ${col.songs.length} in ${Math.round((Date.now() - t0) / 1000)}s`);
    // The result screen is shared with Spotify: a list without tracks to match, nothing missing
    const list: SpotifyList = { kind: ref.kind, id: ref.id, name, cover: col.thumb, tracks: [], total: col.songs.length };
    setStep({ s: 'done', list, playlistId: id, added: col.songs.length, repeats: [], missing: [] });
  };

  const openPlaylist = () => step.s === 'done' && push({ type: 'collection', source: 'local', kind: 'playlist', id: step.playlistId, title: step.list.name });

  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingTop: pad.top + 8, paddingBottom: pad.bottom + pad.endPadding, paddingHorizontal: 16, width: '100%', maxWidth: 560, alignSelf: 'center' }}
      >
        <PageHeader title={t('import.title')} />
        <Text style={{ color: text, fontSize: 15, lineHeight: 22, marginTop: 10 }}>{t('import.body')}</Text>

        <Group label={t('import.link')} color={GROUP_COLORS.lime}>
          <View style={{ padding: 14, gap: 12 }}>
            <TextInput
              value={link}
              onChangeText={setLink}
              editable={!busy}
              placeholder="https://…"
              placeholderTextColor={textSecondary}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              returnKeyType="go"
              onSubmitEditing={start}
              style={{ color: text, fontSize: 15, paddingHorizontal: 12, paddingVertical: 12, borderRadius: 12, borderWidth: pop ? 2 : 1, borderColor: pop ? '#111111' : border, backgroundColor: surface }}
            />
            <Tap
              kind="button"
              radius={14}
              onPress={start}
              disabled={busy || !link.trim()}
              style={[
                { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 12, borderRadius: 14, borderCurve: 'continuous', backgroundColor: accent, opacity: busy || !link.trim() ? 0.5 : 1 },
                pop && { borderWidth: 2.5, borderColor: '#111111' },
              ]}
            >
              {busy ? <ActivityIndicator color={onAccent} /> : <Ionicons name="download-outline" size={18} color={onAccent} />}
              <Text style={{ color: onAccent, fontWeight: '800', fontSize: 15 }}>{t('import.go')}</Text>
            </Tap>
          </View>
        </Group>

        <Group label={t('import.likedGroup')} color={GROUP_COLORS.pink}>
          <Row first left={<Ionicons name="heart" size={20} color={accent} />} title={t('import.liked')} hint={t('import.likedHint')} onPress={() => importLiked()} right={<Chevron />} />
          <Row title={t('import.likedNewId')} onPress={() => (forgetSpotifyClientId(), importLiked(true))} right={<Chevron />} />
        </Group>

        {step.s === 'reading' && <Text style={{ color: textSecondary, marginTop: 16 }}>{t('import.reading')}</Text>}
        {step.s === 'error' && <Text style={{ color: '#E5484D', marginTop: 16, lineHeight: 20 }}>{step.msg}</Text>}

        {step.s === 'matching' && (
          <View style={{ marginTop: 18 }}>
            <Text style={{ color: text, fontWeight: '800', fontSize: 16 }} numberOfLines={1}>{step.list.name}</Text>
            <Text style={{ color: textSecondary, marginTop: 4 }}>{t('import.progress', { done: step.done, total: step.list.tracks.length, found: step.found })}</Text>
            <View style={{ height: 8, borderRadius: 4, backgroundColor: border, marginTop: 10, overflow: 'hidden' }}>
              <View style={{ width: `${(step.done / Math.max(1, step.list.tracks.length)) * 100}%`, height: '100%', backgroundColor: accent }} />
            </View>
          </View>
        )}

        {step.s === 'done' && (
          <>
            <Group label={t('import.result')} color={GROUP_COLORS.sky}>
              <Row first title={step.list.name} hint={t('import.summary', { added: step.added, total: step.list.tracks.length || step.added })} onPress={openPlaylist} right={<Chevron />} />
              <Row title={t('import.new', { n: step.added - step.repeats.length })} />
              <Row title={t('import.repeats', { n: step.repeats.length })} />
              <Row title={t('import.notFound', { n: step.missing.length })} />
              {step.list.cut ? (
                <Row
                  title={step.list.cut.waitSec ? t('import.cutWait', { got: step.list.cut.at, h: Math.max(1, Math.round(step.list.cut.waitSec / 3600)) }) : t('import.cut', { got: step.list.cut.at })}
                />
              ) : (
                step.list.tracks.length > 0 && step.list.total > step.list.tracks.length && <Row title={t('import.partial', { got: step.list.tracks.length, total: step.list.total })} />
              )}
            </Group>
            {step.repeats.length > 0 && (
              <Group label={t('import.repeatList', { n: step.repeats.length })} color={GROUP_COLORS.yellow}>
                {step.repeats.map((r, i) => (
                  <Row key={i} first={i === 0} title={r.from.title} hint={t('import.sameAs', { title: r.same })} />
                ))}
              </Group>
            )}
            {step.missing.length > 0 && (
              <Group label={t('import.missing', { n: step.missing.length })} color={GROUP_COLORS.pink}>
                {step.missing.map((tr, i) => (
                  <Row key={i} first={i === 0} title={tr.title} hint={tr.artists.join(', ')} />
                ))}
              </Group>
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}
