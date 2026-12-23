import { Theme } from './types';
import { PRESETS } from './presets';

export const defaultTheme: Theme = {
  version: 1,
  name: 'Sea',
  language: 'en',
  // Seas opens in its own Sea theme, with the theme's own aqua buttons ('' accent), not following the phone's light / dark
  preset: 'sea',
  accent: '',
  followSystem: false,
  background: { type: 'preset', color: PRESETS.sea.bg, uri: '', dim: 0.25 },
  colors: PRESETS.sea,
  // Every optional field (?:) in Theme must have a value here: merge() at launch keeps only fields present in the default
  style: 'glass',
  dot: { dark: false },
  material: { dark: false, accent: 'green' },
  pop: { theme: 'paper', followSystem: false, line: 'bold', shadow: 'short', shadowColor: 'ink', pattern: 'plain' },
  glass: { blur: 15, material: 'liquid', neon: '', lens: true }, // default: Liquid (iOS) — iOS glass on the dock, refracting glass on cards (06/12)
  buttonShape: 'square',
  effects: { ambient: { snow: true, green: true, ocean: true, sea: true, latte: true, sakura: true, meteor: true, starry: true, aurora: true, smoke: true }, meteorLevel: 1, smokeTone: 'coffee', smokeSpeed: 1 },
  dock: {
    position: 'bottom',
    items: ['home', 'search', 'library', 'settings'],
    labels: true,
    rimLight: true,
    mode: 'bar',
    style: { background: '#242424F2', radius: 28, margin: 12 },
  },
  miniPlayer: {
    anchor: { edge: 'bottom', t: 0.5 },
    collapsed: false,
    merged: false,
    style: { background: '#242424F2', rectRadius: 18 },
  },
  // look must be here: merge() keeps only fields that exist in the default theme, otherwise the chosen player style is lost at every launch
  player: { lyricLook: 'glow', look: 'classic' },
  library: { layout: 'covers2', order: [], dirA: true }, // direction A (07/12): big covers by default
  home: {
    sections: ['myPlaylists', 'recent', 'moments', 'trending', 'topArtists', 'recommended', 'playlistPicks'],
    hidden: [],
    trendingRange: 'week',
    trendingRegion: 'ZZ',
  },
};