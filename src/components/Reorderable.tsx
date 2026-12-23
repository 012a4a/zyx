import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, useLongPressGesture } from 'react-native-gesture-handler';
import Animated, {
  SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useTheme } from '../theme/ThemeProvider';
import { computeSlots, Geometry, GridResult, moveId, slotIndexAt } from './gridLayout';
import { useReorderContext } from './ReorderableScrollView';
import { useScreenSize } from './ScreenSize';

// Drag-to-reorder list/grid. Must be inside a ReorderableScrollView.
//
// Everything drag-related runs on the UI thread:
//  - Each cell has coordinates (px, py) as shared values, always absolute within the container.
//    Reordering only changes target coordinates, never the real layout.
//  - The holding finger is tracked separately by ReorderableScrollView (by id), so a second finger
//    touching the screen to scroll doesn't make the card jump.
//  - The JS thread is only called once released (onReorder).

const LONG_PRESS_MS = 300;
const CARD_INSET = 8; // the floating card is this many px bigger than the cell on each side
const MOVE_SPRING = { damping: 20, stiffness: 220, mass: 1, overshootClamping: true }; // cells sliding to make room / the dropped card flying into its cell
const LIFT_SPRING = { damping: 14, stiffness: 220, mass: 1, overshootClamping: true };
const LIFT_SCALE = 1.05;
// One-column lists (10/12): the lifted row spans the page, so it grows less and reaches only 4 pt past the row, and
// stays inside the page's 16 pt side margin instead of running off the screen
const LIST_LIFT_SCALE = 1.02;
const LIST_CARD_INSET = 4;
const EPS = 0.5;

// Shared values used by both Reorderable and each cell
interface Shared {
  hypOrder: SharedValue<string[]>; // hypothetical order from the current finger position
  layout: Readonly<SharedValue<GridResult>>; // cell coordinates by hypOrder
  dragId: SharedValue<string | null>; // cell following the finger
  activeId: SharedValue<string | null>; // floating cell (including while flying into place after release)
  dragX: SharedValue<number>;
  dragY: SharedValue<number>;
  scale: SharedValue<number>;
  lift: SharedValue<number>; // 0 = resting on the table, 1 = lifted
  animate: SharedValue<boolean>; // false before measuring: place cells directly, no animation
}

interface Props<T extends { id: string }> {
  data: T[];
  enabled: boolean;
  // Grid description (columns = 1 is the list view)
  columns: number;
  cellWidth: number;
  gapX: number;
  gapY: number;
  renderItem: (item: T) => React.ReactNode;
  onReorder: (ids: string[]) => void;
  // Estimated cell height (when cells are equal height): with it the list shows from the first frame,
  // instead of hiding until measured (less "flash")
  estimatedHeight?: number;
  // Only mount the rows near the screen (one column of equal-height rows, needs estimatedHeight). A long playlist
  // used to mount every row: 300 rows x (1 reaction + 2 animated styles + 1 gesture), ~900 worklets on the first
  // touch and a slow open (user feedback 30/11). Rows outside the window are not mounted; cheap grey placeholder
  // rows cover a wider band so a fast fling shows "loading" rows instead of empty space.
  windowed?: boolean;
  // How the lifted row looks (10/12, Live room queue): its own fill and edge, and how much it grows. Default = the
  // theme's surface with an accent edge, grown 5%
  // shadow: false drops the drop shadow (a shadow cut off by the scroll area's sides showed as two lines, 10/12)
  lift?: { color: string; border: string; scale: number; shadow?: boolean };
}

// windowed: rows are mounted in chunks around the first visible row
const WIN_CHUNK = 8; // the window moves in steps of this many rows (fewer re-renders while scrolling)
const WIN_BEFORE = 16; // real rows kept above the screen
const WIN_AFTER = 24; // real rows kept below the screen
const WIN_PLACEHOLDER = 40; // placeholder rows beyond the real ones, on each side

