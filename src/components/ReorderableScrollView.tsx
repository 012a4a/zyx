import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { StyleProp, ViewStyle } from 'react-native';
import { GestureDetector, useManualGesture, useNativeGesture, useSimultaneousGestures } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  scrollTo,
  SharedValue,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useFrameCallback,
  useSharedValue,
  withDecay,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useScreenSize } from './ScreenSize';

// ScrollView with multi-finger drag and drop:
//  - The first finger (long press on a cell) holds the dragged card.
//  - A second finger touching anywhere and swiping up/down scrolls the list,
//    the card keeps following the first finger.
//  - Dragging the first finger near the top/bottom edge auto-scrolls.
//
// Native scrolling is off while dragging, all scrolling is driven from the UI thread
// with scrollTo. Why: native ScrollView and PanResponder compute gestures from
// the midpoint of all fingers, so "holding finger" and "scrolling finger" can't be separated.
// Here each finger is read separately through Gesture Handler touch events (by id).

const EDGE = 110; // how close (px) to the screen edge the finger must be to start auto-scrolling
const MAX_SPEED = 16; // px per 16 ms
const FLING_MIN_VELOCITY = 0.05; // px/ms, slower than this and release stops immediately
const FLING_DECELERATION = 0.997; // closer to 1 glides farther

interface ReorderContextValue {
  // Shared gesture so cells can declare simultaneousWith (not cancelled when the long press activates)
  manual: ReturnType<typeof useManualGesture>;
  // The most recent finger down while not dragging (candidate to become the holding finger), -1 if none
  candidateId: SharedValue<number>;
  // The finger holding the card, -1 when not dragging
  trackedId: SharedValue<number>;
  // true if the last end was a cancel (the system took the gesture) rather than a release
  cancelled: SharedValue<boolean>;
  // Absolute (window) coordinates of the holding finger / candidate finger
  fingerX: SharedValue<number>;
  fingerY: SharedValue<number>;
  // Current scroll position. While dragging this is the source of truth (not re-read from native events)
  scrollY: SharedValue<number>;
}

const ReorderContext = createContext<ReorderContextValue | null>(null);

export function useReorderContext() {
  const ctx = useContext(ReorderContext);
  if (!ctx) throw new Error('Reorderable must be used inside ReorderableScrollView');
  return ctx;
}

interface Props {
  children: React.ReactNode;
  contentContainerStyle?: StyleProp<ViewStyle>;
  style?: StyleProp<ViewStyle>;
  // false: temporarily lock scrolling (e.g. the Queue sheet is half open, swiping up drags the sheet instead of scrolling)
  scrollEnabled?: boolean;
  // Report the scroll position outward (e.g. the Queue sheet needs to know if the list is at the top)
  scrollYOut?: SharedValue<number>;
  bounces?: boolean; // bounce when pulled past the top/bottom (Library on; queue off so it doesn't fight the sheet's drag-to-close)
  // Report outward: a cell is lifted for reordering (the Queue sheet must stay still then)
  reorderingOut?: SharedValue<boolean>;
  // The list's native scroll gesture (created outside with useNativeGesture), so other gestures (dragging the Queue sheet)
  // run alongside scrolling instead of being taken over by it
  nativeGesture?: ReturnType<typeof useNativeGesture>;
  // Called once each time the list is scrolled to (near) the bottom, e.g. the Queue loads more songs
  onNearEnd?: () => void;
}

