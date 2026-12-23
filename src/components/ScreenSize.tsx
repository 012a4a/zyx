import React, { createContext, useCallback, useContext, useState } from 'react';
import { LayoutChangeEvent, useWindowDimensions, View } from 'react-native';

// The REAL size of the area the app draws in (measured by the root view's onLayout), used instead of useWindowDimensions.
// Why: on Android the "window" often leaves out the navigation bar / notch (and every phone and Android version counts differently),
// while the app draws edge-to-edge down to the bottom → the player, effects... came out shorter than the screen,
// leaving a gap at the bottom. Measuring the root view is right on every phone and screen ratio.
type Size = { width: number; height: number };
const SizeContext = createContext<Size | null>(null);

export function ScreenSizeProvider({ children }: { children: React.ReactNode }) {
  const win = useWindowDimensions();
  const [size, setSize] = useState<Size | null>(null);
  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize((s) => (s && Math.abs(s.width - width) < 0.5 && Math.abs(s.height - height) < 0.5 ? s : { width, height }));
  }, []);
  // Not measured yet on the first render: use the window size for now
  const value = size ?? { width: win.width, height: win.height };
  return (
    <View style={{ flex: 1 }} onLayout={onLayout}>
      <SizeContext.Provider value={value}>{children}</SizeContext.Provider>
    </View>
  );
}

export function useScreenSize(): Size {
  const ctx = useContext(SizeContext);
  const win = useWindowDimensions();
  return ctx ?? { width: win.width, height: win.height };
}
