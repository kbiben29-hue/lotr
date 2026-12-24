# CLAUDE.md

An unofficial browser table for **The Lord of the Rings: The Card Game**: every scenario, 1–4 players on one
device. Sibling of Earthborne Rangers (kbiben29-hue/earthborne-rangers), Argaia, Holodeck and Card Champions;
same tooling (Vite + React + TypeScript, Pages + Tauri release workflow) and the same table style (felt, fanned
hand, drag to play, tap a card for its bubble, hold to read, prompts in the `.tray`).

## Commands

```bash
npm run dev     # Vite app on :5173
npm test        # tsx --test src/**/*.test.ts (node:test)
npm run build   # vite build (base './')
npm run data    # scripts/build-game-data.mjs → src/data/game.json
npm run todo    # next card-automation job from CARD-TODO.md (see Next steps)
npm run fetch   # scripts/fetch-cards.mjs (DragnCards plugin 1 + RingsDB) then npm run data
```

## Layout

- `data/dragncards/` — DragnCards LotR plugin (id 1): `card-db.json` (both sides of every card, keyed by
  databaseId = RingsDB octgnid), `scenarios.json` (deck menu → boxes / quests / easy-normal-nightmare keys, and
  every prebuilt deck: `sharedQuestDeck`, `sharedEncounterDeck`, `sharedStagingArea`, `sharedSetAside`,
  `player1Play1`… — setup cards are already placed). Images: `imageUrlPrefix` (S3) + `imageUrl`.
- `data/ringsdb/cards.json` — RingsDB player cards (code → octgnid for deck import; text with errata).
- `scripts/build-game-data.mjs` — compacts both into `src/data/game.json` (cards, boxes, decks, codes).
  Hero threat cost is `cost`; quest stage number is `cost`; quest points `qp` (side B).
- `src/data/data.ts` — typed access, `starterDeck()`, `ringsDeck()` (RingsDB JSON → PlayerDeck).
  The database prints rules in the keyword line (`kw`: “Cannot have attachments.”): `unmixed()` moves them into `text` when the data loads.
  `FIXES` there corrects cards the database has wrong.
- `src/data/builder.ts` — deck building without UI: `cardPool()` (player cards, reprints folded together, no boons /
  treasures / contracts / player side quests), `poolPacks()`, `checkDeck()`, `copyLimit()`, `cardProblem()`,
  `heroProblem()`. `src/ui/Builder.tsx` is the screen; `DeckPicker` opens it. Decks have an `id` (store.ts);
  `from: 'mine'` = made or changed in the builder, so importing the same deck again doesn't overwrite it.
- `src/data/autobuild.ts` — “Build one for me”: `questProfile()` reads a quest's encounter cards (compared with the average
  quest), `rolesOf()` what a card does, `PLANS`, `deckIdeas()`, `deckPair()` (two-handed), `suggest()` / `fillDeck()` (the
  walk-through, `STEPS`). `src/ui/AutoBuild.tsx` is the screen; owned boxes are in localStorage `lotr.owned`.
- RingsDB's “(MotK)” rows share an ally's octgnid; `build-game-data.mjs` skips them. Saga / Hobbit quests deal their own
  Fellowship / Baggins hero: `startingHeroes()` in engine.ts drops a deck's copy.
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
- Several quest stages at once (Five Armies, the riddle area): extra stages are Quest cards in the staging area (`isExtraStage`).
  `g.tally` counts what happened, for “if no … this way”. Mechanics: `sack`, `riddle`, `burgle`, `hide` steps; tests in `mechanics.test.ts`.
- Hobbit mechanics: `g.active2` (Dark Passages: a second active location, `dropActive()`), `g.delayed` (“at the end of the quest
  phase, …” → `delay` step, run in `nextPhase()`), `Inst.blank` (text box blank for a round, skipped by `inForce()`), riddles
  (`riddleOf()` in text.ts keeps “Riddle:” out of the abilities; `reveal()` offers it, `asRiddle` / `riddleChain` / `riddleEnc`
  steps, `riddlesOff()`), `bagginsGone()` fires the `baggins` event for each [baggins] resource spent or discarded.
  Flies and Spiders: `Inst.poison`, `Inst.ko` (unconscious; `poison` / `ko` / `poisonDamage` steps, `shuns()`, `midnight()`).
  The Lonely Mountain: `stacked()` (treasures under it), `farEngaged()` (enemies in the staging area engaged with the
  first player), `resetStage`, `spendOr`, `ire` steps. Five Armies: `mustDefend()`, `switchQuest`, `nightmareTaker()`.
