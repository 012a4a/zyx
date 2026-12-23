import { ACCENTS, isAccentId, isLightBg, type AccentId } from './accents';
import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { isLens as isLensLook, migrateMaterial, type GlassMaterial, type LensMaterial } from '../components/glass/materials';
import { noteOrientation } from '../components/rotateEnter';
import { Appearance, useColorScheme, View } from 'react-native';
import { useScreenSize } from '../components/ScreenSize';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { themeBridge } from '../data/backup';
import { defaultTheme } from './defaultTheme';
import { AmbientPresetId, PRESETS, ThemePresetId } from './presets';
import { CoverTint, useCoverTint } from './coverTint';
import { smokePalette, SMOKE_TONES, type SmokeTone } from './smokeTones';
import { POP_LINES, POP_PATTERNS, POP_SHADOW_COLORS, POP_SHADOWS, POP_THEME_ORDER, POP_THEMES, popSystemTheme, setPopMode, shapeMode, type PopSettings } from './pop';
import { isSkin, setSkinMode, skinPalette } from './skin';
import { fontEpoch } from './fonts';
import { log as appLog } from '../data/applog';
import { setAutoLensHandler, setAutoLensState } from '../components/glass/autoLens';
import { Edge, HomeSection, LibraryLayout, MiniAnchor, Position, TabId, Theme, TrendingRange } from './types';
import { deviceCountry, deviceTrendingRegion } from './deviceRegion';
import { useCountry } from '../data/country';
import { rebaseAppFile } from '../data/files';
import type { TrendingRegion } from './types';

const STORAGE_KEY = 'zyx:theme';

const POSITIONS: Position[] = [
  'bottom', 'top', 'left', 'right',
  'top-left', 'top-right', 'bottom-left', 'bottom-right',
];
const EDGES: Edge[] = ['top', 'bottom', 'left', 'right'];
const TABS: TabId[] = ['home', 'search', 'library', 'live'];
const SECTIONS: HomeSection[] = ['myPlaylists', 'recent', 'moments', 'trending', 'topArtists', 'recommended', 'playlistPicks']; // Seas: 'trending' is now "Your top songs", from this phone's plays // saved 'feed' is dropped: it is Home's Community tab now
const RANGES: TrendingRange[] = ['week', 'month', 'year'];
const LANGS = ['en'] as const; // a theme saved with another language falls back to English
const BG_TYPES = ['preset', 'image', 'video'] as const;
const clampN = (v: number, lo: number, hi: number, d: number) => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);

// Colors are always recomputed from the chosen palette (saved colors aren't trusted, so changing a palette in code updates the app)
function derive(t: Theme): Theme {
  // The old 'blue' set is now 'ocean'
  const id = (t.preset as string) === 'blue' ? 'ocean' : t.preset;
  const preset: ThemePresetId = id in PRESETS ? id : defaultTheme.preset;
  // Color smoke: background / cards / glass / accent follow the chosen palette ('cover' then has withCover tint it with the cover later)
  const tone = t.effects?.smokeTone;
  const palette = preset === 'smoke' && tone && tone !== 'cover' ? { ...PRESETS.smoke, ...smokePalette(tone) } : PRESETS[preset];
  // Image/video background: cards use partly transparent colors to show the background (looks like glass, scrolling stays smooth)
  // Pop: its own flat palette (light or dark like the chosen preset); background media and effects are not drawn
  if (t.style === 'pop') {
    const pop = POP_THEMES[t.pop.theme] ?? POP_THEMES.paper;
    return { ...t, preset, colors: pop, background: { ...t.background, color: pop.bg } };
  }
  // Dot / Material: a flat palette too. Light or dark follows the Glass theme the user has; Material grows its whole
  // palette from the button colour picked in Appearance (green when a cover theme has no fixed colour)
  if (isSkin(t.style)) {
    const seed = ACCENTS[isAccentId(t.material?.accent) ? t.material.accent : 'green'].dark.accent;
    const skin = skinPalette(t.style, t.style === 'dot' ? t.dot?.dark === true : t.material?.dark === true, seed);
    return { ...t, preset, colors: skin.colors, background: { ...t.background, color: skin.colors.bg } };
  }
  const media = t.background.type !== 'preset' && !!t.background.uri;
  // Button colour picked in Appearance (not for the cover themes: their accent comes from the cover)
  const pick = isAccentId(t.accent) && preset !== 'cover' && !(preset === 'smoke' && tone === 'cover') ? ACCENTS[t.accent][isLightBg(palette.bg) ? 'light' : 'dark'] : null;
  const base = pick ? { ...palette, ...pick } : palette;
  const colors = { ...(media ? { ...base, surface: base.card } : base), accentText: base.accent };
  return { ...t, preset, colors, background: { ...t.background, color: palette.bg } };
}
// "From cover art" set: tint the base palette with colors from the playing song's cover
// Whether the theme's colours follow the cover (the Pop player reads the cover colour on its own, see useCoverTint)
export function themeUsesCover(t: Pick<Theme, 'preset' | 'style' | 'effects'>): boolean {
  const smokeCover = t.preset === 'smoke' && t.effects.smokeTone === 'cover';
  return (t.preset === 'cover' || smokeCover) && t.style === 'glass';
}
function withCover(t: Theme, tint: CoverTint | null): Theme {
  if (!themeUsesCover(t) || !tint) return t;
  const media = t.background.type !== 'preset' && !!t.background.uri;
  const colors = { ...t.colors, ...tint, accentText: tint.accent ?? t.colors.accent, surface: media ? tint.card : tint.surface };
  return { ...t, colors, background: { ...t.background, color: tint.bg } };
}

