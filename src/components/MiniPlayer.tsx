import { startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArtSlab, solidShadow } from './Glass';
import { skinMode } from '../theme/skin';
import { Animated, Easing, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GestureDetector } from 'react-native-gesture-handler';
import RAnimated, { cancelAnimation, Easing as REasing, withSpring, withTiming } from 'react-native-reanimated';
import { useTheme } from '../theme/ThemeProvider';
import { usePlayerPick } from '../player/PlayerProvider';
import { GLIDE, useDraggable } from './useDraggable';
import type { MiniAnchor } from '../theme/types';
import { playerOrigin, prewarmPlayer } from './PlayerTransition';
import { MP_THICKNESS, resolveMini, useFrame } from './layout';

const USE_NATIVE = Platform.OS !== 'web';

export function MiniPlayer({ hidden, onOpen }: { hidden: boolean; onOpen: () => void }) {
  const { theme, landscape, setMiniPlayerAnchor, setMiniPlayerCollapsed } = useTheme();
  const frame = useFrame();
  const { track, playerRef, emergeFrom, setEmergeFrom } = usePlayerPick('track', 'playerRef', 'emergeFrom', 'setEmergeFrom');
  const insets = useSafeAreaInsets();

  // Vị trí và trạng thái bubble đang hiển thị nằm ở state cục bộ: đổi là mini player đổi ngay, chỉ nó vẽ lại.
  // Theme (làm 10 nơi vẽ lại + stringify + ghi ổ đĩa) được cập nhật muộn, sau khi animation đã xong.
  const [live, setLive] = useState({ anchor: theme.miniPlayer.anchor, collapsed: theme.miniPlayer.collapsed });
  useEffect(() => {
    // Theme đổi từ nơi khác (đọc từ ổ đĩa, đặt lại mặc định...) thì theo theme
    setLive((l) => (l.anchor === theme.miniPlayer.anchor && l.collapsed === theme.miniPlayer.collapsed ? l : { anchor: theme.miniPlayer.anchor, collapsed: theme.miniPlayer.collapsed }));
  }, [theme.miniPlayer.anchor, theme.miniPlayer.collapsed]);

  const setters = useRef({ setMiniPlayerAnchor, setMiniPlayerCollapsed });
  setters.current = { setMiniPlayerAnchor, setMiniPlayerCollapsed };
  const pending = useRef<{ anchor?: MiniAnchor; collapsed?: boolean }>({});
  const persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(() => {
    if (persistTimer.current) clearTimeout(persistTimer.current);
    persistTimer.current = null;
    const p = pending.current;
    pending.current = {};
    if (p.anchor === undefined && p.collapsed === undefined) return;
    startTransition(() => {
      if (p.anchor) setters.current.setMiniPlayerAnchor(p.anchor);
      if (p.collapsed !== undefined) setters.current.setMiniPlayerCollapsed(p.collapsed);
    });
  }, []);
  const busy = useRef(false);
  const persist = useCallback(
    (patch: { anchor?: MiniAnchor; collapsed?: boolean }) => {
      Object.assign(pending.current, patch);
      if (persistTimer.current) clearTimeout(persistTimer.current);
      persistTimer.current = setTimeout(() => (busy.current ? persist({}) : flush()), 1500);
    },
    [flush]
  );
  const setAnchor = useCallback(
    (a: MiniAnchor) => {
      setLive((l) => ({ ...l, anchor: a }));
      persist({ anchor: a });
    },
    [persist]
  );
  useEffect(() => flush, [flush]); // thoát màn hình thì ghi nốt phần còn chờ

  // Mini player giờ chỉ còn một "bong bóng": ảnh album tròn hoặc vuông bo góc (tuỳ chọn trong Cài đặt), không viền,
  // không nút. Bấm vào thì bong bóng nở ra thành màn player (kiểu bong bóng cửa sổ nổi của Xiaomi / OPPO).
  // Giữ lâu rồi kéo: đổi chỗ, hoặc thả vào dock để gộp (như cũ)
  const S = MP_THICKNESS; // cỡ bong bóng
  // Tấm kính vuông bo góc liền (squircle), ảnh bìa nằm bên trong tấm kính, cách mép một khoảng = độ dày kính
  const bubbleRadius = Math.round(S * 0.3);
  // Cả ảnh bìa là tấm kính: không còn khung kính bao quanh ảnh nữa (INSET = 0), hiệu ứng nằm ở mép và góc (xem ArtSlab)
  const INSET = 0;
  const artRadius = bubbleRadius;

  // Màn hình ngang (dock dạng thanh): góc dưới phải, ngay dưới dock dọc
  const anchor: MiniAnchor = landscape ? { edge: 'bottom', t: 1 } : live.anchor;

  // ---- Hình học (tính trước mọi hook dùng tới nó): luôn ở dạng bong bóng
  const rect = resolveMini(theme, insets, frame.width, frame.height, anchor, true);
  const half = S / 2;
  const geom = { x: rect.x + frame.left, y: rect.y };
  const geomRef = useRef(geom);

  // Vị trí thật của bong bóng trên màn hình (tính từ hình học, không đo): player nở ra từ đây và thu về đúng đây
  useLayoutEffect(() => {
    // Vẫn cập nhật khi đang ẩn (player đang mở): xoay màn hình thì player biết chỗ mới để thu về
    if (theme.miniPlayer.merged) return;
    playerOrigin.current = { x: geom.x + INSET, y: geom.y + INSET, w: S - INSET * 2, h: S - INSET * 2, r: artRadius, slab: true };
  }, [geom.x, geom.y, S, bubbleRadius, hidden, theme.miniPlayer.merged]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Thả ở chỗ mới: trượt bong bóng từ chỗ ngón tay nhả tới chỗ mới
  const landing = useRef<{ dx: number; dy: number; vx: number; vy: number } | null>(null);
  const drop = useCallback(
    (a: MiniAnchor, dx: number, dy: number, vx: number, vy: number) => {
      landing.current = { dx, dy, vx, vy };
      setAnchor(a);
    },
    [setAnchor]
  );

  const d = useDraggable('player', {
    anchor,
    origin: () => {
      const g = geomRef.current;
      return { cx: g.x + half, cy: g.y + half };
    },
    drop,
  });
  busy.current = d.active;

  useLayoutEffect(() => {
    const prevGeom = geomRef.current;
    geomRef.current = geom;
    const l = landing.current;
    landing.current = null;
    if (!l) return;
    const ox = prevGeom.x + l.dx - geom.x;
    const oy = prevGeom.y + l.dy - geom.y;
    cancelAnimation(d.tx);
    cancelAnimation(d.ty);
    d.tx.value = ox;
    d.ty.value = oy;
    // Trượt tiếp từ đúng vận tốc lúc buông tay rồi hít vào chỗ mới (trước đây: luôn bay 220ms, bỏ qua cú ném → khựng lúc nhả)
    d.tx.value = withSpring(0, { ...GLIDE, velocity: clampV(l.vx) });
    d.ty.value = withSpring(0, { ...GLIDE, velocity: clampV(l.vy) });
  }, [geom.x, geom.y, anchor.edge, anchor.t]); // eslint-disable-line react-hooks/exhaustive-deps

  // Bong bóng lún nhẹ khi ngón tay chạm vào
  const press = useRef(new Animated.Value(1)).current;
  const pressIn = () => {
    prewarmPlayer(); // ngón tay vừa chạm: đánh thức màn player trước, nhấc tay là mở ra đầy đủ nút
    Animated.timing(press, { toValue: 0.9, duration: 70, useNativeDriver: USE_NATIVE }).start();
  };
  const pressOut = () => Animated.timing(press, { toValue: 1, duration: 160, easing: Easing.out(Easing.quad), useNativeDriver: USE_NATIVE }).start();

  // Hiệu ứng tách ra: bay từ mục Player trên dock về vị trí của bong bóng.
  // Chạy bằng layout effect để bong bóng được ẩn trước khi kịp hiện ra ở chỗ cuối.
  useLayoutEffect(() => {
    if (theme.miniPlayer.merged || hidden) return;
    const origin = emergeFrom;
    cancelAnimation(d.tx);
    cancelAnimation(d.ty);
    cancelAnimation(d.scale);
    cancelAnimation(d.opacity);
    d.tx.value = 0;
    d.ty.value = 0;
    // Lúc bấm mở player, hiệu ứng lún (0.9) bị ngắt giữa chừng vì bong bóng ẩn đi ngay => hiện lại phải về đúng cỡ,
    // nếu không player thu về đúng 60pt rồi bong bóng lại hiện ở 54pt (trông như giật nhỏ lại)
    press.stopAnimation();
    press.setValue(1);

    if (!origin) {
      d.scale.value = 1;
      d.opacity.value = 1;
      return;
    }

    const g = geomRef.current;
    d.scale.value = 0.3;
    d.opacity.value = 0;
    d.tx.value = origin.cx - (g.x + half);
    d.ty.value = origin.cy - (g.y + half);
    const out = { duration: 320, easing: REasing.out(REasing.cubic) };
    d.tx.value = withTiming(0, out);
    d.ty.value = withTiming(0, out);
    d.scale.value = withTiming(1, out);
    d.opacity.value = withTiming(1, { duration: 160 });
    setEmergeFrom(null);
  }, [theme.miniPlayer.merged, hidden]);

  if (theme.miniPlayer.merged) return null;
  if (theme.dock.mode === 'apple' || theme.dock.mode === 'zyx') return null; // dock Apple Music có mini player riêng (viên thuốc; xoay ngang thì nằm giữa đáy — AppleDockLand)
  // Lúc player đang mở: bong bóng vẫn nằm đó (ẩn đi), không gỡ ra. Đóng player thì chỉ việc hiện lại — ảnh bìa, viền kính
  // đã vẽ sẵn. Trước đây gỡ ra rồi dựng lại nên ảnh hiện trước, viền kính hiện sau một nhịp (thấy "giật" lúc đóng)

  // Bấm 1 lần: mở player ngay (không còn chờ xem có bấm đúp không)
  const openPlayer = () => {
    const g = geomRef.current;
    playerOrigin.current = { x: g.x + INSET, y: g.y + INSET, w: S - INSET * 2, h: S - INSET * 2, r: artRadius, slab: true };
    onOpen();
  };

  return (
    <View pointerEvents={hidden ? 'none' : 'box-none'} style={[styles.layer, { left: rect.x, top: rect.y, zIndex: d.zIndex, opacity: hidden ? 0 : 1 }]}>
      <View ref={playerRef} collapsable={false} pointerEvents="box-none" style={{ width: S, height: S }}>
        <GestureDetector gesture={d.gesture}>
        <RAnimated.View style={[{ width: S, height: S }, d.moveStyle]}>
          <RAnimated.View
            style={[
              { width: S, height: S, borderRadius: bubbleRadius, borderCurve: 'continuous' },
              solidShadow(1.15, theme.colors.glassTint !== 'dark'),
              skinMode.id ? { boxShadow: skinMode.look.floatShadow || undefined } : null,
              d.liftStyle,
            ]}
          >
            <Pressable
              {...d.pressProps}
              onPressIn={pressIn}
              onPressOut={() => {
                pressOut();
                d.pressProps.onPressOut();
              }}
              testID="mini-bubble"
              onPress={openPlayer}
            >
              <Animated.View style={{ transform: [{ scale: press }] }}>
                <ArtSlab track={track} size={S} radius={bubbleRadius} />
              </Animated.View>
            </Pressable>
          </RAnimated.View>
        </RAnimated.View>
        </GestureDetector>
      </View>
    </View>
  );
}

// Vận tốc ngón tay (px/ms) → px/giây cho lò xo, giới hạn để cú ném quá mạnh không văng vọt
const clampV = (v: number) => Math.max(-4, Math.min(4, v || 0)) * 1000;

const styles = StyleSheet.create({
  layer: { position: 'absolute' },
  // Bong bóng không đổ bóng (trông tự nhiên hơn); lúc giữ để kéo thì chỉ phóng to nhẹ (1.08)
});