export function ReorderableScrollView({ children, contentContainerStyle, style, scrollEnabled: allowScroll = true, scrollYOut, reorderingOut, nativeGesture, bounces = false, onNearEnd }: Props) {
  const nearEnd = useSharedValue(false);
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const { height: winHeight } = useScreenSize();
  const [scrollEnabled, setScrollEnabled] = useState(true);

  const candidateId = useSharedValue(-1);
  const trackedId = useSharedValue(-1);
  const scrollerId = useSharedValue(-1); // the second finger driving the scroll
  const scrollerY = useSharedValue(0);
  const cancelled = useSharedValue(false);
  const fingerX = useSharedValue(0);
  const fingerY = useSharedValue(0);
  const scrollY = useSharedValue(0);
  const contentH = useSharedValue(0);
  const viewH = useSharedValue(0);
  const winH = useSharedValue(winHeight);

  // Momentum after the scrolling finger lifts
  const scrollerSampleY = useSharedValue(0);
  const scrollerVel = useSharedValue(0); // scroll offset px/ms, smoothed across frames
  const flingY = useSharedValue(0);
  const flinging = useSharedValue(false);

  useAnimatedReaction(
    () => trackedId.value >= 0,
    (v) => {
      if (reorderingOut) reorderingOut.value = v;
    }
  );

  useEffect(() => {
    winH.value = winHeight;
  }, [winHeight, winH]);

  // Only take the scroll position from native events when not dragging and not gliding with momentum
  const onScroll = useAnimatedScrollHandler((e) => {
    if (scrollYOut) scrollYOut.value = e.contentOffset.y;
    if (onNearEnd) {
      const near = e.contentOffset.y + e.layoutMeasurement.height > e.contentSize.height - 160;
      if (near && !nearEnd.value) scheduleOnRN(onNearEnd);
      nearEnd.value = near;
    }
    if (trackedId.value >= 0 || flinging.value) return;
    scrollY.value = e.contentOffset.y;
  });

  const stopFling = () => {
    'worklet';
    if (!flinging.value) return;
    cancelAnimation(flingY);
    flinging.value = false;
  };

  // Scrolling finger lifted: let the list glide on with the finger's velocity, then slow down
  const startFling = () => {
    'worklet';
    const v = scrollerVel.value;
    if (Math.abs(v) < FLING_MIN_VELOCITY) return;
    const max = Math.max(0, contentH.value - viewH.value);
    flinging.value = true;
    flingY.value = scrollY.value;
    flingY.value = withDecay(
      { velocity: v * 1000, deceleration: FLING_DECELERATION, clamp: [0, max] },
      (finished) => {
        if (finished) flinging.value = false;
      }
    );
  };

  // This gesture never activates itself: it only receives each finger's touch events.
  const manual = useManualGesture({
    onTouchesDown: (e) => {
      // Touching the screen while gliding stops it immediately
      stopFling();
      for (const t of e.changedTouches) {
        if (trackedId.value < 0) {
          candidateId.value = t.id;
          fingerX.value = t.absoluteX;
          fingerY.value = t.absoluteY;
        } else if (scrollerId.value < 0 && t.id !== trackedId.value) {
          scrollerId.value = t.id;
          scrollerY.value = t.absoluteY;
          scrollerSampleY.value = t.absoluteY;
          scrollerVel.value = 0;
        }
      }
    },
    onTouchesMove: (e) => {
      for (const t of e.changedTouches) {
        if (trackedId.value < 0) {
          if (t.id === candidateId.value) {
            fingerX.value = t.absoluteX;
            fingerY.value = t.absoluteY;
          }
        } else if (t.id === trackedId.value) {
          fingerX.value = t.absoluteX;
          fingerY.value = t.absoluteY;
        } else if (t.id === scrollerId.value) {
          // Scrolling finger: content follows the finger, so swiping down decreases the offset
          const dy = t.absoluteY - scrollerY.value;
          scrollerY.value = t.absoluteY;
          const max = Math.max(0, contentH.value - viewH.value);
          const next = Math.min(max, Math.max(0, scrollY.value - dy));
          if (next !== scrollY.value) {
            scrollY.value = next;
            scrollTo(scrollRef, 0, next, false);
          }
        }
      }
    },
    onTouchesUp: (e) => {
      for (const t of e.changedTouches) {
        if (t.id === trackedId.value) {
          // Holding finger released: end the drag (Reorderable watches trackedId to commit the position)
          cancelled.value = false;
          if (scrollerId.value >= 0) startFling();
          scrollerId.value = -1;
          trackedId.value = -1;
        } else if (t.id === scrollerId.value) {
          startFling();
          scrollerId.value = -1;
        }
        if (t.id === candidateId.value) candidateId.value = -1;
      }
    },
    onTouchesCancel: () => {
      stopFling();
      if (trackedId.value >= 0) {
        cancelled.value = true;
        trackedId.value = -1;
      }
      scrollerId.value = -1;
      candidateId.value = -1;
    },
  });

  // Turn off native scrolling while dragging (scrolling is driven by scrollTo above)
  useAnimatedReaction(
    () => trackedId.value >= 0,
    (dragging, prev) => {
      if (dragging !== prev) scheduleOnRN(setScrollEnabled, !dragging);
    }
  );

  // Scroll whenever flingY changes (from withDecay)
  useAnimatedReaction(
    () => flingY.value,
    (y) => {
      if (!flinging.value) return;
      scrollY.value = y;
      scrollTo(scrollRef, 0, y, false);
    }
  );

  useFrameCallback((info) => {
    // Measure the scrolling finger's velocity: if it stops before lifting, velocity goes to 0, no glide
    if (scrollerId.value >= 0) {
      const dt = Math.max(1, info.timeSincePreviousFrame ?? 16);
      const dy = scrollerY.value - scrollerSampleY.value;
      scrollerSampleY.value = scrollerY.value;
      scrollerVel.value = scrollerVel.value * 0.6 + (-dy / dt) * 0.4;
    }

    // Auto-scroll when the holding finger is near the top/bottom edge of the screen
    if (trackedId.value < 0) return;
    const fy = fingerY.value;
    const h = winH.value;
    let v = 0;
    if (fy < EDGE) v = -MAX_SPEED * Math.min(1, (EDGE - fy) / EDGE);
    else if (fy > h - EDGE) v = MAX_SPEED * Math.min(1, (fy - (h - EDGE)) / EDGE);
    if (v === 0) return;
    const dt = info.timeSincePreviousFrame ?? 16;
    const max = Math.max(0, contentH.value - viewH.value);
    const next = Math.min(max, Math.max(0, scrollY.value + (v * dt) / 16));
    if (next === scrollY.value) return;
    scrollY.value = next;
    scrollTo(scrollRef, 0, next, false);
  });

  const ownNative = useNativeGesture({ delaysChildPressedState: false });
  const combined = useSimultaneousGestures(manual, nativeGesture ?? ownNative);

  const ctx = useMemo<ReorderContextValue>(
    () => ({ manual, candidateId, trackedId, cancelled, fingerX, fingerY, scrollY }),
    [manual, candidateId, trackedId, cancelled, fingerX, fingerY, scrollY]
  );

  return (
    <ReorderContext.Provider value={ctx}>
      <GestureDetector gesture={nativeGesture ? combined : manual}>
        <Animated.ScrollView
          // no scroll bar anywhere in the app (Library, Queue, playlists — agreed earlier; it showed again in Library 27/11)
          showsVerticalScrollIndicator={false}
          ref={scrollRef}
          style={style}
          scrollEnabled={scrollEnabled && allowScroll}
          onScroll={onScroll}
          scrollEventThrottle={16}
          bounces={bounces}
          overScrollMode={bounces ? 'auto' : 'never'}
          onContentSizeChange={(_, h) => {
            contentH.value = h;
          }}
          onLayout={(e) => {
            viewH.value = e.nativeEvent.layout.height;
          }}
          contentContainerStyle={contentContainerStyle}
        >
          {children}
        </Animated.ScrollView>
      </GestureDetector>
    </ReorderContext.Provider>
  );
}
