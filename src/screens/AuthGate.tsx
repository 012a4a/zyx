import React, { useState } from 'react';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useAboutDone } from '../data/about';
import { AboutFlow } from './onboarding/Flow';

// Seas has no accounts: the first time the app opens it asks the three questions (country, age group, occupation),
// whose answers shape the music suggestions, then opens the app. They are asked once per phone.
export function AuthGate({ children }: { children: React.ReactNode }) {
  const aboutDone = useAboutDone();
  const [ask, setAsk] = useState(() => !aboutDone);
  if (ask && !aboutDone) return <AboutFlow base={0} onDone={() => setAsk(false)} />;
  return (
    <Animated.View entering={FadeIn.duration(350)} style={{ flex: 1 }}>
      {children}
    </Animated.View>
  );
}
