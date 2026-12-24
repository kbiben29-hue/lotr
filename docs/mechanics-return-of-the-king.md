# Saga mechanics: The Return of the King (and Dire)

  Journey to the Cross-roads: piles `Under The Cross-roads` (its order is hidden: the pile can't be opened) and `Under The Black Gate`; steps `under` (top card
  revealed / engaged) and `gate` (`gateable()`, act `gate` = can't go there), count `under`, loss and win in `settle()`, `hushed()` (Henneth Annûn: Forced effects ignored),
  `hurtCap` / `Inst.hurt` (Oliphaunt), `inGlade()` (Wooded Glade, part of `isBlank()`), Travel costs in `canPayTravel()`. Tests: `crossroads.test.ts`.
  Shelob's Lair: setup turns DragnCards' Gollum to Smeagol; the pile `The Great Spider` (`shuffleSet` step), `allyFull()` (1 ally a round, `Player.allies`), Shelob's resources
  cancel damage in `dealDamage()` (stage 3), Gollum goes to the victory display (`checkDeaths()`), `fromVictory()` in rules.ts (“While X is in the victory display” on X itself: Cleft),
  `immediateAttack.at` / `enemyAttack.any` (against that player, whoever the enemy is engaged with), `stung()` (Shelob's Poison: blank text box), leftover shadow cards go in
  `nextPhase()` after combat (Nightmare: Shelob keeps hers), Travel costs and limits in `canPayTravel()`. Tests: `shelob.test.ts`.
  The Passing of the Grey Company: `grey` step (`grey()`): Overcome by Fear on a threat dial = the objective in zone `play` with `ctl` that player (`fearOf()`), otherwise in the pile `Set aside`;
  Phantom in `attackDamage` (damage becomes threat; `Inst.solid` = lost for this attack), `Player.start` (initial threat), `Player.noPlay`, counts `topThreat` / `highThreat`, the last stage is won
  only by exploring the Stone (`stageBlocked()`). `untraited()` in data.ts: keywords printed in the traits line. Tests: `grey-company.test.ts`.
  The Siege of Gondor: count `resOn` (resources on a named card: The Corsair Fleet, X of Great Corsair Ship), `healCap` / `Inst.healed` (Port of Pelargir), `endPhase` during the start of staging also drops
  the staging `body`, `fetchEnc.must` + “One of those enemies must be X” (first player finds X, the others any), “has a <trait> attached” = condition on `attached`. Tests: `siege-of-gondor.test.ts`.
  The Battle of the Pelennor Fields: `pelennor` step (`pelennor()`); `stray()` in rules.ts = a player's ally in the staging area (`ctl` null, `owner` kept, blank, immune; filter `ally` + zone `staging`),
  `emptied()` (stage 2 with X = 0 is over), `isAssault()` / `besieged()` (Assault: no progress by questing or player cards, a lost quest damages Minas Tirith), City Wall in `dealDamage()`, `progress.first`
  (any active location, then here), `goneThreat` (`Job.gone.threat`), `g.struck` (characters this enemy attack damaged: `attachSelf.struck`), damage on enemies from questing (stage 4) in `onQuest()`,
  `onlyEngaged()`, Fire-filled Trench in the `cancel` step, `token.max`. Tests: `pelennor.test.ts`.
  The Tower of Cirith Ungol: `ungol` step (`ungol()`); the Ring-bearer under Topmost Chamber = `g.taken` with `guarded` (back unhurt when it leaves play), `watching()` (The Two Watchers' enemy side counts as engaged with
  each player, from the quest card), their damage becomes threat in `attackDamage`, a stage with 0 quest points is over once what blocks it is gone (`settle()`), counts `placed` (`Job.placed`: progress just placed) and
  `hostStat`, `mod` can lower engagement costs (negative X used to be cut off at 0), `attachNamed` also moves a card that is attached elsewhere. Tests: `cirith-ungol.test.ts`.
  Dire (`isDire()`, `maxThreat()`: out at 99; `raiseThreat()`: player cards lower a threat by 1 a round, `Player.eased`; Valour isn't checked anywhere yet, it needs 80 instead of 40).
  The Black Gate Opens: `embassy` step (`embassy()`, `g.pairs`; a stage with 0 quest points: `embassyDone()`), it can't be won: `eliminate()` ends it with the rounds held, the first player's reveals in `phaseBody('staging')`, `wasted()`
  (Waste of Dagorlad, part of `isBlank()`), Beleaguered Hills in `questTotals()`, `noHarm` / `Inst.harmless`, `tuck` / `untuck.first` (Reeking Moat), event `canceled` has the `player`. Tests: `black-gate.test.ts`.
  Mount Doom: `fort` step (`fort()`; `Side.eyes` = Eye icons, read from the card scans in data.ts `EYES`; `Player.fortFail`, condition `fort`, event `fort`, `moreEyes()`), with an action window: prompt `ask` with `window` (abilities and events
  work while it's open, `reopen()` asks again with new numbers) and `cards` (shown with the question). `firstQuestTreachery` in `reveal()`, `ownLocation` picks among the prepared locations, the prepared active location's “becomes the active location”
  effect runs in `startQuestDeck()`, the Ring-bearer comes from the set-aside list in `newGame()`. The Eyes on ALeP's Nightmare cards aren't in `EYES` yet. Tests: `mount-doom.test.ts`.
