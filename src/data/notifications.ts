// In-app notifications (08/12, supabase/020_notifications.sql). Rows are written by database triggers (someone
// follows you, reposts or comments on your post, someone you follow goes live); the app only reads its own rows
// and marks them read. Donation milestones reached in the last 30 days are added from donation_milestones.
// The unread count drives the red dot on the avatar; it refreshes when the app comes to the front and every minute.
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { currentAccount } from './auth';

const sb = () => (require('../backend/supabase') as typeof import('../backend/supabase')).supabase;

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