// Palette matching the phone's light/dark mode
export const systemPreset = (scheme: string | null | undefined): ThemePresetId => (scheme === 'light' ? 'light' : 'dark');

const LIBRARY_LAYOUTS: LibraryLayout[] = ['list', 'columns', 'covers2', 'covers3'];

// Old saves have miniPlayer.position (8 fixed spots): convert to a free position along the edge
function migrate(saved: unknown): unknown {
  // Saves from before the "Follow system" option: keep the palette the user chose
  if (isPlainObject(saved) && !('followSystem' in saved)) saved = { ...saved, followSystem: false };
  // Library direction A (07/12): a save from before it that used the list or the old two-column cards moves to the
  // big-cover grid, once (dirA marks it done; the layout button keeps any later choice)
  if (isPlainObject(saved) && isPlainObject(saved.library) && !('dirA' in saved.library)) {
    const lay = saved.library.layout;
    saved = { ...saved, library: { ...saved.library, dirA: true, layout: lay === 'list' || lay === 'columns' ? 'covers2' : lay } };
  }
  // Saves from before the button colour (07/12): a coloured theme (Ocean, Sakura...) keeps its own accent; Dark / Light
  // were green anyway
  if (isPlainObject(saved) && !('accent' in saved)) {
    const p = saved.preset;
    saved = { ...saved, accent: saved.followSystem || p === 'dark' || p === 'light' ? 'green' : '' };
  }
  if (!isPlainObject(saved) || !isPlainObject(saved.miniPlayer)) return saved;
  const mp = saved.miniPlayer;
  if (mp.anchor || typeof mp.position !== 'string') return saved;
  const map: Record<string, MiniAnchor> = {
    bottom: { edge: 'bottom', t: 0.5 }, top: { edge: 'top', t: 0.5 },
    left: { edge: 'left', t: 0.5 }, right: { edge: 'right', t: 0.5 },
    'top-left': { edge: 'left', t: 0 }, 'top-right': { edge: 'right', t: 0 },
    'bottom-left': { edge: 'left', t: 1 }, 'bottom-right': { edge: 'right', t: 1 },
  };
  const anchor = map[mp.position];
  return anchor ? { ...saved, miniPlayer: { ...mp, anchor } } : saved;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

// Merge the save into the default: missing fields take the default, wrong types are dropped.
// So adding new theme fields later keeps old saves working.
function merge<T>(base: T, saved: unknown): T {
  if (isPlainObject(base)) {
    const src = isPlainObject(saved) ? saved : {};
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(base)) {
      out[key] = merge((base as Record<string, unknown>)[key], src[key]);
    }
    return out as T;
  }
  if (Array.isArray(base)) return (Array.isArray(saved) ? saved : base) as T;
  return (typeof saved === typeof base ? saved : base) as T;
}

