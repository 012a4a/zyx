// A post in the Feed, Loop layout (redesign 07/12): the music cover fills a tall rounded image; on it the author
// (avatar, name, the song), the heart and "n liked" as plain text at the bottom right; at the bottom left a notch is cut out of the
// image (page colour, with rounded inner corners drawn in SVG) holding like / comment / repost / share. Under the
// image: the text, then the comments (InlineComments). A post without a cover is a glass card with the same parts.
import { skinMode } from '../../theme/skin';
import { EASE_IN_OUT as EASE_IO } from '../../theme/motion';
import { EASE_OUT as EASE } from '../../theme/motion';
import React, { useEffect, useRef, useState } from 'react';
import { Image, PixelRatio, Pressable, Share, StyleSheet, View } from 'react-native';
import { AText, Text } from '../T';
import Svg, { Path } from 'react-native-svg';
import Animated, { Easing, FadeOut, Keyframe, useAnimatedStyle, useReducedMotion, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import RNMaskedView from '@react-native-masked-view/masked-view';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useT } from '../../i18n';
import { useTheme } from '../../theme/ThemeProvider';
import { popMode } from '../../theme/pop';
import { useNav } from '../../nav/Nav';
import { currentAccount } from '../../data/auth';
import { useProfile } from '../../data/profile';
import { emitPostPatch, NeedAccount, setLike, setRepost, sharedPlaylistCover } from '../../data/community';
import { getPlaylist } from '../../data/db';
import { Post, timeAgo } from '../../data/social';
import { useActionSheet } from '../ActionSheet';
import { SmartImage } from '../Cover';
import { FrostFill } from '../kit/FrostFill';
import { Tap } from '../Tap';
import { useOpenAttachment } from '../PostCard';
import { InlineComments, InlineHandle } from './InlineComments';

// 08/12 (Tyson): each post sits in its own frame, and the cover is a third shorter (was 380)
const IMG_H = 254;
const FRAME_PAD = 10;
const FRAME_R = 26 + FRAME_PAD; // concentric with the cover's corners
const CUT_W = 176;
const CUT_H = 52;
const R = 22; // the notch's inner corner radius
// the page-coloured corner outside a circle centred at the box's top-right (fills the corner of the notch)
const CORNER = `M0 0 L0 ${R} L${R} ${R} A${R} ${R} 0 0 1 0 0 Z`;
const RO = 26; // the image's outer corner radius
// The image's outline with the notch really cut out (07/12: the notch used to be painted in the theme colour, which
// showed as a black block over a photo / colour background). Clockwise: convex corners sweep 1, the notch's inner
// corner sweeps 0. Used as a mask, so whatever is behind the post shows through the notch.
const MaskView = RNMaskedView as unknown as React.ComponentType<{ style?: object; maskElement: React.ReactElement; children?: React.ReactNode }>;
function notchPath(w: number, h: number) {
  return [
    `M0 ${RO} A${RO} ${RO} 0 0 1 ${RO} 0`,
    `H${w - RO} A${RO} ${RO} 0 0 1 ${w} ${RO}`,
    `V${h - RO} A${RO} ${RO} 0 0 1 ${w - RO} ${h}`,
    `H${CUT_W + R} A${R} ${R} 0 0 1 ${CUT_W} ${h - R}`,
    `V${h - CUT_H + R} A${R} ${R} 0 0 0 ${CUT_W - R} ${h - CUT_H}`,
    `H${R} A${R} ${R} 0 0 1 0 ${h - CUT_H - R} Z`,
  ].join(' ');
}

// Repost (Tyson's reference 07/12): two thick arrows going round a square — the top one comes up the left side,
// turns a rounded corner and runs right to a solid arrowhead; the bottom one comes down the right side, turns a
// rounded corner and runs left to a solid arrowhead. Only those two corners are rounded.
const REPOST_LINES = 'M5 13.5V9.5A3 3 0 0 1 8 6.5H16.5M19 10.5V14.5A3 3 0 0 1 16 17.5H7.5';
const REPOST_HEADS = 'M16 3L20.5 6.5L16 10ZM8 14L3.5 17.5L8 21Z';
export function RepostIcon({ size, color }: { size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d={REPOST_LINES} stroke={color} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <Path d={REPOST_HEADS} fill={color} stroke={color} strokeWidth={1} strokeLinejoin="round" />
    </Svg>
  );
}

