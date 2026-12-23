// Built-in palettes. Every screen (except Player) takes its colors from here via theme.colors.
// New palette: add the id to ThemePresetId, an entry to PRESETS and the name to PRESET_ORDER.

export type ThemePresetId = 'dark' | 'light' | 'green' | 'ocean' | 'sea' | 'latte' | 'snow' | 'sakura' | 'meteor' | 'starry' | 'aurora' | 'smoke' | 'cover';

// Sets with a continuously running background effect (toggled by the Background effect switch, remembered per set)
export type AmbientPresetId = 'snow' | 'green' | 'ocean' | 'sea' | 'latte' | 'sakura' | 'meteor' | 'starry' | 'aurora' | 'smoke';
export const AMBIENT_PRESETS: AmbientPresetId[] = ['snow', 'green', 'ocean', 'sea', 'latte', 'sakura', 'meteor', 'starry', 'aurora', 'smoke'];

export interface Palette {
  bg: string; // app background
  surface: string; // cards, cells, secondary buttons (solid)
  card: string; // list cards when the background is an image/video (partly transparent)
  text: string;
  textSecondary: string;
  accent: string; // accent: play button, selected item...
  accentText: string; // accent for TEXT / small icons on bg or surface (same as accent except Pop light themes, which need a darker shade)
  onAccent: string; // text / icons placed on the accent
  border: string;
  skeleton: string; // placeholder while loading
  glass: string; // tint over the frosted glass (dock, mini player, popups), used when a fixed color is needed
  glassRgb: string; // base color of the glass tint ("r,g,b"), strength follows the Glass blur slider
  glassTint: 'dark' | 'light'; // frosted glass tone
  statusBar: 'light-content' | 'dark-content';
  switchOff: string; // switch background when off
}

