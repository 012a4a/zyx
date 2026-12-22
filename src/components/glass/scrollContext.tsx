import React, { createContext, useContext } from 'react';
import { useAnimatedReaction, type SharedValue } from 'react-native-reanimated';

// The scroll offset of the list a glass sits in (Lens.tsx). Reading the glass's screen position with measure() while the
// list scrolls gave stale positions (06/12: Home cards turned grey right after a scroll and only caught up when it
// stopped). With this, a glass measures itself only when the list is still, and while it scrolls moves by the live offset.
const Ctx = createContext<SharedValue<number> | null>(null);
export const useGlassScroll = () => useContext(Ctx);
export function GlassScroll({ y, children }: { y: SharedValue<number>; children: React.ReactNode }) {
  return <Ctx.Provider value={y}>{children}</Ctx.Provider>;
}
