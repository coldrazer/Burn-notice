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

   k         = games expected after this one (each a coin flip from the current score)
   best_k(p) = sum of player p's k most comfortable open champions
   Now(c)    = our best player's comfort on c                     value of the pick itself
   Denies(c) = Σ opponents: best_k(p) − best_k(p without c)      what it burns for them
   Costs(c)  = Σ us:        best_k(p) − best_k(p without c)      what it burns for us
   Burn(c)   = Now + Denies − Costs
   ```

   Under Fearless a player needs one champion per remaining game, so what a pick burns is how
   much it shrinks a player's usable pool: a pillar of a shallow pool burns a lot, one of many
   barely anything. Future games count by how likely the series reaches them (a Bo5 from
   0–0 lasts 4.125 games on average). An earlier version multiplied the opponents' total
   comfort by the maximum games left; in game 1 of a Bo5 its #1 pick was a champion our
   player barely plays. With the change, 7 of the top 10 are among our 10 most comfortable
   picks (before: 1).

   **Pool Pressure** shows, per opponent player, the share of their top-8 comfort still open:
   you can watch a support's pool collapse across a Bo5.
5. **Roles from champions, not roster order.** Rosters in the data don't list players in
   role order. Roles are inferred from P(role | champion) over all games, choosing the most
   likely assignment of each team's five players (5! options per team-game).

## How we know the numbers are right

| Check | What it proves |
| --- | --- |
| `make replay-check` | Every real series replays through the Fearless engine with 0 violations |
| `make audit` | Scout numbers and the Burn List top row (whole pools in plain SQL, pool loss and expected games recomputed separately) match the app |
| `make verify SERIES=…` | One raw feed re-read from scratch matches the database game by game |
| `make doctor` | Draft order, gaps and Fearless checks on the built database |
| `make backtest` | How often the comfort ranking contains what a player really picked, against simple baselines |
| E2E replay test | Loading a real Bo5 onto the board reproduces all 100 recorded picks and bans |

### What the backtest says

Over 14,540 player-games, ranked with earlier series only, a player's real pick was among the top
three comfort champions 51.5% of the time. Counting the player's games gets 47.4%, so recency and
win rate help. But ranking by what everyone in the role has picked in the last 90 days gets
55.8%, and an untuned blend of the two gets 57.4%. Comfort on its own underrates the meta, and
adding it is the next change we'd make. Tables: [BENCHMARKS.md](BENCHMARKS.md).

## How it solves the category's problem

- **Less spreadsheet work.** The Scout panel and the printable prep sheet replace the
  hand-built tendency sheet, and they're rebuilt from the data with one command.
- **Faster prep.** A coach can play out "what if they first-pick X in game 2" in seconds,
  with Fearless locks enforced and undo across games, then print the sheet.
- **Better macro decisions.** The Burn List makes the series-level cost of a pick visible
  during the draft, which is exactly what Fearless changes.

## Limits we know about

- The Burn List uses each team's current roster, also when replaying an older series.
- The Burn List can still suggest a champion for a player whose role is already filled this game.
- Comfort is built from pro games in the data only; scrims and solo queue aren't in it.
- Think time per pick isn't recorded in the data, so it isn't analysed.
