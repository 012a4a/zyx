// Prebuilt still background of the Meteor shower set: dark blue night sky with many small stars, built as an SVG string
// at the exact screen size and drawn once by Skia. The Sakura set is just a pink background + falling petals (no scene).
// The moving parts (falling petals, twinkling stars, meteors) are drawn separately in Ambient.tsx.

// Seeded random numbers (same scene every draw)
export function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
const f = (n: number) => n.toFixed(1);

// ---------- Cherry blossom ----------
// One petal (base at 0,0, tip up, length 1), tip with a V notch like a real cherry petal
export const PETAL_PATH = 'M0 0C-0.5 -0.18 -0.62 -0.78 -0.26 -1L0 -0.84L0.26 -1C0.62 -0.78 0.5 -0.18 0 0Z';
// Loose falling petal (slightly lopsided drop, small notch)
export const LOOSE_PETAL_PATH = 'M0 0.62C-0.48 0.46 -0.58 -0.2 -0.3 -0.62L0 -0.48L0.24 -0.66C0.6 -0.26 0.46 0.42 0 0.62Z';

// ---------- Starry sky ----------
export function meteorSkySvg(W: number, H: number): string {
  const rnd = seeded(11);
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`;
  s += `<defs>
    <linearGradient id="nsky" x1="0" y1="0" x2="0.4" y2="1"><stop offset="0" stop-color="#050816"/><stop offset="0.6" stop-color="#0A1028"/><stop offset="1" stop-color="#101536"/></linearGradient>
  </defs>`;
  s += `<rect width="${W}" height="${H}" fill="url(#nsky)"/>`;
  // Stars across the sky
  for (let i = 0; i < 230; i++) {
    const r = rnd() < 0.08 ? 1.2 + rnd() * 0.6 : 0.4 + rnd() * 0.7;
    const tint = rnd() < 0.15 ? '#CFD8FF' : rnd() < 0.1 ? '#FFE8C8' : '#FFFFFF';
    s += `<circle cx="${f(rnd() * W)}" cy="${f(rnd() * H)}" r="${f(r)}" fill="${tint}" opacity="${f(0.35 + rnd() * 0.55)}"/>`;
  }
  s += '</svg>';
  return s;
}

// ---------- Aurora: dark blue night sky turning jade at the horizon, sparser stars than the meteor sky ----------
export function auroraSkySvg(W: number, H: number): string {
  const rnd = seeded(29);
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`;
  s += `<defs><linearGradient id="asky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#020812"/><stop offset="0.55" stop-color="#05131F"/><stop offset="1" stop-color="#082027"/></linearGradient></defs>`;
  s += `<rect width="${W}" height="${H}" fill="url(#asky)"/>`;
  for (let i = 0; i < 150; i++) {
    const r = rnd() < 0.07 ? 1.1 + rnd() * 0.5 : 0.35 + rnd() * 0.6;
    const y = rnd() * H * 0.85;
    s += `<circle cx="${f(rnd() * W)}" cy="${f(y)}" r="${f(r)}" fill="#FFFFFF" opacity="${f((0.3 + rnd() * 0.55) * (1 - y / H / 1.4))}"/>`;
  }
  return s + '</svg>';
}

