import { SplitPane } from '../components/SplitPane';
import { ONLINE } from '../backend/online';
import { exportBackupFile, importBackupFile } from '../data/fileBackup';
import { connectLastfm, disconnectLastfm, setLastfmOn, useLastfm } from '../music/lastfm';
import { SUPPORT_ON } from '../data/support';
import { IS_LAB } from '../data/variant';
import { useScreenSize } from '../components/ScreenSize';
import { GlassScroll } from '../components/glass/scrollContext';
import { checkNameTag, SESSION_EXPIRED, syncProfile, updateProfile, useProfile, useProfileSyncError } from '../data/profile';
import { ProfileEditSheet } from '../components/ProfileEditSheet';
import { fxLogText } from '../player/fxEngine';
import { setShowListening, useShowListening } from '../data/presence';
import React from 'react';
import { Alert, Image, ScrollView, Share, StyleSheet, View } from 'react-native';
import { Text } from '../components/T';
import Animated, { useAnimatedScrollHandler, useSharedValue } from 'react-native-reanimated';
import { useRotateEnter } from '../components/rotateEnter';
import { useTheme } from '../theme/ThemeProvider';
import { useContentInsets } from '../components/FloatingDock';
import { useT } from '../i18n';
import { useNav } from '../nav/Nav';
import { signOut, useSession } from '../data/auth';
import { setCrossfade, useCrossfade } from '../player/crossfade';
import { setAutoDownload, useAutoDownload } from '../data/autoDownload';
import { setCrashReports, useCrashReports } from '../data/crashReports';
import { FrostFill } from '../components/kit/FrostFill';
import { GlassFill, glassShadow, solidShadow } from '../components/Glass';
import { useRenderProbe } from '../components/JankMonitor';
import { useDisplayFont } from '../theme/fonts';
import { Chevron, Group, GROUP_COLORS, PageHeader, Row, Seg, Toggle } from '../components/SettingsUI';
import { POP_THEME_NAMES } from '../theme/pop';
import { deviceInfo } from '../data/logShare';
import { Tap } from '../components/Tap';
import { Ionicons } from '@expo/vector-icons';
import { LookTiles, ProfileHero, SupportCard } from '../components/SettingsLook';
import { useStreak } from '../data/streak';
import { fetchFunding, readFundingCache, type Funding } from '../data/donations';
import { requestTab } from '../nav/homeEvents';
import { popMode } from '../theme/pop';

// One-colour line icon at the left of a settings row (design B, 10/12: the coloured squares read as a template).
// Red only on the reset row.
function IconTile({ name, danger }: { name: React.ComponentProps<typeof Ionicons>['name']; danger?: boolean }) {
  const { theme } = useTheme();
  return (
    <View style={styles.tile}>
      <Ionicons name={`${name}-outline` as React.ComponentProps<typeof Ionicons>['name']} size={20} color={danger ? '#E5484D' : theme.colors.textSecondary} />
    </View>
  );
}

