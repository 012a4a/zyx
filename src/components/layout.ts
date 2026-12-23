import { ViewStyle } from 'react-native';
import { EdgeInsets } from 'react-native-safe-area-context';
import { useScreenSize } from './ScreenSize';
import { Edge, MiniAnchor, Position, Theme } from '../theme/types';

// Size and position of the "phone frame" in the window (measured, see ScreenSize.tsx)
export function useFrame() {
  const { width, height } = useScreenSize();
  return { width, height, left: 0 };
}

// Each tab's cell on the dock (Apple Music style): long along the dock so the bar looks slim, not boxy.
// main = along the dock, cross = dock thickness. With labels the cell is taller to fit the text.
export const DOCK_PADDING = 6;
export const DOCK_GAP = 2;
export function dockCell(position: Position, labels: boolean) {
  const vertical = position !== 'top' && position !== 'bottom';
  if (vertical) return labels ? { main: 56, cross: 68 } : { main: 52, cross: 56 };
  // Landscape: as wide as the vertical dock, cells wide like Apple Music's tab bar
  return labels ? { main: 80, cross: 62 } : { main: 72, cross: 58 };
}
// Max dock thickness (used to reserve space at the end of scroll lists)
export const DOCK_THICKNESS = 68 + DOCK_PADDING * 2;
// Sideways Apple Music / Seas dock column (10/12: 76 looked too big, 62 on 20/11 too small): its width, and the strip
// on the right that pages leave free for it (the column plus 4 pt each side)
export const LAND_COL = 64;
export const landDockStrip = (mode: string) => (mode === 'apple' || mode === 'zyx' ? LAND_COL + 8 : DOCK_THICKNESS);

const MP_ALBUM = 44;
const MP_BUTTON = 40;
const MP_PADDING = 8;
const MP_GAP = 6;
export const MP_THICKNESS = MP_ALBUM + MP_PADDING * 2;

export const STACK_GAP = 10;

// Only top and bottom are horizontal, every other position is vertical
export const isVertical = (p: Position) => p !== 'top' && p !== 'bottom';

export function dockSize(count: number, position: Position, labels: boolean) {
  const c = dockCell(position, labels);
  const length = count * c.main + (count - 1) * DOCK_GAP + DOCK_PADDING * 2;
  const thick = c.cross + DOCK_PADDING * 2;
  return isVertical(position) ? { width: thick, height: length } : { width: length, height: thick };
}

// offset: extra push along the vertical axis (used when stacking 2 blocks at the same position)
function place(position: Position, insets: EdgeInsets, m: number, offset = 0): ViewStyle {
  const top = insets.top + m;
  const bottom = insets.bottom + m;
  const left = insets.left + m;
  const right = insets.right + m;

  switch (position) {
    case 'bottom':
      return { left: 0, right: 0, bottom: bottom + offset, alignItems: 'center' };
    case 'top':
      return { left: 0, right: 0, top: top + offset, alignItems: 'center' };
    case 'left':
      return { top: 0, bottom: 0, left, justifyContent: 'center' };
    case 'right':
      return { top: 0, bottom: 0, right, justifyContent: 'center' };
    case 'top-left':
      return { top: top + offset, left };
    case 'top-right':
      return { top: top + offset, right };
    case 'bottom-left':
      return { bottom: bottom + offset, left };
    case 'bottom-right':
      return { bottom: bottom + offset, right };
  }
}

export type Rect = { x: number; y: number; w: number; h: number };

const clamp = (v: number, lo: number, hi: number) => {
  'worklet';
  return Math.max(lo, Math.min(hi, v));
};

const FULL_LENGTH = MP_ALBUM + 3 * MP_BUTTON + 3 * MP_GAP + MP_PADDING * 2;
const edgeVertical = (e: Edge) => {
  'worklet';
  return e === 'left' || e === 'right';
};

// Mini player size: full form (long bar) or bubble form (circle / rounded square)
function miniSize(edge: Edge, collapsed: boolean) {
  if (collapsed) return { w: MP_THICKNESS, h: MP_THICKNESS };
  return edgeVertical(edge) ? { w: MP_THICKNESS, h: FULL_LENGTH } : { w: FULL_LENGTH, h: MP_THICKNESS };
}

