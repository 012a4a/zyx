export type Position =
  | 'bottom' | 'top' | 'left' | 'right'
  | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

// Mini player moves freely along the screen edge: which edge + position along it (0 = start of edge, 1 = end)
export type Edge = 'top' | 'bottom' | 'left' | 'right';
export interface MiniAnchor { edge: Edge; t: number }

// 'live' (07/12) is an action on the dock, not a screen: it opens "start a live room"; Settings left the dock
export type TabId = 'home' | 'search' | 'library' | 'settings' | 'player' | 'live';
// Home blocks (order in home.sections = display order)
// 'feed' left Home's sections on 27/11: it is now Home's Community tab
export type HomeSection = 'myPlaylists' | 'recent' | 'moments' | 'trending' | 'topArtists' | 'recommended' | 'playlistPicks';
export type TrendingRange = 'week' | 'month' | 'year';
// ZZ = global; otherwise an ISO country code (09/12: any country, it follows data/country.ts). YouTube Music has a
// chart for about 60 countries; a country without one falls back to the global chart (data/homeData.ts)
export type TrendingRegion = string;
export type LibraryLayout = 'list' | 'columns' | 'covers2' | 'covers3';
// Bar dock or Apple Music style (the bottom-corner bubble style was removed)
type DockMode = 'bar' | 'apple' | 'zyx';
// Lyrics style: glow (Apple Music), karaoke (fills along with the music), bouncing words
// 'space' (test, 12/12): words hanging in a starry sky with a travelling camera; only the Halo player draws it for now
type LyricLook = 'glow' | 'karaoke' | 'bounce' | 'space';
// Player style: classic = big cover (Spotify / Apple Music style) · vinyl = vinyl disc in a corner (VinylPlayer)
type PlayerLook = 'classic' | 'vinyl';
// What the Halo player lies on: the cover's colours, the Dot / Material / Pop looks, or plain black / white
type HaloBg = 'album' | 'dot' | 'material' | 'pop' | 'black' | 'white';
// Look of the whole app: glass (blur, the original Seas look) or pop (neo-brutalism: flat colours, thick outlines, no blur)
type UiStyle = 'glass' | 'pop' | 'dot' | 'material'; // dot, material: flat styles (theme/skin.ts)

import type { AccentId } from './accents';
import type { Language } from '../i18n/strings';
import type { AmbientPresetId, Palette, ThemePresetId } from './presets';
import type { SmokeTone } from './smokeTones';
import type { PopSettings } from './pop';
import type { GlassMaterial, LensMaterial } from '../components/glass/materials';

// App background: from the palette, an image (GIF too) or a video the user picked
export type BackgroundType = 'preset' | 'image' | 'video';

export interface Theme {
  version: number;
  name: string;
  language: Language; // UI language
  preset: ThemePresetId; // palette in use
  // Button colour (accents.ts id). '' = the theme's own accent (saves from before 07/12 that picked a coloured theme)
  accent: string;
  followSystem: boolean; // true: follow the phone's light/dark (Light ↔ Dark), preset recomputed from the phone
  // color: palette background color (automatic). uri: image/video file ('' = none). dim: darkening over the image/video for readable text (0..0.8)
  background: { type: BackgroundType; color: string; uri: string; dim: number };
  colors: Palette; // computed from the preset, don't edit
  style: UiStyle; // Theme Studio → Default (glass) / Pop
  pop: PopSettings; // Pop's own theme + look options (glass keeps preset / glass / effects)
  material: { dark: boolean; accent: AccentId }; // Material's own light / dark and seed colour
  dot: { dark: boolean }; // Dot's own light / dark, not tied to the Default themes (11/12)
  glass: { blur: number; material?: GlassMaterial; neon?: string; lens?: boolean; rim?: boolean; cardsIos?: boolean; cardLook?: LensMaterial };
  // Liquid (iOS): iOS glass only on floating controls (dock, mini player, Live/Song/Feed, top buttons); cards in pages use
  // cardLook (a Skia look) so the iOS glass can see them through itself. cardsIos: iOS glass on the cards too (06/12)
  // lens: refraction on/off; rim: Liquid (iOS) white edge on/off (Theme Studio, 05/12)
  // material: one of the 8 looks from the lens test page, or Neon (see components/glass/materials.ts)
  buttonShape: 'square' | 'round'; // Theme Studio → Button shape (Tyson 05/12)
  // Background effect per set: snowfall (Snow), falling leaves (Green), bubbles + fish (Ocean), coffee beans (Latte)
  // meteorLevel: meteor density of the Meteor shower set (0 = few, 1 = medium, 2 = many, 3 = meteor storm)
  // smokeTone: palette of the Color smoke set · smokeSpeed: smoke speed (0.3 = very slow … 2 = fast)
  effects: { ambient: Record<AmbientPresetId, boolean>; meteorLevel?: number; smokeTone?: SmokeTone; smokeSpeed?: number };
  dock: {
    position: Position;
    items: TabId[];
    labels: boolean; // show text under icons (Home, Search...)
    rimLight?: boolean; // light along the top / bottom rim of the dock glass (on by default)
    mode: DockMode;
    style: { background: string; radius: number; margin: number };
  };
  miniPlayer: {
    anchor: MiniAnchor;
    collapsed: boolean; // shrunk into a bubble (album image only)
    merged: boolean;
    style: { background: string; rectRadius: number };
  };
  library: { layout: LibraryLayout; order: string[]; dirA: boolean /* moved to the big-cover grid once (07/12) */ };
  player: { lyricLook: LyricLook; look?: PlayerLook; haloBg?: HaloBg };
  home: { sections: HomeSection[]; hidden: HomeSection[]; trendingRange: TrendingRange; trendingRegion: TrendingRegion };
}