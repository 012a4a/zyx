import { useEffect, useMemo, useRef, useState } from 'react';
import Svg, { Path, Line } from 'react-native-svg';
import { skinMode } from '../theme/skin';
import { View } from 'react-native';
import { GestureDetector, useCompetingGestures, usePanGesture, useTapGesture } from 'react-native-gesture-handler';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withRepeat, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { hapticTick } from './haptics';

// Thanh kéo 0..1: chạm hoặc kéo ngón tay để đổi giá trị.
// onChange chạy liên tục khi đang kéo, onCommit chạy một lần khi nhả tay (hoặc khi chạm một cái).
// vertical: thanh dựng đứng, kéo lên là tăng (dùng cho âm lượng ở chế độ màn hình ngang).
//
// Runs on the UI thread (feel pass 05/12): the bar follows the finger even while JS is busy, grows a little while held,
// ticks once when it reaches either end. A swipe across the bar (down on a horizontal bar) is left to the parent, so
// swiping the player down to close it no longer gets stuck on the seek bar.
const WAVE = 32; // length of one wave of the Material slider, pt
const GROW = 1.6; // thickness while held
const SEND_STEP = 0.003; // onChange only after the value moved this much (no React work on every frame)
const HOLD_MS = 700; // after a commit, ignore the old value prop for a moment (seek takes a beat to show up)
const SPRING = { stiffness: 600, damping: 28 };