function sanitizePop(p: PopSettings): PopSettings {
  const d = defaultTheme.pop;
  const pick = <T,>(v: T, list: T[], dv: T) => (list.includes(v) ? v : dv);
  return {
    theme: pick(p.theme, POP_THEME_ORDER, d.theme),
    followSystem: !!p.followSystem,
    line: pick(p.line, POP_LINES, d.line),
    shadow: pick(p.shadow, POP_SHADOWS, d.shadow),
    shadowColor: pick(p.shadowColor, POP_SHADOW_COLORS, d.shadowColor),
    pattern: pick(p.pattern, POP_PATTERNS, d.pattern),
  };
}

// Block invalid values (e.g. a hand-edited save file or one from an old version)
function sanitize(t: Theme): Theme {
  const d = defaultTheme;
  // 07/12: Settings moved into the avatar menu; a saved dock that had it gets Live (+) in its place.
  // Without a server there is no Live: Settings takes its place
  const items = t.dock.items.map((i) => (i === 'live' ? 'settings' : i)).filter((i, k, a) => TABS.includes(i) && a.indexOf(i) === k);
  // Keep the saved order, drop unknown blocks (old versions), append new blocks not yet present
  const kept = t.home.sections.filter((s, i, a) => SECTIONS.includes(s) && a.indexOf(s) === i);
  // A block added in a later version goes in right after the block it follows in SECTIONS (Top artists after Trending),
  // not at the very end
  const sections = kept.length
    ? SECTIONS.filter((s) => !kept.includes(s)).reduce((list, s) => {
        const before = SECTIONS.slice(0, SECTIONS.indexOf(s)).reverse().find((b) => list.includes(b));
        const at = before ? list.indexOf(before) + 1 : 0;
        return [...list.slice(0, at), s, ...list.slice(at)];
      }, kept)
    : d.home.sections;
  return derive({
    ...t,
    background: {
      ...t.background,
      type: (BG_TYPES as readonly string[]).includes(t.background.type) ? t.background.type : 'preset',
      uri: typeof t.background.uri === 'string' ? rebaseAppFile(t.background.uri) : '',
      dim: clampN(t.background.dim, 0, 0.8, d.background.dim),
    },
    style: t.style === 'pop' || isSkin(t.style) ? t.style : 'glass',
    pop: sanitizePop(t.pop),
    dot: { dark: t.dot?.dark === true },
    material: { dark: t.material?.dark === true, accent: isAccentId(t.material?.accent) ? t.material.accent : 'green' },
    glass: {
      blur: clampN(t.glass.blur, 0, 100, d.glass.blur),
      // 27/11: 'matte' was renamed to 'frost', and 'smoke' was removed (moved to 'frost')
      // 05/12: the 8 lens looks; older ids are mapped (Glow 'clear' → glow, Frosted 'frost' / 'matte' / 'smoke' → frosted)
      // 06/12: only Liquid (iOS), Frosted and Neon are offered; a theme on another look becomes Liquid with that look kept for cards
      material: ((m) => (m === 'liquid' || m === 'frosted' || m === 'neon' ? m : 'liquid'))(migrateMaterial(t.glass.material, d.glass.material ?? 'liquid')),
      lens: t.glass.lens !== false,
      rim: t.glass.rim !== false,
      // 06/12: off by default (iOS glass cannot see other iOS glass under it, so the dock showed only the background)
      cardsIos: t.glass.cardsIos === true,
      cardLook: ((m) => (isLensLook(m) && m !== 'frosted' ? m : isLensLook(t.glass.cardLook) ? t.glass.cardLook : 'ios'))(migrateMaterial(t.glass.material, 'liquid')),
      neon: typeof t.glass.neon === 'string' && /^(#[0-9a-fA-F]{6})?$/.test(t.glass.neon) ? t.glass.neon : '',
    },
    buttonShape: t.buttonShape === 'round' ? 'round' : 'square',
    effects: {
      ...t.effects,
      meteorLevel: clampN(t.effects.meteorLevel ?? 1, 0, 3, 1),
      smokeTone: SMOKE_TONES.includes(t.effects.smokeTone as SmokeTone) ? t.effects.smokeTone : 'coffee',
      smokeSpeed: clampN(t.effects.smokeSpeed ?? 1, 0.3, 2, 1),
    },
    language: (LANGS as readonly string[]).includes(t.language) ? t.language : d.language,
    dock: {
      ...t.dock,
      position: POSITIONS.includes(t.dock.position) ? t.dock.position : d.dock.position,
      items: items.length ? items : d.dock.items,
      // bubble dock removed: bubble users switch to the Apple Music style (closest: compact tabs at the bottom)
      mode: (t.dock.mode as string) === 'bubble' || t.dock.mode === 'apple' ? 'apple' : t.dock.mode === 'zyx' ? 'zyx' : 'bar',
    },
    miniPlayer: {
      ...t.miniPlayer,
      anchor: {
        edge: EDGES.includes(t.miniPlayer.anchor.edge) ? t.miniPlayer.anchor.edge : d.miniPlayer.anchor.edge,
        t: Number.isFinite(t.miniPlayer.anchor.t) ? Math.max(0, Math.min(1, t.miniPlayer.anchor.t)) : d.miniPlayer.anchor.t,
      },
    },
    player: {
      lyricLook: (['glow', 'karaoke', 'bounce', 'space'] as const).includes(t.player.lyricLook) ? t.player.lyricLook : 'glow',
      look: t.player.look === 'vinyl' ? 'vinyl' : 'classic', // a saved 'halo' (ZYX Lab) is the classic player
      haloBg: (['album', 'dot', 'material', 'pop', 'black', 'white'] as const).includes(t.player.haloBg as never) ? t.player.haloBg : 'album',
    },
    library: {
      ...t.library,
      layout: LIBRARY_LAYOUTS.includes(t.library.layout) ? t.library.layout : d.library.layout,
      order: t.library.order.filter((id) => typeof id === 'string'),
    },
    home: {
      ...t.home,
      sections,
      hidden: t.home.hidden.filter((s) => SECTIONS.includes(s)),
      trendingRange: RANGES.includes(t.home.trendingRange) ? t.home.trendingRange : d.home.trendingRange,
      trendingRegion: /^[A-Z]{2}$/.test(t.home.trendingRegion ?? '') ? t.home.trendingRegion : d.home.trendingRegion,
    },
  });
}

interface ThemeContextValue {
  theme: Theme;
  landscape: boolean; // screen is in landscape
  setTheme: (t: Theme) => void;
  resetTheme: () => void;
  setDockPosition: (p: Position) => void;
  setDockLabels: (on: boolean) => void;
  setDockRimLight: (on: boolean) => void;
  setDockMode: (m: Theme['dock']['mode']) => void;
  setLyricLook: (l: Theme['player']['lyricLook']) => void;
  setPlayerLook: (l: NonNullable<Theme['player']['look']>) => void;
  setHaloBg: (b: NonNullable<Theme['player']['haloBg']>) => void;
  setMiniPlayerAnchor: (a: MiniAnchor) => void;
  setMiniPlayerCollapsed: (c: boolean) => void;
  setMerged: (merged: boolean) => void;
  setLibraryLayout: (l: LibraryLayout) => void;
  setLibraryOrder: (ids: string[]) => void;
  setHome: (patch: Partial<Theme['home']>) => void;
  setLanguage: (l: Theme['language']) => void;
  setPreset: (id: ThemePresetId, followSystem?: boolean) => void;
  setBackground: (patch: Partial<Theme['background']>) => void;
  setGlassBlur: (blur: number) => void;
  setGlassMaterial: (m: GlassMaterial) => void;
  setGlassLens: (on: boolean) => void;
  setGlassRim: (on: boolean) => void;
  setGlassCards: (on: boolean) => void;
  setGlassCardLook: (m: LensMaterial) => void;
  setButtonShape: (s: 'square' | 'round') => void;
  setGlassNeon: (c: string) => void; // neon light color ('' = theme accent)
  setStyle: (s: Theme['style']) => void; // Glass or Pop
  setPop: (patch: Partial<PopSettings>) => void; // Pop theme / look options
  setDotDark: (dark: boolean) => void; // Dot: light or dark
  setMaterial: (patch: Partial<Theme['material']>) => void; // Material: light / dark, seed colour
  setAmbient: (preset: AmbientPresetId, on: boolean) => void;
  setMeteorLevel: (level: number) => void;
  setSmokeTone: (tone: SmokeTone) => void;
  setSmokeSpeed: (speed: number) => void;
  setAccent: (id: AccentId) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

// Landscape: the dock always stands vertically against the right edge (not top / bottom since landscape is short),
// the mini player detaches from the dock and becomes a bubble in the bottom-right. Display only, NOT saved to settings:
// rotating back to portrait restores exactly what the user set
function orient(t: Theme, landscape: boolean): Theme {
  if (!landscape) return t;
  return {
    ...t,
    dock: t.dock.mode === 'bar' ? { ...t.dock, position: 'right' } : t.dock,
    miniPlayer: { ...t.miniPlayer, merged: false, collapsed: true },
  };
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const screen = useScreenSize();
  const landscape = screen.width > screen.height;
  noteOrientation(landscape); // note the rotation → screens slide into place (rotateEnter.ts)
  // New users (follow system): the app opens already matching the phone's light/dark
  // New users: Trending starts on the phone's country (if it has a chart), otherwise Global
  const [theme, setThemeState] = useState<Theme>(() =>
    derive({ ...defaultTheme, preset: systemPreset(Appearance.getColorScheme()), home: { ...defaultTheme.home, trendingRegion: deviceTrendingRegion() } })
  );
  const [ready, setReady] = useState(false);

  // 09/12 (Tyson): Trending follows the listener's country (data/country.ts) — no region picker any more. A country
  // YouTube Music has no chart for shows the global chart (the loader falls back, data/homeData.ts).
  const country = useCountry();
  useEffect(() => {
    if (!ready) return;
    const region: TrendingRegion = country || 'ZZ';
    setThemeState((t) => (t.home.trendingRegion === region ? t : { ...t, home: { ...t.home, trendingRegion: region } }));
  }, [country, ready]);

  // Read the saved theme on app open
  useEffect(() => {
    let alive = true;
    AsyncStorage.getItem(STORAGE_KEY)
      .then((raw) => {
        if (!raw || !alive) return;
        const saved = JSON.parse(raw);
        const t = sanitize(merge(defaultTheme, migrate(saved)));
        // Never picked a Trending region (saved before this setting existed): use the phone's country
        if (!saved?.home?.trendingRegion) t.home = { ...t.home, trendingRegion: deviceTrendingRegion() };
        appLog('ui', `device country: ${deviceCountry() ?? '?'} → trending ${t.home.trendingRegion}`);
        setThemeState(t);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setReady(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  // "Follow system": when the phone switches light/dark (even while the app is open) switch Light/Dark too
  const scheme = useColorScheme();
  useEffect(() => {
    if (!theme.followSystem) return;
    const want = systemPreset(scheme);
    if (theme.preset !== want) setThemeState((t) => derive({ ...t, preset: want }));
  }, [scheme, theme.followSystem, theme.preset]);
  // Pop "Light / dark: follow the phone": Paper when the phone is light, Night when it is dark
  useEffect(() => {
    if (!theme.pop.followSystem) return;
    const want = popSystemTheme(scheme);
    if (theme.pop.theme !== want) setThemeState((t) => derive({ ...t, pop: { ...t.pop, theme: want } }));
  }, [scheme, theme.pop.followSystem, theme.pop.theme]);

  // Log: the theme in use at app open (to know which theme when chasing jank)
  useEffect(() => {
    if (ready) appLog('ui', `theme: ${theme.style === 'pop' ? `pop ${theme.pop.theme} · ` : ''}${theme.preset}${theme.background.type !== 'preset' ? ` + background ${theme.background.type}` : ''}`);
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // Save whenever the theme changes (wait 300 ms to avoid constant writes)
  useEffect(() => {
    if (!ready) return;
    const id = setTimeout(() => {
      AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(theme)).catch(() => {});
    }, 300);
    return () => clearTimeout(id);
  }, [theme, ready]);

  // Back up the theme with the library (src/data/backup.ts). Background images / videos are device files → lost on reinstall, so restore uses a plain background
  const themeRef = useRef(theme);
  themeRef.current = theme;
  useEffect(() => {
    themeBridge.get = () => themeRef.current;
    themeBridge.set = (raw) => {
      try {
        const bg = raw?.background;
        if (bg && bg.type !== 'preset' && !(typeof bg.uri === 'string' && bg.uri.startsWith('http'))) raw = { ...raw, background: { ...bg, type: 'preset', uri: '' } };
        setThemeState(sanitize(merge(defaultTheme, migrate(raw))));
      } catch {}
    };
  }, []);

  // A new cover colour on every song change used to rebuild the theme even when the theme does not use it (Pop and
  // every preset except "cover"), so the whole app re-rendered on each song (~77 ms app frame + every mounted tab,
  // logs 27-30/11). Only pass the tint on when the theme actually uses it.
  const rawTint = useCoverTint();
  // weak-phone guard (autoLens.ts): refraction on + Android stuttering → turn it off once and say where to turn it back on
  useEffect(() => {
    setAutoLensState(theme.glass.lens !== false && theme.glass.material !== 'neon');
  }, [theme.glass.lens, theme.glass.material]);
  useEffect(() => {
    setAutoLensHandler(() => {
      appLog('ui', 'refraction: turned off by itself, the phone lagged a lot (20 stalls ≥250ms in 1 min)');
      setThemeState((t) => ({ ...t, glass: { ...t.glass, lens: false } }));
      try {
        (require('../components/toastBridge') as typeof import('../components/toastBridge')).showToast('studio.lensAutoOff');
      } catch {}
    });
    return () => setAutoLensHandler(null);
  }, []);
  const coverTint = themeUsesCover(theme) ? rawTint : null;
  const styleSeen = useRef(theme.style);
  const value = useMemo<ThemeContextValue>(() => {
    const patchMini = (patch: Partial<Theme['miniPlayer']>) =>
      setThemeState((t) => ({ ...t, miniPlayer: { ...t.miniPlayer, ...patch } }));

    setPopMode(theme.style === 'pop', theme.colors, theme.pop);
    if (isSkin(theme.style)) {
      const dark = !isLightBg(theme.colors.bg);
      setSkinMode(theme.style, dark, skinPalette(theme.style, dark, ACCENTS[theme.material.accent].dark.accent).look);
    } else setSkinMode(null, false, null);
    if (styleSeen.current !== theme.style) {
      styleSeen.current = theme.style;
      fontEpoch.bump(); // every Text picks its face again (components/T.tsx)
    }
    shapeMode.round = theme.buttonShape === 'round';
    return {
      theme: orient(withCover(theme, coverTint), landscape),
      landscape,
      setTheme: setThemeState,
      resetTheme: () => setThemeState((t) => ({ ...defaultTheme, language: t.language })), // keep the chosen language
      setDockPosition: (position) =>
        setThemeState((t) => ({ ...t, dock: { ...t.dock, position } })),
      setDockLabels: (labels) => setThemeState((t) => ({ ...t, dock: { ...t.dock, labels } })),
      setDockRimLight: (rimLight) => setThemeState((t) => ({ ...t, dock: { ...t.dock, rimLight } })),
      // Switching to Apple Music: the mini player detaches from the dock (that dock has its own mini player)
      setDockMode: (mode) => setThemeState((t) => ({ ...t, dock: { ...t.dock, mode }, miniPlayer: mode !== 'bar' ? { ...t.miniPlayer, merged: false } : t.miniPlayer })),
      setLyricLook: (lyricLook) => setThemeState((t) => ({ ...t, player: { ...t.player, lyricLook } })),
      setPlayerLook: (look) => setThemeState((t) => ({ ...t, player: { ...t.player, look } })),
      setHaloBg: (haloBg) => setThemeState((t) => ({ ...t, player: { ...t.player, haloBg } })),
      setMiniPlayerAnchor: (anchor) => patchMini({ anchor }),
      setMiniPlayerCollapsed: (collapsed) => patchMini({ collapsed }),
      setMerged: (merged) => patchMini({ merged }),
      setLibraryLayout: (layout) =>
        setThemeState((t) => ({ ...t, library: { ...t.library, layout } })),
      setLibraryOrder: (order) =>
        setThemeState((t) => ({ ...t, library: { ...t.library, order } })),
      setHome: (patch) => setThemeState((t) => ({ ...t, home: { ...t.home, ...patch } })),
      setLanguage: (language) => setThemeState((t) => ({ ...t, language })),
      // Picking a specific palette stops following the system; picking "Follow system" sets followSystem = true
      setPreset: (preset, followSystem = false) => {
        appLog('ui', `theme → ${preset}${followSystem ? ' (follows system)' : ''}`);
        setThemeState((t) => derive({ ...t, preset, followSystem }));
      },
      setBackground: (patch) => setThemeState((t) => derive({ ...t, background: { ...t.background, ...patch } })),
      setGlassBlur: (blur) => setThemeState((t) => ({ ...t, glass: { ...t.glass, blur: Math.max(0, Math.min(100, blur)) } })),
      setGlassMaterial: (material) => setThemeState((t) => ({ ...t, glass: { ...t.glass, material } })),
      setGlassLens: (lens) => setThemeState((t) => ({ ...t, glass: { ...t.glass, lens } })),
      setGlassRim: (rim) => setThemeState((t) => ({ ...t, glass: { ...t.glass, rim } })),
      setGlassCards: (cardsIos) => setThemeState((t) => ({ ...t, glass: { ...t.glass, cardsIos } })),
      setGlassCardLook: (cardLook) => setThemeState((t) => ({ ...t, glass: { ...t.glass, cardLook } })),
      setButtonShape: (buttonShape) => setThemeState((t) => ({ ...t, buttonShape })),
      setGlassNeon: (neon) => setThemeState((t) => ({ ...t, glass: { ...t.glass, neon } })),
      setMaterial: (patch) => {
        appLog('ui', `material → ${JSON.stringify(patch)}`);
        setThemeState((t) => derive({ ...t, material: { ...t.material, ...patch } }));
      },
      setDotDark: (dark) => {
        appLog('ui', `dot → ${dark ? 'dark' : 'light'}`);
        setThemeState((t) => derive({ ...t, dot: { dark } }));
      },
      setPop: (patch) => {
        appLog('ui', `pop → ${JSON.stringify(patch)}`);
        setThemeState((t) => derive({ ...t, pop: { ...t.pop, ...patch } }));
      },
      setStyle: (style) => {
        appLog('ui', `style → ${style}`);
        setThemeState((t) => derive({ ...t, style }));
      },
      setAmbient: (preset, on) =>
        setThemeState((t) => ({ ...t, effects: { ...t.effects, ambient: { ...t.effects.ambient, [preset]: on } } })),
      setMeteorLevel: (level) => setThemeState((t) => ({ ...t, effects: { ...t.effects, meteorLevel: Math.max(0, Math.min(3, Math.round(level))) } })),
      // derive(): changing the palette also changes the UI colors (background, accent, glass)
      setSmokeTone: (smokeTone) => setThemeState((t) => derive({ ...t, effects: { ...t.effects, smokeTone } })),
      setAccent: (id) => setThemeState((t) => derive({ ...t, accent: id })),
      setSmokeSpeed: (speed) => setThemeState((t) => ({ ...t, effects: { ...t.effects, smokeSpeed: Math.max(0.3, Math.min(2, Math.round(speed * 100) / 100)) } })),
    };
  }, [theme, landscape, coverTint]);

  // Wait for the read to finish so it doesn't flash from the default look to the saved one
  if (!ready) {
    return <View style={{ flex: 1, backgroundColor: defaultTheme.background.color }} />;
  }

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}