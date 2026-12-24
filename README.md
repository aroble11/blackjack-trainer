# Blackjack Trainer

An **offline, config-driven blackjack game** built as an installable PWA, optimized
for mobile (Android Chrome; iOS Safari supported). Personal learning tool — chips
only, no real money. The full vision and phase plan live in
[`blackjack-trainer-spec.md`](blackjack-trainer-spec.md).

**Status: Phases 1–5, the casino-style redesign, and the pre-release correctness milestone complete** — a correct,
unit-tested game of blackjack with a mobile-first **casino-table UI** (a choice of
three tables and two card faces, curved felt branding, realistic pip-layout cards & chips, hand-total
bubbles, color-coded action buttons, and round-result overlays), animations,
synthesized sound, saved progress, a **computed basic-strategy advisor**
(tap-to-reveal hints with explanations), a **live Hi-Lo card-counting readout** as
the shoe depletes, and a **Monte Carlo betting-system simulator** that charts
thousands of sessions. On top of that: phone polish (staged dealer turn, Rebet &
deal, SVG icons, iOS fixes) and **trainer features** — the cost of each mistake,
insurance coaching, table rules in Settings, a Practice screen with stats, a
generated strategy chart and drills, and a count quiz (see
[Trainer features](#trainer-features)). It's live at
https://aroble11.github.io/blackjack-trainer/ and verified installed and offline on
a real Android phone and iPhone, with an in-app install hint (see
[Installing on a phone](#installing-on-a-phone-phase-6)).

## Quick start

Requires **Node 20.19+ or 22.12+** and npm (see `package.json` for the engine range).

```bash
npm install
npm run dev        # play at http://localhost:5173
npm test           # run the engine unit tests
npm run build      # production build (PWA: manifest + service worker) -> dist/
npm run preview    # serve the production build at http://localhost:4173
npm run icons      # redraw the app icons (A♠ K♥ fan) into public/icons/
```

## Changing the rules

**All blackjack rules live in one file: [`config/blackjack-rules.config.js`](config/blackjack-rules.config.js).**
It is the single source of truth — the engine reads from it and never hardcodes a
rule. Edit a value and:

- in **dev** (`npm run dev`), Vite hot-reloads instantly;
- for a **built/installed** app, the config is bundled, so run `npm run build` again.

Common knobs: number of decks, dealer **H17/S17** (`hitsSoft17`), blackjack payout
**3:2 vs 6:5** (`payouts.blackjack`), table **min/max bet**, starting bankroll, and
chip denominations.

### What the game implements

Dealing, hit / stand / **double** / **split** (including split-aces one-card and
double-after-split), **late surrender**, **insurance**, dealer play with US
**peek**, blackjack/bust/push detection, 3:2 (or 6:5) payouts, chip betting, and
bankroll tracking.

Plus a **basic-strategy advisor** (tap *💡 Show basic-strategy hint* during your
turn): it recommends the optimal move with a plain-language why and flags it when
you deviate. See [Strategy hints](#strategy-hints) for how it's derived.

Plus a **live Hi-Lo count** (running + true count, with decks remaining) shown under
the top bar — it updates as cards appear and counts the dealer's hole card only once
it's revealed. See [Card counting](#card-counting).

The following config options are **not implemented yet**. The app runs a capability
guard at startup and **warns in the console (and on-screen) if you enable any of
them**, rather than silently mis-playing:

| Config option | Status |
| --- | --- |
| `player.surrender: 'early'` | falls back to late surrender |
| `shoe.continuousShuffle` | falls back to penetration-based reshuffle |
| `dealer.peeksForBlackjack: false` (European) | falls back to US peek |
| `player.resplitAces`, `player.hitSplitAces` | split aces always get one card |
| `teaching.countingSystem` other than `'hi-lo'` / `'kevin'` | the count readout falls back to Hi-Lo |

The **bankroll and mute setting persist** across sessions via IndexedDB (an
interrupted hand is voided, not charged, on reload). Use the topbar **↺** to reset
to the starting bankroll. If the phone refuses to store anything (full storage,
private browsing), a note on the table says so.

## In-app settings and release fixes

Settings controls deck count, cut card, starting bankroll, maximum wager, count
visibility, soft-total display, and hint strategy. Deck changes wait until the
next betting round. A changed starting amount resets the bankroll only after
the current hand settles. Lowering the maximum clamps a pending wager without
altering stakes already committed. Escape or Done closes Settings; switches
have accessible names and keyboard focus survives renders.

The engine reserves cards in every shoe. If an unusually long round still
exhausts it, the **whole round is voided and every stake refunded** before a fresh
shoe is built. The same recovery is used by live play and simulation.

Hints, deviation warnings, and simulations share engine legality. They consider
legal re-splits and recommend affordable alternatives when double/split is
unavailable. Custom charts are data in
[config/user-strategies.config.js](config/user-strategies.config.js); uncovered
hands fall back to computed strategy with a visible explanation.

Saved settings are whitelisted and normalized before both the UI and rules use
them. The UI has bounded mobile panels, larger steppers, focus restoration,
and a clear offline/update status.

## Project layout

```
config/   blackjack-rules.config.js   the single source of truth for the rules
src/
  engine/      pure, unit-tested game logic — no DOM:
               cards · shoe (Fisher-Yates) · hand · dealer · settlement ·
               game (state machine) · money (integer cents) · validateRules (guard)
  assets/      the swappable look + sound: theme.js (palette) · svg.js (cards/chips)
               · sound.js (Web Audio effects)
  persistence/ store.js (tiny IndexedDB key/value) · persist.js (bankroll + settings)
  teaching/    computed basic strategy + Hi-Lo counting: probabilities · dealer-odds ·
               ev · finite-deck · advisor · explain · counting
  sim/         headless Monte Carlo betting simulator: betting-systems · simulator ·
               histogram (+ a seeded rng)
  ui/          DOM rendering (render.js) + input/audio wiring (controls.js)
  main.js      bootstrap: config -> guard -> load -> game -> mount
tests/     vitest engine tests (one file per module)
scripts/   generate-icons.mjs — draws the app icon (zero-dependency vector rasterizer)
public/icons/  generated app icons + favicon (commit them after `npm run icons`)
```

The engine is **pure and rules-injected** (functions take the rules object), so it
is deterministic and testable across rule variants. The UI asks the engine for
action legality (`canHit`/`canDouble`/`canSplit`) and never re-derives rules.

## Changing art & sounds

The look and sound live in **`src/assets/`** so they're easy to re-skin in one
place: `theme.js` (the selectable looks, card + chip palettes), `svg.js` (the programmatic
card / chip art), and `sound.js` (the synthesized Web Audio effects). App icons are
generated by `scripts/generate-icons.mjs` into `public/icons/` (`npm run icons`): the
art (an A♠ fanned over a K♥ on the emerald table colour) is vector shapes in that
script, so change the colours or layout there and re-run it. The maskable icon is
shrunk automatically to fit Android's crop circle.
Animations respect `prefers-reduced-motion`, and sound has an in-app mute toggle.

**Settings → Appearance** picks the table (Emerald club, Midnight, Noir gold), the
card face (Refined classic, Noir) and the classic card back (burgundy, blue); Noir
cards always wear their own black-and-gold back. Table colours are CSS variables in
`src/ui/styles.css`, keyed on `<html data-table>`; `applyAppearance()` in `theme.js`
sets that attribute and the card skin from the saved setting.

## Strategy hints

The advisor is **computed from your configured rules**, not recalled from a chart:
it builds the dealer's outcome distribution for the upcard (respecting H17/S17 and
the peek), then compares the expected value of standing, hitting, doubling,
splitting, and surrendering and recommends the highest. So it adapts to H17/S17,
DAS, surrender, and the double restriction. It lives in [`src/teaching/`](src/teaching).

Validation uses selected canonical strategy anchors, numerical finite-deck EV references,
and legal-action regressions. It is not an exhaustive cell-by-cell certification.
See [Strategy model and validation](docs/strategy-model.md). Model boundaries:

- The closest decisions sit within ~0.01 EV, so a chart made for slightly different
  rules may pick the opposite on those.
- **One/two decks:** exact stand/hit/double calculations for the active hand and
  upcard, drawing without replacement and conditioning on the US peek. Split
  calculations approximate sibling-hand histories, as the in-app hint explains.
- **Three or more decks:** infinite-deck approximation, except two-card soft hands
  (A,2 to A,9), which use the configured shoe because their closest doubles
  (A,2 vs 5 and A,4 vs 4) depend on it. Previous-round cards do not alter basic-strategy hints.

**Cross-check the hints against an authoritative chart for your exact ruleset before
relying on them** — teaching a wrong move is the worst possible bug. Toggle the
advisor off via `teaching.showBasicStrategyHints` in the config any time.

## Card counting

With a depleting shoe (not a continuous shuffler), the app shows a **live Hi-Lo
readout** under the top bar: the **running count**, the **true count** (running ÷
decks remaining), and how many decks are left. It updates as each card appears and
counts the dealer's hole card **only once it's revealed** — exactly what you'd see at
the table — accumulating across rounds until the shoe reshuffles.

Hi-Lo tags are **2–6 → +1, 7–9 → 0, 10–A → −1**; the value shows green when the count
favors the player and red when it favors the house. Toggle it via
`teaching.showCardCounting` (and `teaching.showTrueCount`) in the config; it's hidden
when `shoe.continuousShuffle` is on. **Settings → Display → Counting system** switches
between Hi-Lo and Kevin's count (below); the startup capability guard warns if any
other `teaching.countingSystem` is configured and falls back to Hi-Lo.

## Kevin's strategy

A friend's own way of playing, written up in
[KEVIN-STRATEGY-HANDOFF.md](KEVIN-STRATEGY-HANDOFF.md) and built in as three separate,
clearly labelled options. **It is not an optimal strategy and never replaces the
computed advisor** — it sits beside it so it can be practised and measured. Its
numbers (the ±12 cutoff, the cash-to-bet ratios, the $5 safety step) live in
`KEVIN_STRATEGY` in [config/user-strategies.config.js](config/user-strategies.config.js).

- **Kevin's count** (Settings → Display → Counting system). 9/10/J/Q/K → +1, 6–8 → 0,
  A–5 → −1 — reversed from Hi-Lo, so a *low* count is the good one. The readout shows
  the running count and a deck state instead of a true count: **Hot** at −12 or less,
  **Cold** at +12 or more. The count quiz follows whichever system is selected.
- **Kevin's strategy** (Settings → Teaching → Hint strategy). Stand on hard 17+, hit
  11 or less, stand on 12–16 against a dealer 2–6, hit 12–16 against 7 or higher —
  except stand when his count is −12 or less, and hit 12 against a 2 or 3 at +12 or
  more. Soft hands, doubles, splits and surrender fall back to the computed basic
  strategy, and the hint says so. It always reads Kevin's count, whichever readout is
  on screen.
- **Kevin's ladder** (Betting simulator → System). Starting bet = starting cash ÷ 20,
  10 or 5; after each loss move one step along *S, S + $5, 2S, 4S, 8S…* (as many steps
  as the cash covers), repeat the bet on a push, return to the start on a win. The
  starting bet doubles each time cash on hand doubles and drops back as it falls.
  Pair it with **Hands by → Kevin's rules** to simulate the whole strategy. To match
  his examples, set the starting amount to $100 in Settings.

Details Kevin has not confirmed are marked **[Assumed]** in the handoff; two more
were settled while building: a win starts a fresh ladder sized to the cash then on
hand, and below the starting cash the starting bet stays at its opening level (the
engine trims a bet the bankroll cannot cover).

## Betting simulator

Tap **📊** in the top bar to open the simulator. Pick a **betting system**
(Martingale, a flat-bet control, or [Kevin's ladder](#kevins-strategy)), who plays the
hands (basic strategy or Kevin's rules), how many **sessions** to run, and how many
**hands** each, then **Run**. It plays thousands of sessions headlessly through the
real game engine — the system only choosing the bet —
and charts the **distribution of final profit/loss**, with summary stats (mean,
median, ruin rate, best/worst).

The chart shows how a progression can accumulate small wins and deep losses.
The exact median, mean, and ruin rate depend on the selected rules, horizon, and
random run; they are not guaranteed signs or outcomes. The table maximum caps
the progression. Each result retains its original rules and system.

Runs execute in a Web Worker with progress and **Cancel simulation**. Leaving the
simulator or changing inputs cancels the worker; changing inputs clears old
results. One/two-deck runs do more computation and can take longer. A session
plays up to the requested number of **completed rounds**, stopping on ruin.
Voided exhausted-shoe rounds are refunded and retried; final-round ruin counts.

## Installing on a phone (Phase 6)

A PWA's install + offline features require **HTTPS** (only `localhost` is exempt),
so the app is deployed to GitHub Pages at https://aroble11.github.io/blackjack-trainer/
(every push to `main` tests, builds and deploys it). To install:

- **Android Chrome:** menu → *Add to Home screen* → *Install* (pick *Install*, not
  *Create shortcut*).
- **iOS Safari:** *Share* → *Add to Home Screen* (on iOS 26 *Share* is under the **•••**
  button by the address bar; there is no auto-prompt). Vibration isn't available to
  web apps on iPhone.

**In-app install hint** (`src/install.js`): in a browser tab that can install, a bar
above the chips offers it while betting (never mid-hand). On Android / desktop
Chrome it's an **Install** button that opens the browser's own install dialog
(from the held `beforeinstallprompt` event); on iPhone/iPad it shows the
*Share → Add to Home Screen* steps, since iOS has no install API. Closing the bar
is saved; **Settings → App** still offers it. Nothing shows once the app runs
installed, or on browsers that offer neither (e.g. Firefox on Android).

The production build precaches the app and simulation worker. **Ready for offline
play** appears after caching is available. Updates are offered explicitly and can
be installed only between hands, after saving progress. Settings includes
**Check for updates**, which says whether it found one. Install and offline play are verified on a real Android phone
and an iPhone 16 Pro Max. iOS may keep showing an old home-screen icon after an icon
change until the app is removed and added again.

## Testing & correctness

`npm test` covers the engine's edge cases (multi-ace soft totals, blackjack vs. a
plain 21, split aces, double-after-split, bust/push, dealer H17 vs. S17, peek, 3:2 /
6:5 payouts), the strategy engine (dealer odds + the decision table vs. canonical
anchors), the Hi-Lo counting math, and the betting simulator. Money is tracked in
**integer cents** to avoid floating-point drift.

> The strategy advisor is **computed and validated**, but still **cross-check it
> against an authoritative chart** for your exact ruleset before relying on the
> hints — see [Strategy hints](#strategy-hints).

## Roadmap

| Phase | Scope |
| --- | --- |
| **1 (done)** | Playable core: engine + plain UI + installable PWA shell |
| **1 fast-follow (done)** | Late surrender + insurance |
| **2 (done)** | SVG cards/chips, deal/chip/shuffle animations, synthesized sound, IndexedDB persistence |
| **3 (done)** | Computed basic-strategy advisor with tap-to-reveal hints + explanations |
| **4 (done)** | Hi-Lo running/true count as the shoe depletes |
| **5 (done)** | Betting-system simulator (Martingale + flat) with outcome charts |
| **6 (done)** | Host over HTTPS (GitHub Pages); install + offline verified on real Android & iPhone; real app icon (A♠ K♥ fan); in-app install hint (Android Install button, iOS *Add to Home Screen* steps) |
| **7 (done)** | Casino-table redesign: felt + wood rail, curved felt branding, pip-layout cards & court art, chip art, hand-total bubbles, color-coded action buttons, round-result overlays |
| **8 (done)** | Phone polish: SVG suits & icons, iOS audio/touch/storage fixes, staged dealer turn, screen-scaled cards, Rebet & deal, preset-based Settings, vibration + keep-screen-on, GitHub Pages deploy workflow |
| **9 (done)** | Trainer: cost of each mistake, insurance coaching, table rules in Settings, Practice screen (stats, generated strategy chart, drills), count quiz |
| **10 (done)** | Visual refresh: selectable tables (Emerald club / Midnight / Noir gold), Refined classic + Noir card faces, burgundy / blue backs, inlaid chips, one-line count bar that scales with the screen |
| **11 (done)** | Kevin's strategy: his count as a second counting system, his play rules as a labelled hint strategy, his betting ladder + play policy in the simulator |
| Next | Not yet scoped: keep the in-progress hand across iOS app kills; landscape layout |

## Trainer features

- **Mistake cost.** A play that differs from your selected strategy is flagged
  just above the buttons with what it cost in the advisor's computed EV ("Standing
  gives up about 18¢ per $1 bet, ≈ $0.92 on this $5 hand").
- **Insurance coaching.** 💡 works on the insurance prompt (basic strategy never
  insures; it explains the 2:1 / 33% break-even), and taking insurance is flagged.
  Both are priced from the cards seen so far — never the hole card — so with the
  count on, the hint also says when insurance has become a counting play.
- **Rules in Settings.** Dealer S17/H17, blackjack 3:2 or 6:5, double on any two /
  9–11 / 10–11, double after split, surrender. They apply at the next betting round;
  the advisor, chart and drills recompute from them. Teaching toggles (hints,
  explanations, mistake flags, true count) apply immediately.
- **Practice screen** (graduation-cap button, between hands):
  - *Stats* — hands, net, % correct, EV given up, insurance, drill and quiz scores,
    and the most-missed situations (`src/teaching/stats.js`, saved with the bankroll).
  - *Chart* — a full hard/soft/pairs chart **generated by the advisor** for the rules
    in play (`src/teaching/chart.js`). It always uses the multi-deck model (a full
    exact 1–2 deck chart would freeze a phone), and says so for 1–2 deck games.
  - *Drill* — quick-fire decisions from soft hands, pairs, hard 12–16 or everything,
    graded and explained by the same advisor (`src/teaching/drill.js`).
- **Count quiz** (Settings → Teaching). Hides the count and asks for the running count
  every 5 hands, then shows the answer.