// The other three actions drawn with the same thick stroke as the repost arrows (Tyson 07/12). The paper plane has
// no fold line down its middle.
const HEART_D = 'M12 20.3C10.6 19.4 4.4 15.4 3.2 11.2 2.2 7.8 4.3 4.6 7.5 4.6c1.9 0 3.4 1 4.5 2.6 1.1-1.6 2.6-2.6 4.5-2.6 3.2 0 5.3 3.2 4.3 6.6-1.2 4.2-7.4 8.2-8.8 9.1Z';
const BUBBLE_D = 'M12 3.8a8.2 8.2 0 0 0-7.1 12.3L3.8 20.2l4.1-1.1A8.2 8.2 0 1 0 12 3.8Z';
export const PLANE_D = 'M20.6 3.4 3.4 10.2l7.1 3.3 3.3 7.1 6.8-17.2Z';
export function BoldIcon({ d, size, color, filled }: { d: string; size: number; color: string; filled?: boolean }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d={d} stroke={color} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" fill={filled ? color : 'none'} />
    </Svg>
  );
}

// Motion for the post actions (Tyson 07/12, frequency: tens a day → short and only on the tap that caused it)
// the "n liked" number slides up a little when it changes
const COUNT_IN = new Keyframe({ 0: { opacity: 0, transform: [{ translateY: 8 }] }, 100: { opacity: 1, transform: [{ translateY: 0 }] } }).duration(180);
const DOUBLE_TAP_MS = 240;
// the big heart of a double tap: pops in from 70% (never from 0), holds, then fades (exiting)
const BURST_IN = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.7 }] },
  40: { opacity: 1, transform: [{ scale: 1.08 }] },
  70: { opacity: 1, transform: [{ scale: 1 }] },
  100: { opacity: 0, transform: [{ scale: 1 }] },
}).duration(700);