export function Slider({
  value,
  onChange,
  onCommit,
  thickness = 8,
  fill = '#FFFFFF',
  track = 'rgba(255,255,255,0.25)',
  vertical = false,
  moving = false,
}: {
  value: number;
  onChange?: (v: number) => void;
  onCommit?: (v: number) => void;
  thickness?: number;
  fill?: string;
  track?: string;
  vertical?: boolean;
  moving?: boolean; // Material: the wave runs along the bar (the song is playing)
}) {
  const len = useSharedValue(1);
  const v = useSharedValue(Math.max(0, Math.min(1, value)));
  const dragging = useSharedValue(0); // 0 idle, 1 held
  const grow = useSharedValue(0);
  const start = useSharedValue(0);
  const sent = useSharedValue(-1);
  const edge = useSharedValue(-1); // last end reached (0 or 1) while held, -1 none
  const holdUntil = useRef(0);

  const cb = useRef({ onChange, onCommit });
  cb.current = { onChange, onCommit };
  const change = (x: number) => cb.current.onChange?.(x);
  const commit = (x: number) => {
    holdUntil.current = Date.now() + HOLD_MS;
    cb.current.onCommit?.(x);
  };

  // Follow the value from outside, except while the finger holds the bar (or right after letting go)
  useEffect(() => {
    if (dragging.value || Date.now() < holdUntil.current) return;
    v.value = Math.max(0, Math.min(1, value));
  }, [value, v, dragging]);

  const at = (x: number, y: number) => {
    'worklet';
    const p = vertical ? 1 - y / len.value : x / len.value;
    return Math.max(0, Math.min(1, p));
  };
  const set = (p: number, final: boolean) => {
    'worklet';
    v.value = p;
    const end = p <= 0 ? 0 : p >= 1 ? 1 : -1;
    if (end !== -1 && end !== edge.value) scheduleOnRN(hapticTick);
    edge.value = end;
    if (final || Math.abs(p - sent.value) >= SEND_STEP || end !== -1) {
      if (p !== sent.value) {
        sent.value = p;
        scheduleOnRN(change, p);
      }
    }
  };
  const hold = (on: boolean) => {
    'worklet';
    dragging.value = on ? 1 : 0;
    grow.value = withSpring(on ? 1 : 0, SPRING);
  };

  // Plain keys only: the worklets Babel plugin rejects a spread inside a gesture config object (bundle failed, 05/12)
  const pan = usePanGesture({
    activeOffsetX: vertical ? undefined : [-4, 4],
    failOffsetY: vertical ? undefined : [-14, 14],
    activeOffsetY: vertical ? [-4, 4] : undefined,
    failOffsetX: vertical ? [-14, 14] : undefined,
    onActivate: (e) => {
      'worklet';
      hold(true);
      sent.value = -1;
      edge.value = -1;
      // Jump to where the finger is, then move relative to it
      start.value = at(e.x, e.y);
      set(start.value, false);
    },
    onUpdate: (e) => {
      'worklet';
      if (!dragging.value) return;
      const d = vertical ? -e.translationY : e.translationX;
      set(Math.max(0, Math.min(1, start.value + d / len.value)), false);
    },
    onDeactivate: (e) => {
      'worklet';
      if (!dragging.value) return;
      hold(false);
      if (e.canceled) return;
      set(v.value, true);
      scheduleOnRN(commit, v.value);
    },
    onFinalize: () => {
      'worklet';
      if (dragging.value) hold(false);
    },
  });
  // A single tap jumps there
  const tap = useTapGesture({
    onDeactivate: (e) => {
      'worklet';
      if (e.canceled) return;
      const p = at(e.x, e.y);
      v.value = p;
      sent.value = p;
      scheduleOnRN(change, p);
      scheduleOnRN(commit, p);
    },
  });
  const gesture = useCompetingGestures(pan, tap);

  const trackStyle = useAnimatedStyle(() => {
    const s = 1 + (GROW - 1) * grow.value;
    return { transform: [vertical ? { scaleX: s } : { scaleY: s }] };
  });
  const fillStyle = useAnimatedStyle(() =>
    vertical ? { transform: [{ translateY: (1 - v.value) * len.value }] } : { transform: [{ translateX: (v.value - 1) * len.value }] }
  );

  // Material: the played part is a wavy line and the head a short upright bar (the Material 3 media slider). The wave
  // is drawn once at full length and stays put; a clipping view slides over it and the wave slides back by as much,
  // so only two transforms change while it moves
  const wavy = skinMode.id === 'material' && !vertical;
  const [w, setW] = useState(0);
  const wave = useMemo(() => {
    if (!wavy || w < 2) return '';
    // one wave longer than the bar, so it can slide by a whole wave and look the same at both ends of the loop
    let d = `M${-WAVE} 16`;
    for (let x = -WAVE + 2; x <= w; x += 2) d += ` L${x} ${(16 + 3 * Math.sin((x * 2 * Math.PI) / WAVE)).toFixed(1)}`;
    return d;
  }, [wavy, w]);
  const phase = useSharedValue(0);
  useEffect(() => {
    if (!wavy || !moving) {
      cancelAnimation(phase);
      return;
    }
    phase.value = 0;
    phase.value = withRepeat(withTiming(1, { duration: 1100, easing: Easing.linear }), -1);
    return () => cancelAnimation(phase);
  }, [wavy, moving, phase]);
  const phaseStyle = useAnimatedStyle(() => ({ transform: [{ translateX: phase.value * WAVE }] }));
  const clipStyle = useAnimatedStyle(() => ({ transform: [{ translateX: (v.value - 1) * len.value }] }));
  const backStyle = useAnimatedStyle(() => ({ transform: [{ translateX: (1 - v.value) * len.value }] }));
  const restStyle = useAnimatedStyle(() => ({ transform: [{ translateX: v.value * len.value + 8 }] }));
  const headStyle = useAnimatedStyle(() => ({ transform: [{ translateX: v.value * len.value - 2 }, { scaleY: 1 + 0.25 * grow.value }] }));
  // Dot: the bar is a row of dots. Played dots take the fill colour, the head is the style's one red dot
  const dotted = skinMode.id === 'dot' && !vertical;
  const dotHead = useAnimatedStyle(() => ({ transform: [{ translateX: v.value * len.value - 6 }, { scale: 1 + 0.3 * grow.value }] }));
  const dots = (color: string) => (
    <Svg width={w} height={32}>
      <Line x1={2} y1={16} x2={Math.max(2, w - 2)} y2={16} stroke={color} strokeWidth={4} strokeLinecap="round" strokeDasharray="0.01 8" />
    </Svg>
  );
  const bar = { borderRadius: thickness / 2, backgroundColor: track, overflow: 'hidden' as const };
  const fillBox = { position: 'absolute' as const, left: 0, top: 0, right: 0, bottom: 0, backgroundColor: fill };

  return (
    <GestureDetector gesture={gesture}>
      {vertical ? (
        <View collapsable={false} style={{ width: 32, flex: 1, alignItems: 'center' }}>
          <Animated.View
            pointerEvents="none"
            onLayout={(e) => (len.value = Math.max(1, e.nativeEvent.layout.height))}
            style={[{ flex: 1, width: thickness }, bar, trackStyle]}
          >
            <Animated.View style={[fillBox, fillStyle]} />
          </Animated.View>
        </View>
      ) : dotted ? (
        <View
          collapsable={false}
          style={{ height: 32, justifyContent: 'center' }}
          onLayout={(e) => {
            const x = Math.max(1, e.nativeEvent.layout.width);
            len.value = x;
            setW(Math.round(x));
          }}
        >
          <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0 }}>{w > 1 && dots(track)}</View>
          <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, overflow: 'hidden' }, clipStyle]}>
            <Animated.View style={[{ position: 'absolute', left: 0, top: 0, width: w, height: 32 }, backStyle]}>{w > 1 && dots(fill)}</Animated.View>
          </Animated.View>
          <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 10, width: 12, height: 12, borderRadius: 6, backgroundColor: skinMode.dark ? '#FF453A' : '#D42E24' }, dotHead]} />
        </View>
      ) : wavy ? (
        <View
          collapsable={false}
          style={{ height: 32, justifyContent: 'center', overflow: 'hidden' }}
          onLayout={(e) => {
            const x = Math.max(1, e.nativeEvent.layout.width);
            len.value = x;
            setW(Math.round(x));
          }}
        >
          {/* what is left to play: a straight line that starts a little after the head */}
          <View pointerEvents="none" style={{ height: 4, borderRadius: 2, overflow: 'hidden' }}>
            <Animated.View style={[{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: track }, restStyle]} />
          </View>
          <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, overflow: 'hidden' }, clipStyle]}>
            <Animated.View style={[{ position: 'absolute', left: 0, top: 0, width: w, height: 32 }, backStyle]}>
              {!!wave && (
                <Animated.View style={[{ position: 'absolute', left: -WAVE, top: 0, width: w + WAVE, height: 32 }, phaseStyle]}>
                  <Svg width={w + WAVE} height={32} viewBox={`${-WAVE} 0 ${w + WAVE} 32`}>
                    <Path d={wave} stroke={fill} strokeWidth={4} strokeLinecap="round" fill="none" />
                  </Svg>
                </Animated.View>
              )}
            </Animated.View>
          </Animated.View>
          <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 6, width: 4, height: 20, borderRadius: 2, backgroundColor: fill }, headStyle]} />
        </View>
      ) : (
        <View collapsable={false} style={{ height: 32, justifyContent: 'center' }}>
          <Animated.View
            pointerEvents="none"
            onLayout={(e) => (len.value = Math.max(1, e.nativeEvent.layout.width))}
            style={[{ height: thickness }, bar, trackStyle]}
          >
            <Animated.View style={[fillBox, fillStyle]} />
          </Animated.View>
        </View>
      )}
    </GestureDetector>
  );
}
