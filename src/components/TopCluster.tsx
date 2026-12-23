// The filter + avatar capsule that floats at the top right of Library and Home (07/12). It stays where it is while the
// page scrolls under it. The three lines do what the screen gives them (Library: what the list shows; Home: which
// sections show). The avatar opens the account menu, the same on both screens.
import { startNotificationWatch, useUnreadCount } from '../data/notifications';
import { openAccountDrawer } from './AccountDrawer';
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useT } from '../i18n';
import { useProfile } from '../data/profile';
import { LibraryCornerPill } from './kit/LibrarySwitch'; // filter 40 + gap 4 + avatar 36 + padding 8 + 5 (rounded up)
export const CLUSTER_H = 46;

// The avatar opens the account drawer (08/12: a frosted panel from the right, components/AccountDrawer.tsx); it
// replaced the bottom sheet menu
export function useAccountMenu() {
  return openAccountDrawer;
}

export function TopCluster({ top, right = 16, onFilter, filtered, filterLabel }: { top: number; right?: number; onFilter: () => void; filtered: boolean; filterLabel: string }) {
  const t = useT();
  const profile = useProfile();
  const openAccount = useAccountMenu();
  const unread = useUnreadCount();
  React.useEffect(() => startNotificationWatch(), []);
  return (
    <View pointerEvents="box-none" style={[styles.wrap, { top, right }]}>
      <LibraryCornerPill
        avatar={profile.avatar}
        avatarColor={profile.avatarColor}
        initial={profile.name.slice(0, 1).toUpperCase()}
        filtered={filtered}
        onFilter={onFilter}
        onAvatar={openAccount}
        filterLabel={filterLabel}
        avatarLabel={t('lib.account')}
        dot={unread > 0}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', zIndex: 20 },
});
