import { startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArtSlab, solidShadow } from './Glass';
import { skinMode } from '../theme/skin';
import { Animated, Easing, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GestureDetector } from 'react-native-gesture-handler';
import RAnimated, { cancelAnimation, Easing as REasing, withSpring, withTiming } from 'react-native-reanimated';
import { useTheme } from '../theme/ThemeProvider';
import { usePlayerPick } from '../player/PlayerProvider';
import { GLIDE, useDraggable } from './useDraggable';
import type { MiniAnchor } from '../theme/types';
import { playerOrigin, prewarmPlayer } from './PlayerTransition';
import { MP_THICKNESS, resolveMini, useFrame } from './layout';

const USE_NATIVE = Platform.OS !== 'web';

export function MiniPlayer({ hidden, onOpen }: { hidden: boolean; onOpen: () => void }) {
  const { theme, landscape, setMiniPlayerAnchor, setMiniPlayerCollapsed } = useTheme();
  const frame = useFrame();
  const { track, playerRef, emergeFrom, setEmergeFrom } = usePlayerPick('track', 'playerRef', 'emergeFrom', 'setEmergeFrom');
  const insets = useSafeAreaInsets();

  // The shown bubble position and state live in local state: a change updates the mini player instantly, only it redraws.
  // The theme (redraws 10 places + stringify + disk write) is updated late, after the animation finishes.
  const [live, setLive] = useState({ anchor: theme.miniPlayer.anchor, collapsed: theme.miniPlayer.collapsed });
  useEffect(() => {
    // Theme changed elsewhere (read from disk, reset to default...): follow the theme
    setLive((l) => (l.anchor === theme.miniPlayer.anchor && l.collapsed === theme.miniPlayer.collapsed ? l : { anchor: theme.miniPlayer.anchor, collapsed: theme.miniPlayer.collapsed }));
  }, [theme.miniPlayer.anchor, theme.miniPlayer.collapsed]);

  const setters = useRef({ setMiniPlayerAnchor, setMiniPlayerCollapsed });
  setters.current = { setMiniPlayerAnchor, setMiniPlayerCollapsed };
  const pending = useRef<{ anchor?: MiniAnchor; collapsed?: boolean }>({});
  const persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(() => {
    if (persistTimer.current) clearTimeout(persistTimer.current);
    persistTimer.current = null;
    const p = pending.current;
    pending.current = {};
    if (p.anchor === undefined && p.collapsed === undefined) return;
    startTransition(() => {
      if (p.anchor) setters.current.setMiniPlayerAnchor(p.anchor);
      if (p.collapsed !== undefined) setters.current.setMiniPlayerCollapsed(p.collapsed);
    });
  }, []);
  const busy = useRef(false);
  const persist = useCallback(
    (patch: { anchor?: MiniAnchor; collapsed?: boolean }) => {
      Object.assign(pending.current, patch);
      if (persistTimer.current) clearTimeout(persistTimer.current);
      persistTimer.current = setTimeout(() => (busy.current ? persist({}) : flush()), 1500);
    },
    [flush]
  );
  const setAnchor = useCallback(
    (a: MiniAnchor) => {
      setLive((l) => ({ ...l, anchor: a }));
      persist({ anchor: a });
    },
    [persist]
  );
  useEffect(() => flush, [flush]); // on unmount, write whatever is pending

  // The mini player is now just a "bubble": round or rounded-square album image (option in Settings), no border,
  // no buttons. Tapping grows the bubble into the player screen (like Xiaomi / OPPO floating window bubbles).
  // Long-press then drag: move it, or drop onto the dock to merge (as before)
  const S = MP_THICKNESS; // bubble size
  // Continuous rounded-square glass (squircle), the cover sits inside it, inset by the glass thickness
  const bubbleRadius = Math.round(S * 0.3);
  // The whole cover is the glass: no glass frame around the image anymore (INSET = 0), the effect sits on the edges and corners (see ArtSlab)
  const INSET = 0;
  const artRadius = bubbleRadius;

  // Landscape (bar dock): bottom-right corner, just below the vertical dock
  const anchor: MiniAnchor = landscape ? { edge: 'bottom', t: 1 } : live.anchor;

  // ---- Geometry (computed before any hook that uses it): always the bubble form
  const rect = resolveMini(theme, insets, frame.width, frame.height, anchor, true);
  const half = S / 2;
  const geom = { x: rect.x + frame.left, y: rect.y };
  const geomRef = useRef(geom);

  // Real bubble position on screen (from geometry, not measured): the player grows out of here and shrinks back exactly here
  useLayoutEffect(() => {
    // Still updated while hidden (player open): on rotation the player knows the new spot to shrink back to
    if (theme.miniPlayer.merged) return;
    playerOrigin.current = { x: geom.x + INSET, y: geom.y + INSET, w: S - INSET * 2, h: S - INSET * 2, r: artRadius, slab: true };
  }, [geom.x, geom.y, S, bubbleRadius, hidden, theme.miniPlayer.merged]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Dropped at a new spot: slide the bubble from the release point to the new spot
  const landing = useRef<{ dx: number; dy: number; vx: number; vy: number } | null>(null);
  const drop = useCallback(
    (a: MiniAnchor, dx: number, dy: number, vx: number, vy: number) => {
      landing.current = { dx, dy, vx, vy };
      setAnchor(a);
    },
    [setAnchor]
  );

  const d = useDraggable('player', {
    anchor,
    origin: () => {
      const g = geomRef.current;
      return { cx: g.x + half, cy: g.y + half };
    },
    drop,
  });
  busy.current = d.active;

  useLayoutEffect(() => {
    const prevGeom = geomRef.current;
    geomRef.current = geom;
    const l = landing.current;
    landing.current = null;
    if (!l) return;
    const ox = prevGeom.x + l.dx - geom.x;
    const oy = prevGeom.y + l.dy - geom.y;
    cancelAnimation(d.tx);
    cancelAnimation(d.ty);
    d.tx.value = ox;
    d.ty.value = oy;
    // Continue from the exact release velocity then snap into the new spot (before: always a 220 ms flight, ignoring the fling → hitch on release)
    d.tx.value = withSpring(0, { ...GLIDE, velocity: clampV(l.vx) });
    d.ty.value = withSpring(0, { ...GLIDE, velocity: clampV(l.vy) });
  }, [geom.x, geom.y, anchor.edge, anchor.t]); // eslint-disable-line react-hooks/exhaustive-deps

  // Bubble sinks slightly when touched
  const press = useRef(new Animated.Value(1)).current;
  const pressIn = () => {
    prewarmPlayer(); // finger just touched: wake the player screen early so lifting opens it with all buttons ready
    Animated.timing(press, { toValue: 0.9, duration: 70, useNativeDriver: USE_NATIVE }).start();
  };
  const pressOut = () => Animated.timing(press, { toValue: 1, duration: 160, easing: Easing.out(Easing.quad), useNativeDriver: USE_NATIVE }).start();

  // Detach effect: fly from the dock's Player item to the bubble position.
  // Runs as a layout effect so the bubble is hidden before it can show at its final spot.
  useLayoutEffect(() => {
    if (theme.miniPlayer.merged || hidden) return;
    const origin = emergeFrom;
    cancelAnimation(d.tx);
    cancelAnimation(d.ty);
    cancelAnimation(d.scale);
    cancelAnimation(d.opacity);
    d.tx.value = 0;
    d.ty.value = 0;
    // When tapping to open the player, the sink (0.9) is cut off midway because the bubble hides immediately => reappearing must reset the size,
    // otherwise the player shrinks back to 60pt and then the bubble shows at 54pt (looks like a jerk smaller)
    press.stopAnimation();
    press.setValue(1);

    if (!origin) {
      d.scale.value = 1;
      d.opacity.value = 1;
      return;
    }

    const g = geomRef.current;
    d.scale.value = 0.3;
    d.opacity.value = 0;
    d.tx.value = origin.cx - (g.x + half);
    d.ty.value = origin.cy - (g.y + half);
    const out = { duration: 320, easing: REasing.out(REasing.cubic) };
    d.tx.value = withTiming(0, out);
    d.ty.value = withTiming(0, out);
    d.scale.value = withTiming(1, out);
    d.opacity.value = withTiming(1, { duration: 160 });
    setEmergeFrom(null);
  }, [theme.miniPlayer.merged, hidden]);

  if (theme.miniPlayer.merged) return null;
  if (theme.dock.mode === 'apple' || theme.dock.mode === 'zyx') return null; // the Apple Music dock has its own mini player (pill; in landscape centered at the bottom — AppleDockLand)
  // While the player is open: the bubble stays (hidden), not unmounted. Closing the player just shows it again — cover and glass edge
  // are already drawn. Before it was unmounted and rebuilt, so the image showed first and the glass edge a beat later (a "jerk" on close)

  // Single tap: open the player right away (no longer waits to see if it's a double tap)
  const openPlayer = () => {
    const g = geomRef.current;
    playerOrigin.current = { x: g.x + INSET, y: g.y + INSET, w: S - INSET * 2, h: S - INSET * 2, r: artRadius, slab: true };
    onOpen();
  };

  return (
    <View pointerEvents={hidden ? 'none' : 'box-none'} style={[styles.layer, { left: rect.x, top: rect.y, zIndex: d.zIndex, opacity: hidden ? 0 : 1 }]}>
      <View ref={playerRef} collapsable={false} pointerEvents="box-none" style={{ width: S, height: S }}>
        <GestureDetector gesture={d.gesture}>
        <RAnimated.View style={[{ width: S, height: S }, d.moveStyle]}>
          <RAnimated.View
            style={[
              { width: S, height: S, borderRadius: bubbleRadius, borderCurve: 'continuous' },
              solidShadow(1.15, theme.colors.glassTint !== 'dark'),
              skinMode.id ? { boxShadow: skinMode.look.floatShadow || undefined } : null,
              d.liftStyle,
            ]}
          >
            <Pressable
              {...d.pressProps}
              onPressIn={pressIn}
              onPressOut={() => {
                pressOut();
                d.pressProps.onPressOut();
              }}
              testID="mini-bubble"
              onPress={openPlayer}
            >
              <Animated.View style={{ transform: [{ scale: press }] }}>
                <ArtSlab track={track} size={S} radius={bubbleRadius} />
              </Animated.View>
            </Pressable>
          </RAnimated.View>
        </RAnimated.View>
        </GestureDetector>
      </View>
    </View>
  );
}

// Finger velocity (px/ms) → px/s for the spring, capped so a hard fling doesn't fly off
const clampV = (v: number) => Math.max(-4, Math.min(4, v || 0)) * 1000;

const styles = StyleSheet.create({
  layer: { position: 'absolute' },
  // Bubble has no shadow (looks more natural); while held to drag it only grows slightly (1.08)
});
