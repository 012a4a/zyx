import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';

// Pages that open on top of the current tab (tapping a playlist/album on Home, Search...).
//  - source 'yt': a YouTube Music playlist or album
//  - source 'local': a playlist made on the device
//  - source 'liked': Liked Songs
//  - source 'shared': a user's public playlist (on the old server), id = server id
export type CollectionPage = {
  type: 'collection';
  source: 'yt' | 'local' | 'liked' | 'shared' | 'trending'; // trending: monthly / yearly top (id like trending:VN:year)
  kind: 'playlist' | 'album';
  id: string;
  title: string;
  thumb?: string;
};
// Artist page (opened from Search, Library, or another artist page)
export type ArtistPage = { type: 'artist'; id: string; name: string; thumb?: string };
// A genre / mood page (opened from the Search tile grid)
export type GenrePage = { type: 'genre'; title: string; params: string; color: string };
// Theme Studio: palette, background, glass blur (opened from Settings)
// A Home block's own page (··· next to the block's title, Home redesign 07/12)
export type SectionKind = 'trending' | 'topArtists' | 'forYou' | 'picks';
export type SectionPage = { type: 'section'; section: SectionKind };
// Full feed page
export type Page = CollectionPage | ArtistPage | GenrePage | SectionPage | { type: 'themeStudio' } | { type: 'log'; day?: string } /* day: one day's log (YYYY-MM-DD), opened from the Log overview */ | { type: 'stats' } | { type: 'homeEdit' } /* Settings → Edit Home */ | { type: 'dock' } /* Settings → Dock */ | { type: 'import' } /* Import from Spotify */ | { type: 'myCollection' } /* My Collection globe (10/12) */ | { type: 'settings' } /* Settings opened from the account drawer, as a page */;

interface NavValue {
  push: (p: Page) => void;
  pop: () => void;
  reset: () => void;
}

// Split in two: the commands (push/pop/reset, never change) and the page stack (changes on every open / close).
// Screens that only need commands don't redraw on every page open / close or tab change. Only App needs the stack
const NavContext = createContext<NavValue | null>(null);
const StackContext = createContext<Page[]>([]);

export function NavProvider({ children }: { children: React.ReactNode }) {
  const [stack, setStack] = useState<Page[]>([]);
  const push = useCallback((p: Page) => setStack((s) => [...s, p]), []);
  const pop = useCallback(() => setStack((s) => s.slice(0, -1)), []);
  const reset = useCallback(() => setStack((s) => (s.length ? [] : s)), []); // already empty: keep as is (no redraw)

  // The Android back button is handled in App.tsx (Root): it closes the player first, then pages, then goes Home

  const value = useMemo(() => ({ push, pop, reset }), [push, pop, reset]);
  return (
    <NavContext.Provider value={value}>
      <StackContext.Provider value={stack}>{children}</StackContext.Provider>
    </NavContext.Provider>
  );
}

export function useNav() {
  const ctx = useContext(NavContext);
  if (!ctx) throw new Error('useNav must be used inside NavProvider');
  return ctx;
}

// The open page stack (only App uses it to draw the pages)
export function useNavStack() {
  return useContext(StackContext);
}
