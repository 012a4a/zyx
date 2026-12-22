// My QR code (Museum / profile card, redesign 07/12): a card with my avatar, Name #tag and a QR code of my profile
// link (seas://u/<id>). Another phone scans it with "Scan" (added with the camera in the next build) and gets
// "Add friend" (= follow; following each other makes you friends) and then "Go to profile".
// 10/12 (Tyson): the popup is the place to share now — under the code sits the profile link (tap it to copy) with a
// Share button beside it; the Share tile in the account panel is gone.
// 11/12 (Tyson): the friend code. Under the QR code sits "zyx/<username>" (tap to copy, Share beside it) and a field
// to enter a friend's code: it shows who that is with Add friend, as the scanner does. The QR code itself still
// holds seas://u/<id> so older builds keep scanning it.
// Drawn with react-native-qrcode-svg (MIT, on top of react-native-svg which the app already has); no native code.
import React, { useEffect, useState, useSyncExternalStore } from 'react';
import * as Clipboard from 'expo-clipboard';
import { ActivityIndicator, BackHandler, Image, KeyboardAvoidingView, Platform, Pressable, Share, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { Text, TextInput } from './T';
import QRCode from 'react-native-qrcode-svg';
import { Ionicons } from '@expo/vector-icons';
import { useT } from '../i18n';
import { useTheme } from '../theme/ThemeProvider';
import { popMode } from '../theme/pop';
import { currentAccount } from '../data/auth';
import { useProfile } from '../data/profile';
import { userLink } from '../data/shareLink';
import { findByCode, NeedAccount, setFollow, type ProfileCard } from '../data/community';
import { useNav } from '../nav/Nav';
import { Tap } from './Tap';
import { log } from '../data/applog';

let open = false;
let onScan: (() => void) | null = null;
const subs = new Set<() => void>();
const set = (v: boolean) => {
  open = v;
  subs.forEach((f) => f());
};
export const openMyQr = () => {
  log('ui', 'my QR: open');
  set(true);
};
// straight to the camera scanner (Library's avatar menu); false when this build has no camera module
export const scanQr = () => {
  if (!onScan) return false;
  onScan();
  return true;
};
// the camera scanner registers itself here once it exists in the build
export const setQrScanner = (fn: (() => void) | null) => {
  onScan = fn;
  subs.forEach((f) => f());
};
const useOpen = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => open);

// 11/12: a plain layer over the whole app, not a Modal. Opened from the account panel (itself a Modal that is still
// closing at that moment) the Modal never came up on iOS: one Modal cannot be presented while another is going away.
export function QrSheetHost() {
  const shown = useOpen();
  useEffect(() => {
    if (!shown) return;
    log('ui', 'my QR: on screen');
    const sub = BackHandler.addEventListener('hardwareBackPress', () => (set(false), true));
    return () => sub.remove();
  }, [shown]);
  if (!shown) return null;
  return (
    <Animated.View entering={FadeIn.duration(160)} exiting={FadeOut.duration(120)} style={[StyleSheet.absoluteFill, { zIndex: 1000, elevation: 1000 }]} accessibilityViewIsModal>
      <QrCard />
    </Animated.View>
  );
}

