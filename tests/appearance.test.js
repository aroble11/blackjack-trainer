import { describe, it, expect, afterEach } from 'vitest';
import { APPEARANCE_CHOICES, applyAppearance } from '../src/assets/theme.js';
import { cardFaceSvg, cardBackSvg, chipSvg } from '../src/assets/svg.js';
import { normalizeSettings } from '../src/persistence/settings.js';
import { withRules } from './helpers/rules.js';

const ACE = { rank: 'A', suit: '♠' };

describe('appearance settings', () => {
  afterEach(() => applyAppearance({}));

  it('defaults to the Emerald table, classic cards and the burgundy back', () => {
    const s = normalizeSettings(null, withRules(), []);
    expect([s.tableTheme, s.cardFace, s.cardBack]).toEqual(['emerald', 'classic', 'burgundy']);
  });

  it('keeps a saved choice and discards an unknown one', () => {
    const s = normalizeSettings({ tableTheme: 'midnight', cardFace: 'neon', cardBack: 'blue' }, withRules(), []);
    expect([s.tableTheme, s.cardFace, s.cardBack]).toEqual(['midnight', 'classic', 'blue']);
  });

  it('draws every rank in the selected face', () => {
    for (const face of APPEARANCE_CHOICES.cardFace) {
      applyAppearance({ cardFace: face });
      for (const rank of ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']) {
        const svg = cardFaceSvg({ rank, suit: '♥' });
        expect(svg).toContain(`aria-label="${rank} of ♥"`);
        expect(svg).not.toContain('undefined');
      }
    }
  });

  it('switches the card face and back with the setting', () => {
    applyAppearance({ cardFace: 'classic', cardBack: 'burgundy' });
    const classic = cardFaceSvg(ACE);
    const burgundy = cardBackSvg();
    applyAppearance({ cardFace: 'classic', cardBack: 'blue' });
    expect(cardFaceSvg(ACE)).toBe(classic);
    expect(cardBackSvg()).not.toBe(burgundy);
    applyAppearance({ cardFace: 'noir', cardBack: 'blue' });
    expect(cardFaceSvg(ACE)).not.toBe(classic);
  });

  it('gives Noir cards their own back whatever back is saved', () => {
    applyAppearance({ cardFace: 'noir', cardBack: 'burgundy' });
    const a = cardBackSvg();
    applyAppearance({ cardFace: 'noir', cardBack: 'blue' });
    expect(cardBackSvg()).toBe(a);
  });

  it('draws a chip for every configured denomination, and an unknown one', () => {
    for (const d of [...withRules().table.chipDenominations, 1]) {
      expect(chipSvg(d)).toContain(`>${d}</text>`);
    }
  });
});

describe('deck stack edges', () => {
  afterEach(() => applyAppearance({}));

  it('follow the card face', async () => {
    const { cardSkin } = await import('../src/assets/theme.js');
    applyAppearance({ cardFace: 'classic' });
    const classic = cardSkin().face.stack;
    applyAppearance({ cardFace: 'noir' });
    expect(cardSkin().face.stack).not.toEqual(classic);
  });
});
