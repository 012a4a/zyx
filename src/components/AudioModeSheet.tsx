// Audio mode as tiles (Homely layout, approved 07/12; replaces the old sound sheet). Opened by the headset button of
// the player. A floating stack at the bottom of the screen:
//  - grab handle
//  - the Audio mode pill: names only what is changed from the normal sound (8D, speed), never "Normal · Original"
//  - 8D tile with a switch, Sleep timer tile with a corner pill ("Off ▼") that opens a small list of times
//  - Speed tile: the app's stepped slider (4 stops, labels under them)
// Opening, the pieces rise one after another. Dragging the stack down, each piece follows the finger a little more
// than the one above it; let go past 180 pt (or flick) and it closes. The Log tile moved to Settings → Audio log.
import { EASE_OUT as EASE } from '../theme/motion';
import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { Modal, Platform, Pressable, StyleSheet, TurboModuleRegistry, View } from 'react-native';
import { Text } from './T';
import Animated, { Easing, SharedValue, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withSpring, withTiming } from 'react-native-reanimated';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useT } from '../i18n';
import { useTheme } from '../theme/ThemeProvider';
import { popMode } from '../theme/pop';
import { skinMode } from '../theme/skin';
import { EQ_STEPS, FX_BASS, FxSpeed, resetFxEq, setFxBass, setFxEq, setFxLoud, setFxMode, setFxSpeed, setFxVocals, useFxBass, useFxEq, useFxLoud, useFxMode, useFxSpeed, useFxVocals } from '../player/fxEngine';
import { cancelSleepTimer, sleepAtEndOfTrack, sleepMinutes, useSleepTimer } from '../player/sleepTimer';
import { useActionSheet } from './ActionSheet';
import { DetentSlider } from './DetentSlider';
import { BlurView } from './kit/Blur';
import { liveSleepTimer, sleepLeftMinutes } from './sleepTimerSheet';
import { Tap } from './Tap';

// Slowed + reverb is back on the slider (Seas), as its first stop
const STOPS: FxSpeed[] = ['slowedReverb', 'slowed', 'bitSlower', 'normal', 'bitFaster', 'spedUp', 'nightcore'];
// the names under the slider are narrow (64 pt): Slowed + reverb shows a short name there, its full name above
// the two small steps get a dot on the slider and no label underneath (seven labels do not fit)
const tickLabel = (t: (k: any) => string, i: number) => (STOPS[i] === 'slowedReverb' ? t('fx.speed.slowedReverbShort') : STOPS[i] === 'bitSlower' || STOPS[i] === 'bitFaster' ? '' : t(`fx.speed.${STOPS[i]}`));
const PRESETS = [15, 30, 45, 60];

// open / close from anywhere (the player's headset button)
let shown = false;
const subs = new Set<() => void>();
const setShown = (v: boolean) => {
  shown = v;
  subs.forEach((f) => f());
};
export const openAudioMode = () => setShown(true);
const useShown = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => shown);

export function AudioModeHost() {
  const open = useShown();
  return (
    <Modal visible={open} transparent animationType="none" statusBarTranslucent onRequestClose={() => setShown(false)} supportedOrientations={['portrait', 'landscape-left', 'landscape-right']}>
      {open && <Stack />}
    </Modal>
  );
}

