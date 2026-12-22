// Seas' own icons for the Home tab tiles (Tyson picked them 04/12), on a 24×24 grid like Ionicons.
//   ForYouIcon  "Song": a pair of beamed eighth notes (06/12; was a door with a note)
//   FeedIcon    Community: a post card (avatar, two lines, body)
//   RoomIcon    draft 4: a person broadcasting
import React from 'react';
import Svg, { Circle, Ellipse, Path, Rect } from 'react-native-svg';

type P = { size?: number; color: string };
const line = (color: string) => ({ fill: 'none', stroke: color, strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const });

export function ForYouIcon({ size = 24, color }: P) {
  // Song (06/12): a plain pair of beamed eighth notes. The old door-with-a-note read as "a dot and a hook" at small sizes
  const k = line(color);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M9.2 5.4 19.2 3.2v3.1L9.2 8.5Z" fill={color} />
      <Path d="M9.2 6.5v10.8M19.2 4.6v10.6" {...k} />
      <Ellipse cx={6.6} cy={17.6} rx={2.9} ry={2.3} transform="rotate(-20 6.6 17.6)" fill={color} />
      <Ellipse cx={16.6} cy={15.4} rx={2.9} ry={2.3} transform="rotate(-20 16.6 15.4)" fill={color} />
    </Svg>
  );
}

export function FeedIcon({ size = 24, color }: P) {
  const k = line(color);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Rect x={3} y={3} width={18} height={18} rx={4} {...k} />
      <Circle cx={7.8} cy={7.8} r={2.2} fill={color} />
      <Path d="M12 6.8h6M12 9.4h4M3 12.6h18" {...k} />
    </Svg>
  );
}

export function RoomIcon({ size = 24, color }: P) {
  const k = line(color);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {/* 07/12: Tyson picked the broadcast mark from the Live mockup — a dot inside two open rings */}
      <Circle cx={12} cy={13} r={1.6} fill={color} />
      <Path d="M18.36 19.36a9 9 0 1 0-12.72 0M15.54 16.54a5 5 0 1 0-7.08 0" {...k} />
    </Svg>
  );
}
