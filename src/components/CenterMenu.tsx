// A small menu in the middle of the screen (09/12, Tyson's profile redesign, "like Discord"): tapping the avatar in
// Library offers Edit profile / Share profile / Scan QR here, and the "+" tiles on Edit profile offer where a picture
// comes from. The page behind blurs and dims; tap outside or a row to close. Quiet on purpose: one surface, hairlines,
// line icons in one size, sentence-case labels.
import React from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './T';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from './kit/Blur';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useTheme } from '../theme/ThemeProvider';
import { useT } from '../i18n';
import { Tap } from './Tap';

type CenterItem = { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; run: () => void; destructive?: boolean };

export function CenterMenu({ visible, title, sub, items, onClose }: { visible: boolean; title: string; sub?: string; items: CenterItem[]; onClose: () => void }) {
  const { theme } = useTheme();
  const t = useT();
  const dark = theme.colors.glassTint === 'dark';
  const text = dark ? '#F2F3F5' : '#15171B';
  const soft = dark ? 'rgba(255,255,255,0.6)' : 'rgba(0,0,0,0.55)';
  if (!visible) return null;
  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={onClose} supportedOrientations={['portrait', 'landscape-left', 'landscape-right']}>
      <View style={styles.wrap}>
        <BlurView intensity={16} tint={dark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: dark ? 'rgba(0,0,0,0.4)' : 'rgba(0,0,0,0.16)' }]} />
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={t('common.cancel')} />
        <Animated.View entering={FadeIn.duration(160)} style={[styles.card, { backgroundColor: dark ? 'rgba(44,43,52,0.96)' : 'rgba(250,250,252,0.97)', borderColor: dark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)' }]}>
          <Text numberOfLines={1} style={{ color: text, fontSize: 18, fontWeight: '700', textAlign: 'center' }}>{title}</Text>
          {!!sub && <Text numberOfLines={2} style={{ color: soft, fontSize: 13, textAlign: 'center', marginTop: 4 }}>{sub}</Text>}
          <View style={{ marginTop: 16, gap: 8 }}>
            {items.map((it) => (
              <Tap
                key={it.label}
                kind="row"
                radius={16}
                onPress={() => {
                  onClose();
                  it.run();
                }}
                accessibilityLabel={it.label}
                style={[styles.row, { backgroundColor: dark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.04)' }]}
              >
                <Ionicons name={it.icon} size={20} color={it.destructive ? '#FF6B63' : text} />
                <Text numberOfLines={1} style={{ flex: 1, color: it.destructive ? '#FF6B63' : text, fontSize: 16, fontWeight: '600' }}>{it.label}</Text>
                {!it.destructive && <Ionicons name="chevron-forward" size={16} color={soft} />}
              </Tap>
            ))}
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  card: { width: '100%', maxWidth: 340, borderRadius: 28, borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth, padding: 16, paddingTop: 20 },
  row: { height: 56, borderRadius: 16, borderCurve: 'continuous', flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16 },
});
