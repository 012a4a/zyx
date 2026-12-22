# Seas: to-do

Seas is a personal, offline fork of ZYX: English only, no server, music from YouTube Music and (soon) your own files.

## Now
- [ ] **Save the work**: commit the rename (Seas), offline mode, English-only, donations hidden; push to github.com/012a4a/zyx
- [ ] **Build and test on a phone**: GitHub Actions APK (fix the workflow where it still expects the old update server), install, check every screen
- [ ] **Test the speed stutter fix**: Nightcore / Sped up / Slowed through several songs in a row, on Wi-Fi and on mobile data; listen mid-song and at every song change
- [ ] **Sound log export**: a way to copy the sound log out of the app, in case the stutter is still there
- [ ] **Hide online-only screens**: Feed, Live rooms, notifications, friends, profiles, QR friend codes, the country / age / job questions

## Cleanup
- [ ] Remove the admin dashboard, the Beta / Lab test system and the bug reporter that sent logs to the original author
- [ ] Remove the online code (community, rooms, friends, server backup) once the screens are gone
- [ ] Rename the "ZYX" dock style (still ZYX's own design) or replace it
- [ ] Remove the original author's screenshots and release workflow
- [ ] Decide about Alex (the mascot): keep, restyle or remove

## Features
- [ ] **Speed effects**: keep and test Slowed · Original · Sped up · Nightcore (already in the sound menu); bring back Slowed + reverb on the slider
- [ ] **Bass boost**: Off · Light · Strong (a low-shelf filter in the sound engine, `src/player/fxEngine.ts`), works with the speeds and 8D; maybe also "Clear vocals" and "Loudness"
- [ ] **Your own music files**: add MP3 / FLAC / M4A files from the phone, play them fully offline, mix them into playlists
- [ ] **Sea ocean theme**: an animated ocean / underwater live theme, made the default look of Seas
- [ ] **Back up to a file**: export / import playlists, likes and downloads list from Settings
- [ ] Home-screen widget (what's playing, skip)
- [ ] Listening stats kept on the phone ("Wrapped" style)
- [ ] Android Auto

## Look
- [ ] **App icon and logo**: art saved at `assets/brand/seas-art.webp` (a face under a wave of shimmering scales). Crop a close-up for the icon; use the full art for the splash / welcome screen. Then the iPhone / Android icons, splash screen and the Settings icon picker (replaces every ZYX "Z")

## Done (not yet tested on a phone)
- [x] Renamed to Seas (name, app ID `com.seasplayer.app`, `seas://` links, README with credit to ZYX)
- [x] Cut off from the original author's services: server, automatic updates, crash reports, donation links
- [x] Offline mode: no server, always a guest, no sign-in screen
- [x] English only: Vietnamese text, language pickers and Vietnamese Home searches removed
- [x] Speed stutter fix: the music you hear no longer jumps to follow the silent timekeeping player; keeps playing through network hiccups; short silence and fade-in between songs instead of an out-of-step handoff

## Notes
- Online features can come back later: create your own Supabase project, put its URL and key in `src/backend/supabase.ts`, set `ONLINE = true` in `src/backend/online.ts`.
- Automatic app updates are off; a new version means installing the new APK.
- Music from YouTube breaks YouTube's terms: fine for personal use, not for app stores.
