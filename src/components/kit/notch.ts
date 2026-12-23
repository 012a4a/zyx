// The profile card's outline with the notch cut from its bottom-right corner (09/12), as an SVG path: used as a mask by
// the card itself (kit/ProfileHeroCard.tsx) and by whatever falls inside it (snow, petals — CardFrame.tsx), so nothing
// drifts over the followers / following pill that sits in the notch. Clockwise from the top-left; the notch's inner
// corner is the only one that turns the other way. ro = the card's corners, w/h = the card, cutW/cut/nr = the notch.
type Notch = { cutW: number; cut: number; nr: number };
export function notchPath(w: number, h: number, ro: number, n: Notch) {
  const { cutW, cut, nr } = n;
  return [
    `M0 ${ro} A${ro} ${ro} 0 0 1 ${ro} 0`,
    `H${w - ro} A${ro} ${ro} 0 0 1 ${w} ${ro}`,
    `V${h - cut - nr} A${nr} ${nr} 0 0 1 ${w - nr} ${h - cut}`,
    `H${w - cutW + nr} A${nr} ${nr} 0 0 0 ${w - cutW} ${h - cut + nr}`,
    `V${h - nr} A${nr} ${nr} 0 0 1 ${w - cutW - nr} ${h}`,
    `H${ro} A${ro} ${ro} 0 0 1 0 ${h - ro} Z`,
  ].join(' ');
}
