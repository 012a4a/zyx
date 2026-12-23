import { useCallback } from 'react';
import { ActionSheetIOS, Alert, Keyboard, Platform } from 'react-native';
import type { Track } from '../data/mock';
import { Translate } from '../i18n';
import { ExtraAction, useActionSheet } from './ActionSheet';

type Action = { label: string; run: () => void; destructive?: boolean };

// Shows a choice menu: the system action sheet on iOS, a dialog on Android (shared across the app)
export function sheet(t: Translate, title: string, message: string | undefined, actions: Action[]) {
  if (Platform.OS === 'ios') {
    const destructive = actions.findIndex((a) => a.destructive);
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title,
        message,
        options: [...actions.map((a) => a.label), t('common.cancel')],
        cancelButtonIndex: actions.length,
        destructiveButtonIndex: destructive >= 0 ? destructive : undefined,
      },
      (i) => actions[i]?.run()
    );
  } else {
    Alert.alert(title, message, [
      ...actions.map((a) => ({ text: a.label, onPress: a.run, style: a.destructive ? ('destructive' as const) : ('default' as const) })),
      { text: t('common.cancel'), style: 'cancel' as const },
    ]);
  }
}

// A song's menu (the ... button or a long press): opens the app's action sheet (ActionSheet).
// extra: screen-specific options (e.g. "Remove from playlist").
// Stable function (log 27/11: a new one on every render made the Player look like it changed each time)
export function useSongMenu() {
  const { openSong } = useActionSheet();
  return useCallback(
    (track: Track, extra: ExtraAction[] = []) => {
      Keyboard.dismiss();
      openSong(track, extra);
    },
    [openSong]
  );
}
