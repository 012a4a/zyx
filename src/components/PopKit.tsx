// Shared Pop building blocks for the music rooms (04/12). Tyson wants every button and every entity Pop, and every one
// animated the same way, so the rooms screens use ONLY these instead of drawing their own.
//   PopButton   square icon button / label button (outline + hard shadow in Pop, glass otherwise, drops onto its shadow)
//   PopCard     any card or row (GlassFill: flat outlined card in Pop, glass otherwise)
//   PopInput    text field with the same outline
//   Avatar      photo or initial in a rounded square, optional host star
//   RollingNumber  digits that roll when the number changes
//   FloatPopup  Modal with blur + dim, fade + lift in 200 ms, tap outside closes
//   copyText    clipboard + light haptic
import React, { useEffect, useRef, useState } from 'react';
import { Image, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, TextInputProps, View } from 'react-native';
import { AText, Text, TextInput } from './T';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from './kit/Blur';
import { requireOptionalNativeModule } from 'expo';
import * as Haptics from 'expo-haptics';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { useTheme } from '../theme/ThemeProvider';
import { popMode, POP_ACCENTS } from '../theme/pop';
import { SmartImage } from './Cover';
import { GlassFill, glassShadow, squareRadius } from './Glass';
import { Tap, type TapHaptic } from './Tap';

import { EASE_OUT as EASE } from '../theme/motion';
export { EASE };

export const alpha = (hex: string, a: number) => {
  const h = hex.replace('#', '');
  if (h.length !== 6) return hex;
  const n = parseInt(h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

const AVATAR_COLORS = [POP_ACCENTS.yellow, POP_ACCENTS.pink, POP_ACCENTS.mint, POP_ACCENTS.lilac, POP_ACCENTS.coral, POP_ACCENTS.sky, POP_ACCENTS.lime];
export const colorFor = (s: string) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
};

// expo-clipboard is native and only exists from the build after 04/12. Builds before that get this code by OTA, where a
// top-level import would crash at start-up, so the module is looked up first and loaded only when it is there.
export const canCopy = () => !!requireOptionalNativeModule('ExpoClipboard');
export async function copyText(text: string): Promise<boolean> {
  if (!canCopy()) return false;
  try {
    const Clipboard = require('expo-clipboard') as typeof import('expo-clipboard');
    await Clipboard.setStringAsync(text);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Button. square (icon only, size × size, radius = squareRadius) or a label button of the same height.
// fill: Pop colour. In glass the colour becomes a soft tint over the glass.
export function PopButton({
  icon,
  label,
  fill,
  onPress,
  onLongPress,
  height = 40,
  square = false,
  disabled,
  style,
  children,
  accessibilityLabel,
  badge,
  haptic,
  veil,
}: {
  haptic?: TapHaptic; // only for important actions (play/pause, like, send, tab change); never on every button
  icon?: React.ReactNode;
  label?: string;
  fill?: string;
  onPress?: () => void;
  onLongPress?: () => void; // used by the reaction tiles (long-press opens the emoji picker)
  height?: number;
  square?: boolean;
  disabled?: boolean;
  style?: any;
  children?: React.ReactNode;
  accessibilityLabel?: string;
  badge?: number;
  // 'white': a lighter, whiter glass than the other buttons (Library's Live, 06/12): see-through white on Liquid and the
  // other clear glasses, solid white on Frosted (with dark text). Pop: a white face
  veil?: 'white';
}) {
  const { theme } = useTheme();
  const pop = popMode.on;
  const R = squareRadius(height);
  const solidWhite = veil === 'white' && !pop && theme.glass.material === 'frosted';
  const line = Math.min(popMode.line, 2.5);
  const face = fill ?? theme.colors.surface;
  return (
    <Tap
      kind="button"
      radius={R}
      shadow={pop ? 'self' : 'none'}
      haptic={haptic}
      accessibilityLabel={accessibilityLabel ?? label}
      disabled={disabled}
      hitSlop={8}
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={300}
      style={[
        {
          height,
          minWidth: square ? height : undefined,
          width: square ? height : undefined,
          borderRadius: R,
          borderCurve: 'circular',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          paddingHorizontal: square ? 0 : 14,
          opacity: disabled ? 0.4 : 1,
        },
        pop ? { backgroundColor: face, borderWidth: line, borderColor: popMode.ink } : glassShadow(0.6, theme.colors.glassTint !== 'dark'),
        style,
      ]}
    >
      {!pop && <GlassFill radius={R} solid={0.4} slab />}
      {!pop && !!fill && <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: R, backgroundColor: alpha(fill, 0.4) }]} />}
      {!pop && veil === 'white' && <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: R, backgroundColor: solidWhite ? 'rgba(255,255,255,0.94)' : 'rgba(255,255,255,0.26)' }]} />}
      {icon}
      {!!label && (
        <Text numberOfLines={1} style={{ color: (pop && fill) || solidWhite ? '#111111' : theme.colors.text, fontSize: height >= 50 ? 16 : 14, fontWeight: '800' }}>
          {label}
        </Text>
      )}
      {children}
      {!!badge && (
        <View style={[styles.badge, { borderColor: pop ? popMode.ink : 'rgba(255,255,255,0.6)' }]}>
          <Text style={{ color: '#fff', fontSize: 11, fontWeight: '800' }}>{badge > 99 ? '99+' : badge}</Text>
        </View>
      )}
    </Tap>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Card / row. onPress makes it a pressable that drops onto its shadow like the buttons.
