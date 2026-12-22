import React from 'react';
import Animated, { FadeIn } from 'react-native-reanimated';

// Seas has no accounts and no start-up questions (ZYX's country / age / occupation answers only went to its server):
// the app opens straight away.
export function AuthGate({ children }: { children: React.ReactNode }) {
  return (
    <Animated.View entering={FadeIn.duration(350)} style={{ flex: 1 }}>
      {children}
    </Animated.View>
  );
}
