// A light frosted fill (11/12, Tyson): one soft blur, a thin wash of the theme's glass colour and the theme's own glass
// rim. Much cheaper than GlassFill (no lens, no stacked tint/gradient layers, no shadow), so it suits cards that repeat
// down a long list, like the posts on the Feed. Pop has no frost: it keeps GlassFill's outlined card.
// 11/12 (Tyson, ColorOS 17 dark): the edge vanished at the corners — a hairline border on a "continuous" corner gets
// shaved along the bend (Glass.tsx explains the same bug). The edge is now the glass's own rim, an inset shadow on a
// circular corner, so it reads as one even line and matches the glass beside it
import { usePerfFlags } from '../../debug/perfFlags';
import { Platform, StyleSheet, View } from 'react-native';
import { BlurView } from 'expo-blur';
import { useTheme } from '../../theme/ThemeProvider';
import { popMode } from '../../theme/pop';
import { isLightBg } from '../../theme/accents';
import { useGlassA11y } from '../../theme/a11y';
import { GlassFill } from '../Glass';
import { skinMode } from '../../theme/skin';
import { SkinFill } from './SkinFill';
import { isLens, LENS, rimShadow } from '../glass/materials';

const EDGE = { borderCurve: 'circular' as const };

// wash: how much theme colour lies over the blur (default light; sheets with text use more). dark: force the dark tint
// flat (11/12, measured on Tyson's 16 Pro Max): no live blur at all, a stronger wash instead. For BIG cards that repeat
// down a list (Feed posts): a blur costs by the area it covers, and two or three post-sized blurs on screen dropped
// the Feed to ~40 fps while scrolling; with the blur off it stayed near 120. Small controls keep their blur
// sunk (Dot / Material only): a field or a switch track — pressed in, where a card or a button is raised
export function FrostFill({ radius, wash: washIn, dark, flat, sunk }: { radius: number; wash?: number; dark?: boolean; flat?: boolean; sunk?: boolean }) {
  const { theme } = useTheme();
  const a11y = useGlassA11y();
  const perf = usePerfFlags();
  // a heavy wash means a whole panel (sheets, popups): it floats, and one that is always dark gets the solid dark panel
  if (skinMode.id) {
    const panel = (washIn ?? 0) >= 0.6;
    return <SkinFill radius={radius} kind={sunk ? 'dn' : panel ? 'float' : 'up'} dark={dark && !panel} panelDark={dark && panel} />;
  }
  if (popMode.on) return <GlassFill radius={radius} solid={0.45} slab />;
  const light = !dark && isLightBg(theme.colors.bg);
  const canBlur = Platform.OS === 'ios' && !a11y.reduceTransparency && perf.frostBlur && !flat; // perf: Lab fps hunt
  const wash = canBlur ? washIn ?? (light ? 0.34 : 0.16) : flat && !a11y.reduceTransparency ? washIn ?? (light ? 0.6 : 0.4) : light ? 0.9 : 0.8; // no blur: near solid so text stays readable
  const material = theme.glass.material ?? 'glow';
  const look = LENS[isLens(material) ? material : material === 'liquid' ? theme.glass.cardLook ?? 'ios' : 'glow'];
  const rimDark = dark || theme.colors.glassTint === 'dark';
  // the theme's rim, plus a hair line all round so the shape always shows over a black page
  const hair = rimDark ? `inset 0px 0px 0px 1px rgba(255,255,255,${a11y.moreContrast ? 0.4 : 0.14})` : 'inset 0px 0px 0px 1px rgba(0,0,0,0.08)';
  const rim = [rimShadow(look.rim, rimDark), hair].filter(Boolean).join(', ');
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, EDGE, { borderRadius: radius, overflow: 'hidden' }]}>
      {canBlur && <BlurView intensity={18} tint={light ? 'light' : 'dark'} style={StyleSheet.absoluteFill} />}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: dark ? `rgba(20,20,24,${wash})` : `rgba(${theme.colors.glassRgb},${wash})` }]} />
      <View style={[StyleSheet.absoluteFill, EDGE, { borderRadius: radius, boxShadow: rim }]} />
    </View>
  );
}
