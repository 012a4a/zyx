export type Position =
  | 'bottom' | 'top' | 'left' | 'right'
  | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export type DockPosition = Position;

// Mini player nằm tự do dọc viền màn hình: cạnh nào + vị trí dọc theo cạnh đó (0 = đầu cạnh, 1 = cuối cạnh)
export type Edge = 'top' | 'bottom' | 'left' | 'right';
export interface MiniAnchor { edge: Edge; t: number }

// 'live' (07/12) is an action on the dock, not a screen: it opens "start a live room"; Settings left the dock
export type TabId = 'home' | 'search' | 'library' | 'settings' | 'player' | 'live';
// Các khối của Home (thứ tự trong home.sections = thứ tự hiển thị)
// 'feed' left Home's sections on 27/11: it is now Home's Community tab
export type HomeSection = 'myPlaylists' | 'recent' | 'moments' | 'trending' | 'topArtists' | 'recommended' | 'playlistPicks';
export type TrendingRange = 'week' | 'month' | 'year';
// ZZ = global; otherwise an ISO country code (09/12: any country, it follows data/country.ts). YouTube Music has a
// chart for about 60 countries; a country without one falls back to the global chart (data/homeData.ts)
export type TrendingRegion = string;
export type LibraryLayout = 'list' | 'columns' | 'covers2' | 'covers3';
// Dock dạng thanh hoặc kiểu Apple Music (dạng bubble góc dưới đã bỏ)
export type DockMode = 'bar' | 'apple' | 'zyx'; // zyx: thanh tab bo góc vuông + bong bóng mini player cố định + thanh Search nhỏ phía trên
export type _DockModeNote = never; // apple: kiểu Apple Music (thanh tab + nút tìm kiếm tròn + mini player viên thuốc)
export type Side = 'left' | 'right';
// Kiểu hiện lời bài hát: phát sáng (Apple Music), karaoke (tô dần theo nhạc), nảy chữ
// 'space' (test, 12/12): words hanging in a starry sky with a travelling camera; only the Halo player draws it for now
export type LyricLook = 'glow' | 'karaoke' | 'bounce' | 'space';
// Kiểu màn player: classic = ảnh bìa lớn (kiểu Spotify / Apple Music) · vinyl = đĩa than một góc (VinylPlayer)
export type PlayerLook = 'classic' | 'vinyl' | 'halo'; // halo: small cover with the time as a ring around it (HaloPlayer)
// What the Halo player lies on: the cover's colours, the Dot / Material / Pop looks, or plain black / white
export type HaloBg = 'album' | 'dot' | 'material' | 'pop' | 'black' | 'white';
// Look of the whole app: glass (blur, the original Seas look) or pop (neo-brutalism: flat colours, thick outlines, no blur)
export type UiStyle = 'glass' | 'pop' | 'dot' | 'material'; // dot, material: flat styles (theme/skin.ts)

import type { AccentId } from './accents';
import type { Language } from '../i18n/strings';
import type { AmbientPresetId, Palette, ThemePresetId } from './presets';
import type { SmokeTone } from './smokeTones';
import type { PopSettings } from './pop';
import type { GlassMaterial, LensMaterial } from '../components/glass/materials';

// Nền của app: theo bộ màu, ảnh (cả GIF) hoặc video người dùng chọn
export type BackgroundType = 'preset' | 'image' | 'video';

export interface Theme {
  version: number;
  name: string;
  language: Language; // ngôn ngữ giao diện
  preset: ThemePresetId; // bộ màu đang dùng
  // Button colour (accents.ts id). '' = the theme's own accent (saves from before 07/12 that picked a coloured theme)
  accent: string;
  followSystem: boolean; // true: tự theo sáng/tối của điện thoại (Light ↔ Dark), preset được tính lại theo điện thoại
  // color: màu nền của bộ màu (tính tự động). uri: file ảnh/video ('' = chưa có). dim: độ tối phủ lên ảnh/video cho dễ đọc chữ (0..0.8)
  background: { type: BackgroundType; color: string; uri: string; dim: number };
  colors: Palette; // tính tự động từ preset, không tự sửa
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
  // Hiệu ứng nền của từng bộ: tuyết rơi (Snow), lá rơi (Green), bong bóng + cá (Ocean), hạt cà phê (Latte)
  // meteorLevel: mật độ sao băng của bộ Mưa sao băng (0 = ít, 1 = vừa, 2 = nhiều, 3 = bão sao băng)
  // smokeTone: dải màu của bộ Khói màu · smokeSpeed: tốc độ khói (0.3 = rất chậm … 2 = nhanh)
  effects: { ambient: Record<AmbientPresetId, boolean>; meteorLevel?: number; smokeTone?: SmokeTone; smokeSpeed?: number };
  dock: {
    position: Position;
    items: TabId[];
    labels: boolean; // hiện chữ dưới icon (Trang chủ, Tìm kiếm...)
    rimLight?: boolean; // ánh sáng ở viền trên / dưới của tấm kính dock (mặc định bật)
    mode: DockMode;
    style: { background: string; radius: number; margin: number };
  };
  miniPlayer: {
    anchor: MiniAnchor;
    collapsed: boolean; // đang thu nhỏ thành bubble (chỉ còn ảnh album)
    merged: boolean;
    style: { background: string; rectRadius: number };
  };
  library: { layout: LibraryLayout; order: string[]; dirA: boolean /* moved to the big-cover grid once (07/12) */ };
  player: { lyricLook: LyricLook; look?: PlayerLook; haloBg?: HaloBg };
  home: { sections: HomeSection[]; hidden: HomeSection[]; trendingRange: TrendingRange; trendingRegion: TrendingRegion };
}