interface CellProps {
  single?: boolean;
  noShadow?: boolean;
  id: string;
  fallbackIndex: number;
  width: number;
  enabled: boolean;
  accent: string;
  cardColor: string; // floating card color when lifted (from the theme)
  sh: Shared;
  begin: (id: string) => void; // worklet
  onMeasure: (id: string, height: number) => void;
  children: React.ReactNode;
}

function Cell({ id, fallbackIndex, width, enabled, accent, cardColor, noShadow, single, sh, begin, onMeasure, children }: CellProps) {
  const { hypOrder, layout, dragId, activeId, dragX, dragY, scale, lift, animate } = sh;
  const { manual } = useReorderContext();
  const px = useSharedValue(0);
  const py = useSharedValue(0);

  // Decide this cell's coordinates: follow the finger while dragging, otherwise slide to its target cell
  useAnimatedReaction(
    () => {
      if (dragId.value === id) return { drag: true, x: dragX.value, y: dragY.value };
      let idx = hypOrder.value.indexOf(id);
      if (idx < 0) idx = fallbackIndex; // new cell, hypOrder not updated yet
      const r = layout.value.rects[idx];
      return r ? { drag: false, x: r.x, y: r.y } : null;
    },
    (t, prev) => {
      if (!t) return;
      if (t.drag || !prev) {
        px.value = t.x;
        py.value = t.y;
        return;
      }
      if (!prev.drag && Math.abs(prev.x - t.x) < EPS && Math.abs(prev.y - t.y) < EPS) return;
      if (animate.value) {
        // Right after release the cell is at the finger, so it flies straight from there into its cell, no jump
        px.value = withSpring(t.x, MOVE_SPRING);
        py.value = withSpring(t.y, MOVE_SPRING);
      } else {
        px.value = t.x;
        py.value = t.y;
      }
    }
  );

  const style = useAnimatedStyle(() => {
    const active = activeId.value === id;
    return {
      transform: [{ translateX: px.value }, { translateY: py.value }, { scale: active ? scale.value : 1 }],
      zIndex: active ? 50 : 0,
    };
  });

  // Floating card: brighter background, 4 rounded corners, drop shadow, slightly bigger than the cell
  const cardStyle = useAnimatedStyle(() => ({
    opacity: activeId.value === id ? lift.value : 0,
  }));

  // Long-press to lift the cell. Allowed to run alongside the ScrollView's finger-tracking gesture.
  const press = useLongPressGesture({
    enabled,
    minDuration: LONG_PRESS_MS,
    simultaneousWith: manual,
    onActivate: () => {
      begin(id);
    },
  });

  return (
    <Animated.View
      onLayout={(e) => onMeasure(id, e.nativeEvent.layout.height)}
      style={[styles.cell, { width }, style]}
    >
      <Animated.View pointerEvents="none" style={[styles.card, { borderColor: accent, backgroundColor: cardColor }, single && styles.listCard, noShadow && styles.flat, cardStyle]} />
      <GestureDetector gesture={press}>
        <View collapsable={false}>{children}</View>
      </GestureDetector>
    </Animated.View>
  );
}

