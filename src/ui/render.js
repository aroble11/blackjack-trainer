/**
 * render.js — draw the whole game from engine state into the DOM.
 *
 * Pure rendering: it reads game state and the engine's can*() legality helpers
 * (never re-deriving rules) and returns nothing but DOM. The full subtree is
 * rebuilt each call; controls.js drives re-renders via event delegation.
 */

import { handValue } from '../engine/hand.js';
import { cardFaceSvg, cardBackSvg, chipSvg } from '../assets/svg.js';
import { formatMoney } from '../engine/money.js';
import {
  Phase,
  canHit,
  canStand,
  canDouble,
  canSplit,
  canSurrender,
  canDeal,
  canRebet,
  rebetCents,
  isBroke,
  activeHand,
  decisionContext,
} from '../engine/game.js';
import { recommend, listStrategies } from '../teaching/strategies.js';
import { explainAction } from '../teaching/explain.js';
import { countFromShoe, runningCount, COUNT_SYSTEMS } from '../teaching/counting.js';
import { deckState } from '../teaching/kevin.js';
import { KEVIN_STRATEGY } from '../../config/user-strategies.config.js';
import { buildHistogram } from '../sim/histogram.js';
import { BETTING_SYSTEMS, KEVIN_RATIOS, kevinLadderSteps } from '../sim/betting-systems.js';
import { stagedView } from './dealer-reveal.js';
import { formatCostPerDollar, insuranceOdds } from '../teaching/mistakes.js';
import { DECK_CHOICES, AMOUNT_CHOICES, choicesWith, settingsPending, QUIZ_EVERY } from '../persistence/settings.js';
import { canVibrate } from '../assets/haptics.js';
import { canKeepAwake } from './wake-lock.js';
import { icon } from '../assets/icons.js';
import { installHintKind } from '../install.js';
import { APPEARANCE_CHOICES, APPEARANCE_LABELS, cardSkin } from '../assets/theme.js';
import { renderTrainer } from './trainer-screen.js';

const cardFront = cardFaceSvg;
const cardBack = cardBackSvg;

// ── render-side animation state ──────────────────────────────────────────────
// The whole subtree re-renders each action, so to animate only newly-dealt cards
// we remember which cards each hand has already shown. Player hands track the set
// of card OBJECTS shown last render (keyed by hand identity): a split swaps the
// left hand's second card in place, so a plain count would miss that the new card
// is freshly dealt. The dealer hand (a replaced array) is tracked by count and
// reset when the upcard changes: "Rebet & deal" goes straight from one round to
// the next without drawing an empty table in between.
const shownByHand = new WeakMap();
let shownUpcard = null;
let shownDealer = 0;
let holeWasDown = false; // was the hole card face down last render? (drives the flip)
let prevBetCents = 0;

const cardSlot = (svg, isNew, order = 0, extra = '') =>
  `<span class="card-slot${isNew ? ' dealt' : ''}${extra}"${isNew ? ` style="--deal-i:${order}"` : ''}>${svg}</span>`;

/** Greedy chip breakdown of a bet, largest first, capped so the stack stays small. */
function chipBreakdown(cents, denomsDesc) {
  const out = [];
  let rem = cents;
  for (const d of denomsDesc) {
    const dc = d * 100;
    while (rem >= dc && out.length < 8) {
      out.push(d);
      rem -= dc;
    }
  }
  return out;
}

function totalLabel(cards, options) {
  const { total, soft } = handValue(cards);
  if (total > 21) return `${total} · bust`;
  if (soft) {
    return options?.settings?.softDisplayBothValues
      ? `${total - 10} or ${total} · soft`
      : `${total} · soft`;
  }
  return `${total}`;
}

function renderDealer(g, options) {
  if (g.dealerCards[0] !== shownUpcard) {
    shownUpcard = g.dealerCards[0]; // new round
    shownDealer = 0;
    holeWasDown = false;
  }
  const hidden = !g.dealerHoleRevealed && g.dealerCards.length > 0;
  let cardsHtml = '';
  if (hidden) {
    cardsHtml =
      cardSlot(cardFront(g.dealerCards[0]), shownDealer <= 0, 0 - shownDealer) +
      cardSlot(cardBack(), shownDealer <= 1, 1 - shownDealer);
  } else if (g.dealerCards.length) {
    // The hole card turns over in place (flip) when it was face down last render.
    cardsHtml = g.dealerCards
      .map((c, i) => {
        const flip = i === 1 && holeWasDown && shownDealer >= 2 ? ' flip' : '';
        return cardSlot(cardFront(c), i >= shownDealer, i - shownDealer, flip);
      })
      .join('');
  }
  holeWasDown = hidden;
  shownDealer = g.dealerCards.length;
  // Bubble shows the value of the dealer's *visible* cards (upcard only while the
  // hole card is down), matching how a real table reads.
  const visible = hidden ? [g.dealerCards[0]] : g.dealerCards;
  const bubble = g.dealerCards.length
    ? `<div class="total-bubble dealer">${totalLabel(visible, options)}</div>`
    : '';
  return `<section class="dealer-area" aria-label="Dealer hand">
      ${bubble}
      <div class="hand">${cardsHtml}</div>
    </section>`;
}

const OUTCOME_TEXT = {
  win: 'Win',
  lose: 'Lose',
  push: 'Push',
  blackjack: 'Blackjack!',
  surrender: 'Surrender',
};

function formatSignedMoney(cents) {
  const sign = cents > 0 ? '+' : cents < 0 ? '-' : '';
  return `${sign}${formatMoney(Math.abs(cents))}`;
}

const ACTION_LABEL = {
  stand: 'Stand',
  hit: 'Hit',
  double: 'Double',
  split: 'Split',
  surrender: 'Surrender',
};

/** The hand's wager as a small chip stack + amount, shown under the cards. */
function renderStake(g, cents) {
  if (!cents) return '';
  const denomsDesc = [...g.rules.table.chipDenominations].sort((a, b) => b - a);
  const chips = chipBreakdown(cents, denomsDesc)
    .map((v) => `<span class="stack-chip">${chipSvg(v)}</span>`)
    .join('');
  return `<div class="hand-stake">
      <span class="bet-stack">${chips}</span>
      <span class="stake-amt">${formatMoney(cents)}</span>
    </div>`;
}

function renderPlayerHand(g, hand, index, options) {
  const active =
    g.phase === Phase.PlayerTurn && index === g.activeHandIndex && g.playerHands.length > 1;
  const shown = shownByHand.get(hand); // Set of card objects shown last render, or undefined
  let newOrder = 0; // stagger index among only the newly-dealt cards
  const cardsHtml = hand.cards
    .map((c) => {
      const isNew = !shown || !shown.has(c);
      return cardSlot(cardFront(c), isNew, isNew ? newOrder++ : 0);
    })
    .join('');
  shownByHand.set(hand, new Set(hand.cards));
  // On a split, the round-over overlay only shows the combined total, so each
  // hand's own badge spells out its share (omitted on push — always $0, and
  // on a single un-split hand, where the overlay figure already IS that
  // hand's amount).
  // Outcomes only show once the round is over (not while the dealer's turn is
  // still being revealed — the engine has already settled by then).
  const outcome = g.phase === Phase.RoundOver ? hand.outcome : null;
  const showHandAmount = g.playerHands.length > 1 && outcome && outcome !== 'push';
  const amountText = showHandAmount ? ` ${formatSignedMoney(hand.returnCents - hand.stakeCents)}` : '';
  const badge = outcome
    ? `<span class="badge ${outcome}">${OUTCOME_TEXT[outcome]}${amountText}</span>`
    : '';
  return `<div class="hand-block ${active ? 'active' : ''}">
      <div class="hand">${cardsHtml}</div>
      <div class="hand-meta">
        <span class="total-bubble player">${totalLabel(hand.cards, options)}</span>
        ${badge}
      </div>
      ${renderStake(g, hand.stakeCents)}
    </div>`;
}

