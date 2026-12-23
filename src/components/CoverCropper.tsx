import { useRef, useState } from 'react';
import { ActivityIndicator, Image, Modal, StyleSheet, View } from 'react-native';
import { Text } from './T';
import { Tap } from './Tap';
import { GestureDetector, GestureHandlerRootView, usePanGesture, usePinchGesture, useSimultaneousGestures } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme/ThemeProvider';
import { useT } from '../i18n';
import { useScreenSize } from './ScreenSize';

export type CropRect = { originX: number; originY: number; width: number; height: number };

const MAX_ZOOM = 5;
const SIDE = 16; // side margins of the crop frame
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const SPRING = { duration: 400, dampingRatio: 0.9 };

// Cover crop screen: fixed frame at the exact cover aspect ratio, image under the frame.
//  - one finger: drag the image
//  - two fingers: pinch to zoom
// The image always covers the frame (can't be dragged to leave a gap). Done returns the crop rect in original-image pixels.
export function CoverCropper({
  uri,
  imageWidth,
  imageHeight,
  aspect,
  onCancel,
  onDone,
}: {
  uri: string;
  imageWidth: number;
  imageHeight: number;
  aspect: number; // frame width / height
  onCancel: () => void;
  onDone: (rect: CropRect) => Promise<void> | void;
}) {
  const { theme } = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const win = useScreenSize();
  const [busy, setBusy] = useState(false);

  const fw = win.width - SIDE * 2;
  const fh = fw / aspect;
  const minScale = Math.max(fw / imageWidth, fh / imageHeight); // just enough to cover the frame
  // The image is rendered at cover-the-frame size (not its original thousands of px), zoomed further with a relative scale
  const dw = imageWidth * minScale;
  const dh = imageHeight * minScale;

  // Runs on the UI thread (feel pass 05/12): pan with one or two fingers, pinch zooms around the point between the fingers.
  // Past the edges (or past min / max zoom) the image follows with resistance, and springs back inside when let go.
  // r* = the "raw" values the fingers asked for; the drawn values (s, x, y) are the raw ones with rubber-banding applied.
  // Offsets are in screen points, relative to the centre of the frame
  const maxScale = minScale * MAX_ZOOM;
  const rs = useSharedValue(minScale);
  const rx = useSharedValue(0);
  const ry = useSharedValue(0);
  const s = useSharedValue(minScale);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const active = useSharedValue(0); // gestures in progress
  const panOn = useSharedValue(false);
  const pinchOn = useSharedValue(false);
  const st = useRef({ s: minScale, tx: 0, ty: 0 }); // settled values, read by "Done"
  const settle = (v: { s: number; tx: number; ty: number }) => (st.current = v);

  const top = (win.height - fh) / 2; // frame position on screen
  const cx = SIDE + fw / 2;
  const cy = top + fh / 2;

  const band = (v: number, lo: number, hi: number, k: number) => {
    'worklet';
    if (v < lo) return lo - (lo - v) * k;
    if (v > hi) return hi + (v - hi) * k;
    return v;
  };
  const draw = () => {
    'worklet';
    const sc = band(rs.value, minScale, maxScale, 0.35);
    const mx = Math.max(0, (imageWidth * sc - fw) / 2);
    const my = Math.max(0, (imageHeight * sc - fh) / 2);
    s.value = sc;
    x.value = band(rx.value, -mx, mx, 0.35);
    y.value = band(ry.value, -my, my, 0.35);
  };
  const begin = () => {
    'worklet';
    if (active.value === 0) {
      // start from what is on screen (a spring back may still be running)
      rs.value = s.value;
      rx.value = x.value;
      ry.value = y.value;
    }
    active.value += 1;
  };
  const end = () => {
    'worklet';
    active.value = Math.max(0, active.value - 1);
    if (active.value > 0) return;
    const sc = Math.max(minScale, Math.min(maxScale, rs.value));
    const mx = Math.max(0, (imageWidth * sc - fw) / 2);
    const my = Math.max(0, (imageHeight * sc - fh) / 2);
    const tx = Math.max(-mx, Math.min(mx, rx.value));
    const ty = Math.max(-my, Math.min(my, ry.value));
    rs.value = sc;
    rx.value = tx;
    ry.value = ty;
    s.value = withSpring(sc, SPRING);
    x.value = withSpring(tx, SPRING);
    y.value = withSpring(ty, SPRING);
    scheduleOnRN(settle, { s: sc, tx, ty });
  };

  const pan = usePanGesture({
    onActivate: () => {
      'worklet';
      panOn.value = true;
      begin();
    },
    onUpdate: (e) => {
      'worklet';
      rx.value += e.changeX;
      ry.value += e.changeY;
      draw();
    },
    onFinalize: () => {
      'worklet';
      // onFinalize also runs for a touch that never activated: only end what began
      if (!panOn.value) return;
      panOn.value = false;
      end();
    },
  });
  const pinch = usePinchGesture({
    onActivate: () => {
      'worklet';
      pinchOn.value = true;
      begin();
    },
    onUpdate: (e) => {
      'worklet';
      const k = e.scaleChange;
      if (!isFinite(k) || k <= 0) return;
      // zoom around the point between the fingers: that point stays under the fingers
      const fx = e.focalX - cx;
      const fy = e.focalY - cy;
      rs.value *= k;
      rx.value = fx + (rx.value - fx) * k;
      ry.value = fy + (ry.value - fy) * k;
      draw();
    },
    onFinalize: () => {
      'worklet';
      if (!pinchOn.value) return;
      pinchOn.value = false;
      end();
    },
  });
  const gesture = useSimultaneousGestures(pan, pinch);
  const imageStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }, { translateY: y.value }, { scale: s.value / minScale }],
  }));

  const done = async () => {
    const { s, tx: x, ty: y } = st.current;
    // Top-left of the frame, in original-image coordinates
    const originX = clamp((imageWidth * s) / 2 - fw / 2 - x, 0, imageWidth * s) / s;
    const originY = clamp((imageHeight * s) / 2 - fh / 2 - y, 0, imageHeight * s) / s;
    const width = Math.min(fw / s, imageWidth - originX);
    const height = Math.min(fh / s, imageHeight - originY);
    setBusy(true);
    try {
      await onDone({ originX: Math.round(originX), originY: Math.round(originY), width: Math.floor(width), height: Math.floor(height) });
    } finally {
      setBusy(false);
    }
  };

  const dim = 'rgba(0,0,0,0.6)';

  return (
    <Modal visible animationType="slide" onRequestClose={onCancel} supportedOrientations={['portrait']}>
      <GestureHandlerRootView style={{ flex: 1, backgroundColor: '#000000' }}>
      <GestureDetector gesture={gesture}>
      <View collapsable={false} style={StyleSheet.absoluteFill}>
        {/* Image: centered in the frame, then moved / zoomed by gestures */}
        <Animated.View
          pointerEvents="none"
          style={[{
            position: 'absolute',
            left: SIDE + fw / 2 - dw / 2,
            top: top + fh / 2 - dh / 2,
            width: dw,
            height: dh,
          }, imageStyle]}
        >
          <Image source={{ uri }} style={{ width: dw, height: dh }} />
        </Animated.View>

        {/* Darken outside the frame */}
        <View pointerEvents="none" style={[styles.dim, { top: 0, left: 0, right: 0, height: top, backgroundColor: dim }]} />
        <View pointerEvents="none" style={[styles.dim, { top: top + fh, left: 0, right: 0, bottom: 0, backgroundColor: dim }]} />
        <View pointerEvents="none" style={[styles.dim, { top, left: 0, width: SIDE, height: fh, backgroundColor: dim }]} />
        <View pointerEvents="none" style={[styles.dim, { top, right: 0, width: SIDE, height: fh, backgroundColor: dim }]} />
        <View pointerEvents="none" style={[styles.dim, { top, left: SIDE, width: fw, height: fh, borderWidth: 2, borderColor: '#FFFFFF', borderRadius: 4 }]} />
      </View>
      </GestureDetector>

        {/* Top bar: Cancel / title / Done */}
        <View style={[styles.bar, { paddingTop: insets.top + 8 }]}>
          <Tap kind="button" radius={12} onPress={onCancel} hitSlop={12} disabled={busy}>
            <Text style={styles.barBtn}>{t('common.cancel')}</Text>
          </Tap>
          <Text style={styles.barTitle}>{t('crop.title')}</Text>
          <Tap kind="button" radius={12} haptic="light" onPress={done} hitSlop={12} disabled={busy}>
            {busy ? <ActivityIndicator color={theme.colors.accentText} /> : <Text style={[styles.barBtn, { color: theme.colors.accentText }]}>{t('common.done')}</Text>}
          </Tap>
        </View>
        <Text pointerEvents="none" style={[styles.hint, { bottom: insets.bottom + 28 }]}>{t('crop.hint')}</Text>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  dim: { position: 'absolute' },
  bar: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18 },
  barBtn: { color: '#FFFFFF', fontSize: 16, fontWeight: '600' },
  barTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  hint: { position: 'absolute', left: 0, right: 0, textAlign: 'center', color: 'rgba(255,255,255,0.7)', fontSize: 13 },
});
