import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '../components/T';
import { LinearGradient } from 'expo-linear-gradient';
import { GlassFill, hasLiquidGlass, liquidGlassModule as LG, type GlassMaterial } from '../components/Glass';

// GLASS LAB (beta debug only): for every glass material, the dock version (real iOS Liquid Glass) next to the
// self-drawn version used everywhere else in the app, on a busy background and on a black one (dark-mode check),
// plus a square and a round button. Screenshot this screen to compare them side by side.
// 05/12: 'clear' is now drawn as Glow (ColorOS 17 contour glow), 'frost' as the vivo/OPPO frosted look
const MATERIALS: { id: GlassMaterial; label: string }[] = [
  { id: 'liquid', label: 'Liquid (iOS) — left: real iOS glass, right: the look chosen for cards' },
  { id: 'ios', label: 'Like iOS' },
  { id: 'clean', label: 'Clean' },
  { id: 'crystal', label: 'Crystal' },
  { id: 'droplet', label: 'Droplet' },
  { id: 'glow', label: 'Glow' },
  { id: 'frosted', label: 'Frosted' },
  { id: 'smoky', label: 'Smoky' },
  { id: 'mist', label: 'Mist' },
  { id: 'thin', label: 'Thin' },
  { id: 'neon', label: 'Neon' },
];

function Busy() {
  // colourful stripes + text behind the glass so blur, tint and refraction are easy to see
  return (
    <View style={StyleSheet.absoluteFill}>
      <LinearGradient colors={['#ff4d6d', '#ffd166', '#06d6a0', '#118ab2', '#7b2ff7']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <Text key={i} style={[styles.busyText, { top: 4 + i * 17 }]} numberOfLines={1}>
          Seas glass lab · vinyl · smoke · lyrics · Seas glass lab · vinyl
        </Text>
      ))}
    </View>
  );
}

function Card({ material, dock, title }: { material: GlassMaterial; dock: boolean; title: string }) {
  return (
    <View style={styles.card}>
      <GlassFill radius={20} slab material={material} dock={dock} liquid={dock} />
      <Text style={styles.cardText}>{title}</Text>
    </View>
  );
}

// a 48pt icon button: square (radius 14) or round (radius 24)
function Btn({ material, round }: { material: GlassMaterial; round: boolean }) {
  const r = round ? 24 : 14;
  return (
    <View style={{ width: 48, height: 48, borderRadius: r, alignItems: 'center', justifyContent: 'center', borderCurve: 'continuous' }}>
      <GlassFill radius={r} solid={0.45} slab material={material} liquid={false} />
      <Text style={styles.cardText}>{round ? '●' : '■'}</Text>
    </View>
  );
}

// EXPERIMENT 05/12 — real iOS Liquid Glass WITHOUT its white rim (Tyson: keep the refraction, lose the white edge, like
// ColorOS 17). The rim is drawn by iOS at the glass view's own edge and cannot be turned off, so the glass view is made
// `crop` pt bigger on every side and the parent clips it back to the visible shape: the rim falls outside the clip,
// the refracting band just inside it should stay. Unknown until seen on a device: whether iOS still draws the glass
// when its parent clips it, and how much of the refraction band survives each crop.
function CroppedGlass({ crop, label, height = 64 }: { crop: number; label: string; height?: number }) {
  const r = height / 2;
  return (
    <View style={{ width: '46%', height, borderRadius: r, overflow: 'hidden', borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center' }}>
      {LG && (
        <LG.GlassView
          pointerEvents="none"
          glassEffectStyle="clear"
          colorScheme="dark"
          style={{ position: 'absolute', left: -crop, top: -crop, right: -crop, bottom: -crop, borderRadius: r + crop, overflow: 'hidden' }}
        />
      )}
      <Text style={styles.cardText}>{label}</Text>
    </View>
  );
}

function RimTest({ text, sub }: { text: string; sub: string }) {
  if (!LG) return <Text style={{ color: sub, fontSize: 12 }}>Liquid Glass rim test: needs iOS 26 (not available on this device).</Text>;
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: text, fontWeight: '700' }}>Liquid Glass, rim cropped (0 = normal dock glass)</Text>
      {[0, 3, 6, 10].map((c) => (
        <View key={c} style={[styles.sample, { height: 96 }]}>
          <Busy />
          <CroppedGlass crop={c} label={`crop ${c}`} />
          <View style={{ width: '46%', height: 64, borderRadius: 20, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: '#000' }}>
            <View style={{ position: 'absolute', left: 0, right: 0, top: 18, height: 28, backgroundColor: '#ffd166' }} />
            <CroppedGlass crop={c} label="on black" height={48} />
          </View>
        </View>
      ))}
    </View>
  );
}

export function GlassLab({ text, sub }: { text: string; sub: string }) {
  return (
    <View style={{ marginTop: 8, gap: 12 }}>
      <RimTest text={text} sub={sub} />
      <Text style={{ color: sub, fontSize: 12 }}>
        Left: dock glass ({hasLiquidGlass ? 'real Liquid Glass' : 'no Liquid Glass on this device'}). Right: glass inside pages (self-drawn). Uses the current
        "Glass blur" level from Theme Studio.
      </Text>
      {MATERIALS.map((m) => (
        <View key={m.id} style={{ gap: 6 }}>
          <Text style={{ color: text, fontWeight: '700' }}>{m.label}</Text>
          <View style={styles.sample}>
            <Busy />
            <Card material={m.id} dock title="Dock" />
            <Card material={m.id} dock={false} title="In pages" />
          </View>
          <View style={[styles.sample, { backgroundColor: '#000', height: 80 }]}>
            <Btn material={m.id} round={false} />
            <Btn material={m.id} round />
            <View style={{ width: '44%', height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' }}>
              <GlassFill radius={28} solid={0.45} slab material={m.id} liquid={false} />
              <Text style={styles.cardText}>On black</Text>
            </View>
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  sample: { height: 110, borderRadius: 20, overflow: 'hidden', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-evenly', padding: 12 },
  busyText: { position: 'absolute', left: 6, right: 6, color: '#111', fontWeight: '800', fontSize: 13, opacity: 0.55 },
  card: { width: '44%', height: 80, borderRadius: 20, alignItems: 'center', justifyContent: 'center', overflow: 'visible' },
  cardText: { color: '#fff', fontWeight: '800', fontSize: 15, textShadowColor: 'rgba(0,0,0,0.5)', textShadowRadius: 4 },
});
