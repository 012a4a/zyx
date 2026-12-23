
import { PixelRatio, StyleSheet, View } from 'react-native';
import { Text } from '../T';
import { Ionicons } from '@expo/vector-icons';
import { SmartImage } from '../Cover';
import { Tap } from '../Tap';
import { useTheme } from '../../theme/ThemeProvider';
import { coverEdge } from './pill';

const W = 132;
const H = 150;
const R = 22;
const LAND_W = 108;
const LAND_H = 122;

export function RecentCard({ title, subtitle, pill, thumb, icon, iconBg, onPress, onLongPress }: {
  title: string;
  subtitle?: string;
  pill?: string;
  thumb?: string;
  icon?: keyof typeof Ionicons.glyphMap; // no cover (Liked Songs, a playlist without art)
  iconBg?: string;
  onPress: () => void;
  onLongPress?: () => void;
}) {
  const { theme, landscape } = useTheme();
  const edge = coverEdge(R);
  // sideways the screen is short: a smaller card (10/12, the upright size took a third of the height)
  const w = landscape ? LAND_W : W;
  const h = landscape ? LAND_H : H;
  return (
    <Tap kind="card" radius={R} onPress={onPress} onLongPress={onLongPress} style={{ width: w }}>
      <View style={[styles.art, { width: w, height: h }, edge]}>
        <View style={[StyleSheet.absoluteFill, { borderRadius: R - (edge.borderWidth ?? 0), overflow: 'hidden', backgroundColor: iconBg ?? theme.colors.surface, alignItems: 'center', justifyContent: 'center' }]}>
          {thumb ? <SmartImage url={thumb} size={Math.round(H * PixelRatio.get())} style={StyleSheet.absoluteFill} /> : <Ionicons name={icon ?? 'musical-notes'} size={40} color={iconBg ? '#FFFFFF' : theme.colors.textSecondary} />}
        </View>
      </View>
      <Text numberOfLines={1} style={[styles.title, { color: theme.colors.text }]}>{title}</Text>
      {!!(subtitle || pill) && <Text numberOfLines={1} style={[styles.sub, { color: theme.colors.textSecondary }]}>{subtitle || pill}</Text>}
    </Tap>
  );
}

const styles = StyleSheet.create({
  art: { width: W, height: H, borderCurve: 'continuous' },
  title: { fontSize: 13, fontWeight: '700', marginTop: 8, paddingHorizontal: 4 },
  sub: { fontSize: 11, marginTop: 1, paddingHorizontal: 4 },
});
