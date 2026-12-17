# To-do list

Tell Claude: **"go down the LotR to-do list"**. It does the next open job, crosses it off and stops. How many jobs at a time is whatever uses the fewest tokens.

The game features come first, then the cards. The numbers are how many lines of card text are left in that job.

**3 of 272 jobs done. 198 of 5246 cards (4%) need nothing more.**

For Claude, each time:

1. `npm run todo` prints the next job with only what it needs. Don't read the card data or this whole file.
2. Cards: fix them in `src/engine/dsl.ts` / `text.ts` / `engine.ts`, preferring a general pattern over one card's wording. Add a test.
3. `npm test` (it also plays every scenario with the bot).
4. `npm run todo -- done` (add the number for a feature or shared rule: `-- done F4`). It recounts and crosses off. Never tick by hand.
5. Commit this file with the code and push.
6. How many per go (Kris's request): whatever is cheapest in tokens. Do jobs together when they touch the same code or text (say which and why); do a single one when the next needs different code to be read.

- A card that works through special code, or can only be done by hand, goes in `HANDLED` in `tools/todo.ts` with the reason.
- When a shared rule works, teach the checker in the same commit (`liveEvents`, `LIVE_KEYWORDS`, `LIVE_TEXT` in `tools/todo.ts`), then cross it off. Odd cards it doesn't cover move to their own card's job.
- A shared rule too big for one go: do the most common wordings first (they are listed first), update the checker and leave it open with the smaller number.
- The checker sees text the game skips. It can't see text that is read wrongly, so the tests matter.

## 1. Game features (3/5)

These come first.

- [x] **F1** ~~Play two-handed (one person, two decks)~~
- [x] **F2** ~~Bring in decks from RingsDB: paste a link, browse new decks, or upload a deck file~~
- [x] **F3** ~~The Fellowship of the Ring, The Two Towers, The Return of the King (6 quests each) and The Hobbit (6) can all be picked and played~~
- [ ] **F4** Deck builder: make and change your own decks
  - Like the Arkham game's builder (kbiben29-hue/Arklcg-: src/ui/Builder.tsx, src/data/decks.ts): pick 1-3 heroes, then filter by sphere, type, cost and box; your deck shown as cards; save, rename, copy and edit (imported decks too).
  - Rules check: 50+ cards, 3 copies at most or the card's own limit, different heroes, and a warning for cards your heroes' spheres can't pay for.
  - The pool must have the player cards of the Saga boxes (The Black Riders, The Road Darkens, The Treason of Saruman, The Land of Shadow, The Flame of the West, The Mountain of Fire) and both Hobbit boxes, the Fellowship and Baggins heroes included. Test that.
  - Opens from "Choose a deck" for either hand of a two-handed game. Tap the cards themselves, no text buttons; clear of the notch.
- [ ] **F5** Deck builder: build a deck for you, for the quest you're playing
  - Like Arkham Deck Helper (kbiben29-hue/arkham-deck-helper: js/build.js, builder-ui.js, campaign.js): tick the boxes you own once (remembered), pick the quest and a hero or a play style, then auto-build or be walked through it card by card.
  - Reads that quest's encounter cards to see what it throws at you (threat, enemies, locations, treacheries) and offers a few different decks, not only the popular cards.
  - Two-handed: can build two decks that work together, with no hero in both. Must cover all 18 Saga quests and the 6 Hobbit quests. Needs F4.

## 2. Shared rules (0/23)

One engine change each, and every card that uses the rule starts working. The number is how many card lines it covers.

- [ ] **R1** Start / end of phases, steps and rounds · 459
  - no such event yet: add one to Ev, fire it from setPhase() / sysJob(), match it in timingMatches()
- [ ] **R2** Quest stages defeated or advanced, and time counters · 189
  - fire from defeatStage() / flipQuest(); the Time X keyword does nothing yet
- [ ] **R3** Locations: explored, travelled to, becoming active · 365
  - settle() and the travel intent. Known bug: "leaves play as an explored location" never matches, because the card is already removed when fire() compares its uid
- [ ] **R4** Committing to and resolving the quest · 93
  - "after questing (un)successfully", "after you commit characters": the commit event only knows "X commits to a quest"
- [ ] **R5** Destroyed, leaving play, damaged · 270
  - checkDeaths() fires for enemies only; characters never fire, nor does removeInst() ("leaves play") or dealDamage()
- [ ] **R6** Attacking, defending and shadow cards · 153
  - the attacks event covers enemies only: characters declared as attacker / defender and dealShadow() need their own
- [ ] **R7** Engaging enemies · 90
  - engage(): "after an enemy engages you", "after you engage an enemy", optional engagement
- [ ] **R8** Cards played, entering play, drawn, discarded, revealed, resources · 311
  - the played event is never fired; encounter cards entering play never fire enter; draw() and reveal() fire nothing
- [ ] **R9** Readied, exhausted, healed, threat raised, cards flipped… · 104
  - the remaining triggers, and Forced effects written as "If…"
- [ ] **R10** Response events are offered from your hand · 71
  - fire() only looks at cards in play; offer the event card itself as the choice (Kris: show the card, no text buttons). "Cancel" events need a moment before the effect resolves
- [ ] **R11** Costs that are not charged · 320
  - costJob() and payableCost(). Known bug: for events costJob() has no card name, so its name replacement garbles the text and every event cost is by hand
- [ ] **R12** Abilities the reader misses because of how they are printed · 58
  - MARK in text.ts: Resolution, When Sacked, Last Gasp, misspelled headings…
- [ ] **R13** Keywords: Restricted, Immune, Secrecy, Peril, Doomed X and others · 471
  - attachTargetOk(), matches(), costOf(), reveal(). keywordsIn() also misses a keyword that comes after "Attach to…"
- [ ] **R14** Keywords: Battle, Siege, Toughness, Time and others · 84
  - questTotals() always counts willpower; dealDamage() ignores Toughness
- [ ] **R15** Keyword: Guarded · 54
  - attach the next encounter card to the objective; claim it once it is free
- [ ] **R16** Who may play it, where it attaches, and how many · 422
  - attachTargetOk() and cantPlay(): spheres, named cards, "Play only if…", "Cannot have attachments"
- [ ] **R17** Cheaper cards and resource icons · 119
  - costOf(), payers(), canAfford(), pay()
- [ ] **R18** Stat bonuses that are always on · 767
  - stat(): "each Dwarf you control gets…", "while…", "for each…", "X is…"; it only reads attachments ("gets", not "gains")
- [ ] **R19** Keywords, traits and text gained · 319
  - keywords() and traitsOf(); "While in the staging area, it gains: …" needs abilities() to include the quoted text
- [ ] **R20** Winning, losing and what blocks a stage · 128
  - stageBlocked(), defeatStage(), endGame()
- [ ] **R21** "Cannot" and "must" rules · 617
  - cannot travel / attack / defend / ready / be healed, must travel…: one check per action, used by the prompts too
- [ ] **R22** "Instead", "counts as", "enters play exhausted" and extra permissions · 204
  - replacement effects; addInst() for how a card enters play
- [ ] **R23** Nightmare cards take effect · 147
  - newGame() leaves the Nightmare card on side A in the staging area: flip it, keep it beside the quest and read its side B like a quest card

## 3. The Hobbit and the Lord of the Rings trilogy (0/25)

Every quest of The Hobbit and of the three books, with their enemies, locations and treacheries (easy and nightmare too).

- [ ] **Q-we_must_away_ere_break_of_day** We Must Away, Ere Break of Day (The Hobbit) · 70
- [ ] **Q-over_the_misty_mountains_grim** Over the Misty Mountains Grim (The Hobbit) · 43
- [ ] **Q-dungeons_deep_and_caverns_dim** Dungeons Deep and Caverns Dim (The Hobbit) · 50
- [ ] **Q-flies_and_spiders** Flies and Spiders (The Hobbit) · 43
- [ ] **Q-the_lonely_mountain** The Lonely Mountain (The Hobbit) · 61
- [ ] **Q-the_battle_of_five_armies** The Battle of Five Armies (The Hobbit) · 47
- [ ] **Q-a_shadow_of_the_past** A Shadow of the Past (The Lord of the Rings Standalone) · 53
- [ ] **Q-a_knife_in_the_dark** A Knife in the Dark (The Lord of the Rings Standalone) · 37
- [ ] **Q-flight_to_the_ford** Flight to the Ford (The Lord of the Rings Standalone) · 35
- [ ] **Q-the_ring_goes_south** The Ring Goes South (The Lord of the Rings Standalone) · 53
- [ ] **Q-journey_in_the_dark** Journey in the Dark (The Lord of the Rings Standalone) · 41
- [ ] **Q-breaking_of_the_fellowship** Breaking of the Fellowship (The Lord of the Rings Standalone) · 62
- [ ] **Q-the_urukhai** The Uruk-hai (The Lord of the Rings Standalone) · 44
- [ ] **Q-helms_deep** Helm's Deep (The Lord of the Rings Standalone) · 47
- [ ] **Q-the_road_to_isengard** The Road to Isengard (The Lord of the Rings Standalone) · 50
- [ ] **Q-the_passage_of_the_marshes** The Passage of the Marshes (The Lord of the Rings Standalone) · 42
- [ ] **Q-journey_to_the_crossroads** Journey to the Cross-roads (The Lord of the Rings Standalone) · 29
- [ ] **Q-shelobs_lair** Shelob's Lair (The Lord of the Rings Standalone) · 47
- [ ] **Q-the_passing_of_the_grey_company** The Passing of the Grey Company (The Lord of the Rings Standalone) · 28
- [ ] **Q-the_siege_of_gondor** The Siege of Gondor (The Lord of the Rings Standalone) · 21
- [ ] **Q-the_battle_of_the_pelennor_fields** The Battle of the Pelennor Fields (The Lord of the Rings Standalone) · 60
- [ ] **Q-the_tower_of_cirith_ungol** The Tower of Cirith Ungol (The Lord of the Rings Standalone) · 28
- [ ] **Q-the_black_gate_opens** The Black Gate Opens (The Lord of the Rings Standalone) · 33
- [ ] **Q-mount_doom** Mount Doom (The Lord of the Rings Standalone) · 55
- [ ] **Q-the_battle_of_the_pelennor_fields_2** The Battle of the Pelennor Fields (The Lord of the Rings Campaign) · 2

## 4. The decks on the start screen (0/8)

The ready-made decks, so a game out of the box works best first.

- [ ] **D-leadership** Core Set: Leadership · 10
- [ ] **D-lore** Core Set: Lore · 12
- [ ] **D-spirit** Core Set: Spirit · 18
- [ ] **D-tactics** Core Set: Tactics · 9
- [ ] **D-dwarves_of_durin** Starter deck: Dwarves of Durin · 22
- [ ] **D-elves_of_lorien** Starter deck: Elves of Lórien · 26
- [ ] **D-defenders_of_gondor** Starter deck: Defenders of Gondor · 15
- [ ] **D-riders_of_rohan** Starter deck: Riders of Rohan · 24

## 5. Heroes (0/9)

Best known first.

- [ ] **H-1** Aragorn, Gandalf, Legolas, Gimli, Boromir · 9
- [ ] **H-2** Frodo, Sam, Merry, Pippin, Bilbo · 25
- [ ] **H-3** Elrond, Galadriel, Arwen, Glorfindel, Celeborn, Círdan, Thranduil, Elladan, Elrohir, Haldir · 8
- [ ] **H-4** Théoden, Éowyn, Éomer, Théodred and Rohan · 8
- [ ] **H-5** Faramir, Denethor, Imrahil, Beregond and Gondor · 6
- [ ] **H-6** Thorin, Balin, Dáin and the Dwarves · 13
- [ ] **H-7** Beorn, Treebeard, Tom Bombadil, Bard, Saruman, Radagast, Sméagol, Gwaihir · 15
- [ ] **H-other-a-k** Every other hero A-K · 27
- [ ] **H-other-l-z** Every other hero L-Z · 16

## 6. Allies, attachments and events (0/28)

The cards you build decks with, by sphere.

- [ ] **P-leadership-allies-a-k** Leadership allies A-K · 30
- [ ] **P-leadership-allies-l-z** Leadership allies L-Z · 20
- [ ] **P-leadership-attachments-a-k** Leadership attachments A-K · 14
- [ ] **P-leadership-attachments-l-z** Leadership attachments L-Z · 23
- [ ] **P-leadership-events-a-k** Leadership events A-K · 39
- [ ] **P-leadership-events-l-z** Leadership events L-Z · 45
- [ ] **P-tactics-allies-a-k** Tactics allies A-K · 35
- [ ] **P-tactics-allies-l-z** Tactics allies L-Z · 16
- [ ] **P-tactics-attachments-a-k** Tactics attachments A-K · 30
- [ ] **P-tactics-attachments-l-z** Tactics attachments L-Z · 12
- [ ] **P-tactics-events-a-k** Tactics events A-K · 34
- [ ] **P-tactics-events-l-z** Tactics events L-Z · 34
- [ ] **P-spirit-allies-a-k** Spirit allies A-K · 44
- [ ] **P-spirit-allies-l-z** Spirit allies L-Z · 22
- [ ] **P-spirit-attachments-a-k** Spirit attachments A-K · 20
- [ ] **P-spirit-attachments-l-z** Spirit attachments L-Z · 23
- [ ] **P-spirit-events-a-k** Spirit events A-K · 30
- [ ] **P-spirit-events-l-z** Spirit events L-Z · 42
- [ ] **P-lore-allies-a-k** Lore allies A-K · 39
- [ ] **P-lore-allies-l-z** Lore allies L-Z · 27
- [ ] **P-lore-attachments-a-k** Lore attachments A-K · 19
- [ ] **P-lore-attachments-l-z** Lore attachments L-Z · 27
- [ ] **P-lore-events-a-k** Lore events A-K · 49
- [ ] **P-lore-events-l-z** Lore events L-Z · 33
- [ ] **P-neutral-allies-a-z** Neutral allies · 17
- [ ] **P-neutral-attachments-a-z** Neutral attachments · 52
- [ ] **P-neutral-events-a-z** Neutral events · 34
- [ ] **P-rest** Baggins, Fellowship, player side quests and the rest · 42

## 7. The other quests (0/120)

In the order the game lists them, with their enemies, locations and treacheries (easy and nightmare too).

- [ ] **Q-passage_through_mirkwood** Passage Through Mirkwood (Core Set & Shadows of Mirkwood) · 18
- [ ] **Q-journey_along_the_anduin** Journey Along the Anduin (Core Set & Shadows of Mirkwood) · 31
- [ ] **Q-escape_from_dol_guldur** Escape from Dol Guldur (Core Set & Shadows of Mirkwood) · 44
- [ ] **Q-the_hunt_for_gollum** The Hunt for Gollum (Core Set & Shadows of Mirkwood) · 34
- [ ] **Q-conflict_at_the_carrock** Conflict at the Carrock (Core Set & Shadows of Mirkwood) · 32
- [ ] **Q-a_journey_to_rhosgobel** A Journey to Rhosgobel (Core Set & Shadows of Mirkwood) · 29
- [ ] **Q-the_hills_of_emyn_muil** The Hills of Emyn Muil (Core Set & Shadows of Mirkwood) · 26
- [ ] **Q-the_dead_marshes** The Dead Marshes (Core Set & Shadows of Mirkwood) · 43
- [ ] **Q-return_to_mirkwood** Return to Mirkwood (Core Set & Shadows of Mirkwood) · 40
- [ ] **Q-into_the_pit** Into the Pit (Khazad-dûm & Dwarrowdelf) · 49
- [ ] **Q-the_seventh_level** The Seventh Level (Khazad-dûm & Dwarrowdelf) · 31
- [ ] **Q-flight_from_moria** Flight from Moria (Khazad-dûm & Dwarrowdelf) · 57
- [ ] **Q-the_redhorn_gate** The Redhorn Gate (Khazad-dûm & Dwarrowdelf) · 38
- [ ] **Q-road_to_rivendell** Road to Rivendell (Khazad-dûm & Dwarrowdelf) · 28
- [ ] **Q-the_watcher_in_the_water** The Watcher in the Water (Khazad-dûm & Dwarrowdelf) · 37
- [ ] **Q-the_long_dark** The Long Dark (Khazad-dûm & Dwarrowdelf) · 39
- [ ] **Q-foundations_of_stone** Foundations of Stone (Khazad-dûm & Dwarrowdelf) · 64
- [ ] **Q-shadow_and_flame** Shadow and Flame (Khazad-dûm & Dwarrowdelf) · 36
- [ ] **Q-peril_in_pelargir** Peril In Pelargir (Heirs of Númenor & Against the Shadow) · 44
- [ ] **Q-into_ithilien** Into Ithilien (Heirs of Númenor & Against the Shadow) · 29
- [ ] **Q-the_siege_of_cair_andros** The Siege of Cair Andros (Heirs of Númenor & Against the Shadow) · 29
- [ ] **Q-the_stewards_fear** The Steward's Fear (Heirs of Númenor & Against the Shadow) · 58
- [ ] **Q-the_druadan_forest** The Drúadan Forest (Heirs of Númenor & Against the Shadow) · 16
- [ ] **Q-encounter_at_amon_din** Encounter at Amon Dîn (Heirs of Númenor & Against the Shadow) · 43
- [ ] **Q-assault_on_osgiliath** Assault on Osgiliath (Heirs of Númenor & Against the Shadow) · 48
- [ ] **Q-the_blood_of_gondor** The Blood of Gondor (Heirs of Númenor & Against the Shadow) · 42
- [ ] **Q-the_morgul_vale** The Morgul Vale (Heirs of Númenor & Against the Shadow) · 26
- [ ] **Q-fords_of_isen** Fords of Isen (The Voice of Isengard & The Ring-maker) · 38
- [ ] **Q-to_catch_an_orc** To Catch an Orc (The Voice of Isengard & The Ring-maker) · 42
- [ ] **Q-into_fangorn** Into Fangorn (The Voice of Isengard & The Ring-maker) · 43
- [ ] **Q-the_dunland_trap** The Dunland Trap (The Voice of Isengard & The Ring-maker) · 42
- [ ] **Q-the_three_trials** The Three Trials (The Voice of Isengard & The Ring-maker) · 50
- [ ] **Q-trouble_in_tharbad** Trouble in Tharbad (The Voice of Isengard & The Ring-maker) · 43
- [ ] **Q-the_ninineilph** The Nîn-in-Eilph (The Voice of Isengard & The Ring-maker) · 65
- [ ] **Q-celebrimbors_secret** Celebrimbor's Secret (The Voice of Isengard & The Ring-maker) · 51
- [ ] **Q-the_antlered_crown** The Antlered Crown (The Voice of Isengard & The Ring-maker) · 44
- [ ] **Q-intruders_in_chetwood** Intruders in Chetwood (The Lost Realm & Angmar Awakened) · 47
- [ ] **Q-the_weather_hills** The Weather Hills (The Lost Realm & Angmar Awakened) · 47
- [ ] **Q-deadmens_dike** Deadmen's Dike (The Lost Realm & Angmar Awakened) · 49
- [ ] **Q-the_wastes_of_eriador** The Wastes of Eriador (The Lost Realm & Angmar Awakened) · 41
- [ ] **Q-escape_from_mount_gram** Escape from Mount Gram (The Lost Realm & Angmar Awakened) · 46
- [ ] **Q-across_the_ettenmoors** Across the Ettenmoors (The Lost Realm & Angmar Awakened) · 39
- [ ] **Q-the_treachery_of_rhudaur** The Treachery of Rhudaur (The Lost Realm & Angmar Awakened) · 50
- [ ] **Q-the_battle_of_carn_dum** The Battle of Carn Dûm (The Lost Realm & Angmar Awakened) · 46
- [ ] **Q-the_dread_realm** The Dread Realm (The Lost Realm & Angmar Awakened) · 50
- [ ] **Q-voyage_across_belegaer** Voyage Across Belegaer (The Grey Havens & Dream-chaser) · 61
- [ ] **Q-the_fate_of_numenor** The Fate of Númenor (The Grey Havens & Dream-chaser) · 83
- [ ] **Q-raid_on_the_grey_havens** Raid on the Grey Havens (The Grey Havens & Dream-chaser) · 55
- [ ] **Q-flight_of_the_stormcaller** Flight of the Stormcaller (The Grey Havens & Dream-chaser) · 60
- [ ] **Q-the_thing_in_the_depths** The Thing in the Depths (The Grey Havens & Dream-chaser) · 41
- [ ] **Q-temple_of_the_deceived** Temple of the Deceived (The Grey Havens & Dream-chaser) · 52
- [ ] **Q-the_drowned_ruins** The Drowned Ruins (The Grey Havens & Dream-chaser) · 73
- [ ] **Q-a_storm_on_cobas_haven** A Storm on Cobas Haven (The Grey Havens & Dream-chaser) · 60
- [ ] **Q-the_city_of_corsairs** The City of Corsairs (The Grey Havens & Dream-chaser) · 58
- [ ] **Q-escape_from_umbar** Escape from Umbar (The Sands of Harad & The Haradrim) · 28
- [ ] **Q-desert_crossing** Desert Crossing (The Sands of Harad & The Haradrim) · 42
- [ ] **Q-the_long_arm_of_mordor** The Long Arm of Mordor (The Sands of Harad & The Haradrim) · 44
- [ ] **Q-the_mumakil** The Mûmakil (The Sands of Harad & The Haradrim) · 28
- [ ] **Q-race_across_harad** Race Across Harad (The Sands of Harad & The Haradrim) · 48
- [ ] **Q-beneath_the_sands** Beneath the Sands (The Sands of Harad & The Haradrim) · 33
- [ ] **Q-the_black_serpent** The Black Serpent (The Sands of Harad & The Haradrim) · 24
- [ ] **Q-the_dungeons_of_cirith_gurat** The Dungeons of Cirith Gurat (The Sands of Harad & The Haradrim) · 42
- [ ] **Q-the_crossings_of_poros** The Crossings of Poros (The Sands of Harad & The Haradrim) · 43
- [ ] **Q-journey_up_the_anduin** Journey Up the Anduin (The Wilds of Rhovanion & Ered Mithrin) · 36
- [ ] **Q-lost_in_mirkwood** Lost in Mirkwood (The Wilds of Rhovanion & Ered Mithrin) · 60
- [ ] **Q-the_kings_quest** The King's Quest (The Wilds of Rhovanion & Ered Mithrin) · 57
- [ ] **Q-the_withered_heath** The Withered Heath (The Wilds of Rhovanion & Ered Mithrin) · 42
- [ ] **Q-roam_across_rhovanion** Roam Across Rhovanion (The Wilds of Rhovanion & Ered Mithrin) · 53
- [ ] **Q-fire_in_the_night** Fire in the Night (The Wilds of Rhovanion & Ered Mithrin) · 31
- [ ] **Q-the_ghost_of_framsburg** The Ghost of Framsburg (The Wilds of Rhovanion & Ered Mithrin) · 29
- [ ] **Q-mount_gundabad** Mount Gundabad (The Wilds of Rhovanion & Ered Mithrin) · 65
- [ ] **Q-the_fate_of_wilderland** The Fate of Wilderland (The Wilds of Rhovanion & Ered Mithrin) · 26
- [ ] **Q-the_river_running** The River Running (A Shadow in the East & The Vengeance of Mordor) · 33
- [ ] **Q-danger_in_dorwinian** Danger in Dorwinian (A Shadow in the East & The Vengeance of Mordor) · 41
- [ ] **Q-temple_of_doom** Temple of Doom (A Shadow in the East & The Vengeance of Mordor) · 45
- [ ] **Q-wrath_and_ruin** Wrath and Ruin (A Shadow in the East & The Vengeance of Mordor) · 24
- [ ] **Q-the_city_of_ulfast** The City of Ulfast (A Shadow in the East & The Vengeance of Mordor) · 26
- [ ] **Q-challenge_of_the_wainriders** Challenge of the Wainriders (A Shadow in the East & The Vengeance of Mordor) · 43
- [ ] **Q-under_the_ash_mountains** Under the Ash Mountains (A Shadow in the East & The Vengeance of Mordor) · 27
- [ ] **Q-the_land_of_sorrow** The Land of Sorrow (A Shadow in the East & The Vengeance of Mordor) · 28
- [ ] **Q-the_fortress_of_nurn** The Fortress of Nurn (A Shadow in the East & The Vengeance of Mordor) · 34
- [ ] **Q-the_oath** The Oath (Two-Player Limited Edition Starter) · 18
- [ ] **Q-the_caves_of_nibindum** The Caves of Nibin-Dûm (Two-Player Limited Edition Starter) · 26
- [ ] **Q-the_oath_2** The Oath (The Dark of Mirkwood) · 4
- [ ] **Q-the_caves_of_nibindum_2** The Caves of Nibin-Dûm (The Dark of Mirkwood) · 2
- [ ] **Q-the_massing_at_osgiliath** The Massing at Osgiliath (Print on Demand) · 24
- [ ] **Q-the_battle_of_laketown** The Battle of Lake-town (Print on Demand) · 34
- [ ] **Q-the_stone_of_erech** The Stone of Erech (Print on Demand) · 46
- [ ] **Q-the_old_forest** The Old Forest (Print on Demand) · 41
- [ ] **Q-fog_on_the_barrowdowns** Fog on the Barrow-downs (Print on Demand) · 43
- [ ] **Q-the_ruins_of_belegost** The Ruins of Belegost (Print on Demand) · 58
- [ ] **Q-murder_at_the_prancing_pony** Murder at the Prancing Pony (Print on Demand) · 29
- [ ] **Q-standard_the_siege_of_annuminas** Standard The Siege of Annúminas (Print on Demand) · 41
- [ ] **Q-epic_the_siege_of_annuminas** Epic The Siege of Annúminas (Print on Demand) · 36
- [ ] **Q-attack_on_dol_guldur** Attack on Dol Guldur (Print on Demand) · 76
- [ ] **Q-the_wizards_quest** The Wizard's Quest (Print on Demand) · 94
- [ ] **Q-the_woodland_realm** The Woodland Realm (Print on Demand) · 70
- [ ] **Q-the_mines_of_moria** The Mines of Moria (Print on Demand) · 67
- [ ] **Q-escape_from_khazaddum** Escape from Khazad-dûm (Print on Demand) · 70
- [ ] **Q-the_hunt_for_the_dreadnaught** The Hunt for the Dreadnaught (Print on Demand) · 68
- [ ] **Q-alep_ambush_at_erelas** Ambush at Erelas (ALeP - Children of Eorl & Oaths of the Rohirrim) · 45
- [ ] **Q-alep_the_battle_for_the_beacon** The Battle for the Beacon (ALeP - Children of Eorl & Oaths of the Rohirrim) · 50
- [ ] **Q-alep_the_horse_lords_ire** The Horse Lord’s Ire (ALeP - Children of Eorl & Oaths of the Rohirrim) · 48
- [ ] **Q-alep_the_aldburg_plot** The Aldburg Plot (ALeP - Children of Eorl & Oaths of the Rohirrim) · 55
- [ ] **Q-alep_fire_on_the_eastemnet** Fire on the Eastemnet (ALeP - Children of Eorl & Oaths of the Rohirrim) · 44
- [ ] **Q-alep_the_gap_of_rohan** The Gap of Rohan (ALeP - Children of Eorl & Oaths of the Rohirrim) · 27
- [ ] **Q-alep_the_glittering_caves** The Glittering Caves (ALeP - Children of Eorl & Oaths of the Rohirrim) · 54
- [ ] **Q-alep_mustering_of_the_rohirrim** Mustering of the Rohirrim (ALeP - Children of Eorl & Oaths of the Rohirrim) · 60
- [ ] **Q-alep_blood_in_the_isen** Blood in the Isen (ALeP - Children of Eorl & Oaths of the Rohirrim) · 36
- [ ] **Q-alep_the_scouring_of_the_shire** The Scouring of the Shire (ALeP - Print on Demand) · 82
- [ ] **Q-alep_the_nine_are_abroad** The Nine are Abroad (ALeP - Print on Demand) · 130
- [ ] **Q-alep_the_siege_of_erebor** The Siege of Erebor (ALeP - Print on Demand) · 76
- [ ] **Q-alep_the_hobbit** The Hobbit (ALeP - Print on Demand) · 123
- [ ] **Q-alep_the_mirror_of_galadriel** The Mirror of Galadriel (ALeP - Print on Demand) · 74
- [ ] **Q-alep_pies_for_the_party** Pies for the Party (ALeP - The Shire's Reckoning & Fell Summer) · 48
- [ ] **Q-alep_sundown_on_the_shire** Sundown on the Shire (ALeP - The Shire's Reckoning & Fell Summer) · 69
- [ ] **Q-alep_secrets_of_the_old_forest** Secrets of the Old Forest (ALeP - The Shire's Reckoning & Fell Summer) · 41
- [ ] **Q-alep_strange_news_in_bree** Strange News in Bree (ALeP - The Shire's Reckoning & Fell Summer) · 58
- [ ] **Q-alep_fangs_in_the_dark** Fangs in the Dark (ALeP - The Shire's Reckoning & Fell Summer) · 43
- [ ] **Q-alep_the_brandywine_pursuit** The Brandywine Pursuit (ALeP - The Shire's Reckoning & Fell Summer) · 65

## 8. Contracts and campaign cards (0/28)

The game has no contracts or campaign mode yet: the first job of each kind includes building that.

- [ ] **C-contracts-1** Contracts: A Perilous Voyage, At the End of All Things, Beyond the Original Bargain, Bond of Friendship · 37
- [ ] **C-contracts-2** Contracts: Bond of Friendship, Council of the Wise, Fellowship, Forth, The Three Hunters! · 31
- [ ] **C-contracts-3** Contracts: Four is Company, Into the West, Messenger of the King · 45
- [ ] **C-contracts-4** Contracts: Messenger of the King 6, The Burglar's Turn, The Gifts of Galadriel, The Grey Wanderer · 46
- [ ] **C-contracts-5** Contracts: The Last Alliance, The Riddle-game · 44
- [ ] **C-contracts-6** Contracts: Thorin’s Company, Three is Company, Two is Company · 26
- [ ] **C-alep_the_hobbit** Campaign cards, boons and burdens: ALeP - The Hobbit · 30
- [ ] **C-alep_the_mirror_of_galadriel** Campaign cards, boons and burdens: ALeP - The Mirror of Galadriel · 24
- [ ] **C-alep_the_mirror_of_galadriel_2** Campaign cards, boons and burdens: ALeP - The Mirror of Galadriel 2 · 16
- [ ] **C-alep_the_scouring_of_the_shire** Campaign cards, boons and burdens: ALeP - The Scouring of the Shire · 6
- [ ] **C-angmar_awakened_campaign_expansion** Campaign cards, boons and burdens: Angmar Awakened Campaign Expansion · 92
- [ ] **C-attack_on_dol_guldur** Campaign cards, boons and burdens: Attack on Dol Guldur · 15
- [ ] **C-dark_of_mirkwood** Campaign cards, boons and burdens: Dark of Mirkwood · 34
- [ ] **C-dreamchaser_campaign_expansion** Campaign cards, boons and burdens: Dream-chaser Campaign Expansion · 296
- [ ] **C-ered_mithrin_campaign_expansion** Campaign cards, boons and burdens: Ered Mithrin Campaign Expansion · 158
- [ ] **C-fog_on_the_barrowdowns** Campaign cards, boons and burdens: Fog on the Barrow-downs · 7
- [ ] **C-revised_core_set** Campaign cards, boons and burdens: Revised Core Set · 41
- [ ] **C-the_black_riders** Campaign cards, boons and burdens: The Black Riders · 51
- [ ] **C-the_flame_of_the_west** Campaign cards, boons and burdens: The Flame of the West · 25
- [ ] **C-the_hobbit_on_the_doorstep** Campaign cards, boons and burdens: The Hobbit - On the Doorstep · 20
- [ ] **C-the_hobbit_over_hill_and_under_hill** Campaign cards, boons and burdens: The Hobbit - Over Hill and Under Hill · 12
- [ ] **C-the_hunt_for_the_dreadnaught** Campaign cards, boons and burdens: The Hunt for the Dreadnaught · 11
- [ ] **C-the_land_of_shadow** Campaign cards, boons and burdens: The Land of Shadow · 15
- [ ] **C-the_mountain_of_fire** Campaign cards, boons and burdens: The Mountain of Fire · 26
- [ ] **C-the_old_forest** Campaign cards, boons and burdens: The Old Forest · 3
- [ ] **C-the_road_darkens** Campaign cards, boons and burdens: The Road Darkens · 57
- [ ] **C-the_siege_of_annuminas** Campaign cards, boons and burdens: The Siege of Annuminas · 8
- [ ] **C-the_treason_of_saruman** Campaign cards, boons and burdens: The Treason of Saruman · 48

## 9. Everything else (0/26)

Cards that no quest in the game uses, by the box they came in.

- [ ] **M-a_shadow_in_the_east** A Shadow in the East · 12
- [ ] **M-alep_backup** ALeP - Backup · 3
- [ ] **M-alep_errata_pack** ALeP - Errata Pack · 5
- [ ] **M-alep_escape_from_umbar_nightmare** ALeP - Escape from Umbar Nightmare · 16
- [ ] **M-alep_fangs_in_the_dark** ALeP - Fangs in the Dark · 8
- [ ] **M-alep_fellowship_precon** ALeP - Fellowship Precon · 10
- [ ] **M-alep_flight_to_michel_delving** ALeP - Flight to Michel Delving · 67
- [ ] **M-alep_mount_doom_nightmare** ALeP - Mount Doom Nightmare · 13
- [ ] **M-alep_mustering_of_the_rohirrim** ALeP - Mustering of the Rohirrim · 5
- [ ] **M-alep_strange_news_in_bree** ALeP - Strange News in Bree · 2
- [ ] **M-alep_the_brandywine_pursuit** ALeP - The Brandywine Pursuit · 1
- [ ] **M-alep_the_mathom_house** ALeP - The Mathom House · 56
- [ ] **M-alep_the_mirror_of_galadriel** ALeP - The Mirror of Galadriel · 47
- [ ] **M-alep_the_mirror_of_galadriel_2** ALeP - The Mirror of Galadriel 2 · 58
- [ ] **M-alep_the_shires_reckoning** ALeP - The Shire’s Reckoning · 7
- [ ] **M-alep_the_siege_of_gondor_nightmare** ALeP - The Siege of Gondor Nightmare · 21
- [ ] **M-alep_the_withered_heath_nightmare** ALeP - The Withered Heath Nightmare · 34
- [ ] **M-angmar_awakened_campaign_expansion** Angmar Awakened Campaign Expansion · 9
- [ ] **M-dreamchaser_campaign_expansion** Dream-chaser Campaign Expansion · 31
- [ ] **M-escape_from_khazaddum** Escape from Khazad-dum · only needs the shared rules
- [ ] **M-roam_across_rhovanion** Roam Across Rhovanion · 2
- [ ] **M-the_crossings_of_poros** The Crossings of Poros · 1
- [ ] **M-the_lost_realm** The Lost Realm · 2
- [ ] **M-the_mountain_of_fire** The Mountain of Fire · 7
- [ ] **M-the_treachery_of_rhudaur** The Treachery of Rhudaur · 8
- [ ] **M-wrath_and_ruin** Wrath and Ruin · 4