// memo (08/12 log): switching Song / Live / Feed re-rendered every post (14–40 ms each) though none had changed
export const LoopPost = React.memo(function LoopPost({ post }: { post: Post }) {
  const t = useT();
  const { theme, landscape } = useTheme();
  const sheet = useActionSheet();
  const { push } = useNav();
  const openAttach = useOpenAttachment();
  const comments = useRef<InlineHandle | null>(null);
  const { text, textSecondary, bg } = theme.colors;
  const pop = popMode.on;
  const frameFill = theme.colors.surface; // Pop: the frame's colour, so the notch reads as cut out of the cover
  const a = post.attach;
  const cover = useAttachCover(a);
  // A post saved on this phone has no author (= me): show my own name and photo, not "?"
  const me = useProfile();
  const author = post.author ?? { id: currentAccount()?.id, name: me.name, tag: me.tag, color: me.avatarColor, avatar: me.avatar };
  const mine = !post.author || post.author.id === currentAccount()?.id;
  const openUser = (_id?: string) => {}; // no profiles in Seas (offline)
  const [box, setBox] = useState({ w: 0, h: 0 });
  const reduced = useReducedMotion();
  // heart: grows to 1.25 then springs back; repost: the arrows turn half a turn; share: the plane nudges up-right
  const heartS = useSharedValue(1);
  const spin = useSharedValue(0);
  const nudge = useSharedValue(0);
  const heartStyle = useAnimatedStyle(() => ({ transform: [{ scale: heartS.get() }] }));
  const spinStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${spin.get() * 180}deg` }] }));
  const nudgeStyle = useAnimatedStyle(() => ({ transform: [{ translateX: nudge.get() * 4 }, { translateY: nudge.get() * -4 }] }));
  // double tap on the cover likes it: a big heart appears in the middle and fades
  const [burst, setBurst] = useState(0);
  const lastTap = useRef(0);
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (openTimer.current) clearTimeout(openTimer.current); }, []);

  const like = () => {
    if (!post.remote) return;
    const liked = !post.liked;
    if (liked && !reduced) heartS.set(withSequence(withTiming(1.25, { duration: 120, easing: EASE }), withSpring(1, { duration: 300, dampingRatio: 0.5 })));
    emitPostPatch({ id: post.id, liked, likes: Math.max(0, post.likes + (liked ? 1 : -1)) });
    setLike(post.id, liked).catch((e) => {
      emitPostPatch({ id: post.id, liked: post.liked, likes: post.likes });
      sheet.toast(t(e instanceof NeedAccount ? 'community.needAccount' : 'community.failed'));
    });
  };
  const repost = () => {
    if (!post.remote || mine) return;
    const reposted = !post.reposted;
    if (!reduced) spin.set(withTiming(reposted ? 1 : 0, { duration: 420, easing: EASE_IO }));
    emitPostPatch({ id: post.id, reposted, reposts: Math.max(0, (post.reposts ?? 0) + (reposted ? 1 : -1)) });
    sheet.toast(t(reposted ? 'community.reposted' : 'community.unreposted'));
    setRepost(post.id, reposted).catch((e) => {
      emitPostPatch({ id: post.id, reposted: post.reposted, reposts: post.reposts });
      sheet.toast(t(e instanceof NeedAccount ? 'community.needAccount' : 'community.failed'));
    });
  };
  const share = () => {
    if (!reduced) nudge.set(withSequence(withTiming(1, { duration: 120, easing: EASE }), withSpring(0, { duration: 300, dampingRatio: 0.6 })));
    shareNow();
  };
  // one tap opens what the post shares (after a short wait, in case a second tap comes); two taps like it
  const onCoverTap = () => {
    const now = Date.now();
    if (now - lastTap.current < DOUBLE_TAP_MS) {
      lastTap.current = 0;
      if (openTimer.current) clearTimeout(openTimer.current);
      openTimer.current = null;
      if (!post.liked) like();
      else if (!reduced) heartS.set(withSequence(withTiming(1.25, { duration: 120, easing: EASE }), withSpring(1, { duration: 300, dampingRatio: 0.5 })));
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      if (!reduced) setBurst((n) => n + 1);
      return;
    }
    lastTap.current = now;
    openTimer.current = setTimeout(() => {
      openTimer.current = null;
      if (a) openAttach(a, !mine);
    }, DOUBLE_TAP_MS);
  };
  const shareNow = () => Share.share({ message: [post.text, a ? `♪ ${a.title}${a.subtitle ? ' — ' + a.subtitle : ''}` : ''].filter(Boolean).join('\n') }).catch(() => {});

  const ink = popMode.ink;
  const iconC = pop ? ink : text;
  // Material: the four reactions are a button group — one block each, small corners between, the used one tinted and round
  const mat = skinMode.id === 'material';
  const grp = (i: number, on: boolean) => {
    if (!mat) return null;
    const out = (edge: boolean) => (edge || on ? 17 : 6);
    return { width: 36, height: 34, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: on ? skinMode.look.tint : skinMode.look.dn, borderTopLeftRadius: out(i === 0), borderBottomLeftRadius: out(i === 0), borderTopRightRadius: out(i === 3), borderBottomRightRadius: out(i === 3) };
  };
  const actionsBare = (
    <>
      <Tap kind="button" radius={16} haptic="light" onPress={like} hitSlop={6} accessibilityLabel={t('cm.like')} style={grp(0, !!post.liked)}>
        <Animated.View style={heartStyle}>
          <BoldIcon d={HEART_D} size={mat ? 19 : 24} color={post.liked ? '#E5484D' : iconC} filled={post.liked} />
        </Animated.View>
      </Tap>
      <Tap kind="button" radius={16} onPress={() => { comments.current?.showAll(); comments.current?.focus(); }} hitSlop={6} accessibilityLabel={t('community.comments')} style={grp(1, false)}>
        <BoldIcon d={BUBBLE_D} size={mat ? 19 : 23} color={iconC} />
      </Tap>
      <Tap kind="button" radius={16} onPress={repost} disabled={mine} hitSlop={6} accessibilityLabel={t('community.reposted')} style={[{ opacity: mine ? 0.35 : 1 }, grp(2, !!post.reposted)]}>
        <Animated.View style={spinStyle}>
          <RepostIcon size={mat ? 19 : 23} color={post.reposted ? theme.colors.accentText : iconC} />
        </Animated.View>
      </Tap>
      <Tap kind="button" radius={16} onPress={share} hitSlop={6} accessibilityLabel={t('sheet.share')} style={grp(3, false)}>
        <Animated.View style={nudgeStyle}>
          <BoldIcon d={PLANE_D} size={mat ? 19 : 23} color={iconC} />
        </Animated.View>
      </Tap>
    </>
  );
  const actions = mat ? <View style={{ flexDirection: 'row', gap: 3 }}>{actionsBare}</View> : actionsBare;
  const face = (size: number) => (
    <View style={[styles.face, { width: size, height: size, borderRadius: size / 2, backgroundColor: author?.color ?? theme.colors.surface }]}>
      {author?.avatar ? <Image source={{ uri: author.avatar }} style={StyleSheet.absoluteFill} /> : <Text style={{ color: '#fff', fontWeight: '800', fontSize: size * 0.4 }}>{(author?.name ?? '?').slice(0, 1).toUpperCase()}</Text>}
    </View>
  );
  const head = (
    <Text numberOfLines={1} style={{ color: text, fontSize: 14, fontWeight: '700' }} onPress={() => openUser(author?.id)}>
      {author?.name ?? ''}
      <Text style={{ color: textSecondary, fontWeight: '500', fontSize: 12 }}>{` · ${timeAgo(post.createdAt, theme.language)}`}</Text>
    </Text>
  );

  return (
    // sideways (10/12, Tyson): the post is 2/3 of its column's width and its picture 2/3 as tall, centred
    <View style={[styles.post, landscape && { width: '66%', alignSelf: 'center' }]}>
      {/* the post's own frame (11/12, Tyson): a flat frost (no live blur: post-sized blurs cost ~80 fps while scrolling), no glass and no shadow; Pop keeps its outlined card */}
      <FrostFill radius={FRAME_R} flat />
      {post.repostedBy && (
        <Text numberOfLines={1} style={[styles.repost, { color: textSecondary }]}>
          <Ionicons name="repeat" size={13} color={textSecondary} /> {t('community.xReposted', { name: post.repostedBy.name })}
        </Text>
      )}
      {cover ? (
        pop ? (
        <View style={[styles.img, landscape && { height: Math.round(IMG_H * 2 / 3) }, { borderWidth: 2.5, borderColor: ink }]}>
          <View style={[StyleSheet.absoluteFill, { borderRadius: pop ? 23.5 : 26, overflow: 'hidden', backgroundColor: theme.colors.surface }]}>
            {/* no shrink on press: only this layer would shrink and show the card's edge behind it (Tyson 07/12) */}
            <Pressable onPress={onCoverTap} style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel={a?.title}>
              <SmartImage url={cover} size={Math.round(420 * PixelRatio.get())} style={StyleSheet.absoluteFill} />
              <LinearGradient colors={['rgba(0,0,0,0.45)', 'rgba(0,0,0,0)', 'rgba(0,0,0,0.25)']} locations={[0, 0.35, 1]} style={StyleSheet.absoluteFill} />
            </Pressable>
            <View style={styles.top}>
              <Tap kind="button" radius={20} onPress={() => openUser(author?.id)} style={[styles.ring, { backgroundColor: theme.colors.accent }]}>
                <View style={styles.ringIn}>{face(32)}</View>
              </Tap>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={styles.topName} onPress={() => openUser(author?.id)}>{author?.name ?? ''}</Text>
                <Text numberOfLines={1} style={styles.topSong}>{`♪ ${a?.title ?? ''}${a?.subtitle ? ' — ' + a.subtitle : ''}`}</Text>
              </View>
            </View>
            {post.likes > 0 && (
              <View style={styles.liked}>
                <Ionicons name="heart" size={13} color="#FFFFFF" />
                <AText key={post.likes} entering={reduced ? undefined : COUNT_IN} style={styles.likedText}>{t('cm.liked', { n: post.likes })}</AText>
              </View>
            )}
            {burst > 0 && (
              <Animated.View key={burst} pointerEvents="none" entering={BURST_IN} exiting={FadeOut.duration(220)} style={styles.burst}>
                <BoldIcon d={HEART_D} size={96} color="#FFFFFF" filled />
              </Animated.View>
            )}
            {/* the notch: cut from the image in the page colour */}
            <View style={[styles.cut, { backgroundColor: frameFill }]}>{actions}</View>
            <Svg width={R} height={R} style={{ position: 'absolute', left: 0, bottom: CUT_H }}>
              <Path d={CORNER} fill={frameFill} />
            </Svg>
            <Svg width={R} height={R} style={{ position: 'absolute', left: CUT_W, bottom: 0 }}>
              <Path d={CORNER} fill={frameFill} />
            </Svg>
          </View>
        </View>
        ) : (
        <View style={[styles.img, landscape && { height: Math.round(IMG_H * 2 / 3) }]} onLayout={(e) => { const { width, height } = e.nativeEvent.layout; if (width !== box.w || height !== box.h) setBox({ w: width, h: height }); }}>
          {box.w > 0 ? (
            <MaskView style={StyleSheet.absoluteFill} maskElement={<Svg width={box.w} height={box.h}><Path d={notchPath(box.w, box.h)} fill="#000" /></Svg>}>
            <View style={[StyleSheet.absoluteFill, { borderRadius: pop ? 23.5 : 26, overflow: 'hidden', backgroundColor: theme.colors.surface }]}>
              {/* no shrink on press: only this layer would shrink and show the card's edge behind it (Tyson 07/12) */}
              <Pressable onPress={onCoverTap} style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel={a?.title}>
                <SmartImage url={cover} size={Math.round(420 * PixelRatio.get())} style={StyleSheet.absoluteFill} />
                <LinearGradient colors={['rgba(0,0,0,0.45)', 'rgba(0,0,0,0)', 'rgba(0,0,0,0.25)']} locations={[0, 0.35, 1]} style={StyleSheet.absoluteFill} />
              </Pressable>
              <View style={styles.top}>
                <Tap kind="button" radius={20} onPress={() => openUser(author?.id)} style={[styles.ring, { backgroundColor: theme.colors.accent }]}>
                  <View style={styles.ringIn}>{face(32)}</View>
                </Tap>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text numberOfLines={1} style={styles.topName} onPress={() => openUser(author?.id)}>{author?.name ?? ''}</Text>
                  <Text numberOfLines={1} style={styles.topSong}>{`♪ ${a?.title ?? ''}${a?.subtitle ? ' — ' + a.subtitle : ''}`}</Text>
                </View>
              </View>
              {post.likes > 0 && (
                <View style={styles.liked}>
                  <Ionicons name="heart" size={13} color="#FFFFFF" />
                  <AText key={post.likes} entering={reduced ? undefined : COUNT_IN} style={styles.likedText}>{t('cm.liked', { n: post.likes })}</AText>
                </View>
              )}
              {burst > 0 && (
                <Animated.View key={burst} pointerEvents="none" entering={BURST_IN} exiting={FadeOut.duration(220)} style={styles.burst}>
                  <BoldIcon d={HEART_D} size={96} color="#FFFFFF" filled />
                </Animated.View>
              )}
            </View>
            </MaskView>
          ) : null}
          {/* the notch is a real hole now: the actions sit on whatever is behind the post */}
          <View style={styles.cut}>{actions}</View>
        </View>
        )
      ) : (
        <View style={styles.textCard}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Tap kind="button" radius={16} onPress={() => openUser(author?.id)}>{face(34)}</Tap>
            <View style={{ flex: 1 }}>{head}</View>
          </View>
          {!!post.text && <Text style={{ color: text, fontSize: 17, lineHeight: 24, marginTop: 10 }}>{post.text}</Text>}
          {a && (
            <Tap kind="row" radius={12} onPress={() => openAttach(a, !mine)} style={{ marginTop: 8 }}>
              <Text numberOfLines={1} style={{ color: theme.colors.accentText, fontSize: 13, fontWeight: '700' }}>{`♪ ${a.title}`}</Text>
            </Tap>
          )}
          <View style={[styles.actionsRow, { marginTop: 12 }]}>{actions}</View>
        </View>
      )}
      {cover && (
        <View style={{ paddingHorizontal: 4, marginTop: 10 }}>
          {head}
          {!!post.text && <Text style={{ color: text, fontSize: 14.5, lineHeight: 20, marginTop: 3, opacity: 0.9 }}>{post.text}</Text>}
        </View>
      )}
      {post.remote && (
        <View style={{ paddingHorizontal: 4 }}>
          <InlineComments post={post} onOpenUser={(id) => openUser(id)} handle={comments} />
        </View>
      )}
    </View>
  );
});

// The cover to show for an attachment: a web image as is; a playlist from someone's phone (its cover path only
// works on that phone) uses the cover of their public copy on the server; my own playlist uses the file on this
// phone. Animated covers (GIF) play, the image view supports them
function useAttachCover(a: Post['attach']): string | undefined {
  const thumb = a?.thumb;
  const web = !!thumb && /^https?:/i.test(thumb);
  const mine = !!a && a.source === 'local' && !!getPlaylist(a.id);
  const [alt, setAlt] = useState<string | null>(null);
  useEffect(() => {
    setAlt(null);
    if (!a || web || mine || a.source !== 'local' || !a.ownerId) return;
    let live = true;
    sharedPlaylistCover(a.ownerId, a.id).then((u) => live && setAlt(u)).catch(() => {});
    return () => {
      live = false;
    };
  }, [a?.id, a?.ownerId, web, mine]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!thumb) return undefined;
  if (web) return thumb;
  if (mine) return getPlaylist(a!.id)?.thumb ?? thumb;
  return alt ?? undefined;
}

const styles = StyleSheet.create({
  post: { marginBottom: 18, padding: FRAME_PAD, paddingBottom: 14, borderRadius: FRAME_R, borderCurve: 'continuous' },
  repost: { fontSize: 12.5, fontWeight: '600', marginBottom: 6, paddingLeft: 4 },
  img: { height: IMG_H, borderRadius: 26, borderCurve: 'continuous' },
  top: { position: 'absolute', top: 12, left: 12, right: 12, flexDirection: 'row', alignItems: 'center', gap: 10 },
  ring: { width: 40, height: 40, borderRadius: 20, padding: 2, alignItems: 'center', justifyContent: 'center' },
  ringIn: { borderRadius: 20, borderWidth: 2, borderColor: '#FFFFFF', overflow: 'hidden' },
  face: { overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  topName: { color: '#FFFFFF', fontSize: 14, fontWeight: '700', textShadowColor: 'rgba(0,0,0,0.4)', textShadowRadius: 6 },
  topSong: { color: '#FFFFFF', fontSize: 11, opacity: 0.9, textShadowColor: 'rgba(0,0,0,0.4)', textShadowRadius: 6 },
  burst: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  liked: { position: 'absolute', right: 14, bottom: 12, flexDirection: 'row', alignItems: 'center', gap: 6 },
  likedText: { color: '#FFFFFF', fontSize: 12, fontWeight: '600', textShadowColor: 'rgba(0,0,0,0.45)', textShadowRadius: 6 },
  cut: { position: 'absolute', left: 0, bottom: 0, width: CUT_W, height: CUT_H, borderTopRightRadius: R, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 18 },
  textCard: { padding: 8, paddingBottom: 2 },
  actionsRow: { flexDirection: 'row', alignItems: 'center', gap: 16 },
});
