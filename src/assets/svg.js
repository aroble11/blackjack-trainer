/**
 * svg.js — programmatic SVG for cards and chips, built from theme.js. Each
 * returns an inline SVG string the renderer drops straight into the DOM. Cards
 * are drawn in whichever face/back skin is selected (theme.js `cardSkin`).
 */
import { CHIP_COLORS, cardSkin } from './theme.js';

// Suit shapes as SVG paths in a 100×100 box (centred on 50,50). Drawn as paths
// rather than ♠♥♦♣ text because iOS can swap those characters for colour emoji,
// which ignore the fill colour and look different on every phone.
const circle = (cx, cy, r) => `M${cx - r} ${cy} a${r} ${r} 0 1 0 ${2 * r} 0 a${r} ${r} 0 1 0 ${-2 * r} 0 Z`;
const SUIT_PATHS = {
  '♥': 'M50 92 C22 70 4 52 4 32 C4 16 16 6 29 6 C39 6 46 12 50 21 C54 12 61 6 71 6 C84 6 96 16 96 32 C96 52 78 70 50 92 Z',
  '♦': 'M50 2 L86 50 L50 98 L14 50 Z',
  '♠':
    'M50 3 C80 30 96 46 96 62 C96 76 85 85 72 85 C63 85 56 80 53 73 C54 84 58 91 66 97 L34 97 ' +
    'C42 91 46 84 47 73 C44 80 37 85 28 85 C15 85 4 76 4 62 C4 46 20 30 50 3 Z',
  '♣':
    circle(50, 27, 21) + circle(27, 58, 21) + circle(73, 58, 21) + circle(50, 52, 12) +
    'M46 58 C46 80 41 90 32 97 L68 97 C59 90 54 80 54 58 Z',
};

/** A suit shape of the given size centred on (x, y), optionally turned upside-down. */
function suitShape(x, y, suit, color, size, flip = false) {
  const d = SUIT_PATHS[suit];
  if (!d) {
    return `<text x="${x}" y="${y}" text-anchor="middle" dominant-baseline="central" font-size="${size}" fill="${color}">${suit}</text>`;
  }
  const s = size / 100;
  const rot = flip ? ` rotate(180 ${x} ${y})` : '';
  return `<path d="${d}" fill="${color}" transform="${rot} translate(${x - size / 2} ${y - size / 2}) scale(${s})"/>`;
}

// Rank/suit index stacked in a corner. Tighter type for the two-char '10'.
const corner = (rank, suit, color) => {
  const rankSize = rank.length > 1 ? 10.5 : 12.5;
  return (
    `<text x="9.5" y="17.5" text-anchor="middle" font-size="${rankSize}" font-weight="800" fill="${color}">${rank}</text>` +
    suitShape(9.5, 24.5, suit, color, 7.5)
  );
};

// A single suit pip; pips on the bottom half of the card sit upside-down, as on
// a real deck, so the card reads the same from either end.
const pip = (x, y, suit, color) => suitShape(x, y, suit, color, 9, y > 42);

// Pip-field geometry on the 60×84 face, inside the hairline frame (x 17–43,
// y 13–71). Three columns; rows for the classic 2–10 arrangements (columns of
// three, columns of four, and the centre fillers).
const COL = { L: 23.5, C: 30, R: 36.5 };
const ROW = { top: 21.5, mid: 42, bot: 62.5, up: 31.75, lo: 52.25, q1: 21.5, q2: 35.2, q3: 48.8, q4: 62.5, ut: 28.3, lt: 55.7 };
const { L, C, R } = COL;
const { top, mid, bot, up, lo, q1, q2, q3, q4, ut, lt } = ROW;

// Each number rank → list of [x, y] pip centres, in the conventional layout.
const PIPS = {
  '2': [[C, top], [C, bot]],
  '3': [[C, top], [C, mid], [C, bot]],
  '4': [[L, top], [R, top], [L, bot], [R, bot]],
  '5': [[L, top], [R, top], [C, mid], [L, bot], [R, bot]],
  '6': [[L, top], [R, top], [L, mid], [R, mid], [L, bot], [R, bot]],
  '7': [[L, top], [R, top], [C, up], [L, mid], [R, mid], [L, bot], [R, bot]],
  '8': [[L, top], [R, top], [C, up], [L, mid], [R, mid], [C, lo], [L, bot], [R, bot]],
  '9': [[L, q1], [R, q1], [L, q2], [R, q2], [C, mid], [L, q3], [R, q3], [L, q4], [R, q4]],
  '10': [[L, q1], [R, q1], [C, ut], [L, q2], [R, q2], [L, q3], [R, q3], [C, lt], [L, q4], [R, q4]],
};

