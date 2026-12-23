
import { Platform, StyleSheet } from 'react-native';
import Animated, { interpolate, useAnimatedStyle } from 'react-native-reanimated';
import { BlurView } from 'expo-blur';
import { playerProgress } from './PlayerTransition';
import { useTheme } from '../theme/ThemeProvider';
import { skinMode } from '../theme/skin';

// Blur layer between the background (tab, snow / leaf / fish / coffee effects) and the player.
// The blur follows how far the player is open: opening blurs gradually, closing goes from blurred back to sharp.
// iPhone: real frosted glass. Android: a blurred background-colour overlay (real blur on Android is heavy and glitchy over Skia)
export function BackdropBlur() {
  const { theme } = useTheme();
  const style = useAnimatedStyle(() => {
    const v = playerProgress.value;
    // Blurs a little faster than the player opens; on close it stays blurred a bit longer before going sharp
    return { opacity: interpolate(v, [0, 0.55], [0, 1], 'clamp') };
  });
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, style]}>
      {Platform.OS === 'ios' && !skinMode.id ? (
        <BlurView intensity={45} tint={theme.colors.statusBar === 'light-content' ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
      ) : (
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: theme.background.color, opacity: 0.7 }]} />
      )}
    </Animated.View>
  );
}
