// Settings, design B (approved 10/12): the profile at the top, the Appearance group as four small live previews
// (theme, player, dock, app icon), and the Support card as a plain card like the others. Every piece follows the
// active theme: glass slab on Default, outlined card with a hard shadow on Pop.
import { IS_LAB } from '../data/variant';
import React from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Text } from './T';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../theme/ThemeProvider';
import { popMode, POP_THEME_NAMES } from '../theme/pop';
import { useT } from '../i18n';
import { FrostFill } from './kit/FrostFill';
import { GlassFill, glassShadow } from './Glass';
import { Tap } from './Tap';
import { APP_ICONS, SEASONAL_ICONS, WORD_PREVIEWS, appIconsAvailable, currentAppIcon, parseWordIcon } from '../data/appIcons';
import { useNavStack } from '../nav/Nav';

type ThemeT = ReturnType<typeof useTheme>['theme'];

// Card skin shared by the hero button, the tiles and the Support card
export function lookSkin(theme: ThemeT) {
  return theme.style === 'pop'
    ? { backgroundColor: popMode.fill, borderWidth: popMode.line, borderColor: popMode.ink, boxShadow: `${popMode.offset}px ${popMode.offset}px 0px ${popMode.shadow}` }
    : {}; // 11/12 (Tyson): the Settings tiles are a light frost, no shadow
}

// Top of Settings: avatar + name + "#tag" (and the listening streak when there is one), "Edit profile" on the right.
// Tapping the avatar or name opens my profile (Library tab), like the old account card.
export function ProfileHero({
  name,
  sub,
  avatar,
  onOpen,
  onEdit,
}: {
  name: string;
  sub: string;
  avatar: React.ReactNode;
  onOpen: () => void;
  onEdit: () => void;
}) {
  const { theme } = useTheme();
  const t = useT();
  const pop = theme.style === 'pop';
  const { text, textSecondary } = theme.colors;
  return (
    <View style={styles.hero}>
      <Tap kind="row" radius={16} onPress={onOpen} style={styles.heroMain}>
        {avatar}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ color: text, fontSize: 20, fontWeight: '600' }}>
            {name}
          </Text>
          <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 13, marginTop: 2 }}>
            {sub}
          </Text>
        </View>
      </Tap>
      <Tap kind="button" radius={pop ? 10 : 16} onPress={onEdit} style={[styles.edit, { borderRadius: pop ? 10 : 16 }, lookSkin(theme)]}>
        {!pop && <FrostFill radius={16} />}
        <Text style={{ color: text, fontSize: 13, fontWeight: '600' }}>{t('profile.editProfile')}</Text>
      </Tap>
    </View>
  );
}

// The icon the home screen shows, as a preview picture (dark variant on a dark theme) and a short name
function useIconNow(dark: boolean) {
  const stack = useNavStack();
  // re-read when a page closes: the App icon page may have changed it
  const id = React.useMemo(() => currentAppIcon(), [stack]); // eslint-disable-line react-hooks/exhaustive-deps
  const word = WORD_PREVIEWS[id ?? 'ZxalTeal'];
  if (word) return { src: dark ? word.dark : word.light, label: parseWordIcon(id)?.color ?? 'Teal' };
  const other = [...APP_ICONS, ...SEASONAL_ICONS].find((i) => i.id === id);
  return { src: other?.preview ?? WORD_PREVIEWS.ZxalTeal.light, label: other?.label ?? 'Teal' };
}

// A tiny phone screen in the current theme's colours: the room each preview draws in
function Mini({ children, bg }: { children?: React.ReactNode; bg?: string }) {
  const { theme } = useTheme();
  const pop = theme.style === 'pop';
  const uri = theme.background.type === 'image' && theme.background.uri ? theme.background.uri : '';
  return (
    <View
      style={[
        styles.mini,
        { backgroundColor: bg ?? theme.colors.bg, borderColor: pop ? popMode.ink : theme.colors.border, borderWidth: pop ? 1.5 : StyleSheet.hairlineWidth },
      ]}
    >
      {!bg && !!uri && <Image source={{ uri }} style={StyleSheet.absoluteFill} />}
      {children}
    </View>
  );
}

