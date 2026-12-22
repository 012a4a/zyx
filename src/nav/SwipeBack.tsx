import { EASE_SHEET as SHEET } from '../theme/motion';
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { Easing, SharedValue, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { beginMotion, endMotion } from '../components/JankMonitor';
import { useScreenSize } from '../components/ScreenSize';
import { PageBackdrop } from '../components/AppBackground';
import { log } from '../data/applog';

const EDGE = 28; // ngón tay đặt cách cạnh trái bao nhiêu px thì tính là vuốt để quay lại
const SHADOW_W = 22; // bóng mềm ở mép trái trang
const ENTER_MS = 350;
const LEAVE_MS = 240;
const PARALLAX = 0.3; // the layer underneath sits this share of the screen to the left while covered (like iOS)

// Cho nút "quay lại" trong trang dùng chung hiệu ứng trượt ra
// Ghi vào nhật ký (mục Vuốt) để dò lỗi lúc vuốt quay lại
function swipeLog(msg: string) {
  log('swipe', msg);
  // thả tay: đo nốt đoạn trang trượt ra / trượt về rồi ghi vào mục Chuyển động
  if (msg.startsWith('released')) setTimeout(() => endMotion(msg.includes('back') ? 'went back' : 'stayed on page'), 320);
}


const BackContext = createContext<(() => void) | null>(null);
export const useAnimatedBack = () => useContext(BackContext);
// Trang đã trượt vào xong chưa. Trang nặng (danh sách dài, nhiều ảnh) đợi tới lúc này mới dựng phần nặng,
// để hiệu ứng trượt vào không bị khựng vì máy đang bận dựng trang
const EnteredContext = createContext(true);
export const useEntered = () => useContext(EnteredContext);

// Khung cho một trang mở chồng (playlist, album, nghệ sĩ, thể loại...):
//  - mở ra: trượt vào từ bên phải
//  - đặt ngón tay sát cạnh trái rồi vuốt sang phải: trang đi theo ngón tay, thả quá 1/3 màn hình (hoặc vuốt nhanh) thì quay lại
//  - trong lúc trượt: trang có nền đặc + bóng mềm ở mép trái (giống thẻ trượt của iOS), đứng yên thì nền tan đi
//    để nền chung và hiệu ứng tuyết / lá / cá vẫn chạy phía sau
//  - `fade` (từ App) là độ hiện của lớp ngay bên dưới (tab, hoặc trang trước): trang mở ra thì lớp dưới mờ đi,
//    vuốt quay lại thì lớp dưới hiện dần theo ngón tay
// Toàn bộ chuyển động và cử chỉ chạy trên UI thread (Reanimated + Gesture Handler): luồng JS có bận dựng trang
// thì hiệu ứng vẫn mượt. (Trước đây chạy bằng luồng JS nên mở trang nặng là khựng.)
export function SwipeBack({ onBack, fade, children }: { onBack: () => void; fade?: SharedValue<number>; children: React.ReactNode }) {
  const { width } = useScreenSize();
  const w = useSharedValue(width);
  useEffect(() => {
    w.value = width;
  }, [width, w]);
  const x = useSharedValue(width);
  const cover = useSharedValue(1);
  const leaving = useSharedValue(false);
  const [entered, setEntered] = useState(false);
  // Lớp nền phủ đang hiện (đang trượt vào / đang vuốt / đang trượt ra): chạy kèm hiệu ứng nền cho khớp
  const [live, setLive] = useState(true);
  const coverDone = useCallback(() => setLive(false), []);

  const markEntered = useCallback(() => setEntered(true), []);
  const back = useCallback(() => onBack(), [onBack]);

  // Trượt vào
  useEffect(() => {
    if (fade) fade.value = withTiming(0, { duration: ENTER_MS, easing: SHEET });
    x.value = withTiming(0, { duration: ENTER_MS, easing: SHEET }, (done) => {
      if (!done) return;
      cover.value = withTiming(0, { duration: 180 }, (ok) => {
        if (ok) scheduleOnRN(coverDone);
      });
      scheduleOnRN(markEntered);
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Trượt ra rồi đóng trang (dùng cho cả nút back và vuốt)
  // velocity > 0 (a swipe): the page keeps the finger's speed and the layer underneath follows the page exactly
  const leaveWorklet = (velocity = 0) => {
    'worklet';
    if (leaving.value) return;
    leaving.value = true;
    cover.value = 1;
    scheduleOnRN(setLive, true);
    const finish = (done?: boolean) => {
      'worklet';
      if (done) scheduleOnRN(back);
    };
    if (velocity > 0) {
      const cfg = { duration: 320, dampingRatio: 1, velocity, overshootClamping: true };
      if (fade) fade.value = withSpring(1, { ...cfg, velocity: velocity / Math.max(1, w.value) });
      x.value = withSpring(w.value, cfg, finish);
    } else {
      if (fade) fade.value = withTiming(1, { duration: LEAVE_MS, easing: SHEET });
      x.value = withTiming(w.value, { duration: LEAVE_MS, easing: SHEET }, finish);
    }
  };
  const leave = useCallback(() => {
    leaveWorklet();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Vuốt từ cạnh trái
  const onActivate = () => {
    'worklet';
    cover.value = 1;
    scheduleOnRN(setLive, true);
    scheduleOnRN(swipeLog, 'swipe from the left edge started');
    scheduleOnRN(beginMotion, 'swipe back', '');
  };
  const onUpdate = (e: { translationX: number }) => {
    'worklet';
    if (leaving.value) return;
    const v = Math.max(0, e.translationX);
    x.value = v;
    if (fade) fade.value = Math.min(1, v / w.value);
  };
  const onDeactivate = (e: { translationX: number; velocityX: number }) => {
    'worklet';
    if (leaving.value) return;
    if (e.translationX > w.value / 3 || e.velocityX > 700) {
      scheduleOnRN(swipeLog, `released → back (dragged ${Math.round(e.translationX)}px, speed ${Math.round(e.velocityX)})`);
      leaveWorklet(Math.max(1, e.velocityX));
      return;
    }
    scheduleOnRN(swipeLog, `released → stayed on page (dragged ${Math.round(e.translationX)}px)`);
    const back0 = { duration: 400, dampingRatio: 1, velocity: e.velocityX, overshootClamping: true };
    if (fade) fade.value = withSpring(0, { ...back0, velocity: -e.velocityX / Math.max(1, w.value) });
    x.value = withSpring(0, back0, (done) => {
      if (done)
        cover.value = withTiming(0, { duration: 180 }, (ok) => {
          if (ok) scheduleOnRN(coverDone);
        });
    });
  };
  const pan = usePanGesture({
    hitSlop: { left: 0, width: EDGE },
    activeOffsetX: 8,
    failOffsetY: [-14, 14],
    onActivate,
    onUpdate,
    onDeactivate,
  });

  const pageStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  // Nền đứng yên: trang dịch sang phải bao nhiêu thì lớp nền bên trong dịch ngược lại bấy nhiêu
  const coverStyle = useAnimatedStyle(() => ({ opacity: cover.value, transform: [{ translateX: -x.value }] }));
  // Bóng mép trái chỉ hiện khi trang đang trượt (màn hình ngang có chừa tai thỏ bên trái → nếu luôn hiện sẽ thành một lằn tối)
  const shadowStyle = useAnimatedStyle(() => ({ opacity: Math.min(1, x.value / 24) }));

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <BackContext.Provider value={leave}>
        <EnteredContext.Provider value={entered}>
          <GestureDetector gesture={pan}>
            <Animated.View style={[StyleSheet.absoluteFill, pageStyle]}>
              {/* Bóng mềm ngay bên trái mép trang (chỉ thấy khi trang đã trượt sang phải) */}
              <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: 0, bottom: 0, left: -SHADOW_W, width: SHADOW_W }, shadowStyle]}>
                <LinearGradient start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.16)']} style={StyleSheet.absoluteFill} />
              </Animated.View>
              {/* Trong lúc trượt: phủ một bản sao nền chung (đứng yên, cắt theo khung trang) để che tab / trang phía dưới */}
              <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]}>
                <Animated.View style={[StyleSheet.absoluteFill, coverStyle]}>
                  <PageBackdrop live={live} />
                </Animated.View>
              </View>
              {children}
            </Animated.View>
          </GestureDetector>
        </EnteredContext.Provider>
      </BackContext.Provider>
    </View>
  );
}

// Lớp có độ hiện theo một shared value (tab bên dưới, hoặc trang bên dưới trang trên cùng)
// While covered it also sits a little to the left, and slides back in with the swipe (parallax, like iOS)
export function FadeLayer({ value, style, pointerEvents, children }: {
  value: SharedValue<number>;
  style?: any;
  pointerEvents?: 'auto' | 'none' | 'box-none';
  children: React.ReactNode;
}) {
  const { width } = useScreenSize();
  const s = useAnimatedStyle(() => ({ opacity: value.value, transform: [{ translateX: -(1 - value.value) * width * PARALLAX }] }));
  return (
    <Animated.View pointerEvents={pointerEvents} style={[style, s]}>
      {children}
    </Animated.View>
  );
}

