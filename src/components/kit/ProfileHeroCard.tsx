// The profile card (Library and someone's profile, redesign 07/12): the cover photo fills the whole card and darkens
// towards the bottom; on it the round avatar (green dot when the person is listening right now), Name #tag, the
// "Listening now" line, one small line of extra info, and (other people's profiles) a row of buttons.
// 09/12 (Tyson's sketch): a notch is cut out of the bottom-right corner, like the Feed post's, and followers / following
// sit in it on a glass pill — on the page, not on the photo. Edit profile, My QR and Share left the card (avatar tap /
// Settings, and Home's side panel). Pop keeps the whole rectangle (its outline and hard shadow cannot follow a notch)
// and shows the two numbers in a box inside the card.
import { usePerfFlags } from '../../debug/perfFlags';
import { FrostFill } from './FrostFill';
import { CookieAvatar } from './Cookie';
import { skinMode } from '../../theme/skin';
import React, { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Text } from '../T';
import RNMaskedView from '@react-native-masked-view/masked-view';
import Svg, { Path } from 'react-native-svg';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { Tap } from '../Tap';
import { GlassFill, glassShadow } from '../Glass';
import { popMode } from '../../theme/pop';
import { useTheme } from '../../theme/ThemeProvider';
import { onImagePill, onImageText } from './pill';
import { notchPath } from './notch';

type Icon = keyof typeof Ionicons.glyphMap;
const MaskView = RNMaskedView as unknown as React.ComponentType<{ style?: object; maskElement: React.ReactElement; children?: React.ReactNode }>;
const CUT_W = 196; // the notch: this wide, cut from the bottom-right corner
const NR = 22; // its corners
const RO = 32; // the card's own corners
export type ProfileStat = { value: string; label: string };
export type ProfileRound = { icon: Icon; label: string; onPress: () => void };

