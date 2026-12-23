// "For you" (Home redesign, the featured card of the Serene reference): one big card per page, swiped sideways,
// dots under it. Each page: the cover fills the card, the title and a short line sit at the top, a Play button at
// the bottom. The page index only changes when a swipe settles (no work while the finger moves).
import { useState } from 'react';
import { FlatList, PixelRatio, StyleSheet, View } from 'react-native';
import { Text } from '../T';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { SmartImage } from '../Cover';
import { Tap } from '../Tap';
import { useTheme } from '../../theme/ThemeProvider';
import { popMode } from '../../theme/pop';
import { coverEdge } from './pill';

const H = 300;
const R = 28;

export type HeroPage = { key: string; title: string; line: string; thumb?: string; strip?: string[]; onPress: () => void };

export function HeroPager({ pages, playLabel, pad = 16 }: { pages: HeroPage[]; playLabel: string; pad?: number }) {
  const { theme } = useTheme();
  const [cw, setCw] = useState(0); // the column's width (phone width in portrait, the right column in landscape)
  const [at, setAt] = useState(0);
  const PW = cw + pad * 2; // one page: the column plus the side padding the row bleeds into
  const W = cw;
  const pop = popMode.on;
  const edge = coverEdge(R);
  return (
    <View style={{ minHeight: H }} onLayout={(e) => setCw(Math.round(e.nativeEvent.layout.width))}>
      {cw > 0 && <FlatList
        data={pages}
        keyExtractor={(p) => p.key}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        // room above and below for the card's shadow, which a sideways list would otherwise cut in a straight line
        style={{ marginHorizontal: -pad, marginTop: -10, marginBottom: -28 }}
        contentContainerStyle={{ paddingTop: 10, paddingBottom: 28 }}
        onMomentumScrollEnd={(e) => setAt(Math.round(e.nativeEvent.contentOffset.x / PW))}
        snapToInterval={PW}
        decelerationRate="fast"
        renderItem={({ item }) => (
          <View style={{ width: PW, paddingHorizontal: pad }}>
            <Tap kind="card" radius={R} onPress={item.onPress} accessibilityLabel={item.title} style={[{ width: W, height: H, borderCurve: 'continuous' }, edge]}>
              <View style={[StyleSheet.absoluteFill, { borderRadius: R - edge.borderWidth, overflow: 'hidden', backgroundColor: theme.colors.surface }]}>
                {item.thumb ? <SmartImage url={item.thumb} size={Math.round(W * PixelRatio.get())} style={StyleSheet.absoluteFill} /> : null}
                <LinearGradient colors={['rgba(0,0,0,0.55)', 'rgba(0,0,0,0.1)', 'rgba(0,0,0,0.55)']} locations={[0, 0.5, 1]} style={StyleSheet.absoluteFill} pointerEvents="none" />
                <View style={styles.top} pointerEvents="none">
                  <Text numberOfLines={2} style={styles.title}>{item.title}</Text>
                  <Text numberOfLines={2} style={styles.line}>{item.line}</Text>
                </View>
                {!!item.strip?.length && (
                  <View style={styles.strip} pointerEvents="none">
                    {item.strip.slice(0, 4).map((u, i) => (
                      <SmartImage key={`${u}:${i}`} url={u} size={240} style={[styles.thumb, pop && { borderWidth: 2, borderColor: popMode.ink }]} />
                    ))}
                  </View>
                )}
                <View style={[styles.play, pop ? { backgroundColor: '#FFFFFF', borderWidth: 2.5, borderColor: popMode.ink } : { backgroundColor: 'rgba(255,255,255,0.92)' }]} pointerEvents="none">
                  <Ionicons name="play" size={13} color="#111111" />
                  <Text style={styles.playText}>{playLabel}</Text>
                </View>
              </View>
            </Tap>
          </View>
        )}
      />}
      {pages.length > 1 && (
        <View style={styles.dots}>
          {pages.map((p, i) => (
            <View key={p.key} style={[styles.dot, { width: i === at ? 16 : 6, opacity: i === at ? 0.9 : 0.3, backgroundColor: theme.colors.text }]} />
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  top: { position: 'absolute', left: 20, right: 20, top: 24, alignItems: 'center' },
  title: { color: '#FFFFFF', fontSize: 24, fontWeight: '800', textAlign: 'center', letterSpacing: -0.3 },
  line: { color: 'rgba(255,255,255,0.85)', fontSize: 13, textAlign: 'center', marginTop: 6 },
  strip: { position: 'absolute', left: 12, right: 12, bottom: 58, flexDirection: 'row', gap: 8 },
  thumb: { flex: 1, height: 96, borderRadius: 16 },
  play: { position: 'absolute', alignSelf: 'center', bottom: 14, height: 34, paddingHorizontal: 18, borderRadius: 17, flexDirection: 'row', alignItems: 'center', gap: 6 },
  playText: { color: '#111111', fontSize: 13, fontWeight: '800' },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 4, marginTop: 10 },
  dot: { height: 6, borderRadius: 3 },
});
