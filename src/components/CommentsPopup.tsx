import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, ScrollViewInstance, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './T';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from './kit/Blur';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { useTheme } from '../theme/ThemeProvider';
import { useT } from '../i18n';
import { useScreenSize } from './ScreenSize';
import { addComment, Comment, deleteComment, emitPostPatch, fetchComments } from '../data/community';
import { currentAccount } from '../data/auth';
import { Post, timeAgo } from '../data/social';
import { useProfile } from '../data/profile';
import { popMode, POP_ACCENTS } from '../theme/pop';
import { SquareBox } from './TicketPost';
import { Tap } from './Tap';

import { EASE_OUT as EASE } from '../theme/motion';

// Comments as a popup: the post is lifted over a blurred, dimmed screen, the comments sit under it and the input is
// pinned at the bottom. Tapping anywhere outside the post, the comments and the input closes it. While the keyboard
// is up the post shrinks to one line so the comments stay in view.
// `card` is the post itself (a PostCard in popup mode), drawn by the caller so likes etc. keep working here.
export function CommentsPopup({ post, postMine, card, onClose, onOpenUser }: {
  post: Post;
  postMine: boolean;
  card: React.ReactNode;
  onClose: () => void;
  onOpenUser?: (id: string) => void;
}) {
  const { theme } = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const { width } = useScreenSize();
  const reduced = useReducedMotion();
  const me = currentAccount();
  const profile = useProfile();
  const { text, textSecondary, accent, onAccent } = theme.colors;
  const pop = popMode.on;
  const [list, setList] = useState<Comment[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [kb, setKb] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const toEnd = useRef(false);

  const load = () => {
    setFailed(false);
    fetchComments(post.id)
      .then((l) => {
        setList(l);
        emitPostPatch({ id: post.id, comments: l.length });
      })
      .catch(() => setFailed(true));
  };
  useEffect(load, [post.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const showEv = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEv = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const a = Keyboard.addListener(showEv, () => setKb(true));
    const b = Keyboard.addListener(hideEv, () => setKb(false));
    return () => {
      a.remove();
      b.remove();
    };
  }, []);

  // Open: fade in and lift slightly. Close: fade out, then unmount
  const show = useSharedValue(0);
  useEffect(() => {
    show.set(withTiming(1, { duration: reduced ? 120 : 200, easing: EASE }));
  }, [show, reduced]);
  const closing = useRef(false);
  const close = () => {
    if (closing.current) return;
    closing.current = true;
    Keyboard.dismiss();
    show.set(withTiming(0, { duration: 150, easing: EASE }));
    setTimeout(onClose, 150);
  };
  const dimStyle = useAnimatedStyle(() => ({ opacity: show.get() }));
  const bodyStyle = useAnimatedStyle(() =>
    reduced ? { opacity: show.get() } : { opacity: show.get(), transform: [{ translateY: (1 - show.get()) * 10 }, { scale: 0.95 + 0.05 * show.get() }] },
  );

  const send = async () => {
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      await addComment(post.id, body);
      setDraft('');
      toEnd.current = true;
      load();
    } catch {
      setFailed(true);
    } finally {
      setSending(false);
    }
  };
  const remove = async (c: Comment) => {
    setList((l) => (l ? l.filter((x) => x.id !== c.id) : l));
    try {
      await deleteComment(c.id);
    } finally {
      load();
    }
  };

  const colW = Math.min(width - 24, 620);
  const author = post.author ?? { name: profile.name, tag: profile.tag };
  const edge = pop ? { borderWidth: Math.min(popMode.line, 2.5), borderColor: popMode.ink } : { borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.3)' };
  const bubbleFill = pop ? popMode.fill : `rgba(${theme.colors.glassRgb},0.78)`;
  const dark = theme.colors.statusBar === 'light-content';

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={close} supportedOrientations={['portrait', 'landscape', 'landscape-left', 'landscape-right']}>
      <View style={{ flex: 1 }}>
        {/* Blur and dim. iPhone: real blur. Android: a dim layer only (live blur is heavy there) */}
        <Animated.View style={[StyleSheet.absoluteFill, dimStyle]}>
          {Platform.OS === 'ios' && <BlurView intensity={30} tint={dark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />}
          <View style={[StyleSheet.absoluteFill, { backgroundColor: Platform.OS === 'ios' ? 'rgba(10,8,24,0.42)' : 'rgba(10,8,24,0.62)' }]} />
          <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel={t('community.tapOutside')} />
        </Animated.View>

        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }} pointerEvents="box-none">
          <Animated.View style={[{ flex: 1 }, bodyStyle]} pointerEvents="box-none">
            <ScrollView
              ref={scroll}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ flexGrow: 1, paddingTop: insets.top + 8 }}
              onContentSizeChange={() => {
                if (toEnd.current) {
                  toEnd.current = false;
                  scroll.current?.scrollToEnd({ animated: true });
                }
              }}
            >
              <Tap kind="button" radius={12} onPress={close} style={{ paddingVertical: 10 }}>
                <Text style={{ color: '#fff', textAlign: 'center', fontSize: 13, fontWeight: '700', opacity: 0.9 }}>{t('community.tapOutside')}</Text>
              </Tap>
              <View style={{ width: colW, alignSelf: 'center' }}>
                {kb ? (
                  // Keyboard up: the post as one line. Tap it to put the keyboard away and see the whole post again
                  <Pressable onPress={Keyboard.dismiss} style={[styles.compact, edge, { backgroundColor: bubbleFill }]}>
                    <Text numberOfLines={1} style={{ flex: 1, color: text, fontSize: 14 }}>
                      <Text style={{ fontWeight: '800' }}>{author.name}</Text>
                      {post.text ? `  ${post.text}` : post.attach ? `  ${post.attach.title}` : ''}
                    </Text>
                    <Ionicons name="chevron-down" size={16} color={textSecondary} />
                  </Pressable>
                ) : (
                  card
                )}

                {list === null && !failed ? (
                  <ActivityIndicator color="#fff" style={{ marginVertical: 24 }} />
                ) : failed && !list ? (
                  <Tap kind="button" radius={16} onPress={load} style={[styles.note, edge, { backgroundColor: bubbleFill }]}>
                    <Text style={{ color: text, textAlign: 'center' }}>{t('community.loadFailed')}</Text>
                  </Tap>
                ) : list && list.length === 0 ? (
                  <View style={[styles.note, edge, { backgroundColor: bubbleFill }]}>
                    <Text style={{ color: textSecondary, textAlign: 'center' }}>{t('community.noComments')}</Text>
                  </View>
                ) : (
                  (list ?? []).map((c) => {
                    const canDelete = !!me && (c.userId === me.id || postMine);
                    return (
                      <View key={c.id} style={styles.row}>
                        <Tap kind="button" radius={16} onPress={() => c.userId !== me?.id && onOpenUser?.(c.userId)} style={[styles.avatar, { backgroundColor: c.author.color }, pop && { borderWidth: 2, borderColor: popMode.ink }]}>
                          {c.author.avatar ? (
                            <Image source={{ uri: c.author.avatar }} style={StyleSheet.absoluteFill} />
                          ) : (
                            <Text style={{ color: '#fff', fontWeight: '800' }}>{c.author.name.slice(0, 1).toUpperCase()}</Text>
                          )}
                        </Tap>
                        <View style={[styles.bubble, edge, { backgroundColor: bubbleFill }]}>
                          <View style={{ flex: 1 }}>
                            <Text numberOfLines={1} style={{ color: text, fontWeight: '800', fontSize: 14 }}>
                              {c.author.name}
                              <Text style={{ color: textSecondary, fontWeight: '500' }}>{c.author.tag ? ` #${c.author.tag}` : ''} · {timeAgo(c.createdAt, theme.language)}</Text>
                            </Text>
                            <Text style={{ color: text, fontSize: 15, lineHeight: 20, marginTop: 2 }}>{c.text}</Text>
                          </View>
                          {canDelete && (
                            <Tap kind="button" radius={12} onPress={() => remove(c)} hitSlop={10} style={{ paddingTop: 2 }}>
                              <Ionicons name="trash-outline" size={17} color={textSecondary} />
                            </Tap>
                          )}
                        </View>
                      </View>
                    );
                  })
                )}
              </View>
              {/* Empty space under the comments also closes */}
              <Pressable onPress={close} style={{ flexGrow: 1, minHeight: 60 }} />
            </ScrollView>

            <View style={{ width: colW, alignSelf: 'center', paddingTop: 8, paddingBottom: kb ? 10 : Math.max(12, insets.bottom) }}>
              {me ? (
                <View style={styles.inputRow}>
                  <TextInput
                    value={draft}
                    onChangeText={setDraft}
                    placeholder={t('community.writeComment')}
                    placeholderTextColor={textSecondary}
                    maxLength={500}
                    multiline
                    style={[styles.input, edge, { color: text, backgroundColor: bubbleFill }]}
                  />
                  <View>
                    <SquareBox fill={pop ? POP_ACCENTS.lime : accent} onPress={send} disabled={!draft.trim() || sending} label={t('social.publish')}>
                      {sending ? <ActivityIndicator color={pop ? popMode.ink : onAccent} size="small" /> : <Ionicons name="arrow-up" size={20} color={pop ? popMode.ink : onAccent} />}
                    </SquareBox>
                  </View>
                </View>
              ) : (
                <View style={[styles.note, edge, { backgroundColor: bubbleFill, marginTop: 0 }]}>
                  <Text style={{ color: textSecondary, textAlign: 'center' }}>{t('community.needAccount')}</Text>
                </View>
              )}
            </View>
          </Animated.View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  compact: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 14, borderCurve: 'circular', paddingHorizontal: 12, paddingVertical: 10, marginBottom: 12 },
  row: { flexDirection: 'row', gap: 8, marginBottom: 10, alignItems: 'flex-start' },
  avatar: { width: 32, height: 32, borderRadius: 16, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  bubble: { flex: 1, flexDirection: 'row', gap: 8, borderRadius: 16, borderCurve: 'circular', paddingHorizontal: 12, paddingVertical: 8 },
  note: { borderRadius: 16, borderCurve: 'circular', padding: 16, marginTop: 4 },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 10 },
  input: { flex: 1, minHeight: 44, maxHeight: 110, borderRadius: 14, borderCurve: 'circular', paddingHorizontal: 14, paddingTop: 12, paddingBottom: 12, fontSize: 15 },
});
