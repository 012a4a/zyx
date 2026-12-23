import { useEffect, useRef } from 'react';
import { Alert, AppState, Platform } from 'react-native';
import { useT } from '../i18n';
import { flushLog, log } from '../data/applog';
import { audio, musicSupported } from '../music/lazy';

// A restart must never leave a song playing on its own, nor cut one that has just been asked for (music/audioPlayer.ts)
const musicBusy = () => musicSupported && audio().audioBusy();
const stopMusic = () => {
  if (musicSupported) audio().releaseForReload();
};

const CHECK_EVERY = 30 * 60 * 1000; // check again when returning to the app, but at most once every 30 minutes

// App updates without reinstalling (EAS Update): new JS code + images downloaded from Expo's servers.
//  - on app open (and each return to the app, at least 30 minutes apart): ask if there's a new version
//  - if so, download in the background, then ask "Restart to update?"; choosing Later uses the new version on next launch
// Does nothing in Expo Go / during development (expo-updates is off there) and on web
export function AppUpdater() {
  const t = useT();
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    if (Platform.OS === 'web' || __DEV__) return;
    // Loaded at runtime so environments without expo-updates (web) don't crash
    const Updates = require('expo-updates') as typeof import('expo-updates');
    if (!Updates.isEnabled) return;

    // Seas Lab (Tyson's test app, runtime "lab-…"): check every time the app comes back, and run a new update at once
    const lab = String(Updates.runtimeVersion ?? '').startsWith('lab');
    const every = lab ? 0 : CHECK_EVERY;
    let last = 0;
    let busy = false;
    let asked = false;
    const check = async () => {
      if (busy || asked || Date.now() - last < every) return;
      busy = true;
      last = Date.now();
      try {
        const r = await Updates.checkForUpdateAsync();
        if (!r.isAvailable) return;
        const f = await Updates.fetchUpdateAsync();
        if (!f.isNew) return;
        if (lab) {
          if (musicBusy()) {
            log('ui', 'Lab: new update downloaded; music is playing or starting → it applies the next time the app opens');
            return;
          }
          log('ui', 'Lab: new update downloaded → restarting into it');
          stopMusic();
          flushLog();
          await Updates.reloadAsync();
          return;
        }
        asked = true;
        // Normal updates: downloaded now, used the next time the app is opened (no popup, no restart mid-song).
        // Only updates published as critical ([hotfix]) ask to restart right away.
        const m = (f.manifest ?? r.manifest) as { extra?: { expoClient?: { extra?: { updatePriority?: string } } } } | undefined;
        if (m?.extra?.expoClient?.extra?.updatePriority !== 'critical') {
          log('ui', 'update downloaded, applies next time the app opens');
          return;
        }
        const tt = tRef.current;
        Alert.alert(tt('update.title'), tt('update.body'), [
          { text: tt('update.later'), style: 'cancel' },
          {
            text: tt('update.now'),
            onPress: () => {
              log('ui', 'app → reload (update)'); // the black box must not take this restart for a crash
              stopMusic();
              flushLog();
              Updates.reloadAsync().catch(() => {});
            },
          },
        ]);
      } catch (e) {
        console.warn('[update]', e); // offline, server error...: try again next time
      } finally {
        busy = false;
      }
    };

    check();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') check();
    });
    return () => sub.remove();
  }, []);

  return null;
}