export const PRESETS: Record<ThemePresetId, Palette> = {
  dark: {
    bg: '#000000',
    surface: '#181818',
    card: 'rgba(24,24,24,0.55)',
    text: '#FFFFFF',
    textSecondary: '#B3B3B3',
    accent: '#1DB954',
    accentText: '#1DB954',
    onAccent: '#000000',
    border: 'rgba(255,255,255,0.12)',
    skeleton: 'rgba(255,255,255,0.08)',
    glass: 'rgba(30,30,30,0.55)',
    glassRgb: '30,30,30',
    glassTint: 'dark',
    statusBar: 'light-content',
    switchOff: '#3A3A3A',
  },
  light: {
    bg: '#F7F7F7',
    surface: '#FFFFFF',
    card: 'rgba(255,255,255,0.6)',
    text: '#121212',
    textSecondary: '#555555',
    accent: '#12833A',
    accentText: '#12833A',
    onAccent: '#FFFFFF',
    border: 'rgba(0,0,0,0.1)',
    skeleton: 'rgba(0,0,0,0.07)',
    glass: 'rgba(255,255,255,0.6)',
    glassRgb: '255,255,255',
    glassTint: 'light',
    statusBar: 'dark-content',
    switchOff: '#D0D0D0',
  },
  // Dark forest green (background #1E321E like the falling-leaves sample), bright green leaves stand out, light text
  green: {
    bg: '#1E321E',
    surface: '#284228',
    card: 'rgba(40,66,40,0.6)',
    text: '#EAF6E6',
    textSecondary: '#A6C4A0',
    accent: '#7ACD57',
    accentText: '#7ACD57',
    onAccent: '#0D1F0B',
    border: 'rgba(200,240,190,0.14)',
    skeleton: 'rgba(200,240,190,0.08)',
    glass: 'rgba(30,50,30,0.55)',
    glassRgb: '30,50,30',
    glassTint: 'dark',
    statusBar: 'light-content',
    switchOff: '#3A5A3A',
  },
  // Sea (Seas' own theme, the one it opens with): the deep water of the app art, a sea-glass aqua for buttons.
  // text on bg about 16:1, textSecondary about 8:1
  sea: {
    bg: '#061A24',
    surface: '#0C2A38',
    card: 'rgba(12,42,56,0.6)',
    text: '#E6F6F8',
    textSecondary: '#94BCC6',
    accent: '#5ED6C8',
    accentText: '#5ED6C8',
    onAccent: '#04201C',
    border: 'rgba(170,230,240,0.14)',
    skeleton: 'rgba(170,230,240,0.08)',
    glass: 'rgba(10,36,48,0.55)',
    glassRgb: '10,36,48',
    glassTint: 'dark',
    statusBar: 'light-content',
    switchOff: '#24485A',
  },
  ocean: {
    bg: '#E8F1FB',
    surface: '#D3E4F7',
    card: 'rgba(211,228,247,0.6)',
    text: '#0C3B6E',
    textSecondary: '#2F5A88',
    accent: '#1760B8',
    accentText: '#1760B8',
    onAccent: '#FFFFFF',
    border: 'rgba(12,59,110,0.15)',
    skeleton: 'rgba(12,59,110,0.08)',
    glass: 'rgba(211,228,247,0.6)',
    glassRgb: '211,228,247',
    glassTint: 'light',
    statusBar: 'dark-content',
    switchOff: '#B5CDEA',
  },
  latte: {
    bg: '#F3EBDD',
    surface: '#E8DCC6',
    card: 'rgba(232,220,198,0.6)',
    text: '#4A3426',
    textSecondary: '#664B38',
    accent: '#875330',
    accentText: '#875330',
    onAccent: '#FFFFFF',
    border: 'rgba(74,52,38,0.15)',
    skeleton: 'rgba(74,52,38,0.08)',
    glass: 'rgba(232,220,198,0.6)',
    glassRgb: '232,220,198',
    glassTint: 'light',
    statusBar: 'dark-content',
    switchOff: '#D6C6AA',
  },
  snow: {
    bg: '#F4F8FC',
    surface: '#FFFFFF',
    card: 'rgba(255,255,255,0.65)',
    text: '#0F2A44',
    textSecondary: '#4A6179',
    accent: '#2A6DAE',
    accentText: '#2A6DAE',
    onAccent: '#FFFFFF',
    border: 'rgba(15,42,68,0.12)',
    skeleton: 'rgba(15,42,68,0.07)',
    glass: 'rgba(255,255,255,0.6)',
    glassRgb: '255,255,255',
    glassTint: 'light',
    statusBar: 'dark-content',
    switchOff: '#C9D6E3',
  },
  // Cherry blossom: powder pink, deep plum text
  sakura: {
    bg: '#FCEFF3',
    surface: '#F8DCE5',
    card: 'rgba(252,236,241,0.72)',
    text: '#5A2A3C',
    textSecondary: '#7A4860',
    accent: '#B83A62',
    accentText: '#B83A62',
    onAccent: '#FFFFFF',
    border: 'rgba(90,42,60,0.14)',
    skeleton: 'rgba(90,42,60,0.08)',
    glass: 'rgba(252,228,236,0.62)',
    glassRgb: '252,228,236',
    glassTint: 'light',
    statusBar: 'dark-content',
    switchOff: '#EBC4D1',
  },
  // Meteor shower: dark blue night sky, pale blue-violet accent like starlight
  meteor: {
    bg: '#070B1A',
    surface: '#141B36',
    card: 'rgba(20,27,54,0.62)',
    text: '#EEF1FF',
    textSecondary: '#9CA7CC',
    accent: '#9DB4FF',
    accentText: '#9DB4FF',
    onAccent: '#0A0F24',
    border: 'rgba(200,210,255,0.14)',
    skeleton: 'rgba(200,210,255,0.08)',
    glass: 'rgba(16,22,46,0.58)',
    glassRgb: '16,22,46',
    glassTint: 'dark',
    statusBar: 'light-content',
    switchOff: '#2A3458',
  },
  // Starry sky (astronomy style): indigo sky with violet nebula, lavender accent like starlight
  starry: {
    bg: '#0B0F2E',
    surface: '#161B45',
    card: 'rgba(22,27,69,0.6)',
    text: '#EEF0FF',
    textSecondary: '#A3A9D6',
    accent: '#AFC0FF',
    accentText: '#AFC0FF',
    onAccent: '#0B0F2E',
    border: 'rgba(175,192,255,0.14)',
    skeleton: 'rgba(175,192,255,0.08)',
    glass: 'rgba(18,22,60,0.55)',
    glassRgb: '18,22,60',
    glassTint: 'dark',
    statusBar: 'light-content',
    switchOff: '#2A3060',
  },
  // Aurora: dark blue night sky, jade green accent like the aurora band
  aurora: {
    bg: '#04101A',
    surface: '#0D1D2A',
    card: 'rgba(13,29,42,0.62)',
    text: '#E8FBF3',
    textSecondary: '#8DB3A8',
    accent: '#5CF2B0',
    accentText: '#5CF2B0',
    onAccent: '#03140D',
    border: 'rgba(160,255,220,0.14)',
    skeleton: 'rgba(160,255,220,0.08)',
    glass: 'rgba(10,26,36,0.58)',
    glassRgb: '10,26,36',
    glassTint: 'dark',
    statusBar: 'light-content',
    switchOff: '#1E3A44',
  },
  // Color smoke: animated smoke background (shader), coffee palette by default. Background / cards / glass / accent follow the user's chosen palette (smokeTones.ts)
  smoke: {
    bg: '#120905',
    surface: '#2C160B',
    card: 'rgba(44,22,11,0.58)',
    text: '#FBF4EC',
    textSecondary: '#C9B5A4',
    accent: '#E8A862',
    accentText: '#E8A862',
    onAccent: '#1A0E06',
    border: 'rgba(255,240,225,0.13)',
    skeleton: 'rgba(255,240,225,0.08)',
    glass: 'rgba(39,20,8,0.55)',
    glassRgb: '39,20,8',
    glassTint: 'dark',
    statusBar: 'light-content',
    switchOff: '#3E2410',
  },
  // From cover art: base palette (dark); while playing, background + accent come from the playing song's cover (coverTint.ts)
  cover: {
    bg: '#101014',
    surface: '#1C1C22',
    card: 'rgba(28,28,34,0.6)',
    text: '#F5F5F7',
    textSecondary: '#ABABB5',
    accent: '#E0E0E6',
    accentText: '#E0E0E6',
    onAccent: '#101014',
    border: 'rgba(255,255,255,0.12)',
    skeleton: 'rgba(255,255,255,0.08)',
    glass: 'rgba(24,24,30,0.58)',
    glassRgb: '24,24,30',
    glassTint: 'dark',
    statusBar: 'light-content',
    switchOff: '#3A3A44',
  },
};

export const PRESET_ORDER: ThemePresetId[] = ['sea', 'dark', 'light', 'green', 'ocean', 'latte', 'snow', 'sakura', 'meteor', 'starry', 'aurora', 'smoke', 'cover'];