function Stack() {
  const t = useT();
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const { openInput, toast } = useActionSheet();
  const drag = useSharedValue(0);
  const out = useSharedValue(0); // 0 → 1 while closing
  const scrim = useSharedValue(0);
  const [sleepOpen, setSleepOpen] = useState(false);
  const mode = useFxMode();
  const speed = useFxSpeed();
  const sleep = liveSleepTimer(useSleepTimer());
  const [, tick] = useState(0);
  useEffect(() => {
    scrim.value = withTiming(1, { duration: 220 });
    if (sleep.kind !== 'at') return;
    const id = setInterval(() => tick((n) => n + 1), 30_000); // keep "23 min left" about right
    return () => clearInterval(id);
  }, [sleep.kind]); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = () => setShown(false);
  const close = () => {
    setSleepOpen(false);
    scrim.value = withTiming(0, { duration: 260 });
    out.value = withTiming(1, { duration: reduced ? 120 : 420, easing: EASE }, (done) => {
      if (done) scheduleOnRN(finish);
    });
  };

  const pan = usePanGesture({
    activeOffsetY: 8,
    failOffsetX: [-20, 20],
    onUpdate: (e) => {
      'worklet';
      drag.value = e.translationY > 0 ? e.translationY : e.translationY * 0.2; // pulled up: resists
    },
    onDeactivate: (e) => {
      'worklet';
      if (e.translationY > 180 || e.velocityY > 900) {
        scheduleOnRN(close);
      } else drag.value = withSpring(0, { duration: 400, dampingRatio: 0.8, velocity: e.velocityY });
    },
  });
  const scrimStyle = useAnimatedStyle(() => ({ opacity: scrim.value * Math.max(0, 1 - drag.value / 500) }));

  const pop = popMode.on;
  const eight = mode === '8d';
  // Bass boost: one tap steps Off → Light → Medium → Strong → Max → Off
  const bass = useFxBass();
  const bassOn = bass !== 'off';
  const bassLevel = FX_BASS.indexOf(bass);
  const bassName = bassOn ? t(`am.bass${bass[0].toUpperCase()}${bass.slice(1)}` as 'am.bassLight') : t('am.off');
  const nextBass = FX_BASS[(bassLevel + 1) % FX_BASS.length];
  const vocals = useFxVocals();
  const loud = useFxLoud();
  // Equalizer (Seas): bass / mid / treble sliders, opened from the Equalizer tile
  const eqv = useFxEq();
  const eqOn = eqv.some((x) => x !== 0);
  const [eqOpen, setEqOpen] = useState(false);
  const index = Math.max(0, STOPS.indexOf(speed));
  const stopLabel = (i: number) => t(`fx.speed.${STOPS[i]}` as const);
  const summary = [eight ? t('am.8dOn') : '', bassOn ? `${t('am.bass')} ${bassName}` : '', vocals ? t('am.vocals') : '', loud ? t('am.loud') : '', eqOn ? t('am.eq') : '', speed !== 'normal' ? (speed === 'slowedReverb' ? t('fx.speed.slowedReverb') : stopLabel(index)) : ''].filter(Boolean).join(' · ') || t('am.normal');
  const { accent, onAccent } = theme.colors;
  // Glass looks: dark see-through tiles with white text whatever the app's light / dark mode (Tyson 07/12: white
  // tiles over the player looked wrong in light mode). Pop: white tiles with ink, as before
  // Dot and Material (12/12, mock zyx-audio-mode-dot-material): the popup wears the app's style instead of dark tiles.
  //   Dot       tiles and the pill are raised; icon wells, the switch track, the chips and the slider groove are pressed
  //             in; a tile that is on is one step darker (light) or lighter (dark) and its switch / chip shows the red dot
  //   Material  tonal tiles, squared icon blocks, the Material switch with a tick, an outlined chip, the thick slider;
  //             a tile that is on takes the accent's container colour
  const sk = skinMode.id;
  const L = skinMode.look;
  const C = theme.colors;
  const text = popMode.on ? popMode.ink : sk ? C.text : '#FFFFFF';
  const textSecondary = popMode.on ? 'rgba(17,17,17,0.6)' : sk ? C.textSecondary : 'rgba(255,255,255,0.65)';
  const sleepShort = sleep.kind === 'off' ? t('am.off') : sleep.kind === 'endOfTrack' ? t('sleep.chipEnd') : sleep.minutes === 60 ? t('am.hour') : t('sleep.chipMin', { n: sleep.minutes });
  const sleepSub = sleep.kind === 'off' ? t('am.off') : sleep.kind === 'endOfTrack' ? t('am.stopsEnd') : t('sleep.tileLeft', { n: sleepLeftMinutes(sleep) });
  const pickSleep = (v: number | 'end' | 'off' | 'custom') => {
    setSleepOpen(false);
    if (v === 'off') return cancelSleepTimer();
    if (v === 'end') return sleepAtEndOfTrack();
    if (v === 'custom') {
      close();
      setTimeout(
        () =>
          openInput({
            title: t('sleep.customTitle'),
            placeholder: t('sleep.customHint'),
            numeric: true,
            onSubmit: (s) => {
              const n = Number(s.trim().replace(',', '.'));
              if (!Number.isInteger(n) || n < 1 || n > 600) return;
              sleepMinutes(n);
              toast(t('sleep.toastMin', { n }));
            },
          }),
        450
      );
      return;
    }
    sleepMinutes(v);
  };
  const sleepOpts: { label: string; v: number | 'end' | 'off' | 'custom'; on: boolean }[] = [
    { label: t('am.off'), v: 'off', on: sleep.kind === 'off' },
    ...PRESETS.map((n) => ({ label: n === 60 ? t('am.hour') : t('sleep.chipMin', { n }), v: n, on: sleep.kind === 'at' && sleep.minutes === n })),
    { label: t('sleep.chipEnd'), v: 'end', on: sleep.kind === 'endOfTrack' },
    { label: t('am.custom'), v: 'custom', on: sleep.kind === 'at' && !PRESETS.includes(sleep.minutes) },
  ];
  const sleepOn = sleep.kind !== 'off';
  const chipFg = skinMode.id === 'material' ? (sleepOn ? theme.colors.onAccent : theme.colors.text) : skinMode.id === 'dot' ? theme.colors.text : sleepOn && !popMode.on ? '#FFFFFF' : '#1B1B1B'; // the sleep chip's text

  const ink = popMode.ink;
  const dotSk = sk === 'dot';
  const matSk = sk === 'material';
  const offSkin = pop ? styles.popEdge : dotSk ? { backgroundColor: L.up, boxShadow: L.upShadow } : matSk ? { backgroundColor: skinMode.dark ? L.dn : C.bg } : null;
  const tileBg = matSk ? (skinMode.dark ? L.dn : C.bg) : L.up;
  const onSkin = pop
    ? { backgroundColor: accent, borderWidth: 2.5, borderColor: ink, boxShadow: `4px 4px 0px ${ink}` }
    : dotSk
      ? { backgroundColor: skinMode.dark ? '#2B2B2B' : '#E3E3DF', boxShadow: L.upShadow }
      : matSk
        ? { backgroundColor: L.tint }
        : { backgroundColor: accent };
  const onText = sk ? C.text : onAccent; // text on a tile that is on
  const icBase = pop ? { backgroundColor: '#FFFFFF', borderWidth: 2, borderColor: ink } : dotSk ? { backgroundColor: L.dn, boxShadow: L.dnShadow } : matSk ? { backgroundColor: L.tonal, borderRadius: 16 } : { backgroundColor: 'rgba(255,255,255,0.92)' };
  const icOn = pop || dotSk ? icBase : matSk ? { backgroundColor: accent, borderRadius: 16 } : { backgroundColor: 'rgba(27,27,27,0.12)' }; // the icon well of a tile that is on
  const icFg = sk ? C.text : '#1B1B1B';
  const icOnFg = matSk ? onAccent : icFg;
  // the pressed-in parts of a tile: switch track, sleep chip
  const sunk = dotSk ? { backgroundColor: L.dn, boxShadow: L.dnShadow } : null;
  const menuSkin = pop
    ? { backgroundColor: '#FFFFFF', borderWidth: 2.5, borderColor: ink, boxShadow: `4px 4px 0px ${ink}` }
    : sk
      ? { backgroundColor: L.float, boxShadow: L.floatShadow }
      : { backgroundColor: 'rgba(38,38,44,0.97)', boxShadow: '0px 16px 40px rgba(0,0,0,0.45)' };

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.35)' }, scrimStyle]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel={t('common.close')} />
      </Animated.View>
      <View style={[styles.stack, { bottom: insets.bottom + 16 }]}>
          <GestureDetector gesture={pan}>
          <View collapsable={false} style={{ gap: 10 }}>
          <Piece i={0} drag={drag} out={out} reduced={reduced}>
            <View style={styles.handleZone}>
              <View style={[styles.handle, { backgroundColor: pop ? ink : sk ? 'rgba(255,255,255,0.8)' : 'rgba(255,255,255,0.7)' }]} />
            </View>
          </Piece>
          <Piece i={1} drag={drag} out={out} reduced={reduced}>
            <View style={[styles.pill, offSkin]}>
              {!pop && !sk && <DarkGlass radius={33} />}
              <View style={[styles.icon, { width: 50, height: 50 }, icBase, { borderRadius: 25 }, matSk && { backgroundColor: accent }]}>
                <Ionicons name="headset-outline" size={22} color={matSk ? onAccent : icFg} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ color: text, fontSize: 16, fontWeight: '700' }}>{t('fx.title')}</Text>
                <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 12 }}>{summary}</Text>
              </View>
              <OutputChip fg={text} />
            </View>
          </Piece>
          </View>
          </GestureDetector>
          <View style={[styles.row, { zIndex: sleepOpen ? 5 : 1 }]}>
            <Piece i={2} drag={drag} out={out} reduced={reduced} style={{ flex: 1 }}>
              <Tap kind="card" radius={28} haptic="select" onPress={() => setFxMode(eight ? 'off' : '8d')} accessibilityLabel={t('am.8d')} accessibilityState={{ checked: eight }} style={[styles.tile, eight ? onSkin : offSkin]}>
                {!eight && !pop && !sk && <DarkGlass radius={28} />}
                <View style={styles.tileTop}>
                  <View style={[styles.icon, eight ? icOn : icBase]}>
                    <Ionicons name="radio-outline" size={20} color={eight ? icOnFg : icFg} />
                  </View>
                  {dotSk ? (
                    <View style={[styles.sw, sunk]}>
                      <View style={[styles.knob, { transform: [{ translateX: eight ? 26 : 0 }], backgroundColor: L.knob, boxShadow: L.knobShadow, alignItems: 'center', justifyContent: 'center' }]}>
                        {eight && <View style={[styles.red, { backgroundColor: C.accentText }]} />}
                      </View>
                    </View>
                  ) : matSk ? (
                    <View style={[styles.matSw, eight ? { backgroundColor: accent, borderColor: accent } : { backgroundColor: L.float, borderColor: C.textSecondary }]}>
                      <View style={eight ? [styles.matKnobOn, { backgroundColor: onAccent }] : [styles.matKnob, { backgroundColor: C.textSecondary }]}>
                        {eight && <Ionicons name="checkmark" size={15} color={accent} />}
                      </View>
                    </View>
                  ) : (
                    <View style={[styles.sw, eight ? { backgroundColor: pop ? ink : '#1B1B1B' } : { backgroundColor: pop ? '#FFFFFF' : 'rgba(255,255,255,0.9)' }, pop && { borderWidth: 2, borderColor: ink }]}>
                      <View style={[styles.knob, { transform: [{ translateX: eight ? 26 : 0 }], backgroundColor: eight ? (pop ? accent : '#FFFFFF') : pop ? ink : '#1B1B1B' }]} />
                    </View>
                  )}
                </View>
                <View>
                  <Text style={{ color: eight ? onText : text, fontSize: 17, fontWeight: '700' }}>{t('am.8d')}</Text>
                  <Text style={{ color: eight ? onText : textSecondary, fontSize: 13, marginTop: 2, opacity: eight ? 0.75 : 1 }}>{eight ? t('am.8dSub') : t('am.off')}</Text>
                </View>
              </Tap>
            </Piece>
            <Piece i={3} drag={drag} out={out} reduced={reduced} style={{ flex: 1 }}>
              <Tap kind="card" radius={28} onPress={() => setSleepOpen((o) => !o)} accessibilityLabel={t('sleep.tile')} style={[styles.tile, sleepOn ? onSkin : offSkin]}>
                {!sleepOn && !pop && !sk && <DarkGlass radius={28} />}
                <View style={styles.tileTop}>
                  <View style={[styles.icon, sleepOn ? icOn : icBase]}>
                    <Ionicons name={sleepOn ? 'moon' : 'moon-outline'} size={19} color={sleepOn ? icOnFg : icFg} />
                  </View>
                  <View
                    style={[
                      styles.sleepPill,
                      dotSk
                        ? sunk
                        : matSk
                          ? sleepOn
                            ? { backgroundColor: accent, borderRadius: 10 }
                            : { borderWidth: 1, borderColor: C.textSecondary, borderRadius: 10 }
                          : sleepOn
                            ? { backgroundColor: pop ? '#FFFFFF' : '#1B1B1B' }
                            : { backgroundColor: pop ? '#FFFFFF' : 'rgba(255,255,255,0.9)' },
                      pop && { borderWidth: 2, borderColor: ink },
                    ]}
                  >
                    {dotSk && sleepOn && <View style={[styles.red, { backgroundColor: C.accentText }]} />}
                    <Text numberOfLines={1} style={{ color: chipFg, fontSize: 12.5, fontWeight: '700', maxWidth: 70 }}>{sleepShort}</Text>
                    <Ionicons name={sleepOpen ? 'chevron-up' : 'chevron-down'} size={10} color={chipFg} />
                  </View>
                </View>
                <View>
                  <Text style={{ color: sleepOn ? onText : text, fontSize: 17, fontWeight: '700' }}>{t('sleep.tile')}</Text>
                  <Text numberOfLines={1} style={{ color: sleepOn ? onText : textSecondary, fontSize: 13, marginTop: 2, opacity: sleepOn ? 0.75 : 1 }}>{sleepSub}</Text>
                </View>
              </Tap>
              {sleepOpen && (
                <Animated.View style={[styles.sleepMenu, menuSkin]}>
                  {sleepOpts.map((o) => (
                    <Tap key={String(o.v)} kind="row" radius={13} haptic="select" onPress={() => pickSleep(o.v)} style={[styles.sleepRow, o.on && { backgroundColor: pop ? '#FFE45C' : dotSk ? L.dn : matSk ? L.tonal : 'rgba(255,255,255,0.12)' }]}>
                      <Text style={{ color: pop ? ink : text, fontSize: 14, fontWeight: '600' }}>{o.label}</Text>
                      {o.on && <Ionicons name="checkmark" size={16} color={pop ? ink : text} />}
                    </Tap>
                  ))}
                </Animated.View>
              )}
            </Piece>
          </View>
          <View style={styles.row}>
          <Piece i={4} drag={drag} out={out} reduced={reduced} style={{ flex: 1 }}>
            <Tap kind="card" radius={28} haptic="select" onPress={() => setFxBass(nextBass)} accessibilityLabel={t('am.bass')} accessibilityValue={{ text: bassName }} style={[styles.tile, styles.bassTile, bassOn ? onSkin : offSkin]}>
              {!bassOn && !pop && !sk && <DarkGlass radius={28} />}
              <View style={[styles.icon, bassOn ? icOn : icBase]}>
                <Ionicons name="volume-high-outline" size={20} color={bassOn ? icOnFg : icFg} />
              </View>
              <View style={{ flex: 1, marginLeft: 10, minWidth: 0 }}>
                <Text numberOfLines={1} style={{ color: bassOn ? onText : text, fontSize: 15, fontWeight: '700' }}>{t('am.bass')}</Text>
                <Text numberOfLines={1} style={{ color: bassOn ? onText : textSecondary, fontSize: 12, marginTop: 2, opacity: bassOn ? 0.75 : 1 }}>{bassName}</Text>
              </View>
              {/* four bars: how strong the boost is */}
              <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 3 }}>
                {[1, 2, 3, 4].map((n) => (
                  <View key={n} style={{ width: 5, height: 6 + n * 4, borderRadius: 4, backgroundColor: bassOn ? onText : textSecondary, opacity: bassLevel >= n ? 1 : 0.3 }} />
                ))}
              </View>
            </Tap>
          </Piece>
          <Piece i={4} drag={drag} out={out} reduced={reduced} style={{ flex: 1 }}>
            <Tap kind="card" radius={28} haptic="select" onPress={() => setEqOpen((o) => !o)} accessibilityLabel={t('am.eq')} accessibilityState={{ expanded: eqOpen }} style={[styles.tile, styles.bassTile, eqOn ? onSkin : offSkin]}>
              {!eqOn && !pop && !sk && <DarkGlass radius={28} />}
              <View style={[styles.icon, eqOn ? icOn : icBase]}>
                <Ionicons name="options-outline" size={19} color={eqOn ? icOnFg : icFg} />
              </View>
              <View style={{ flex: 1, marginLeft: 10, minWidth: 0 }}>
                <Text numberOfLines={1} style={{ color: eqOn ? onText : text, fontSize: 15, fontWeight: '700' }}>{t('am.eq')}</Text>
                <Text numberOfLines={1} style={{ color: eqOn ? onText : textSecondary, fontSize: 12, marginTop: 2, opacity: eqOn ? 0.75 : 1 }}>{eqOn ? eqv.map((x) => (x > 0 ? `+${x}` : String(x))).join(' ') : t('am.eqFlat')}</Text>
              </View>
              <Ionicons name={eqOpen ? 'chevron-up' : 'chevron-down'} size={16} color={eqOn ? onText : textSecondary} />
            </Tap>
          </Piece>
          </View>
          {eqOpen && (
            <Piece i={4} drag={drag} out={out} reduced={reduced}>
              <View style={[styles.tile, styles.eqTile, offSkin]}>
                {!pop && !sk && <DarkGlass radius={28} />}
                {([0, 1, 2] as const).map((band) => (
                  <View key={band} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <View style={{ width: 62 }}>
                      <Text numberOfLines={1} style={{ color: text, fontSize: 14, fontWeight: '700' }}>{t((['am.eqBass', 'am.eqMid', 'am.eqTreble'] as const)[band])}</Text>
                      <Text style={{ color: textSecondary, fontSize: 12 }}>{`${eqv[band] > 0 ? '+' : ''}${eqv[band]} dB`}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <DetentSlider
                        count={EQ_STEPS.length}
                        index={Math.max(0, EQ_STEPS.indexOf(eqv[band] as (typeof EQ_STEPS)[number]))}
                        labels={EQ_STEPS.map((x) => `${x > 0 ? '+' : ''}${x} dB`)}
                        onSelect={(i) => setFxEq(band, EQ_STEPS[i])}
                        fill={pop ? ink : dotSk ? C.text : accent}
                        thumb={dotSk ? L.knob : matSk ? accent : '#FFFFFF'}
                        track={pop ? 'rgba(27,27,27,0.25)' : dotSk ? L.dn : matSk ? L.tonal : 'rgba(255,255,255,0.3)'}
                        dot={pop ? 'rgba(27,27,27,0.4)' : sk ? C.textSecondary : 'rgba(255,255,255,0.6)'}
                        skin={dotSk ? { kind: 'dot', grooveShadow: L.dnShadow, knobShadow: L.knobShadow } : matSk ? { kind: 'material', gap: tileBg } : undefined}
                      />
                    </View>
                  </View>
                ))}
                {eqOn && (
                  <Tap kind="button" radius={14} haptic="select" onPress={resetFxEq} style={{ alignSelf: 'flex-end', paddingHorizontal: 10, paddingVertical: 4 }}>
                    <Text style={{ color: textSecondary, fontSize: 13, fontWeight: '600' }}>{t('am.eqReset')}</Text>
                  </Tap>
                )}
              </View>
            </Piece>
          )}
          <View style={styles.row}>
            {([
              ['vocals', vocals, () => setFxVocals(!vocals), 'mic-outline', t('am.vocals'), t('am.vocalsSub')],
              ['loud', loud, () => setFxLoud(!loud), 'megaphone-outline', t('am.loud'), t('am.loudSub')],
            ] as const).map(([k, on, toggle, icon, name, sub]) => (
              <Piece key={k} i={5} drag={drag} out={out} reduced={reduced} style={{ flex: 1 }}>
                <Tap kind="card" radius={28} haptic="select" onPress={toggle} accessibilityLabel={name} accessibilityState={{ checked: on }} style={[styles.tile, styles.bassTile, on ? onSkin : offSkin]}>
                  {!on && !pop && !sk && <DarkGlass radius={28} />}
                  <View style={[styles.icon, on ? icOn : icBase]}>
                    <Ionicons name={icon} size={19} color={on ? icOnFg : icFg} />
                  </View>
                  <View style={{ flex: 1, marginLeft: 10, minWidth: 0 }}>
                    <Text numberOfLines={1} style={{ color: on ? onText : text, fontSize: 15, fontWeight: '700' }}>{name}</Text>
                    <Text numberOfLines={1} style={{ color: on ? onText : textSecondary, fontSize: 12, marginTop: 2, opacity: on ? 0.75 : 1 }}>{on ? sub : t('am.off')}</Text>
                  </View>
                </Tap>
              </Piece>
            ))}
          </View>
          <Piece i={6} drag={drag} out={out} reduced={reduced}>
            <View style={[styles.tile, styles.speedTile, offSkin]}>
              {!pop && !sk && <DarkGlass radius={28} />}
              <View style={[styles.tileTop, { alignItems: 'center' }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <View style={[styles.icon, icBase]}>
                    <Ionicons name="speedometer-outline" size={20} color={icFg} />
                  </View>
                  <View>
                    <Text style={{ color: text, fontSize: 17, fontWeight: '700' }}>{t('am.speed')}</Text>
                    <Text style={{ color: textSecondary, fontSize: 13 }}>{speed === 'slowedReverb' ? t('fx.speed.slowedReverb') : stopLabel(index)}</Text>
                  </View>
                </View>
              </View>
              <View>
                <DetentSlider
                  count={STOPS.length}
                  index={index}
                  labels={STOPS.map((_, i) => stopLabel(i))}
                  onSelect={(i) => {
                    if (STOPS[i] !== speed) setFxSpeed(STOPS[i]);
                  }}
                  fill={pop ? ink : dotSk ? C.text : accent}
                  thumb={dotSk ? L.knob : matSk ? accent : '#FFFFFF'}
                  track={pop ? 'rgba(27,27,27,0.25)' : dotSk ? L.dn : matSk ? L.tonal : 'rgba(255,255,255,0.3)'}
                  dot={pop ? 'rgba(27,27,27,0.4)' : sk ? C.textSecondary : 'rgba(255,255,255,0.6)'}
                  skin={dotSk ? { kind: 'dot', grooveShadow: L.dnShadow, knobShadow: L.knobShadow } : matSk ? { kind: 'material', gap: tileBg } : undefined}
                />
                <View style={{ marginHorizontal: 12, height: 16 }}>
                  {STOPS.map((_, i) => {
                    const last = STOPS.length - 1;
                    const edge = i === 0 ? { left: -12, textAlign: 'left' as const } : i === last ? { right: -12, textAlign: 'right' as const } : { left: `${(i / last) * 100}%` as const, marginLeft: -32, textAlign: 'center' as const };
                    return (
                      <Text key={STOPS[i]} numberOfLines={1} style={[{ position: 'absolute', top: 0, width: 64, fontSize: 12, fontWeight: '600', color: text, opacity: i === index ? 1 : 0.6 }, edge]}>
                        {tickLabel(t, i)}
                      </Text>
                    );
                  })}
                </View>
              </View>
            </View>
          </Piece>
      </View>
    </GestureHandlerRootView>
  );
}

