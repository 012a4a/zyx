// Country picker (09/12): a searchable list of every country, opened from the account panel. The first row follows
// the phone's own region again.
import { useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './T';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from './kit/Blur';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme/ThemeProvider';
import { useT } from '../i18n';
import { Tap } from './Tap';
import { COUNTRIES, countryPicked, setCountry, useCountry } from '../data/country';

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function CountryPicker({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { theme } = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const current = useCountry();
  const [q, setQ] = useState('');
  const dark = theme.colors.glassTint === 'dark';
  const text = dark ? '#F2F3F5' : '#15171B';
  const soft = dark ? 'rgba(255,255,255,0.6)' : 'rgba(0,0,0,0.55)';
  const line = dark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)';
  const list = useMemo(() => {
    const k = fold(q.trim());
    return k ? COUNTRIES.filter((c) => fold(c.name).includes(k) || c.code.toLowerCase() === k) : COUNTRIES;
  }, [q]);
  if (!visible) return null;
  const choose = (code: string | null) => {
    setCountry(code);
    setQ('');
    onClose();
  };
  const auto = !countryPicked();
  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={onClose} supportedOrientations={['portrait', 'landscape-left', 'landscape-right']}>
      <View style={[styles.wrap, { paddingTop: insets.top + 40, paddingBottom: insets.bottom + 40 }]}>
        <BlurView intensity={16} tint={dark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: dark ? 'rgba(0,0,0,0.4)' : 'rgba(0,0,0,0.16)' }]} />
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={t('common.cancel')} />
        <View style={[styles.card, { backgroundColor: dark ? 'rgba(44,43,52,0.97)' : 'rgba(250,250,252,0.98)', borderColor: line }]}>
          <Text style={{ color: text, fontSize: 18, fontWeight: '700', textAlign: 'center' }}>{t('country.title')}</Text>
          <Text style={{ color: soft, fontSize: 13, textAlign: 'center', marginTop: 4 }}>{t('country.hint')}</Text>
          <View style={[styles.search, { backgroundColor: dark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.04)' }]}>
            <Ionicons name="search" size={16} color={soft} />
            <TextInput value={q} onChangeText={setQ} placeholder={t('country.search')} placeholderTextColor={soft} autoCorrect={false} style={{ flex: 1, color: text, fontSize: 15, paddingVertical: 0 }} />
          </View>
          <FlatList
            data={list}
            keyExtractor={(c) => c.code}
            keyboardShouldPersistTaps="handled"
            initialNumToRender={14}
            ListHeaderComponent={
              q.trim() ? undefined : (
                <Tap kind="row" radius={12} onPress={() => choose(null)} accessibilityState={{ selected: auto }} style={[styles.row, { borderBottomColor: line }]}>
                  <Text style={[styles.code, { color: soft }]}>—</Text>
                  <Text style={{ flex: 1, color: text, fontSize: 15, fontWeight: auto ? '700' : '500' }}>{t('country.auto')}</Text>
                  {auto && <Ionicons name="checkmark" size={18} color={theme.colors.accentText} />}
                </Tap>
              )
            }
            ListEmptyComponent={<Text style={{ color: soft, fontSize: 13, padding: 16, textAlign: 'center' }}>{t('country.none')}</Text>}
            renderItem={({ item }) => {
              const on = !auto && item.code === current;
              return (
                <Tap kind="row" radius={12} onPress={() => choose(item.code)} accessibilityState={{ selected: on }} style={[styles.row, { borderBottomColor: line }]}>
                  <Text style={[styles.code, { color: soft }]}>{item.code}</Text>
                  <Text numberOfLines={1} style={{ flex: 1, color: text, fontSize: 15, fontWeight: on ? '700' : '500' }}>{item.name}</Text>
                  {on && <Ionicons name="checkmark" size={18} color={theme.colors.accentText} />}
                </Tap>
              );
            }}
          />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
  card: { width: '100%', maxWidth: 360, flexShrink: 1, borderRadius: 28, borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth, padding: 16, paddingTop: 20, overflow: 'hidden' },
  search: { height: 44, borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, marginTop: 16, marginBottom: 8 },
  row: { height: 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  code: { width: 28, fontSize: 13, fontWeight: '700' },
});
