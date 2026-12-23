import React from 'react';
import { StyleSheet } from 'react-native';
import Animated, { SharedValue, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

// Overscroll bounce at the top of the page (iOS style): content follows the finger down and springs back on release.
// The header cover / background STRETCHES with the finger (top edge pinned to the screen top), so no gap shows above.
// Usage:
//   const { scrollY, onScroll } = useStretchScroll();
//   <Animated.ScrollView onScroll={onScroll} scrollEventThrottle={16}> ... <StretchyBg scrollY={scrollY} height={H}>image</StretchyBg>
// Android has no bounce like this (it stretches the whole page itself, Android 12+ style), so only iOS stretches the image.

export function useStretchScroll() {
  const scrollY = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollY.value = e.contentOffset.y;
  });
  return { scrollY, onScroll };
}

// Overlay filling the parent (absoluteFill). height = parent height (to compute the stretch)
export function StretchyBg({ scrollY, height, children }: { scrollY: SharedValue<number>; height: number; children: React.ReactNode }) {
  const style = useAnimatedStyle(() => {
    const pull = Math.min(0, scrollY.value); // negative while overscrolling past the top
    if (pull === 0 || height <= 0) return { transform: [{ translateY: 0 }, { scale: 1 }] };
    return { transform: [{ translateY: pull }, { scale: (height - pull) / height }] };
  });
  return <Animated.View style={[StyleSheet.absoluteFill, styles.origin, style]}>{children}</Animated.View>;
}

const styles = StyleSheet.create({ origin: { transformOrigin: 'top' } });