export function Reorderable<T extends { id: string }>({
  data,
  enabled,
  columns,
  cellWidth,
  gapX,
  gapY,
  renderItem,
  onReorder,
  estimatedHeight,
  windowed: windowedProp = false,
  lift: liftLook,
}: Props<T>) {
  const { theme } = useTheme();
  const { height: winHeight } = useScreenSize();
  const windowed = windowedProp && columns === 1 && !!estimatedHeight;
  // declared before the worklets below that capture setDragging
  const [dragging, setDragging] = useState<string | null>(null);
  const [chunk, setChunk] = useState(0);
  const { candidateId, trackedId, cancelled, fingerX, fingerY, scrollY } = useReorderContext();

  const ids = useMemo(() => data.map((d) => d.id), [data]);
  const geom = useMemo<Geometry>(
    () => ({ columns, cellWidth, gapX, gapY }),
    [columns, cellWidth, gapX, gapY]
  );

  // ----- Measure each cell's real height (depends on font size, view style...) -----
  const heights = useRef<Record<string, number>>({});
  const lastH = useRef(estimatedHeight ?? 0); // temporary for new unmeasured cells
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [version, setVersion] = useState(0);
  const [ready, setReady] = useState(!!estimatedHeight); // hide the list until the first measurement

  const heightsSV = useSharedValue<Record<string, number>>({});
  const fallbackH = useSharedValue(estimatedHeight ?? 0);
  const geomSV = useSharedValue<Geometry>(geom);
  const hypOrder = useSharedValue<string[]>(ids);
  const animate = useSharedValue(false);

  const dragId = useSharedValue<string | null>(null);
  const activeId = useSharedValue<string | null>(null);
  const dragX = useSharedValue(0);
  const dragY = useSharedValue(0);
  const scale = useSharedValue(1);
  const lift = useSharedValue(0);

  // State at drag start
  const baseOrder = useSharedValue<string[]>([]); // order at drag start (for cancel)
  const originX = useSharedValue(0); // the dragged item's cell coordinates at start
  const originY = useSharedValue(0);
  const startFX = useSharedValue(0); // finger position at start
  const startFY = useSharedValue(0);
  const scrollStart = useSharedValue(0);

  const layout = useDerivedValue(() =>
    computeSlots(hypOrder.value, heightsSV.value, fallbackH.value, geomSV.value)
  );

  // Batch onLayout calls in the same tick into one update
  const flush = useCallback(() => {
    flushTimer.current = null;
    heightsSV.value = { ...heights.current };
    fallbackH.value = lastH.current;
    setVersion((v) => v + 1);
  }, [heightsSV, fallbackH]);

  const onMeasure = useCallback(
    (id: string, h: number) => {
      if (Math.abs((heights.current[id] ?? -1) - h) < EPS) return;
      heights.current[id] = h;
      lastH.current = h;
      if (flushTimer.current === null) flushTimer.current = setTimeout(flush, 0);
    },
    [flush]
  );

  useEffect(
    () => () => {
      if (flushTimer.current !== null) clearTimeout(flushTimer.current);
    },
    []
  );

  // Container height from the data's current order (correct once measured)
  const totalHeight = useMemo(
    () => computeSlots(ids, heights.current, lastH.current, geom).totalHeight,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ids, geom, version]
  );

  // Sync when data or geometry changes from outside (view style, filter, A-Z, after a drop...)
  useLayoutEffect(() => {
    hypOrder.value = ids;
  }, [ids, hypOrder]);

  useLayoutEffect(() => {
    geomSV.value = geom;
  }, [geom, geomSV]);

  // Show the list once every cell has been measured the first time; from then on animate when cells move
  useEffect(() => {
    if (!ready && ids.every((id) => heights.current[id] !== undefined)) setReady(true);
  }, [ready, ids, version]);

  useEffect(() => {
    animate.value = ready;
  }, [ready, animate]);

  // Report the new order outward (called on the JS thread on release)
  const onReorderRef = useRef(onReorder);
  onReorderRef.current = onReorder;
  const commit = useCallback((order: string[]) => {
    onReorderRef.current(order);
  }, []);

  // Held long enough on a cell: lift it and attach it to the finger that just touched down
  const begin = (id: string) => {
    'worklet';
    const tid = candidateId.value;
    if (tid < 0 || trackedId.value >= 0 || dragId.value !== null) return;
    const order = hypOrder.value;
    const idx = order.indexOf(id);
    const rect = layout.value.rects[idx];
    if (idx < 0 || !rect) return;

    trackedId.value = tid;
    cancelled.value = false;
    baseOrder.value = order;
    originX.value = rect.x;
    originY.value = rect.y;
    startFX.value = fingerX.value;
    startFY.value = fingerY.value;
    scrollStart.value = scrollY.value;
    dragX.value = rect.x;
    dragY.value = rect.y;
    dragId.value = id;
    activeId.value = id;
    if (windowed) scheduleOnRN(setDragging, id); // keep this row mounted even when it is dragged far away
    lift.value = withTiming(1, { duration: 120 });
    scale.value = withSpring(liftLook?.scale ?? (columns === 1 ? LIST_LIFT_SCALE : LIFT_SCALE), LIFT_SPRING);
  };

  // Whenever the finger or scroll position changes: the card follows the finger and the hypothetical order is recomputed.
  // The scroll position is added, so when a second finger scrolls the list the card stays under the first finger.
  useAnimatedReaction(
    () => (dragId.value === null ? null : { fx: fingerX.value, fy: fingerY.value, sy: scrollY.value }),
    (cur) => {
      const id = dragId.value;
      if (cur === null || id === null) return;
      const dx = cur.fx - startFX.value;
      const dy = cur.fy - startFY.value + (cur.sy - scrollStart.value);
      // a one-column list only moves up and down: the held row never slides sideways (10/12)
      dragX.value = geomSV.value.columns === 1 ? originX.value : originX.value + dx;
      dragY.value = originY.value + dy;

      // The target cell is the one whose center is closest to the dragged card's center
      const order = hypOrder.value;
      const h = heightsSV.value[id] ?? fallbackH.value;
      const idx = slotIndexAt(
        layout.value.rects,
        originX.value + geomSV.value.cellWidth / 2 + dx,
        originY.value + h / 2 + dy
      );
      if (idx >= 0 && idx !== order.indexOf(id)) hypOrder.value = moveId(order, id, idx);
    }
  );

  // Released (or cancelled): commit the order, the card flies into its cell
  useAnimatedReaction(
    () => trackedId.value,
    (cur, prev) => {
      if (prev === null || prev < 0 || cur >= 0) return;
      const id = dragId.value;
      if (id === null) return;

      const base = baseOrder.value;
      const finalOrder = cancelled.value ? base : hypOrder.value;
      hypOrder.value = finalOrder;
      dragId.value = null; // from here the cell slides from the finger into its own cell
      if (windowed) scheduleOnRN(setDragging, null);
      scale.value = withSpring(1, LIFT_SPRING);
      lift.value = withTiming(0, { duration: 260 }, (finished) => {
        if (finished && dragId.value === null) activeId.value = null;
      });

      let changed = false;
      for (let i = 0; i < finalOrder.length; i++) {
        if (finalOrder[i] !== base[i]) {
          changed = true;
          break;
        }
      }
      if (changed) scheduleOnRN(commit, finalOrder);
    }
  );

  // ----- windowed: which rows are mounted -----
  const listTop = useSharedValue(0); // where this list starts inside the scroll content (header above it)
  useAnimatedReaction(
    () => {
      if (!windowed) return 0;
      const step = Math.max(1, fallbackH.value + geomSV.value.gapY);
      const first = Math.floor((scrollY.value - listTop.value) / step);
      return Math.floor(Math.max(0, first) / WIN_CHUNK);
    },
    (c, prev) => {
      if (windowed && c !== prev) scheduleOnRN(setChunk, c);
    }
  );
  const rowStep = (lastH.current || estimatedHeight || 1) + gapY;
  const visibleRows = Math.ceil(winHeight / rowStep) + 1;
  const from = windowed ? Math.max(0, chunk * WIN_CHUNK - WIN_BEFORE) : 0;
  const to = windowed ? Math.min(data.length, chunk * WIN_CHUNK + WIN_CHUNK + visibleRows + WIN_AFTER) : data.length;
  const phFrom = windowed ? Math.max(0, from - WIN_PLACEHOLDER) : 0;
  const phTo = windowed ? Math.min(data.length, to + WIN_PLACEHOLDER) : 0;

  const sh = { hypOrder, layout, dragId, activeId, dragX, dragY, scale, lift, animate };
  const cell = (item: T, i: number) => (
    <Cell
      key={item.id}
      id={item.id}
      fallbackIndex={i}
      width={cellWidth}
      enabled={enabled}
      accent={liftLook?.border ?? (columns === 1 ? theme.colors.border : theme.colors.accent)}
      single={columns === 1}
      cardColor={liftLook?.color ?? theme.colors.surface}
      noShadow={liftLook?.shadow === false}
      sh={sh}
      begin={begin}
      onMeasure={onMeasure}
    >
      {renderItem(item)}
    </Cell>
  );

  let cells: React.ReactNode[];
  if (!windowed) cells = data.map(cell);
  else {
    cells = [];
    for (let i = from; i < to; i++) cells.push(cell(data[i], i));
    // the row being dragged stays mounted wherever it is
    if (dragging) {
      const di = data.findIndex((d) => d.id === dragging);
      if (di >= 0 && (di < from || di >= to)) cells.push(cell(data[di], di));
    }
  }

  return (
    <View
      collapsable={false}
      style={{ height: totalHeight, opacity: ready ? 1 : 0 }}
      onLayout={windowed ? (e) => (listTop.value = e.nativeEvent.layout.y) : undefined}
    >
      {windowed && (
        <Placeholders
          ranges={[
            [phFrom, from],
            [to, phTo],
          ]}
          step={rowStep}
          rowH={rowStep - gapY}
          width={cellWidth}
          color={theme.colors.textSecondary}
        />
      )}
      {cells}
    </View>
  );
}

