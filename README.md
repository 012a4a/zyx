# Seas

**A music player for iPhone and Android that cares how your music looks as much as how it sounds.**

## Features

- **Vinyl player**: the album spins on a record, with a curved time bar around it and a smoke background tinted by the album art.
- **Live themes**: Smoke, Snow, Sakura, Aurora, Rain, Neon, Starry and more, each with its own moving background.
- **Glass dock**: a glass tab bar with a sliding highlight, and a vertical dock with a pill-shaped mini player when you turn your phone sideways.
- **Lyrics** while you listen.
- **Offline listening**: download a whole album or playlist with one tap.
- **Built-in log**: send a bug report in a few taps.

## Build from source

You'll need Node.js 22. iOS builds need a Mac with Xcode; Android builds need JDK 17 and the Android SDK.

```bash
git clone https://github.com/012a4a/zyx.git
cd zyx
npm ci
npx expo run:android   # or: npx expo run:ios
```

Seas is built with Expo and React Native.

## Credits

Seas is a fork of [ZYX](https://github.com/henrywizzrd/zyx) by Henry Wizzrd, used under the MIT license.

## License

[MIT](LICENSE). The original copyright notice (© Henry Wizzrd) is kept as the license requires.