export function PopCard({
  children,
  onPress,
  radius = 18,
  fill,
  style,
  innerStyle,
  solid = 0.5,
  accessibilityLabel,
}: {
  children?: React.ReactNode;
  onPress?: () => void;
  radius?: number;
  fill?: string;
  style?: any;
  innerStyle?: any;
  solid?: number;
  accessibilityLabel?: string;
}) {
  const { theme } = useTheme();
  const pop = popMode.on;
  const inner = (press?: SharedValue<number>) => (
    <>
      <GlassFill radius={radius} solid={solid} slab press={press} />
      {!!fill && <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, backgroundColor: pop ? fill : alpha(fill, 0.35) }]} />}
      <View style={innerStyle}>{children}</View>
    </>
  );
  const base = [{ borderRadius: radius }, glassShadow(0.8, theme.colors.glassTint !== 'dark')];
  if (!onPress) return <View style={[...base, style]}>{inner()}</View>;
  return (
    <Tap kind="card" radius={radius} shadow="fill" accessibilityLabel={accessibilityLabel} onPress={onPress} style={[...base, style]}>
      {(p) => inner(p)}
    </Tap>
  );
}

// ---------------------------------------------------------------------------------------------------------------
export function PopInput(props: TextInputProps & { height?: number; boxStyle?: any }) {
  const { theme } = useTheme();
  const { height = 46, boxStyle, style, ...rest } = props;
  const R = squareRadius(height);
  return (
    <View style={[{ height, borderRadius: R, justifyContent: 'center' }, glassShadow(0.6, theme.colors.glassTint !== 'dark'), boxStyle]}>
      <GlassFill radius={R} solid={0.5} slab />
      <TextInput
        placeholderTextColor={theme.colors.textSecondary}
        selectionColor={theme.colors.accent}
        style={[{ height, paddingHorizontal: 14, color: theme.colors.text, fontSize: 15, fontWeight: '700' }, style]}
        {...rest}
      />
    </View>
  );
}

