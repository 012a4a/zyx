// Cộng đồng: tìm người dùng, hồ sơ người khác, theo dõi, thích, bình luận, bảng tin.
// Tất cả nằm trên Supabase (supabase/004_community.sql). Khách xem được, muốn thích / bình luận / theo dõi thì cần tài khoản
import { alexReact } from './alexEyes';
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

export interface ProfileCard extends UserRow {
  cover?: string;
  wall: string;
  following: number;
  isFollowing: boolean;
  posts: number;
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
const WALL = '#0B4A7A';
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

export async function getProfileCard(id: string): Promise<ProfileCard | null> {
  const { data, error } = await sb().rpc('profile_card', { p_user: id });
  if (error) throw error;
  const r = (data ?? [])[0];
  if (!r) return null;
  return {
    id: r.id,
    name: nameOf(r),
    tag: r.tag || '',
    avatar: r.avatar_url ?? undefined,
    cover: r.cover_url ?? undefined,
    color: r.avatar_color || COLOR,
    wall: r.wall_color || WALL,
    followers: Number(r.followers) || 0,
    following: Number(r.following) || 0,
    isFollowing: !!r.is_following,
    posts: Number(r.posts) || 0,
  };
}

// Friend code (11/12): "zyx/<username>", "@username" or the bare username → that person's card; a zyx://u/<id> link
// works too. null = nobody has that code.
export async function findByCode(code: string): Promise<ProfileCard | null> {
  requireAccount();
  const raw = code.trim();
  const link = raw.match(/^(?:seas|zyx):\/\/u\/([0-9a-f-]{36})/i);
  if (link) return getProfileCard(link[1]);
  const u = raw.toLowerCase().replace(/^zyx\//, '').replace(/^@/, '');
  if (!/^[a-z0-9_.]{3,20}$/.test(u)) return null;
  const { data, error } = await sb().rpc('user_by_username', { p_username: u });
  if (error) throw error;
  return data ? getProfileCard(data as string) : null;
}

export async function setFollow(userId: string, follow: boolean) {
  if (follow) alexReact('happy');
  const acc = requireAccount();
  if (follow) {
    const { error } = await sb().from('follows').insert({ followee: userId });
    if (error && error.code !== '23505') throw error; // đã theo dõi rồi thì thôi
  } else {
    const { error } = await sb().from('follows').delete().eq('follower', acc.id).eq('followee', userId);
    if (error) throw error;
  }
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
  if (like) alexReact('heart');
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
  if (on) alexReact('repost');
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
export async function fetchSharedPlaylists(userId: string): Promise<SharedPlaylist[]> {
  const { data, error } = await sb()
    .from('shared_playlists')
    .select('id, user_id, local_id, title, description, cover_url, tracks')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false })
    .limit(100);
  if (error) throw error;
  return (data ?? []).map((r: any) => ({
    id: r.id,
    userId: r.user_id,
    localId: r.local_id,
    title: r.title,
    description: r.description ?? undefined,
    cover: r.cover_url ?? r.tracks?.[0]?.thumb ?? undefined,
    count: Array.isArray(r.tracks) ? r.tracks.length : 0,
  }));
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

// The newest people who follow me (for the faces next to my name in Library) + how many follow me in total.
// null = guest (no account) or not loaded. Later: a full followers list opens from the "…" bubble
export interface FollowerPeek {
  total: number;
  recent: { id: string; name: string; avatar?: string; color: string }[];
}
export async function getMyFollowers(limit = 3): Promise<FollowerPeek | null> {
  const acc = currentAccount();
  if (!acc) return null;
  const { data, count, error } = await sb()
    .from('follows')
    .select('follower, created_at', { count: 'exact' })
    .eq('followee', acc.id)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  const ids = (data ?? []).map((r: any) => r.follower as string);
  if (!ids.length) return { total: count ?? 0, recent: [] };
  const { data: profs, error: e2 } = await sb().from('profiles').select('id, display_name, avatar_url, avatar_color').in('id', ids);
  if (e2) throw e2;
  const byId = new Map((profs ?? []).map((p: any) => [p.id, p]));
  return {
    total: count ?? ids.length,
    recent: ids
      .map((id) => byId.get(id))
      .filter(Boolean)
      .map((p: any) => ({ id: p.id, name: nameOf(p), avatar: p.avatar_url ?? undefined, color: p.avatar_color || COLOR })),
  };
}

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

// People I follow, newest follow first
export async function getFollowingIds(limit = 30): Promise<string[]> {
  const acc = currentAccount();
  if (!acc) return [];
  const { data, error } = await sb().from('follows').select('followee').eq('follower', acc.id).order('created_at', { ascending: false }).limit(limit);
  if (error) throw error;
  return (data ?? []).map((r: any) => r.followee as string);
}

// "New from people you follow": each followed person who posted in the last 24 hours, with those posts (own posts
// only, not reposts), newest person first
export async function fetchFollowing24h(): Promise<{ user: Post['author'] & { id: string }; posts: Post[] }[]> {
  const ids = await getFollowingIds(30);
  const since = Date.now() - 24 * 3600_000;
  const out = await Promise.all(
    ids.map(async (id) => {
      const posts = (await fetchPosts(id, undefined, undefined, 8).catch(() => [] as Post[])).filter((p) => !p.repostedBy && p.createdAt >= since);
      return posts.length && posts[0].author ? { user: { ...posts[0].author, id }, posts } : null;
    })
  );
  return out.filter((x): x is NonNullable<typeof x> => !!x).sort((a, b) => b.posts[0].createdAt - a.posts[0].createdAt);
}
