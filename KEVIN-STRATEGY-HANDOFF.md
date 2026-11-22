# Kevin's strategy — handoff

This is the agreed write-up of Kevin's blackjack strategy, for a new session to pick up. It replaces the raw notes in `REFINE THIS - KEVINs STRAT NOTES.txt`, which are incomplete and partly superseded (the 5/10/15/30/35 ladder, the $100 stop and the "reserve" rules in that file are all out of date).

**Status:** reviewed by Kevin over three rounds and built into the app in commit `af14986` as three separate, labelled options (his count, his play rules as a hint mode, his ladder in the simulator). Section 5 says where each piece lives. Three questions for Kevin are still open, and one built behaviour may not match his rule on lowering the starting bet (section 4).

Each rule below is marked:

- **[Kevin]** — stated or confirmed by Kevin.
- **[Assumed]** — filled in by Claude to close a gap; Kevin has not confirmed it.

A one-page visual version Kevin reviewed is at https://claude.ai/artifact/BbWBaF3Pv8tXh5roumd6ze (private to the project owner).

---

## 1. The count

Start at 0 after every shuffle. Adjust as each card becomes visible.

| Cards | Tag |
|---|---|
| 9, 10, J, Q, K | +1 |
| 6, 7, 8 | 0 |
| A, 2, 3, 4, 5 | −1 |

All **[Kevin]**. Note the Ace is a low card here, and the sign is the reverse of Hi-Lo: high cards *seen* push the count up.

| Count | Deck state | Meaning |
|---|---|---|
| −12 or less | Hot (good for the player) | more high cards left in the shoe |
| −11 to +11 | Normal | |
| +12 or more | Cold (bad for the player) | more low cards left in the shoe |

All **[Kevin]**. The cutoffs are on the raw running count.

The count is balanced: 20 high and 20 low cards per deck.

## 2. Playing the hand

Hard totals:

| Player hand | Dealer 2–3 | Dealer 4–6 | Dealer 7–A |
|---|---|---|---|
| 17+ | Stand | Stand | Stand |
| 13–16 | Stand | Stand | Hit ¹ |
| 12 | Stand ² | Stand | Hit ¹ |
| 11 or less | Hit | Hit | Hit |

- ¹ **12–16 vs dealer 7 or higher:** hit until 17. If the count is −12 or less, stand instead. **[Kevin]**
- ² **12 vs dealer 2 or 3:** hit if the count is +12 or more. **[Assumed]** Kevin's notes say he stands on 12+ "unless there are a lot of low cards in the deck"; limiting that to 12 vs 2/3 is Claude's choice.
- **Stand on 12+ vs dealer 2–6** otherwise. **[Kevin]**
- **Soft hands, doubling, splitting, surrender:** use the app's computed basic strategy. **[Assumed]** The notes do not cover them.
- **Insurance:** never. **[Assumed]**

## 3. Betting

### Starting bet

- The starting bet is tied to the cash the player starts with. **[Kevin]**
- When cash on hand reaches double the starting cash, the starting bet doubles; at four times, it doubles again. **[Kevin]**
- When money is lost and cash falls back, the starting bet decreases again. It never goes below the table minimum. **[Kevin]**
  - **As built:** the bet drops back only to its opening level. Below the starting cash it stays at the opening bet and does not fall further toward the table minimum. At $100 and a $5 table (the 20× ratio) the two readings agree. At 10× or 5× they differ; see open question 4.
- Kevin gave three example ratios of starting cash to starting bet. **[Assumed]** that these are three selectable options; which he normally uses is an open question.

| Ratio | Start | Cash doubled | Doubled again |
|---|---|---|---|
| 20 × the bet | $100 → $5 | $200 → $10 | $400 → $20 |
| 10 × the bet | $100 → $10 | $200 → $20 | $400 → $40 |
| 5 × the bet | $50 → $10 | $100 → $20 | $200 → $40 |

**[Assumed]:** the level is set by current cash against fixed marks (1×, 2×, 4× the starting cash), with no buffer; the pattern continues past 4× (8×, 16×…); and the starting bet is re-evaluated only when a new ladder begins, not mid-ladder.

### The ladder

The player moves one step along the ladder after each loss. With starting bet `S`:

1. Step 1 is `S`. **[Kevin]**
2. Step 2 is the "safety bet", `S + $5`. **[Kevin]** — always +$5, at every starting bet.
3. Then `2S`, `4S`, `8S`, … doubling each time. **[Kevin]**
4. If the safety bet equals `2S` (only when `S` = $5), it appears once, not twice. **[Kevin]**, from his $5 example.
5. Add the steps up; stop adding steps when the total would exceed the cash on hand. **[Kevin]**