// Rectangle the dock occupies on screen
function dockRect(theme: Theme, insets: EdgeInsets, W: number, H: number): Rect {
  const { dock, miniPlayer } = theme;
  const m = dock.style.margin;
  const count = dock.items.length + (miniPlayer.merged ? 1 : 0);
  const { width: w, height: h } = dockSize(count, dock.position, dock.labels);
  const L = insets.left + m, R = W - insets.right - m, T = insets.top + m, B = H - insets.bottom - m;
  switch (dock.position) {
    case 'bottom': return { x: (W - w) / 2, y: B - h, w, h };
    case 'top': return { x: (W - w) / 2, y: T, w, h };
    case 'left': return { x: L, y: (H - h) / 2, w, h };
    case 'right': return { x: R - w, y: (H - h) / 2, w, h };
    case 'top-left': return { x: L, y: T, w, h };
    case 'top-right': return { x: R - w, y: T, w, h };
    case 'bottom-left': return { x: L, y: B - h, w, h };
    case 'bottom-right': return { x: R - w, y: B - h, w, h };
  }
}

type MiniRect = Rect & { vertical: boolean };

// Final mini player position: stick to the edge by anchor, then avoid the dock if they overlap.
//  - Dock in the middle of an edge (bottom/top/left/right) and mini player dropped on the same edge: place it just inside the dock, centered.
//  - Dock in a corner (vertical bar): dropped on the top/bottom edge next to the dock, the mini player stands vertically beside it, aligned with its end.
//    Dropped on the dock's edge, it slides along the edge up to the dock.
// vertical = whether the mini player is vertical or horizontal (a bubble still remembers it so it expands the right way).
export function resolveMini(theme: Theme, insets: EdgeInsets, W: number, H: number, anchor: MiniAnchor, collapsed: boolean): MiniRect {
  const m = theme.dock.style.margin;
  const gap = STACK_GAP;
  const { w, h } = miniSize(anchor.edge, collapsed);
  const L = insets.left + m, R = W - insets.right - m, T = insets.top + m, B = H - insets.bottom - m;
  const half = MP_THICKNESS / 2;
  const t = clamp(anchor.t, 0, 1);
  const horizontal = !edgeVertical(anchor.edge);
  const out = (r: Rect, vertical: boolean): MiniRect => ({ ...r, vertical });

  // The mini player center runs within [start + half bubble, end - half bubble] so bubble and long bar share the same t
  let x: number, y: number;
  if (horizontal) {
    x = clamp(L + half + t * (R - L - MP_THICKNESS) - w / 2, L, Math.max(L, R - w));
    y = anchor.edge === 'top' ? T : B - h;
  } else {
    y = clamp(T + half + t * (B - T - MP_THICKNESS) - h / 2, T, Math.max(T, B - h));
    x = anchor.edge === 'left' ? L : R - w;
  }
  const rect: Rect = { x, y, w, h };
  if (theme.miniPlayer.merged) return out(rect, !horizontal);

  const dock = dockRect(theme, insets, W, H);
  const hit = rect.x < dock.x + dock.w + gap && rect.x + w + gap > dock.x && rect.y < dock.y + dock.h + gap && rect.y + h + gap > dock.y;
  if (!hit) return out(rect, !horizontal);

  const fit = (r: Rect): Rect => ({ ...r, x: clamp(r.x, L, Math.max(L, R - r.w)), y: clamp(r.y, T, Math.max(T, B - r.h)) });
  const dp = theme.dock.position;

  if (dp === anchor.edge) {
    switch (anchor.edge) {
      case 'bottom': return out(fit({ x: dock.x + dock.w / 2 - w / 2, y: dock.y - gap - h, w, h }), false);
      case 'top': return out(fit({ x: dock.x + dock.w / 2 - w / 2, y: dock.y + dock.h + gap, w, h }), false);
      case 'left': return out(fit({ x: dock.x + dock.w + gap, y: dock.y + dock.h / 2 - h / 2, w, h }), true);
      case 'right': return out(fit({ x: dock.x - gap - w, y: dock.y + dock.h / 2 - h / 2, w, h }), true);
    }
  }

  // Dock in a corner, mini player horizontal on the top/bottom edge: stand vertically right beside the dock, aligned with its end
  const cornerDock = dp !== 'top' && dp !== 'bottom' && dp !== 'left' && dp !== 'right';
  if (cornerDock && horizontal) {
    const vs = collapsed ? { w: MP_THICKNESS, h: MP_THICKNESS } : { w: MP_THICKNESS, h: FULL_LENGTH };
    const onLeft = dp.endsWith('left');
    const onTop = dp.startsWith('top');
    return out(
      fit({
        x: onLeft ? dock.x + dock.w + gap : dock.x - gap - vs.w,
        y: onTop ? dock.y : dock.y + dock.h - vs.h,
        w: vs.w,
        h: vs.h,
      }),
      true
    );
  }

  // Slide along the edge toward whichever side has room and is closer
  if (horizontal) {
    const options = [dock.x - gap - w, dock.x + dock.w + gap].filter((c) => c >= L - 0.5 && c <= R - w + 0.5);
    if (options.length) {
      const best = options.reduce((a, b) => (Math.abs(a - rect.x) <= Math.abs(b - rect.x) ? a : b));
      return out({ ...rect, x: best }, false);
    }
  } else {
    const options = [dock.y - gap - h, dock.y + dock.h + gap].filter((c) => c >= T - 0.5 && c <= B - h + 0.5);
    if (options.length) {
      const best = options.reduce((a, b) => (Math.abs(a - rect.y) <= Math.abs(b - rect.y) ? a : b));
      return out({ ...rect, y: best }, true);
    }
  }

  // No room to slide: move inside the dock
  switch (anchor.edge) {
    case 'bottom': return out(fit({ ...rect, y: dock.y - gap - h }), false);
    case 'top': return out(fit({ ...rect, y: dock.y + dock.h + gap }), false);
    case 'left': return out(fit({ ...rect, x: dock.x + dock.w + gap }), true);
    case 'right': return out(fit({ ...rect, x: dock.x - gap - w }), true);
  }
}

