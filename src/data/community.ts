// Cộng đồng: tìm người dùng, hồ sơ người khác, theo dõi, thích, bình luận, bảng tin.
// Tất cả nằm trên Supabase (supabase/004_community.sql). Khách xem được, muốn thích / bình luận / theo dõi thì cần tài khoản
import { currentAccount } from './auth';
import type { Attachment, Post } from './social';

const sb = () => (require('../backend/supabase') as typeof import('../backend/supabase')).supabase;

// Người dùng công khai chỉ có Tên#tag (username chỉ dùng để đăng nhập, không lộ ra)
export interface UserRow {
  id: string;
  name: string;
  tag: string;
  avatar?: string;
  color: string;
  followers: number;
}

export interface Comment {
  id: string;
  postId: string;
  userId: string;
  text: string;
  createdAt: number;
  author: { id: string; name: string; tag: string; avatar?: string; color: string };
}

const COLOR = '#8E6CF0';
const nameOf = (r: { display_name?: string | null }) => r.display_name || 'Seas';

// Chữ "không có mạng / chưa đăng nhập" để màn hình hiện thông báo phù hợp
export class NeedAccount extends Error {}

function requireAccount() {
  const acc = currentAccount();
  if (!acc) throw new NeedAccount('need-account');
  return acc;
}

export async function searchUsers(q: string): Promise<UserRow[]> {
  const { data, error } = await sb().rpc('search_users', { q });
  if (error) throw error;
  return (data ?? []).map((r: any) => ({
    id: r.id,
    name: nameOf(r),
    tag: r.tag || '',
    avatar: r.avatar_url ?? undefined,
    color: r.avatar_color || COLOR,
    followers: Number(r.followers) || 0,
  }));
}

// Bài đăng: userId = null → bảng tin (bài + lượt đăng lại của mọi người, mới nhất trước).
// mode 'reposts': các bài userId đã đăng lại
export async function fetchPosts(userId: string | null, before?: number, mode?: 'reposts', limit = 30): Promise<Post[]> {
  const args: Record<string, unknown> = {
    p_user: userId,
    p_before: before ? new Date(before).toISOString() : null,
    p_limit: limit,
  };
  if (mode) args.p_mode = mode; // chỉ gửi khi cần: server chưa chạy file 006 vẫn tải được bảng tin / bài đăng
  const { data, error } = await sb().rpc('post_rows', args);
  if (error) throw error;
  const me = currentAccount()?.id;
  return (data ?? []).map((r: any) => ({
    id: r.id,
    text: r.body ?? '',
    attach: (r.attach as Attachment | null) ?? undefined,
    createdAt: Date.parse(r.created_at),
    likes: Number(r.likes) || 0,
    liked: !!r.liked,
    comments: Number(r.comments) || 0,
    reposts: Number(r.reposts) || 0,
    reposted: !!r.reposted,
    repostedBy: r.reposter_id ? { id: r.reposter_id, name: r.reposter_name || 'Seas' } : undefined,
    itemTime: r.item_time ? Date.parse(r.item_time) : Date.parse(r.created_at),
    remote: true,
    // bài của chính mình: bỏ trống author → thẻ bài dùng tên / ảnh trong hồ sơ của mình và hiện nút xoá
    author:
      r.user_id === me
        ? undefined
        : { id: r.user_id, name: nameOf(r), tag: r.tag || '', avatar: r.avatar_url ?? undefined, color: r.avatar_color || COLOR },
  }));
}

export async function setLike(postId: string, like: boolean) {
  const acc = requireAccount();
  if (like) {
    const { error } = await sb().from('post_likes').insert({ post_id: postId });
    if (error && error.code !== '23505') throw error;
  } else {
    const { error } = await sb().from('post_likes').delete().eq('post_id', postId).eq('user_id', acc.id);
    if (error) throw error;
  }
}

export async function setRepost(postId: string, on: boolean) {
  const acc = requireAccount();
  if (on) {
    const { error } = await sb().from('reposts').insert({ post_id: postId });
    if (error && error.code !== '23505') throw error;
  } else {
    const { error } = await sb().from('reposts').delete().eq('post_id', postId).eq('user_id', acc.id);
    if (error) throw error;
  }
}

