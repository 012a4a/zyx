import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Image, Platform, StyleSheet, View } from 'react-native';
import { Easing as REasing, runOnJS, useSharedValue, withTiming } from 'react-native-reanimated';
import { useTheme } from './ThemeProvider';
import type { ThemePresetId } from './presets';
import type { ThemeEffect } from './effects/EffectOverlay';
import { useScreenSize } from '../components/ScreenSize';

const USE_NATIVE = Platform.OS !== 'web';
const FADE_MS = 650;

// Each palette's own effect (Skia error or web: fade)
const EFFECT_OF: Record<ThemePresetId, ThemeEffect> = {
  dark: 'ink', light: 'sun', green: 'leaves', ocean: 'ripple', sea: 'ripple', latte: 'coffee', snow: 'snow', sakura: 'sun', meteor: 'ink', starry: 'ink', aurora: 'ink',
  smoke: 'ink', cover: 'ink',
};

// Skia only loads on iOS/Android (web has no CanvasKit)
const effects = Platform.OS === 'web' ? null : (require('./effects/EffectOverlay') as typeof import('./effects/EffectOverlay'));

type Point = { x: number; y: number };
type Ctx = { changePreset: (id: ThemePresetId, origin?: Point, followSystem?: boolean) => void; busy: boolean };
const TransitionContext = createContext<Ctx | null>(null);
export const useThemeTransition = () => {
  const c = useContext(TransitionContext);
  if (!c) throw new Error('useThemeTransition must be used inside ThemeTransition');
  return c;
};

type Shot = {
  uri: string;
  effect: ThemeEffect | null;
  image: import('@shopify/react-native-skia').SkImage | null;
  origin: Point;
};

// Change the palette for the whole app:
//  1. Snapshot the current screen, put the snapshot on top
//  2. Change the theme right underneath (the user doesn't see the switch, the snapshot covers it)
//  3. Remove the snapshot with the new palette's effect: Snow = spreading frost + snowfall, Green = flying leaves;
//     other sets: the snapshot fades. The effect starts where the finger tapped (origin)
// The effect layer doesn't block touches, so taps / tab changes still work during the transition.
// Load the screenshot into Skia. view-shot sometimes returns a path without "file://" (Skia needs it),
// so try in order: normalized path → read the file as base64
async function loadSkiaImage(uri: string) {
  const { Skia } = require('@shopify/react-native-skia') as typeof import('@shopify/react-native-skia');
  const fileUri = uri.startsWith('file://') ? uri : `file://${uri}`;
  try {
    const img = Skia.Image.MakeImageFromEncoded(await Skia.Data.fromURI(fileUri));
    if (img) return img;
  } catch (e) {
    console.warn('[theme] load shot (uri)', e);
  }
  try {
    const { File } = require('expo-file-system') as typeof import('expo-file-system');
    const b64 = await new File(fileUri).base64();
    const img = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBase64(b64));
    if (img) return img;
  } catch (e) {
    console.warn('[theme] load shot (base64)', e);
  }
  return null;
}