function renderPlayer(g, options) {
  if (!g.playerHands.length) {
    const prompt = g.phase === Phase.Betting ? '<div class="place-bet">Place Your Bet</div>' : '';
    return `<section class="player-area" aria-label="Your hand">${prompt}</section>`;
  }
  const body = g.playerHands.map((h, i) => renderPlayerHand(g, h, i, options)).join('');
  return `<section class="player-area" aria-label="Your hand">${body}</section>`;
}

function btn(action, label, { disabled = false, value, cls = '' } = {}) {
  const dataValue = value != null ? ` data-value="${value}"` : '';
  return `<button class="btn ${cls}" data-action="${action}"${dataValue}${
    disabled ? ' disabled' : ''
  }>${label}</button>`;
}

function renderBetStack(g) {
  const denomsDesc = [...g.rules.table.chipDenominations].sort((a, b) => b - a);
  const grew = g.betCents > prevBetCents;
  prevBetCents = g.betCents;
  const chips = chipBreakdown(g.betCents, denomsDesc)
    .map((v) => `<span class="stack-chip">${chipSvg(v)}</span>`)
    .join('');
  return `<div class="bet-stack${grew ? ' grew' : ''}">${chips}</div>`;
}

// The floating lightbulb that toggles the hint; only when hints are enabled.
function hintFab(g) {
  if (!g.rules.teaching?.showBasicStrategyHints) return '';
  return `<button class="btn icon hint-fab" data-action="hint" aria-label="Basic-strategy hint" title="Basic-strategy hint">${icon('hint')}</button>`;
}

// Circular surrender button, stacked above the hint lightbulb.
function surrenderFab() {
  return `<button class="btn icon surrender-fab" data-action="surrender" aria-label="Surrender" title="Surrender">${icon('surrender')}</button>`;
}

/** A settings switch for a device feature; greyed out with a note where the
 * phone/browser doesn't support it (e.g. iPhone has no web vibration). */
function deviceToggle(action, label, on, supported) {
  return `<div class="settings-row">
        <span class="settings-label">${label}</span>
        <button class="settings-toggle${on && supported ? ' on' : ''}" data-action="${action}" aria-label="${label}"
                role="switch" aria-checked="${on && supported}"${supported ? '' : ' disabled'}>
          <span class="toggle-knob"></span>
        </button>
      </div>${supported ? '' : '<p class="settings-example">Not supported on this device</p>'}`;
}

/** A row of segmented choices; each button carries `data-value="key=value"`. */
function segRow(label, key, choices, current) {
  const id = `seg-${key}`;
  return `<div class="settings-row settings-row-stack">
        <span class="settings-label" id="${id}">${label}</span>
        <div class="seg" role="radiogroup" aria-labelledby="${id}">
          ${choices
            .map(
              ([value, text]) =>
                `<button class="seg-btn${value === current ? ' on' : ''}" data-action="setRule" data-value="${key}=${value}"
                         role="radio" aria-checked="${value === current}">${text}</button>`
            )
            .join('')}
        </div>
      </div>`;
}

function switchRow(action, value, label, on, enabled = true) {
  return `<div class="settings-row">
        <span class="settings-label">${label}</span>
        <button class="settings-toggle${on ? ' on' : ''}" data-action="${action}" data-value="${value}" aria-label="${label}"
                role="switch" aria-checked="${on}"${enabled ? '' : ' disabled'}>
          <span class="toggle-knob"></span>
        </button>
      </div>`;
}

/**
 * Settings → Rules: the table rules a casino varies. Like the deck count they
 * take effect at the next betting round; the hint advisor recomputes from
 * them, so strategy advice always matches the rules in play.
 */
function renderRulesSettings(r) {
  if (!r) return '';
  return `<div class="settings-section">Rules</div>
      <p class="settings-example">Match your casino. Rule changes apply at the next betting round.</p>
      ${segRow('Dealer on soft 17', 'hitsSoft17', [[false, 'Stands (S17)'], [true, 'Hits (H17)']], r.hitsSoft17)}
      ${segRow('Blackjack pays', 'blackjackPayout', [[1.5, '3 to 2'], [1.2, '6 to 5']], r.blackjackPayout)}
      ${segRow('Double down on', 'doubleRestriction', [['any', 'Any 2 cards'], ['9-11', '9–11'], ['10-11', '10–11']], r.doubleRestriction)}
      ${switchRow('toggleRule', 'doubleAfterSplit', 'Double after split', r.doubleAfterSplit)}
      ${switchRow('toggleRule', 'surrender', 'Surrender', r.surrender !== 'none')}
      ${r.blackjackPayout === 1.2 ? '<p class="settings-example">6 to 5 costs about 1.4¢ more per $1 bet, several times the usual house edge — avoid these tables if you can.</p>' : ''}`;
}

/** A row of look choices (table / card face / card back), each a swatch over its name. */
function lookRow(label, key, current, enabled = true) {
  const id = `look-${key}`;
  return `<div class="settings-row settings-row-stack">
        <span class="settings-label" id="${id}">${label}</span>
        <div class="seg seg-look" role="radiogroup" aria-labelledby="${id}">
          ${APPEARANCE_CHOICES[key]
            .map((value) => {
              const on = enabled && value === current;
              return `<button class="seg-btn${on ? ' on' : ''}" data-action="setAppearance" data-value="${key}=${value}"
                         role="radio" aria-checked="${on}"${enabled ? '' : ' disabled'}>
                    <span class="swatch sw-${key}-${value}" aria-hidden="true"></span>${APPEARANCE_LABELS[key][value]}</button>`;
            })
            .join('')}
        </div>
      </div>`;
}

/** Settings → Appearance. Cosmetic only, so a choice shows on the table at once. */
function renderAppearanceSettings(s) {
  const face = s?.cardFace ?? APPEARANCE_CHOICES.cardFace[0];
  const noir = face === 'noir';
  return `<div class="settings-section">Appearance</div>
      ${lookRow('Table', 'tableTheme', s?.tableTheme ?? APPEARANCE_CHOICES.tableTheme[0])}
      ${lookRow('Card face', 'cardFace', face)}
      ${lookRow('Card back', 'cardBack', s?.cardBack ?? APPEARANCE_CHOICES.cardBack[0], !noir)}
      ${noir ? '<p class="settings-example">Noir cards have their own black and gold back.</p>' : ''}`;
}

function teachingToggle(key, label, t, enabled = true) {
  return switchRow('toggleTeaching', key, label, !!t[key] && enabled, enabled);
}

/** A native dollar-amount dropdown (big, familiar tap target on phones). */
function amountSelect(action, label, values, current) {
  return `<select class="settings-select" data-action="${action}" aria-label="${label}">
      ${values
        .map((v) => `<option value="${v}"${v === current ? ' selected' : ''}>${formatMoney(v * 100)}</option>`)
        .join('')}
    </select>`;
}

/** What Settings says after "Check for updates". */
const UPDATE_STATUS = {
  checking: 'Checking…',
  current: 'You’re up to date',
  found: 'Found one. Tap Done, then Update app.',
  failed: 'Couldn’t check. Are you online?',
  unavailable: 'Not available in this browser',
};