// ---------------------------------------------------------------------------------------------------------------
export function Avatar({ name, uri, size = 34, host, color, style }: { name: string; uri?: string; size?: number; host?: boolean; color?: string; style?: any }) {
  const pop = popMode.on;
  const R = squareRadius(size);
  return (
    <View style={[{ width: size, height: size }, style]}>
      <View
        style={{
          width: size,
          height: size,
          borderRadius: R,
          borderCurve: 'circular',
          overflow: 'hidden',
          alignItems: 'center',
          justifyContent: 'center',
          // with a photo: no colour behind it and no rim (07/12: the name colour + white rim showed as a ring round the photo)
          backgroundColor: uri && !pop ? 'transparent' : color ?? colorFor(name),
          borderWidth: pop ? 2 : 0,
          borderColor: pop ? popMode.ink : 'transparent',
        }}
      >
        {uri ? <Image source={{ uri }} style={StyleSheet.absoluteFill} /> : <Text style={{ color: '#111111', fontWeight: '900', fontSize: size * 0.42 }}>{name.slice(0, 1).toUpperCase()}</Text>}
      </View>
      {host && (
        <View style={[styles.star, { borderColor: pop ? popMode.ink : 'rgba(255,255,255,0.6)' }]}>
          <Text style={{ fontSize: 9, lineHeight: 11 }}>★</Text>
        </View>
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Cover art in a rounded square: remote image (YouTube thumbnails go through SmartImage), a file on this phone, or an icon
export function CoverBox({ uri, size = 42, icon = 'musical-notes', color }: { uri?: string; size?: number; icon?: React.ComponentProps<typeof Ionicons>['name']; color?: string }) {
  const { theme } = useTheme();
  const pop = popMode.on;
  const R = Math.max(8, Math.round(size * 0.24));
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: R,
        borderCurve: 'circular',
        overflow: 'hidden',
        backgroundColor: color ?? 'rgba(127,127,127,0.3)',
        borderWidth: pop ? 2 : 0,
        borderColor: popMode.ink,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {uri ? (
        uri.startsWith('http') ? (
          <SmartImage url={uri} size={size * 2} style={StyleSheet.absoluteFill} />
        ) : (
          <Image source={{ uri }} style={StyleSheet.absoluteFill} />
        )
      ) : (
        <Ionicons name={icon} size={size * 0.45} color={theme.colors.textSecondary} />
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// One digit that rolls: the old one slides up and out, the new one comes in from below
function Digit({ ch, size, color }: { ch: string; size: number; color: string }) {
  const reduced = useReducedMotion();
  const [pair, setPair] = useState({ cur: ch, old: ch });
  const p = useSharedValue(1);
  useEffect(() => {
    if (pair.cur === ch) return;
    setPair({ cur: ch, old: pair.cur });
    p.set(0);
    p.set(withTiming(1, { duration: reduced ? 120 : 240, easing: EASE }));
  }, [ch]); // eslint-disable-line react-hooks/exhaustive-deps
  const h = Math.round(size * 1.3);
  const newStyle = useAnimatedStyle(() => ({ opacity: p.get(), transform: reduced ? [] : [{ translateY: (1 - p.get()) * h * 0.7 }] }));
  const oldStyle = useAnimatedStyle(() => ({ opacity: 1 - p.get(), transform: reduced ? [] : [{ translateY: -p.get() * h * 0.7 }] }));
  const ts = { fontSize: size, lineHeight: h, color, fontWeight: '900' as const };
  return (
    <View style={{ height: h, overflow: 'hidden' }}>
      <AText style={[ts, newStyle]}>{pair.cur}</AText>
      <AText style={[ts, { position: 'absolute', left: 0, top: 0 }, oldStyle]}>{pair.old}</AText>
    </View>
  );
}
export function RollingNumber({ value, size = 18, color }: { value: number; size?: number; color: string }) {
  const s = String(Math.max(0, Math.round(value)));
  return (
    <View style={{ flexDirection: 'row' }}>
      {s.split('').map((c, i) => (
        // key counts from the right so the ones digit keeps its identity when a digit is added
        <Digit key={s.length - i} ch={c} size={size} color={color} />
      ))}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Popup shell: dim + blur (blur on iPhone only, Android is a dim layer), body fades and lifts in, fades out on close,
// tap anywhere outside the body closes. children gets `close` so inner buttons can use the same fade-out.
export function FloatPopup({
  onClose,
  children,
  align = 'center',
  maxWidth = 520,
  keyboard,
}: {
  onClose: () => void;
  children: (close: () => void) => React.ReactNode;
  align?: 'center' | 'bottom';
  maxWidth?: number;
  keyboard?: boolean;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const show = useSharedValue(0);
  useEffect(() => {
    show.set(withTiming(1, { duration: reduced ? 120 : 200, easing: EASE }));
  }, [show, reduced]);
  const closing = useRef(false);
  const close = () => {
    if (closing.current) return;
    closing.current = true;
    Keyboard.dismiss();
    show.set(withTiming(0, { duration: 150, easing: EASE }));
    setTimeout(onClose, 150);
  };
  const dimStyle = useAnimatedStyle(() => ({ opacity: show.get() }));
  const bodyStyle = useAnimatedStyle(() =>
    reduced
      ? { opacity: show.get() }
      : align === 'bottom'
      ? { opacity: show.get(), transform: [{ translateY: (1 - show.get()) * 36 }] }
      : { opacity: show.get(), transform: [{ translateY: (1 - show.get()) * 10 }, { scale: 0.95 + 0.05 * show.get() }] },
  );
  const dark = theme.colors.statusBar === 'light-content';
  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={close} supportedOrientations={['portrait', 'landscape', 'landscape-left', 'landscape-right']}>
      <View style={{ flex: 1 }}>
        <Animated.View style={[StyleSheet.absoluteFill, dimStyle]}>
          {Platform.OS === 'ios' && <BlurView intensity={30} tint={dark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />}
          <View style={[StyleSheet.absoluteFill, { backgroundColor: Platform.OS === 'ios' ? 'rgba(10,8,24,0.42)' : 'rgba(10,8,24,0.62)' }]} />
          <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel="close" />
        </Animated.View>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' && keyboard ? 'padding' : undefined}
          pointerEvents="box-none"
          style={{
            flex: 1,
            justifyContent: align === 'bottom' ? 'flex-end' : 'center',
            alignItems: 'center',
            paddingTop: insets.top + 12,
            paddingBottom: insets.bottom + 12,
            paddingHorizontal: 12,
          }}
        >
          <Animated.View style={[{ width: '100%', maxWidth, maxHeight: '100%' }, bodyStyle]}>{children(close)}</Animated.View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  badge: { minWidth: 20, height: 20, paddingHorizontal: 4, borderRadius: 8, backgroundColor: '#E5484D', borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  star: { position: 'absolute', top: -6, right: -6, width: 16, height: 16, borderRadius: 6, backgroundColor: POP_ACCENTS.yellow, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1.5, borderStyle: 'dashed' },
});
