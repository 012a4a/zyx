// Grid math for drag-and-drop lists. Plain file (no React Native imports)
// so it can be tested on its own. Every cell is positioned absolutely by index, so reordering
// only changes target coordinates, never the real layout.
//
// The functions below are 'worklet' because they're called directly on the UI thread while dragging
// (see Reorderable.tsx). They can still be called normally on the JS thread.

export interface Geometry {
  columns: number; // 1 = list view
  cellWidth: number;
  gapX: number;
  gapY: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GridResult {
  rects: Rect[]; // rects[i] is the cell at position i
  totalHeight: number;
}

// heights: measured height of each cell. Unmeasured cells use fallbackH.
// A row's height is the tallest cell in it, cells aligned to the top edge.
export function computeSlots(
  ids: string[],
  heights: Record<string, number>,
  fallbackH: number,
  g: Geometry
): GridResult {
  'worklet';
  const cols = Math.max(1, Math.floor(g.columns));
  const rowCount = Math.ceil(ids.length / cols);
  const rowH: number[] = [];
  for (let r = 0; r < rowCount; r++) {
    let m = 0;
    for (let c = 0; c < cols; c++) {
      const id = ids[r * cols + c];
      if (id === undefined) break;
      m = Math.max(m, heights[id] ?? fallbackH);
    }
    rowH.push(m);
  }
  const rowTop: number[] = [];
  let y = 0;
  for (let r = 0; r < rowCount; r++) {
    rowTop.push(y);
    y += rowH[r] + g.gapY;
  }
  const rects = ids.map((_, i) => {
    const r = Math.floor(i / cols);
    const c = i % cols;
    return {
      x: c * (g.cellWidth + g.gapX),
      y: rowTop[r],
      width: g.cellWidth,
      height: rowH[r],
    };
  });
  const totalHeight = rowCount === 0 ? 0 : y - g.gapY;
  return { rects, totalHeight };
}

// Position (index) whose center is closest to (cx, cy). Returns -1 if there are no cells.
export function slotIndexAt(rects: Rect[], cx: number, cy: number): number {
  'worklet';
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    const dx = cx - (r.x + r.width / 2);
    const dy = cy - (r.y + r.height / 2);
    const d = dx * dx + dy * dy;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

// Returns a new array with id moved to toIndex. Doesn't modify the original.
export function moveId(order: string[], id: string, toIndex: number): string[] {
  'worklet';
  const from = order.indexOf(id);
  if (from < 0) return order;
  const next = order.slice();
  next.splice(from, 1);
  next.splice(Math.max(0, Math.min(toIndex, next.length)), 0, id);
  return next;
}
