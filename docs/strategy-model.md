# Strategy calculations

The advisor computes expected returns rather than loading a remembered strategy chart. The engine supplies current legal actions, bankroll constraints, and remaining split capacity to both hints and the simulator.

## One and two decks

`src/teaching/finite-deck.js` enumerates draws without replacement. It removes the active player's cards and the dealer upcard from a fresh configured deck composition. It does not read the actual hidden card, shoe order, or previous rounds. This is composition-dependent basic strategy, not count-based deviation advice.

Stand, hit, and double EVs are exact for that model, to floating-point precision. Dealer H17/S17, double restrictions, DAS, and ordinary-win payout are respected. With an Ace or ten upcard, both dealer and player draws are conditioned on the hole card not completing blackjack after the US peek. For unseen rank count c, unseen pool N, and eligible-hole-card count A, the player draw probability is `(c - c/A)/(N-1)` for a hole-eligible rank and `c/(N-1)` otherwise.

Splitting is explicitly approximate, as approved for this milestone: the solver accounts for card removal within a descendant and shares a limited re-split budget among descendants, but does not enumerate all sibling-hand draw histories or future bankroll-dependent choices. Post-split recommendations likewise use the active hand's composition, not all sibling cards. Split aces follow the supported one-card rule. The hint always discloses the sibling-hand approximation.

Independent test anchors use published numerical EVs, not snapshots of our solver:

- [Wizard of Odds, one-deck S17 expected values](https://wizardofodds.com/games/blackjack/appendix/9/1ds17r4/)
- [Wizard of Odds, two-deck S17 expected values](https://wizardofodds.com/games/blackjack/appendix/9/2ds17r4/)
- [Wizard of Odds, one-deck H17 expected values](https://wizardofodds.com/games/blackjack/appendix/9/1dh17r4/)
- [Wizard of Odds, two-deck H17 expected values](https://wizardofodds.com/games/blackjack/appendix/9/2dh17r4/)

Those references also disclose simplification of sibling-hand histories for their split calculations. Our selected non-split numerical anchors match to the published precision. This is not an exhaustive independent audit of every split EV or every ruleset.

## Three or more decks

The existing infinite-deck draw model is retained, with a shared capped re-split calculation. It follows H17/S17, DAS, surrender and doubling rules, but does not model finite-deck removal effects. The in-app hint labels this approximation.

Two-card soft hands (A,2 to A,9) are the exception. They hold the closest doubling decisions, and the infinite-deck model hits A,2 versus 5 and A,4 versus 4 where a real shoe doubles. They use the same calculation with draw odds for the configured number of decks, minus the two cards and the upcard. If doubling is within 0.001 EV of the next-best play, the exact finite-deck solver decides instead. This was checked against the exact solver for every soft total and upcard at 3 to 8 decks, under S17 and H17. Hard hands keep the infinite-deck model so that the advice for a total never depends on which cards made it.

## Validation and practical limits

Tests cover the original strategy anchors, numerical finite-deck comparisons, dealer probabilities, re-splitting, affordable alternatives, custom-chart fallback codes, and cache isolation when legality changes. Tests are selected anchors and regressions; they are not a complete cell-by-cell certification.

The finite-deck calculation is more expensive than the infinite-deck calculation. The dealer's possible hands are listed once per upcard and re-weighted for the cards left, and hands against the same upcard share their results. On a desktop PC the slowest first answer (a two-deck pair of twos) takes about 0.1 seconds, and a 2,000-session one- or two-deck simulation 2 to 3 seconds. Simulations run in a cancellable worker. Cross-check your exact table rules before relying on advice. Unsupported engine variants still produce capability warnings.
