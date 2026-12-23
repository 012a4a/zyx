// Apple Music-style dock: scrolling down collapses the dock (tab bar becomes a round button, mini player slides down beside it),
// scrolling up / back to the top opens it again. Runs entirely on the UI thread (worklet), never touches JS while scrolling.
import { makeMutable, SharedValue, useAnimatedReaction, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { beginMotionAny, endMotion } from './JankMonitor';

const DOCK_SPRING = { stiffness: 300, damping: 28, mass: 1 };
export const dockCollapse = makeMutable(0); // 0 = full dock, 1 = collapsed (live value, sprung)
const target = makeMutable(0);

export function setDockCollapsed(on: boolean) {
  'worklet';
  const v = on ? 1 : 0;
  if (target.value === v) return;
  target.value = v;
  // write to the Motion section of the Log (callable from both the UI thread and the JS thread)
  beginMotionAny(on ? 'dock collapse' : 'dock expand');
  dockCollapse.value = withSpring(v, DOCK_SPRING, (done) => {
    if (done) scheduleOnRN(endMotion, '');
  });
}

// Attach to a page's scroll position (scrollY is a shared value, in points)
export function useDockCollapse(scrollY: SharedValue<number>) {
  useAnimatedReaction(
    () => scrollY.value,
    (y, prev) => {
      if (prev == null) return;
      const d = y - prev;
      if (y < 30) setDockCollapsed(false);
      else if (d > 4) setDockCollapsed(true);
      else if (d < -6) setDockCollapsed(false);
    }
  );
}
