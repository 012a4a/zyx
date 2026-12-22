// Lab-only experiments (the Minimal "halo" player, profile-card frames, the fps hunt in the Log screen) stay off in Seas.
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
