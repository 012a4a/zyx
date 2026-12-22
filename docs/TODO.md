# Seas: to-do

Seas is a personal, offline fork of ZYX for iPhone: English only, no server, music from YouTube Music and your own files.

## Now (needs the phone)
- [ ] **Install the build**: download `Seas-unsigned.ipa` from the newest `seas-build-N` release on GitHub, sideload it (Sideloadly or AltStore)
- [ ] **Test the speed stutter fix**: Nightcore / Sped up / Slowed through several songs in a row, on Wi-Fi and on mobile data; listen mid-song and at every song change. If it still stutters: Settings › Audio log › share it
- [ ] **Test the new parts**: Bass boost (sound menu), Add music files (Library ›  +), Back up / Restore (Settings › Library), the Sea theme, the icon and splash

## Next: remove
- [x] **Performance monitor**: the `[jank]` / `[perf]` / `[motion]` measuring (ZYX's debugging tool) that fills the log and costs a little battery
- [x] **Library "Profile" section**: followers / following, posts, reposts, "What's new?", share to feed. Library opens on Playlists; your name, photo and listening time stay at the top
- [x] **Profile frames and streak borders**: decorations for a profile no one else sees
- [x] **The three start-up questions** (country, age group, occupation): suggestions come from what you play
- [x] **Repost**: the repost buttons and menu items (song, playlist, album)
- [x] **Share a playlist publicly**: the "Public" switch and sharing to the feed; playlists stay on the phone
- [x] **Profile card background**: drop the blue box behind your photo and name, so the theme background shows through

## Next: improve
- [x] **Log in English**: most app log lines are still in Vietnamese
- [x] **LRCLIB lyrics**: already built in (YouTube, SimpMusic, LRCLIB, then Zing)
- [x] **Your own files**: read title, artist and cover from the file's tags (MP3 ID3, M4A, FLAC) instead of the file name
- [x] **"Your top songs this month"** row on Home, from what you play (replaces Trending)
- [x] **Speed**: smoother glide (1.1 s), two gentle steps (Bit slower 0.93×, Bit faster 1.07×)
- [x] **Bass boost**: more levels and a fuller, cleaner sound that does not distort on loud songs
- [x] **Clear vocals** and **Loudness** next to Bass boost in the sound menu

## Next: Last.fm
- [ ] **Last.fm logging (scrobbling)**, with an on / off switch in Settings: sends "now playing" when a song starts and "played" after half of it (or 4 minutes); plays made offline are sent later. For Discord: add the .fmbot app to your Discord account ("Add to my apps"), `/login` once, then `/fm` shows what you play

## Ideas
- [ ] **Discord status ("Listening to Seas")**: iPhone apps cannot set a Discord status (Discord only allows that from a computer). Possible way: Seas scrobbles to Last.fm, and a Last.fm-to-Discord tool shows the song (needs a computer running, or a Discord bot)

## Next: more music
- [ ] **SoundCloud**: search and play SoundCloud songs (remixes, sped up / slowed edits, indie) next to YouTube. Unofficial access like YouTube's, so it can break when SoundCloud changes things
- [ ] **Free music sources**: Internet Archive and Jamendo (free and legal, stable, mostly lesser-known artists), in Search
- [ ] **Spotify Liked Songs**: playlists already import from a link (Library › Import). Liked Songs is private, so it needs a Spotify sign-in (a free Spotify developer app, one-time setup). Works today without that: on Spotify, select all Liked Songs, add them to a new playlist, import its link

## Later
- [ ] Rename the "ZYX" dock style (still ZYX's own design) or replace it
- [ ] Home-screen widget (what's playing, skip): needs native code, test on the phone
- [ ] Listening stats kept on the phone ("Wrapped" style)

## Done (not yet tested on a phone)
- [x] Renamed to Seas (name, app ID `com.seasplayer.app`, `seas://` links, README with credit to ZYX)
- [x] Cut off from the original author's services: server, automatic updates, crash reports, donation links, the log upload
- [x] Offline mode: no server, always a guest, no sign-in screen; Feed, Live, notifications, friend QR codes hidden
- [x] English only: Vietnamese text, language pickers and Vietnamese Home searches removed
- [x] Speed stutter fix: the music you hear no longer jumps to follow the silent timekeeping player; keeps playing through network hiccups; short silence and fade-in between songs instead of an out-of-step handoff
- [x] Slowed + reverb back on the speed slider
- [x] Bass boost: Off · Light · Strong, in the sound menu
- [x] Your own music files: Library › Add music files (MP3, M4A, FLAC, WAV...), played offline, in a "My files" playlist
- [x] Back up to a file / restore: Settings › Library
- [x] Sea theme (deep water, aqua, bubbles and fish), the theme Seas opens with
- [x] App icon and splash from the Seas art
- [x] App log and audio log in Settings (copy / share)
- [x] Cleanup: admin dashboard, Lab / Beta builds, old screenshots, release notes removed
- [x] Removed: old Z icons, Alex the mascot, online screens (Feed, Live rooms, notifications, profiles, sign-in, profile frames, donations, QR codes, people search), Trending, the device report, the halo test player, the Android build scripts
- [x] iPhone build on GitHub Actions (Actions › Build Seas for iPhone, or a commit message with `[build]`)

## Notes
- Online features can come back later: create your own Supabase project, put its URL and key in `src/backend/supabase.ts`, set `ONLINE = true` in `src/backend/online.ts`.
- Automatic app updates are off; a new version means installing the new .ipa.
- With a free Apple ID a sideloaded app stops opening after 7 days; AltStore can refresh it from your computer.
- Music from YouTube breaks YouTube's terms: fine for personal use, not for app stores.