// Settings' Support card: progress toward the next milestone (cached copy first, then a quiet refresh)
function useFunding(): Funding | null {
  const [f, setF] = React.useState<Funding | null>(() => readFundingCache());
  React.useEffect(() => {
    let alive = true;
    fetchFunding()
      .then((x) => alive && setF(x))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return f;
}

// "1.2.0 · production · update 01a223b6 · 29/11 02:51 · installed 1.1.0": which app version and which over-the-air update this phone runs (29/11)
function useVersionText(): string {
  const [text, setText] = React.useState('');
  React.useEffect(() => {
    let alive = true;
    deviceInfo().then((info) => {
      let channel = '';
      let at = '';
      try {
        const U = require('expo-updates') as typeof import('expo-updates');
        channel = U.channel ?? '';
        if (U.createdAt && !U.isEmbeddedLaunch) {
          const d = U.createdAt;
          const p = (n: number) => String(n).padStart(2, '0');
          at = `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
        }
      } catch {}
      const update = info.updateId && info.updateId !== 'embedded' ? `update ${info.updateId.slice(0, 8)}` : 'built-in';
      // The code's own version (app.json of the running update) first: a phone installed from 1.1.0 runs 1.2.0 code
      // through updates, and showing only the installed 1.1.0 looked like it never updated (29/11)
      let code = '';
      try {
        const C = (require('expo-constants') as typeof import('expo-constants')).default;
        code = C.expoConfig?.version ?? '';
      } catch {}
      const installed = info.appVersion && code && info.appVersion !== code ? `installed ${info.appVersion}` : '';
      if (alive) setText([code || info.appVersion || '?', channel, update, at, installed].filter(Boolean).join(' · '));
    });
    return () => {
      alive = false;
    };
  }, []);
  return text;
}

// Settings, grouped like the approved 27/11 mockup: Appearance / Playback / Account / Help.
// Dock options moved to their own page (DockSettingsScreen); Glass vs Pop is chosen in Theme Studio.
// asPage (08/12): opened from the account drawer as a page — it slides in, has a back button, and a swipe from the
// left edge goes back (like every page)
export function SettingsScreen({ asPage = false }: { asPage?: boolean }) {
  const df = useDisplayFont();
  const { theme, landscape, resetTheme, setPlayerLook } = useTheme();
  const t = useT();
  const { push } = useNav();
  // the list offset, for the refracting glass of the rows (glass/scrollContext.tsx)
  const scrollY = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollY.value = e.contentOffset.y;
  });
  const pad = useContentInsets();
  const { width: winW } = useScreenSize(); // sideways: the page's width, for the fixed left column (10/12)
  const session = useSession();
  const profile = useProfile();
  const [editOpen, setEditOpen] = React.useState(false);
  const syncErr = useProfileSyncError();
  const crashReports = useCrashReports();
  const crossfade = useCrossfade();
  const autoDl = useAutoDownload();
  const enter = useRotateEnter();
  useRenderProbe('Cài đặt', { theme, landscape, t, push, pad, session, profile, syncErr, crossfade });
  const pop = theme.style === 'pop';
  const { text, textSecondary } = theme.colors;

  const confirmReset = () =>
    Alert.alert(t('settings.reset'), t('settings.resetConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('settings.reset'), style: 'destructive', onPress: resetTheme },
    ]);

  const avatar = profile.avatar ? (
    <Image source={{ uri: profile.avatar }} style={styles.avatar} />
  ) : (
    <View style={[styles.avatar, { backgroundColor: profile.avatarColor, alignItems: 'center', justifyContent: 'center' }]}>
      <Text style={{ color: '#FFFFFF', fontSize: 22, fontWeight: '700' }}>{(profile.name || '?').slice(0, 1).toUpperCase()}</Text>
    </View>
  );

  const funding = useFunding();
  const total = funding?.totalUsd ?? 0;
  const ms = funding?.milestones ?? [];
  const next = ms.find((m) => total < m.amountUsd) ?? ms[ms.length - 1];
  const pct = next ? Math.min(1, total / next.amountUsd) : 0;
  const usd = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;

  // 1. Profile at the top (design B, 10/12): avatar, name, #tag and the listening streak; Edit profile on the right.
  // Tapping the avatar or name opens my profile (Library tab), like the old account card did.
  const streak = useStreak();
  const heroName = profile.name || (session?.mode === 'account' ? session.username : t('settings.guestMode'));
  const heroSub = [session?.mode === 'account' ? `#${profile.tag}` : t('settings.guestMode'), streak.current > 0 ? t('settings.streakDays', { n: streak.current }) : '']
    .filter(Boolean)
    .join(', ');
  const accountCard = <ProfileHero name={heroName} sub={heroSub} avatar={avatar} onOpen={() => requestTab('library')} onEdit={() => setEditOpen(true)} />;
  // Profile not synced: why + retry, right under the account card
  // 10/12: Edit profile moved into the hero; this group only shows when the profile did not sync
  const syncRow = (
    <>
      {!!syncErr && (
        <Group label={t('settings.group.account')} color={GROUP_COLORS.lime}>
          <Row first title={t('settings.syncRetry')} hint={t('settings.syncError', { msg: syncErr === SESSION_EXPIRED ? t('profile.sessionExpired') : syncErr })} onPress={() => syncProfile()} right={<Chevron />} />
        </Group>
      )}
      <ProfileEditSheet
        visible={editOpen}
        name={profile.name}
        tag={profile.tag}
        onClose={() => setEditOpen(false)}
        onSave={async (name, tag) => {
          if ((await checkNameTag(name, tag)) === 'taken') return Alert.alert(t('profile.nameTagTaken'));
          updateProfile({ name, tag });
          setEditOpen(false);
        }}
      />
    </>
  );

  // 2. Support Seas: a plain card like the others (the pink–violet gradient is gone), thin bar toward the next milestone
  const supportCard = SUPPORT_ON && (
    <SupportCard
      hint={next ? t('settings.supportNext', { name: next.titleEn }) : t('settings.supportHint')}
      pct={next ? pct : null}
      amount={next ? `${usd(total)} / ${usd(next.amountUsd)}` : ''}
      onPress={() => {}}
    />
  );

  // Appearance (design B): four live previews (theme, player, dock, icon), then Language as a plain row
  const appearance = (
    <View style={{ marginTop: pop ? 30 : 26 }}>
      {pop ? (
        <View style={[styles.popTag, { backgroundColor: GROUP_COLORS.yellow, borderWidth: Math.min(popMode.line, 2.5) }]}>
          <Text style={styles.popTagText}>{t('settings.group.appearance')}</Text>
        </View>
      ) : (
        <Text style={[styles.groupLabel, { color: textSecondary }]}>{t('settings.group.appearance')}</Text>
      )}
      <LookTiles
        onTheme={() => push({ type: 'themeStudio' })}
        onPlayer={() => setPlayerLook(theme.player.look === 'vinyl' ? 'classic' : 'vinyl')}
        onDock={() => push({ type: 'dock' })}
      />
    </View>
  );

  // Listening: crossfade, listening history (museum), Spotify import
  const playback = (
    <Group label={t('settings.group.playback')} color={GROUP_COLORS.sky}>
      {/* Crossfade: the old song fades out while the next one fades in over 6 seconds */}
      <Row first left={<IconTile name="shuffle" />} title={t('settings.crossfade')} hint={t('settings.crossfadeHint')} right={<Toggle value={crossfade} onChange={setCrossfade} />} />
      <Row left={<IconTile name="cloud-download" />} title={t('settings.autoDl')} hint={t('settings.autoDlHint')} right={<Toggle value={autoDl} onChange={setAutoDownload} />} />
      <Row left={<IconTile name="time" />} title={t('museum.rowTitle')} right={<Chevron />} onPress={() => push({ type: 'stats' })} />
      {/* Import playlists from other apps (28/11): Spotify first */}
      <Row left={<IconTile name="download" />} title={t('settings.importSpotify')} right={<Chevron />} onPress={() => push({ type: 'import' })} />
    </Group>
  );

  const showListening = useShowListening();
  // Without a server: a Library group (back up to a file / restore) instead of the privacy switches, which were about
  // sharing what you play and sending crash reports, neither of which Seas does
  const backup = async () => {
    try {
      const r = await exportBackupFile();
      if (!r) Alert.alert(t('backup.failed'));
    } catch (e) {
      Alert.alert(t('backup.failed'), String((e as Error)?.message ?? e));
    }
  };
  const restore = () =>
    Alert.alert(t('backup.restoreTitle'), t('backup.restoreAsk'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('backup.restorePick'),
        onPress: async () => {
          try {
            const r = await importBackupFile();
            if (r === 'cancelled') return;
            if (r === 'notABackup') return Alert.alert(t('backup.notABackup'));
            Alert.alert(t('backup.restored'), t('backup.restoredBody', { playlists: r.playlists, liked: r.liked }));
          } catch (e) {
            Alert.alert(t('backup.failed'), String((e as Error)?.message ?? e));
          }
        },
      },
    ]);
  // Last.fm (Seas): sign in once with your own Last.fm API account, then the switch turns logging on / off
  const lastfm = useLastfm();
  const askLastfm = () =>
    Alert.prompt(t('lastfm.keyTitle'), t('lastfm.keyAsk'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('lastfm.next'),
        onPress: (key?: string) =>
          Alert.prompt(t('lastfm.secretTitle'), t('lastfm.secretAsk'), [
            { text: t('common.cancel'), style: 'cancel' },
            {
              text: t('lastfm.signIn'),
              onPress: async (secret?: string) => {
                const r = await connectLastfm(key ?? '', secret ?? '');
                Alert.alert(r.ok ? t('lastfm.connected', { user: r.user }) : t('lastfm.failed'), r.ok ? t('lastfm.connectedBody') : r.error);
              },
            },
          ]),
      },
    ]);
  const lastfmRow = lastfm.connected ? (
    <>
      <Row first left={<IconTile name="radio" />} title={t('lastfm.log')} hint={t('lastfm.as', { user: lastfm.user ?? '' }) + (lastfm.waiting ? ` · ${t('lastfm.waiting', { n: String(lastfm.waiting) })}` : '')} right={<Toggle value={lastfm.on} onChange={setLastfmOn} />} />
      <Row left={<IconTile name="log-out" />} title={t('lastfm.signOut')} onPress={() => Alert.alert(t('lastfm.signOut'), t('lastfm.signOutAsk'), [{ text: t('common.cancel'), style: 'cancel' }, { text: t('lastfm.signOut'), style: 'destructive', onPress: disconnectLastfm }])} right={<Chevron />} />
    </>
  ) : (
    <Row first left={<IconTile name="radio" />} title={t('lastfm.setUp')} hint={t('lastfm.setUpHint')} onPress={askLastfm} right={<Chevron />} />
  );
  const library = (
    <>
    <Group label="Last.fm" color={GROUP_COLORS.sky}>{lastfmRow}</Group>
    <Group label={t('backup.group')} color={GROUP_COLORS.lime}>
      <Row first left={<IconTile name="cloud-upload" />} title={t('backup.save')} hint={t('backup.saveHint')} onPress={backup} right={<Chevron />} />
      <Row left={<IconTile name="cloud-download" />} title={t('backup.restore')} hint={t('backup.restoreHint')} onPress={restore} right={<Chevron />} />
    </Group>
    </>
  );
  const privacy = !ONLINE ? library : (
    <Group label={t('settings.group.privacy')} color={GROUP_COLORS.lime}>
      {/* Profile: let others see the song I'm playing (on by default) */}
      <Row first left={<IconTile name="radio" />} title={t('settings.showListening')} hint={t('settings.showListeningHint')} right={<Toggle value={showListening} onChange={setShowListening} />} />
      {/* Crash reports (on by default): crash + black-box log go to the developer automatically */}
      <Row left={<IconTile name="bug" />} title={t('settings.crashReports')} hint={t('settings.crashReportsHint')} right={<Toggle value={crashReports} onChange={setCrashReports} />} />
    </Group>
  );

  const versionText = useVersionText();
  const help = (
    <Group label={t('settings.group.help')} color={GROUP_COLORS.pink}>
      {/* The app log and the sound engine's log: Seas has no crash reporting, so these are how a problem gets found
          (copy or share them from here) */}
      <Row first left={<IconTile name="document-text" />} title={t('settings.log')} hint={t('settings.logHint')} onPress={() => push({ type: 'log' })} right={<Chevron />} />
      {/* Audio mode's log: shares the 8D / speed engine log */}
      <Row left={<IconTile name="pulse" />} title={t('am.logTitle')} onPress={() => Share.share({ message: fxLogText() || '(empty)' }).catch(() => {})} right={<Ionicons name="share-outline" size={18} color={textSecondary} />} />
      {/* Tap to share / copy it (handy when reporting a bug) */}
      <Row left={<IconTile name="information-circle" />} title={t('settings.version')} hint={versionText || '…'} onPress={() => versionText && Share.share({ message: `Seas ${versionText}` }).catch(() => {})} />
    </Group>
  );

  // Reset on its own at the bottom, in red
  const reset = (
    <Group label={t('settings.group.account')} color={GROUP_COLORS.coral}>
      <Row first danger left={<IconTile name="refresh" danger />} title={t('settings.reset')} hint={t('settings.resetHint')} onPress={confirmReset} />
    </Group>
  );

  const signOutButton = (
    <Tap
      kind="button"
      radius={14}
      shadow="self"
      onPress={signOut}
      style={[
        styles.signOut,
        pop ? solidShadow(1) : null, // 11/12 (Tyson): a light frost, no shadow
        pop ? { backgroundColor: GROUP_COLORS.coral } : null,
      ]}
    >
      {pop ? (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 14, borderWidth: 2.5, borderColor: '#111111' }]} />
      ) : (
        <FrostFill radius={14} />
      )}
      <Text style={{ color: pop ? '#111111' : '#E5484D', fontWeight: '700', fontSize: 15 }}>{t('settings.signOut')}</Text>
    </Tap>
  );

  const title = asPage ? (
    <>
      <PageHeader title={t('settings.title')} />
      <View style={{ height: 14 }} />
    </>
  ) : (
    <>
      <Text style={[styles.title, { color: text }, df]}>{t('settings.title')}</Text>
      <View style={{ height: 14 }} />
    </>
  );

  // Landscape (design B): left = profile + Appearance, right = Support, Playback, Privacy, Help. Each side scrolls on its own
  if (landscape) {
    return (
      <SplitPane
        leftWidth={Math.round(Math.min(320, Math.max(280, winW * 0.38)))}
        left={
          <>
            {title}
            {accountCard}
            {syncRow}
            {appearance}
          </>
        }
        right={
          <>
            {supportCard}
            {playback}
            {privacy}
            {help}
            {reset}
            {signOutButton}
          </>
        }
      />
    );
  }

  return (
    <GlassScroll y={scrollY}>
    <Animated.ScrollView
      showsVerticalScrollIndicator={false}
      onScroll={onScroll}
      scrollEventThrottle={16}
      contentContainerStyle={{
        paddingTop: pad.top + 16,
        paddingBottom: pad.bottom + pad.endPadding,
        paddingLeft: pad.left + 16,
        paddingRight: pad.right + 16,
      }}
    >
      {/* just rotated back to portrait: slide up into place (rotateEnter.ts) */}
      <Animated.View entering={enter(0, 'up')}>
        {title}
        {accountCard}
        {syncRow}
        {appearance}
        {supportCard}
        {playback}
        {privacy}
        {help}
        {reset}
        {signOutButton}
      </Animated.View>
    </Animated.ScrollView>
    </GlassScroll>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 20, borderCurve: 'continuous' },
  tile: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 30, fontWeight: '700' },
  avatar: { width: 56, height: 56, borderRadius: 28 },
  groupLabel: { fontSize: 13, fontWeight: '600', marginBottom: 8, marginLeft: 4 },
  popTag: { alignSelf: 'flex-start', marginLeft: 12, marginBottom: 8, borderRadius: 9, borderColor: '#111111', paddingHorizontal: 10, paddingVertical: 2 },
  popTagText: { color: '#111111', fontWeight: '900', fontSize: 13 },
  signOut: { marginTop: 26, paddingVertical: 16, borderRadius: 14, borderCurve: 'continuous', alignItems: 'center' },
});
