// A number that changes without a jump cut (polish pass 08/12): when the value changes, the new one rises 6 pt into
// place with a short fade. Nothing on first show. Reduce Motion: plain swap. Digits use tabular figures so the text
// keeps its width while counting.
import { useEffect, useRef } from 'react';
import { type StyleProp, type TextStyle } from 'react-native';
import { AText } from './T';
import { Easing, useReducedMotion, withTiming } from 'react-native-reanimated';

const rise = () => {
  'worklet';
  const ease = Easing.bezier(0.23, 1, 0.32, 1);
  return {
    initialValues: { opacity: 0, transform: [{ translateY: 6 }] },
    animations: { opacity: withTiming(1, { duration: 180, easing: ease }), transform: [{ translateY: withTiming(0, { duration: 180, easing: ease }) }] },
  };
};

export function Count({ value, style, prefix = '', suffix = '' }: { value: number | string; style?: StyleProp<TextStyle>; prefix?: string; suffix?: string }) {
  const reduced = useReducedMotion();
  const first = useRef(true);
  useEffect(() => {
    first.current = false;
  }, []);
  return (
    <AText key={String(value)} entering={first.current || reduced ? undefined : rise} style={[{ fontVariant: ['tabular-nums'] }, style]}>
      {prefix}
      {value}
      {suffix}
    </AText>
  );
}
