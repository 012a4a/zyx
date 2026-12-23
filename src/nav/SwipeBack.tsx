import { EASE_SHEET as SHEET } from '../theme/motion';
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { SharedValue, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { beginMotion, endMotion } from '../components/JankMonitor';
import { useScreenSize } from '../components/ScreenSize';
import { PageBackdrop } from '../components/AppBackground';
import { log } from '../data/applog';

const EDGE = 28; // how close (px) to the left edge the finger must start to count as a swipe back
const SHADOW_W = 22; // soft shadow at the page's left edge
const ENTER_MS = 350;
const LEAVE_MS = 240;
const PARALLAX = 0.3; // the layer underneath sits this share of the screen to the left while covered (like iOS)

// Lets the in-page "back" button use the same slide-out effect
// Write to the log (Swipe section) to debug swipe-back issues
function swipeLog(msg: string) {
  log('swipe', msg);
  // on release: measure the remaining slide out / back and write it to the Motion section
  if (msg.startsWith('released')) setTimeout(() => endMotion(msg.includes('back') ? 'went back' : 'stayed on page'), 320);
}


const BackContext = createContext<(() => void) | null>(null);
export const useAnimatedBack = () => useContext(BackContext);
// Whether the page finished sliding in. Heavy pages (long lists, many images) wait for this before building the heavy parts,
// so the slide-in doesn't stutter while the phone is busy building the page
const EnteredContext = createContext(true);
export const useEntered = () => useContext(EnteredContext);

// Frame for a page opened on top (playlist, album, artist, genre...):
//  - opening: slides in from the right
//  - finger at the left edge swiping right: the page follows, release past 1/3 of the screen (or a fast swipe) goes back
//  - while sliding: solid background + soft shadow on the left edge (like iOS sliding cards), at rest the background dissolves
//    so the shared background and the snow / leaves / fish effects keep running behind
//  - `fade` (from App) is the opacity of the layer just below (tab, or previous page): opening fades the layer below,
//    swiping back brings it in with the finger
// All motion and gestures run on the UI thread (Reanimated + Gesture Handler): even if the JS thread is busy building the page
// the animation stays smooth. (It used to run on the JS thread, so heavy pages stuttered.)
export function SwipeBack({ onBack, fade, children }: { onBack: () => void; fade?: SharedValue<number>; children: React.ReactNode }) {
  const { width } = useScreenSize();
  const w = useSharedValue(width);
  useEffect(() => {
    w.value = width;
  }, [width, w]);
  const x = useSharedValue(width);
  const cover = useSharedValue(1);
  const leaving = useSharedValue(false);
  const [entered, setEntered] = useState(false);
  // Background cover layer showing (sliding in / swiping / sliding out): run the background effect with it so they match
  const [live, setLive] = useState(true);
  const coverDone = useCallback(() => setLive(false), []);

  const markEntered = useCallback(() => setEntered(true), []);
  const back = useCallback(() => onBack(), [onBack]);

  // Slide in
  useEffect(() => {
    if (fade) fade.value = withTiming(0, { duration: ENTER_MS, easing: SHEET });
    x.value = withTiming(0, { duration: ENTER_MS, easing: SHEET }, (done) => {
      if (!done) return;
      cover.value = withTiming(0, { duration: 180 }, (ok) => {
        if (ok) scheduleOnRN(coverDone);
      });
      scheduleOnRN(markEntered);
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Slide out then close the page (used by both the back button and swipe)
  // velocity > 0 (a swipe): the page keeps the finger's speed and the layer underneath follows the page exactly
  const leaveWorklet = (velocity = 0) => {
    'worklet';
    if (leaving.value) return;
    leaving.value = true;
    cover.value = 1;
    scheduleOnRN(setLive, true);
    const finish = (done?: boolean) => {
      'worklet';
      if (done) scheduleOnRN(back);
    };
    if (velocity > 0) {
      const cfg = { duration: 320, dampingRatio: 1, velocity, overshootClamping: true };
      if (fade) fade.value = withSpring(1, { ...cfg, velocity: velocity / Math.max(1, w.value) });
      x.value = withSpring(w.value, cfg, finish);
    } else {
      if (fade) fade.value = withTiming(1, { duration: LEAVE_MS, easing: SHEET });
      x.value = withTiming(w.value, { duration: LEAVE_MS, easing: SHEET }, finish);
    }
  };
  const leave = useCallback(() => {
    leaveWorklet();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Swipe from the left edge
  const onActivate = () => {
    'worklet';
    cover.value = 1;
    scheduleOnRN(setLive, true);
    scheduleOnRN(swipeLog, 'swipe from the left edge started');
    scheduleOnRN(beginMotion, 'swipe back', '');
  };
  const onUpdate = (e: { translationX: number }) => {
    'worklet';
    if (leaving.value) return;
    const v = Math.max(0, e.translationX);
    x.value = v;
    if (fade) fade.value = Math.min(1, v / w.value);
  };
  const onDeactivate = (e: { translationX: number; velocityX: number }) => {
    'worklet';
    if (leaving.value) return;
    if (e.translationX > w.value / 3 || e.velocityX > 700) {
      scheduleOnRN(swipeLog, `released → back (dragged ${Math.round(e.translationX)}px, speed ${Math.round(e.velocityX)})`);
      leaveWorklet(Math.max(1, e.velocityX));
      return;
    }
    scheduleOnRN(swipeLog, `released → stayed on page (dragged ${Math.round(e.translationX)}px)`);
    const back0 = { duration: 400, dampingRatio: 1, velocity: e.velocityX, overshootClamping: true };
    if (fade) fade.value = withSpring(0, { ...back0, velocity: -e.velocityX / Math.max(1, w.value) });
    x.value = withSpring(0, back0, (done) => {
      if (done)
        cover.value = withTiming(0, { duration: 180 }, (ok) => {
          if (ok) scheduleOnRN(coverDone);
        });
    });
  };
  const pan = usePanGesture({
    hitSlop: { left: 0, width: EDGE },
    activeOffsetX: 8,
    failOffsetY: [-14, 14],
    onActivate,
    onUpdate,
    onDeactivate,
  });

  const pageStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  // Still background: however far the page moves right, the inner background layer moves back the same amount
  const coverStyle = useAnimatedStyle(() => ({ opacity: cover.value, transform: [{ translateX: -x.value }] }));
  // Left-edge shadow only while sliding (landscape reserves the notch on the left → always on would show a dark line)
  const shadowStyle = useAnimatedStyle(() => ({ opacity: Math.min(1, x.value / 24) }));

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <BackContext.Provider value={leave}>
        <EnteredContext.Provider value={entered}>
          <GestureDetector gesture={pan}>
            <Animated.View style={[StyleSheet.absoluteFill, pageStyle]}>
              {/* Soft shadow just left of the page edge (only visible once the page has slid right) */}
              <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: 0, bottom: 0, left: -SHADOW_W, width: SHADOW_W }, shadowStyle]}>
                <LinearGradient start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.16)']} style={StyleSheet.absoluteFill} />
              </Animated.View>
              {/* While sliding: cover with a copy of the shared background (still, clipped to the page) to hide the tab / page below */}
              <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]}>
                <Animated.View style={[StyleSheet.absoluteFill, coverStyle]}>
                  <PageBackdrop live={live} />
                </Animated.View>
              </View>
              {children}
            </Animated.View>
          </GestureDetector>
        </EnteredContext.Provider>
      </BackContext.Provider>
    </View>
  );
}

// Layer whose opacity follows a shared value (the tab below, or the page below the top page)
// While covered it also sits a little to the left, and slides back in with the swipe (parallax, like iOS)
export function FadeLayer({ value, style, pointerEvents, children }: {
  value: SharedValue<number>;
  style?: any;
  pointerEvents?: 'auto' | 'none' | 'box-none';
  children: React.ReactNode;
}) {
  const { width } = useScreenSize();
  const s = useAnimatedStyle(() => ({ opacity: value.value, transform: [{ translateX: -(1 - value.value) * width * PARALLAX }] }));
  return (
    <Animated.View pointerEvents={pointerEvents} style={[style, s]}>
      {children}
    </Animated.View>
  );
}

