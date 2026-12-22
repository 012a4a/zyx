// CI (lab branch): turns the app into "Seas Lab" — Tyson's private test app, installed next to Seas and Seas Beta.
// Its code updates come from Seas' own update server on Supabase (supabase/functions/lab-updates), not from Expo,
// so testing a change takes a couple of minutes and never counts against Expo's monthly update limit.
// Bump RUNTIME (and build the Lab app again) whenever native code changes: a new library, permission, icon or name.
const fs = require('fs');
const RUNTIME = 'lab-1';
const SUPABASE = 'https://ykekybcmliysyvqfyytx.supabase.co';
const j = JSON.parse(fs.readFileSync('app.json', 'utf8'));
const e = j.expo;
e.name = 'Seas Lab';
e.runtimeVersion = RUNTIME;
e.scheme = 'seas-lab';
e.icon = './assets/beta/icon.png';
// iOS takes its three looks from ios.icon, so the test app's badge has to be set there too
e.ios.icon = { light: './assets/beta/icon.png', dark: './assets/beta/icon-dark.png', tinted: './assets/app-icons/zxal-tinted.png' };
e.ios.bundleIdentifier = 'com.seasplayer.app.lab';
e.android.package = 'com.seasplayer.app.lab';
e.android.adaptiveIcon.foregroundImage = './assets/beta/android-icon-foreground.png';
e.updates = {
  url: `${SUPABASE}/functions/v1/lab-updates`,
  enabled: true,
  checkAutomatically: 'ON_LOAD',
  fallbackToCacheTimeout: 0,
};
fs.writeFileSync('app.json', JSON.stringify(j, null, 2) + '\n');
console.log(`Seas Lab · runtime ${RUNTIME} · ${e.ios.bundleIdentifier} · updates from ${e.updates.url}`);
