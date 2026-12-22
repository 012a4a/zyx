import React, { useEffect } from 'react';
import { Linking, Modal, StyleSheet, View } from 'react-native';
import { Text } from './T';
import { Tap } from './Tap';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme/ThemeProvider';
import { useT } from '../i18n';
import { usePlayerPick } from '../player/PlayerProvider';
import { loadSavedGate, startAppGate, useAppGate } from '../data/appGate';
import { log } from '../data/applog';

// Full-screen lock shown when this build is below the minimum set in the app_gate table (see data/appGate.ts).
// It is a native Modal on purpose: the app has other Modals (action sheets, queue, comments) that are drawn in their
// own window above any normal View, so only a Modal can sit on top of them. onRequestClose swallows Android Back.
// While not locked this component renders nothing and only runs the check. It also pauses the music.
export function AppGateLock() {
  loadSavedGate(); // before the first read below, so a phone that was locked last time starts locked
  const gate = useAppGate();
  const { theme } = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const { isPlaying, pause } = usePlayerPick('isPlaying', 'pause');

  useEffect(() => startAppGate(), []);

  // Music stops while locked, and stays stopped if something (headphones, lock screen) starts it again
  useEffect(() => {
    if (!gate.locked || !isPlaying) return;
    log('ui', 'app lock: music stopped');
    pause();
  }, [gate.locked, isPlaying, pause]);

  const c = theme.colors;
  const message = gate.messageEn ?? t('gate.message');
  const url = gate.url;
  return (
    <Modal
      visible={gate.locked}
      animationType="none"
      statusBarTranslucent
      supportedOrientations={['portrait', 'landscape']}
      onRequestClose={() => {}}
    >
      <View style={[styles.root, { backgroundColor: c.bg, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]}>
        <Ionicons name="lock-closed" size={44} color={c.accentText} />
        <Text style={[styles.title, { color: c.text }]}>{t('gate.title')}</Text>
        <Text style={[styles.body, { color: c.textSecondary }]}>{message}</Text>
        {!!url && (
          <Tap
            kind="button"
            radius={24}
            shadow="self"
            onPress={() => {
              log('ui', 'app lock: tapped get the new version');
              void Linking.openURL(url).catch(() => {});
            }}
            style={[styles.button, { backgroundColor: c.accent }]}
          >
            <Text style={{ color: c.onAccent, fontWeight: '700', fontSize: 16 }}>{t('gate.button')}</Text>
          </Tap>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, gap: 14 },
  title: { fontSize: 22, fontWeight: '800', textAlign: 'center' },
  body: { fontSize: 15, lineHeight: 21, textAlign: 'center', maxWidth: 360 },
  button: { marginTop: 10, minHeight: 48, paddingHorizontal: 28, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
});
