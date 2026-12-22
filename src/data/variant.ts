// Which app this is. Seas Lab (the test app, app id ending in .zyx.lab — scripts/ci/lab-variant.js) shows things that
// are still being tried; the stable app and Seas Beta do not.
// 12/12, before v1.4.0 (Tyson): Lab only = the Minimal player (code name halo) with its space lyrics, avatar and
// profile-card frames, and the fps hunt in the Log screen.
function isLab(): boolean {
  try {
    const A = require('expo-application') as typeof import('expo-application');
    return (A.applicationId ?? '').endsWith('.zyx.lab');
  } catch {
    return false;
  }
}
export const IS_LAB = isLab();
