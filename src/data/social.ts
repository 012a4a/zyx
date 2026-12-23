
import type { Track } from './mock';
import { kvGet, kvSet } from './db';
import { currentAccount } from './auth';

// ---------------------------------------------------------------------------
// Phần mạng xã hội của trang Profile (kiểu Threads). Chưa có backend nên:
//  - bài mình đăng: lưu ngay trong máy (bảng kv của SQLite), tắt app mở lại vẫn còn
//  - tab Đăng lại: vài bài MẪU của người dùng giả để xem giao diện (khi có server sẽ thay bằng dữ liệu thật)
// Sau này có backend thì các hàm ở đây gọi API thay vì đọc/ghi trong máy, màn hình không phải sửa.
// ---------------------------------------------------------------------------

export const POST_MAX = 500; // giới hạn số ký tự một bài

// Thứ đính kèm vào bài: một bài hát, playlist, album hoặc nghệ sĩ
export type AttachKind = 'song' | 'playlist' | 'album' | 'artist';
export interface Attachment {
  kind: AttachKind;
  id: string;
  title: string;
  subtitle: string;
  thumb?: string;
  source: 'yt' | 'local' | 'liked' | 'shared'; // trên YouTube Music / playlist trong máy / Liked Songs / playlist công khai
  track?: Track; // với bài hát: đủ thông tin để bấm là phát
  ownerId?: string; // playlist trong máy: tài khoản người đăng (người khác bấm vào thì mở bản công khai trên server)
}

export interface Author {
  name: string;
  tag: string;
  color: string; // màu avatar chữ cái (người dùng giả)
  avatar?: string;
  id?: string; // tài khoản trên server (bấm vào để mở hồ sơ người đó)
  username?: string;
}

export interface Post {
  id: string;
  text: string;
  attach?: Attachment;
  createdAt: number;
  likes: number;
  liked: boolean;
  author?: Author; // bỏ trống = chính mình
  pending?: boolean; // tài khoản: bài đăng lúc mất mạng, chưa gửi lên server
  remote?: boolean; // bài trên server: thích / bình luận lưu trên server, ai cũng thấy
  comments?: number;
  reposts?: number; // số lượt đăng lại
  reposted?: boolean; // mình đã đăng lại bài này
  repostedBy?: { id: string; name: string }; // bảng tin: dòng "X đã đăng lại"
  itemTime?: number; // thời điểm xuất hiện trong danh sách (lúc đăng, hoặc lúc được đăng lại)
}

// Khách: bài lưu trong máy. Tài khoản: bài nằm trên server (bảng posts), máy giữ bản sao riêng cho từng tài khoản
const key = () => {
  const acc = currentAccount();
  return acc ? `social:posts:${acc.id}` : 'social:posts';
};

function readPosts(): Post[] {
  return kvGet<Post[]>(key()) ?? [];
}
const writePosts = (list: Post[]) => kvSet(key(), list);
const sb = () => (require('../backend/supabase') as typeof import('../backend/supabase')).supabase;
const isServerId = (id: string) => /^[0-9a-f-]{36}$/.test(id);

// Gửi một bài lên server; được thì thay id tạm bằng id trên server
async function uploadPost(post: Post) {
  const acc = currentAccount();
  if (!acc) return;
  try {
    const { data, error } = await sb()
      .from('posts')
      .insert({ body: post.text, attach: post.attach ?? null, created_at: new Date(post.createdAt).toISOString() })
      .select('id')
      .single();
    if (error || !data) throw error;
    if (currentAccount()?.id !== acc.id) return;
    writePosts(readPosts().map((p) => (p.id === post.id ? { ...p, id: data.id as string, pending: undefined } : p)));
  } catch (e) {
    if (currentAccount()?.id === acc.id) writePosts(readPosts().map((p) => (p.id === post.id ? { ...p, pending: true } : p)));
    console.warn('[social] upload', e);
  }
}

export function createPost(text: string, attach?: Attachment) {
  const body = text.trim().slice(0, POST_MAX);
  if (!body && !attach) return;
  const post: Post = { id: `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, text: body, attach, createdAt: Date.now(), likes: 0, liked: false };
  writePosts([post, ...readPosts()]);
  if (currentAccount()) uploadPost(post);
}

export function deletePost(id: string) {
  writePosts(readPosts().filter((p) => p.id !== id));
  if (currentAccount() && isServerId(id)) {
    Promise.resolve(sb().from('posts').delete().eq('id', id)).catch((e) => console.warn('[social] delete', e));
  }
}

// Lượt thích hiện chỉ lưu trong máy (chưa có bảng lượt thích trên server)
export function toggleLikePost(id: string) {
  writePosts(
    readPosts().map((p) => (p.id === id ? { ...p, liked: !p.liked, likes: Math.max(0, p.likes + (p.liked ? -1 : 1)) } : p))
  );
}

// ---- Bài mẫu cho tab Đăng lại (người dùng giả, chỉ để xem giao diện)

// "5 phút", "3 giờ", "2 ngày", rồi tới ngày/tháng
export function timeAgo(at: number, lang: 'vi' | 'en'): string {
  const s = Math.max(0, (Date.now() - at) / 1000);
  const vi = lang === 'vi';
  if (s < 60) return vi ? 'Vừa xong' : 'now';
  if (s < 3600) return `${Math.floor(s / 60)}${vi ? ' phút' : 'm'}`;
  if (s < 86400) return `${Math.floor(s / 3600)}${vi ? ' giờ' : 'h'}`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}${vi ? ' ngày' : 'd'}`;
  const d = new Date(at);
  return `${d.getDate()}/${d.getMonth() + 1}`;
}
