import { isSkin } from '../theme/skin';
import React, { useEffect } from 'react';
import Animated, { Easing, interpolateColor, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { AppState, Platform, StyleSheet, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';

// The app-wide background, behind every screen (except Player):
//  - 'preset': the palette's background color
//  - 'image': image or GIF (expo-image animates GIFs)
//  - 'video': looping video, muted
// Adds a dark (dark theme) or light (light theme) overlay by "background dim" so text stays readable.
export function AppBackground() {
  const { theme } = useTheme();
  const { type, uri, dim } = theme.background;
  if (isSkin(theme.style)) return null; // Dot / Material: plain colour
  if (theme.style === 'pop') return <PopPattern />; // Pop: plain colour, or the dots / grid pattern
  if (type === 'preset' || !uri) return theme.preset === 'cover' ? <CoverBackdrop /> : null;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {type === 'video' ? <VideoBg uri={uri} /> : <ImageBg uri={uri} />}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: theme.colors.glassTint === 'dark' ? `rgba(0,0,0,${dim})` : `rgba(255,255,255,${dim})` }]} />
    </View>
  );
}

function ImageBg({ uri }: { uri: string }) {
  const { Image } = require('expo-image') as typeof import('expo-image');
  return <Image source={{ uri }} contentFit="cover" style={StyleSheet.absoluteFill} transition={250} />;
}

function VideoBg({ uri }: { uri: string }) {
  const { useVideoPlayer, VideoView } = require('expo-video') as typeof import('expo-video');
  const player = useVideoPlayer(uri, (p) => {
    p.loop = true;
    p.muted = true;
    // Mix, don't take over audio: the playing music isn't stopped by the background video
    p.audioMixingMode = 'mixWithOthers';
    p.showNowPlayingNotification = false;
    p.staysActiveInBackground = false;
    p.play();
  });
  // Pause the video when leaving the app to save battery, resume on return
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      try {
        if (s === 'active') player.play();
        else player.pause();
      } catch {}
    });
    return () => sub.remove();
  }, [player]);
  return <VideoView player={player} contentFit="cover" nativeControls={false} style={StyleSheet.absoluteFill} />;
}

// A still copy of the shared background, placed inside the page being swiped back: the page slides away but the background
// stays put (color, image, starry scene) instead of being replaced by a flat color block.
// live: only on while the page is sliding (no second effect running while the page sits still, saves battery).
// Video doesn't play a second copy (battery): use the dark / light overlay as before.
const scene = Platform.OS === 'web' ? null : (require('../theme/effects/Ambient') as typeof import('../theme/effects/Ambient'));
export function PageBackdrop({ live = false }: { live?: boolean }) {
  const { theme } = useTheme();
  const { type, uri, dim } = theme.background;
  const media = type !== 'preset' && !!uri;
  if (isSkin(theme.style)) return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: theme.background.color }]} />;
  if (theme.style === 'pop') return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: theme.background.color }]}><PopPattern /></View>;
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: theme.background.color }]}>
      {media && type === 'image' && <AppBackground />}
      {media && type === 'video' && (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: theme.colors.bg, opacity: Math.max(0.85, 1 - dim * 0.2) }]} />
      )}
      {scene && !media && <scene.ThemeScene />}
      {!media && theme.preset === 'cover' && <CoverBackdrop />}
      {/* While swiping: run the effect too (meteors, falling petals...) on the same clock as the shared background so they match */}
      {scene && live && <scene.AmbientEffect />}
    </View>
  );
}

// "From cover art" set: background crossfades smoothly (~0.9 s) on each song change, plus a soft accent glow at the top
function CoverBackdrop() {
  const { theme } = useTheme();
  const to = theme.background.color;
  const accent = theme.colors.accent;
  const from = React.useRef(to);
  const shown = React.useRef(to);
  const p = useSharedValue(1);
  const pair = useSharedValue<[string, string]>([to, to]);
  React.useEffect(() => {
    if (to === shown.current) return;
    from.current = shown.current;
    shown.current = to;
    pair.value = [from.current, to];
    p.value = 0;
    p.value = withTiming(1, { duration: 900, easing: Easing.inOut(Easing.cubic) });
  }, [to]); // eslint-disable-line react-hooks/exhaustive-deps
  const st = useAnimatedStyle(() => ({ backgroundColor: interpolateColor(p.value, [0, 1], pair.value) }));
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Animated.View style={[StyleSheet.absoluteFill, st]} />
      <LinearGradient colors={[accent + '30', accent + '00']} style={{ position: 'absolute', left: 0, right: 0, top: 0, height: '45%' }} />
    </View>
  );
}

// Pop background pattern (Theme Studio → Pop → Background): dots or a grid in a faint ink colour.
// A static SVG pattern, drawn once — nothing moves, so it costs nothing while scrolling
function PopPattern() {
  const { theme } = useTheme();
  const kind = theme.pop.pattern;
  if (kind === 'plain') return null;
  const Svg = require('react-native-svg') as typeof import('react-native-svg');
  const ink = theme.colors.text;
  const size = kind === 'dots' ? 18 : 22;
  return (
    <Svg.default pointerEvents="none" style={StyleSheet.absoluteFill} width="100%" height="100%">
      <Svg.Defs>
        <Svg.Pattern id="pop-bg" width={size} height={size} patternUnits="userSpaceOnUse">
          {kind === 'dots' ? (
            <Svg.Circle cx={size / 2} cy={size / 2} r={1.3} fill={ink} fillOpacity={0.18} />
          ) : (
            <Svg.Path d={`M ${size} 0 L 0 0 0 ${size}`} stroke={ink} strokeOpacity={0.09} strokeWidth={1} fill="none" />
          )}
        </Svg.Pattern>
      </Svg.Defs>
      <Svg.Rect width="100%" height="100%" fill="url(#pop-bg)" />
    </Svg.default>
  );
}
