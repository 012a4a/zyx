import type { StringKey } from '../i18n';

// Lets code OUTSIDE ActionSheetProvider (e.g. PlayerProvider) show a small notice: showToast('player.offline').
// ActionSheetProvider registers the real toast function here (a separate file so the two don't import each other)
let impl: ((key: StringKey) => void) | null = null;

export function setToastImpl(fn: ((key: StringKey) => void) | null) {
  impl = fn;
}
export function getToastImpl() {
  return impl;
}
export function showToast(key: StringKey) {
  impl?.(key);
}
