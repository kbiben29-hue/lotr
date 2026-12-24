# Saga mechanics: The Two Towers

  The Uruk-hai: `g.pursuit` (`pursuit` step, count `pursuit` / `pursuitTens`), Captives = `Inst.captive` (zone `attached`, `ctl` null, under To Isengard!
  or Grishnákh; text blank; `captive` step, `captives()`), `questCap` / `g.questGot` (Unseen Barrier), `engagedThreat` (Fighting Uruk-hai). “reveal it” in a
  search (`fetchEnc.reveal`) really reveals the card; an “either … or …” with only one possible option takes it. Tests: `uruk-hai.test.ts`.
  Helm's Deep: `isDefense()` (Defense keyword: the encounter deck makes the progress, no threat raised; `lastQuest.enemy`), `onQuest()` = progress for the current
  quest, active location first (every `progress` step on `{ r: 'quest' }` too, unless `bypass`: “(bypassing any active location)”), `helm` step (one copy per
  player of a card laid in the staging area, bypass stage 1B, `g.noAttacks`), `questDone` event, conditions `idle` / `sieged`. Tests: `helms-deep.test.ts`.
  The Road to Isengard: ability kind `wizardry` (“Wizardry: …”): `wizardry()` runs it when the location is explored (settle()), for Machines of Isengard
  (`wizardry` step) and as a shadow card (`shadowWizard` event, `Job.wizard`; `solo` = as if that player were alone, for Saruman). `isengard` step
  (`roadToIsengard()`: leaving stage 1, Saruman's Staff, Orthanc's 3 cards, hand limit), `g.questPhase` (progress this phase, cancelled by Orthanc),
  `Inst.blankTill`, `isBlank()` (rules.ts: a blank card has no abilities or keywords), act `readyCard` (“readied by player card effects”: the refresh phase
  still readies), `NO_RETURN` (“When X leaves play, remove it from the game”), `assign.first` (allies first). “that character's controller” / “its owner” = `Job.who`,
  from the event's `player`. An ability used while a prompt is open happens at once; the prompt comes back after it (`resume` job). Tests: `isengard.test.ts`.
  The Passage of the Marshes (and the other Land of Shadow quests): Gollum / Smeagol is one card with two sides: `flipCard()` (`flip` step; tokens gone, Smeagol
  exhausted when defeated, Gollum always ready), `twoFaced()`; `settle()` keeps an `engageFirst` enemy engaged with the first player. Mire X: mire tokens = `Inst.res`,
  placed by sysJob `mire` at the end of the refresh phase, `settle()` discards the location at X and fires `mired`; counts `activeMire` / `goneMire` / `excess`
  (`Job.gone`: what a card was like when it left). `fromVictory`, `shadowSelf` (`Inst.held`), `fetchEnc.vp`, event `attacked` (once per declared attack), `notFrom()`
  (“Immune to non-[fellowship] player card effects”), `canPayTravel()` (a Travel cost that can't be paid: not offered). An eliminated first player's Smeagol /
  Ring-bearer goes to the next one. Tests: `marshes.test.ts`.
