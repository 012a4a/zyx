// Scan a friend's QR code (Museum / profile, redesign 07/12). The camera reads seas://u/<id>; a popup shows who it is
// with "Add friend" or "Cancel"; after Add friend (= follow; following each other makes you friends) it offers
// "Go to profile" or "Cancel".
// expo-camera is native: on a build made before it was added, the module is missing, so this file only loads the
// camera when the native part exists and otherwise never registers the Scan button (QrSheet hides it).
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Image, Linking, Modal, StyleSheet, View } from 'react-native';
import { Text } from './T';
import { Ionicons } from '@expo/vector-icons';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { useT } from '../i18n';
import { useTheme } from '../theme/ThemeProvider';
import { popMode } from '../theme/pop';
import { useNav } from '../nav/Nav';
import { currentAccount } from '../data/auth';
import { getProfileCard, NeedAccount, ProfileCard, setFollow } from '../data/community';
import { setQrScanner } from './QrSheet';
import { Tap } from './Tap';

const hasCamera = !!requireOptionalNativeModule('ExpoCamera');
type Cam = typeof import('expo-camera');
const cam = (): Cam | null => {
  if (!hasCamera) return null;
  try {
    return require('expo-camera') as Cam;
  } catch {
    return null;
  }
};

let open = false;
const subs = new Set<() => void>();
const set = (v: boolean) => {
  open = v;
  subs.forEach((f) => f());
};
if (hasCamera) setQrScanner(() => set(true));
const useOpen = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => open);

export function QrScannerHost() {
  const shown = useOpen();
  if (!hasCamera) return null;
  return (
    <Modal visible={shown} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => set(false)}>
      {shown && <Scanner />}
    </Modal>
  );
}

