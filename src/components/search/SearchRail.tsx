
import { StyleSheet, View } from 'react-native';
import { Text } from '../T';
import { useTheme } from '../../theme/ThemeProvider';
import { Tap } from '../Tap';

export const RAIL_W = 34;

export function SearchRail<T extends string>({ items, value, onChange }: { items: { id: T; label: string }[]; value: T; onChange: (id: T) => void }) {
  const { theme } = useTheme();
  const { text, textSecondary, accent } = theme.colors;
  return (
    <View style={styles.rail}>
      {items.map((it) => {
        const on = it.id === value;
        // the text is turned a quarter left; the slot is as tall as the label is long (about 8 pt per letter)
        const h = Math.max(56, it.label.length * 8.6 + 18);
        return (
          <Tap key={it.id} kind="row" radius={12} haptic="select" onPress={() => on || onChange(it.id)} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={it.label} style={{ width: RAIL_W, height: h }}>
            <Text
              numberOfLines={1}
              style={[
                styles.label,
                { width: h, left: (RAIL_W - h) / 2, top: h / 2 - 10, color: on ? text : textSecondary, opacity: on ? 1 : 0.75 },
              ]}
            >
              {it.label}
            </Text>
            {on && <View style={[styles.bar, { backgroundColor: accent, top: h / 2 - 11 }]} />}
          </Tap>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  rail: { width: RAIL_W, gap: 6 },
  label: { position: 'absolute', height: 20, textAlign: 'center', fontSize: 13.5, fontWeight: '700', transform: [{ rotate: '-90deg' }] },
  bar: { position: 'absolute', right: -4, width: 3, height: 22, borderRadius: 2 },
});
