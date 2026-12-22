// First-run flow (11/12, Tyson approved the mocks): Welcome → Sign in → Country → Age group → Occupation.
// This file holds the shared pieces (top bar, the black button, option rows) and every step except sign-in, which
// stays in AuthScreen. Always the lilac poster look, whatever the theme; Welcome and Language are always in English
// (the language is not chosen yet).
//
// Welcome → Language (the one authored transition): the speech bubble tucks into Alex, Alex hops, winks and drops
// into the button, the button gulps, the headline fades. Everything runs on the UI thread. Reduce Motion: a plain fade.
import React, { useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import Animated, { cancelAnimation, Easing, FadeIn, FadeInDown, FadeInLeft, FadeInRight, FadeOut, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import Svg, { Circle, Ellipse, Path } from 'react-native-svg';
import { Text, TextInput } from '../../components/T';
import { useTheme } from '../../theme/ThemeProvider';
import { DISPLAY_FONT } from '../../theme/fonts';
import { deviceCountry } from '../../theme/deviceRegion';
import { useT, type StringKey } from '../../i18n';
import { COUNTRIES, countryName, getCountry } from '../../data/country';
import { AGE_GROUPS, OCCUPATIONS, saveAbout, type AgeGroup, type Occupation } from '../../data/about';
import { EASE_OUT, Hard, Headline, OB } from './kit';
import { useWelcomeScale, WelcomeFrame } from './Onboarding';

const SUB = '#1D1730';
const FLOW_STEPS = 5; // language, sign in, country, age, occupation

// ---- shared pieces ----------------------------------------------------------------------------------------------

// Back (a white square with a hard shadow), the progress dashes, Skip
export function FlowTop({ at, count = FLOW_STEPS, onBack, onSkip }: { at: number; count?: number; onBack?: () => void; onSkip?: () => void }) {
  const t = useT();
  return (
    <View style={styles.top}>
      <View style={{ width: 56 }}>
        {onBack && (
          <Pressable onPress={onBack} hitSlop={8} accessibilityRole="button" accessibilityLabel="Back">
            {({ pressed }) => (
              <Hard radius={13} offset={3} pressed={pressed} outer={{ alignSelf: 'flex-start' }} style={{ width: 40, height: 40, borderRadius: 13, backgroundColor: OB.paper, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="chevron-back" size={20} color={OB.ink} />
              </Hard>
            )}
          </Pressable>
        )}
      </View>
      <View style={{ flexDirection: 'row', gap: 6 }}>
        {Array.from({ length: count }, (_, i) => (
          <View key={i} style={[styles.dash, i <= at && { backgroundColor: OB.ink }]} />
        ))}
      </View>
      <View style={{ width: 56, alignItems: 'flex-end' }}>
        {onSkip && (
          <Pressable onPress={onSkip} hitSlop={10} accessibilityRole="button">
            <Text style={styles.skip}>{t('flow.skip')}</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

// The black button at the bottom of every step: same place and size on all of them, so it reads as one button
export function Cta({ label, onPress, disabled, busy }: { label: string; onPress: () => void; disabled?: boolean; busy?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled || busy} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [styles.cta, { opacity: disabled ? 0.45 : 1, transform: [{ scale: pressed ? 0.97 : 1 }] }]}>
      <Text numberOfLines={1} style={styles.ctaText}>{busy ? '…' : label}</Text>
    </Pressable>
  );
}

// One choice: white, lime with a hard shadow once chosen
function Opt({ title, sub, on, onPress, i = 0 }: { title: string; sub?: string; on: boolean; onPress: () => void; i?: number }) {
  const reduced = useReducedMotion();
  return (
    <Animated.View entering={reduced ? undefined : FadeInDown.duration(300).delay(Math.min(i, 5) * 40).easing(EASE_OUT)}>
      <Pressable onPress={onPress} accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={title} style={({ pressed }) => ({ transform: [{ scale: pressed ? 0.98 : 1 }], marginBottom: 9 })}>
        <Hard radius={16} offset={on ? 4 : 0} style={[styles.opt, { backgroundColor: on ? OB.acc : OB.paper }]}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={styles.optTitle}>{title}</Text>
            {!!sub && <Text numberOfLines={1} style={styles.optSub}>{sub}</Text>}
          </View>
          <View style={styles.radio}>{on && <Ionicons name="checkmark" size={17} color={OB.ink} />}</View>
        </Hard>
      </Pressable>
    </Animated.View>
  );
}

const flag = (code: string) => String.fromCodePoint(...[...code.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));

// ---- Welcome ----------------------------------------------------------------------------------------------------

export function WelcomeStep({ onNext }: { onNext: () => void }) {
  const scale = useWelcomeScale();
  const reduced = useReducedMotion();
  const BALL = Math.round(216 * scale);
  const [going, setGoing] = useState(false);

  const head = useSharedValue(1); // headline: 1 shown → 0 gone
  const bub = useSharedValue(0); // bubble: 0 out → 1 tucked into Alex
  const hop = useSharedValue(0); // Alex: translateY, pt
  const wink = useSharedValue(1); // right eye, scaleY
  const blink = useSharedValue(1); // both eyes, scaleY
  const gulpX = useSharedValue(1);
  const gulpY = useSharedValue(1);
  const label = useSharedValue(1);

  useEffect(() => {
    if (reduced) return;
    blink.value = withRepeat(withSequence(withDelay(3900, withTiming(0.1, { duration: 70 })), withDelay(60, withTiming(1, { duration: 90 }))), -1);
    return () => cancelAnimation(blink);
  }, [reduced, blink]);

  const go = () => {
    if (going) return;
    setGoing(true);
    if (reduced) {
      head.value = withTiming(0, { duration: 200 });
      setTimeout(onNext, 220);
      return;
    }
    cancelAnimation(blink);
    blink.value = 1;
    head.value = withTiming(0, { duration: 340, easing: EASE_OUT });
    bub.value = withTiming(1, { duration: 200, easing: Easing.bezier(0.5, 0, 0.9, 0.5) });
    hop.value = withDelay(140, withSequence(withTiming(-20, { duration: 135, easing: Easing.out(Easing.quad) }), withTiming(BALL + 90, { duration: 385, easing: Easing.bezier(0.55, 0, 0.9, 0.45) })));
    wink.value = withDelay(200, withSequence(withTiming(0.1, { duration: 100 }), withDelay(140, withTiming(1, { duration: 100 }))));
    label.value = withDelay(440, withTiming(0, { duration: 200 }));
    gulpX.value = withDelay(500, withSequence(withTiming(1.035, { duration: 120 }), withTiming(0.99, { duration: 120 }), withTiming(1, { duration: 100 })));
    gulpY.value = withDelay(500, withSequence(withTiming(1.2, { duration: 120 }), withTiming(0.96, { duration: 120 }), withTiming(1, { duration: 100 })));
    // the haptic lands with Alex, not when the animation ends
    setTimeout(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}), 500);
    setTimeout(onNext, 760);
  };

  const headStyle = useAnimatedStyle(() => ({ opacity: head.value, transform: [{ translateY: (head.value - 1) * 12 }] }));
  const bubStyle = useAnimatedStyle(() => ({ opacity: 1 - bub.value, transform: [{ translateY: bub.value * 22 }, { scale: 1 - 0.9 * bub.value }] }));
  const hopStyle = useAnimatedStyle(() => ({ transform: [{ translateY: hop.value }] }));
  const eyeL = useAnimatedStyle(() => ({ transform: [{ scaleY: blink.value }] }));
  const eyeR = useAnimatedStyle(() => ({ transform: [{ scaleY: blink.value * wink.value }] }));
  const ctaStyle = useAnimatedStyle(() => ({ transform: [{ scaleX: gulpX.value }, { scaleY: gulpY.value }] }));
  const labelStyle = useAnimatedStyle(() => ({ opacity: label.value }));

  const eye = { width: Math.round(17 * scale), height: Math.round(44 * scale), borderRadius: 9, backgroundColor: '#FFFFFF' };
  return (
    <WelcomeFrame>
      {/* the sticker and the two lines sit in the middle of the space between the top and Alex's bubble */}
      <Animated.View style={[{ flex: 1, alignItems: 'center', justifyContent: 'center' }, headStyle]}>
        <Hard radius={14} offset={4} outer={{ transform: [{ rotate: '-6deg' }], marginBottom: 18 }} style={{ backgroundColor: OB.acc, borderRadius: 14, borderWidth: 3, paddingHorizontal: 16, paddingTop: 5, paddingBottom: 3 }}>
          <Text allowFontScaling={false} style={{ fontFamily: DISPLAY_FONT, fontWeight: 'normal', fontSize: 34 * scale, color: OB.ink, includeFontPadding: false }}>
            Seas
          </Text>
        </Hard>
        <Headline size={58 * scale} style={{ textAlign: 'center' }}>{'Your music,\nyour way'}</Headline>
      </Animated.View>

      {/* Alex and his bubble: clipped at the button's top edge, so he drops out of sight "into" the button */}
      <View pointerEvents="none" style={{ height: BALL + 76, paddingTop: 24, alignItems: 'center', overflow: 'hidden' }}>
        <Animated.View style={[{ alignItems: 'center' }, hopStyle]}>
          <Animated.View style={[{ marginBottom: 14 }, bubStyle]}>
            <Hard radius={16} offset={3} style={{ backgroundColor: OB.paper, borderRadius: 16, paddingHorizontal: 15, paddingVertical: 9 }}>
              <Text style={{ color: OB.ink, fontSize: 15.5, fontWeight: '700' }}>Make it yours.</Text>
            </Hard>
          </Animated.View>
          <View style={{ width: BALL, height: BALL }}>
            <Svg width={BALL} height={BALL} viewBox="0 0 100 100">
              <Circle cx={50} cy={50} r={48.5} fill="#E0342A" stroke={OB.ink} strokeWidth={1.2} />
              <Path d="M50 98.5a48.5 48.5 0 0 0 46-63A55 55 0 0 1 21 89a48 48 0 0 0 29 9.500z" fill="#B92219" />
              <Ellipse cx={34} cy={26} rx={14} ry={9} fill="#FF8A7E" transform="rotate(-28 34 26)" />
              <Circle cx={50} cy={50} r={48.5} fill="none" stroke={OB.ink} strokeWidth={1.2} />
            </Svg>
            <View style={{ position: 'absolute', left: 0, right: 0, top: BALL * 0.25, flexDirection: 'row', justifyContent: 'center', gap: Math.round(30 * scale) }}>
              <Animated.View style={[eye, eyeL]} />
              <Animated.View style={[eye, eyeR]} />
            </View>
          </View>
        </Animated.View>
      </View>

      <Animated.View style={ctaStyle}>
        <Pressable onPress={go} accessibilityRole="button" accessibilityLabel="Get started" style={({ pressed }) => [styles.cta, { transform: [{ scale: pressed && !going ? 0.97 : 1 }] }]}>
          <Animated.Text style={[styles.ctaText, labelStyle]}>Get started</Animated.Text>
        </Pressable>
      </Animated.View>
    </WelcomeFrame>
  );
}

// ---- Country, age group, occupation -----------------------------------------------------------------------------

type AboutStep = 'country' | 'age' | 'job';
const fold = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// base: how many steps came before on the dashes (2 after language + sign-in, 0 when an existing user is asked alone).
// preview (admin): nothing is saved.
export function AboutFlow({ onDone, base = 2, preview }: { onDone: () => void; base?: number; preview?: boolean }) {
  const t = useT();
  const { theme } = useTheme();
  const scale = useWelcomeScale();
  const reduced = useReducedMotion();
  const count = base + 3;
  const [step, setStep] = useState<AboutStep>('country');
  const [back, setBack] = useState(false);
  const phone = useMemo(() => deviceCountry() ?? getCountry(), []);
  const [country, setCountryCode] = useState(() => (COUNTRIES.some((c) => c.code === phone) ? phone : 'US'));
  const [age, setAge] = useState<AgeGroup | null>(null);
  const [job, setJob] = useState<Occupation | null>(null);
  const [q, setQ] = useState('');

  const move = (to: AboutStep, backwards = false) => {
    setBack(backwards);
    setStep(to);
  };
  const finish = (a: AgeGroup | null, j: Occupation | null) => {
    if (!preview) saveAbout({ country, age: a, job: j, language: theme.language });
    onDone();
  };

  const list = useMemo(() => {
    const k = fold(q.trim());
    return k ? COUNTRIES.filter((c) => fold(c.name).includes(k) || c.code.toLowerCase() === k) : COUNTRIES;
  }, [q]);

  const enter = reduced ? FadeIn.duration(150) : (back ? FadeInLeft : FadeInRight).duration(300).easing(EASE_OUT);
  const exit = reduced ? undefined : FadeOut.duration(140);

  return (
    <WelcomeFrame>
      {step === 'country' && (
        <Animated.View key="country" entering={enter} exiting={exit} style={{ flex: 1 }}>
          <FlowTop at={base} count={count} />
          <Headline size={46 * scale}>{t('flow.country.title')}</Headline>
          <Text style={styles.sub}>{t('flow.country.sub')}</Text>
          <View style={styles.field}>
            <Ionicons name="search" size={18} color={OB.ink} />
            <TextInput value={q} onChangeText={setQ} placeholder={t('flow.country.search')} placeholderTextColor="rgba(17,17,17,0.45)" autoCorrect={false} autoCapitalize="none" style={styles.input} />
            {!!q && (
              <Pressable onPress={() => setQ('')} hitSlop={10} accessibilityLabel="Clear">
                <Ionicons name="close" size={18} color={OB.ink} />
              </Pressable>
            )}
          </View>
          {!q && <Opt title={`${flag(country)}  ${countryName(country)}`} sub={country === phone ? t('flow.country.detected') : undefined} on onPress={() => {}} />}
          <View style={styles.sect}>
            <Text style={styles.sectText}>{t('flow.country.all')}</Text>
            <Text style={styles.sectText}>{list.length}</Text>
          </View>
          <View style={styles.list}>
            <FlatList
              data={list}
              keyExtractor={(c) => c.code}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              initialNumToRender={12}
              getItemLayout={(_, index) => ({ length: 46, offset: 46 * index, index })}
              renderItem={({ item }) => {
                const on = item.code === country;
                return (
                  <Pressable
                    onPress={() => {
                      setCountryCode(item.code);
                      setQ('');
                      Haptics.selectionAsync().catch(() => {});
                    }}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    style={[styles.row, on && { backgroundColor: OB.acc }]}
                  >
                    <Text style={{ fontSize: 17 }}>{flag(item.code)}</Text>
                    <Text numberOfLines={1} style={styles.rowText}>{item.name}</Text>
                    {on && <Ionicons name="checkmark" size={18} color={OB.ink} />}
                  </Pressable>
                );
              }}
            />
          </View>
          <View style={{ height: 12 }} />
          <Cta label={t('auth.continue')} onPress={() => move('age')} />
        </Animated.View>
      )}

      {step === 'age' && (
        <Animated.View key="age" entering={enter} exiting={exit} style={{ flex: 1 }}>
          <FlowTop at={base + 1} count={count} onBack={() => move('country', true)} onSkip={() => { setAge(null); move('job'); }} />
          <Headline size={50 * scale}>{t('flow.age.title')}</Headline>
          <Text style={styles.sub}>{t('flow.age.sub')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {AGE_GROUPS.map((a, i) => {
              const on = age === a;
              return (
                <Animated.View key={a} entering={reduced ? undefined : FadeInDown.duration(300).delay(i * 40).easing(EASE_OUT)} style={{ width: '47.500%', flexGrow: 1 }}>
                  <Pressable onPress={() => setAge(a)} accessibilityRole="radio" accessibilityState={{ selected: on }} style={({ pressed }) => ({ transform: [{ scale: pressed ? 0.97 : 1 }] })}>
                    <Hard radius={18} offset={on ? 4 : 0} style={[styles.tile, { backgroundColor: on ? OB.acc : OB.paper }]}>
                      <Headline size={34 * scale}>{t(`flow.age.${a}` as StringKey)}</Headline>
                    </Hard>
                  </Pressable>
                </Animated.View>
              );
            })}
          </View>
          <View style={{ flex: 1 }} />
          <Cta label={t('auth.continue')} disabled={!age} onPress={() => move('job')} />
        </Animated.View>
      )}

      {step === 'job' && (
        <Animated.View key="job" entering={enter} exiting={exit} style={{ flex: 1 }}>
          <FlowTop at={base + 2} count={count} onBack={() => move('age', true)} onSkip={() => finish(age, null)} />
          <Headline size={50 * scale}>{t('flow.job.title')}</Headline>
          <Text style={styles.sub}>{t('flow.job.sub')}</Text>
          {OCCUPATIONS.map((o, i) => (
            <Opt key={o} i={i} title={t(`flow.job.${o}` as StringKey)} sub={o === 'na' ? undefined : t(`flow.job.${o}.sub` as StringKey)} on={job === o} onPress={() => setJob(o)} />
          ))}
          <View style={{ flex: 1 }} />
          <Cta label={t('flow.start')} disabled={!job} onPress={() => finish(age, job)} />
        </Animated.View>
      )}
    </WelcomeFrame>
  );
}

const styles = StyleSheet.create({
  top: { height: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 },
  dash: { width: 22, height: 7, borderRadius: 4, borderWidth: 2, borderColor: OB.ink },
  skip: { color: OB.ink, fontSize: 14, fontWeight: '700', textDecorationLine: 'underline' },
  sub: { color: SUB, fontSize: 13.5, lineHeight: 19, marginTop: 9, marginBottom: 16 },
  cta: { height: 54, borderRadius: 17, borderCurve: 'continuous', backgroundColor: OB.ink, alignItems: 'center', justifyContent: 'center' },
  ctaText: { color: '#FFFFFF', fontSize: 16.5, fontWeight: '700' },
  opt: { minHeight: 56, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 9 },
  optTitle: { color: OB.ink, fontSize: 16, fontWeight: '700' },
  optSub: { color: '#55516A', fontSize: 12.5, marginTop: 1 },
  radio: { width: 26, height: 26, borderRadius: 13, borderWidth: 2.5, borderColor: OB.ink, backgroundColor: OB.paper, alignItems: 'center', justifyContent: 'center' },
  field: { height: 50, borderRadius: 14, borderWidth: 2.5, borderColor: OB.ink, backgroundColor: OB.paper, flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 14, marginBottom: 12 },
  input: { flex: 1, color: OB.ink, fontSize: 15.5, paddingVertical: 0 },
  sect: { flexDirection: 'row', justifyContent: 'space-between', marginHorizontal: 2, marginTop: 2, marginBottom: 7 },
  sectText: { color: OB.ink, fontSize: 12.5, fontWeight: '700' },
  list: { flex: 1, minHeight: 0, borderRadius: 16, borderWidth: 2.5, borderColor: OB.ink, backgroundColor: OB.paper, overflow: 'hidden' },
  row: { height: 46, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#D9D4EA' },
  rowText: { flex: 1, color: OB.ink, fontSize: 15, fontWeight: '600' },
  tile: { height: 92, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
