
import { Platform, View } from 'react-native';
import { RoomIcon } from './ZyxIcons';
import { Ionicons } from '@expo/vector-icons';
import { VectorIcon, type VectorOp } from './VectorIcon';
import type { TabId } from '../theme/types';

type Id = Exclude<TabId, 'player'>;
const ICONS: Record<Id, { scale: number; ops: VectorOp[] }> = {
  // Home and Settings are solid like Library (Tyson 4/12: only Library looked filled on the dock)
  home: {
    scale: 0.94, // solid shape → a bit smaller so it matches the others
    ops: [
      { d: 'M12 2.8 L19.3 8.6 Q20.25 9.35 20.25 10.7 V20.25 H14.25 V15.2 Q14.25 14.25 13.3 14.25 H10.7 Q9.75 14.25 9.75 15.2 V20.25 H3.75 V10.7 Q3.75 9.35 4.7 8.6 Z', fill: true },
      { d: 'M12 2.8 L19.3 8.6 Q20.25 9.35 20.25 10.7 V20.25 H14.25 V15.2 Q14.25 14.25 13.3 14.25 H10.7 Q9.75 14.25 9.75 15.2 V20.25 H3.75 V10.7 Q3.75 9.35 4.7 8.6 Z', stroke: 2, round: true },
    ],
  },
  library: {
    scale: 0.9, // solid shape → slightly smaller so it doesn't outweigh the line icons
    ops: [
      { d: 'M7.4 2.5 Q12 1.7 16.6 2.5', stroke: 1.8 },
      { d: 'M5.6 5.1 Q12 4.1 18.4 5.1', stroke: 1.8 },
      { d: 'M4.3 7.6 Q12 6.4 19.7 7.6 Q21.6 7.9 21.85 10 Q22.5 14.5 21.85 19 Q21.6 21.1 19.7 21.4 Q12 22.6 4.3 21.4 Q2.4 21.1 2.15 19 Q1.5 14.5 2.15 10 Q2.4 7.9 4.3 7.6 Z', fill: true },
      { circle: [9.5, 17.1, 2.4], clear: true },
      { d: 'M10.95 17 V10.7', stroke: 1.75, clear: true },
      { d: 'M11.3 10.4 L15.3 11.6', stroke: 2.4, clear: true },
    ],
  },
  settings: {
    scale: 0.92, // solid block → smaller, like Library
    ops: [
      { d: 'M7.6 2.8 H16.4 Q21.2 2.8 21.2 7.6 V16.4 Q21.2 21.2 16.4 21.2 H7.6 Q2.8 21.2 2.8 16.4 V7.6 Q2.8 2.8 7.6 2.8 Z', fill: true },
      // Sliders cut out of the block: a track, a ring of space around the knob, then the knob itself
      { d: 'M7 9.2 H14.7', stroke: 1.9, round: true, clear: true },
      { circle: [14.7, 9.2, 2.75], clear: true },
      { circle: [14.7, 9.2, 1.55] },
      { d: 'M9.3 14.8 H17', stroke: 1.9, round: true, clear: true },
      { circle: [9.3, 14.8, 2.75], clear: true },
      { circle: [9.3, 14.8, 1.55] },
    ],
  },
  // Live (07/12): a thick plus — starts a live room
  live: {
    scale: 0.9,
    ops: [
      { d: 'M12 4 V20', stroke: 3, round: true },
      { d: 'M4 12 H20', stroke: 3, round: true },
    ],
  },
  search: {
    scale: 0.93, // thick strokes → a bit smaller
    ops: [
      { circle: [10.2, 10.2, 6.4], stroke: 2.7 },
      { d: 'M15 15 L20.6 20.6', stroke: 2.9 },
    ],
  },
};
const FALLBACK: Record<Id, keyof typeof Ionicons.glyphMap> = { home: 'home', library: 'library', settings: 'options', search: 'search', live: 'add' };

// size: the shared frame for every icon; "heavy" icons shrink inside it
export function DockGlyph({ id, size, color }: { id: Id; size: number; color: string }) {
  if (id === 'live') return <RoomIcon size={Math.round(size * 0.95)} color={color} />;
  const ic = ICONS[id];
  const s = Math.round(size * ic.scale);
  if (Platform.OS === 'web') return <Ionicons name={FALLBACK[id]} size={s} color={color} />;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <VectorIcon ops={ic.ops} box={24} size={s} color={color} fallback={<Ionicons name={FALLBACK[id]} size={s} color={color} />} />
    </View>
  );
}