// One piece of the stack: rises in on open (staggered), follows a downward drag with a lag that grows down the stack,
// falls away on close
function Piece({ i, drag, out, reduced, style, children }: { i: number; drag: SharedValue<number>; out: SharedValue<number>; reduced: boolean; style?: object; children: React.ReactNode }) {
  const enter = useSharedValue(reduced ? 1 : 0);
  useEffect(() => {
    if (!reduced) enter.value = withDelay(i * 40, withTiming(1, { duration: 420, easing: EASE }));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const a = useAnimatedStyle(() => {
    const leave = Math.min(1, Math.max(0, out.value * 1.6 - i * 0.12));
    return {
      opacity: enter.value * (1 - leave),
      transform: [{ translateY: (1 - enter.value) * 60 + drag.value * (1 + i * 0.12) + leave * 520 }],
    };
  });
  return <Animated.View style={[style, a]}>{children}</Animated.View>;
}

const styles = StyleSheet.create({
  stack: { position: 'absolute', left: 12, right: 12, gap: 10 },
  handleZone: { height: 30, alignItems: 'center', justifyContent: 'center' },
  handle: { width: 44, height: 5, borderRadius: 3 },
  pill: { height: 66, borderRadius: 33, flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 8, paddingRight: 16 },
  popEdge: { backgroundColor: '#FFFFFF', borderWidth: 2.5, borderColor: '#111111' },
  row: { flexDirection: 'row', gap: 10 },
  tile: { height: 170, borderRadius: 28, padding: 14, justifyContent: 'space-between', borderCurve: 'continuous' },
  speedTile: { height: 166 },
  eqTile: { height: undefined, gap: 2, paddingVertical: 10 },
  bassTile: { height: 76, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start' },
  tileTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  icon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  sw: { width: 58, height: 32, borderRadius: 16, padding: 3 },
  knob: { width: 26, height: 26, borderRadius: 13 },
  red: { width: 8, height: 8, borderRadius: 4 },
  matSw: { width: 52, height: 32, borderRadius: 16, borderWidth: 2, justifyContent: 'center' },
  matKnob: { width: 16, height: 16, borderRadius: 8, marginLeft: 6 },
  matKnobOn: { width: 24, height: 24, borderRadius: 12, marginLeft: 22, alignItems: 'center', justifyContent: 'center' },
  sleepPill: { height: 32, paddingLeft: 12, paddingRight: 10, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 6 },
  sleepMenu: { position: 'absolute', right: 10, bottom: 120, width: 170, padding: 6, borderRadius: 20 },
  outChip: { height: 38, paddingLeft: 10, paddingRight: 12, borderRadius: 19, flexDirection: 'row', alignItems: 'center', gap: 6 },
  sleepRow: { height: 38, paddingHorizontal: 12, borderRadius: 13, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
});

// Dark see-through glass for the tiles: one static blur per tile (never animated) plus a light edge
function DarkGlass({ radius }: { radius: number }) {
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: 'hidden' }]}>
      {/* flat="panel": in Dot and Material there is no blur, and the default dim layer left the tiles see-through, so the
          player behind showed through the text (12/12) */}
      <BlurView flat="panel" intensity={40} tint="dark" style={StyleSheet.absoluteFill} />
      <View style={[StyleSheet.absoluteFill, { borderRadius: radius, backgroundColor: 'rgba(255,255,255,0.08)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.28)' }]} />
    </View>
  );
}