- Saga mechanics: the `hide` step reads every Hide modifier in play and fires the `hide` event (`Player.hidFail`,
  condition `hidFail`); the Hide X keyword makes the revealing player test first (`reveal()`). Out of play cards
  (`shuffleAside`), `fetchAll`, `tuck` / `untuck` (Weather Hills), `weakDefender()`. Accents: `canonTrait()` (Nazgûl).
  Breaking of the Fellowship: `split.ts` (separate staging areas: only the one in focus is visible, the rest are zone `away`;
  `active()` is that player from quest to combat), `breaking` step (`BREAKING` in dsl.ts), Fallen into Evil = `Inst.evil`.
  Tests: `breaking.test.ts`.
  Flight to the Ford: `g.life` (`life` step, `loseLife()`; An Evil Wound turns the Ring-bearer's damage into life in
  `dealDamage()`), the `Burden deck` pile (sharedEncounterDeck2 when the first quest's setup names it; `burden` step),
  `ringBearer()` / `{ r: 'ringBearer' }`, `attachNamed`, `zero` (stat set to 0: `Mod.set`), `noShadowHere()` (Ettenmoors).
  The One Ring: attached to the Ring-bearer in `newGame()`; `settle()` hands him to the first player.
  The Ring Goes South: `actives()` = both active locations (`g.active`, `g.active2`; `twoActive()`: the quest allows 2), `{ r: 'active', each }`,
  `council` step (`g.faceup`, `play(…, freeFor)`), `revealUntil`, `takeBearer` / `freeBearer` (`g.taken`: the Ring-bearer under Watcher in the
  Water), `engagesAll()` / `facing()` (engaged with every player), `lastInLine()` (Doors of Durin), `Job.last` (damage on a location that has
  just been explored), `Inst.engagedAt`, `g.toActive`. A new stage's effects run at once (`startQuestDeck`), before the phase goes on. Misprints: `plain()`.
  Tests: `goes-south.test.ts`.
  Journey in the Dark: `ownLocation` step (setup: each player keeps one of the prepared locations), `immediateAttack` by name, `loseKw`
  (`Inst.noKw`), `attachFar` / `g.waiting` (weapons for an enemy not in play yet), `anyOnce` (“Any player may trigger this response”: each is
  asked), `Job.lost` (what was discarded as the cost), `trample()` (excess damage), `g.moreReveals`, condition `cmp`; progress on the quest
  goes on Mines of Moria first (`addProgress()`). Tests: `moria.test.ts`.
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
  Core Set decks: `payX` (events that cost X: `Job.x`), `Ability.times` (“Limit 3 times per phase”, `limitKey()`), “Put X into play from your hand” is offered like an event (`fromHand()`), `delay` at `'phase'` (Sneak Attack), `lookTop`, `fromDiscard`,
  `peekShadow`, `them` (paying with the card itself keeps “that enemy”), “choose a player … that player” = `perPlayer` who `that`, `R.about.at` (“each player … he controls” is counted for that player). Tests: `core-decks.test.ts`.
  Dwarves of Durin: `fromDeck()` / `decked()` (“discarded from your deck”, `DECKED`), whole-text effects `WHOLE` in dsl.ts, `offerLess` (Erebor Guard, asked in play()), `Inst.icons`,
  Dori saves a dying hero (`Job.hurt`, checkDeaths() waits). Tests: `dwarves.test.ts`.
  Elves of Lórien: `lorien` steps (`lorien()` in engine.ts), `quickStrike` with `self` / `that` / `where` (`farTargets()`: Haldir, Hands Upon the Bow), `freePlayable()`, `Inst.came` (Galadriel),
  `Inst.named` (Wingfoot, in `reveal()`), `Player.cheaper` / `once` / `engagedRound`. Tests: `elves.test.ts`.
  Riders of Rohan: `rohan` steps (`rohan()` in engine.ts), `Ability.valour` (40 threat, 80 when Dire), event `alone` (Firefoot’s excess damage), `rider()` / `g.forth` (Forth
  Eorlingas!), `g.oath`, `g.fewer`, `Inst.spent`; delayed “phase” effects from commitment now wait until the quest has resolved. Fastred’s enemy goes back once its attack is over. Tests: `rohan.test.ts`.
  Spirit and Tactics: `Ability.each` (Éowyn: any player uses it, limit per player: `limitKey(…, p)`), `fromPile` (a card chosen from discard piles, `inPiles()`: without the event being played; `x` = its cost was paid),
  `discardIn`, `giveSelf`, `together` / `g.together` (Stand Together: `defend` with `more`, prompt `undefended` with `among`), `truce` / `g.truce` (Feint, Thicket of Spears), `quickStrike` (`strikers()`, `targetsOf()`),
  `loner()` / `aloof()` (Dúnhere attacks the staging area), `attackTotal()` (an attack's strength, with what only counts against that enemy; the UI shows it too), condition `foe`, Thalin in `reveal()`.
  Known gap: the checker doesn't read the quoted text of “(Counts as a … attachment with the text: …)”.
  Known misreading: in the older sentence tables of dsl.ts an X nobody defined is read as 1 (`num(…) ?? 1`: “Place X progress”, “Reveal X cards”, “remove X progress”); fixed for “deal X damage”. The checker doesn't see it.
  Saga tests: `saga.test.ts`; Hobbit tests: `hobbit.test.ts`.
- `src/engine/triggers.ts` — reads “After an enemy engages you” into a `Trig` (table `T`) and matches it with an `Ev`.
- `src/engine/bot.ts` — answers every prompt (tests play whole games with it).
- `src/ui/` — `Board.tsx` (table: quest row with encounter deck / quest / active location / staging area /
  victory display, player mats with engaged enemies, heroes, allies; fanned hand with drag to play; prompts in
  `.tray`, collapsible; card tools in the viewer; tapping your character opens its bubble with Quest / Attack /
  Defend (or Take the damage) then its abilities — `bubbleActions()`, each greyed with the reason when it can't be done now; these only
  pick — the commit / attack / defend / undefended prompts in the tray also show the choices as cards (`row()` in `PromptPanel`), and
  nothing happens until Confirm), `Screens.tsx` (home, box → quest → mode, players and decks,
  RingsDB import / browse / file upload, play style), `Online.tsx` (lobby with invite link, join screen),
  `Card.tsx`, `motion.ts`, `look.ts`, `styles.css`. `src/store.ts`: saved games (with `style`, `online`) and decks.
- `src/net/` — online play like Afterlife: `transport.ts` (PeerJS from a CDN; `?net=local` = BroadcastChannel
  between tabs for testing), `online.ts` (messages; host is the referee and sends the whole Game after every
  move; `intentPlayer()` decides whose move an intent is; card tools are for anyone). Host = seat 0, guest = seat 1.
  `data.ts` `parseDeckFile()` reads .o8d / text / JSON deck files.

## Hard rules

- **No Mac / Windows builds for now** (Kris, Dec 2026, until he says so): a push publishes only the play site; the `desktop` job in `release.yml` runs only by hand.
- **Engine determinism**: no `Math.random`, `Date.now` or `new Date` in `src/engine/**`; use `g.rng`.
- **The engine is DOM-free**: no imports from `src/ui`.
- Rules source: the LotR LCG Rules Reference. Card text overrides rules.
- Every rules change gets a test in `src/engine/*.test.ts`; run `npm test` before committing.
- Kris plays on iPhone and iPad: nothing in the notch / status bar (safe-area insets), card choices shown as the
  cards themselves, drag from hand to play.

## Next steps

1. **Work down `CARD-TODO.md`** (Kris's request; "go down the LotR to-do list"): game features first (F…: deck builder),
   then card automation. Run `npm run todo`
   for the next job with just its lines, fix, test, `npm run todo -- done [R…]` to cross it off, commit. Per go, do as
   many jobs as is cheapest in tokens: together when they share code, one when not. Don't read the card data or the
   whole list. Order: features → shared rules → The Hobbit and Saga quests → starter decks → heroes → other player cards → other quests → contracts / campaign → rest.
   Being *read* isn't the same as *working*: many triggers never fire and most constant text is ignored, without a
   manual prompt. That is what the shared rules (R…) are for. The checker is `tools/todo.ts`; teach it what you add.
2. Campaign mode (The Lord of the Rings Saga, campaign logs, boons and burdens).
3. Online play for 3–4 players (today: host + 1 friend).
