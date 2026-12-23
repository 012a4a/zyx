import { useEffect, useState } from 'react';
import * as Font from 'expo-font';
import { log as appLog } from '../data/applog';
import { useTheme } from './ThemeProvider';

// Display font for Pop titles: Archivo Black weight (900) at width 118, made as one static file from the
// Google Fonts variable font (SIL OFL 1.1, licence in assets/fonts/OFL-Archivo.txt). Has Vietnamese.
// Loaded once at startup without blocking; until it is ready titles use the system font.
export const DISPLAY_FONT = 'ZyxDisplay';
// Same family at width 62 (condensed), weight 900: poster headlines on the welcome screens (27/11)
export const CONDENSED_FONT = 'ZyxCondensed';

let ready = false;
export const fontsLoaded = () => ready;
// A counter the app's Text (components/T.tsx) listens to: it changes when the fonts finish loading and when the style
// changes (ThemeProvider), so every text picks up the right face without each one reading the whole theme
const epochSubs = new Set<() => void>();
let epoch = 0;
export const fontEpoch = {
  get: () => epoch,
  bump: () => {
    epoch += 1;
    epochSubs.forEach((f) => f());
  },
  subscribe: (f: () => void) => {
    epochSubs.add(f);
    return () => {
      epochSubs.delete(f);
    };
  },
};
const waiting = new Set<() => void>();

export function loadFonts() {
  if (ready) return;
  Font.loadAsync({
    [DISPLAY_FONT]: require('../../assets/fonts/ZyxDisplay.ttf'),
    [CONDENSED_FONT]: require('../../assets/fonts/ZyxCondensed.ttf'),
    // Dot: Handjet (dot-matrix, has Vietnamese). Material: Google Sans Flex. Both SIL OFL 1.1 (licences next to the
    // files), made into static files under our own names, Latin + Vietnamese only
    'ZyxDot-Regular': require('../../assets/fonts/ZyxDot-Regular.ttf'),
    'ZyxDot-Bold': require('../../assets/fonts/ZyxDot-Bold.ttf'),
    'ZyxMat-Regular': require('../../assets/fonts/ZyxMat-Regular.ttf'),
    'ZyxMat-Medium': require('../../assets/fonts/ZyxMat-Medium.ttf'),
    'ZyxMat-Bold': require('../../assets/fonts/ZyxMat-Bold.ttf'),
  })
    .then(() => {
      ready = true;
      waiting.forEach((f) => f());
      waiting.clear();
      fontEpoch.bump();
    })
    .catch((e) => appLog('ui', `display font failed to load: ${String(e?.message ?? e)}`));
}

// Style for big titles: the display font in Pop style, nothing in Glass style.
// fontWeight is reset because a custom family with a bold weight falls back to the system font on Android.
// the same two objects every time, so a memoized child that takes the font as a prop is not drawn again (08/12)
const POP_FONT = { fontFamily: DISPLAY_FONT, fontWeight: 'normal' as const };
const NO_FONT = {};
export function useDisplayFont(): { fontFamily?: string; fontWeight?: 'normal' } {
  const { theme } = useTheme();
  const [, bump] = useState(0);
  useEffect(() => {
    if (ready) return;
    const f = () => bump((n) => n + 1);
    waiting.add(f);
    return () => {
      waiting.delete(f);
    };
  }, []);
  return theme.style === 'pop' && ready ? POP_FONT : NO_FONT;
}
