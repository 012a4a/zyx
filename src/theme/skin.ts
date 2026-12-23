import { argbFromHex, hexFromArgb, Hct, MaterialDynamicColors as M, SchemeTonalSpot } from '@material/material-color-utilities';
import type { Palette } from './presets';

// Dot and Material (11/12): two flat styles next to Glass and Pop. No background photo, no blur, no refraction — every
// surface is a solid colour, so nothing is redrawn while a page scrolls.
//   Dot       monochrome, one red accent; depth from raised (light top edge + soft shadow) and recessed (inner shadow) surfaces
//   Material  tonal surfaces generated from the user's button colour with Google's colour algorithm (Material 3)
// Like Pop, the look is kept in a plain object for the fills and shadow helpers that are not components.
type SkinId = 'dot' | 'material';
export const isSkin = (s: string | undefined): s is SkinId => s === 'dot' || s === 'material';

interface SkinLook {
  up: string; // raised surface: cards, buttons, rows
  upShadow?: string;
  dn: string; // recessed surface: fields, switch tracks, wells
  dnShadow?: string;
  float: string; // floating chrome: dock, mini player
  floatShadow: string;
  onImage: string; // a control lying on a photo
  well: string; // the chosen tab in the dock: pressed in (Dot) or tinted with the accent (Material)
  wellShadow?: string;
  panelDark: string; // a sheet that is always dark whatever the theme (Queue, sound): solid, not see-through
  tint: string; // a card that leads the page (Home's greeting): the accent's container colour in Material
  tonal: string; // a secondary button
  knob: string; // the chosen side of a switch: a raised knob in the track (Dot) or the tonal fill (Material)
  knobShadow?: string;
}
export const skinMode: { id: SkinId | null; dark: boolean; look: SkinLook } = {
  id: null,
  dark: false,
  look: { up: '#FFFFFF', dn: '#E0E0E0', float: '#FFFFFF', floatShadow: '', onImage: 'rgba(0,0,0,0.4)', well: '#E0E0E0', knob: '#FFFFFF', tint: '#FFFFFF', tonal: '#FFFFFF', panelDark: '#161616' },
};

const DOT_LIGHT: Palette = {
  bg: '#ECECEA',
  surface: '#FBFBFA',
  card: '#FBFBFA',
  text: '#0E0E0E',
  textSecondary: '#6F6F6A',
  accent: '#0E0E0E',
  accentText: '#D42E24',
  onAccent: '#F4F4F2',
  border: '#D4D4D0',
  skeleton: 'rgba(14,14,14,0.08)',
  glass: '#FBFBFA',
  glassRgb: '251,251,250',
  glassTint: 'light',
  statusBar: 'dark-content',
  switchOff: '#DFDFDC',
};
const DOT_DARK: Palette = {
  bg: '#0A0A0A',
  surface: '#1A1A1A',
  card: '#1A1A1A',
  text: '#F2F2EE',
  textSecondary: '#8C8C87',
  accent: '#F2F2EE',
  accentText: '#FF453A',
  onAccent: '#0A0A0A',
  border: '#262626',
  skeleton: 'rgba(242,242,238,0.08)',
  glass: '#1A1A1A',
  glassRgb: '26,26,26',
  glassTint: 'dark',
  statusBar: 'light-content',
  switchOff: '#030303',
};
const DOT_LOOK_LIGHT: SkinLook = {
  up: '#FBFBFA',
  upShadow: 'inset 0px 1px 0px #FFFFFF, 0px 1px 2px rgba(0,0,0,0.07), 0px 8px 16px rgba(0,0,0,0.09)',
  dn: '#DFDFDC',
  dnShadow: 'inset 0px 2px 5px rgba(0,0,0,0.14), inset 0px -1px 0px rgba(255,255,255,0.9)',
  float: '#FBFBFA',
  floatShadow: 'inset 0px 1px 0px #FFFFFF, 0px 1px 2px rgba(0,0,0,0.07), 0px 12px 26px rgba(0,0,0,0.16)',
  onImage: 'rgba(0,0,0,0.4)',
  panelDark: '#161616',
  tint: '#FBFBFA',
  tonal: '#FBFBFA',
  knob: '#FBFBFA',
  knobShadow: 'inset 0px 1px 0px #FFFFFF, 0px 1px 2px rgba(0,0,0,0.10), 0px 3px 8px rgba(0,0,0,0.10)',
  well: '#DFDFDC',
  wellShadow: 'inset 0px 2px 5px rgba(0,0,0,0.14), inset 0px -1px 0px rgba(255,255,255,0.9)',
};
const DOT_LOOK_DARK: SkinLook = {
  up: '#1A1A1A',
  upShadow: 'inset 0px 1px 0px rgba(255,255,255,0.10), 0px 0px 0px 1px rgba(0,0,0,0.6), 0px 8px 16px rgba(0,0,0,0.7)',
  dn: '#030303',
  dnShadow: 'inset 0px 2px 6px #000000, inset 0px -1px 0px rgba(255,255,255,0.07)',
  float: '#1C1C1C',
  floatShadow: 'inset 0px 1px 0px rgba(255,255,255,0.10), 0px 0px 0px 1px rgba(0,0,0,0.6), 0px 12px 26px rgba(0,0,0,0.8)',
  onImage: 'rgba(0,0,0,0.5)',
  panelDark: '#161616',
  tint: '#1A1A1A',
  tonal: '#1A1A1A',
  knob: '#242424',
  knobShadow: 'inset 0px 1px 0px rgba(255,255,255,0.12), 0px 3px 8px rgba(0,0,0,0.7)',
  well: '#030303',
  wellShadow: 'inset 0px 2px 6px #000000, inset 0px -1px 0px rgba(255,255,255,0.07)',
};

