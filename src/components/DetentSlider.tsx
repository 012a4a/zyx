import { useEffect, useRef } from 'react';
import { View } from 'react-native';
import { GestureDetector, useCompetingGestures, usePanGesture, useTapGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { hapticTick } from './haptics';

// Slider with a few fixed stops (speed: Slowed · Original · Sped up · Nightcore). Runs on the UI thread.
//  - drag: the thumb follows the finger, a light tick each time it passes a stop, on release it springs onto the
//    nearest stop and onSelect fires once
//  - tap anywhere on the bar: jumps to the nearest stop
//  - onPreview: the stop under the finger while dragging (only when it changes), e.g. to update a label
// Each stop is a separate value for the screen reader (adjustable: swipe up / down)
const THUMB = 24;
// 08/12 (Tyson: the thumb bounced too much between stops): critically damped, settles without overshoot
const SPRING = { duration: 260, dampingRatio: 1 };

export function DetentSlider({
  count,
  index,
  onSelect,
  onPreview,
  labels,
  fill = '#FFFFFF',
  track = 'rgba(255,255,255,0.22)',
  dot = 'rgba(255,255,255,0.5)',
  thumb = '#FFFFFF',
  skin,
}: {
  count: number;
  index: number;
  onSelect: (i: number) => void;
  onPreview?: (i: number) => void;
  labels?: string[];
  fill?: string;
  track?: string;
  dot?: string;
  thumb?: string;
  // Dot: a pressed-in groove with a raised knob. Material: a thick track split by a gap around a bar handle
  // (gap = the colour of the surface the slider lies on)
  skin?: { kind: 'dot'; grooveShadow?: string; knobShadow?: string } | { kind: 'material'; gap: string };
}) {
  const n = Math.max(2, count);
  const len = useSharedValue(1); // usable length = width - THUMB (thumb centre runs from THUMB/2 to width - THUMB/2)
  const pos = useSharedValue(index / (n - 1)); // 0..1
  const held = useSharedValue(0);
  const start = useSharedValue(0);
  const cur = useSharedValue(index); // stop under the finger
  const busy = useRef(false);

  useEffect(() => {
    if (busy.current) return;
    cur.value = index;
    pos.value = withSpring(index / (n - 1), SPRING);
  }, [index, n, pos, cur]);

  const cb = useRef({ onSelect, onPreview });
  cb.current = { onSelect, onPreview };
  const select = (i: number) => {
    busy.current = false;
    cb.current.onSelect(i);
  };
  const preview = (i: number) => cb.current.onPreview?.(i);
  const grab = () => (busy.current = true);

  const nearest = (p: number) => {
    'worklet';
    return Math.max(0, Math.min(n - 1, Math.round(p * (n - 1))));
  };
  const toP = (x: number) => {
    'worklet';
    return Math.max(0, Math.min(1, (x - THUMB / 2) / len.value));
  };
  const follow = (p: number) => {
    'worklet';
    pos.value = p;
    const i = nearest(p);
    if (i !== cur.value) {
      cur.value = i;
      scheduleOnRN(hapticTick);
      scheduleOnRN(preview, i);
    }
  };
  const land = (i: number) => {
    'worklet';
    held.value = withSpring(0, SPRING);
    pos.value = withSpring(i / (n - 1), SPRING);
    scheduleOnRN(select, i);
  };

  const pan = usePanGesture({
    activeOffsetX: [-4, 4],
    failOffsetY: [-14, 14],
    onActivate: (e) => {
      'worklet';
      scheduleOnRN(grab);
      held.value = withSpring(1, SPRING);
      start.value = toP(e.x);
      follow(start.value);
    },
    onUpdate: (e) => {
      'worklet';
      follow(Math.max(0, Math.min(1, start.value + e.translationX / len.value)));
    },
    onDeactivate: () => {
      'worklet';
      land(nearest(pos.value));
    },
  });
  const tap = useTapGesture({
    onDeactivate: (e) => {
      'worklet';
      if (e.canceled) return;
      const i = nearest(toP(e.x));
      if (i !== cur.value) {
        cur.value = i;
        scheduleOnRN(hapticTick);
        scheduleOnRN(preview, i);
      }
      land(i);
    },
  });
  const gesture = useCompetingGestures(pan, tap);

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: pos.value * len.value }, { scale: 1 + 0.15 * held.value }],
  }));
  const fillStyle = useAnimatedStyle(() => ({ transform: [{ translateX: (pos.value - 1) * len.value }] }));

  const label = labels?.[index];
  return (
    <GestureDetector gesture={gesture}>
      <View
        collapsable={false}
        onLayout={(e) => (len.value = Math.max(1, e.nativeEvent.layout.width - THUMB))}
        style={{ height: 40, justifyContent: 'center' }}
        accessible
        accessibilityRole="adjustable"
        accessibilityValue={{ min: 0, max: n - 1, now: index, text: label }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(ev) => {
          const next = ev.nativeEvent.actionName === 'increment' ? Math.min(n - 1, index + 1) : Math.max(0, index - 1);
          if (next !== index) onSelect(next);
        }}
      >
        {/* track, inset by half a thumb so the stops sit under the thumb's centre */}
        <View
          pointerEvents="none"
          style={[
            { marginHorizontal: THUMB / 2, height: 4, borderRadius: 2, backgroundColor: track, overflow: 'hidden' },
            skin?.kind === 'dot' ? { height: 14, borderRadius: 7, boxShadow: skin.grooveShadow } : skin?.kind === 'material' ? { height: 16, borderRadius: 8 } : null,
          ]}
        >
          <Animated.View style={[{ position: 'absolute', left: 0, top: 0, bottom: 0, right: 0, backgroundColor: fill }, fillStyle]} />
        </View>
        {/* stop dots */}
        <View pointerEvents="none" style={{ position: 'absolute', left: THUMB / 2, right: THUMB / 2, top: 0, bottom: 0 }}>
          {Array.from({ length: n }, (_, i) => (
            <View
              key={i}
              style={
                skin
                  ? { position: 'absolute', top: 20 - 2, left: `${(i / (n - 1)) * 100}%`, marginLeft: i === 0 ? 5 : i === n - 1 ? -9 : -2, width: 4, height: 4, borderRadius: 2, backgroundColor: dot }
                  : { position: 'absolute', top: 20 - 4, left: `${(i / (n - 1)) * 100}%`, marginLeft: -4, width: 8, height: 8, borderRadius: 4, backgroundColor: dot }
              }
            />
          ))}
        </View>
        {skin?.kind === 'material' ? (
          <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, width: THUMB, height: 40, alignItems: 'center', justifyContent: 'center' }, thumbStyle]}>
            <View style={{ position: 'absolute', width: 16, height: 16, backgroundColor: skin.gap }} />
            <View style={{ width: 4, height: 40, borderRadius: 2, backgroundColor: thumb }} />
          </Animated.View>
        ) : skin?.kind === 'dot' ? (
          <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: -3, top: 20 - 15, width: 30, height: 30, borderRadius: 15, backgroundColor: thumb, boxShadow: skin.knobShadow }, thumbStyle]} />
        ) : (
          <Animated.View
            pointerEvents="none"
            style={[{ position: 'absolute', left: 0, top: 20 - THUMB / 2, width: THUMB, height: THUMB, borderRadius: THUMB / 2, backgroundColor: thumb }, thumbStyle]}
          />
        )}
      </View>
    </GestureDetector>
  );
}
