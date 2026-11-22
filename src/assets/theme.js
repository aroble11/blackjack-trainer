/**
 * theme.js — the SINGLE place to tweak the table's look.
 *
 * Swap these values (or the builders in svg.js) to re-skin the game without
 * touching engine or UI logic. The player picks a table, a card face and a card
 * back in Settings → Appearance; `applyAppearance` makes that choice live.
 *
 * Table colours themselves live in styles.css (`:root[data-table="…"]`), since
 * they are plain CSS variables; this file names the choices and owns the card
 * and chip palettes that svg.js draws from.
 */

/** The looks offered in Settings. The first entry of each list is the default. */
export const APPEARANCE_CHOICES = {
  tableTheme: ['emerald', 'midnight', 'noir'],
  cardFace: ['classic', 'noir'],
  cardBack: ['burgundy', 'blue'],
};

/** Button labels for the choices above. */
export const APPEARANCE_LABELS = {
  tableTheme: { emerald: 'Emerald', midnight: 'Midnight', noir: 'Noir gold' },
  cardFace: { classic: 'Classic', noir: 'Noir' },
  cardBack: { burgundy: 'Burgundy', blue: 'Blue' },
};

// Card faces: stock colour, edge, the two suit inks and the hairline frame.
// `stack` colours the side, bottom and edge lines of the shoe's deck stack,
// so the stack's card edges match the face in use.
export const CARD_FACES = {
  classic: {
    face: '#fbf7ec', edge: '#cfc6ad', black: '#1d1a16', red: '#b3261e', frame: '#c9a961',
    stack: { side: '#ece9e2', bottom: '#d8d4cc', line: 'rgba(0,0,0,0.08)' },
  },
  noir: {
    face: '#1b1e25', edge: '#c9a961', black: '#ece6d5', red: '#ff5a5f', frame: '#c9a961',
    stack: { side: '#23262d', bottom: '#181a1f', line: 'rgba(201,169,97,0.55)' },
  },
};

// Card backs: field colour, lattice/emblem ink and the border around the field.
// `noir` is not a separate choice — it is the back the Noir face always wears
// (the cream border of the other two clashes with a dark face).
export const CARD_BACKS = {
  burgundy: { field: '#7a1f24', ink: '#e8c66a', edge: '#fbf7ec' },
  blue: { field: '#1f2a44', ink: '#9fb4e0', edge: '#fbf7ec' },
  noir: { field: '#111317', ink: '#c9a961', edge: '#c9a961' },
};

// Chip palette by denomination: `face` is the body, `inlay` the edge inserts,
// rings and value (tone-on-tone, like an inlaid casino chip).
export const CHIP_COLORS = {
  5: { face: '#c8323c', inlay: '#ffffff' },
  25: { face: '#1f8a56', inlay: '#ffffff' },
  100: { face: '#1d1f24', inlay: '#d9b866' },
  500: { face: '#6b3fa0', inlay: '#ffffff' },
};

// Browser/status-bar colour that matches each table's darkest edge.
const TABLE_CHROME = { emerald: '#0a3626', midnight: '#101726', noir: '#0c0d10' };

// The card skin svg.js draws with. Module state (like the mute flag in sound.js)
// so every card on every screen follows the one setting.
const skin = { face: 'classic', back: 'burgundy' };

/** The face/back palettes currently in use. */
export function cardSkin() {
  return { face: CARD_FACES[skin.face], back: CARD_BACKS[skin.back] };
}

const pick = (value, choices) => (choices.includes(value) ? value : choices[0]);

/**
 * Make an appearance choice live: the card skin for svg.js, and the table
 * theme as a `data-table` attribute the stylesheet keys its colours on.
 * Safe without a DOM (tests, the headless simulator).
 */
export function applyAppearance(settings) {
  const table = pick(settings?.tableTheme, APPEARANCE_CHOICES.tableTheme);
  skin.face = pick(settings?.cardFace, APPEARANCE_CHOICES.cardFace);
  skin.back = skin.face === 'noir' ? 'noir' : pick(settings?.cardBack, APPEARANCE_CHOICES.cardBack);
  if (typeof document === 'undefined' || !document.documentElement) return;
  document.documentElement.dataset.table = table;
  document.querySelector?.('meta[name="theme-color"]')?.setAttribute('content', TABLE_CHROME[table]);
}
