import { describe, it, expect } from 'vitest';
import { render } from '../src/ui/render.js';
import { createGame, setBet, deal, split, stand } from '../src/engine/game.js';
import { parseCards } from '../src/engine/cards.js';
import { withRules } from './helpers/rules.js';

// A stand-in for the page: like the real one, every render replaces the table
// with a new element scrolled to the top. The table shows 400px, and split hands
// sit two to a row, each row 160px tall, the first starting at 200px.
function fakeRoot() {
  const newTable = (activeIndex) => {
    const table = {
      scrollTop: 0,
      getBoundingClientRect: () => ({ top: 0, bottom: 400 }),
      querySelector: (sel) => {
        if (sel !== '.hand-block.active' || activeIndex < 0) return null;
        const top = 200 + Math.floor(activeIndex / 2) * 160 - table.scrollTop;
        return { getBoundingClientRect: () => ({ top, bottom: top + 160 }) };
      },
    };
    return table;
  };
  let table = null;
  return {
    set innerHTML(html) {
      table = newTable([...html.matchAll(/class="hand-block (active)?/g)].findIndex((m) => m[1]));
    },
    querySelector: (sel) => (sel === '.table-area' ? table : null),
    get table() { return table; },
  };
}

function fourHands() {
  const cards = parseCards(['8S', '6H', '8D', '10C', '8H', '4D', '8C', '5S', '2H', '3D', '5C', '9S', '9D']);
  const game = createGame(withRules(), { cards });
  setBet(game, 500);
  deal(game);
  for (let i = 0; i < 3; i++) split(game);
  return game;
}

describe('table scrolling with split hands', () => {
  it('scrolls to a hand below the fold when play reaches it, and stays there', () => {
    const root = fakeRoot();
    const game = fourHands();
    render(root, game, {});
    expect(root.table.scrollTop).toBe(0); // hand 1 already fits
    stand(game);
    stand(game);
    render(root, game, {});
    expect(game.activeHandIndex).toBe(2);
    expect(root.table.scrollTop).toBe(120); // hand 3 ends at 520px in a 400px view
    render(root, game, {});
    expect(root.table.scrollTop).toBe(120); // a tap that changes no cards keeps the position
  });

  it('leaves the player\'s own scrolling alone until the hand changes', () => {
    const root = fakeRoot();
    const game = fourHands();
    stand(game);
    stand(game);
    render(root, game, {});
    root.table.scrollTop = 30; // scrolled up to look at the dealer
    render(root, game, {});
    expect(root.table.scrollTop).toBe(30);
  });

  it('starts the dealer\'s turn back at the top', () => {
    const root = fakeRoot();
    const game = fourHands();
    stand(game);
    stand(game);
    render(root, game, {});
    stand(game);
    stand(game);
    render(root, game, {});
    expect(root.table.scrollTop).toBe(0);
  });
});