function Scanner() {
  const t = useT();
  const { theme } = useTheme();
  const { push } = useNav();
  const C = cam()!;
  const [perm, ask] = C.useCameraPermissions();
  const [found, setFound] = useState<ProfileCard | null>(null);
  const [state, setState] = useState<'scan' | 'loading' | 'ask' | 'added' | 'error'>('scan');
  const busy = useRef(false);
  useEffect(() => {
    if (perm && !perm.granted && perm.canAskAgain) ask();
  }, [perm]); // eslint-disable-line react-hooks/exhaustive-deps

  const onCode = async (data: string) => {
    if (busy.current) return;
    const m = data.match(/^(?:seas|zyx):\/\/u\/([0-9a-f-]{36})/i);
    if (!m) return;
    busy.current = true;
    setState('loading');
    try {
      const card = await getProfileCard(m[1]);
      if (!card) throw new Error('missing');
      setFound(card);
      setState(card.id === currentAccount()?.id || card.isFollowing ? 'added' : 'ask');
    } catch {
      setState('error');
    }
  };
  const again = () => {
    busy.current = false;
    setFound(null);
    setState('scan');
  };
  const add = async () => {
    if (!found) return;
    setState('loading');
    try {
      await setFollow(found.id, true);
      setState('added');
    } catch (e) {
      setState('error');
      if (e instanceof NeedAccount) setFound(null);
    }
  };
  const pop = popMode.on;
  const ink = popMode.ink;
  const { text, textSecondary, accent, onAccent, surface } = theme.colors;
  const btn = (label: string, onPress: () => void, primary?: boolean) => (
    <Tap kind="button" radius={23} onPress={onPress} style={[styles.btn, primary ? { backgroundColor: accent } : { backgroundColor: theme.colors.bg }, pop && { borderWidth: 2.5, borderColor: ink }]}>
      <Text style={{ color: primary ? onAccent : text, fontSize: 15, fontWeight: '700' }}>{label}</Text>
    </Tap>
  );
  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      {perm?.granted ? (
        <C.CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={state === 'scan' ? (r) => onCode(r.data) : undefined} />
      ) : (
        // 11/12: the button is flex:1 for the two-button rows below; alone in this column it grew to the full height.
        // It now sits in a row of its own, and the scan frame only shows once the camera is on.
        <View style={styles.center}>
          <Ionicons name="camera-outline" size={40} color="#fff" style={{ opacity: 0.85 }} />
          <Text style={{ color: '#fff', fontSize: 15, textAlign: 'center', marginTop: 14, marginBottom: 20 }}>{t('qr.needCamera')}</Text>
          {/* refused before: iOS will not ask again, so the button opens the app's page in Settings */}
          <View style={{ flexDirection: 'row', width: 220 }}>{btn(t('qr.allow'), () => (perm && !perm.canAskAgain ? void Linking.openSettings() : void ask()), true)}</View>
        </View>
      )}
      {perm?.granted && (
        <View pointerEvents="none" style={styles.frameWrap}>
          <View style={styles.frame} />
          <Text style={{ color: '#fff', fontSize: 14, marginTop: 18, opacity: 0.85 }}>{t('qr.point')}</Text>
        </View>
      )}
      <Tap kind="button" radius={22} onPress={() => set(false)} accessibilityLabel={t('common.close')} style={styles.close}>
        <Ionicons name="close" size={22} color="#fff" />
      </Tap>
      {state !== 'scan' && (
        <View style={styles.sheetWrap}>
          <View style={[styles.sheet, { backgroundColor: surface }, pop && { borderWidth: 2.5, borderColor: ink }]}>
            {state === 'loading' && <ActivityIndicator color={text} style={{ marginVertical: 30 }} />}
            {state === 'error' && (
              <>
                <Text style={{ color: text, fontSize: 15, textAlign: 'center', marginVertical: 16 }}>{t(found === null && !currentAccount() ? 'community.needAccount' : 'qr.failed')}</Text>
                <View style={styles.row}>{btn(t('qr.again'), again, true)}</View>
              </>
            )}
            {(state === 'ask' || state === 'added') && found && (
              <>
                <View style={[styles.avatar, { backgroundColor: found.color }]}>
                  {found.avatar ? <Image source={{ uri: found.avatar }} style={StyleSheet.absoluteFill} /> : <Text style={{ color: '#fff', fontSize: 26, fontWeight: '800' }}>{found.name.slice(0, 1).toUpperCase()}</Text>}
                </View>
                <Text numberOfLines={1} style={{ color: text, fontSize: 20, fontWeight: '800', marginTop: 10 }}>
                  {found.name}
                  <Text style={{ color: textSecondary, fontWeight: '600' }}>{found.tag ? ` #${found.tag}` : ''}</Text>
                </Text>
                {state === 'added' && found.id !== currentAccount()?.id && <Text style={{ color: textSecondary, fontSize: 13, marginTop: 4 }}>{t('qr.added')}</Text>}
                <View style={styles.row}>
                  {state === 'ask' ? (
                    <>
                      {btn(t('common.cancel'), again)}
                      {btn(t('qr.addFriend'), add, true)}
                    </>
                  ) : (
                    <>
                      {btn(t('common.cancel'), again)}
                      {btn(t('qr.goProfile'), () => {
                        set(false);
                        push({ type: 'user', id: found.id });
                      }, true)}
                    </>
                  )}
                </View>
              </>
            )}
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 30 },
  frameWrap: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  frame: { width: 240, height: 240, borderRadius: 32, borderWidth: 3, borderColor: 'rgba(255,255,255,0.85)' },
  close: { position: 'absolute', top: 58, right: 16, width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' },
  sheetWrap: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, justifyContent: 'flex-end', padding: 16, paddingBottom: 40 },
  sheet: { borderRadius: 28, padding: 20, alignItems: 'center' },
  avatar: { width: 72, height: 72, borderRadius: 36, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', gap: 10, marginTop: 16, alignSelf: 'stretch' },
  btn: { flex: 1, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
});
