
import type { TabId } from '../theme/types';
import { DockGlyph } from './DockIcons';

// Tab icon for every dock style: the same Apple Music-style icon set (DockIcons) so bar / bubble / Apple Music docks match
export function TabIcon({ id, size, color }: { id: Exclude<TabId, 'player'>; size: number; color: string }) {
  return <DockGlyph id={id} size={size} color={color} />;
}
