# The Lord of the Rings LCG

**Play:** https://kbiben29-hue.github.io/lotr/ ·
**Mac app:** [LotR-LCG-Mac.dmg](https://github.com/kbiben29-hue/lotr/releases/latest/download/LotR-LCG-Mac.dmg) ·
**Windows app:** [LotR-LCG-Windows-Setup.exe](https://github.com/kbiben29-hue/lotr/releases/latest/download/LotR-LCG-Windows-Setup.exe)

Every push to `main` rebuilds all three (`.github/workflows/release.yml`); the links always point at the newest build.

A browser table for **The Lord of the Rings: The Card Game** (Fantasy Flight Games), built the same way as
[Earthborne Rangers](https://github.com/kbiben29-hue/earthborne-rangers): every scenario from every box, for 1 to 4
players on one device, with the rules run by the game. It's a fan project with no official standing.

## What it does

- **Every scenario**: pick a box (Core Set & Shadows of Mirkwood, Khazad-dûm & Dwarrowdelf, … the Saga boxes, Print
  on Demand, ALeP), then a quest, in **Easy**, **Normal** or **Nightmare** where it exists. The scenario is laid out
  the way DragnCards prepares it: quest deck, encounter deck, setup cards in the staging area, set-aside cards.
- **How you play**: **Solo**, **Two-handed** (you run two decks; the table follows whichever deck has to act),
  **Same device** (2–4 players passing a phone or tablet), or **Invite a friend**: you get a QR code to scan and a link to send them,
  they pick their name and deck on their own phone, tablet or computer, and you play the same table together
  (your browser is the referee; the connection goes directly between you through PeerJS). Close the game and
  reopen it from “Your games” and it reconnects.
- **Decks**: the core set single-sphere decks and the four starter decks, or **import any deck from RingsDB**
  (paste a decklist link or a shared deck link, **browse the newest RingsDB decklists**, or **upload a deck file**:
  RingsDB's OCTGN .o8d or text download, or any “3x Gandalf (Core Set)” list). Imported decks are kept for next time.
- **Deck builder** (from “My decks” on the home screen, or “Choose a deck” for any hand): pick 1–3 heroes and tap cards
  to add them, filtered by sphere, type, cost, box or any words on the card. It checks the rules (50 cards, copy
  limits, different heroes) and warns about cards your heroes can't pay for. Every change is saved; rename, copy,
  change or delete your decks, imported ones too.
- **Build one for me**: tell it which boxes you own (once), pick the quest and, if you like, a hero or a play style. It
  reads that quest's encounter cards and offers a few different decks, two decks that work together for two-handed
  play, or a step-by-step walk through building one.
- **A round follows the rulebook**, phase by phase:
  - resource (1 resource per hero, draw 1) and planning (play allies, attachments and events, paid from heroes of
    the right sphere — drag a card from your hand onto the table, or onto the card to attach it to);
  - quest: tap your characters to commit them, then the encounter cards are revealed one per player (When
    Revealed, Surge, Doomed), and willpower is compared with the threat in the staging area: progress on the
    active location first, then the quest — or everyone's threat goes up;
  - travel (Travel costs paid), encounter (optional engagement, then engagement checks by threat);
  - combat: shadow cards dealt, Archery, each enemy attacks (pick a defender or take it undefended; shadow
    effects resolve), then you attack back with the characters you choose; destroyed enemies go to the
    victory display or the discard pile;
  - refresh: everything readies, threat +1, the first player token passes.
  - Explored locations, completed quest stages (including random stages and "can't defeat this stage while…"),
    threat 50, every hero lost, winning and the final score are all handled.
- **Card effects run themselves** where the game can read them: "Deal 1 damage to each exhausted character",
  "attacking enemy gets +1 [attack] (+3 instead if undefended)", "Each player raises his threat by 2", "Add 2
  resources to attached hero's resource pool", "Choose 1: …", searches, readying, healing, Forced effects on
  engagement and attacks, Responses (it asks first), attachments that boost stats or grant Sentinel / Ranged…
  When it can't, a **"Do this by hand"** pop-up shows the exact sentence, and every card has **card tools** (tap
  a card): damage, progress, resources, stat changes, exhaust, move, engage, attach, discard, victory display.
- **Undo** any number of moves; every game saves itself.

## iPhone and iPad

Open the play link in Safari, then **Share → Add to Home Screen**. The table fits the screen either way you hold it;
prompts can be tucked away (▾) to see the whole table. Hold any card to read it.

## Running it yourself

On a Mac, double-click **Start LotR LCG.command** (needs [Node.js](https://nodejs.org) LTS). On Windows,
**Start LotR LCG (Windows).bat**. Or:

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # rules tests + bot games through every scenario
npm run build      # static site in dist/
npm run fetch      # download the newest card data and rebuild src/data/game.json
```

## Card data

| Path | Contents |
|---|---|
| `data/dragncards/card-db.json` | Every card (player, encounter, quest, campaign), both sides, from the [DragnCards](https://dragncards.com) LotR plugin |
| `data/dragncards/scenarios.json` | Every scenario (box → quest → easy / normal / nightmare) with its card lists, and the starter decks |
| `data/ringsdb/cards.json` | [RingsDB](https://ringsdb.com) player cards (codes for deck import, card text with errata) |
| `src/data/game.json` | The compact version the game reads (`npm run data`) |

Card pictures are loaded from DragnCards' public image storage. The **Fetch cards** GitHub Action refreshes the
data every Monday (**Actions → Fetch cards → Run workflow** to run it now).

## Legal

The Lord of the Rings: The Card Game is © Fantasy Flight Games; The Lord of the Rings and its characters and places
are trademarks of Middle-earth Enterprises. Card data comes from the DragnCards LotR plugin and RingsDB, both
fan-made. Neither Fantasy Flight Games nor Middle-earth Enterprises has any connection to this project.
