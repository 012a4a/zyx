import { useEffect, useLayoutEffect, useRef } from 'react';
import { LayoutAnimation, Platform } from 'react-native';
import { GestureStateManager, usePanGesture } from 'react-native-gesture-handler';
import { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme/ThemeProvider';
import { useDrag, usePlayerPick } from '../player/PlayerProvider';
import { Edge, MiniAnchor, Position } from '../theme/types';
import { DOCK_GAP, DOCK_PADDING, dockCell, targetAnchor, targetPosition, useFrame } from './layout';
import { log } from '../data/applog';

const MERGE_PAD = 12; // how close (px) the finger must be to the other block to count as touching for a merge
const LONG_PRESS_MS = 300;
// Bubble sliding into place: critically damped spring (damping = 2√stiffness) — like "slide with friction then snap to the edge" on
// the test page: stops on arrival, no overshoot, no bounce. Release velocity is kept so letting go doesn't hitch
export const GLIDE = { stiffness: 110, damping: 21, mass: 1, overshootClamping: true };

type Rect = { x: number; y: number; w: number; h: number };
type Target = Position | MiniAnchor | 'merge';

function isOver(r: Rect | null, px: number, py: number) {
  'worklet';
  if (!r) return false;
  return px > r.x - MERGE_PAD && px < r.x + r.w + MERGE_PAD && py > r.y - MERGE_PAD && py < r.y + r.h + MERGE_PAD;
}

const anchorKey = (a: MiniAnchor, digits: number) => {
  'worklet';
  return `${a.edge}:${a.t.toFixed(digits)}`;
};
const targetKey = (t: Target) => {
  'worklet';
  return typeof t === 'string' ? t : anchorKey(t, 2);
};

// kind 'dock': the dock jumps between 8 fixed spots. kind 'player': the mini player moves freely along the screen edge.
// live: mini player only. The shown position lives in MiniPlayer's local state (instant, light),
// while the theme (redraws the whole app and writes to disk) is updated later.
//  - origin: center of the album image on screen (from geometry, not measured)
//  - drop: dropped at a new spot; MiniPlayer handles the slide-in itself
interface LiveAnchor {
  anchor: MiniAnchor;
  origin: () => { cx: number; cy: number };
  drop: (a: MiniAnchor, dx: number, dy: number, vx: number, vy: number) => void; // vx, vy: release velocity (px/ms)
}

// Dock grows / shrinks smoothly when the Player item is added / removed (no bounce)
export const DOCK_RESIZE = {
  duration: 280,
  create: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
  update: { type: LayoutAnimation.Types.easeInEaseOut },
  delete: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
};

// Center of the dock's last cell AFTER the dock grows by one cell (centered dock grows at both ends,
// top-pinned grows down, bottom-pinned grows up)
function mergeSlot(r: { x: number; y: number; w: number; h: number }, pos: Position, labels: boolean) {
  const cell = dockCell(pos, labels);
  const step = cell.main + DOCK_GAP;
  const endOff = DOCK_PADDING + cell.main / 2;
  if (pos === 'top' || pos === 'bottom') return { x: r.x + r.w + step / 2 - endOff, y: r.y + r.h / 2 };
  const grow = pos === 'left' || pos === 'right' ? step / 2 : pos.startsWith('top') ? step : 0;
  return { x: r.x + r.w / 2, y: r.y + r.h + grow - endOff };
}

// Feel pass 05/12: the drag runs on the UI thread (Gesture Handler + Reanimated). The finger is followed, the target spot
// picked and the merge with the dock detected without the JS thread; JS only hears when the target changes and on release.
// The dock still arms with a long press (its buttons keep working); the mini player lifts as soon as the finger moves 6px
export function useDraggable(kind: 'dock' | 'player', live?: LiveAnchor) {
  const { theme, landscape, setDockPosition, setMiniPlayerAnchor, setMerged } = useTheme();
  const { dockRef, playerRef } = usePlayerPick('dockRef', 'playerRef');
  const { drag, setDrag } = useDrag();
  const { width, height, left } = useFrame();
  const insets = useSafeAreaInsets();

  const selfRef = kind === 'dock' ? dockRef : playerRef;
  const otherRef = kind === 'dock' ? playerRef : dockRef;
  const anchor = live?.anchor ?? theme.miniPlayer.anchor;
  const position: Position | MiniAnchor = kind === 'dock' ? theme.dock.position : anchor;
  const akey = kind === 'dock' ? theme.dock.position : anchorKey(anchor, 3);
  const posKey = akey;

  // what is drawn: offset from the resting place, scale and opacity
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const scale = useSharedValue(1);
  const opacity = useSharedValue(1);

  // drag state on the UI thread
  const armedSV = useSharedValue(0); // held long enough (dock) / ready
  const dragSV = useSharedValue(0); // the pan gesture is active
  const downX = useSharedValue(0);
  const downY = useSharedValue(0);
  const keySV = useSharedValue(''); // key of the target last reported to JS
  const edgeSV = useSharedValue<Edge | null>(null);
  const otherSV = useSharedValue<Rect | null>(null);
  const geo = useSharedValue({ W: width, H: height, L: left, ins: { top: insets.top, bottom: insets.bottom, left: insets.left, right: insets.right }, margin: theme.dock.style.margin, land: landscape });
  useEffect(() => {
    geo.value = { W: width, H: height, L: left, ins: { top: insets.top, bottom: insets.bottom, left: insets.left, right: insets.right }, margin: theme.dock.style.margin, land: landscape };
  }, [width, height, left, insets.top, insets.bottom, insets.left, insets.right, theme.dock.style.margin, landscape, geo]);

  const armed = useRef(false);
  const start = useRef({ cx: 0, cy: 0 });
  const target = useRef<Target | null>(null);
  const landFrom = useRef<{ cx: number; cy: number } | null>(null);

  const latest = useRef({ position, live, akey, dockPos: theme.dock.position, dockLabels: theme.dock.labels, land: landscape });
  latest.current = { position, live, akey, dockPos: theme.dock.position, dockLabels: theme.dock.labels, land: landscape };

  const active = drag?.kind === kind;
  const merging = !!drag && drag.kind !== kind && drag.target === 'merge';

  // Lifts and grows a little while held / dragged, or while the other block is being dragged onto it to merge
  useEffect(() => {
    scale.value = withTiming(active || merging ? 1.06 : 1, { duration: 200, easing: Easing.out(Easing.cubic) });
  }, [active, merging, scale]);

  const snapBack = (vx = 0, vy = 0) => {
    if (latest.current.live) {
      // Mini player: glides back like a glass slab on a desk, keeping the speed of the release (no overshoot)
      tx.value = withSpring(0, { ...GLIDE, velocity: vx });
      ty.value = withSpring(0, { ...GLIDE, velocity: vy });
      return;
    }
    const cfg = { duration: 240, easing: Easing.out(Easing.cubic) };
    tx.value = withTiming(0, cfg);
    ty.value = withTiming(0, cfg);
  };

  const reset = () => {
    armed.current = false;
    armedSV.value = 0;
    target.current = null;
    keySV.value = '';
    edgeSV.value = null;
  };

  const onTarget = (next: Target) => {
    target.current = next;
    setDrag({ kind, target: next });
  };

  const afterMerge = () => {
    if (Platform.OS !== 'web') LayoutAnimation.configureNext(DOCK_RESIZE);
    setMerged(true);
    setDrag(null);
  };

  // dx, dy: how far the finger moved; vx, vy: release speed in px/s; thrown: where a throw lands (mini player)
  const finish = (dx: number, dy: number, vx: number, vy: number, thrown: Target | null) => {
    if (thrown) target.current = thrown;
    const t = target.current;
    reset();

    if (t === 'merge') {
      const r = otherSV.value;
      if (kind === 'player' && r) {
        // Fly straight into the dock's last cell (where the Player item appears), shrinking and fading at the end,
        // then the dock widens smoothly and the Player item fades in right where the bubble landed
        const { x: cx, y: cy } = mergeSlot(r, latest.current.dockPos, latest.current.dockLabels);
        log('ui', 'mini player dropped on the dock');
        const ease = Easing.inOut(Easing.cubic);
        tx.value = withTiming(cx - start.current.cx, { duration: 280, easing: ease });
        ty.value = withTiming(cy - start.current.cy, { duration: 280, easing: ease });
        scale.value = withTiming(0.55, { duration: 280, easing: ease });
        opacity.value = withTiming(0, { duration: 280, easing: Easing.in(Easing.quad) }, (done) => {
          'worklet';
          if (done) scheduleOnRN(afterMerge);
        });
      } else {
        // The dock dropped onto the mini player: the mini player joins the dock
        afterMerge();
        snapBack();
      }
      return;
    }

    // Mini player: stays where it is dropped (stuck to the nearest edge)
    if (t && typeof t !== 'string') {
      if (anchorKey(t, 3) !== latest.current.akey) {
        const l = latest.current.live;
        if (l) l.drop(t, dx, dy, vx / 1000, vy / 1000);
        else {
          landFrom.current = { cx: start.current.cx + dx, cy: start.current.cy + dy };
          setMiniPlayerAnchor(t);
        }
        setDrag(null);
        return;
      }
      setDrag(null);
      snapBack(vx, vy);
      return;
    }

    // Dock: jumps to one of the 8 places
    if (t && t !== latest.current.position) {
      landFrom.current = { cx: start.current.cx + dx, cy: start.current.cy + dy };
      setDockPosition(t);
      setDrag(null);
      return;
    }

    setDrag(null);
    snapBack();
  };

  const cancel = () => {
    reset();
    setDrag(null);
    snapBack();
  };

  // Called after a long press (or when the mini player starts moving): measure itself and the other block, then lift
  const arm = () => {
    // Landscape: the dock and the mini player stay put (right edge / bottom-right corner)
    if (armed.current || latest.current.land) return;
    armed.current = true;
    armedSV.value = 1;
    target.current = null;
    keySV.value = '';
    if (latest.current.live) start.current = latest.current.live.origin();
    else
      selfRef.current?.measureInWindow((x, y, w, h) => {
        start.current = { cx: x + w / 2, cy: y + h / 2 };
      });
    otherSV.value = null;
    otherRef.current?.measureInWindow((x, y, w, h) => {
      otherSV.value = { x, y, w, h };
    });
    setDrag({ kind, target: latest.current.position });
  };

  // Let go without dragging: drop the lift
  const disarm = () => {
    if (dragSV.value || !armed.current) return;
    armed.current = false;
    armedSV.value = 0;
    setDrag(null);
  };

  const isPlayer = kind === 'player';
  // the target spot for a finger at (px, py) on the screen
  const pick = (px: number, py: number): Target => {
    'worklet';
    const g = geo.value;
    if (isOver(otherSV.value, px, py)) return 'merge';
    if (!isPlayer) return targetPosition(px - g.L, py, g.W, g.H);
    const a = targetAnchor(px - g.L, py, g.W, g.H, g.ins as any, g.margin, edgeSV.value ?? undefined);
    edgeSV.value = a.edge;
    return a;
  };

  const gesture = usePanGesture({
    manualActivation: true,
    onTouchesDown: (e) => {
      'worklet';
      const t = e.allTouches[0];
      if (!t) return;
      downX.value = t.absoluteX;
      downY.value = t.absoluteY;
    },
    onTouchesMove: (e) => {
      'worklet';
      if (dragSV.value) return;
      const t = e.allTouches[0];
      if (!t) return;
      const moved = Math.hypot(t.absoluteX - downX.value, t.absoluteY - downY.value);
      // Dock: only after the long press armed it. Mini player: as soon as the finger moves 6px (portrait only)
      if (armedSV.value || (isPlayer && !geo.value.land && moved > 6)) {
        dragSV.value = 1;
        GestureStateManager.activate(e.handlerTag);
      }
    },
    onActivate: () => {
      'worklet';
      dragSV.value = 1;
      if (!armedSV.value) scheduleOnRN(arm);
    },
    onUpdate: (e) => {
      'worklet';
      tx.value = e.translationX;
      ty.value = e.translationY;
      const next = pick(e.absoluteX, e.absoluteY);
      const key = targetKey(next);
      if (key !== keySV.value) {
        keySV.value = key;
        scheduleOnRN(onTarget, next);
      }
    },
    onDeactivate: (e) => {
      'worklet';
      if (e.canceled) {
        scheduleOnRN(cancel);
        return;
      }
      // A throw (like a glass slab sliding on a desk): guess where it would slide to from the release speed and pick
      // the spot there instead of under the finger
      let thrown: Target | null = null;
      if (isPlayer && keySV.value !== 'merge') {
        const K = 0.24; // s: slide distance ≈ speed × K (desk friction)
        const g = geo.value;
        const px = Math.max(g.L, Math.min(g.L + g.W, e.absoluteX + e.velocityX * K));
        const py = Math.max(0, Math.min(g.H, e.absoluteY + e.velocityY * K));
        if (Math.hypot(e.velocityX, e.velocityY) > 250 && !isOver(otherSV.value, px, py)) thrown = pick(px, py);
      }
      scheduleOnRN(finish, e.translationX, e.translationY, e.velocityX, e.velocityY, thrown);
    },
    onFinalize: () => {
      'worklet';
      dragSV.value = 0;
    },
  });

  // After the place changed: glide smoothly from where it was dropped to the new place
  useLayoutEffect(() => {
    const from = landFrom.current;
    if (!from) return;
    landFrom.current = null;
    cancelAnimation(tx);
    cancelAnimation(ty);
    tx.value = 0;
    ty.value = 0;
    opacity.value = 0;
    selfRef.current?.measureInWindow((x, y, w, h) => {
      tx.value = from.cx - (x + w / 2);
      ty.value = from.cy - (y + h / 2);
      opacity.value = 1;
      // Slides into place like something with weight: critically damped, stops on arrival (no overshoot)
      const cfg = { stiffness: 140, damping: 24, mass: 1, overshootClamping: true };
      tx.value = withSpring(0, cfg);
      ty.value = withSpring(0, cfg);
    });
  }, [posKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const moveStyle = useAnimatedStyle(() => ({ transform: [{ translateX: tx.value }, { translateY: ty.value }] }));
  const liftStyle = useAnimatedStyle(() => ({ opacity: opacity.value, transform: [{ scale: scale.value }] }));
  const fullStyle = useAnimatedStyle(() => ({ opacity: opacity.value, transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: scale.value }] }));

  return {
    tx,
    ty,
    scale,
    opacity,
    gesture,
    moveStyle, // translate only (mini player: outer view)
    liftStyle, // scale + opacity (mini player: inner view)
    fullStyle, // all three (dock)
    active,
    merging,
    zIndex: active ? 30 : kind === 'dock' ? 5 : 10,
    pressProps: { onLongPress: arm, delayLongPress: LONG_PRESS_MS, onPressOut: disarm },
  };
}
