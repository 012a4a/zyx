
import Svg, { ClipPath, Defs, Image as SvgImage, Path, Text as SvgText } from 'react-native-svg';

export function cookiePath(size: number, lobes = 9): string {
  const c = size / 2;
  const amp = size * 0.04;
  const r = c - amp - 1;
  let d = '';
  for (let k = 0; k < 120; k++) {
    const a = (2 * Math.PI * k) / 120;
    const rr = r + amp * Math.cos(lobes * a);
    d += `${k ? 'L' : 'M'}${(c + rr * Math.cos(a)).toFixed(1)} ${(c + rr * Math.sin(a)).toFixed(1)}`;
  }
  return `${d}Z`;
}

export function CookieAvatar({ size, uri, color, initial }: { size: number; uri?: string; color: string; initial?: string }) {
  const d = cookiePath(size);
  return (
    <Svg width={size} height={size}>
      <Defs>
        <ClipPath id="cookie">
          <Path d={d} />
        </ClipPath>
      </Defs>
      <Path d={d} fill={color} />
      {uri ? (
        <SvgImage href={{ uri }} width={size} height={size} preserveAspectRatio="xMidYMid slice" clipPath="url(#cookie)" />
      ) : initial ? (
        <SvgText x={size / 2} y={size / 2 + size * 0.13} textAnchor="middle" fontSize={size * 0.38} fontWeight="700" fill="#FFFFFF">
          {initial}
        </SvgText>
      ) : null}
    </Svg>
  );
}
