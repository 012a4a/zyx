import React from 'react';
import Animated, { FadeInDown } from 'react-native-reanimated';

// List rows appear one after another from below when a page opens (first ~14 rows only, later rows show at once)
export function Stagger({ i, children }: { i: number; children: React.ReactNode }) {
  if (i > 14) return <>{children}</>;
  return <Animated.View entering={FadeInDown.delay(i * 35).duration(260)}>{children}</Animated.View>;
}
