// Tap — the one press feel for the whole app (05/12). Same spring as the dock squish (stiffness 600, damping 28):
// the answer starts the moment the finger lands (press-in), not when it lifts.
//
//   kind 'button'  Pop: the face slides down onto its hard shadow while the shadow stays still (like a key).
//                  Glass: shrinks to 0.94.
//   kind 'card'    Pop: same slide. Glass: shrinks to 0.98 (big things move less).
//   kind 'row'     list rows: no movement, only a soft ink highlight fades in behind the content.
//
// shadow 'self'  the Pop hard shadow belongs to this view (like PopButton): Tap draws and animates it.
// shadow 'fill'  a GlassFill inside draws the shadow: pass the `press` value given to children into <GlassFill press={p}>.
// shadow 'none'  nothing to sink onto: Pop falls back to the glass shrink.
//
// A very quick tap still shows a full press (the face reaches the bottom before it comes back).
// Reduced motion: no movement, the soft highlight instead (never touches opacity, so disabled looks stay). Haptics fire on commit (onPress), never on press-in.
// Everything runs on the UI thread; the press never re-renders React.
import React from 'react';
import { PressScaleCtx } from './pressScale';
import { Pressable, StyleSheet, type PressableProps, type StyleProp, View, type ViewStyle } from 'react-native';
import { hapticPress, hapticSnap, hapticTick } from './haptics';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSequence, withSpring, withTiming, type SharedValue } from 'react-native-reanimated';
import { popMode } from '../theme/pop';
import { popShadowOffset } from './Glass';

export const SQUISH = { stiffness: 600, damping: 28, mass: 1 };
const APressable = Animated.createAnimatedComponent(Pressable);

type TapKind = 'button' | 'card' | 'row';
export type TapHaptic = 'select' | 'light' | 'medium';

// One haptic helper for the app (haptics.ts: lazy, never throws)
export function haptic(kind: TapHaptic) {
  if (kind === 'select') hapticTick();
  else if (kind === 'light') hapticSnap();
  else hapticPress();
}

type Props = Omit<PressableProps, 'style' | 'children'> & {
  kind?: TapKind;
  radius?: number;
  shadow?: 'self' | 'fill' | 'none';
  haptic?: TapHaptic | false;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode | ((press: SharedValue<number>) => React.ReactNode);
  ref?: React.Ref<React.ComponentRef<typeof View>>; // React 19: a plain prop, e.g. for measureInWindow
  // Pop boxes that keep their own shadow size / colour (player buttons, song rows): these replace the theme's values
  popOffset?: number;
  popColor?: string;
};

export function Tap({ kind = 'button', radius = 14, shadow = 'none', haptic: hk = false, style, children, onPressIn, onPressOut, onPress, disabled, ref, popOffset, popColor, ...rest }: Props) {
  const reduced = useReducedMotion();
  const p = useSharedValue(0);
  const pop = popMode.on;
  const o = shadow === 'none' ? 0 : popOffset != null ? popOffset : pop && popMode.offset ? popShadowOffset(radius) : 0;
  const sink = kind !== 'row' && o > 0; // Pop with a hard shadow: slide onto it
  const ownShadow = sink && shadow === 'self';
  const shrink = kind === 'button' ? 0.06 : kind === 'card' ? 0.02 : 0;
  const shadowColor = popColor ?? popMode.shadow;

  const animated = useAnimatedStyle(() => {
    const v = p.get();
    if (reduced) return {}; // reduced motion: only the highlight below
    if (sink) {
      const d = o * v;
      return ownShadow
        ? { transform: [{ translateX: d }, { translateY: d }], boxShadow: `${o - d}px ${o - d}px 0px ${shadowColor}` }
        : { transform: [{ translateX: d }, { translateY: d }] };
    }
    if (shrink) return { transform: [{ scale: 1 - shrink * v }] };
    return {};
  });
  const highlight = useAnimatedStyle(() => ({ opacity: p.get() }));
  const pressScale = React.useMemo(() => ({ v: p, shrink: reduced || sink ? 0 : shrink }), [p, reduced, sink, shrink]);

  return (
    <APressable
      // An animated style leaves its last values on the native view when a key stops being returned: after switching
      // Pop → glass the Pop hard shadow (boxShadow) stayed on every button (Home bento, 05/12). Remount when the press look changes
      key={sink ? `sink${o}` : 'plain'}
      ref={ref}
      accessibilityRole="button"
      disabled={disabled}
      // Rows sit in scrolling lists: wait a moment before lighting up, so a finger that starts a scroll on a row
      // doesn't light it (the scroll takes the touch before the delay ends). iOS lists do the same (07/12)
      unstable_pressDelay={kind === 'row' ? 110 : undefined}
      onPressIn={(e) => {
        p.set(reduced ? withTiming(1, { duration: 90 }) : withSpring(1, SQUISH));
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        // a quick tap must still read as a press: finish going down, then spring back
        const now = p.get();
        p.set(reduced ? withTiming(0, { duration: 140 }) : now < 0.6 ? withSequence(withTiming(1, { duration: 70 }), withSpring(0, SQUISH)) : withSpring(0, SQUISH));
        onPressOut?.(e);
      }}
      onPress={(e) => {
        if (hk) haptic(hk);
        onPress?.(e);
      }}
      style={[ownShadow ? { boxShadow: `${o}px ${o}px 0px ${shadowColor}` } : null, style, animated]}
      {...rest}
    >
      {(kind === 'row' || reduced) && <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, backgroundColor: pop ? 'rgba(17,17,17,0.07)' : 'rgba(127,127,127,0.14)' }, highlight]} />}
      <PressScaleCtx.Provider value={pressScale}>{typeof children === 'function' ? children(p) : children}</PressScaleCtx.Provider>
    </APressable>
  );
}