function renderSettingsPanel(g, options) {
  const on = options.settings?.softDisplayBothValues ?? false;
  const decks = options.settings?.numberOfDecks ?? 6;
  const maxBet = options.settings?.maxBet ?? 500;
  const startAmount = options.settings?.startingAmount ?? 500;
  const showStart = options.settings?.showStartingAmount ?? false;
  const showCount = options.settings?.showCardCount ?? true;
  const cutCard = options.settings?.randomCutCard ?? false;
  const strategy = options.settings?.strategy ?? 'basic';
  const t = g.rules.teaching || {};
  const countSystem = countSystemOf(t);
  const countingActive = t.showCardCounting && t.countingSystem !== 'none' && !g.rules.shoe.continuousShuffle;
  const shoeDepletes = !g.rules.shoe.continuousShuffle;
  return `<div class="settings-panel" role="dialog" aria-modal="true" aria-label="Settings">
      <button class="btn settings-close" data-action="closeSettings" aria-label="Close settings">Done</button>
      <p class="settings-example">Deck and rule changes apply at the next betting round. Changing the starting amount begins a new bankroll after this hand.</p>
      <div class="settings-section">Table</div>
      <div class="settings-row settings-row-stack">
        <span class="settings-label" id="decks-label">Number of decks</span>
        <div class="seg" role="radiogroup" aria-labelledby="decks-label">
          ${choicesWith(DECK_CHOICES, decks)
            .map(
              (n) =>
                `<button class="seg-btn${n === decks ? ' on' : ''}" data-action="setDecks" data-value="${n}"
                         role="radio" aria-checked="${n === decks}" aria-label="${n} deck${n === 1 ? '' : 's'}">${n}</button>`
            )
            .join('')}
        </div>
      </div>
      <div class="settings-row">
        <span class="settings-label">Cut card</span>
        <button class="settings-toggle${cutCard ? ' on' : ''}" data-action="toggleCutCard" aria-label="Cut card"
                role="switch" aria-checked="${cutCard}"${shoeDepletes ? '' : ' disabled'}>
          <span class="toggle-knob"></span>
        </button>
      </div>
      <p class="settings-example">${
        cutCard
          ? 'Reshuffle at a random point late in the shoe'
          : 'Reshuffle at the same fixed depth every shoe'
      }</p>
      ${renderRulesSettings(options.settings?.tableRules)}
      <div class="settings-section">Bankroll</div>
      <div class="settings-row">
        <span class="settings-label">Starting amount</span>
        ${amountSelect('selectStartAmount', 'Starting amount', choicesWith(AMOUNT_CHOICES, startAmount), startAmount)}
      </div>
      <div class="settings-row">
        <span class="settings-label">Show starting amount</span>
        <button class="settings-toggle${showStart ? ' on' : ''}" data-action="toggleShowStartAmount" aria-label="Show starting amount"
                role="switch" aria-checked="${showStart}">
          <span class="toggle-knob"></span>
        </button>
      </div>
      <div class="settings-row">
        <span class="settings-label">Max bet</span>
        ${amountSelect(
          'selectMaxBet',
          'Max bet',
          choicesWith(AMOUNT_CHOICES.filter((v) => v <= startAmount), maxBet),
          maxBet
        )}
      </div>
      <div class="settings-section">Display</div>
      <div class="settings-row">
        <span class="settings-label">Show card count</span>
        <button class="settings-toggle${showCount ? ' on' : ''}" data-action="toggleCardCount" aria-label="Show card count"
                role="switch" aria-checked="${showCount}"${countingActive ? '' : ' disabled'}>
          <span class="toggle-knob"></span>
        </button>
      </div>
      <div class="settings-row">
        <span class="settings-label">Counting system</span>
        <select class="settings-select" data-action="selectCountSystem" aria-label="Counting system"${
          countingActive ? '' : ' disabled'
        }>
          ${Object.entries(COUNT_SYSTEMS)
            .map(([id, s]) => `<option value="${id}"${id === countSystem ? ' selected' : ''}>${s.label}</option>`)
            .join('')}
        </select>
      </div>
      ${countSystem === 'kevin' ? `<p class="settings-example">${COUNT_SYSTEMS.kevin.tags} Reversed from Hi-Lo: a low count is good. −${KEVIN_STRATEGY.countCutoff} or less is a hot deck, +${KEVIN_STRATEGY.countCutoff} or more is cold.</p>` : ''}
      <div class="settings-row">
        <span class="settings-label">Alternate soft value</span>
        <button class="settings-toggle${on ? ' on' : ''}" data-action="toggleSoftDisplay" aria-label="Alternate soft value"
                role="switch" aria-checked="${on}">
          <span class="toggle-knob"></span>
        </button>
      </div>
      <p class="settings-example">${on ? '4 or 14 · soft' : '14 · soft'}</p>
      ${renderAppearanceSettings(options.settings)}
      <div class="settings-section">Device</div>
      ${deviceToggle('toggleVibration', 'Vibration', options.settings?.vibration ?? true, canVibrate())}
      ${deviceToggle('toggleKeepAwake', 'Keep screen on', options.settings?.keepAwake ?? true, canKeepAwake())}
      <div class="settings-section">Teaching</div>
      ${teachingToggle('showBasicStrategyHints', 'Strategy hints', t)}
      ${teachingToggle('explainHints', 'Explain the hint', t, t.showBasicStrategyHints)}
      ${teachingToggle('warnOnStrategyDeviation', 'Flag mistakes', t)}
      ${teachingToggle('showTrueCount', 'Show true count', t, countingActive && showCount && countSystem !== 'kevin')}
      ${switchRow('toggleCountQuiz', 'countQuiz', 'Count quiz', !!options.settings?.countQuiz && countingActive, countingActive)}
      <p class="settings-example">Hides the count and asks you for the running count every ${QUIZ_EVERY} hands.</p>
      <div class="settings-row">
        <span class="settings-label">Hint strategy</span>
        <select class="settings-select" data-action="selectStrategy" aria-label="Hint strategy"${
          t.showBasicStrategyHints ? '' : ' disabled'
        }>
          ${listStrategies()
            .map((s) => `<option value="${s.id}"${s.id === strategy ? ' selected' : ''}>${s.label}</option>`)
            .join('')}
        </select>
      </div>
      ${strategy === 'kevin' ? `<p class="settings-example">Kevin's own rules for hard 12–16, read off Kevin's count. Not an optimal strategy — hints and mistake flags follow it instead of basic strategy.</p>` : ''}
      ${options.pwa ? `<div class="settings-section">App</div>${renderInstallSetting(options.install)}<div class="settings-row"><span class="settings-label" role="status">${UPDATE_STATUS[options.pwa.checkStatus] ?? 'App updates'}</span><button class="btn" data-action="checkUpdate">Check for updates</button></div>` : ''}
    </div>`;
}

const GERUND = { stand: 'Standing', hit: 'Hitting', double: 'Doubling', split: 'Splitting', surrender: 'Surrendering' };
const pctText = (p) => `${Math.round(p * 100)}%`;

/**
 * The note shown after a decision that differs from the selected strategy,
 * with what it cost in the advisor's computed EV (per $1 bet, and in dollars
 * for this hand's bet). Sits just above the controls, next to the hand. While
 * the count quiz hides the count, insurance is priced from a full shoe: the
 * odds from the cards seen would give the count away.
 */
