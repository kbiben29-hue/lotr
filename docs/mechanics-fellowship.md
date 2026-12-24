# Saga mechanics: The Fellowship of the Ring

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
  Saga tests: `saga.test.ts`; Hobbit tests: `hobbit.test.ts`.
