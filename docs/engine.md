# Engine files

- `src/engine/text.ts` — `abilities()`: splits card text into Action / Response / Forced / When Revealed / Travel /
  Shadow / Setup / passive, with `phase`, `timing`, `cost`, `limit`; `keywordsIn()`; `sentences()`.
- `src/engine/dsl.ts` — `parseEffect()`: sentence → `Step[]` (regex table `STEP_RE`, `refOf()`, `filterOf()`).
  Unknown sentences become `manual` steps (the "Do this by hand" pop-up). Coverage check: count `manual` steps
  over all cards (see the coverage test).
- `src/engine/engine.ts` — the rules: `newGame()`, pure `tryApply(state, intent)`. Prompts in `g.queue`, effects
  as jobs in `g.jobs` (`runJobs`/`runStep`), phases in `setPhase()` / `sysJob()`. `collect()` / `fire()`
  turn an event (`Ev`) into jobs: Forced effects, Responses (asked), Response events in hand (`offer` prompt). Phases go
  `nextPhase()` (“at the end of”) → `setPhase()` (“at the beginning of”) → `phaseBody()`; `fireThen()` = events first, then a rule.
  Cancels remove the next job marked `fx`. Side quests: `g.current`, `currentQuest` step. `stat()` adds
  attachment boosts and temporary mods; `settle()` explores locations and defeats quest stages
  (`defeatStage`, random "proceed to one of the … stages", `stageBlocked`).
- `src/engine/grammar.ts` — `readGeneral()`, the general sentence reader behind `dsl.ts`: whoever a sentence is about
  (“Each player must…”, “The first player…”) it's read as one “you” command (`perPlayer` step), with X / “for each …”
  (`Amount`), conditions (`when`), “until the end of the round” (`lasting` → `g.lasting`), “if this attack destroys…” (`after` → `g.later`).
  An adjective that isn't a trait is never guessed at: the sentence stays by hand.
- `src/engine/costs.ts` — `readCost()`: what you pay for an ability → steps the engine can check (`canPay`) and run.
- `src/engine/constants.ts` — always-on text → `Rule[]` (condition / target / effect), `condition()`, `amount()`, `filter()`.
  `src/engine/rules.ts` applies them: `statBonus`, `forbidden(g, act, uid)`, `barred(g, act, p)`, `holds`, `cap`, `mills`….
- `src/engine/triggers.ts` — reads “After an enemy engages you” into a `Trig` (table `T`) and matches it with an `Ev`.
- `src/engine/bot.ts` — answers every prompt (tests play whole games with it).
