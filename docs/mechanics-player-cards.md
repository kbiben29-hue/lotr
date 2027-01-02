# Player card mechanics: Core Set, Dwarves, Elves, Rohan, Spirit and Tactics

  Core Set decks: `payX` (events that cost X: `Job.x`), `Ability.times` (“Limit 3 times per phase”, `limitKey()`), “Put X into play from your hand” is offered like an event (`fromHand()`), `delay` at `'phase'` (Sneak Attack), `lookTop`, `fromDiscard`,
  `peekShadow`, `them` (paying with the card itself keeps “that enemy”), “choose a player … that player” = `perPlayer` who `that`, `R.about.at` (“each player … he controls” is counted for that player). Tests: `core-decks.test.ts`.
  Dwarves of Durin: `fromDeck()` / `decked()` (“discarded from your deck”, `DECKED`), whole-text effects `WHOLE` in dsl.ts, `offerLess` (Erebor Guard, asked in play()), `Inst.icons`,
  Dori saves a dying hero (`Job.hurt`, checkDeaths() waits). Tests: `dwarves.test.ts`.
  5 Dwarves (Óin, Thorin): constants.ts; Bombur counting as two: effect `twice`, read by `countOf` for “Dwarf characters you control”; “to a maximum of N”: `Amount.max`.
  Elves of Lórien: `lorien` steps (`lorien()` in engine.ts), `quickStrike` with `self` / `that` / `where` (`farTargets()`: Haldir, Hands Upon the Bow), `freePlayable()`, `Inst.came` (Galadriel),
  `Inst.named` (Wingfoot, in `reveal()`), `Player.cheaper` / `once` / `engagedRound`. Tests: `elves.test.ts`.
  Riders of Rohan: `rohan` steps (`rohan()` in engine.ts), `Ability.valour` (40 threat, 80 when Dire), event `alone` (Firefoot’s excess damage), `rider()` / `g.forth` (Forth
  Eorlingas!), `g.oath`, `g.fewer`, `Inst.spent`; delayed “phase” effects from commitment now wait until the quest has resolved. Fastred’s enemy goes back once its attack is over. Tests: `rohan.test.ts`.
  Spirit and Tactics: `Ability.each` (Éowyn: any player uses it, limit per player: `limitKey(…, p)`), `fromPile` (a card chosen from discard piles, `inPiles()`: without the event being played; `x` = its cost was paid),
  `discardIn`, `giveSelf`, `together` / `g.together` (Stand Together: `defend` with `more`, prompt `undefended` with `among`), `truce` / `g.truce` (Feint, Thicket of Spears), `quickStrike` (`strikers()`, `targetsOf()`),
  `loner()` / `aloof()` (Dúnhere attacks the staging area), `attackTotal()` (an attack's strength, with what only counts against that enemy; the UI shows it too), condition `foe`, Thalin in `reveal()`.

## Dwarf heroes: once per attack and capped gains

“(Limit once per attack.)” and `until: 'attack'` boosts are cleared by `endAttack()` when an attack starts. Glóin’s “maximum of 3 resources per round” is `perRound` on the `token` step (`Inst.gained`). Dori’s response is `addDefense`. Still by hand: Dori’s “declare him as an additional defender” (needs a window between defence and damage), Dwalin’s “would suffer damage”, both Thorin heroes. Balin’s replacement shadow card is dealt, but whether it resolves in the same attack is unchecked.

## Heroes H-7 (`hero-h7.test.ts`)

- “While playing a … X gains the printed […] icons” (Saruman, Radagast, Bard son of Brand): `payers()`.
- Saruman: `raiseThreat()` turns a player card's reduction into 1. Bard the Bowman: the `playerHit` step, on an enemy engaged with another player.
- Grimbeorn waits for the attack to finish (`stood` event), then `quickStrike` with `back` / `defLess`.
- Brand: `played.bare` (attachment on a character that had none), `destroyed.foeOf`, `readyOf`. Bard son of Brand: `leaves.had` → `recover` (from discard to hand).

## Other heroes A-K

- Folco Boffin / Mirlonde: `threatDiscount()` lowers the starting threat in `newGame()`.
- Galdor of the Havens: the `keep` intent takes `discard` (hand indexes); `StartingHand` in Board.tsx.
- Halbarad: extra `optEngage` prompt. Kahliel: `payers()`. Haldan: the `activeAtt` condition. Argalad: the `nurn` hero step with `stat: 'atk'`.

## Leadership allies L-Z (`leadership-allies.test.ts`)

`ally` steps (`allyStep()` in engine.ts): Rosie Cotton, Messenger Raven, Wiglaf (free Item, and `wiglafPay` as his cost). Warden of the Havens: condition `topDiscard`. Redwater Sentry: `cheaperOn()`.

## Leadership attachments A-K

- `attached` event (“After X is attached to a hero”, Dúnedain Remedy): fired when played and when moved; `that` = the new host.
- `damaged` has `attack: true` for attack damage only (Dwarven Shield).
- “If / after this attack …” on a player’s own attack waits in `g.later` and runs in `playerHit` (Guthwinë, Haradrim Spear).
- `heir` / `dropShadow` steps: Heir of Valandil, Armored Destrier.

## Leadership events L-Z, first half (same test file)

`lead3` steps (Second Breakfast, To me! O my kinsfolk!, Men of the West, Parting Gifts, Swift and Silent, Traffic from Dale); their “can’t play now” checks are in `cantPlay()`. Quest → staging doesn’t end “until the end of the phase”.

## Leadership events A-K (`leadership-events.test.ts`)

`lead` steps (Descendants of Kings, Knowledge of the Enemy, Follow Me!, Ever Onward). Ever Onward: when someone holds it, the failed-quest threat waits in the `failThreat` job so it is played first.

`lead2` steps (Dawn Take You All, Grave Cairn, Hold the Line, The Gathering Storm, Doom Hangs Still, Anchor Watch). Hold the Line and Anchor Watch mark the waiting `askDefend` job, which makes the defend prompt `max: 3` or `all`. A `choose` prompt overwrites `job.that`, so remember anything needed from it in `job.picks` first. “Valour Planning Action:” is read as a Valour ability.

- Ranger Summons: no set-aside pile; `shuffleAside` with `own` makes the Ranger of the North when played (`Player.rangers`, 3 per player, so old saves work). Its reveal asks the first player who controls it (`takeControl` with `pick`).
- Tactics allies (`ally` steps): `sharingFoes`, `locationsOut`, `engagedWith` also stop a response being offered with no target; end-of-phase/round returns use `g.delayed` (`refresh` = end of round).
- Tactics allies L-Z: Master Ironsmith reads `Inst.paidBy` (set when one pool paid; if several heroes could pay it all, the `whoPays` step asks which). Soldier of Dol Amroth is `Player.soldier`; Skinbark and Mirkwood Runner share `alonePast`.
- Elfhelm’s hand Action is its own intent (`handAct`; the lifted card shows the Rohan heroes, tap one to pay). Knight of Minas Tirith’s gained Response is added in `R.abilitiesOf`. Eagles of the Misty Mountains keep card ids in `Inst.facedown`, discarded when they leave play.
- Tactics attachments A-K (`tactics-attachments-ak.test.ts`): `gear` steps (Grappling Hook sets `Inst.hooked`, Golden Shield), Great Yew Bow is `quickStrike` with `bow`, Followed waits in zone `play` and attaches in `engage()`. Golden Belt leaving play does not force a third restricted card off. Keeping Count with 3 copies counts the biggest difference only.
- Tactics attachments L-Z (`tactics-attachments-lz.test.ts`): `gear` steps (`mocked` for Song of Mocking, read in `dealDamage()`), Raiment of War takes two Restricted slots (`slots()`), Outmatched’s defender comes on the after-`attacks` event.
- Card choices that need a meaning (`choose` prompt with `notes`, intent `at`): Support of the Eagles shows each Eagle twice ([attack] / [defense]).
- Tactics events A-K, first part (`tactics-events-ak.test.ts`): `tev` steps (`tactics()`); Close Call is Doomed X, so X is what you tap. Second part is `P-tactics-events-a-k-2`.

## Tactics events (timing and "as if engaged")

- Battle-Fury and Charge into Battle are offered (`stagingOffers`) before committing / after staging, since the quest phase does not otherwise pause there.
- Charge into Battle marks the non-unique staging enemies engaged while its `attack` prompts (`charge`) are open, then returns them.
- Hour of Wrath sets `tireless` on heroes; a Valour player always gets the Valour Action (it covers the single-hero choice).
- Tactics events L-Z, first part (`tactics-events-lz.test.ts`): `g.battle` (Trained for War, read by `questStat`), `Mod.over` (Unseen Strike), an “As an additional cost to play …, exhaust …” sentence becomes the event’s cost in `eventAbility()`, `play()` raises threat for a player card’s own Doomed X.
- Tactics events L-Z, second part (`tactics-events-lz2.test.ts`): Responses only from the offer (`MOMENT`); the offer carries `by` / `gone` for destroyed cards and the defender as `that` for shadow effects; offers also check “Play only if you control…” (`partners()`); `Mod.next` = until this character has attacked (Swift and Strong).

## Spirit allies A-K, first part (`spirit-allies-ak.test.ts`)

- Hand Actions are listed in `HAND_ACTS` (engine.ts): Elfhelm, Emery, Bofur, Elven Jeweler. `handPayers()` says which heroes can pay; with none, the UI shows the card itself to tap.
- Bofur can also be used at the commit prompt; his return is a `questOk` delayed job. `anyCtl` asks who controls (Emery, Curious Brandybuck). 

## Spirit allies A-K, second part (`spirit-allies-ak2.test.ts`)

- Whole-text entries in `WHOLE` (dsl.ts), steps `ally` `gaze` / `weave` / `trade` / `path` / `tinker` / `jubayr` / `derufin`. `Player.tinker` (Erebor Toymaker) is read by `costOf`.
- Jubayr: `facedownShadows()` leaves out enemies that have attacked; a shadow taken off the current attacker also drops its queued shadow job.
- Third part (`P-spirit-allies-a-k-3`): Glorfindel (play from discard) and Greyflood Wanderer (doomed 2 as it is played) need changes to `play()` and the UI.

- **Played from the discard pile** (Glorfindel): `pileCards()` / `handCard()` in engine.ts. Hand index `TOP - 1 - place in discard`; shown beside the hand like Gandalf’s top card. Only the exact sentence “X can be played from your discard pile.” (not the once-per-round or “only” wordings).

## Spirit allies L-Z, first part (`spirit-allies-lz.test.ts`)

- Lindir and Rohirrim Scout are `ally` steps. The Scout marks the enemy in `Inst.unchecked[player] = round`: only that player's engagement checks skip it.
- Rider of the Mark: trigger event `control`, fired by `giveSelf`.

## Spirit allies L-Z, second part (`spirit-allies-lz.test.ts`)

- `ally` steps `fisher` / `linhir` / `lamp` / `mount`. Linhir: `Inst.easy` (no exhausting to quest that round); he uses `whoPays` like Master Ironsmith.
- Lampwright: `Game.lamp` is checked (and cleared) by the next `reveal()`.
- Wild Stallion: the ally becomes an attachment (`Inst.mount`: type Attachment, trait Mount, one Restricted slot); its quoted stats come from `readConstant` in rules.ts.
- Prince Imrahil (ally): `risen()` makes `typeOf` say Hero while a hero is in his controller's discard pile.

## Spirit attachments L-Z, first part (`spirit-attachments-lz.test.ts`)

`gear` steps `livery` (X resources, picked on the hero's card) and `miruvor` (two picks in turn; its hero is kept in `job.picks.host`, since discarding it is the cost). Star Brooch: act `lowerWill`, read by `stat()` and `statBonus()`. Snowmane: `slots()` depends on the host.

## Spirit attachments L-Z, second part (`spirit-attachments-lz2.test.ts`)

`gear` steps `windfola`, `harp`, `sea` (`Player.sea`, read by `costOf`). Events `handDiscard` (`handGone()`, one per batch of cards) and `unquest` (removed from the quest, not the end of the phase). Map of Earnil is `tome` with Spirit (Response events are not offered). Silver Lamp: `lamplit()` / `Inst.lit`, shown in the defend prompt. Thrór's Key: `keyed()` in rules.ts. Warden of Arnor: `reveal()`, `g.locRound`.

## Spirit events A-K, first part (`spirit-events-ak.test.ts`)

`spe` steps (`spiritEvent()`). Against the Shadow: `g.willDef` (read by `stat()`). Fair and Perilous: `Mod.addWill`. Flight to the Sea: `Player.winds`. Free to Choose: the `threatUp` event carries `n` and `enc` (not for player cards, refresh, failed quest or by-hand changes); a player card's own Doomed passes `mine` to `raiseThreat()`. Island Amid Perils: its cost step `islandPay` keeps the ally's cost in `job.fallen`.

## Spirit events A-K, second part (`spirit-events-ak2.test.ts`)

Also `spe` steps. Elven-light: `cantPlay()` / `play()` take `pile` (playable only from the discard pile). Backtrack's cost step `backPay` (amount asked). Desperate Alliance: only the hero's `ctl` moves, back via a `delay` step. Helm! Helm!: sys job `attacksOver` offers it and sets `g.attacksOver`. Elwing's Flight is also offered when staging is over (no action window in the quest phase).

## Spirit events L-Z, first part (`spirit-events-lz.test.ts`)

`spe` steps. Late Adventurer: `eventAbility()` joins cost and effect. Ride Them Down: `g.ride`, read in `onQuest()`; both Quest Actions are also offered when staging is over. Lords of the Eldar: `g.lords` (read by `stat()`). Smoke and Think: `Player.smoke`, cleared by the next card played. Reforged: an X `fromPile`; `hostsFor()` asks what an attachment goes on.

## Lore attachments A-K, first part (`lore-allies.test.ts`)

`ally` steps: `athelas` (`ailing()`: damage or a Condition), cost steps `pipeUnder` (Dúnedain Pipe) and `longbowPay` (Keen Longbow: `upTo` search prompt, count kept in `job.fallen`, then `longbow`). "Discard this and exhaust attached character" is paid exhaust first. A Burning Brand: only offered when its character defends.

## Lore attachments A-K, second part (`lore-allies.test.ts`)

Explorer's Almanac: `almanacs()`; `questResolve` asks (job step `almanac`, then resolves again with `mapped`), `onQuest()` fills `g.almanac` after the active location. Ambush: `Ability.anyone` + `cantUse()` (only the engaged player); its `attack` prompt has `extra`, so the usual attack on that enemy stays available. Expert Treasure-hunter: `hunch`, then `recover`.

## Lore attachments L-Z, first part (`lore-allies.test.ts`)

Trigger "attached quest is defeated" = `stageDone` on `attached`; "a quest card in play" also takes side quests (`Place.side`). The Long Defeat: `ally` step `mend` (repeats itself, `picks.mend` = damage left, `picks.mended` = who is done). Woodmen's Path: `questPoints()`. Weather-stained Cloak: text gained while committed (`honour`). Ranger Spear: a `foe` filter `with: { trait: '' }` (any attachment).

## Lore attachments L-Z, second part (`lore-allies.test.ts`)

Put Off Pursuit: `until` + `found`, then `gear` step `pursuit` (no location found: no enemy goes). Scroll of Isildur: `tome` with Lore (Response events are not offered).

## Lore events A-K, first part (`lore-events.test.ts`)

`lev` steps (`loreEvent()`). Advance Warning: `g.unwary`, offered before engagement checks; In the Shadows is offered before the attacks, Familiar Lands when staging is over (the game doesn't pause there). Expert Trackers: the engaged enemy is kept in `job.asked.foe`, since paying replaces `that`.

## Lore events A-K, second part (`lore-events.test.ts`)

Also `lev` steps. `toReveal()`: who reveals what in the staging step; `g.fewer` (The Hidden Way, Wait no Longer) and `g.counsel` (Gildor's Counsel, never the last card) take from all of it, extra reveals included. Expecting Mischief: `g.mischief`, spent in `reveal()` beside Thalin (a destroyed enemy's "When Revealed" doesn't happen). Distant Stars: `farStars`, then `fetchEnc` to active.

## Lore allies A-K (`lore-allies.test.ts`)

`ally` steps: Eryn Galen Settler, Gaffer Gamgee (`g.kept`, the round), Firyal, Hunter of Lamedon, Ithilien Tracker (`g.tracked`, `track()`), Gildor, Dale Messenger, Ghân-buri-Ghân, Faramir. Count `onActive`, condition `sideNow`. Barliman Butterbur: effect `soak`, read where undefended damage is assigned. Ghân-buri-Ghân: `resume` drops the travel question once there is an active location.

## Lore allies L-Z (`lore-allies.test.ts`)

`ally` steps: Long Lake Trader (`itemHosts()`), Ravenhill Scout and Mirkwood Explorer (`shiftProgress()`: moved, not placed), Master of Lore (`Player.lore`, read by `costOf()`), Loyal Hound (`hound`, with Honour Guard). Warden of Healing: `buy`.

Second part: `robin`, `mablung` (`foesOut()`), `isengard` (to `job.who`), `woodSentry` (`beatenCopies()`: same title in the victory display); offered only when they can do something. Lindon Navigator: `questReady()` in rules.ts (engine, bot, board). Mirkwood Pioneer: one response, “give it doomed 1”, `zero` for the round. A player card's “Any player may trigger this response” now asks every player; its steps need `anyOnce`.
