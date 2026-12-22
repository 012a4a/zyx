import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';

// Các trang mở chồng lên tab hiện tại (bấm vào playlist/album ở Home, Search...).
//  - source 'yt': playlist hoặc album trên YouTube Music
//  - source 'local': playlist tự tạo trong máy
//  - source 'liked': Liked Songs
//  - source 'shared': playlist công khai của một người dùng (trên server Seas), id = id trên server
export type CollectionPage = {
  type: 'collection';
  source: 'yt' | 'local' | 'liked' | 'shared' | 'trending'; // trending: top Tháng / Năm cộng dồn (id dạng trending:VN:year)
  kind: 'playlist' | 'album';
  id: string;
  title: string;
  thumb?: string;
};
// Trang nghệ sĩ (mở từ Search, Thư viện, hoặc từ trang nghệ sĩ khác)
export type ArtistPage = { type: 'artist'; id: string; name: string; thumb?: string };
// Trang một thể loại / tâm trạng (mở từ lưới ô ở Search)
export type GenrePage = { type: 'genre'; title: string; params: string; color: string };
// Theme Studio: chọn bộ màu, nền, độ mờ kính (mở từ Cài đặt)
// Hồ sơ của một người dùng khác (mở từ Tìm kiếm → Người dùng, hoặc bấm vào tên / avatar trong bài đăng)
export type UserPage = { type: 'user'; id: string };
// A Home block's own page (··· next to the block's title, Home redesign 07/12)
export type SectionKind = 'trending' | 'topArtists' | 'forYou' | 'picks';
export type SectionPage = { type: 'section'; section: SectionKind };
// Bảng tin đầy đủ (bấm >> ở mục Bảng tin trên Home)
export type Page = CollectionPage | ArtistPage | GenrePage | UserPage | SectionPage | { type: 'feed' } | { type: 'themeStudio' } | { type: 'log'; day?: string } /* day: one day's log (YYYY-MM-DD), opened from the Log overview */ | { type: 'stats' } | { type: 'homeEdit' } /* Settings → Edit Home */ | { type: 'dock' } /* Settings → Dock */ | { type: 'appIcon' } /* Settings → App icon */ | { type: 'support' } /* Settings → Support Seas */ | { type: 'import' } /* Import from Spotify */ | { type: 'admin' } | { type: 'adminDevice'; id: string } /* admin dashboard */ | { type: 'room'; id: string } /* music room */ | { type: 'notifications' } | { type: 'alex' } /* Alex customizer */ | { type: 'editProfile' } /* Edit profile page (09/12) */ | { type: 'borders' } /* streak + profile borders */ | { type: 'myCollection' } /* My Collection globe (10/12) */ | { type: 'goLive' } /* live setup, from the Live tab */ | { type: 'settings' } /* Settings opened from the account drawer, as a page */;

interface NavValue {
  push: (p: Page) => void;
  pop: () => void;
  reset: () => void;
}

// Tách làm hai: các lệnh (push/pop/reset, không bao giờ đổi) và chồng trang (đổi mỗi lần mở / đóng trang).
// Màn hình chỉ cần lệnh thì không bị vẽ lại mỗi lần mở / đóng trang hay đổi tab. Chỉ App cần chồng trang
const NavContext = createContext<NavValue | null>(null);
const StackContext = createContext<Page[]>([]);

export function NavProvider({ children }: { children: React.ReactNode }) {
  const [stack, setStack] = useState<Page[]>([]);
  const push = useCallback((p: Page) => setStack((s) => [...s, p]), []);
  const pop = useCallback(() => setStack((s) => s.slice(0, -1)), []);
  const reset = useCallback(() => setStack((s) => (s.length ? [] : s)), []); // đang trống thì giữ nguyên (không vẽ lại)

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

// Chồng trang đang mở (chỉ App dùng để vẽ các trang)
export function useNavStack() {
  return useContext(StackContext);
}
