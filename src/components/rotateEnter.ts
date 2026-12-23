// "Settle into place" effect right after rotating (portrait ⇄ landscape), shared by the tabs (Home has its own per-block version).
// Rotating changes the layout completely (one column ⇄ two) so blocks are rebuilt from scratch → they used to "jump" to the new spot.
// Now for ~0.9 s after rotating, newly built blocks spring into place, staggered 45 ms apart:
// portrait slides up from below, landscape left column from the left, right column from the right. Normal app open / tab switch doesn't run it.
// ONLY slides, no fade (a fading frame used to kill the glass — see Glass.tsx)
import { useReducedMotion, withDelay, withSpring } from 'react-native-reanimated';

let lastLand: boolean | null = null;
let rotatedAt = 0;

// Called when ThemeProvider computes the orientation (before inner screens rebuild)
export function noteOrientation(land: boolean) {
  if (lastLand !== null && lastLand !== land) rotatedAt = Date.now();
  lastLand = land;
}

type EnterFrom = 'up' | 'left' | 'right';

// Returns enter(i, from) for an Animated.View `entering`; outside of just-rotated returns undefined (no effect)
export function useRotateEnter() {
  const reduced = useReducedMotion();
  const settling = !reduced && Date.now() - rotatedAt < 900;
  return (i: number, from: EnterFrom) => {
    if (!settling) return undefined;
    const dx = from === 'left' ? -60 : from === 'right' ? 60 : 0;
    const dy = from === 'up' ? 40 : 0;
    const delay = i * 45;
    return () => {
      'worklet';
      const cfg = { damping: 15, stiffness: 170, mass: 0.9 };
      return {
        initialValues: { transform: [{ translateX: dx }, { translateY: dy }] },
        animations: { transform: [{ translateX: withDelay(delay, withSpring(0, cfg)) }, { translateY: withDelay(delay, withSpring(0, cfg)) }] },
      };
    };
  };
}
