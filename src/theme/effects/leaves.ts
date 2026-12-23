// Icon-style leaf shapes (solid leaf, veins cut out).
// Each pattern is an SVG string in a frame 2 tall (leaf tip y = -1, stem y ≈ 1), filled even-odd: veins inside become hollow slits.
// Strings can pass to the UI thread; SkPath is built in a worklet (see makeLeafPaths).

const f = (n: number) => n.toFixed(3);

// Midrib slit: slightly curved, wide at the base, tapering to the tip
const midrib = (bend: number, top = -0.72, base = 0.86, w = 0.045) =>
  `M${f(-w)} ${f(base)}Q${f(bend - w)} 0 ${f(bend * 0.4)} ${f(top)}Q${f(bend + w * 0.6)} 0 ${f(w)} ${f(base)}Z`;

// Side vein slit: from the midrib angling up to the leaf edge
function sideVeins(ys: number[], len: number, bend = 0) {
  let d = '';
  for (const y of ys) {
    for (const s of [-1, 1]) {
      const x0 = s * 0.075 + bend * (1 - (y + 1) / 2) * 0.4;
      const x1 = x0 + s * len;
      const y1 = y - len * 0.75;
      d += `M${f(x0)} ${f(y)}L${f(x1)} ${f(y1)}L${f(x1 - s * 0.03)} ${f(y1 - 0.07)}L${f(x0)} ${f(y - 0.08)}Z`;
    }
  }
  return d;
}

// Almond-shaped leaf body, pointed tip slightly off-center (lean) for a natural look
const almond = (lean: number, wide = 0.72) =>
  `M0 1C${f(-wide)} 0.55 ${f(-wide + 0.05)} -0.45 ${f(lean)} -1C${f(wide)} -0.5 ${f(wide + 0.02)} 0.5 0 1Z`;

// Round plump leaf with a stem
const round = `M0 0.92C-0.85 0.75 -0.8 -0.55 0.05 -1C0.85 -0.55 0.82 0.75 0 0.92Z M-0.035 0.98L0.035 0.98L0.05 1.3L-0.05 1.3Z`;

// Serrated leaf: the edge is sharp teeth pointing toward the tip
function serrated() {
  const n = 6; // teeth per side
  const width = (t: number) => Math.pow(Math.sin(Math.PI * t), 0.85) * 0.62; // t: 0 = stem, 1 = tip
  const left: string[] = [];
  const right: string[] = [];
  for (let k = 0; k < n; k++) {
    const t0 = 0.08 + (k / n) * 0.88;
    const t1 = 0.08 + ((k + 0.7) / n) * 0.88;
    // notch point and tooth tip (the tip sticks out and a bit higher)
    left.push(`${f(-width(t0))} ${f(1 - t0 * 2)}`, `${f(-width(t1) - 0.11)} ${f(1 - t1 * 2 - 0.06)}`);
    right.push(`${f(width(t0))} ${f(1 - t0 * 2)}`, `${f(width(t1) + 0.11)} ${f(1 - t1 * 2 - 0.06)}`);
  }
  return `M0 1L${left.join('L')}L0 -1L${right.reverse().join('L')}Z`;
}

export const LEAF_SVGS: string[] = [
  // Almond leaf, curved midrib slit
  almond(0.12) + midrib(0.1),
  // Almond leaf, midrib + side veins
  almond(0.08, 0.7) + midrib(0.06) + sideVeins([0.5, 0.12, -0.24], 0.3, 0.06),
  // Round leaf with stem, straight midrib
  round + midrib(0, -0.7, 0.8, 0.04),
  // Serrated leaf, midrib slit
  serrated() + midrib(0.04, -0.75, 0.88, 0.04),
];

// Leaf colors: fresh green like the icons, a few lighter and darker shades
export const LEAF_COLORS = ['#6CC24A', '#5BB33B', '#7ACD57', '#4FA233', '#88D266'];

// Draw one leaf: r = half the leaf height (px), rot = rotation (deg), flip = -1..1 (flipping like a leaf tumbling in the wind)
export function drawLeaf(
  canvas: import('@shopify/react-native-skia').SkCanvas,
  paint: import('@shopify/react-native-skia').SkPaint,
  path: import('@shopify/react-native-skia').SkPath,
  x: number,
  y: number,
  r: number,
  rot: number,
  flip: number
) {
  'worklet';
  canvas.save();
  canvas.translate(x, y);
  canvas.rotate(rot, 0, 0);
  // Don't flatten fully to 0 (leaf vanishes), keep at least 15% width
  const sx = Math.sign(flip || 1) * Math.max(0.15, Math.abs(flip));
  canvas.scale(r * sx, r);
  canvas.drawPath(path, paint);
  canvas.restore();
}

// Build the leaf patterns into SkPaths (called in a worklet)
export function makeLeafPaths(Skia: typeof import('@shopify/react-native-skia').Skia, svgs: string[]) {
  'worklet';
  return svgs.map((d) => {
    const p = Skia.Path.MakeFromSVGString(d);
    if (!p) return null;
    // even-odd: veins inside the leaf become hollow slits
    return Skia.PathBuilder.MakeFromPath(p).setFillType(1).build();
  });
}
