# Multi-stage quests and The Hobbit mechanics

- Several quest stages at once (Five Armies, the riddle area): extra stages are Quest cards in the staging area (`isExtraStage`).
  `g.tally` counts what happened, for “if no … this way”. Mechanics: `sack`, `riddle`, `burgle`, `hide` steps; tests in `mechanics.test.ts`.
- Hobbit mechanics: `g.active2` (Dark Passages: a second active location, `dropActive()`), `g.delayed` (“at the end of the quest
  phase, …” → `delay` step, run in `nextPhase()`), `Inst.blank` (text box blank for a round, skipped by `inForce()`), riddles
  (`riddleOf()` in text.ts keeps “Riddle:” out of the abilities; `reveal()` offers it, `asRiddle` / `riddleChain` / `riddleEnc`
  steps, `riddlesOff()`), `bagginsGone()` fires the `baggins` event for each [baggins] resource spent or discarded.
  Flies and Spiders: `Inst.poison`, `Inst.ko` (unconscious; `poison` / `ko` / `poisonDamage` steps, `shuns()`, `midnight()`).
  The Lonely Mountain: `stacked()` (treasures under it), `farEngaged()` (enemies in the staging area engaged with the
  first player), `resetStage`, `spendOr`, `ire` steps. Five Armies: `mustDefend()`, `switchQuest`, `nightmareTaker()`.
