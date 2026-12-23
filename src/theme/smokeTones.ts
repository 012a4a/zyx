// "Colour smoke" set: the colour range the user picks for the smoke background (shader in effects/smoke.ts) + a UI palette that follows it.
// Each range has 4 shader colours (0..1): c0 dark base, c1 main smoke, c2 highlight, c3 shadow — same order as the vinyl player.
// 'cover': colours from the playing song's cover (coverTint); with no song, the coffee range
import type { Palette } from './presets';

export type SmokeTone = 'coffee' | 'violet' | 'ocean' | 'wine' | 'ash' | 'moss' | 'cover';
export const SMOKE_TONES: SmokeTone[] = ['coffee', 'violet', 'ocean', 'wine', 'ash', 'moss', 'cover'];

type Rgb = [number, number, number];
export const SMOKE_COLORS: Record<Exclude<SmokeTone, 'cover'>, { c: [Rgb, Rgb, Rgb, Rgb]; accent: string }> = {
  coffee: { c: [[0.07, 0.035, 0.018], [0.36, 0.2, 0.075], [0.62, 0.38, 0.13], [0.17, 0.085, 0.035]], accent: '#E8A862' },
  violet: { c: [[0.04, 0.02, 0.08], [0.22, 0.1, 0.38], [0.5, 0.3, 0.78], [0.12, 0.05, 0.22]], accent: '#BBA2FF' },
  ocean: { c: [[0.01, 0.04, 0.08], [0.05, 0.2, 0.36], [0.15, 0.5, 0.7], [0.03, 0.1, 0.2]], accent: '#72CCFF' },
  wine: { c: [[0.07, 0.01, 0.03], [0.36, 0.06, 0.14], [0.68, 0.2, 0.3], [0.18, 0.03, 0.08]], accent: '#FF8099' },
  ash: { c: [[0.04, 0.04, 0.05], [0.2, 0.2, 0.22], [0.45, 0.45, 0.48], [0.11, 0.11, 0.12]], accent: '#DADAE2' },
  moss: { c: [[0.02, 0.05, 0.03], [0.12, 0.28, 0.14], [0.36, 0.55, 0.28], [0.06, 0.14, 0.07]], accent: '#A2E27F' },
};

const to255 = (c: Rgb, k = 1) => c.map((v) => Math.round(Math.max(0, Math.min(1, v * k)) * 255)) as Rgb;
const hex = (c: number[]) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
function hexToRgb01(h: string): Rgb | null {
  const m = /^#?([0-9a-f]{6})/i.exec(h);
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

// The 4 shader colours (12 numbers in a row) for the chosen range. cover: built from the cover's background + accent
export function smokeUniformColors(tone: SmokeTone, cover?: { bg: string; accent: string } | null): number[] {
  if (tone === 'cover') {
    const a = cover ? hexToRgb01(cover.accent) : null;
    const b = cover ? hexToRgb01(cover.bg) : null;
    if (!a || !b) return SMOKE_COLORS.coffee.c.flat();
    const k = (c: Rgb, f: number): Rgb => [c[0] * f, c[1] * f, c[2] * f];
    return [k(b, 0.55), k(a, 0.5), k(a, 0.92), k(a, 0.22)].flat();
  }
  return SMOKE_COLORS[tone].c.flat();
}

// UI palette for the range: the range's dark base, cards / glass leaning toward the main smoke, the range's bright accent
export function smokePalette(tone: Exclude<SmokeTone, 'cover'>): Partial<Palette> {
  const { c, accent } = SMOKE_COLORS[tone];
  const bg = to255(c[0]);
  const surf = to255(c[3], 1.25);
  const glass = to255(c[3], 0.9);
  return {
    bg: hex(bg),
    surface: hex(surf),
    card: `rgba(${surf.join(',')},0.58)`,
    accent,
    glass: `rgba(${glass.join(',')},0.55)`,
    glassRgb: glass.join(','),
    switchOff: hex(to255(c[1], 0.7)),
  };
}
