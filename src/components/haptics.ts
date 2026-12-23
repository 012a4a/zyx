// Light haptics — use sparingly: one per user action, together with motion on screen,
// never the only feedback (many people turn vibration off).
// Lazy-loaded and wrapped in try, so an older build without the haptics module still runs a JS update.
import { Platform } from 'react-native';

type H = typeof import('expo-haptics');
let mod: H | null | undefined;
function h(): H | null {
  if (mod !== undefined) return mod;
  try {
    mod = Platform.OS === 'web' ? null : (require('expo-haptics') as H);
  } catch {
    mod = null;
  }
  return mod;
}

// Passing a step (tab, detent...)
export function hapticTick() {
  try {
    h()?.selectionAsync().catch(() => {});
  } catch {}
}
// A heavier knock: a destructive choice confirmed (delete, remove)
export function hapticPress() {
  try {
    const m = h();
    m?.impactAsync(m.ImpactFeedbackStyle.Medium).catch(() => {});
  } catch {}
}
// Something snapped into place / finished closing / was dropped
export function hapticSnap() {
  try {
    const m = h();
    m?.impactAsync(m.ImpactFeedbackStyle.Light).catch(() => {});
  } catch {}
}
