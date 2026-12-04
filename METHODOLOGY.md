# Methodology

## The problem

Under **Fearless draft**, a champion picked in one game of a series can't be picked again by
either team for the rest of that series. Every pick spends a resource that both teams share.
Coaches prepare for this today with spreadsheets: what the opponent bans, which players
depend on which champions, which of our picks would also cut into their pools later. The
sheets go stale the moment a draft deviates.

Category 2 asks for a tool that cuts that spreadsheet work and speeds up pre-match prep.
Burn Notice answers one question at every step of a draft: **which pick helps us now *and*
burns the most of what the opponent needs in the games still to come?**

## Approach

1. **Get the rules exactly right first.** A draft tool that's wrong about the draft order is
   worse than a spreadsheet. Before writing UI, we ran the real GRID LoL data through a
   rules engine and checked it against reality:
   - The pro draft order follows the **first-pick team**, not blue side (since 2025 the team
     with the choice can take first pick on red side). Hard-coding blue-first would have
     broken a large share of real drafts.
   - **Hard Fearless** holds in every multi-game series in the data: no champion was picked
     twice. Bans do repeat, so bans never lock.
   - `make replay-check` replays every recorded series through the same engine the app uses:
     0 Fearless violations. The 2 drafts that break the order are GRID recording anomalies,
     reported by `burn doctor`.
2. **One engine everywhere.** `web/src/domain/fearless.ts` is plain TypeScript with no I/O.
   The browser uses it for instant feedback, the server re-runs it inside every write
   transaction, and the replay check uses it too. The UI can't disagree with the server.
3. **Scout with samples, never bare percentages.** Every tendency carries its sample ("banned
   in 47 of 113 games"), so a coach can tell a habit from noise.
4. **Turn comfort into a draft decision.** The Burn List scores each pickable champion:

   ```
   weight(game)  = 0.5 ^ (days before the data's as-of date / 90)     recency, 90-day half-life
   comfort(p, c) = Σ weight × (0.5 + (wins + 2.5) / (games + 5))     volume × shrunk win rate

   Now(c)    = our best player's comfort on c                         value of the pick itself
   Denies(c) = Σ opponent comfort on c × games that can still follow  what it burns for them
   Costs(c)  = Σ our comfort on c × games that can still follow       what it burns for us
   Burn(c)   = Now + Denies − ½ × Costs
   ```

   **Pool Pressure** shows, per opponent player, the share of their top-8 comfort still open:
   you can watch a support's pool collapse across a Bo5.
5. **Roles from champions, not roster order.** Rosters in the data don't list players in
   role order. Roles are inferred from P(role | champion) over all games, choosing the most
   likely assignment of each team's five players (5! options per team-game).

## How we know the numbers are right

| Check | What it proves |
| --- | --- |
| `make replay-check` | Every real series replays through the Fearless engine with 0 violations |
| `make audit` | Scout numbers and a Burn List row, recomputed in plain SQL, match the app |
| `make verify SERIES=…` | One raw feed re-read from scratch matches the database game by game |
| `make doctor` | Draft order, gaps and Fearless checks on the built database |
| E2E replay test | Loading a real Bo5 onto the board reproduces all 100 recorded picks and bans |

## How it solves the category's problem

- **Less spreadsheet work.** The Scout panel and the printable prep sheet replace the
  hand-built tendency sheet, and they're rebuilt from the data with one command.
- **Faster prep.** A coach can play out "what if they first-pick X in game 2" in seconds,
  with Fearless locks enforced and undo across games, then print the sheet.
- **Better macro decisions.** The Burn List makes the series-level cost of a pick visible
  during the draft, which is exactly what Fearless changes.

## Limits we know about

- The Burn List uses each team's current roster, also when replaying an older series.
- Comfort is built from pro games in the data only; scrims and solo queue aren't in it.
- Think time per pick isn't recorded in the data, so it isn't analysed.
