
import type { TabId } from '../theme/types';
import { DockGlyph } from './DockIcons';

// Icon tab cho mọi kiểu dock: dùng chung bộ icon kiểu Apple Music (DockIcons) để dock thanh / bubble / Apple Music giống nhau
export function TabIcon({ id, size, color }: { id: Exclude<TabId, 'player'>; size: number; color: string }) {
  return <DockGlyph id={id} size={size} color={color} />;
}
