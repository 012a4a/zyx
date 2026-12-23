// One motion vocabulary for the whole app (polish pass 08/12). Before this, every file carried its own copy of the
// same curve and its own durations. Import from here instead of writing a new bezier.
//
//   press feedback            100–150 ms   (Tap owns this: SQUISH spring, starts on press-in)
//   small state change        150–200 ms   DUR.small + EASE_OUT (toggles, chips, highlights)
//   something entering        220–260 ms   DUR.enter + EASE_OUT
//   something leaving         ~2/3 of the enter time, DUR.exit + EASE_OUT (exits are faster than entrances)
//   moving / morphing on screen            EASE_IN_OUT
//   sheets, drawers, pages                 EASE_SHEET, or SPRING_SETTLE when a finger let go of it
//
// Bounce: only when a finger gave the thing momentum (SPRING_FLICK with the release velocity). Anything that appears on
// its own (popups, menus, toasts) settles with no overshoot. Never ease-in on UI: it delays the moment being watched.
import { Easing, withTiming } from 'react-native-reanimated';

export const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1); // entering, leaving, most state changes
export const EASE_IN_OUT = Easing.bezier(0.77, 0, 0.175, 1); // things that move while staying on screen
export const EASE_SHEET = Easing.bezier(0.32, 0.72, 0, 1); // iOS sheet / push curve

export const DUR = { press: 120, small: 180, enter: 240, exit: 160 } as const;

// Springs in Apple's two designer parameters (Reanimated takes them directly)
export const SPRING_SETTLE = { duration: 300, dampingRatio: 1 } as const; // comes to rest, no overshoot
export const SPRING_FLICK = { duration: 400, dampingRatio: 0.8 } as const; // after a drag: add `velocity`

export const timing = {
  small: { duration: DUR.small, easing: EASE_OUT },
  enter: { duration: DUR.enter, easing: EASE_OUT },
  exit: { duration: DUR.exit, easing: EASE_OUT },
} as const;

// Entrance for popups, menus and cards that appear on their own: 96 % → 100 % with a fade, no overshoot.
// Use as `entering={popIn}`; reduced motion is handled by Reanimated's layout animation config (fade only).
export const popIn = () => {
  'worklet';
  const ease = Easing.bezier(0.23, 1, 0.32, 1);
  return {
    initialValues: { opacity: 0, transform: [{ scale: 0.96 }] },
    animations: { opacity: withTiming(1, { duration: 220, easing: ease }), transform: [{ scale: withTiming(1, { duration: 240, easing: ease }) }] },
  };
};
