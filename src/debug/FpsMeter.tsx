// Lab-only fps meter (11/12). Two numbers, refreshed twice a second, in a small box at the top-right:
//   UI — frames the UI thread ran (Reanimated frame callback): drops when worklets / native animations are heavy
//   JS — requestAnimationFrame on the JS thread: drops when React work blocks it
//   min — the slowest frame of the last half second, as fps · rớt — frames lost in total since the meter came on
//         (read it before and after an action: the difference is what that action cost)
// GPU-only slowness (blur, masks) may not show in either number: compare with what the eye sees, or with the
// iOS Graphics HUD (Settings → Developer → Graphics HUD), which counts the frames actually shown.
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../components/T';
import { useFrameCallback, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePerfFlags } from './perfFlags';
import { clearBench, lostFrames, useBench } from './bench';

export function FpsMeter() {
  const { meter } = usePerfFlags();
  return meter ? <Meter /> : null;
}

function Meter() {
  const insets = useSafeAreaInsets();
  const [ui, setUi] = useState(0);
  const [js, setJs] = useState(0);
  const [low, setLow] = useState(0);
  const [lost, setLost] = useState(0);
  const d = useSharedValue(0); // frames lost since the app's meter was switched on (a gap of 2+ refresh periods)
  const n = useSharedValue(0);
  const t0 = useSharedValue(0);
  const worst = useSharedValue(0);
  useFrameCallback((f) => {
    'worklet';
    const now = f.timestamp;
    if (!t0.value) t0.value = now;
    n.value += 1;
    const gap = f.timeSincePreviousFrame ?? 0;
    if (gap > worst.value) worst.value = gap;
    if (gap > 13 && gap < 1000) {
      d.value += Math.round(gap / 8.34) - 1;
      lostFrames.value = d.value;
    }
    if (now - t0.value >= 500) {
      const fps = Math.round((n.value * 1000) / (now - t0.value));
      const w = worst.value > 0 ? Math.round(1000 / worst.value) : fps;
      n.value = 0;
      t0.value = now;
      worst.value = 0;
      scheduleOnRN(setUi, fps);
      scheduleOnRN(setLow, w);
      scheduleOnRN(setLost, d.value);
    }
  });
  const js0 = useRef({ n: 0, t: 0 });
  useEffect(() => {
    let raf = 0;
    const tick = (now: number) => {
      const s = js0.current;
      if (!s.t) s.t = now;
      s.n += 1;
      if (now - s.t >= 500) {
        setJs(Math.round((s.n * 1000) / (now - s.t)));
        s.n = 0;
        s.t = now;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  const col = (v: number) => (v >= 100 ? '#3ddc84' : v >= 55 ? '#ffd84a' : '#ff5c5c');
  const bench = useBench();
  if (bench.phase !== 'idle') {
    // the benchmark's own box: a countdown, then progress, then the table (tap it to close)
    return (
      <Pressable onPress={bench.phase === 'done' ? clearBench : undefined} style={[styles.box, styles.bench, { top: insets.top + 2 }]}>
        <Text style={[styles.t, { color: '#FFFFFF' }]}>{bench.note}</Text>
        {bench.rows.map((r) => (
          <Text key={r.name} style={[styles.s, { color: r.pct < 1 ? '#3ddc84' : r.pct < 5 ? '#ffd84a' : '#ff5c5c', fontSize: 12 }]}>
            {r.name}: rớt {r.lost} ({r.pct}%)
          </Text>
        ))}
        {bench.phase === 'done' && <Text style={[styles.s, { color: '#AAAAAA', marginTop: 4 }]}>Chụp màn hình rồi chạm để đóng</Text>}
      </Pressable>
    );
  }
  return (
    <View pointerEvents="none" style={[styles.box, { top: insets.top + 2 }]}>
      <Text style={[styles.t, { color: col(ui) }]}>UI {ui}</Text>
      <Text style={[styles.t, { color: col(js) }]}>JS {js}</Text>
      <Text style={[styles.s, { color: col(low) }]}>min {low}</Text>
      <Text style={[styles.s, { color: '#FFFFFF' }]}>rớt {lost}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { position: 'absolute', right: 8, zIndex: 9999, backgroundColor: 'rgba(0,0,0,0.72)', borderRadius: 8, paddingHorizontal: 7, paddingVertical: 4 },
  bench: { left: 8, right: 8, paddingVertical: 8 },
  t: { fontSize: 12, fontWeight: '800', fontVariant: ['tabular-nums'] },
  s: { fontSize: 10, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
