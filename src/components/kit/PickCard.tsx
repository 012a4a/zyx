
import { PixelRatio, StyleSheet, View } from 'react-native';
import { Text } from '../T';
import { SmartImage } from '../Cover';
import { Tap } from '../Tap';
import { useTheme } from '../../theme/ThemeProvider';
import { coverEdge } from './pill';

export const PICK_W = 170;
const R = 24;

export function PickCard({ title, subtitle, pill, thumb, onPress, width = PICK_W }: { title: string; subtitle?: string; pill?: string; thumb?: string; onPress: () => void; width?: number }) {
  const { theme } = useTheme();
  const edge = coverEdge(R);
  return (
    <Tap kind="card" radius={R} onPress={onPress} style={{ width }}>
      <View style={[styles.art, { width, height: width }, edge]}>
        <View style={[StyleSheet.absoluteFill, { borderRadius: R - edge.borderWidth, overflow: 'hidden', backgroundColor: theme.colors.surface }]}>
          {thumb ? <SmartImage url={thumb} size={Math.round(width * PixelRatio.get())} style={StyleSheet.absoluteFill} /> : null}
        </View>
      </View>
      <Text numberOfLines={1} style={[styles.title, { color: theme.colors.text }]}>{title}</Text>
      {!!(subtitle || pill) && <Text numberOfLines={1} style={[styles.sub, { color: theme.colors.textSecondary }]}>{subtitle || pill}</Text>}
    </Tap>
  );
}

const styles = StyleSheet.create({
  art: { width: PICK_W, height: PICK_W, borderCurve: 'continuous' },
  title: { fontSize: 14, fontWeight: '700', marginTop: 8, paddingHorizontal: 4 },
  sub: { fontSize: 12, marginTop: 1, paddingHorizontal: 4 },
});