function renderDeviation(d, g, options) {
  if (!d) return '';
  let html;
  if (d.kind === 'insurance') {
    const hideCount = !!options.settings?.countQuiz;
    const { ev, pTen } = hideCount ? insuranceOdds({}, g.rules) : d;
    if (ev < 0) {
      const lost = -ev;
      html =
        `Basic strategy: <strong>never take insurance</strong>. ${hideCount ? 'Normally' : 'From the cards seen,'} the hole card is a ten ` +
        `${pctText(pTen)} of the time (it needs over 33%) — insurance gives up about ${formatCostPerDollar(lost)} ` +
        `per $1 insured (≈ ${formatMoney(Math.round(lost * d.stakeCents))} here).`;
    } else {
      html =
        `Basic strategy says <strong>no insurance</strong> — but with the cards seen so far (${pctText(pTen)} tens left) ` +
        `it is slightly favourable here. That is a card-counting play, not a basic-strategy one.`;
    }
  } else {
    html = `${d.label} here was <strong>${ACTION_LABEL[d.recommended]}</strong>.`;
    if (d.cost != null && d.cost > 0) {
      html +=
        d.cost >= 0.005
          ? ` ${GERUND[d.chosen]} gives up about ${formatCostPerDollar(d.cost)} per $1 bet (≈ ${formatMoney(
              Math.round(d.cost * d.stakeCents)
            )} on this ${formatMoney(d.stakeCents)} hand).`
          : ` ${GERUND[d.chosen]} gives up under 1¢ per $1 bet — a near-tie.`;
    } else if (d.cost != null) {
      html += ' By the computed odds your play is just as good here.';
    }
  }
  return `<div class="deviation-note" role="status">${html}</div>`;
}


// The revealed hint panel (shown only after the lightbulb is tapped).
function renderHintPanel(g, options) {
  const teaching = g.rules.teaching || {};
  if (!teaching.showBasicStrategyHints || !options.ui?.hintShown) return '';
  const hand = activeHand(g);
  if (!hand || !g.dealerCards[0]) return '';
  const rec = recommend(options.settings?.strategy ?? 'basic', hand.cards, g.dealerCards[0], g.rules, {
    ...decisionContext(g),
    kevinCount: runningCount(g.shoe.seenCards ?? [], 'kevin'), // Kevin's strategy reads his own count
    hideCount: !!options.settings?.countQuiz,
  });
  // A chart that doesn't cover this hand falls back to computed basic strategy,
  // and the panel says so — never pass off a fallback as the user's chart.
  const showComputed = !rec.isUserDefined || rec.fallback;
  const lines = [];
  if (rec.fallback) {
    lines.push(`<p class="hint-why">“${rec.label}” doesn't cover this hand — showing the computed basic strategy.</p>`);
  }
  if (showComputed && teaching.explainHints) {
    lines.push(`<p class="hint-why">${explainAction(rec, g.dealerCards[0])}</p>`);
  } else if (!showComputed && rec.note) {
    lines.push(`<p class="hint-why">${rec.note}</p>`);
  }
  const caveat = showComputed
    ? rec.model === 'finite'
      ? 'Finite-deck calculation for this hand; previous rounds are not counted. Split values approximate sibling-hand histories. Cross-check your rules.'
      : rec.model === 'shoe'
        ? 'Calculated for your number of decks, without this hand and the upcard; previous rounds are not counted. Cross-check a chart for your rules.'
        : 'Infinite-deck approximation; deck-specific composition effects are not modeled. Cross-check a chart for your rules.'
    : 'User-defined strategy — not verified as optimal.';
  return `<div class="hint-panel">
      <p class="hint-move">${rec.fallback ? 'Basic strategy' : rec.label}: <strong>${ACTION_LABEL[rec.action]}</strong></p>
      ${lines.join('\n      ')}
      <p class="hint-caveat">${caveat}</p>
    </div>`;
}

/**
 * The hint for the insurance prompt. Basic strategy never insures: it pays
 * 2:1, so it only breaks even when the hole card is a ten more than 1/3 of the
 * time, and a full shoe has 4/13 ≈ 31% tens. When the count is on screen, the
 * panel also prices it from the cards seen so far (never the hole card).
 */
function renderInsuranceHint(g, options) {
  const teaching = g.rules.teaching || {};
  if (!teaching.showBasicStrategyHints || !options.ui?.hintShown) return '';
  const { pTen, ev, breakEven } = insuranceOdds(g.shoe, g.rules);
  const countShown =
    teaching.showCardCounting && teaching.countingSystem !== 'none' && !g.rules.shoe.continuousShuffle &&
    (options.settings?.showCardCount ?? true) && !options.settings?.countQuiz;
  const why = teaching.explainHints
    ? `<p class="hint-why">Insurance is a side bet that the dealer's hole card is a ten. It pays ${g.rules.payouts.insurance}:1, so it only breaks even if that happens more than ${pctText(breakEven)} of the time — but only 4 of 13 cards (about 31%) are tens.</p>`
    : '';
  const counted = countShown
    ? `<p class="hint-why">From the cards seen so far: ${pctText(pTen)} tens left, so insurance is worth ${ev >= 0 ? '+' : '−'}${formatCostPerDollar(Math.abs(ev))} per $1 insured.${
        ev >= 0 ? ' Card counters take it here.' : ''
      }</p>`
    : '';
  return `<div class="hint-panel">
      <p class="hint-move">Basic strategy: <strong>No insurance</strong></p>
      ${why}
      ${counted}
    </div>`;
}

// Icon + color treatment for each player action button.
const ACTION_META = {
  stand: { label: 'Stand', cls: 'act-stand' },
  split: { label: 'Split', cls: 'act-split' },
  double: { label: 'Double', cls: 'act-double' },
  hit: { label: 'Hit', cls: 'act-hit' },
};

function actionBtn(action, disabled) {
  const m = ACTION_META[action];
  return `<button class="btn action ${m.cls}" data-action="${action}"${disabled ? ' disabled' : ''}>
      <span class="act-icon" aria-hidden="true">${icon(action)}</span>
      <span class="act-label">${m.label}</span>
    </button>`;
}

function renderControls(g, options) {
  if (g.phase === Phase.Betting) {
    if (isBroke(g)) {
      return `<footer class="controls">
          <p class="broke-msg">Out of chips.</p>
          ${btn('rebuy', `Re-buy ${formatMoney(g.rules.table.startingBankroll * 100)}`, { cls: 'primary' })}
        </footer>`;
    }
    const chips = g.rules.table.chipDenominations
      .map((d) =>
        btn('chip', chipSvg(d), {
          value: d * 100,
          cls: 'chip',
          disabled: g.bankrollCents < d * 100,
        })
      )
      .join('');
    return `<footer class="controls">
        <div class="chips">${chips}</div>
        ${renderBetStack(g)}
        <div class="bet-row">
          <span class="bet-amount">Bet ${formatMoney(g.betCents)}</span>
          ${btn('clearBet', 'Clear', { disabled: g.betCents === 0, cls: 'btn-clear' })}
          ${btn('deal', 'Deal', { disabled: !canDeal(g), cls: 'btn-deal' })}
        </div>
      </footer>`;
  }

  if (g.phase === Phase.Insurance) {
    const cost = Math.floor(g.playerHands[0].stakeCents / 2);
    return `<footer class="controls">
        <p class="prompt">Dealer shows an Ace — take insurance?</p>
        ${btn('takeInsurance', `Insure ${formatMoney(cost)}`, { cls: 'primary' })}
        ${btn('declineInsurance', 'No')}
        ${hintFab(g)}
      </footer>`;
  }

  if (g.phase === Phase.PlayerTurn) {
    return `<footer class="controls">
        <div class="action-row">
          ${actionBtn('stand', !canStand(g))}
          ${actionBtn('split', !canSplit(g))}
          ${actionBtn('double', !canDouble(g))}
          ${actionBtn('hit', !canHit(g))}
        </div>
        ${canSurrender(g) ? surrenderFab() : ''}
        ${hintFab(g)}
      </footer>`;
  }

  // The staged dealer reveal: same (disabled) action row, so nothing jumps.
  if (g.phase === Phase.DealerTurn) {
    return `<footer class="controls" aria-busy="true">
        <div class="action-row">
          ${actionBtn('stand', true)}
          ${actionBtn('split', true)}
          ${actionBtn('double', true)}
          ${actionBtn('hit', true)}
        </div>
      </footer>`;
  }

  // The count quiz (between hands): − / + to set your answer, then Check → Continue.
  const quiz = options.ui?.quiz;
  if (quiz) {
    return quiz.result
      ? `<footer class="controls">${btn('quizContinue', 'Continue', { cls: 'primary quiz-continue' })}</footer>`
      : `<footer class="controls">
          <div class="quiz-row">
            <button class="btn quiz-step" data-action="quizMinus" aria-label="Lower">−</button>
            <span class="quiz-guess" aria-live="polite">${fmtRunning(quiz.guess)}</span>
            <button class="btn quiz-step" data-action="quizPlus" aria-label="Higher">+</button>
            ${btn('quizCheck', 'Check', { cls: 'primary quiz-check' })}
          </div>
        </footer>`;
  }

  // RoundOver: deal again at the same bet in one tap, or go back to betting.
  if (canRebet(g)) {
    return `<footer class="controls">
        <div class="round-row">
          ${btn('next', 'Change bet')}
          ${btn('rebet', `Rebet ${formatMoney(rebetCents(g))} &amp; deal`, { cls: 'primary' })}
        </div>
      </footer>`;
  }
  return `<footer class="controls">
      ${btn('next', 'Next hand', { cls: 'primary' })}
    </footer>`;
}