export function ThemeTransition({ children }: { children: React.ReactNode }) {
  const { theme, setPreset } = useTheme();
  const { width, height } = useScreenSize();
  const root = useRef<React.ElementRef<typeof View>>(null);
  const [shot, setShot] = useState<Shot | null>(null);
  const [holdImage, setHoldImage] = useState(true); // plain snapshot covers the screen while waiting for the theme change
  const pending = useRef<ThemePresetId | null>(null);
  const pendingFollow = useRef(false); // the new set was chosen via the "Follow system" card
  const switched = useRef(false);
  const fade = useRef(new Animated.Value(1)).current;
  const progress = useSharedValue(0);
  const themeRef = useRef(theme);
  themeRef.current = theme;

  const finish = useCallback(() => {
    pending.current = null;
    setShot((s) => {
      s?.image?.dispose?.();
      return null;
    });
  }, []);

  const applyPreset = useCallback(
    (id: ThemePresetId) => {
      switched.current = true;
      // measure how long the whole app takes to redraw in the new theme (log: theme change → JS thread stuck 5–9 s, unclear which part)
      const t0 = Date.now();
      setPreset(id, pendingFollow.current);
      requestAnimationFrame(() => {
        const { log } = require('../data/applog') as typeof import('../data/applog');
        log('jank', `theme change: whole app redrawn in the new theme ${Date.now() - t0}ms`);
      });
    },
    [setPreset]
  );

  const changePreset = useCallback(
    async (id: ThemePresetId, origin?: Point, followSystem = false) => {
      const t = themeRef.current;
      if (pending.current) return;
      // Same palette (e.g. on Dark, tapping "Follow system" while the phone is also dark): just flip the flag, no effect needed
      if (id === t.preset) {
        if (followSystem !== t.followSystem) setPreset(id, followSystem);
        return;
      }
      pendingFollow.current = followSystem;
      // Video background: a plain snapshot comes out black where the video is, so switch directly (still a video, no visible jump)
      const canShot = Platform.OS !== 'web' && !(t.background.type === 'video' && t.background.uri);
      if (!canShot) return setPreset(id, followSystem);
      pending.current = id;
      switched.current = false;
      try {
        const { captureRef } = require('react-native-view-shot') as typeof import('react-native-view-shot');
        // Player closed: temporarily remove it from the frame before snapshotting (log: switching to Starry in Theme Studio froze the app 7–9 s
        // right at the snapshot; the hidden vinyl player underneath has a big image, Skia smoke and frosted glass)
        const { playerShotHide, playerProgress } = require('../components/PlayerTransition') as typeof import('../components/PlayerTransition');
        const hide = playerProgress.value < 0.003;
        if (hide) {
          playerShotHide.value = 1;
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        }
        const t0 = Date.now();
        let uri: string;
        try {
          uri = await captureRef(root as any, { format: 'jpg', quality: 0.92, result: 'tmpfile' });
        } finally {
          if (hide) playerShotHide.value = 0;
        }
        const { log } = require('../data/applog') as typeof import('../data/applog');
        log('jank', `theme change: screenshot ${Date.now() - t0}ms`);

        // Set with its own effect: load the snapshot into Skia so the shader "wipes" it away
        let effect: ThemeEffect | null = EFFECT_OF[id];
        let image: Shot['image'] = null;
        if (effect && effects && !effects.effectReady(effect)) {
          console.warn('[theme] effect skipped: shader not available');
          effect = null;
        }
        if (effect && effects) {
          image = await loadSkiaImage(uri);
          if (!image) {
            console.warn('[theme] effect skipped: could not load screenshot into Skia');
            effect = null;
          }
        } else effect = null;

        fade.setValue(1);
        progress.value = 0;
        setHoldImage(true);
        setShot({ uri, effect, image, origin: origin ?? { x: width / 2, y: height / 2 } });
        // Safety net: if after 1.5 s the theme still hasn't changed (snapshot failed to show...), switch directly and remove the snapshot
        setTimeout(() => {
          if (pending.current !== id || switched.current) return;
          applyPreset(id);
          finish();
        }, 1500);
      } catch (e) {
        console.warn('[theme] capture', e);
        pending.current = null;
        setPreset(id, followSystem);
      }
    },
    [setPreset, applyPreset, finish, fade, progress, width, height]
  );

  // The snapshot is on top (wait one more frame to be sure): now change the theme underneath
  const onShotShown = () => {
    const id = pending.current;
    if (id) requestAnimationFrame(() => applyPreset(id));
  };

  // New theme finished drawing underneath: run the snapshot removal effect
  useEffect(() => {
    if (!shot || !pending.current || theme.preset !== pending.current) return;
    const raf = requestAnimationFrame(() => {
      if (shot.effect && effects) {
        // The Skia layer (already drawn with the snapshot at progress 0) replaces the plain snapshot, then the effect runs
        setHoldImage(false);
        progress.value = withTiming(1, { duration: effects.EFFECT_MS[shot.effect], easing: REasing.linear }, (done) => {
          if (done) runOnJS(finish)();
        });
      } else {
        Animated.timing(fade, { toValue: 0, duration: FADE_MS, easing: Easing.inOut(Easing.quad), useNativeDriver: USE_NATIVE }).start(finish);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [theme.preset, shot, fade, progress, finish]);

  const Overlay = effects?.EffectOverlay;
  return (
    <TransitionContext.Provider value={{ changePreset, busy: !!shot }}>
      <View ref={root} collapsable={false} style={{ flex: 1 }}>
        {children}
      </View>
      {shot && (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { zIndex: 999 }]}>
          {shot.effect && shot.image && Overlay && (
            <Overlay effect={shot.effect} image={shot.image} origin={shot.origin} progress={progress} width={width} height={height} />
          )}
          {(!shot.effect || holdImage) && (
            <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: fade }]}>
              <Image
                source={{ uri: shot.uri }}
                style={StyleSheet.absoluteFill}
                resizeMode="cover"
                onLoad={onShotShown}
                onError={() => {
                  const id = pending.current;
                  finish();
                  if (id) applyPreset(id);
                }}
                fadeDuration={0}
              />
            </Animated.View>
          )}
        </View>
      )}
    </TransitionContext.Provider>
  );
}
