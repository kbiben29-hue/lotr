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

## Layout and notes index

Read only the file the job needs (search it for the card or step name).

| Read | When working on |
| --- | --- |
| `docs/data-and-decks.md` | `data/`, `scripts/`, `src/data/`: card data and its fixes, deck builder, “Build one for me”, deck import |
| `docs/engine.md` | `src/engine/`: what `text`, `dsl`, `grammar`, `costs`, `constants`, `rules`, `engine`, `triggers`, `bot` each do (card automation, rules) |
| `docs/mechanics-hobbit.md` | several quest stages at once, The Hobbit quests (riddles, poison, treasures) |
| `docs/mechanics-fellowship.md` | Hide, separate staging areas, the One Ring; Fellowship quests (Flight to the Ford, Goes South, Moria, Breaking) |
| `docs/mechanics-two-towers.md` | The Uruk-hai, Helm's Deep, Isengard (wizardry), Marshes (Gollum / Smeagol, mire) |
| `docs/mechanics-return-of-the-king.md` | Cross-roads to Mount Doom (Shelob, Grey Company, Siege, Pelennor, Cirith Ungol, Black Gate), Dire |
| `docs/mechanics-player-cards.md` | Core Set, Dwarf, Elf, Rohan, Spirit and Tactics player cards (payX, Valour, `deck` discards) |
| `docs/ui-and-online.md` | `src/ui/`, `src/store.ts`, `src/net/` (board, screens, prompts, online play, deck files) |

New notes about one quest, set or feature go in the matching docs file, not here. Tests are in `src/engine/*.test.ts`.

## Known gaps

  Known gap: the checker doesn't read the quoted text of “(Counts as a … attachment with the text: …)”.
  Known misreading: in the older sentence tables of dsl.ts an X nobody defined is read as 1 (`num(…) ?? 1`: “Place X progress”, “Reveal X cards”, “remove X progress”); fixed for “deal X damage”. The checker doesn't see it.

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

Notes trimmed: 2026-12-24
