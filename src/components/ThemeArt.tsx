// Small drawings on the Appearance theme tiles (Tyson approved the mockup 07/12): each theme shows what it is about —
// a moon for Dark, the sun for Light, snowflakes for Snow, blossom for Sakura, and so on. Drawn on an 80×80 grid above
// the tile's glass bar; the tile scales it to its size.
import React from 'react';
import Svg, { Circle, Ellipse, G, Line, Path, Rect } from 'react-native-svg';
import type { ThemePresetId } from '../theme/presets';

const flake = (x: number, y: number, s: number, c: string, w: number) => (
  <G key={`${x}-${y}`} transform={`translate(${x},${y}) scale(${s})`} stroke={c} strokeWidth={w / s} strokeLinecap="round">
    <Line x1={0} y1={-9} x2={0} y2={9} />
    <Line x1={-8} y1={-4.5} x2={8} y2={4.5} />
    <Line x1={-8} y1={4.5} x2={8} y2={-4.5} />
  </G>
);

export function ThemeArt({ id, size }: { id: ThemePresetId; size: number }) {
  const art = (() => {
    switch (id) {
      case 'dark':
        return (
          <>
            <Path d="M48 16 a14 14 0 1 0 10 24 a11 11 0 1 1 -10 -24z" fill="#E8E8E8" />
            <Circle cx={22} cy={20} r={1.3} fill="#FFFFFF" />
            <Circle cx={30} cy={36} r={1} fill="#FFFFFF" />
          </>
        );
      case 'light':
        return (
          <>
            <Circle cx={40} cy={30} r={9} fill="#FFC53D" />
            <G stroke="#FFC53D" strokeWidth={2} strokeLinecap="round">
              <Line x1={40} y1={12} x2={40} y2={16} />
              <Line x1={40} y1={44} x2={40} y2={48} />
              <Line x1={22} y1={30} x2={26} y2={30} />
              <Line x1={54} y1={30} x2={58} y2={30} />
              <Line x1={27} y1={17} x2={30} y2={20} />
              <Line x1={50} y1={40} x2={53} y2={43} />
              <Line x1={53} y1={17} x2={50} y2={20} />
              <Line x1={30} y1={40} x2={27} y2={43} />
            </G>
          </>
        );
      case 'green':
        return (
          <>
            <Path d="M30 46 Q28 24 46 14 Q50 34 30 46z" fill="#7ACD57" />
            <Path d="M30 46 L44 20" stroke="#1E321E" strokeWidth={1.2} />
            <Path d="M44 46 Q50 32 62 30 Q58 44 44 46z" fill="#4E9A3A" />
          </>
        );
      case 'sea':
        return (
          <G fill="none" strokeWidth={2.2} strokeLinecap="round">
            <Path d="M14 30 q6 -6 12 0 t12 0 t12 0 t12 0" stroke="#5ED6C8" />
            <Path d="M14 42 q6 -6 12 0 t12 0 t12 0 t12 0" stroke="#2D8C9E" />
            <Path d="M50 20 a2.5 2.5 0 1 0 0.1 0z M58 14 a1.6 1.6 0 1 0 0.1 0z" stroke="#9FE6EC" strokeWidth={1.4} />
          </G>
        );
      case 'ocean':
        return (
          <G fill="none" strokeWidth={2.2} strokeLinecap="round">
            <Path d="M14 26 q6 -6 12 0 t12 0 t12 0 t12 0" stroke="#2F6DB5" />
            <Path d="M14 38 q6 -6 12 0 t12 0 t12 0 t12 0" stroke="#7FA9DA" />
          </G>
        );
      case 'latte':
        return (
          <>
            <Path d="M26 28 h24 v12 a10 10 0 0 1 -10 10 h-4 a10 10 0 0 1 -10 -10z" fill="#8B5A3C" />
            <Path d="M50 31 a5 5 0 0 1 0 9" fill="none" stroke="#8B5A3C" strokeWidth={2.4} />
            <G fill="none" stroke="#B89478" strokeWidth={1.8} strokeLinecap="round">
              <Path d="M33 23 q-3 -4 0 -8" />
              <Path d="M41 23 q-3 -4 0 -8" />
            </G>
          </>
        );
      case 'snow':
        return (
          <>
            {flake(30, 26, 1, '#7FA8CF', 1.8)}
            {flake(54, 40, 0.6, '#7FA8CF', 1.8)}
            <Circle cx={52} cy={18} r={1.6} fill="#B9D0E6" />
            <Circle cx={20} cy={44} r={1.6} fill="#B9D0E6" />
          </>
        );
      case 'sakura':
        return (
          <>
            <G transform="translate(36,28)" fill="#F2A7BE">
              {[0, 72, 144, 216, 288].map((r) => (
                <Ellipse key={r} cx={0} cy={-7} rx={4.5} ry={7} transform={`rotate(${r})`} />
              ))}
              <Circle r={2.5} fill="#B9385D" />
            </G>
            <Ellipse cx={58} cy={42} rx={3} ry={5} fill="#F2A7BE" transform="rotate(35 58 42)" />
          </>
        );
      case 'meteor':
        return (
          <>
            <Line x1={58} y1={12} x2={34} y2={36} stroke="#A9B8FF" strokeWidth={2} strokeLinecap="round" />
            <Line x1={66} y1={26} x2={52} y2={40} stroke="#A9B8FF" strokeWidth={1.4} strokeLinecap="round" opacity={0.6} />
            <Circle cx={34} cy={36} r={2.4} fill="#FFFFFF" />
            <Circle cx={18} cy={18} r={1} fill="#FFFFFF" />
          </>
        );
      case 'starry':
        return (
          <>
            <Path d="M40 16 l3 7 7 1 -5 5 1 7 -6 -3 -6 3 1 -7 -5 -5 7 -1z" fill="#FFE27A" />
            <Circle cx={22} cy={22} r={1.3} fill="#FFFFFF" />
            <Circle cx={60} cy={18} r={1.3} fill="#FFFFFF" />
            <Circle cx={58} cy={42} r={1} fill="#FFFFFF" />
            <Circle cx={24} cy={44} r={1} fill="#FFFFFF" />
          </>
        );
      case 'aurora':
        return (
          <G fill="none" strokeLinecap="round">
            <Path d="M10 34 q15 -22 30 -6 t30 -8" stroke="#55F0B0" strokeWidth={4} opacity={0.85} />
            <Path d="M10 44 q15 -16 30 -4 t30 -8" stroke="#3FA8E0" strokeWidth={3} opacity={0.6} />
          </G>
        );
      case 'smoke':
        return (
          <G fill="none" strokeLinecap="round" strokeWidth={3}>
            <Path d="M22 46 q-6 -10 6 -14 q12 -4 6 -14" stroke="#E8A65E" />
            <Path d="M40 46 q-6 -10 6 -14 q12 -4 6 -14" stroke="#C05A86" />
          </G>
        );
      case 'cover':
        // Album colour: a small stack of album covers in three colours
        return (
          <>
            <Rect x={20} y={20} width={22} height={22} rx={4} fill="#E2574C" transform="rotate(-10 31 31)" />
            <Rect x={30} y={16} width={22} height={22} rx={4} fill="#F2B134" />
            <Rect x={40} y={22} width={22} height={22} rx={4} fill="#3E8EDE" transform="rotate(10 51 33)" />
          </>
        );
      default:
        return null;
    }
  })();
  return (
    <Svg width={size} height={size} viewBox="0 0 80 80" style={{ position: 'absolute', left: 0, top: 0 }} pointerEvents="none">
      {art}
    </Svg>
  );
}