// Where the sound goes (iPhone only, react-airplay 2.0.1, MIT): the chip names the current output ("AirPods",
// "Living room") and opens the phone's own picker. An app can't send sound to two Bluetooth devices itself; the
// picker offers iOS's Share Audio and several AirPlay speakers. Hidden on Android and on builds made before the
// library was added (its native part is missing there).
const hasAirplay = Platform.OS === 'ios' && !!TurboModuleRegistry.get('NativeAirplay');
type Airplay = typeof import('react-airplay');
type Route = ReturnType<Airplay['getAvAudioSessionRoutes']>[number];
const airplay = (): Airplay | null => {
  if (!hasAirplay) return null;
  try {
    return require('react-airplay') as Airplay;
  } catch {
    return null;
  }
};

function OutputChip({ fg }: { fg: string }) {
  const t = useT();
  const ap = airplay();
  const [routes, setRoutes] = useState<Route[]>(() => (ap ? ap.getAvAudioSessionRoutes() : []));
  useEffect(() => (ap ? ap.onAvAudioSessionRoutesChanged(setRoutes) : undefined), []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ap) return null;
  const phone = (r: Route) => /BuiltIn/i.test(String(r.portType));
  const names = Array.from(new Set(routes.map((r) => (phone(r) ? t('am.phone') : r.portName)))).filter(Boolean);
  const name = names.join(' + ') || t('am.phone');
  const pop = popMode.on;
  return (
    <Tap
      kind="button"
      radius={19}
      haptic="select"
      onPress={() => ap.showRoutePicker({ prioritizesVideoDevices: false })}
      accessibilityLabel={`${t('am.output')}: ${name}`}
      style={[
        styles.outChip,
        pop
          ? { backgroundColor: '#FFFFFF', borderWidth: 2, borderColor: popMode.ink }
          : skinMode.id === 'dot'
            ? { backgroundColor: skinMode.look.dn, boxShadow: skinMode.look.dnShadow }
            : skinMode.id === 'material'
              ? { backgroundColor: skinMode.look.tonal, borderRadius: 10 }
              : { backgroundColor: 'rgba(255,255,255,0.14)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.3)' },
      ]}
    >
      <Ionicons name="tv-outline" size={15} color={fg} />
      <Text numberOfLines={1} style={{ color: fg, fontSize: 12.5, fontWeight: '700', maxWidth: 110 }}>{name}</Text>
    </Tap>
  );
}
