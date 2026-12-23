// Top artists card (Tyson 07/12, from the "Olivia Beits" reference): the artist's photo fills a tall card, the lower
// part fades to dark, the name sits big in the middle with a small line under it, then a wide Follow button and a
// round play button. Tapping the card opens the artist page.
import { skinMode } from '../../theme/skin';
import { PixelRatio, StyleSheet, View } from 'react-native';
import { Text } from '../T';
import { LinearGradient } from 'expo-linear-gradient';
import { BlurView } from 'expo-blur';
import { Ionicons } from '@expo/vector-icons';
import { SmartImage } from '../Cover';
import { Tap } from '../Tap';
import { useTheme } from '../../theme/ThemeProvider';
import { popMode } from '../../theme/pop';
import { coverEdge } from './pill';

export const ARTIST_W = 262;
const H = 340;
const R = 30;
const BTN = 46;

export function ArtistCard({ name, sub, thumb, following, followLabel, followingLabel, onPress, onFollow, onPlay }: {
  name: string;
  sub: string;
  thumb?: string;
  following: boolean;
  followLabel: string;
  followingLabel: string;
  onPress: () => void;
  onFollow: () => void;
  onPlay: () => void;
}) {
  const { theme } = useTheme();
  const pop = popMode.on;
  const mat = skinMode.id === 'material';
  const edge = coverEdge(R);
  const ink = popMode.ink;
  const followStyle = pop
    ? { backgroundColor: following ? '#FFFFFF' : theme.colors.accent, borderWidth: 2.5, borderColor: ink }
    : following
      ? { backgroundColor: 'rgba(255,255,255,0.16)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.4)' }
      : { backgroundColor: '#FFFFFF' };
  const followText = pop ? (following ? ink : theme.colors.onAccent) : following ? '#FFFFFF' : '#111111';
  const roundStyle = pop
    ? { backgroundColor: '#FFFFFF', borderWidth: 2.5, borderColor: ink }
    : { backgroundColor: 'rgba(255,255,255,0.10)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.3)', overflow: 'hidden' as const };
  return (
    <Tap kind="card" radius={R} onPress={onPress} accessibilityLabel={name} style={[styles.card, edge]}>
      <View style={[StyleSheet.absoluteFill, { borderRadius: R - edge.borderWidth, overflow: 'hidden', backgroundColor: theme.colors.surface }]}>
        {thumb ? <SmartImage url={thumb} size={Math.round(H * PixelRatio.get())} style={StyleSheet.absoluteFill} /> : (
          <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
            <Ionicons name="person" size={64} color={theme.colors.textSecondary} />
          </View>
        )}
        {/* the reference blurs the lower half; a fade costs nothing per frame and keeps the name readable */}
        <LinearGradient colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.35)', 'rgba(0,0,0,0.78)']} locations={[0.35, 0.6, 1]} style={StyleSheet.absoluteFill} pointerEvents="none" />
        <View style={styles.bottom}>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={styles.name}>{name}</Text>
          <Text numberOfLines={1} style={styles.sub}>{sub}</Text>
          <View style={styles.row}>
            <Tap kind="button" radius={BTN / 2} haptic="select" onPress={onFollow} accessibilityState={{ selected: following }} style={[styles.follow, followStyle]}>
              <Text style={[styles.followText, { color: followText }]}>{following ? followingLabel : followLabel}</Text>
            </Tap>
            <Tap kind="button" radius={BTN / 2} onPress={onPlay} accessibilityLabel={`${name} mix`} style={[styles.round, roundStyle, mat && { borderRadius: 14, backgroundColor: theme.colors.accent }]}>
              {/* 11/12 (Tyson): a light frosted disc, a little see-through (only this button gets a blur on the card) */}
              {!pop && !skinMode.id && <BlurView intensity={14} tint="dark" style={[StyleSheet.absoluteFill, { borderRadius: BTN / 2, overflow: 'hidden' }]} />}
              <Ionicons name="play" size={18} color={pop ? ink : mat ? theme.colors.onAccent : '#FFFFFF'} style={{ marginLeft: 2 }} />
            </Tap>
          </View>
        </View>
      </View>
    </Tap>
  );
}

const styles = StyleSheet.create({
  card: { width: ARTIST_W, height: H, borderCurve: 'continuous' },
  bottom: { position: 'absolute', left: 14, right: 14, bottom: 14, alignItems: 'center' },
  name: { color: '#FFFFFF', fontSize: 26, fontWeight: '700', letterSpacing: -0.4, textAlign: 'center' },
  sub: { color: 'rgba(255,255,255,0.72)', fontSize: 13, marginTop: 2 },
  row: { flexDirection: 'row', gap: 8, alignSelf: 'stretch', marginTop: 14 },
  follow: { flex: 1, height: BTN, borderRadius: BTN / 2, alignItems: 'center', justifyContent: 'center' },
  followText: { fontSize: 15, fontWeight: '700' },
  round: { width: BTN, height: BTN, borderRadius: BTN / 2, alignItems: 'center', justifyContent: 'center' },
});