// From the finger position, find the nearest edge and the position along it.
// prev: current edge. Near a corner keep the old edge unless the other is clearly closer, so it doesn't flip between two edges.
// worklet: the drag of the mini player picks its spot on the UI thread
export function targetAnchor(px: number, py: number, W: number, H: number, insets: EdgeInsets, m: number, prev?: Edge): MiniAnchor {
  'worklet';
  const d: Record<Edge, number> = { left: px, right: W - px, top: py, bottom: H - py };
  let edge = (Object.keys(d) as Edge[]).reduce((a, b) => (d[a] <= d[b] ? a : b));
  if (prev && prev !== edge && d[prev] <= d[edge] + 40) edge = prev;
  const half = MP_THICKNESS / 2;
  const L = insets.left + m, R = W - insets.right - m, T = insets.top + m, B = H - insets.bottom - m;
  const [lo, hi, v] = edgeVertical(edge) ? [T + half, B - half, py] : [L + half, R - half, px];
  return { edge, t: hi > lo ? clamp((v - lo) / (hi - lo), 0, 1) : 0.5 };
}

// Only the dock still uses the old positioning (8 fixed spots)
export function computeLayout(theme: Theme, insets: EdgeInsets) {
  return { dockStyle: place(theme.dock.position, insets, theme.dock.style.margin) };
}

// Split the screen into a 3x3 grid. The center cell picks the nearest edge.
export function targetPosition(x: number, y: number, w: number, h: number): Position {
  'worklet';
  const col = x < w / 3 ? 0 : x > (w * 2) / 3 ? 2 : 1;
  const row = y < h / 3 ? 0 : y > (h * 2) / 3 ? 2 : 1;

  if (row === 0) return col === 0 ? 'top-left' : col === 2 ? 'top-right' : 'top';
  if (row === 2) return col === 0 ? 'bottom-left' : col === 2 ? 'bottom-right' : 'bottom';
  if (col === 0) return 'left';
  if (col === 2) return 'right';

  const d = { left: x, right: w - x, top: y, bottom: h - y };
  return (Object.keys(d) as Array<keyof typeof d>).reduce((a, b) => (d[a] <= d[b] ? a : b));
}