// Grey stand-in rows (thumbnail + two lines) where real rows are not mounted yet; plain Views, no gestures or
// animations, so a few dozen of them cost almost nothing. Real rows are drawn on top once the window catches up.
const Placeholders = React.memo(function Placeholders({
  ranges,
  step,
  rowH,
  width,
  color,
}: {
  ranges: [number, number][];
  step: number;
  rowH: number;
  width: number;
  color: string;
}) {
  const thumb = Math.max(24, Math.min(56, rowH - 20));
  const rows: React.ReactNode[] = [];
  for (const [a, b] of ranges) {
    for (let i = a; i < b; i++) {
      rows.push(
        <View key={i} style={[styles.ph, { top: i * step, height: rowH, width }]}>
          <View style={{ width: thumb, height: thumb, borderRadius: 6, backgroundColor: color, opacity: 0.12 }} />
          <View style={{ flex: 1, marginLeft: 12, gap: 8 }}>
            <View style={{ width: '62%', height: 11, borderRadius: 4, backgroundColor: color, opacity: 0.14 }} />
            <View style={{ width: '38%', height: 9, borderRadius: 4, backgroundColor: color, opacity: 0.1 }} />
          </View>
        </View>
      );
    }
  }
  return <>{rows}</>;
}, (a, b) => a.step === b.step && a.rowH === b.rowH && a.width === b.width && a.color === b.color && JSON.stringify(a.ranges) === JSON.stringify(b.ranges));

const styles = StyleSheet.create({
  ph: {
    position: 'absolute',
    left: 0,
    flexDirection: 'row',
    alignItems: 'center',
  },
  cell: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
  card: {
    position: 'absolute',
    top: -CARD_INSET,
    left: -CARD_INSET,
    right: -CARD_INSET,
    bottom: -CARD_INSET,
    borderRadius: 14,
    borderWidth: 1.5,
    shadowColor: '#000000',
    shadowOpacity: 0.6,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
    elevation: 16,
  },
  flat: { shadowOpacity: 0, elevation: 0 },
  listCard: { top: -LIST_CARD_INSET, left: -LIST_CARD_INSET, right: -LIST_CARD_INSET, bottom: -LIST_CARD_INSET, borderWidth: 1 },
});
