import React, { useEffect, useState } from 'react';
import { Image, PixelRatio, StyleSheet, View } from 'react-native';
import { Text } from './T';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../theme/ThemeProvider';
import { useT } from '../i18n';
import { useProfile } from '../data/profile';
import { usePlayerPick } from '../player/PlayerProvider';
import { useNav } from '../nav/Nav';
import { Attachment, deletePost, Post, timeAgo, toggleLikePost } from '../data/social';
import { SmartImage } from './Cover';
import { useActionSheet } from './ActionSheet';
import { CommentsPopup } from './CommentsPopup';
import { currentAccount } from '../data/auth';
import { emitPostPatch, findSharedPlaylist, NeedAccount, setLike, setRepost, sharedPlaylistCover } from '../data/community';
import { getPlaylist } from '../data/db';
import { popInner, popMode, POP_ACCENTS } from '../theme/pop';
import { isPostRead, markPostRead, usePostRead } from '../data/readPosts';
import { ActionBox, SquareBox, TicketShell } from './TicketPost';
import { Tap } from './Tap';

const AVATAR = 38;

// Ảnh nhỏ của thứ đính kèm: ảnh thật nếu có, không thì ô màu có biểu tượng (nghệ sĩ: hình tròn)
export function AttachThumb({ a, size }: { a: Attachment; size: number }) {
  const { theme } = useTheme();
  const r = a.kind === 'artist' ? size / 2 : 6;
  // A playlist from someone's phone: its cover path only works on that phone. Elsewhere use the cover of their
  // public copy (shared playlist), else the icon
  const foreign = a.source === 'local' && !!a.thumb && !/^https?:/i.test(a.thumb) && !getPlaylist(a.id);
  const [alt, setAlt] = useState<string | null>(null);
  useEffect(() => {
    setAlt(null);
    if (!foreign || !a.ownerId) return;
    let live = true;
    sharedPlaylistCover(a.ownerId, a.id)
      .then((u) => live && setAlt(u))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [foreign, a.ownerId, a.id]);
  const url = foreign ? alt : a.thumb;
  if (url) {
    return <SmartImage url={url} size={Math.round(size * PixelRatio.get())} style={{ width: size, height: size, borderRadius: r, backgroundColor: theme.colors.surface }} />;
  }
  const liked = a.source === 'liked';
  const icon = liked ? 'heart' : a.kind === 'song' ? 'musical-note' : a.kind === 'album' ? 'disc' : a.kind === 'artist' ? 'person' : 'musical-notes';
  return (
    <View style={{ width: size, height: size, borderRadius: r, backgroundColor: liked ? '#5B3CC4' : theme.colors.surface, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={icon} size={size * 0.42} color={liked ? 'rgba(255,255,255,0.85)' : theme.colors.textSecondary} />
    </View>
  );
}

// Bấm vào thứ đính kèm: bài hát thì phát, còn lại thì mở trang tương ứng
export function useOpenAttachment() {
  const { push } = useNav();
  const { playTrack } = usePlayerPick('playTrack');
  const { toast } = useActionSheet();
  const t = useT();
  // theirs: the post is someone else's (their Liked Songs is not on this phone)
  return (a: Attachment, theirs = false) => {
    if (a.id === 'demo') return toast(t('social.demo'));
    if (a.kind === 'song') {
      if (a.track) playTrack(a.track);
      return;
    }
    if (a.kind === 'artist') return push({ type: 'artist', id: a.id, name: a.title, thumb: a.thumb });
    if (a.source === 'liked' && theirs) return toast(t('community.playlistPrivate'));
    if (a.source === 'liked') return push({ type: 'collection', source: 'liked', kind: 'playlist', id: 'liked', title: a.title });
    if (a.source === 'shared') return push({ type: 'collection', source: 'shared', kind: 'playlist', id: a.id, title: a.title, thumb: a.thumb });
    if (a.source === 'local') {
      // Playlist trong máy: của mình thì mở thẳng; của người khác thì mở bản Công khai của họ trên server (nếu có)
      if (getPlaylist(a.id)) return push({ type: 'collection', source: 'local', kind: 'playlist', id: a.id, title: a.title, thumb: a.thumb });
      if (!a.ownerId) return toast(t('community.playlistPrivate'));
      findSharedPlaylist(a.ownerId, a.id)
        .then((id) => (id ? push({ type: 'collection', source: 'shared', kind: 'playlist', id, title: a.title, thumb: a.thumb }) : toast(t('community.playlistPrivate'))))
        .catch(() => toast(t('community.failed')));
      return;
    }
    push({ type: 'collection', source: 'yt', kind: a.kind, id: a.id, title: a.title, thumb: a.thumb });
  };
}

const ATTACH_R = 14; // styles.attach borderRadius
// Thẻ đính kèm trong bài đăng (và trong ô soạn bài)
export function AttachmentCard({ a, onPress, onRemove }: { a: Attachment; onPress?: () => void; onRemove?: () => void }) {
  const { theme } = useTheme();
  const t = useT();
  const { text, textSecondary, border } = theme.colors;
  const kindLabel = t(a.kind === 'song' ? 'social.kindSong' : a.kind === 'album' ? 'kind.album' : a.kind === 'artist' ? 'kind.artist' : 'kind.playlist');
  return (
    // Pop: the card sits on its own hard shadow and sinks onto it when pressed (like every Pop button)
    <Tap kind="card" radius={ATTACH_R} shadow={onPress ? 'self' : 'none'} onPress={onPress} disabled={!onPress} style={[styles.attach, { borderColor: border }, popInner()]}>
      <AttachThumb a={a} size={52} />
      <View style={{ flex: 1 }}>
        <Text numberOfLines={1} style={{ color: text, fontSize: 15, fontWeight: '700' }}>{a.title}</Text>
        <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 12, marginTop: 2 }}>
          {kindLabel}
          {a.subtitle ? ` • ${a.subtitle}` : ''}
        </Text>
      </View>
      {onRemove ? (
        <Tap kind="button" radius={11} onPress={onRemove} hitSlop={10}>
          <Ionicons name="close-circle" size={22} color={textSecondary} />
        </Tap>
      ) : (
        <Ionicons name={a.kind === 'song' ? 'play-circle' : 'chevron-forward'} size={a.kind === 'song' ? 30 : 18} color={a.kind === 'song' ? theme.colors.accentText : textSecondary} />
      )}
    </Tap>
  );
}

// Một bài đăng kiểu Threads: avatar bên trái, tên #tag · thời gian, nội dung, thứ đính kèm, hàng nút
// inPopup: the copy of the post shown on top of its comments popup (tapping it or its comment button does nothing)
export function PostCard({ post, inPopup = false }: { post: Post; showDivider?: boolean; inPopup?: boolean }) {
  const { theme } = useTheme();
  const t = useT();
  const profile = useProfile();
  const sheet = useActionSheet();
  const openAttach = useOpenAttachment();
  const { text, textSecondary, border, accent, accentText } = theme.colors;
  const { push } = useNav();
  const myId = currentAccount()?.id;
  const mine = !post.author;
  const author = post.author ?? { name: profile.name, tag: profile.tag, color: profile.avatarColor, avatar: profile.avatar ?? undefined };
  const soon = () => sheet.toast(t('social.soon'));
  const [commentsOpen, setCommentsOpen] = useState(false);
  // Bấm avatar / tên người khác: mở hồ sơ của họ
  const openUser = (_id?: string) => {}; // no profiles in Seas (offline)

  const menu = () =>
    sheet.openActions({ title: t('social.post'), subtitle: post.text.slice(0, 60) || undefined, icon: 'chatbubble-ellipses-outline' }, [
      {
        label: t('social.delete'),
        icon: 'trash-outline',
        destructive: true,
        run: () => {
          deletePost(post.id);
          emitPostPatch({ id: post.id, deleted: true });
        },
      },
    ]);

  // Thích: bài trên server thì lưu trên server (ai cũng thấy số lượt thích), đổi ngay trên màn hình rồi mới gửi
  const like = () => {
    if (!post.remote) return mine ? toggleLikePost(post.id) : soon();
    const liked = !post.liked;
    const likes = Math.max(0, post.likes + (liked ? 1 : -1));
    emitPostPatch({ id: post.id, liked, likes });
    setLike(post.id, liked).catch((e) => {
      emitPostPatch({ id: post.id, liked: post.liked, likes: post.likes });
      sheet.toast(t(e instanceof NeedAccount ? 'community.needAccount' : 'community.failed'));
    });
  };
  // Đăng lại kiểu Threads: bấm là đăng lại ngay (hiện trong tab Đăng lại của mình và trên bảng tin), bấm lần nữa để bỏ.
  // Không đăng lại bài của chính mình
  const repost = () => {
    if (!post.remote) return soon();
    if (mine) return;
    const reposted = !post.reposted;
    const reposts = Math.max(0, (post.reposts ?? 0) + (reposted ? 1 : -1));
    emitPostPatch({ id: post.id, reposted, reposts });
    sheet.toast(t(reposted ? 'community.reposted' : 'community.unreposted'));
    setRepost(post.id, reposted).catch((e) => {
      emitPostPatch({ id: post.id, reposted: post.reposted, reposts: post.reposts });
      sheet.toast(t(e instanceof NeedAccount ? 'community.needAccount' : 'community.failed'));
    });
  };

  const me = post.repostedBy && post.repostedBy.id === myId;
  const torn = usePostRead(post.id);
  // Open the post: the ticket tears, then the comments open (first time waits for the tear to start)
  const openPost = () => {
    if (inPopup) return;
    const first = !isPostRead(post.id);
    markPostRead(post.id);
    if (post.remote) setTimeout(() => setCommentsOpen(true), first ? 260 : 0);
  };
  const comment = () => {
    if (inPopup) return;
    const first = !isPostRead(post.id);
    markPostRead(post.id);
    if (post.remote) setTimeout(() => setCommentsOpen(true), first ? 260 : 0);
    else soon();
  };
  const a = post.attach;
  const pop = popMode.on;
  const stubColor = !pop
    ? withAlpha(accent, 0.22)
    : !a ? POP_ACCENTS.pink : a.kind === 'song' ? POP_ACCENTS.yellow : a.kind === 'playlist' ? POP_ACCENTS.coral : a.kind === 'album' ? POP_ACCENTS.lilac : POP_ACCENTS.mint;
  const stub = a ? (
    <SquareBox fill={pop ? popMode.fill : 'rgba(255,255,255,0.28)'} label={a.kind === 'song' ? t('social.kindSong') : a.title} onPress={() => openAttach(a, !mine && post.author?.id !== myId)}>
      <Ionicons name={a.kind === 'song' ? 'play' : 'chevron-forward'} size={a.kind === 'song' ? 20 : 22} color={pop ? popMode.ink : text} style={a.kind === 'song' ? { marginLeft: 2 } : undefined} />
    </SquareBox>
  ) : (
    <SquareBox fill={pop ? popMode.fill : 'rgba(255,255,255,0.28)'} label={t('social.post')} onPress={comment}>
      <Ionicons name="chatbubble-ellipses" size={20} color={pop ? popMode.ink : text} />
    </SquareBox>
  );
  return (
    <View>
      {post.repostedBy && !inPopup && (
        <Tap kind="row" radius={10} onPress={() => !me && openUser(post.repostedBy!.id)} style={styles.repostLine}>
          <Ionicons name="repeat" size={14} color={textSecondary} />
          <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 13, fontWeight: '600' }}>
            {me ? t('community.youReposted') : t('community.xReposted', { name: post.repostedBy.name })}
          </Text>
        </Tap>
      )}
      <TicketShell torn={torn} onBodyPress={openPost} stubColor={stubColor} stub={stub}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Tap kind="button" radius={AVATAR / 2} onPress={() => openUser(post.author?.id)} disabled={!post.author?.id} style={[styles.avatar, { backgroundColor: author.color }]}>
            {author.avatar ? (
              <Image source={{ uri: author.avatar }} style={StyleSheet.absoluteFill} />
            ) : (
              <Text style={{ color: '#fff', fontWeight: '800', fontSize: 15 }}>{author.name.slice(0, 1).toUpperCase()}</Text>
            )}
          </Tap>
          <Text numberOfLines={1} onPress={post.author?.id ? () => openUser(post.author?.id) : undefined} style={{ color: text, fontWeight: '800', fontSize: 15, flexShrink: 1 }}>
            {author.name}
            <Text style={{ color: textSecondary, fontWeight: '500' }}>{author.tag ? ` #${author.tag}` : ''}</Text>
          </Text>
          <Text style={{ color: textSecondary, fontSize: 13 }}>· {timeAgo(post.createdAt, theme.language)}</Text>
          <View style={{ flex: 1 }} />
          {mine && (
            <Tap kind="button" radius={12} onPress={menu} hitSlop={10}>
              <Ionicons name="ellipsis-horizontal" size={18} color={textSecondary} />
            </Tap>
          )}
        </View>
        {!!post.text && <Text style={{ color: text, fontSize: 15, lineHeight: 21, marginTop: 8 }}>{post.text}</Text>}
        {a && (
          <View style={{ marginTop: 10 }}>
            <AttachmentCard a={a} onPress={() => openAttach(a, !mine && post.author?.id !== myId)} />
          </View>
        )}
        <View style={styles.actions}>
          <ActionBox motion="heart" icon={post.liked ? 'heart' : 'heart-outline'} active={post.liked} activeFill={POP_ACCENTS.pink} activeColor={pop ? popMode.ink : '#E5484D'} count={post.likes} onPress={like}/>
          <ActionBox motion="bubble" icon="chatbubble-outline" activeFill={POP_ACCENTS.lilac} count={post.comments} onPress={comment} label={t('community.comments')} />
          <ActionBox motion="spin" icon="repeat" active={post.reposted} activeFill={POP_ACCENTS.lime} count={post.reposts} onPress={repost} disabled={mine && !!post.remote} label={t('community.reposted')} />
        </View>
      </TicketShell>
      {commentsOpen && (
        <CommentsPopup
          post={post}
          postMine={mine}
          card={<PostCard post={post} inPopup />}
          onClose={() => setCommentsOpen(false)}
          onOpenUser={(id) => {
            setCommentsOpen(false);
            openUser(id);
          }}
        />
      )}
    </View>
  );
}

// '#RRGGBB' → rgba with alpha (other colour formats are returned unchanged)
function withAlpha(c: string, a: number) {
  const m = /^#([0-9a-f]{6})$/i.exec(c);
  if (!m) return c;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

const styles = StyleSheet.create({
  repostLine: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 12, paddingLeft: 24 },
  avatar: { width: AVATAR, height: AVATAR, borderRadius: AVATAR / 2, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  attach: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 14, padding: 10 },
  actions: { flexDirection: 'row', gap: 14, marginTop: 12, alignItems: 'center' },
});