// Big center overlay shown at round-over. The headline is derived from the
// engine's own settled figures (returnCents/stakeCents/insurance*) — pure
// arithmetic on what the engine computed, never a re-derivation of payout rules.
function renderResultOverlay(g) {
  const hands = g.playerHands;
  if (!hands.length) return '';
  // Include the insurance side bet (wagered vs. credited back) so the headline
  // matches the actual bankroll change — e.g. a losing hand fully hedged by
  // insurance reads as a push, not a loss.
  const insuranceNet = (g.insuranceReturnCents ?? 0) - (g.insuranceCents ?? 0);
  const net = hands.reduce((s, h) => s + (h.returnCents - h.stakeCents), 0) + insuranceNet;
  let cls, text, amount = '';
  if (net > 0) {
    cls = 'won';
    text = hands.length === 1 && hands[0].outcome === 'blackjack' ? 'BLACKJACK!' : 'YOU WON';
    amount = formatMoney(net);
  } else if (net < 0) {
    cls = 'lost';
    text = hands.length === 1 && hands[0].outcome === 'surrender' ? 'SURRENDERED' : 'DEALER WINS';
  } else {
    cls = 'push';
    text = 'PUSH';
  }
  return `<div class="result-overlay ${cls}" role="status">
      <span class="result-text">${text}</span>
      ${amount ? `<span class="result-amount">${amount}</span>` : ''}
    </div>`;
}

/** The count-quiz question / answer, shown in the middle of the felt. */
function renderQuizPanel(quiz, system) {
  const body = quiz.result
    ? quiz.result.right
      ? `<p class="hint-move">Correct! The running count is <strong>${fmtRunning(quiz.answer)}</strong>.</p>`
      : `<p class="hint-move">It's <strong>${fmtRunning(quiz.answer)}</strong> — you said ${fmtRunning(quiz.guess)}.</p>
         <p class="hint-why">${COUNT_SYSTEMS[system].tags} The hole card only counts once it's turned over.</p>`
    : `<p class="hint-move">Count check: what's the <strong>running count</strong>?</p>
       <p class="hint-why">Every card seen since the last shuffle, including the dealer's.</p>`;
  return `<div class="hint-panel quiz-panel" role="status">${body}</div>`;
}

// Shown in place of the felt branding while controls.js holds the 2s pause
// for a reshuffle/restart — same markup/style as the round-over overlay above.
// The message is "RESHUFFLE" for a deck change, "NEW GAME" for a starting-amount
// change (which also resets the bankroll).
function renderReshuffleOverlay(message = 'RESHUFFLE') {
  return `<div class="result-overlay reshuffle" role="status">
      <span class="result-text">${message}</span>
    </div>`;
}

function rulesChip(rules) {
  const pay =
    rules.payouts.blackjack === 1.5
      ? '3:2'
      : rules.payouts.blackjack === 1.2
        ? '6:5'
        : `${rules.payouts.blackjack}×`;
  return `${rules.shoe.numberOfDecks}D · ${rules.dealer.hitsSoft17 ? 'H17' : 'S17'} · ${pay}`;
}

// Curved branding "printed" on the felt — the table name plus the two headline
// rules, all derived from config (never hardcoded), echoing the rulesChip logic.
function feltBranding(rules) {
  const name = rules.table?.name || '';
  const pay =
    rules.payouts.blackjack === 1.5
      ? 'PAYS 3 TO 2'
      : rules.payouts.blackjack === 1.2
        ? 'PAYS 6 TO 5'
        : `PAYS ${rules.payouts.blackjack}×`;
  const dealerLine = rules.dealer.hitsSoft17 ? 'DEALER HITS SOFT 17' : 'DEALER STANDS ON SOFT 17';
  const nameText = name
    ? `<text class="brand-name"><textPath href="#brandArcName" startOffset="50%">${name}</textPath></text>`
    : '';
  return `<div class="felt-brand" aria-hidden="true">
      <svg viewBox="0 0 320 96" class="felt-brand-svg" preserveAspectRatio="xMidYMid meet">
        <defs>
          <path id="brandArcName" d="M 66 16 Q 160 34 254 16" fill="none"/>
          <path id="brandArcPay" d="M 16 48 Q 160 82 304 48" fill="none"/>
          <path id="brandArcSub" d="M 44 72 Q 160 94 276 72" fill="none"/>
        </defs>
        ${nameText}
        <text class="brand-pay"><textPath href="#brandArcPay" startOffset="50%">${pay}</textPath></text>
        <text class="brand-sub"><textPath href="#brandArcSub" startOffset="50%">${dealerLine}</textPath></text>
      </svg>
    </div>`;
}

// ── card-counting readout (Phase 4) ─────────────────────────────────────────
const signClass = (n) => (n > 0 ? 'pos' : n < 0 ? 'neg' : 'zero');
/** The counting system in play, falling back to Hi-Lo for anything unimplemented. */
const countSystemOf = (teaching) => (Object.hasOwn(COUNT_SYSTEMS, teaching?.countingSystem) ? teaching.countingSystem : 'hi-lo');
const fmtRunning = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n);
function fmtTrue(n) {
  const r = Math.round(n * 10) / 10; // round first so −0.04 shows "0.0", not "−0.0"
  return (r > 0 ? '+' : r < 0 ? '−' : '') + Math.abs(r).toFixed(1);
}

/**
 * Live Hi-Lo readout. Shown only for a depleting shoe (counting is meaningless
 * under a continuous shuffler) and when the config enables it. Reads the count
 * straight from the shoe's seen cards, so it reflects exactly what the player
 * has seen — the hole card only once it's revealed.
 */
