// In-app notifications (08/12, supabase/020_notifications.sql). Rows are written by database triggers (someone
// follows you, reposts or comments on your post, someone you follow goes live); the app only reads its own rows
// and marks them read. Donation milestones reached in the last 30 days are added from donation_milestones.
// The unread count drives the red dot on the avatar; it refreshes when the app comes to the front and every minute.
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { currentAccount } from './auth';
import { log } from './applog';

const sb = () => (require('../backend/supabase') as typeof import('../backend/supabase')).supabase;

export type NotiKind = 'follow' | 'repost' | 'comment' | 'live' | 'milestone';
export interface Noti {
  id: string;
  kind: NotiKind;
  at: number;
  read: boolean;
  actor?: { id: string; name: string; avatar?: string; color: string };
  postId?: string;
  roomId?: string;
  roomLive?: boolean;
  roomCode?: string;
  listeners?: number;
  body?: string;
  iFollowBack?: boolean;
}

let unread = 0;
const subs = new Set<() => void>();
const set = (n: number) => {
  if (n === unread) return;
  unread = n;
  subs.forEach((f) => f());
};
export function useUnreadCount() {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => unread
  );
}

export async function refreshUnread() {
  if (!currentAccount()) return set(0);
  try {
    const { count, error } = await sb().from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null);
    if (!error) set(count ?? 0);
  } catch {}
}

let started = false;
export function startNotificationWatch() {
  if (started) return;
  started = true;
  refreshUnread();
  AppState.addEventListener('change', (s) => s === 'active' && refreshUnread());
  setInterval(() => AppState.currentState === 'active' && refreshUnread(), 60000);
}

export async function fetchNotifications(lang: 'vi' | 'en'): Promise<Noti[]> {
  const acc = currentAccount();
  const out: Noti[] = [];
  if (acc) {
    const { data, error } = await sb().from('notifications').select('*').order('created_at', { ascending: false }).limit(60);
    if (error) throw error;
    const rows = data ?? [];
    const actorIds = [...new Set(rows.map((r: any) => r.actor_id as string))];
    const roomIds = [...new Set(rows.filter((r: any) => r.room_id).map((r: any) => r.room_id as string))];
    const [people, rooms, mine] = await Promise.all([
      actorIds.length ? sb().from('profiles').select('id, display_name, avatar_url, avatar_color').in('id', actorIds) : Promise.resolve({ data: [] as any[] }),
      roomIds.length ? sb().from('rooms').select('id, code, ended_at, listener_count').in('id', roomIds) : Promise.resolve({ data: [] as any[] }),
      sb().from('follows').select('followee').eq('follower', acc.id).in('followee', actorIds.length ? actorIds : ['00000000-0000-0000-0000-000000000000']),
    ]);
    const who = new Map((people.data ?? []).map((p: any) => [p.id, p]));
    const live = new Map((rooms.data ?? []).map((r: any) => [r.id, r]));
    const followed = new Set((mine.data ?? []).map((r: any) => r.followee as string));
    for (const r of rows as any[]) {
      const p: any = who.get(r.actor_id);
      const room: any = r.room_id ? live.get(r.room_id) : undefined;
      out.push({
        id: String(r.id),
        kind: r.kind,
        at: Date.parse(r.created_at) || Date.now(),
        read: !!r.read_at,
        actor: p ? { id: p.id, name: p.display_name || 'Seas', avatar: p.avatar_url ?? undefined, color: p.avatar_color || '#8E6CF0' } : undefined,
        postId: r.post_id ?? undefined,
        roomId: r.room_id ?? undefined,
        roomLive: room ? !room.ended_at : false,
        roomCode: room?.code ?? undefined,
        listeners: room ? Number(room.listener_count) || 0 : undefined,
        body: r.body ?? undefined,
        iFollowBack: followed.has(r.actor_id),
      });
    }
  }
  // donation milestones reached in the last 30 days (for everyone, signed in or not)
  try {
    const since = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
    const { data } = await sb().from('donation_milestones').select('id, title_vi, title_en, reached_at').gte('reached_at', since);
    for (const m of (data ?? []) as any[]) {
      out.push({ id: `m${m.id}`, kind: 'milestone', at: Date.parse(m.reached_at) || Date.now(), read: true, body: lang === 'vi' ? m.title_vi : m.title_en });
    }
  } catch {}
  return out.sort((a, b) => b.at - a.at);
}

export async function markAllRead() {
  if (!currentAccount()) return;
  set(0);
  const { error } = await sb().rpc('read_notifications', { p_id: null });
  if (error) log('ui', `thông báo: đánh dấu đã đọc lỗi ${error.message}`);
}