function QrCard() {
  const t = useT();
  const { theme } = useTheme();
  const { push } = useNav();
  const profile = useProfile();
  const acc = currentAccount();
  const pop = popMode.on;
  const ink = popMode.ink;
  const { text, textSecondary, accent, onAccent, surface } = theme.colors;
  const link = acc?.id ? userLink(acc.id) : '';
  const code = acc ? `zyx/${acc.username}` : '';
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(id);
  }, [copied]);
  const copy = () => {
    Clipboard.setStringAsync(code).then(() => setCopied(true)).catch(() => {});
  };

  // ---- a friend's code
  const [entry, setEntry] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<'qr.notFound' | 'qr.codeFailed' | 'community.needAccount' | null>(null);
  const [found, setFound] = useState<ProfileCard | null>(null);
  const [added, setAdded] = useState(false);
  const find = async () => {
    const v = entry.trim();
    if (!v || busy) return;
    setBusy(true);
    setNote(null);
    try {
      const card = await findByCode(v);
      if (!card) setNote('qr.notFound');
      else {
        setAdded(card.id === acc?.id || card.isFollowing);
        setFound(card);
      }
    } catch (e) {
      setNote(e instanceof NeedAccount ? 'community.needAccount' : 'qr.codeFailed');
    }
    setBusy(false);
  };
  const add = async () => {
    if (!found || busy) return;
    setBusy(true);
    try {
      await setFollow(found.id, true);
      setAdded(true);
    } catch {
      setNote('qr.codeFailed');
    }
    setBusy(false);
  };
  const back = () => {
    setFound(null);
    setNote(null);
    setEntry('');
  };

  const edge = pop && { borderWidth: 2.5, borderColor: ink };
  const well = { backgroundColor: pop ? '#FFFFFF' : theme.colors.bg };
  const wide = (label: string, onPress: () => void, primary?: boolean) => (
    <Tap kind="button" radius={23} onPress={onPress} style={[styles.wide, primary ? { backgroundColor: accent } : well, edge]}>
      <Text style={{ color: primary ? onAccent : pop ? ink : text, fontSize: 15, fontWeight: '700' }}>{label}</Text>
    </Tap>
  );
  return (
    <View style={StyleSheet.absoluteFill}>
      <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.55)' }]} onPress={() => set(false)} accessibilityLabel={t('common.close')} />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.center} pointerEvents="box-none">
        <View style={[styles.card, { backgroundColor: surface }, pop ? { borderWidth: 2.5, borderColor: ink, boxShadow: `5px 5px 0px ${ink}` } : { boxShadow: '0px 24px 60px rgba(0,0,0,0.5)' }]}>
          {found ? (
            // the person behind the code just entered
            <>
              <View style={[styles.avatar, { width: 84, height: 84, borderRadius: 42, backgroundColor: found.color }, edge]}>
                {found.avatar ? <Image source={{ uri: found.avatar }} style={StyleSheet.absoluteFill} /> : <Text style={{ color: '#fff', fontSize: 30, fontWeight: '800' }}>{found.name.slice(0, 1).toUpperCase()}</Text>}
              </View>
              <Text numberOfLines={1} style={{ color: text, fontSize: 20, fontWeight: '800', marginTop: 12 }}>
                {found.name}
                <Text style={{ color: textSecondary, fontWeight: '600' }}>{found.tag ? ` #${found.tag}` : ''}</Text>
              </Text>
              {added && found.id !== acc?.id && <Text style={{ color: textSecondary, fontSize: 13, textAlign: 'center', marginTop: 6 }}>{t('qr.added')}</Text>}
              {note && <Text style={{ color: textSecondary, fontSize: 13, textAlign: 'center', marginTop: 6 }}>{t(note)}</Text>}
              <View style={[styles.linkRow, { marginTop: 20 }]}>
                {wide(t('qr.back'), back)}
                {busy ? (
                  <View style={[styles.wide, { backgroundColor: accent }, edge]}>
                    <ActivityIndicator color={onAccent} />
                  </View>
                ) : added ? (
                  wide(t('qr.goProfile'), () => {
                    set(false);
                    push({ type: 'user', id: found.id });
                  }, true)
                ) : (
                  wide(t('qr.addFriend'), add, true)
                )}
              </View>
            </>
          ) : (
            <>
              <View style={[styles.avatar, { backgroundColor: profile.avatarColor }, edge]}>
                {profile.avatar ? <Image source={{ uri: profile.avatar }} style={StyleSheet.absoluteFill} /> : <Ionicons name="person" size={30} color="rgba(255,255,255,0.85)" />}
              </View>
              <Text numberOfLines={1} style={{ color: text, fontSize: 20, fontWeight: '800', marginTop: 10 }}>
                {profile.name}
                <Text style={{ color: textSecondary, fontWeight: '600' }}>{` #${profile.tag}`}</Text>
              </Text>
              {acc ? (
                <View style={[styles.qr, edge]}>
                  <QRCode value={link} size={188} color="#111111" backgroundColor="#FFFFFF" ecl="M" />
                </View>
              ) : (
                <Text style={{ color: textSecondary, fontSize: 14, textAlign: 'center', marginVertical: 30 }}>{t('community.needAccount')}</Text>
              )}
              {acc && <Text style={{ color: textSecondary, fontSize: 12.5, textAlign: 'center' }}>{t('qr.hint')}</Text>}
              {acc && (
                <View style={styles.linkRow}>
                  <Tap kind="button" radius={24} onPress={copy} accessibilityLabel={`${t('qr.code')}: ${code}. ${t('qr.copyHint')}`} style={[styles.link, well, edge]}>
                    <Text numberOfLines={1} ellipsizeMode="middle" style={{ flex: 1, color: pop ? ink : text, fontSize: 15, fontWeight: '700' }}>{code}</Text>
                    <Ionicons name={copied ? 'checkmark' : 'copy-outline'} size={17} color={copied ? '#34C759' : textSecondary} />
                  </Tap>
                  <Tap kind="button" radius={24} onPress={() => Share.share({ message: t('profile.shareText', { name: profile.name, link: code }) }).catch(() => {})} accessibilityLabel={t('qr.share')} style={[styles.share, { backgroundColor: accent }, edge]}>
                    <Ionicons name="share-outline" size={20} color={onAccent} />
                  </Tap>
                </View>
              )}
              {acc && (
                <View style={[styles.linkRow, { marginTop: 8 }]}>
                  <View style={[styles.link, well, edge]}>
                    <TextInput value={entry} onChangeText={(v) => (setEntry(v), setNote(null))} placeholder={t('qr.enter')} placeholderTextColor={textSecondary} autoCapitalize="none" autoCorrect={false} returnKeyType="search" onSubmitEditing={find} accessibilityLabel={t('qr.enter')} style={{ flex: 1, color: pop ? ink : text, fontSize: 15, fontWeight: '600', paddingVertical: 0 }} />
                  </View>
                  <Tap kind="button" radius={24} onPress={find} disabled={!entry.trim() || busy} accessibilityLabel={t('qr.find')} style={[styles.share, well, edge, { opacity: entry.trim() ? 1 : 0.45 }]}>
                    {busy ? <ActivityIndicator color={pop ? ink : text} /> : <Ionicons name="arrow-forward" size={20} color={pop ? ink : text} />}
                  </Tap>
                </View>
              )}
              {acc && (note || copied) && <Text style={{ color: textSecondary, fontSize: 12, textAlign: 'center', marginTop: 8 }}>{t(note ?? 'qr.copied')}</Text>}
              {onScan && (
                <View style={styles.btns}>
                  <Tap kind="button" radius={22} onPress={() => { set(false); setTimeout(() => onScan?.(), 250); }} style={[styles.btn, well, edge]}>
                    <Ionicons name="scan-outline" size={17} color={pop ? ink : text} />
                    <Text style={{ color: pop ? ink : text, fontWeight: '700', fontSize: 15 }}>{t('qr.scan')}</Text>
                  </Tap>
                </View>
              )}
            </>
          )}
        </View>
        <Tap kind="button" radius={22} onPress={() => set(false)} accessibilityLabel={t('common.close')} style={[styles.close, pop ? { backgroundColor: '#FFFFFF', borderWidth: 2.5, borderColor: ink } : { backgroundColor: 'rgba(255,255,255,0.16)' }]}>
          <Ionicons name="close" size={22} color={pop ? ink : '#FFFFFF'} />
        </Tap>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 340, borderRadius: 32, padding: 22, alignItems: 'center', borderCurve: 'continuous' },
  avatar: { width: 64, height: 64, borderRadius: 32, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  qr: { marginVertical: 14, padding: 12, borderRadius: 24, backgroundColor: '#FFFFFF' },
  linkRow: { flexDirection: 'row', gap: 8, marginTop: 16, alignSelf: 'stretch' },
  link: { flex: 1, height: 48, borderRadius: 24, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16 },
  share: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  wide: { flex: 1, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  btns: { flexDirection: 'row', gap: 10, marginTop: 12, alignSelf: 'stretch' },
  btn: { flex: 1, height: 46, borderRadius: 23, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  close: { marginTop: 18, width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
});