function renderCount(g, options) {
  const t = g.rules.teaching || {};
  const showCount = options.settings?.showCardCount ?? true;
  if (!t.showCardCounting || t.countingSystem === 'none' || g.rules.shoe.continuousShuffle || !showCount) {
    return '';
  }
  const system = countSystemOf(t);
  const label = system === 'kevin' ? 'Kevin' : COUNT_SYSTEMS[system].label;
  const { running, trueCount, decksRemaining } = countFromShoe(g.shoe, system);
  if (options.settings?.countQuiz) {
    return `<div class="count-bar" role="status" aria-label="Card counting readout">
        <span class="count-system">${label}</span>
        <span class="count-stat"><span class="count-label">Count hidden — quiz on</span></span>
        <span class="count-decks">${decksRemaining.toFixed(1)} decks</span>
      </div>`;
  }
  // Kevin's count is judged on the raw running count (hot / normal / cold), has
  // no true count, and is reversed from Hi-Lo — so it is coloured by deck state,
  // not by sign: a negative count is the good one.
  const state = deckState(running);
  const stateClass = { hot: 'pos', cold: 'neg', normal: 'zero' }[state];
  const secondPart = system === 'kevin'
    ? `<span class="count-stat"><span class="count-label">Deck</span><span class="count-val ${stateClass}">${
        { hot: 'Hot', cold: 'Cold', normal: 'Normal' }[state]
      }</span></span>`
    : t.showTrueCount
      ? `<span class="count-stat"><span class="count-label">True</span><span class="count-val ${signClass(
          Math.round(trueCount * 10)
        )}">${fmtTrue(trueCount)}</span></span>`
      : '';
  return `<div class="count-bar" role="status" aria-label="Card counting readout">
      <span class="count-system">${label}</span>
      <span class="count-stat"><span class="count-label">Running</span><span class="count-val ${
        system === 'kevin' ? stateClass : signClass(running)
      }">${fmtRunning(running)}</span></span>
      ${secondPart}
      <span class="count-decks">${decksRemaining.toFixed(1)} decks</span>
    </div>`;
}

// Rounds a polygon's corners by cutting back along each edge and joining with
// a quadratic curve — same rounded-corner language as the card's own rx.
function roundedPolygonPath(pts, r) {
  const n = pts.length;
  const parts = [];
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    const v1x = curr[0] - prev[0],
      v1y = curr[1] - prev[1];
    const v1len = Math.hypot(v1x, v1y) || 1;
    const r1 = Math.min(r, v1len / 2);
    const p1x = curr[0] - (v1x / v1len) * r1,
      p1y = curr[1] - (v1y / v1len) * r1;
    const v2x = next[0] - curr[0],
      v2y = next[1] - curr[1];
    const v2len = Math.hypot(v2x, v2y) || 1;
    const r2 = Math.min(r, v2len / 2);
    const p2x = curr[0] + (v2x / v2len) * r2,
      p2y = curr[1] + (v2y / v2len) * r2;
    parts.push(`${i === 0 ? 'M' : 'L'} ${p1x.toFixed(2)} ${p1y.toFixed(2)}`);
    parts.push(`Q ${curr[0].toFixed(2)} ${curr[1].toFixed(2)} ${p2x.toFixed(2)} ${p2y.toFixed(2)}`);
  }
  parts.push('Z');
  return parts.join(' ');
}

function renderDeckStack(g) {
  if (g.shoe.continuousShuffle) return '';
  const total = g.shoe.cards.length;
  const deckPct = Math.max(0, Math.min(1, (total - g.shoe.pos) / total));
  // Portrait card (60×84) — exact same proportions as game cards.
  // Left face (84h, depth going lower-left) is cream/white like card-stock edges.
  // Rendered inside .rules-line, so it hangs just below the count readout on any
  // phone (notch or not) and can bleed past the screen edge; the SVG is then
  // rotated 45° via CSS from its top-right corner anchor.
  const D = deckPct * 24;
  const { stack } = cardSkin().face; // edge colours match the card face in use
  const hD = D / 2;

  // Left face (84h = long side) — the card-stock edge color, rounded to match the card's rx
  const leftFace =
    D > 0.1
      ? `<path d="${roundedPolygonPath(
          [
            [24, 0],
            [24 - D, hD],
            [24 - D, 84 + hD],
            [24, 84],
          ],
          6
        )}" fill="${stack.side}"/>`
      : '';
  // Bottom face (60w = short side) — slightly darker, rounded to match the card's rx
  const bottomFace =
    D > 0.1
      ? `<path d="${roundedPolygonPath(
          [
            [24, 84],
            [24 - D, 84 + hD],
            [84 - D, 84 + hD],
            [84, 84],
          ],
          6
        )}" fill="${stack.bottom}"/>`
      : '';
  // Card edge lines on left face
  const edgeLines =
    D > 0.1
      ? Array.from({ length: 6 }, (_, i) => {
          const y = ((i + 1) * 84) / 7;
          return `<line x1="24" y1="${y.toFixed(1)}" x2="${(24 - D).toFixed(1)}" y2="${(y + hD).toFixed(1)}" stroke="${stack.line}" stroke-width="0.6"/>`;
        }).join('')
      : '';

  // Embed the exact game card back as a nested SVG at x=24, y=0 (same 60×84 viewBox).
  // Rename the pattern ID to avoid document-level conflicts with the game cards.
  const cardBack = cardBackSvg()
    .replace('<svg class="card-svg"', '<svg x="24" y="0" width="60" height="84"')
    .replace(/cardBackLattice/g, 'deckBackLattice');

  return `<div class="deck-stack-wrap" aria-label="Remaining shoe depth" data-shuffling="${g.justReshuffled ? 'true' : 'false'}">
    <svg class="deck-stack-svg" viewBox="0 0 84 96" xmlns="http://www.w3.org/2000/svg">
      ${leftFace}
      ${bottomFace}
      ${cardBack}
      ${edgeLines}
    </svg>
  </div>`;
}

// ── betting simulator screen (Phase 5) ───────────────────────────────────────
const pct = (x) => Math.round(x * 100) + '%';
const fmtMoneySigned = (cents) => (cents < 0 ? '−' : '') + formatMoney(Math.abs(Math.round(cents)));

/** An SVG histogram of the per-session P&L distribution, themed via CSS vars. */
function histogramSvg(r) {
  const { bins, maxCount, lo, hi } = buildHistogram(r.nets, 29);
  if (!bins.length) return '';
  const W = 360, H = 200, padL = 8, padR = 8, padT = 10, padB = 26;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const barW = chartW / bins.length;
  const xFor = (cents) => padL + (hi === lo ? 0 : ((cents - lo) / (hi - lo)) * chartW);

  const bars = bins
    .map((b, i) => {
      const h = maxCount ? (b.count / maxCount) * chartH : 0;
      const x = padL + i * barW;
      const y = padT + chartH - h;
      const fill = (b.lo + b.hi) / 2 < 0 ? 'var(--lose)' : 'var(--win)';
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(0.6, barW - 1).toFixed(1)}" height="${h.toFixed(1)}" rx="1" fill="${fill}"/>`;
    })
    .join('');

  // Dashed reference line + label at $0, when the range straddles it.
  let zero = '';
  if (lo < 0 && hi > 0) {
    const zx = xFor(0).toFixed(1);
    zero =
      `<line x1="${zx}" y1="${padT}" x2="${zx}" y2="${padT + chartH}" stroke="var(--paper)" stroke-opacity="0.5" stroke-dasharray="3 3"/>` +
      `<text x="${zx}" y="${H - padB + 15}" text-anchor="middle" class="sim-axis">$0</text>`;
  }
  const axis =
    `<text x="${padL}" y="${H - padB + 15}" text-anchor="start" class="sim-axis">${fmtMoneySigned(lo)}</text>` +
    `<text x="${W - padR}" y="${H - padB + 15}" text-anchor="end" class="sim-axis">${fmtMoneySigned(hi)}</text>`;

  return `<svg class="sim-hist" viewBox="0 0 ${W} ${H}" role="img" aria-label="Session profit-and-loss distribution">${bars}${zero}${axis}</svg>`;
}