// ---- Playlist công khai của một người (tab Share / Playlist trong hồ sơ)
export interface SharedPlaylist {
  id: string;
  userId: string;
  localId: string;
  title: string;
  description?: string;
  cover?: string;
  count: number;
  tracks?: import('./mock').Track[];
}
// Bản Công khai trên server của một playlist trong máy người khác (theo tài khoản + id trong máy)
export async function findSharedPlaylist(userId: string, localId: string): Promise<string | null> {
  const { data, error } = await sb().from('shared_playlists').select('id').eq('user_id', userId).eq('local_id', localId).maybeSingle();
  if (error) throw error;
  return (data?.id as string) ?? null;
}
// Cover of someone's public copy of a playlist, for a post that attaches it: the post keeps the poster's own
// cover path, which is a file on their phone and can't load anywhere else. Cached per playlist; null = none
const coverCache = new Map<string, Promise<string | null>>();
export function sharedPlaylistCover(userId: string, localId: string): Promise<string | null> {
  const key = `${userId}|${localId}`;
  let p = coverCache.get(key);
  if (!p) {
    p = Promise.resolve(
      sb().from('shared_playlists').select('cover_url, first:tracks->0->>thumb').eq('user_id', userId).eq('local_id', localId).maybeSingle(),
    ).then(({ data, error }) => {
      if (error) throw error;
      const d = data as { cover_url?: string | null; first?: string | null } | null;
      return d?.cover_url || d?.first || null;
    });
    p.catch(() => coverCache.delete(key));
    coverCache.set(key, p);
  }
  return p;
}
export async function fetchSharedPlaylist(id: string): Promise<SharedPlaylist | null> {
  const { data, error } = await sb().from('shared_playlists').select('id, user_id, local_id, title, description, cover_url, tracks').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const tracks = (Array.isArray(data.tracks) ? data.tracks : []) as import('./mock').Track[];
  return {
    id: data.id,
    userId: data.user_id,
    localId: data.local_id,
    title: data.title,
    description: data.description ?? undefined,
    cover: data.cover_url ?? tracks[0]?.thumb ?? undefined,
    count: tracks.length,
    tracks,
  };
}

export async function fetchComments(postId: string): Promise<Comment[]> {
  const { data, error } = await sb().rpc('comment_rows', { p_post: postId });
  if (error) throw error;
  return (data ?? []).map((r: any) => ({
    id: r.id,
    postId: r.post_id,
    userId: r.user_id,
    text: r.body,
    createdAt: Date.parse(r.created_at),
    author: { id: r.user_id, name: nameOf(r), tag: r.tag || '', avatar: r.avatar_url ?? undefined, color: r.avatar_color || COLOR },
  }));
}

export async function addComment(postId: string, text: string) {
  requireAccount();
  const { error } = await sb().from('post_comments').insert({ post_id: postId, body: text.trim().slice(0, 500) });
  if (error) throw error;
}

export async function deleteComment(id: string) {
  requireAccount();
  const { error } = await sb().from('post_comments').delete().eq('id', id);
  if (error) throw error;
}

// Báo cho các danh sách bài đang mở biết một bài vừa đổi (thích / bình luận / xoá) để cập nhật ngay
type Patch = { id: string; likes?: number; liked?: boolean; comments?: number; reposts?: number; reposted?: boolean; deleted?: boolean };
const listeners = new Set<(p: Patch) => void>();
export const onPostPatch = (fn: (p: Patch) => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
export const emitPostPatch = (p: Patch) => listeners.forEach((fn) => fn(p));
export const applyPatch = (list: Post[], p: Patch) =>
  p.deleted ? list.filter((x) => x.id !== p.id) : list.map((x) => (x.id === p.id ? { ...x, ...p } : x));

// ---------------- Feed redesign (07/12): comment threads, comment likes, people I follow ----------------
// Threads and comment likes need supabase/018_comment_threads.sql. Until it runs, comments come back flat and
// without likes (`threads: false`), and replies are sent as plain comments.
export interface ThreadComment extends Comment {
  parentId: string | null;
  likes: number;
  liked: boolean;
}
export async function fetchCommentTree(postId: string): Promise<{ list: ThreadComment[]; threads: boolean }> {
  const base = await fetchComments(postId);
  const ids = base.map((c) => c.id);
  let parents = new Map<string, string | null>();
  let threads = true;
  if (ids.length) {
    const p = await sb().from('post_comments').select('id, parent_id').in('id', ids);
    if (p.error) threads = false;
    else parents = new Map((p.data ?? []).map((r: any) => [r.id as string, (r.parent_id as string | null) ?? null]));
  }
  const likeCount = new Map<string, number>();
  const mine = new Set<string>();
  const me = currentAccount()?.id;
  if (threads && ids.length) {
    const l = await sb().from('comment_likes').select('comment_id, user_id').in('comment_id', ids);
    if (!l.error)
      for (const r of (l.data ?? []) as any[]) {
        likeCount.set(r.comment_id, (likeCount.get(r.comment_id) ?? 0) + 1);
        if (r.user_id === me) mine.add(r.comment_id);
      }
  }
  return { threads, list: base.map((c) => ({ ...c, parentId: parents.get(c.id) ?? null, likes: likeCount.get(c.id) ?? 0, liked: mine.has(c.id) })) };
}

export async function addReply(postId: string, text: string, parentId: string | null) {
  requireAccount();
  const body = text.trim().slice(0, 500);
  if (parentId) {
    const { error } = await sb().from('post_comments').insert({ post_id: postId, body, parent_id: parentId });
    if (!error) return;
    // the server has no threads yet: send it as a plain comment
    if (!/parent_id|column/i.test(error.message)) throw error;
  }
  const { error } = await sb().from('post_comments').insert({ post_id: postId, body });
  if (error) throw error;
}

export async function setCommentLike(commentId: string, like: boolean) {
  const acc = requireAccount();
  if (like) {
    const { error } = await sb().from('comment_likes').insert({ comment_id: commentId });
    if (error && error.code !== '23505') throw error;
  } else {
    const { error } = await sb().from('comment_likes').delete().eq('comment_id', commentId).eq('user_id', acc.id);
    if (error) throw error;
  }
}