Worked examples (all match Kevin's own):

| Cash on hand | Starting bet | Ladder | Total |
|---|---|---|---|
| $100 | $5 | 5, 10, 20, 40 | $75 |
| $200 | $10 | 10, 15, 20, 40, 80 | $165 |
| $400 | $20 | 20, 25, 40, 80, 160 | $325 |

### Moving on the ladder

- **Win:** always go back to the starting bet, whatever the count. **[Kevin]**
- **Tie (push):** bet the same amount again. **[Kevin]**
- **Lose:** go to the next step. **[Kevin]**
- **Lose the last step:** start a new, shorter ladder that fits the cash left. **[Kevin]** Example: $100, lose all of 5/10/20/40, $25 left → new ladder 5, 10.
- **Stop:** when cash can't cover the table minimum. **[Assumed]**

The count does not affect bet size at all. **[Kevin]**

**[Assumed]** details Kevin was not asked about:

- "Cash on hand" for sizing a ladder is the cash at the moment that ladder starts.
- Win/lose/tie is the sign of the round's net result, so a double or split counts as one round.
- A blackjack payout or a won double counts as an ordinary win.
- The table maximum caps any step.

Settled while building (Claude's choices, not asked of Kevin):

- A win starts a fresh ladder sized to the cash on hand at that moment.
- Below the starting cash, the starting bet stays at its opening level; the engine trims any bet the bankroll cannot cover.

## 4. Open questions for Kevin

1. Is the cutoff always 12, or does it change with the number of decks and how many cards are left? His original notes said hot/cold "also depends on the number of cards left in the shoe", but his answer gave a flat ±12.
2. Which cash-to-bet ratio does he normally use: 20, 10 or 5 times the bet?
3. Does he stop only when he can't cover the table minimum, or earlier?
4. When cash falls below what he started with, does the starting bet drop toward the table minimum? Example: $100 at 10×, starting bet $10; after losing down to $60, is the next starting bet $10 (as built) or $5?

The build uses defaults for 1–3: a flat ±12 (`countCutoff`), 20× first in `cashToBetRatios`, and stopping when the table minimum can't be covered. Question 4 would need a change to `kevinStartingBet` if Kevin says $5.

## 5. Things to know

- **This is Kevin's strategy, not an optimal one.** The ladder is a loss-chasing progression and does not change the house edge. Standing on 12–14 against a dealer 7 or higher is costly even in a high-card-rich deck. Neither has been measured; the simulator is the way to put numbers on them.
- **Do not let Kevin's play rules replace the computed advisor.** `AGENTS.md` and spec §6 treat teaching a wrong move as the worst bug. Kevin's plays should be a separate, clearly labelled mode alongside basic strategy.
- **The ±12 cutoff is untested.** Because it is a raw running count, it means much more late in a shoe than early, and more in a 1-deck game than a 6-deck one.

Where it lives in the app (built in `af14986`):

- **Count:** `kevinTag` in `src/teaching/counting.js`, a second counting system next to Hi-Lo, chosen in Settings → Display → Counting system. The readout shows Hot / Normal / Cold at the cutoff instead of a true count, and the count quiz follows the selected system.
- **Play:** `kevinAction` in `src/teaching/kevin.js` holds his hard 12–16 rules. It is reached through `recommend('kevin', …, { kevinCount })` in `src/teaching/strategies.js` and chosen in Settings → Teaching → Hint strategy. Soft hands, doubles, splits and surrender fall back to the computed advisor, and the hint says so.
- **Betting:** `kevinStartingBet`, `kevinLadderSteps` and `kevinLadder` in `src/sim/betting-systems.js`, chosen in the Betting simulator → System. Betting systems now get `settle(net, bankrollCents)`. The simulator's `play: 'kevin'` policy (Hands by → Kevin's rules) plays hands by his rules.
- **Tunables:** `KEVIN_STRATEGY` in `config/user-strategies.config.js` (`countCutoff`, `cashToBetRatios`, `safetyStep`).
- **Tests:** `tests/kevin.test.js`, including his three worked ladders.
- To match his examples, set the starting amount to $100 in Settings at a $5 table.

## 6. How this was arrived at

1. Raw notes reviewed; a first concrete strategy was drafted with the gaps filled by judgement.
2. Kevin replaced the count (added A–5 as −1), gave ±12 as the cutoffs, said he stands on 12–16 vs 7+ only at −12 or less, replaced the ladder and "reserves" with the doubling ladder and safety bet, and asked for the starting bet to be tied to starting cash.
3. Kevin confirmed: −12 is the hot side; the safety bet is always +$5; a lost ladder restarts shorter; a tie repeats the bet; a win always drops back to the starting bet.
4. He was unsure what the "4 Aces, 4 twos, 3 threes / 15 / 1 three, 4 fours" scribble in the notes meant, so it is not part of the strategy.