function renderSimResult(r) {
  const rules = r.rules;
  const stat = (label, val, cls = '') =>
    `<div class="sim-stat"><span class="sim-stat-val ${cls}">${val}</span><span class="sim-stat-label">${label}</span></div>`;
  return `
    <div class="sim-stats">
      ${stat('Mean', fmtMoneySigned(r.meanCents), signClass(r.meanCents))}
      ${stat('Median', fmtMoneySigned(r.medianCents), signClass(r.medianCents))}
      ${stat('Ruined', pct(r.ruinRate), r.ruinRate > 0 ? 'neg' : '')}
      ${stat('Best', fmtMoneySigned(r.bestCents), 'pos')}
      ${stat('Worst', fmtMoneySigned(r.worstCents), 'neg')}
    </div>
    ${histogramSvg(r)}
    <p class="sim-caption">${BETTING_SYSTEMS[r.system].label}, hands played by ${r.play === 'kevin' ? "Kevin's rules" : 'basic strategy'}: ${r.count.toLocaleString()} sessions, up to ${r.handsPerSession} completed hands each, from ${formatMoney(rules.table.startingBankroll * 100)}. ${pct(r.pctUp)} finished ahead, ${pct(r.pctDown)} behind. Bars left of the $0 line are losing sessions.</p>`;
}

const simProgressText = (sim) => `Completed ${sim.progress ?? 0} of ${sim.sessions} sessions…`;

/**
 * While a simulation runs, only its counter changes. Update it in place: a
 * rebuild on every tick would end a scroll or swallow a tap on Cancel. Returns
 * false when the running screen isn't up yet.
 */
function updateSimProgress(root, sim) {
  const bar = sim?.running ? root.querySelector?.('.sim-view progress') : null;
  if (!bar) return false;
  bar.value = sim.progress ?? 0;
  root.querySelector('.sim-status').textContent = simProgressText(sim);
  return true;
}

function renderSimulator(g, options) {
  const sim = options.ui?.sim || {};
  const opt = (action, value, current, label) =>
    `<button class="btn sim-opt ${value == current ? 'on' : ''}" data-action="${action}" data-value="${value}">${label}</button>`;
  const systems = Object.entries(BETTING_SYSTEMS).map(([key, s]) => opt('simSystem', key, sim.system, s.label));
  const play = sim.play ?? 'basic';
  const ratio = sim.ratio ?? KEVIN_RATIOS[0];
  // Kevin's ladder: show the ratio choice and the opening ladder it produces
  // for the table in play, so the numbers being simulated are on screen.
  let kevinRows = '';
  if (sim.system === 'kevin') {
    const cashCents = Math.round(g.rules.table.startingBankroll * 100);
    const ladder = kevinLadderSteps({
      cashCents,
      startCashCents: cashCents,
      baseBetCents: Math.round(g.rules.table.minBet * 100),
      tableMaxCents: Math.round(g.rules.table.maxBet * 100),
      ratio,
    });
    kevinRows = `<div class="sim-row"><span class="sim-label">Cash ÷ bet</span>${KEVIN_RATIOS.map((v) => opt('simRatio', v, ratio, `${v}×`)).join('')}</div>
          <p class="sim-caption">From ${formatMoney(cashCents)}: starting bet ${formatMoney(ladder[0])}, ladder ${ladder
            .map((c) => formatMoney(c))
            .join(' → ')}. One step up after each loss, back to the start after a win; the starting bet doubles each time the cash doubles. A loss-chasing progression — it does not change the house edge.</p>`;
  }
  const playNote = play === 'kevin'
    ? `<p class="sim-caption">Kevin's rules: stand on 12+ against a dealer 2–6; hit 12–16 against 7 or higher unless his count is −${KEVIN_STRATEGY.countCutoff} or less; hit 12 against 2–3 at +${KEVIN_STRATEGY.countCutoff} or more. Soft hands, doubles, splits and surrender follow basic strategy.</p>`
    : '';
  const body = sim.running
    ? `<div class="sim-status" role="status">${simProgressText(sim)}</div>
      <progress max="${sim.sessions}" value="${sim.progress ?? 0}" aria-label="Simulation progress"></progress>
      ${btn('cancelSim', 'Cancel simulation')}`
    : sim.error ? '<div class="sim-status" role="alert">Simulation could not finish. Please try again.</div>'
    : sim.result
      ? renderSimResult(sim.result)
      : '<div class="sim-status muted">Pick a system and run a simulation to see the outcome distribution.</div>';

  return `<div class="game sim-view">
      <header class="topbar">
        <button class="btn icon" data-action="closeSim" aria-label="Back to the table" title="Back to the table">←</button>
        <span class="sim-title">Betting Simulator</span>
        <span class="rules-chip">${rulesChip(g.rules)}</span>
      </header>
      <div class="sim-scroll">
        <div class="sim-controls">
          <div class="sim-row"><span class="sim-label">System</span>${systems.join('')}</div>
          ${kevinRows}
          <div class="sim-row"><span class="sim-label">Hands by</span>${opt('simPlay', 'basic', play, 'Basic strategy')}${opt('simPlay', 'kevin', play, "Kevin's rules")}</div>
          ${playNote}
          <div class="sim-row"><span class="sim-label">Sessions</span>${[1000, 2000, 5000].map((v) => opt('simSessions', v, sim.sessions, v.toLocaleString())).join('')}</div>
          <div class="sim-row"><span class="sim-label">Hands each</span>${[50, 100, 200].map((v) => opt('simHands', v, sim.hands, v)).join('')}</div>
          <button class="btn primary sim-run" data-action="runSim"${sim.running ? ' disabled' : ''}>Run simulation</button>
        </div>
        ${body}
      </div>
    </div>`;
}

function renderContent(root, g, options = {}) {
  if (options.ui?.view === 'sim') {
    root.innerHTML = renderSimulator(g, options);
    return;
  }
  if (options.ui?.view === 'train' && options.stats) {
    root.innerHTML = renderTrainer(g, options);
    return;
  }
  const warnings = options.warnings ?? [];
  const muted = options.settings?.muted ?? false;
  const settingsShown = options.ui?.settingsShown ?? false;
  const showStart = options.settings?.showStartingAmount ?? false;
  const startLabel = showStart
    ? `<span class="bankroll-start">start ${formatMoney(g.rules.table.startingBankroll * 100)}</span>`
    : '';
  root.innerHTML = `<div class="game">
      <header class="topbar">
        <span class="bankroll-group">
          <span class="bankroll">${formatMoney(g.bankrollCents)}</span>
          ${startLabel}
        </span>
        <span class="topbar-actions">
          ${
            g.phase === Phase.Betting
              ? `<button class="btn icon" data-action="askReset" aria-label="Reset bankroll" title="Reset bankroll">${icon('reset')}</button>`
              : ''
          }
          ${
            g.phase === Phase.Betting
              ? `<button class="btn icon" data-action="openTrain" aria-label="Practice: stats, strategy chart and drills" title="Practice">${icon('practice')}</button>`
              : ''
          }
          <button class="btn icon" data-action="openSim" aria-label="Betting simulator" title="Betting simulator">${icon('chart')}</button>
          <button class="btn icon" data-action="toggleMute" aria-label="${muted ? 'Unmute' : 'Mute'}" title="${muted ? 'Unmute' : 'Mute'}">${icon(muted ? 'muted' : 'sound')}</button>
          <button class="btn icon" data-action="openSettings" aria-label="Settings" title="Settings">${icon('settings')}</button>
        </span>
      </header>
      ${
        options.ui?.confirmReset && g.phase === Phase.Betting
          ? `<div class="confirm-bar" role="alertdialog" aria-label="Confirm bankroll reset">
              <span>Reset bankroll to ${formatMoney(g.rules.table.startingBankroll * 100)}?</span>
              ${btn('cancelReset', 'Cancel')}
              ${btn('reset', 'Reset', { cls: 'primary' })}
            </div>`
          : ''
      }
      ${settingsShown ? '<div class="settings-backdrop" data-action="closeSettings"></div>' : ''}
      ${settingsShown ? renderSettingsPanel(g, options) : ''}
      ${renderCount(g, options)}
      <div class="rules-line"><span class="rules-chip">${rulesChip(g.rules)}</span>${renderDeckStack(g)}</div>
      ${g.roundVoided ? '<p class="game-notice" role="status">Shoe ran out. This hand was voided, all stakes refunded, and a fresh shoe shuffled.</p>' : ''}
      ${settingsPending(options.settings, g.rules) ? '<p class="game-notice" role="status">Settings will apply at the next betting round.</p>' : ''}
      ${options.saveFailed ? '<p class="game-notice" role="status">Can’t save on this device right now. Your bankroll and settings may be lost when you close the app.</p>' : ''}
      ${renderPwa(g, options.pwa)}
      <div class="table-area">
        ${renderDealer(g, options)}
        ${
          options.ui?.reshuffling
            ? renderReshuffleOverlay(options.ui?.reshuffleMessage)
            : options.ui?.quiz
              ? renderQuizPanel(options.ui.quiz, countSystemOf({ countingSystem: options.ui.quiz.system }))
              : g.phase === Phase.RoundOver
              ? renderResultOverlay(g)
              : // The hint takes the branding's place between the hands, so
                // opening it never pushes the player's cards off a short screen.
                (g.phase === Phase.PlayerTurn && renderHintPanel(g, options)) ||
                (g.phase === Phase.Insurance && renderInsuranceHint(g, options)) ||
                feltBranding(g.rules)
        }
        ${renderPlayer(g, options)}
      </div>
      ${renderDeviation(options.ui?.deviation, g, options)}
      ${renderInstallHint(g, options)}
      ${renderControls(g, options)}
      ${
        warnings.length
          ? `<div class="config-warnings" role="status"><strong>Config notes:</strong><ul>${warnings
              .map((w) => `<li>${w}</li>`)
              .join('')}</ul></div>`
          : ''
      }
    </div>`;
}