export function ProfileHeroCard({
  cover, wall, avatar, avatarColor, name, tag, status, online, sub, stats, main, rounds, onAvatar, onCover, frame, compact, bare,
}: {
  // compact (Library sideways, 10/12): no tall cover strip on top and no notch; followers / following become one line
  // under the name, and the card frame's ornaments are left out (the avatar frame stays). The card fits a short screen
  compact?: boolean;
  bare?: boolean; // Seas: no card behind the profile, the theme background shows through; text in the theme's colour
  sub?: string; // one small line under the name ("31.3 hours this month")
  frame?: null; // Seas: profile frames are gone
  cover?: string;
  wall: string;
  avatar?: string;
  avatarColor: string;
  name: string;
  tag?: string;
  status?: string; // "Listening now · Ditto — NewJeans"
  online?: boolean;
  stats: ProfileStat[]; // followers, following: in the notch
  main?: { label: string; icon?: Icon; on?: boolean; onPress: () => void };
  rounds: ProfileRound[];
  onAvatar?: () => void;
  onCover?: () => void;
}) {
  const { theme } = useTheme();
  const pop = popMode.on;
  const ink = popMode.ink;
  const { accent, onAccent, text, textSecondary } = theme.colors;
  const premium = false;
  const fg = bare ? text : '#FFFFFF';
  const cardFrame = false;
  const coverLeft = false;
  const [box, setBox] = useState({ w: 0, h: 0 });
  const perf = usePerfFlags();
  const notch = !pop && !compact && perf.heroMask && stats.length > 0; // Seas: no followers, so no notch either. // Lab fps hunt: off = plain rounded card, no mask
  const ak = 0;
  const cutW = CUT_W;
  const nr = NR;
  const cut = 60;
  const hasBtns = !!main || rounds.length > 0;
  const shown = box.w > 0 && box.h > 0;
  const avatarEl = skinMode.id === 'material' ? (
    <View style={{ width: 96, height: 96 }}>
      <CookieAvatar size={96} uri={avatar} color={avatarColor} initial={name.slice(0, 1).toUpperCase()} />
      {online && <View style={[styles.dot, { borderColor: '#FFFFFF' }]} />}
    </View>
  ) : (
    <View style={[styles.avatar, { backgroundColor: avatarColor }, frame ? { borderWidth: 0 } : pop ? { borderWidth: 2.5, borderColor: ink } : { borderWidth: 3, borderColor: 'rgba(255,255,255,0.9)' }]}>
      <View style={[StyleSheet.absoluteFill, { borderRadius: 48, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }]}>
        {avatar ? <Image source={{ uri: avatar }} resizeMode="cover" style={StyleSheet.absoluteFill} /> : <Text style={{ color: '#FFFFFF', fontSize: 36, fontWeight: '800' }}>{name.slice(0, 1).toUpperCase()}</Text>}
      </View>
      {online && <View style={[styles.dot, { borderColor: pop ? ink : '#FFFFFF' }]} />}
    </View>
  );
  return (
    <View
      onLayout={(e) => { const { width: w, height: h } = e.nativeEvent.layout; if (Math.abs(w - box.w) > 0.5 || Math.abs(h - box.h) > 0.5) setBox({ w, h }); }}
      // with the notch the card has no fill or shadow of its own: both would fill the notch (a box-shadow is a plain rectangle)
      style={[styles.card, pop && !bare ? { backgroundColor: wall, borderWidth: 2.5, borderColor: ink, boxShadow: `4px 4px 0px ${ink}` } : null]}
    >
      {!bare && (() => {
        const face = (
          <View style={[StyleSheet.absoluteFill, { borderRadius: pop ? 29.5 : RO, overflow: 'hidden', backgroundColor: wall }]}>
            {!!cover && <Image source={{ uri: cover }} resizeMode="cover" style={StyleSheet.absoluteFill} />}
            <LinearGradient colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.18)', 'rgba(0,0,0,0.62)']} locations={[0, 0.4, 1]} style={StyleSheet.absoluteFill} />
          </View>
        );
        if (!notch) return face;
        if (!shown) return null; // one frame, until the card knows its size
        return (
          <MaskView style={StyleSheet.absoluteFill} maskElement={<Svg width={box.w} height={box.h}><Path d={notchPath(box.w, box.h, RO, { cutW, cut, nr })} fill="#000" /></Svg>}>
            {face}
          </MaskView>
        );
      })()}
      <View style={{ height: compact || bare ? 12 : 110 }}>
        {onCover && (
          <Tap kind="button" radius={18} onPress={onCover} hitSlop={8} accessibilityLabel="Cover" style={[styles.coverBtn, onImagePill(), coverLeft && { right: undefined, left: 12 }]}>
            <Ionicons name="camera-outline" size={17} color={onImageText()} />
          </Tap>
        )}
      </View>
      <View style={[styles.body, notch ? { paddingBottom: cut + (hasBtns ? 14 : 8) + (ak ? 26 : 0) } : cardFrame && { paddingBottom: 40 }]}>
        {onAvatar ? (
          <Tap kind="button" radius={48} onPress={onAvatar} accessibilityLabel={name}>
            {avatarEl}
          </Tap>
        ) : (
          avatarEl
        )}
        <Text numberOfLines={1} style={[styles.name, { color: fg }, premium && { marginTop: 34 }]}>
          {name}
          {!!tag && <Text style={{ opacity: 0.45, fontWeight: '600' }}>{` #${tag}`}</Text>}
        </Text>
        {!!status && (
          <View style={styles.status}>
            <Ionicons name="stats-chart" size={11} color={fg} />
            <Text numberOfLines={1} style={{ color: fg, fontSize: 13, flexShrink: 1 }}>{status}</Text>
          </View>
        )}
        {!!sub && <Text numberOfLines={1} style={{ color: bare ? textSecondary : fg, fontSize: 13, opacity: bare ? 1 : 0.75, marginTop: 4 }}>{sub}</Text>}
        {compact && !pop && stats.length > 0 && (
          <Text numberOfLines={1} style={{ color: '#FFFFFF', fontSize: 13, opacity: 0.85, marginTop: 6 }}>
            {stats.map((x) => `${x.value} ${x.label}`).join('  ·  ')}
          </Text>
        )}
        {!notch && (pop || !compact) && stats.length > 0 && (
          <View style={[styles.stats, { backgroundColor: '#FFFFFF', borderWidth: 2, borderColor: ink }]}>
            {stats.map((s) => (
              <View key={s.label} style={{ flex: 1, alignItems: 'center', gap: 2 }}>
                <Text style={{ color: ink, fontSize: 20, fontWeight: '800', letterSpacing: -0.4 }}>{s.value}</Text>
                <Text numberOfLines={1} style={{ color: ink, fontSize: 11.5, opacity: 0.65 }}>{s.label}</Text>
              </View>
            ))}
          </View>
        )}
        {hasBtns && (
        <View style={[styles.btns, cardFrame && { marginHorizontal: 22 }]}>
          {main && (
          <Tap
            kind="button"
            radius={25}
            haptic="light"
            onPress={main.onPress}
            style={[
              styles.main,
              main.on
                ? pop ? { backgroundColor: '#FFFFFF', borderWidth: 2.5, borderColor: ink } : { backgroundColor: 'rgba(255,255,255,0.16)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.4)' }
                : pop ? { backgroundColor: accent, borderWidth: 2.5, borderColor: ink } : { backgroundColor: '#FFFFFF' },
            ]}
          >
            {main.icon && <Ionicons name={main.icon} size={17} color={main.on ? (pop ? ink : '#FFFFFF') : pop ? onAccent : '#111111'} />}
            <Text style={{ color: main.on ? (pop ? ink : '#FFFFFF') : pop ? onAccent : '#111111', fontSize: 15.5, fontWeight: '700' }}>{main.label}</Text>
          </Tap>
          )}
          {rounds.map((r) => (
            <Tap key={r.label} kind="button" radius={25} shadow="fill" onPress={r.onPress} accessibilityLabel={r.label} style={[styles.round, pop && { backgroundColor: '#FFFFFF', borderWidth: 2.5, borderColor: ink }]}>
              {(p) => (
                <>
                  {!pop && <FrostFill radius={25} dark wash={0.2} />}
                  <Ionicons name={r.icon} size={20} color={pop ? ink : '#FFFFFF'} />
                </>
              )}
            </Tap>
          ))}
        </View>
        )}
      </View>
      {/* in the notch, on the page itself: followers and following on a glass pill */}
      {notch && shown && stats.length > 0 && (
        // 11/12 (Tyson): no glass pill any more — the two numbers sit straight on the page in the notch
        <View style={[styles.notchPill, ak ? { height: Math.min(52, cut - 8), bottom: 0, width: cutW - 8 } : { height: 52, bottom: cut - 60 }]}>
          {stats.map((s) => (
            <View key={s.label} style={{ flex: 1, alignItems: 'center' }}>
              <Text style={{ color: text, fontSize: 17, fontWeight: '800', letterSpacing: -0.3 }}>{s.value}</Text>
              <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 11.5 }}>{s.label}</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 32, borderCurve: 'continuous' },
  coverBtn: { position: 'absolute', top: 12, right: 12, width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  body: { paddingHorizontal: 18, paddingBottom: 18, alignItems: 'center' },
  avatar: { width: 96, height: 96, borderRadius: 48, alignItems: 'center', justifyContent: 'center' },
  dot: { position: 'absolute', right: 4, bottom: 4, width: 18, height: 18, borderRadius: 9, backgroundColor: '#22C55E', borderWidth: 2.5 },
  name: { color: '#FFFFFF', fontSize: 24, fontWeight: '800', letterSpacing: -0.5, marginTop: 10, textAlign: 'center' },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4, opacity: 0.75, maxWidth: '100%' },
  stats: { flexDirection: 'row', alignSelf: 'stretch', marginTop: 16, paddingVertical: 12, paddingHorizontal: 4, borderRadius: 20 },
  notchPill: { position: 'absolute', right: 0, width: CUT_W - 8, borderRadius: 26, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6 },
  btns: { flexDirection: 'row', gap: 10, alignSelf: 'stretch', marginTop: 14 },
  main: { flex: 1, height: 50, borderRadius: 25, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  round: { width: 50, height: 50, borderRadius: 25, alignItems: 'center', justifyContent: 'center' },
});
