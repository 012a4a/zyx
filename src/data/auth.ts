import { useMemo } from 'react';
import { ONLINE } from '../backend/online';
import { kvGet, kvSet, useDbVersion } from './db';

// ---------------------------------------------------------------------------
// Đăng nhập, dùng server Supabase thật:
//  - tài khoản Seas = tài khoản Supabase Auth (Gmail + mật khẩu), kèm username riêng không trùng (bảng profiles)
//  - đăng nhập bằng USERNAME: hỏi server "username này + mật khẩu này đúng không" (hàm login_email),
//    đúng thì server trả về Gmail để đăng nhập. Server không bao giờ trả Gmail của người khác khi sai mật khẩu
//  - tạo tài khoản: server gửi MÃ 6 SỐ về Gmail (kèm lời chào mừng), nhập đúng mã mới tạo xong → Gmail chắc chắn có thật
//  - Google: mở trang đăng nhập Google trong trình duyệt của app; lần đầu thì chọn username
//  - Khách: không có tài khoản, chỉ nhớ trong máy là đã chọn Khách
// Phiên đăng nhập được Supabase nhớ trong máy: lần sau mở app vào thẳng. Đăng xuất trong Cài đặt.
// ---------------------------------------------------------------------------

export type Session = { mode: 'guest' } | { mode: 'account'; id?: string; username: string; email: string };
type Current = { id?: string; username: string; email: string };

const GUEST = 'auth:guest';
const CURRENT = 'auth:current';

const sb = () => (require('../backend/supabase') as typeof import('../backend/supabase')).supabase;

// Phiên hiện tại (null = chưa đăng nhập → hiện màn đăng nhập). Tự cập nhật khi đăng nhập / đăng xuất
export function useSession(): Session | null {
  const v = useDbVersion();
  return useMemo(() => {
    if (!ONLINE) return { mode: 'guest' }; // no server: always a guest, never the sign-in screen
    const cur = kvGet<Current>(CURRENT);
    if (cur) return { mode: 'account', ...cur };
    return kvGet<boolean>(GUEST) ? { mode: 'guest' } : null;
  }, [v]);
}

// id tài khoản đang đăng nhập (null = Khách / chưa đăng nhập)
export function currentAccount(): Current | null {
  const cur = kvGet<Current>(CURRENT);
  return cur?.id ? cur : null;
}

export async function signOut() {
  kvSet(CURRENT, null);
  kvSet(GUEST, null);
  try {
    await sb().auth.signOut();
  } catch {}
}

export type AuthError = 'network' | 'unknown';

// Kết quả 'verify': đã gửi mã 6 số về Gmail, chờ người dùng nhập (verifyCode)
export async function signUp(username: string, email: string, password: string): Promise<'ok' | 'verify' | 'taken' | 'emailTaken' | AuthError> {
  try {
    const { data, error } = await sb().auth.signUp({ email: email.trim(), password, options: { data: { username } } });
    if (error) {
      const m = (error.message || '').toLowerCase();
      if (m.includes('already registered') || m.includes('already been registered')) return 'emailTaken';
      if (m.includes('database error')) return 'taken'; // username vừa bị người khác lấy (bảng profiles chặn trùng)
      return isNetwork(error) ? 'network' : 'unknown';
    }
    // Gmail đã thuộc tài khoản khác: Supabase không báo lỗi (để người lạ không dò được), nhưng trả về tài khoản rỗng
    if (data.user && (data.user.identities?.length ?? 0) === 0) return 'emailTaken';
    if (!data.session) return 'verify'; // bật "Confirm email": chờ nhập mã gửi về Gmail
    kvSet(CURRENT, { id: data.user?.id, username, email: email.trim() });
    return 'ok';
  } catch {
    return 'network';
  }
}

const isNetwork = (e: { message?: string }) => /network|fetch|timed? ?out/i.test(e?.message ?? '');

// ---- Mã xác nhận 6 số gửi về Gmail
export async function verifyCode(username: string, email: string, code: string): Promise<'ok' | 'wrong' | AuthError> {
  try {
    const { data, error } = await sb().auth.verifyOtp({ email, token: code, type: 'signup' });
    if (error || !data.session) return error && isNetwork(error) ? 'network' : 'wrong';
    kvSet(CURRENT, { id: data.session.user.id, username, email });
    return 'ok';
  } catch {
    return 'network';
  }
}

