# Card data, deck building, auto-build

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
