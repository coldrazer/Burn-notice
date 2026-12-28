# Tools

An honest record of which tools built which parts. The hackathon requires real use of a
JetBrains tool (an IDE, Air or Junie) for work that changes the user experience, so this file
records only what actually happened.

## What exists so far

| Area | Built with |
| --- | --- |
| Phases 1–8 of the build (pipeline, rules engine, web app, tests, security, launch docs) | Claude (Anthropic) via Claude Code, working in a cloud workspace and pushing to `main` |
| Blueprint (8-phase plan) | Claude |
| README, GitHub Pages site, benchmarks and synthetic data generator (Dec 28) | Claude |
| Banner and social preview art | Canva's AI image generator, prompted by Claude; title set in Archivo |

## JetBrains (to be completed by the team)

**Not yet recorded.** Stage One of judging is a pass/fail check on JetBrains tool use, and
bug fixes or documentation don't count; it has to be a feature, a redesign or support for
new data. Before submitting:

1. Open the repo in **WebStorm** (web) and/or **PyCharm** (pipeline), with **Junie** enabled.
   `.junie/guidelines.md` already gives Junie the project rules and commands.
2. Build at least one user-facing change there. Candidates from the open issues in
   [PROGRESS.md](PROGRESS.md):
   - Roster as of the replayed series' date (Burn List and Pool Pressure use today's roster).
   - A soft-Fearless mode (only your own picks lock).
   - Hide champions from the Burn List once the player who would play them has picked.
   - Blend role meta into the comfort score (`make backtest` measures the gain).
3. Commit the `.idea/` and `.junie/` folders (the rules suggest this as evidence), and
   replace this section with what you did, in which tool, with screenshots.