const IOS_STEPS = `tap ${icon('share')}&nbsp;<strong>Share</strong> (in <strong>•••</strong> on iOS&nbsp;26), then <strong>Add to Home Screen</strong>`;

/**
 * The "install this app" bar: only while betting (never mid-hand), only in a
 * browser tab that can install, and gone for good once closed (Settings → App
 * still offers it).
 */
function renderInstallHint(g, options) {
  const kind = installHintKind(options.install);
  if (!kind || g.phase !== Phase.Betting || options.settings?.installHintDismissed) return '';
  if (options.ui?.settingsShown || options.ui?.confirmReset) return '';
  if (kind === 'prompt') {
    return `<div class="confirm-bar install-hint" role="status">
      <span>Install the app to play full screen and offline.</span>
      <span class="install-actions">${btn('dismissInstallHint', 'Not now')}${btn('installApp', 'Install', { cls: 'primary' })}</span>
    </div>`;
  }
  return `<div class="confirm-bar install-hint" role="status">
    <span>Install the app: ${IOS_STEPS}.</span>
    <span class="install-actions">${btn('dismissInstallHint', 'Got it')}</span>
  </div>`;
}

function renderInstallSetting(install) {
  const kind = installHintKind(install);
  if (kind === 'prompt') {
    return '<div class="settings-row"><span class="settings-label">Play full screen and offline</span><button class="btn" data-action="installApp">Install app</button></div>';
  }
  if (kind === 'ios') {
    return `<div class="settings-row"><span class="settings-label">Install app</span></div><p class="settings-example install-steps">In Safari, ${IOS_STEPS}.</p>`;
  }
  return '';
}

function renderPwa(g, pwa) {
  if (!pwa) return '';
  if (pwa.updating) return '<div class="pwa-status" role="status">Updating app… Please wait.</div>';
  const stable = g.phase === Phase.Betting || g.phase === Phase.RoundOver;
  return '<div class="pwa-status" role="status">' +
    (pwa.error ? 'Offline setup or update unavailable. Try again while online.' : pwa.readyToast ? 'Ready for offline play' : '') +
    (pwa.updateAvailable ? btn('installUpdate', stable ? 'Update app' : 'Update after this hand', { disabled: !stable }) : '') + '</div>';
}

// The table's phase and the hand being played at the last render (see below).
let lastPhase = null;
let lastTurn = '';

/**
 * Rebuilding the table drops its scroll position, which matters when split hands
 * overflow a short screen. Keep it within a phase, start each new phase at the
 * top (the dealer's cards), and whenever play moves to another split hand, that
 * hand gets a card or the hint opens above it, scroll just enough to show the
 * whole hand.
 */
function restoreTableScroll(root, g, prevScroll) {
  const table = root.querySelector?.('.table-area');
  if (!table) return;
  const hands = g.playerHands;
  const turn = g.phase === Phase.PlayerTurn && hands.length > 1
    ? [hands.length, g.activeHandIndex, activeHand(g)?.cards.length, !!table.querySelector('.hint-panel')].join()
    : '';
  if (prevScroll != null && g.phase === lastPhase) table.scrollTop = prevScroll;
  const hand = turn && (prevScroll == null || turn !== lastTurn) ? table.querySelector('.hand-block.active') : null;
  if (hand) {
    const view = table.getBoundingClientRect();
    const box = hand.getBoundingClientRect();
    if (box.bottom > view.bottom) table.scrollTop += Math.ceil(box.bottom - view.bottom);
    else if (box.top < view.top) table.scrollTop -= Math.ceil(view.top - box.top);
  }
  lastPhase = g.phase;
  lastTurn = turn;
}

// Set while the focused button has nowhere to go (every button is disabled during
// the dealer's turn), so the first render with a usable one can give focus back.
let focusWaiting = false;

// The simulator screen or Practice tab at the last render, to keep its scroll position.
let lastScreen = '';

/** Whole-tree renders retain keyboard focus and scroll position where possible. */
export function render(root, g, options = {}) {
  if (options.ui?.view === 'sim' && updateSimProgress(root, options.ui.sim)) return;
  const active = root.ownerDocument?.activeElement;
  const action = root.contains?.(active) ? active?.dataset?.action : null;
  const value = active?.dataset?.value;
  const refocus = !!action || (focusWaiting && (!active || active === root.ownerDocument.body));
  const scroll = root.querySelector?.('.settings-panel')?.scrollTop ?? 0;
  const tableScroll = root.querySelector?.('.table-area')?.scrollTop ?? null;
  const screenScroll = root.querySelector?.('.sim-scroll')?.scrollTop ?? 0;
  // Mid-reveal, draw the partially-revealed view of the already-settled round.
  const reveal = options.ui?.reveal;
  const view = reveal != null ? stagedView(g, reveal) : g;
  renderContent(root, view, options);
  restoreTableScroll(root, view, tableScroll);
  const panel = root.querySelector?.('.settings-panel');
  if (panel) panel.scrollTop = scroll;
  const screen = [options.ui?.view, options.ui?.train?.tab].join();
  const screenBody = root.querySelector?.('.sim-scroll');
  if (screenBody && screen === lastScreen) screenBody.scrollTop = screenScroll;
  lastScreen = screen;
  focusWaiting = false;
  if (refocus) {
    const matches = [...(root.querySelectorAll?.('[data-action]') ?? [])];
    const same = action && matches.find((el) => el.dataset.action === action && el.dataset.value === value && !el.disabled);
    const next = same || root.querySelector?.('.controls button:not(:disabled), .sim-run:not(:disabled)');
    next?.focus({ preventScroll: true });
    focusWaiting = !next;
  }
}
