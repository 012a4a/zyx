
import { View, type ViewStyle } from 'react-native';
import { skinMode } from '../../theme/skin';

export const DOT_RED = () => (skinMode.dark ? '#FF453A' : '#D42E24');

export function DotMark({ on, size = 5, style }: { on: boolean; size?: number; style?: ViewStyle }) {
  if (skinMode.id !== 'dot' || !on) return null;
  return <View pointerEvents="none" style={[{ position: 'absolute', width: size, height: size, borderRadius: size / 2, backgroundColor: DOT_RED() }, style]} />;
}