function ThemePreview() {
  const { theme } = useTheme();
  const { text, accent, surface } = theme.colors;
  return (
    <Mini>
      <View style={[styles.miniCard, { backgroundColor: surface }]} />
      <View style={[styles.line, { backgroundColor: text, opacity: 0.35, marginTop: 6 }]} />
      <View style={[styles.line, { backgroundColor: text, opacity: 0.35, width: '55%' }]} />
      <View style={[styles.dot, { backgroundColor: accent }]} />
    </Mini>
  );
}

function PlayerPreview() {
  const { theme } = useTheme();
  const { text, accent } = theme.colors;
  const vinyl = theme.player.look === 'vinyl';
  return (
    <Mini>
      {vinyl ? (
        <View style={styles.disc}>
          <View style={[styles.discLabel, { backgroundColor: accent }]} />
        </View>
      ) : (
        <View style={[styles.cover, { backgroundColor: accent }]} />
      )}
      <View style={[styles.line, { backgroundColor: text, opacity: 0.35, marginTop: 5 }]} />
      <View style={[styles.dot, { backgroundColor: text, bottom: 5 }]} />
    </Mini>
  );
}

function DockPreview() {
  const { theme } = useTheme();
  const { text } = theme.colors;
  const mode = theme.dock.mode;
  const fill = { backgroundColor: text, opacity: 0.32 };
  return (
    <Mini>
      {mode === 'apple' && <View style={[styles.dockMini, fill, { bottom: 15 }]} />}
      {mode === 'zyx' && <View style={[styles.bubble, fill]} />}
      <View
        style={[
          styles.dockBar,
          fill,
          mode === 'zyx' ? { borderRadius: 2, right: 16 } : mode === 'bar' ? { left: 0, right: 0, bottom: 0, height: 11, borderRadius: 0 } : null,
        ]}
      />
    </Mini>
  );
}

function IconPreview({ src }: { src: React.ComponentProps<typeof Image>['source'] }) {
  return (
    <View style={styles.iconRoom}>
      <Image source={src} style={styles.icon} />
    </View>
  );
}

// The Appearance group: four tiles side by side. Theme, Dock and Icon open their pages; Player switches
// Classic ↔ Vinyl in place (it only has two looks, so it never needed a page)
export function LookTiles({ onTheme, onDock, onIcon, onPlayer }: { onTheme: () => void; onDock: () => void; onIcon: () => void; onPlayer: () => void }) {
  const { theme } = useTheme();
  const t = useT();
  const pop = theme.style === 'pop';
  const dark = theme.colors.glassTint === 'dark';
  const icon = useIconNow(dark);
  const themeName = pop ? POP_THEME_NAMES[theme.pop.theme] : t(`preset.${theme.preset}` as never);
  const tiles: { key: string; title: string; value: string; preview: React.ReactNode; onPress: () => void; haptic?: 'select' }[] = [
    { key: 'theme', title: t('settings.theme'), value: themeName, preview: <ThemePreview />, onPress: onTheme },
    {
      key: 'player',
      title: t('settings.tile.player'),
      value: theme.player.look === 'vinyl' ? t('settings.playerVinyl') : IS_LAB && theme.player.look === 'halo' ? t('settings.playerHalo') : t('settings.playerClassic'),
      preview: <PlayerPreview />,
      onPress: onPlayer,
      haptic: 'select',
    },
    { key: 'dock', title: t('settings.dock'), value: theme.dock.mode === 'bar' ? t('settings.dockBar') : theme.dock.mode === 'apple' ? 'Apple' : 'Seas', preview: <DockPreview />, onPress: onDock },
  ];
  // hidden on builds without the native icon module (older installs that got this code by OTA update)
  if (appIconsAvailable()) tiles.push({ key: 'icon', title: t('settings.tile.icon'), value: icon.label, preview: <IconPreview src={icon.src} />, onPress: onIcon });
  return (
    <View style={styles.tiles}>
      {tiles.map((x) => (
        <Tap
          key={x.key}
          kind="button"
          radius={pop ? 12 : 16}
          haptic={x.haptic}
          onPress={x.onPress}
          style={[styles.tile, { borderRadius: pop ? 12 : 16 }, lookSkin(theme)]}
          accessibilityLabel={`${x.title}: ${x.value}`}
        >
          {!pop && <FrostFill radius={16} />}
          {x.preview}
          <Text numberOfLines={1} style={[styles.tileTitle, { color: theme.colors.text }]}>
            {x.title}
          </Text>
          <Text numberOfLines={1} style={[styles.tileValue, { color: theme.colors.textSecondary }]}>
            {x.value}
          </Text>
        </Tap>
      ))}
    </View>
  );
}