const rgb = (hex: string) => `${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)}`;
const cache = new Map<string, { colors: Palette; look: SkinLook }>();
function material(seed: string, dark: boolean) {
  const key = `${seed}${dark ? 'd' : 'l'}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const s = new SchemeTonalSpot(Hct.fromInt(argbFromHex(seed)), dark, 0);
  const c = (role: { getArgb: (scheme: SchemeTonalSpot) => number }) => hexFromArgb(role.getArgb(s));
  const container = c(M.surfaceContainer);
  const high = c(M.surfaceContainerHigh);
  const highest = c(M.surfaceContainerHighest);
  const colors: Palette = {
    bg: c(M.surface),
    surface: container,
    card: container,
    text: c(M.onSurface),
    textSecondary: c(M.onSurfaceVariant),
    accent: c(M.primary),
    accentText: c(M.primary),
    onAccent: c(M.onPrimary),
    border: c(M.outlineVariant),
    skeleton: dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)',
    glass: high,
    glassRgb: rgb(high),
    glassTint: dark ? 'dark' : 'light',
    statusBar: dark ? 'light-content' : 'dark-content',
    switchOff: highest,
  };
  const look: SkinLook = {
    up: container,
    dn: high,
    float: highest,
    floatShadow: dark ? '0px 2px 6px rgba(0,0,0,0.5), 0px 8px 20px rgba(0,0,0,0.4)' : '0px 2px 6px rgba(0,0,0,0.16), 0px 8px 20px rgba(0,0,0,0.12)',
    onImage: 'rgba(0,0,0,0.4)',
    well: c(M.primary),
    knob: c(M.secondaryContainer),
    tint: c(M.primaryContainer),
    panelDark: dark ? container : hexFromArgb(M.surfaceContainer.getArgb(new SchemeTonalSpot(Hct.fromInt(argbFromHex(seed)), true, 0))),
    tonal: c(M.secondaryContainer),
  };
  const out = { colors, look };
  cache.set(key, out);
  return out;
}

// The palette of a flat style. dark: taken from the Glass theme the user has (a light theme gives the light version).
// seed: the button colour picked in Appearance (Material only)
export function skinPalette(id: SkinId, dark: boolean, seed: string): { colors: Palette; look: SkinLook } {
  if (id === 'dot') return dark ? { colors: DOT_DARK, look: DOT_LOOK_DARK } : { colors: DOT_LIGHT, look: DOT_LOOK_LIGHT };
  return material(seed, dark);
}
export function setSkinMode(id: SkinId | null, dark: boolean, look: SkinLook | null) {
  skinMode.id = id;
  skinMode.dark = dark;
  if (look) skinMode.look = look;
}

// A choice chip in Material (the Material 3 filter chip): outlined while off, a tonal block with a tick while on.
// null in the other styles. The caller draws the tick and uses the page's text colour while `on`.
export const isMat = () => skinMode.id === 'material';
export const matChip = (on: boolean) =>
  skinMode.id === 'material'
    ? ({ flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 10, borderWidth: 1, borderColor: on ? 'transparent' : 'rgba(128,128,128,0.45)', backgroundColor: on ? skinMode.look.tonal : 'transparent' } as const)
    : null;