const isRoyal = (rank) => rank === 'J' || rank === 'Q' || rank === 'K';

// A court card: a large serif letter between two small suit marks (the lower
// one inverted). Reads cleanly at 46px, where a drawn portrait turns to mush.
function royal(rank, suit, color) {
  return (
    `<text x="30" y="50.5" text-anchor="middle" font-size="25" font-weight="700" font-family="Georgia, 'Times New Roman', serif" fill="${color}">${rank}</text>` +
    suitShape(30, 22.5, suit, color, 8) +
    suitShape(30, 61.5, suit, color, 8, true)
  );
}

/** A card face: pip layout for 2–10, a big centre pip for the ace, a serif letter for J/Q/K. */
export function cardFaceSvg(card) {
  const { face } = cardSkin();
  const color = card.suit === '♥' || card.suit === '♦' ? face.red : face.black;
  let body;
  if (isRoyal(card.rank)) {
    body = royal(card.rank, card.suit, color);
  } else if (card.rank === 'A') {
    body = suitShape(30, 42, card.suit, color, 21);
  } else {
    body = (PIPS[card.rank] ?? []).map(([x, y]) => pip(x, y, card.suit, color)).join('');
  }
  return `<svg class="card-svg" viewBox="0 0 60 84" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${card.rank} of ${card.suit}">
    <rect x="1.5" y="1.5" width="57" height="81" rx="7" fill="${face.face}" stroke="${face.edge}" stroke-width="1"/>
    <rect x="17" y="13" width="26" height="58" rx="2" fill="none" stroke="${face.frame}" stroke-width="0.6"/>
    <g>${corner(card.rank, card.suit, color)}</g>
    ${body}
    <g transform="rotate(180 30 42)">${corner(card.rank, card.suit, color)}</g>
  </svg>`;
}

/** Face-down card back: a fine lattice inside a hairline frame, with a spade medallion. */
export function cardBackSvg() {
  const { back } = cardSkin();
  return `<svg class="card-svg" viewBox="0 0 60 84" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="face down card">
    <defs>
      <pattern id="cardBackLattice" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45 0 0)">
        <path d="M0 0H6M0 0V6" stroke="${back.ink}" stroke-width="0.5" opacity="0.55"/>
      </pattern>
    </defs>
    <rect x="2" y="2" width="56" height="80" rx="6.5" fill="${back.field}" stroke="${back.edge}" stroke-width="2"/>
    <rect x="6.5" y="6.5" width="47" height="71" rx="3" fill="url(#cardBackLattice)" stroke="${back.ink}" stroke-width="0.8"/>
    <path d="M30 26 L41 42 L30 58 L19 42 Z" fill="${back.field}" stroke="${back.ink}" stroke-width="1"/>
    ${suitShape(30, 42, '♠', back.ink, 10)}
  </svg>`;
}

/** An inlaid casino chip: striped edge inserts around a tone-on-tone centre showing the value. */
export function chipSvg(value) {
  const { face, inlay } = CHIP_COLORS[value] ?? { face: '#444', inlay: '#fff' };
  const size = String(value).length > 2 ? 10.5 : 12.5;
  // Eight edge inserts: a dashed ring whose dash + gap is 1/8 of the circumference.
  return `<svg class="chip-svg" viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="$${value} chip">
    <circle cx="24" cy="24" r="23" fill="${face}"/>
    <circle cx="24" cy="24" r="20.5" fill="none" stroke="${inlay}" stroke-width="5" stroke-dasharray="8.1 8"/>
    <circle cx="24" cy="24" r="15.5" fill="${face}" stroke="${inlay}" stroke-width="0.8"/>
    <circle cx="24" cy="24" r="12.6" fill="none" stroke="${inlay}" stroke-width="0.5" stroke-dasharray="1.5 2" opacity="0.7"/>
    <text x="24" y="24.5" text-anchor="middle" dominant-baseline="central" font-size="${size}" font-weight="800" fill="${inlay}">${value}</text>
  </svg>`;
}