// Support Seas: the same card as the others, only the heart keeps a colour; a thin bar toward the next milestone
export function SupportCard({ hint, pct, amount, onPress }: { hint: string; pct: number | null; amount: string; onPress: () => void }) {
  const { theme } = useTheme();
  const t = useT();
  const pop = theme.style === 'pop';
  const { text, textSecondary } = theme.colors;
  return (
    <Tap kind="button" radius={pop ? 14 : 20} onPress={onPress} style={[styles.support, { borderRadius: pop ? 14 : 20 }, lookSkin(theme)]}>
      {!pop && <FrostFill radius={20} />}
      <View style={styles.supportTop}>
        <Ionicons name="heart" size={20} color="#FF6B8B" />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ color: text, fontSize: 15.5, fontWeight: '600' }}>{t('settings.support')}</Text>
          <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 13, marginTop: 2 }}>
            {hint}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={textSecondary} />
      </View>
      {pct != null && (
        <View style={styles.supportBottom}>
          <View style={[styles.track, { backgroundColor: theme.colors.border }]}>
            <View style={{ width: `${Math.round(pct * 100)}%`, height: '100%', borderRadius: 2, backgroundColor: text }} />
          </View>
          <Text style={{ color: textSecondary, fontSize: 12, fontVariant: ['tabular-nums'] }}>{amount}</Text>
        </View>
      )}
    </Tap>
  );
}

const styles = StyleSheet.create({
  hero: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  heroMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, minWidth: 0 },
  edit: { height: 34, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', borderCurve: 'continuous' },
  tiles: { flexDirection: 'row', gap: 8 },
  tile: { flex: 1, minWidth: 0, alignItems: 'center', paddingTop: 10, paddingBottom: 10, paddingHorizontal: 6, borderCurve: 'continuous' },
  tileTitle: { fontSize: 12.5, fontWeight: '500', marginTop: 8, maxWidth: '100%' },
  tileValue: { fontSize: 11.5, marginTop: 1, maxWidth: '100%' },
  mini: { width: 44, height: 60, borderRadius: 10, borderCurve: 'continuous', overflow: 'hidden', paddingHorizontal: 6, paddingTop: 7 },
  miniCard: { height: 18, borderRadius: 4 },
  line: { height: 3, borderRadius: 2, marginTop: 4 },
  dot: { position: 'absolute', left: 18, bottom: 7, width: 8, height: 8, borderRadius: 4 },
  cover: { height: 26, borderRadius: 5 },
  disc: { width: 28, height: 28, borderRadius: 14, alignSelf: 'center', backgroundColor: '#141414', alignItems: 'center', justifyContent: 'center' },
  discLabel: { width: 10, height: 10, borderRadius: 5 },
  dockBar: { position: 'absolute', left: 5, right: 5, bottom: 4, height: 8, borderRadius: 4 },
  dockMini: { position: 'absolute', left: 5, right: 5, height: 7, borderRadius: 4 },
  bubble: { position: 'absolute', right: 5, bottom: 4, width: 8, height: 8, borderRadius: 4 },
  iconRoom: { width: 44, height: 60, alignItems: 'center', justifyContent: 'center' },
  icon: { width: 42, height: 42, borderRadius: 10, borderCurve: 'continuous' },
  support: { marginTop: 14, padding: 14, borderCurve: 'continuous' },
  supportTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  supportBottom: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12, paddingLeft: 32 },
  track: { flex: 1, height: 3, borderRadius: 2, overflow: 'hidden' },
});
