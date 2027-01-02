// The card-automation checklist (CARD-TODO.md), same idea as Card Champions. It measures the cards itself with the
// engine's own reader, so ticks and counts stay honest.
//   npm run todo                  → the next job(s): just the cards and lines to fix (~25 at a time)
//   npm run todo -- R3            → one job by its number (add --all for every line)
//   npm run todo -- done [R3 F4 …] → recount, cross off finished jobs, rewrite CARD-TODO.md
// Card jobs cross themselves off when nothing is left. Rule jobs (R…) are ticked by naming them after `done`;
// whatever the checker still finds for a ticked rule moves to the card jobs, so nothing gets lost.
// Teach the checker what the engine now does: triggers come from src/engine/triggers.ts, canHappen() says which cards can do them, LIVE_KEYWORDS and LIVE_TEXT for the rest.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { BOXES, CARDS, DECKS, STARTERS, type CardDef, type Side } from '../src/data/data'
import { parseEffect } from '../src/engine/dsl'
import { readAttach, readConstant, readPlayIf } from '../src/engine/constants'
import { readCost } from '../src/engine/costs'
import { DECKED, MILLED, setupLeft } from '../src/engine/engine'
import { definesX } from '../src/engine/rules'
import { triggersOf, type Trig } from '../src/engine/triggers'
import { abilities, keywordsIn, plain, sentences, type Ability } from '../src/engine/text'

const FILE = new URL('../CARD-TODO.md', import.meta.url)

/** Cards that are finished although the checker can't tell (special code in the engine, or truly a by-hand card): card id → why. */
const HANDLED: Record<string, string> = {
	'51223bd0-ffd1-11df-a976-1801204c9057': 'Late Adventurer: eventAbility() joins cost and effect, spe late',
	'5205f00e-c538-4b5e-976c-5db99d33bc4e': "Na'asiyah: her Action is asked when she is declared as attacker or defender",
	'28296152-f2b0-4ccc-9be9-423d08aa174f': 'Saruman: payers() (icons), raiseThreat() (reduce to 1), the doomed-played trigger',
	'2b75792d-5873-4fc6-9272-d20dd517d36b': 'Brand son of Bain: the bare-attachment played trigger',
	'51223bd0-ffd1-11df-a976-0801204c9003': 'Brand son of Bain: the engaged-with-another-player trigger, readyOf',
	'7d5f1011-3c36-4454-9efb-bf09553011d9': 'Bard son of Brand: payers() (icons), recover',
	'a8709b3e-8ea0-45bd-9ccd-b48797c7012b': 'Grimbeorn the Old: quickStrike after the attack he defended',
	'e2cf87be-ccdc-48e9-8127-57bee67d4a0c': "Bard the Bowman: the 'playerHit' step",
	'e94cf08b-30d1-433c-92ae-c5de5a049638': 'Radagast: payers() (icons)',
	'3e055edf-4540-4cf1-94ce-afbf5fc28f82': 'Gandalf: topCard() / takeTop() in engine.ts, shown beside the hand',
	'51223bd0-ffd1-11df-a976-1801204c9045': 'Great Cavern Room: forcedTravel() in engine.ts makes it the only travel choice once the condition holds',
	'00008179-c6a7-46d0-be2f-b4b3b748afc2': 'Searching the Woods: splitUp() / takeFirst() / reveal() in engine.ts',
	'f4e81861-8cf6-41e7-b347-af7879fa8b06': 'Guard the Hobbits: splitUp() / takeFirst() / reveal() in engine.ts',
	'7dbe33ca-5c8f-411a-ae21-d4b8ceb46f00': 'The Seat of Amon Hen: splitUp() / takeFirst() / reveal() in engine.ts',
	'8f133b99-75d7-43b8-acec-3e298724134a': 'Orc Hunting: splitUp() / takeFirst() / reveal() in engine.ts',
	'c10ac747-573f-46c7-a228-8b6d1cd8875a': 'The Ring-bearer Sets Out: splitUp() / takeFirst() / reveal() in engine.ts',
	'bf56e98f-1aa5-4e79-a116-d99bf2408e07': 'Fire-filled Trench: the cancel step in engine.ts',
	'51223bd0-ffd1-11df-a976-0801206c9016': 'Mirkwood Runner: playerHit in engine.ts (the rest of its box is a quotation)',
	'0ff72c0f-a6d6-48d3-8781-1988a7e3ba11': 'Elfhelm: an Action used from your hand (cantHandAct() / handAction() in engine.ts)',
	'14484ab5-ed04-4091-b7fc-b3d01c59a93b': 'Elfhelm: an Action used from your hand (cantHandAct() / handAction() in engine.ts)',
	'51223bd0-ffd1-11df-a976-0801205c9005': 'Elfhelm: an Action used from your hand (cantHandAct() / handAction() in engine.ts)',
	'314eaf40-1554-4c1a-b643-1f4353e25633': 'Emery: an Action used from your hand (HAND_ACTS in engine.ts)',
	'9c42d496-267e-4822-8df4-6fcc7ae4c2d1': 'Elven Jeweler: an Action used from your hand (HAND_ACTS in engine.ts)',
	'b1193e7c-538f-4cd4-9926-bb2c814da9b5': 'Bofur: an Action used from your hand (HAND_ACTS in engine.ts)',
	'c00bdeff-c186-4d83-bf24-2142fdd39b19': 'Bofur: an Action used from your hand (HAND_ACTS in engine.ts)',
	'8948aa81-f7fb-4979-9add-555598df529a': 'Seat of Seeing: no burden cards outside campaign mode',
}

// ───────── game features Kris asked for: they come before the cards and are ticked by name (`done F4`) ─────────
const FEATURES: { id: string; title: string; hint: string[] }[] = [
	{ id: 'F1', title: 'Play two-handed (one person, two decks)', hint: [] },
	{ id: 'F2', title: 'Bring in decks from RingsDB: paste a link, browse new decks, or upload a deck file', hint: [] },
	{ id: 'F3', title: 'The Fellowship of the Ring, The Two Towers, The Return of the King (6 quests each) and The Hobbit (6) can all be picked and played', hint: [] },
	{ id: 'F4', title: 'Deck builder: make and change your own decks', hint: [
		'Like the Arkham game\'s builder (kbiben29-hue/Arklcg-: src/ui/Builder.tsx, src/data/decks.ts): pick 1-3 heroes, then filter by sphere, type, cost and box; your deck shown as cards; save, rename, copy and edit (imported decks too).',
		'Rules check: 50+ cards, 3 copies at most or the card\'s own limit, different heroes, and a warning for cards your heroes\' spheres can\'t pay for.',
		'The pool must have the player cards of the Saga boxes (The Black Riders, The Road Darkens, The Treason of Saruman, The Land of Shadow, The Flame of the West, The Mountain of Fire) and both Hobbit boxes, the Fellowship and Baggins heroes included. Test that.',
		'Opens from "Choose a deck" for either hand of a two-handed game. Tap the cards themselves, no text buttons; clear of the notch.',
	] },
	{ id: 'F5', title: 'Deck builder: build a deck for you, for the quest you\'re playing', hint: [
		'Like Arkham Deck Helper (kbiben29-hue/arkham-deck-helper: js/build.js, builder-ui.js, campaign.js): tick the boxes you own once (remembered), pick the quest and a hero or a play style, then auto-build or be walked through it card by card.',
		'Reads that quest\'s encounter cards to see what it throws at you (threat, enemies, locations, treacheries) and offers a few different decks, not only the popular cards.',
		'Two-handed: can build two decks that work together, with no hero in both. Must cover all 18 Saga quests and the 6 Hobbit quests. Needs F4.',
	] },
]

// ───────── shared rules: one engine change covers many cards ─────────
// `on`: the kind of problem; `re`: which texts belong to the job (first match wins, in this order).
type Kind = 'trigger' | 'event' | 'cost' | 'keyword' | 'constant' | 'nightmare'
interface Rule { id: string; on: Kind; re: RegExp; title: string; hint: string }
const RULES: Omit<Rule, 'id'>[] = [
	{ on: 'trigger', re: /\bat the (beginning|start|end) of|\b(phase|round|step) (begins|ends)/i, title: 'Start / end of phases, steps and rounds', hint: 'no such event yet: add one to Ev, fire it from setPhase() / sysJob(), match it in timingMatches()' },
	{ on: 'trigger', re: /\btime counter|(this |the )?stage\b|current quest|this quest|quest card|advance/i, title: 'Quest stages defeated or advanced, and time counters', hint: 'fire from defeatStage() / flipQuest(); the Time X keyword does nothing yet' },
	{ on: 'trigger', re: /explored|becomes the active|active location|travel|progress/i, title: 'Locations: explored, travelled to, becoming active', hint: 'settle() and the travel intent. Known bug: "leaves play as an explored location" never matches, because the card is already removed when fire() compares its uid' },
	{ on: 'trigger', re: /quest(s|ing)? (un)?successfully|commit|\bquest/i, title: 'Committing to and resolving the quest', hint: '"after questing (un)successfully", "after you commit characters": the commit event only knows "X commits to a quest"' },
	{ on: 'trigger', re: /destroy|defeat|leaves? play|takes? .*damage|damage/i, title: 'Destroyed, leaving play, damaged', hint: 'checkDeaths() fires for enemies only; characters never fire, nor does removeInst() ("leaves play") or dealDamage()' },
	{ on: 'trigger', re: /attack|defend|shadow/i, title: 'Attacking, defending and shadow cards', hint: 'the attacks event covers enemies only: characters declared as attacker / defender and dealShadow() need their own' },
	{ on: 'trigger', re: /engage/i, title: 'Engaging enemies', hint: 'engage(): "after an enemy engages you", "after you engage an enemy", optional engagement' },
	{ on: 'trigger', re: /\bplay|enters?|put into|joins?|drawn?|draws|discard|reveal|staging|added? to|resource|spend|gains? control|attach|search|shuffle/i, title: 'Cards played, entering play, drawn, discarded, revealed, resources', hint: 'the played event is never fired; encounter cards entering play never fire enter; draw() and reveal() fire nothing' },
	{ on: 'trigger', re: /./, title: 'Readied, exhausted, healed, threat raised, cards flipped…', hint: 'the remaining triggers, and Forced effects written as "If…"' },
	{ on: 'event', re: /./, title: 'Response events are offered from your hand', hint: 'fire() only looks at cards in play; offer the event card itself as the choice (Kris: show the card, no text buttons). "Cancel" events need a moment before the effect resolves' },
	{ on: 'cost', re: /./, title: 'Costs that are not charged', hint: 'readCost() in src/engine/costs.ts; canPay() and the payment steps in engine.ts' },
	{ on: 'constant', re: /^(?:\([^)]*\) ?)?[A-Z][\w' ]{2,25}:/, title: 'Abilities the reader misses because of how they are printed', hint: 'MARK in text.ts: Resolution, When Sacked, Last Gasp, misspelled headings…' },
	{ on: 'keyword', re: /^(restricted|immune|secrecy|doomed x|archery x|peril|ambush|devoted|permanent|encounter)/i, title: 'Keywords: Restricted, Immune, Secrecy, Peril, Doomed X and others', hint: 'attachTargetOk(), matches(), costOf(), reveal(). keywordsIn() also misses a keyword that comes after "Attach to…"' },
	{ on: 'keyword', re: /^(battle|siege|toughness|regenerate|hide|time|hinder|assault|prowl)/i, title: 'Keywords: Battle, Siege, Toughness, Time and others', hint: 'questTotals() always counts willpower; dealDamage() ignores Toughness' },
	{ on: 'keyword', re: /^guarded/i, title: 'Keyword: Guarded', hint: 'attach the next encounter card to the objective; claim it once it is free' },
	{ on: 'constant', re: /^(you (can|may) )?(attach|play)\b|^limit|^max|^if unattached|play only|can be played|cannot have .*attachments/i, title: 'Who may play it, where it attaches, and how many', hint: 'attachTargetOk() and cantPlay(): spheres, named cards, "Play only if…", "Cannot have attachments"' },
	{ on: 'constant', re: /(?<!engagement )\bcosts?\b|resource icon|resources? (from|to pay)|\bsphere|matching resource/i, title: 'Cheaper cards and resource icons', hint: 'costOf(), payers(), canAfford(), pay()' },
	{ on: 'constant', re: /(gets?|gains?|has|have) (an additional )?[+\-−–]\s?(\d|X)|\bX is\b|\[(threat|willpower|attack|defense)\] (is|equal)|hit points?|engagement cost/i, title: 'Stat bonuses that are always on', hint: 'stat(): "each Dwarf you control gets…", "while…", "for each…", "X is…"; it only reads attachments ("gets", not "gains")' },
	{ on: 'constant', re: /\bgains?\b|\bloses?\b(?! the game)|\bhas (the|sentinel|ranged)/i, title: 'Keywords, traits and text gained', hint: 'keywords() and traitsOf(); "While in the staging area, it gains: …" needs abilities() to include the quoted text' },
	{ on: 'constant', re: /(win|wins|won|lose|loses) (the|this) game|defeat this stage|eliminated|advance/i, title: 'Winning, losing and what blocks a stage', hint: 'stageBlocked(), defeatStage(), endGame()' },
	{ on: 'constant', re: /cannot|can't|can only|may not|must\b|does not|do not|is not|are not/i, title: '"Cannot" and "must" rules', hint: 'cannot travel / attack / defend / ready / be healed, must travel…: one check per action, used by the prompts too' },
	{ on: 'constant', re: /instead|ignore|considered|counts? as|treat|as if|enters? play|\bmay\b|reduce|additional/i, title: '"Instead", "counts as", "enters play exhausted" and extra permissions', hint: 'replacement effects; addInst() for how a card enters play' },
	{ on: 'nightmare', re: /./, title: 'Nightmare cards take effect', hint: 'newGame() leaves the Nightmare card on side A in the staging area: flip it, keep it beside the quest and read its side B like a quest card' },
].map((r) => r as Omit<Rule, 'id'>)
const R: Rule[] = RULES.map((r, i) => ({ ...r, id: `R${i + 1}` }))

// ───────── what the engine already does ─────────
const LIVE_KEYWORDS = /^(hide \d+|surge|time \d+|sentinel|ranged|doomed (\d+|x)|archery (\d+|x)|indestructible|unique|restricted|immune to player card effects|secrecy \d+|peril|devoted|permanent|encounter|ambush|battle|siege|defense|toughness (\d+|x)|regenerate \d+|guarded.*|mire \d+|phantom|assault|dire)$/i
/** Constant text that already works (on player attachments / quests / anything). */
const LIVE_TEXT: [RegExp, (c: CardDef, s: Side) => boolean][] = [
	// Silver Lamp: lamplit(); Warden of Arnor: reveal()
	[/shadow cards dealt to enemies engaged with you are dealt face up/i, (c) => c.name === 'Silver Lamp'],
	[/place 1 progress on the first location revealed by the encounter deck/i, (c) => c.name === 'Warden of Arnor'],
	// Snowmane: slots()
	[/^if attached hero is theoden, .+ loses the restricted keyword\.?$/i, () => true],
	// Herugrim: cheaperOn()
	[/^reduce the cost to play .+ on .+ by 1\.?$/i, (c) => c.name === 'Herugrim'],
	// Prince Imrahil (ally): risen() in engine.ts
	[/^while there is a hero in your discard pile, .+ loses the ally card type and gains the hero card type\.?$/i, () => true],
	// Raiment of War: slots(); Rivendell Bow: stat(); Outmatched: engage()
	[/counts as 2 restricted attachments\.?$/i, () => true],
	[/^if attached character has the printed ranged keyword, it gets \+1 \[attack\] during a ranged attack\.?$/i, () => true],
	[/^if unattached, attach to the next eligible enemy that engages you\.?$/i, () => true],
	// Gildor's Counsel, Expecting Mischief: cantPlay()
	[/^play during the quest phase, before (characters are committed to the quest|the staging step)\.?$/i, (c) => /^(Gildor.s Counsel|Expecting Mischief)$/.test(c.name)],
	// Dawn Take You All: cantPlay()
	[/^play after shadow cards have been dealt, before any attacks have resolved\.?$/i, () => true],
	// Tireless Hunters: cantPlay(); Skyward Volley: eventAbility()
	[/^play only before the resolving enemy attacks step\.?$/i, () => true],
	[/^as an additional cost to play .+?, exhaust a ranged character you control\.?$/i, () => true],
	// Descendants of Kings: eventAbility()
	[/^ready up to x d[uú]nedain characters you control\.$/i, () => true],
	// Redwater Sentry: cheaperOn()
	[/^reduce the cost to play \w+ attachments on .+ by \d+\.?$/i, () => true],
	// Aragorn (Blood in the Isen): hasIcon()
	[/^(aragorn|~|this) gains a resource icon matching each title attachment attached to (him|aragorn)\.?$/i, () => true],
	// Riders of Rohan: stat() (War Axe, Spear of the Mark), payers() (The Muster of Rohan)
	[/gets? \+1 \[attack\] for each attachment it has with the restricted keyword/i, () => true],
	[/\(\+2 \[attack\] instead if attacking an enemy in the staging area\)/i, () => true],
	[/^while paying for .+, each \w+ hero you control is considered to have an? \[\w+\] icon\.?$/i, () => true],
	// Hirluin the Fair: payers()
	// Folco Boffin, Mirlonde: threatDiscount(); Kahliel: payers(); Halbarad: the encounter phase; Galdor: the 'keep' intent
	// Rossiel: stat(); Na'asiyah, Tom Cotton: payers()
	[/^If the (active location|attacking enemy) shares a Trait with an? (location|enemy) in the victory display, /i, () => true],
	[/^Resources in .+ resource pool cannot be used to pay for allies\.?$/i, () => true],
	[/the first Hobbit ally you play each round does not require a resource match/i, () => true],
	[/gets -1 threat cost for each \w+ hero you control|with a printed \[\w+\] resource icon gets -1 threat cost/i, () => true],
	[/^you may use resources from .+ resource pool to pay for Harad ally/i, () => true],
	[/^you may optionally engage 1 additional enemy during the encounter phase/i, () => true],
	[/instead of taking a mulligan, you may discard any number of cards/i, () => true],
	[/^you may use resources from .+ resource pool to pay for Outlands ally cards of any sphere\.?$/i, () => true],
	// Tactics attachments A-K: stat() (Dagger, Keeping Count), attachTargetOk() (Golden Belt), engage() and questTotals() (Followed)
	[/^attached hero gets \+1 \[attack\] \(\+2 \[attack\] instead if attacking an enemy with an engagement cost higher than your threat\)\.?$/i, () => true],
	[/^attached hero gets \+1 \[attack\] for each resource token on another copy of (Keeping Count|~)/i, () => true],
	[/^attached hero can have 1 additional restricted attachment\.?$/i, () => true],
	[/^play into your play area unattached\.?$/i, () => true],
	[/^while unattached, attach to the next eligible enemy that engages you\.?$/i, () => true],
	[/^while attached enemy is engaged with you, reduce the total \[threat\] in the staging area by X/i, () => true],
	// Glorfindel (Tactics): stat()
	[/^.+ gets \+\d+ \[attack\] while attacking (alone|a unique enemy)\.?$/i, () => true],
	// Elves of Lórien: the commit intent, payers(), stat()
	[/^allies you control do not exhaust to commit to the quest during the round they enter play\.?$/i, () => true],
	[/^you may spend resources from (elrond|~)'s resource pool to pay for/i, () => true],
	[/^attached character gets \+1 \[attack\] \(\+2 \[attack\] instead if attacking an enemy not engaged with you[.)]*$/i, () => true],
	[/no more than X resources may be spent from Bilbo Baggins's resource pool/i, () => true],
	// engine.ts: the undefended prompt, riddlesOff(), the riddle step
	[/^damage from undefended attacks made by .+ must be placed on .+\.?$/i, (_c, s) => s.type === 'Quest'],
	[/^all riddle effects are ignored\.?$/i, (_c, s) => s.type === 'Quest'],
	// Flies and Spiders: refresh (first player), settle() / nextPhase(), shuns(), midnight() in rules.ts
	[/^do not pass the first player token\.?$/i, (_c, s) => s.type === 'Quest'],
	[/^when this stage is complete, do not advance to stage \d+ until the end of the quest phase\.?/i, (_c, s) => s.type === 'Quest'],
	[/^poisoned characters cannot be declared as attackers or defenders against .+$/i, () => true],
	[/treat the text box of each poisoned character as if it were blank/i, () => true],
	// The Lonely Mountain: phaseBody('quest'), settle(), stat() / stacked(), the travel phase, the burgle step, stageBlocked()
	[/^skip the quest phase\.?$/i, (_c, s) => s.type === 'Quest'],
	[/^characters with \d+ \[willpower\] or less cannot defend attacks made by .+$/i, () => true],
	// Flight to the Ford: dealDamage() / loseLife() (An Evil Wound), noShadowHere() (Ettenmoors), cantUse() (campaign-only actions)
	[/^when attached hero would take any amount of damage, reduce the ring-bearer's life an equal amount instead\.?$/i, () => true],
	[/^if the ring-bearer's life reaches zero, the players lose the game\.?$/i, () => true],
	[/^while ~ is the active location, do not deal \S+ enemies a shadow card during the combat phase\.?$/i, () => true],
	[/use this action only if you are playing campaign mode/i, () => true],
	[/^reduce the ring-bearer's life an equal amount instead\.?$/i, (_c, s) => /would take any amount of damage/i.test(s.text ?? '')],
	// The Gates of Moria: twoActive(), lastInLine() / addProgress(), settle(), farEngaged()
	[/^there can be 2 active locations\.?$/i, (_c, s) => s.type === 'Quest'],
	[/^progress must be placed on each other active location before it can be placed here\.?$/i, () => true],
	[/^if there are \d+ damage tokens here, the players lose the game\.?$/i, () => true],
	// Journey in the Dark: phaseBody('quest'), stageBlocked(), trample(), addProgress(), farEngaged() / attackable(), the card tools' `fetch`
	[/^if there are no enemies in the staging area at the beginning of the quest phase, the first player reveals an additional encounter card during the staging step\.?$/i, (_c, s) => s.type === 'Quest'],
	[/^the players cannot advance unless there are X resource tokens on this stage\.?$/i, (_c, s) => s.type === 'Quest'],
	[/^for each point of excess combat damage dealt by .+ remove 1 progress from the current quest\.?$/i, () => true],
	[/^while .+ is in the staging area, progress must be placed on .+ before it can be placed on the current quest\.?$/i, () => true],
	[/^while in the staging area, .+ is considered to be engaged with the first player and only the first player can declare attackers against .+$/i, () => true],
	[/^each hero in each player's discard pile cannot leave the discard pile\.?$/i, (c) => c.type === 'Nightmare'],
	// Core Set: attackable() / loner() (Dúnhere), reveal() (Thalin)
	[/can target enemies in the staging area when he attacks alone\.?$/i, () => true],
	[/^while ~ is committed to a quest, deal \d+ damage to each enemy as it is revealed by the encounter deck\.?$/i, () => true],
	// weakDefender(), attachTargetOk(); objectives the setup attaches
	[/^allies cannot defend against ~\.?$/i, () => true],
	[/^cannot have non-\w+ attachments\.?$/i, () => true],
	[/^attach to (the ring-bearer|bilbo baggins)\.?$/i, (_c, s) => s.type === 'Objective'],
	// Hide tests: the hide step in engine.ts reads these
	[/^while .+ is engaged with a player, that player adds 1 to the hide value for each hide test he makes\.?$/i, () => true],
	[/^while .+ is the active location, reduce each hide x value by 1\.?$/i, () => true],
	[/^while .+ is in the staging area, add 2 to the total \[threat\] of the discarded cards when a player resolves a hide test\.?$/i, () => true],
	[/^while .+ is the active location, characters get \+1 \[willpower\] while committed to hide tests\.?$/i, () => true],
	[/^while .+ is engaged with you, characters you control get -1 \[willpower\] during hide tests\.?$/i, () => true],
	[/^while .+ is in the staging area, add 1 to each hide x value\.?$/i, () => true],
	[/^while .+ is in the staging area, players cannot commit more than 2 characters to a hide test\.?$/i, () => true],
	[/^when a player makes a hide test, add 1 to the total \[threat\] for each ally that player controls\.?$/i, (_c, s) => s.type === 'Quest'],
	// The Battle of Five Armies: farEngaged(), reveal(), settle(), the token step (nightmareTaker)
	[/^while .+ is in the staging area, it is considered to be engaged with the first player\.?$/i, () => true],
	[/^the first \w+ revealed each round gains surge\.?$/i, () => true],
	[/^if there are X progress tokens here, the players lose the game\.?$/i, () => true],
	[/^X depends on the number of players in the game: 1 player: X equals \d+/i, () => true],
	[/^while .+ is the active location, the first treachery card revealed each round gains surge\.?$/i, () => true],
	[/^if the total number of progress on this stage is greater than the total remaining hit points on .+, remove .+ from play\.?$/i, (_c, s) => s.type === 'Quest'],
	[/'s \[threat\] is reduced by half \(round up\)\.?$/i, () => true],
	[/^while at least 1 card is stacked underneath, .+ cannot leave the staging area, and gets -\d+ \[threat\] for each card stacked under it\.?$/i, () => true],
	[/^while making a burgle attempt, the first player may spend 2 \[baggins\] resources to take the revealed card into hand/i, () => true],
	[/^while there is at least 1 card stacked underneath .+, the players cannot advance to stage \d\.?$/i, () => true],
	[/^when answering a riddle, spend 1 \[baggins\] resource to discard an additional player card from the top of your deck\.?$/i, () => true],
	[/^limit \d+ (copies in play|per player|per (hero|character|location|enemy|ally|quest))\.?$/i, (_c, s) => /Attachment|Ally/.test(s.type)],
	[/^limit 1 cop(y|ies) of .+ in play\.?$/i, () => true],
	[/(?:use|spend) resources from (\d|three|two) different heroes/i, () => true],
	[/^(if |when )?(the players (have )?(defeat|defeated) this stage|this stage is defeated),? .*(win|won) the game\.?$/i, (_c, s) => s.type === 'Quest'],
	[/cannot (defeat|advance past) this stage (while|if) [^,]+ (is|are) in play\.?$|cannot defeat this stage unless (they have|there are) \d+ victory points\.?$/i, (_c, s) => s.type === 'Quest'],
	[/must (find and )?defeat [^,]+ to win( this game)?\.?$/i, (_c, s) => s.type === 'Quest'],
	[/proceed to one of the \w+ .* stages,? at random\.?$/i, (_c, s) => s.type === 'Quest'],
	[/^if (this sack card|~) is (removed|discarded), (shuffle it into the sack deck|add it to the staging area)\.?$/i, () => true],
	[/^if ~ is unattached and in the staging area, attach it to an? [^.]+, if able\.?$/i, () => true],
	[/would be destroyed, shuffle it (back )?into the encounter deck instead\.?$/i, (_c, s) => /Enemy/.test(s.type)],
	[/^players cannot advance (from this stage|to stage 3a) unless (both )?(stage )?\d\w? and (stage )?\d\w? are complete\.?$/i, (_c, s) => s.type === 'Quest'],
	[/^progress tokens cannot be added to, or removed from, this quest except by answering riddles\.?$/i, () => true],
	[/^cards in the riddle area are immune/i, () => true],
	[/^players cannot draw cards\.?$/i, (_c, s) => s.type === 'Location'],
]
/** Breaking of the Fellowship: phaseBody(), weakDefender(), stat(), addProgress(), milled(), reveal(), stageBlocked() in engine.ts */
for (const re of [
	/^skip the encounter phase\.?$/i,
	/^while .+ is the active location, skip the combat phase\.?$/i,
	/^allies with fewer printed hit points than ~ cannot defend against ~\.?$/i,
	/^x is the number of players at this stage\.?$/i,
	/^~ gets \+\d+ \[attack\] against characters with \d+ or fewer printed hit points\.?$/i,
	/^if ~ is discarded, reveal it instead\.?$/i,
	/^during the quest phase, reveal 1 additional encounter card for each player in the game\.?$/i,
	/^when this stage is defeated, the players win the game\.?$/i,
	/^while ~ is in play, the players cannot win the game\.?$/i,
	// Helm's Deep: phaseBody('combat' / 'quest'), defeatStage(), sysJob('combat'), questTotals()
	/^skip the quest phase and combat phase\.?$/i,
	/^if this stage is defeated, the players lose the game\.?$/i,
	/^while .+ is the active location, reduce the archery total by 1 for each player in the game\.?$/i,
	/^add 1 to the total \[threat\] in the staging area for each resource token here\.?$/i,
	// The Uruk-hai: Inst.captive (matches(), inForce(), abilitiesOf(), immuneTo(), settle()), shuns()
	/^treat each captive's text box as blank\.?$/i,
	/^captive heroes are in play but are not under any player's control\.?$/i,
	/^if there are no captives in play, the players lose the game\.?$/i,
	/^each captive is immune to player card effects\.?$/i,
	/^allies cannot be declared as attackers or defenders against \w+\.?$/i,
	// The Road to Isengard: farEngaged(), sysJob('combat') / the assign step, stageBlocked()
	/^while orthanc is the active location, saruman is considered to be engaged with the first player\.?$/i,
	/^while .+ is in the staging area, archery damage must be assigned to allies, if able\.?$/i,
	/^while .+ has any hit points remaining, the players cannot win the game\.?$/i,
	/^if frodo's choice is not in play, any time players would place progress on this quest/i,
	// The Passing of the Grey Company: raiseThreat()
	/^each player cannot reduce his threat below his initial threat level\.?$/i,
	// The Battle of the Pelennor Fields: stray() / isBlank() in rules.ts, onQuest(), stageBlocked(), dealDamage(), sysJob('attackDamage'), attackable(), the cancel step
	/^allies in the staging area are treated as if their text box is blank, are immune to player card effects, and are under no player's control\.?$/i,
	/^progress that would be placed on this stage by questing successfully is instead assigned as damage among enemies in play\.?$/i,
	/^the players cannot defeat this stage unless .+ is in play and .+ is in the victory display\.?$/i,
	/^while ~ is the active location, damage that would be placed on minas tirith must be placed here first\.?$/i,
	/^while minas tirith is in play, undefended damage dealt by ~ must be assigned to minas tirith\.?$/i,
	/^only the engaged player can declare attackers against ~\.?$/i,
	// The Tower of Cirith Ungol: dealDamage(), shuns(), canPayTravel(), sysJob('attackDamage' / 'refresh')
	/^cannot take non-combat damage\.?$/i,
	/^allies cannot attack or defend against ~\.?$/i,
	/^the players cannot travel here unless there is at least \d+ progress on stage \d\w?\.?$/i,
	/^cancel the damage and raise the defending player's threat by x instead\. x is the amount of damage just canceled\.?$/i,
	/^you cannot lose control of the first player token\.?$/i,
	// The Black Gate Opens: phaseBody('staging'), eliminate(), questTotals(), isBlank() in rules.ts
	/^during the staging step, the first player does not reveal an encounter card as normal\.?$/i,
	/^instead, he reveals 1 encounter card for each resource on the black gate\.?$/i,
	/^while ~ is the active location, reduce the total \[threat\] in the staging area by X, where X is the total \[threat\] of each engaged enemy\.?$/i,
	/^while ~ is the active location, treat the (?:printed )?text box of each ally as if it were blank \(except for traits\)\.?$/i,
	// Mount Doom: reveal(), fort() / moreEyes(), sysJob('refresh')
	/^the first treachery revealed each quest phase is immune to player card effects and gains surge\.?$/i,
	/^(?:while ~ is in the staging area, )?add \(S+\) to each fortitude test\.?$/i,
	/^put him into play engaged with the first player\. then, choose an encounter card discarded for this test and ignore its \(s\) icons\.?$/i,
	/^players do not raise their threat at the end of the refresh phase\.?$/i,
	// Shelob's Lair: allyFull(), dealDamage(), checkDeaths(), stageBlocked(), nextPhase(), canPayTravel()
	/^each player cannot play, or put into play, more than \d+ ally each round\.?$/i,
	/^while shelob has at least 1 resource on her, she gains: "forced: when shelob is dealt any amount of damage, cancel that damage/i,
	/^the players cannot defeat this stage unless .+ and .+ are in the victory? display\.?$/i,
	/^do not discard unresolved shadow cards from .+ at the end of the combat phase\.?$/i,
	/^while .+ is in the staging area, players cannot travel to locations not named .+$/i,
	// Journey to the Cross-roads: settle(), hushed() / phaseBody(), isBlank() in rules.ts
	/^when .+ is explored, the players win the game\.?$/i,
	/^while .+ is the active location, skip both the encounter phase and combat phase, and ignore the forced effects on stage 1b and the black gate\.?$/i,
	/^while .+ is the active location, each player may optionally engage an additional enemy during the encounter phase\.?$/i,
	/^while .+ is the active location, treat each non-objective attachment's text box as if it were blank\.?$/i,
	// Defenders of Gondor: costOf(), springTraps(), targetsOf() / attackable()
	/^lower the cost to play \w+ and \w+ attachments on .+ by \d+\.?$/i,
	/^play .+ into the staging area unattached\.?$/i,
	/^if unattached, attach .+ to the next eligible enemy that enters the staging area\.?$/i,
	// Woodmen's Path: questPoints()
	/^while attached location is the active location, reduce its quest point value to 1\.?$/i,
	// Explorer's Almanac: almanacs() / onQuest()
	/^progress from questing successfully may be placed on the attached location before it is placed on the current quest\.?$/i,
	/^any character may choose attached enemy as the target of an attack\.?$/i,
	// The Passage of the Marshes: stageBlocked()
	/^the players cannot (advance|defeat this stage) unless the first player controls smeagol( and there are at least \d+ locations in the victory display)?\.?$/i,
	// Knight of the White Tower: funds() in engine.ts
	/resource cost must be paid from a single hero.s resource pool\.?$/i,
	// Knight of Minas Tirith: abilitiesOf() in rules.ts; Eagles of the Misty Mountains: stat()
	/^if each of your heroes has a printed \[\w+\] hero resource icon, .+ gains: "response: after ~/i,
	/gets \+1 \[attack\] and \+1 \[defense\] for each facedown attachment it has\.?$/i,
	// Northern Bowmaster: cantPlay(); Skinbark: alonePast()
	/^you cannot play .+ from your hand unless you are engaged with an enemy\.?$/i,
	// Glorfindel: pileCards() in engine.ts, shown beside the hand
	/^(glorfindel|~) can be played from your discard pile\.?$/i,
	/^while .+ is attacking alone(?: against an orc enemy)?, (?:that|the defending) enemy does not count its \[defense\]\.?$/i,
	// Spirit events A-K: cantPlay() and pileCards() in engine.ts
	/^play only if the main quest has no keywords\.?$/i,
	/^(elven-light|~) can only be played from your discard pile\.?$/i,
	/^play only after the resolving enemy attacks step is complete\.?$/i,
]) LIVE_TEXT.push([re, () => true])

/** Text that needs no code: deck-building rules, reminders, rulebook wording. */
const FINE = /^(limit \d+( cop(y|ies))? (per|of .* per) deck|limit 1 per hero and 1 per deck|\(|unique|setup: |victory \d|you are playing|campaign mode only|[\d\W]*$|do not read|note:|begin with the standard|its effect remains|finally, flip|flip this (setup )?card over)/i

/** Is this trigger ever announced for this card? (All kinds are fired by engine.ts; "self" only for cards that can do it.) */
function canHappen(t: Trig, c: CardDef, s: Side): boolean {
	const self = t.who === 'self'
	const ch = /Hero|Ally/.test(s.type)
	const en = /Enemy/.test(s.type)
	if (self && /^(commit|quested|defender|defended)$/.test(t.k)) return ch
	if (self && /^(explored|active|travel)$/.test(t.k)) return s.type === 'Location'
	if (self && /^(stageDone|stageNew)$/.test(t.k)) return /^(Side )?Quest$/.test(s.type)
	if (self && t.full) return s.type === 'Location'
	if (self && /^(destroyed|damaged|attacks)$/.test(t.k)) return ch || en
	if (self && t.k === 'engaged') return en
	if (self && t.k === 'played') return c.back === 'player' && s.type !== 'Event'
	if (self && t.k === 'revealed') return s.type !== 'Treachery'
	return true
}

// ───────── what is still wrong with a card ─────────
interface Problem { card: CardDef; text: string; rule?: string }
const deepManual = (x: unknown, out: string[] = []): string[] => {
	if (Array.isArray(x)) x.forEach((y) => deepManual(y, out))
	else if (x && typeof x === 'object') {
		const o = x as { s?: string; text?: string }
		if (o.s === 'manual') out.push(o.text ?? '')
		else Object.values(x).forEach((y) => deepManual(y, out))
	}
	return out
}
const ruleFor = (on: Kind, text: string) => R.find((r) => r.on === on && r.re.test(text))?.id
/** Cards that only matter once campaign mode / contracts exist: all their lines are one job, not shared rules. */
const campaign = (c: CardDef) => c.type === 'Campaign' || c.type === 'Treasure' || /Boon|Burden/.test(c.sphere ?? '')
const contract = (c: CardDef) => c.type === 'Contract'
function sideProblems(c: CardDef, s: Side, side: 'A' | 'B'): Problem[] {
	const out: Problem[] = []
	const add = (kind: Kind | null, label: string, t: string) => out.push({ card: c, text: `${label}: ${t}`, rule: kind && !campaign(c) && !contract(c) ? ruleFor(c.type === 'Nightmare' ? 'nightmare' : kind, t) : undefined })
	const quest = /^Quest$/.test(s.type)
	const ctx = { name: s.name, players: 2, player: c.back === 'player', x: definesX(s) }
	const self = (t: string) => t.split(s.name).join('~')
	for (const k of keywordsIn(s.kw, s.text)) if (!LIVE_KEYWORDS.test(k)) add('keyword', 'keyword', k)
	const live = (t: string) => !!readConstant(t, s.name) || (/^attach/i.test(t) && s.type === 'Attachment' && c.back === 'player' && !!readAttach(t)) || (/^(play only|you can only play)/i.test(t) && !!readPlayIf(t)) || LIVE_TEXT.some(([re, ok]) => re.test(self(t).trim()) && ok(c, s))
	const constant = (t: string) => {
		const u = self(t).trim()
		// keywords that come after other text ("Attach to a hero. Restricted.")
		const kw = keywordsIn(undefined, t)
		if (/^(restricted|surge)\.?$/i.test(u)) return
		if (kw.length && plain(t).length < 45) return // counted above
		if (FINE.test(u) || live(t)) return
		add('constant', 'ignored', t)
	}
	abilities(s.text, s.shadow).forEach((a: Ability) => {
		if (a.kind === 'passive') return sentences(a.body).forEach(constant)
		if (a.kind === 'setup') {
			// the prepared scenario lists do the card-placing part
			const left = quest && side === 'A' ? setupLeft(a.body) : c.back === 'player' || contract(c) ? a.body : ''
			if (left) for (const t of deepManual(parseEffect(left, ctx))) add(null, 'setup by hand', t)
			return
		}
		if (live(a.body)) return // special code in the engine follows it
		const body = a.kind === 'travel' ? a.body.replace(/\s*to travel here\.?$/i, '.') : a.body
		for (const t of deepManual(parseEffect(body, { ...ctx, shadow: a.kind === 'shadow' }))) add(null, 'by hand', t)
		if (a.kind === 'response' && s.type === 'Event') {
			if (!DECKED.test(a.timing ?? '') && !triggersOf(a, s.name)) add('event', 'never offered', a.timing ?? a.body)
		}
		else if (a.kind === 'response' || a.kind === 'forced') {
			const fires = DECKED.test(a.timing ?? '') || MILLED.test(a.timing ?? '') || !(quest && side === 'A') && s.type !== 'Event' && !!triggersOf(a, s.name)?.some((t) => canHappen(t, c, s))
			if (!fires) add('trigger', 'never triggers', a.timing ?? a.body)
		}
		if (a.cost && !readCost(a.cost, s.name)) add('cost', 'cost by hand', a.cost)
	})
	return out
}
function problems(c: CardDef): Problem[] {
	if (HANDLED[c.id]) return []
	if (c.type === 'Nightmare') return c.B ? sideProblems(c, c.B, 'B').map((p) => ({ ...p, rule: ruleFor('nightmare', p.text) })) : []
	return [...sideProblems(c, c, 'A'), ...(c.B ? sideProblems(c, c.B, 'B') : [])]
}

// ───────── the jobs ─────────
const old = existsSync(FILE) ? readFileSync(FILE, 'utf8') : ''
const args = process.argv.slice(2)
const finishing = args[0] === 'done'
/** shared rules that are crossed off */
const byName = (id: string) => [...R, ...FEATURES].some((r) => r.id === id.toUpperCase())
const ticked = new Set([...old.matchAll(/^- \[x\] \*\*([RF]\d+)\*\*/gm)].map((m) => m[1]))
if (finishing) for (const id of args.slice(1)) if (byName(id)) ticked.add(id.toUpperCase())
interface Job { id: string; part: string; title: string; hint?: string; list: Problem[]; rule?: boolean; waits: string[] }
/** The same card in two boxes is one job: card id → the first printing. */
const same = new Map<string, CardDef>()
const ALL: CardDef[] = []
/** ALeP is fan-made: its jobs come last (Kris). A card that also has an official printing counts as official. */
const official = new Set<string>()
const fan = (c: CardDef) => !official.has(c.id)
{
	const seen = new Map<string, CardDef>()
	const norm = (s?: Side) => (s ? `${s.name}|${s.type}|${plain(s.text)}|${plain(s.shadow)}|${s.kw ?? ''}` : '')
	for (const c of Object.values(CARDS)) {
		if (c.type === 'Rules' || /placeholder/i.test(c.pack + c.name)) continue
		const k = `${norm(c)}/${norm(c.B)}`
		if (!seen.has(k)) {
			seen.set(k, c)
			ALL.push(c)
		}
		same.set(c.id, seen.get(k)!)
		if (!/^ALeP/i.test(c.pack)) official.add(seen.get(k)!.id)
	}
}
const found = new Map(ALL.map((c) => [c.id, problems(c)]))
const loose = (p: Problem) => !p.rule || ticked.has(p.rule)
const jobs: Job[] = [...FEATURES.map((f) => ({ id: f.id, part: 'F', title: f.title, hint: f.hint.join('\n  - '), list: [], waits: [] }) as Job), ...R.map((r) => ({ id: r.id, part: 'R', title: r.title, hint: r.hint, list: [...found.values()].flat().filter((p) => p.rule === r.id), rule: true, waits: [] }) as Job)]
const used = new Set<string>()
const add = (id: string, part: string, title: string, cards: CardDef[]) => {
	const cs = cards.filter((c, i) => !used.has(c.id) && cards.indexOf(c) === i && (/[ADS]/.test(part) || !fan(c)))
	if (!cs.length) return
	cs.forEach((c) => used.add(c.id))
	const ps = cs.flatMap((c) => found.get(c.id)!)
	const waits = R.map((r) => r.id).filter((r) => !ticked.has(r) && ps.some((p) => p.rule === r))
	jobs.push({ id, part, title, list: ps.filter(loose), waits })
}
const inDeck = (key: string) => (DECKS[key]?.cards ?? []).flatMap(([id]) => same.get(id) ?? [])
const slug = (s: string) => s.normalize('NFD').replace(/[^\w ]/g, '').trim().toLowerCase().replace(/\s+/g, '_')
// 1. the decks the game offers on its start screen
for (const s of STARTERS) add(`D-${slug(s.name.replace(/^.*: /, ''))}`, 'D', s.name, inDeck(s.key))
// 2. heroes, best known first
const FAME: [string, RegExp][] = [
	['Aragorn, Gandalf, Legolas, Gimli, Boromir', /^(Aragorn|Gandalf|Legolas|Gimli|Boromir)$/],
	['Frodo, Sam, Merry, Pippin, Bilbo', /^(Frodo Baggins|Sam(wise)? Gamgee|Merry|Pippin|Bilbo Baggins)$/],
	['Elrond, Galadriel, Arwen, Glorfindel, Celeborn, Círdan, Thranduil, Elladan, Elrohir, Haldir', /^(Elrond|Galadriel|Arwen|Glorfindel|Celeborn|Círdan|Thranduil|Elladan|Elrohir|Haldir)/],
	['Théoden, Éowyn, Éomer, Théodred and Rohan', /^(Théod|Éo|Elfhelm|Erkenbrand|Hama|Dunhere|Gríma|Fastred|Thengel|Lothíriel)/],
	['Faramir, Denethor, Imrahil, Beregond and Gondor', /^(Faramir|Denethor|Prince Imrahil|Beregond|Hirluin|Mablung|Damrod|Caldara|Golasgil|Hirgon)/],
	['Thorin, Balin, Dáin and the Dwarves', /^(Thorin|Balin|Dwalin|Dáin|Bifur|Bombur|Dori|Nori|Ori|Oin|Óin|Glóin|Thalin)/],
	['Beorn, Treebeard, Tom Bombadil, Bard, Saruman, Radagast, Sméagol, Gwaihir', /^(Beorn|Treebeard|Tom Bombadil|Goldberry|Bard|Brand|Saruman|Radagast|Sméagol|Gwaihir|Quickbeam|Grimbeorn)/],
]
const heroes = ALL.filter((c) => c.type === 'Hero' && c.back === 'player' && !campaign(c))
FAME.forEach(([title, re], i) => add(`H-${i + 1}`, 'H', title, heroes.filter((c) => re.test(c.name))))
const HALF = ['A-K', 'L-Z']
const letter = (c: CardDef) => (c.name.normalize('NFD').replace(/^(the|a) /i, '').match(/[a-z]/i)?.[0] ?? 'a').toUpperCase()
const within = (s: string) => (c: CardDef) => letter(c) >= s[0] && letter(c) <= s[2]
for (const s of HALF) add(`H-other-${s.toLowerCase()}`, 'H', `Every other hero ${s}`, heroes.filter(within(s)))
// 3. the other player cards
const player = ALL.filter((c) => c.back === 'player' && !campaign(c) && !contract(c))
for (const sp of ['Leadership', 'Tactics', 'Spirit', 'Lore', 'Neutral'])
	for (const [t, name] of [['Ally', 'allies'], ['Attachment', 'attachments'], ['Event', 'events']])
		for (const s of sp === 'Neutral' ? ['A-Z'] : HALF) {
			// split in two: these four work through the attack rules
			if (sp === 'Tactics' && t === 'Event' && s === 'A-K') {
				const later = /^(Battle-Fury|Bilbo's Plan|Charge into Battle|Hour of Wrath)$/
				add('P-tactics-events-a-k', 'P', 'Tactics events A-K, first part', player.filter((c) => c.sphere === sp && c.type === t && within(s)(c) && !later.test(c.name)))
				add('P-tactics-events-a-k-2', 'P', 'Tactics events A-K, second part (Battle-Fury, Bilbo\'s Plan, Charge into Battle, Hour of Wrath)', player.filter((c) => c.sphere === sp && c.type === t && later.test(c.name)))
				continue
			}
			// split in two: these three need rules of their own
			if (sp === 'Lore' && t === 'Attachment' && s === 'A-K') {
				const later = /^(Explorer's Almanac|Expert Treasure-hunter|Ambush)$/
				add('P-lore-attachments-a-k', 'P', 'Lore attachments A-K, first part', player.filter((c) => c.sphere === sp && c.type === t && within(s)(c) && !later.test(c.name)))
				add('P-lore-attachments-a-k-2', 'P', 'Lore attachments A-K, second part (Explorer\'s Almanac, Expert Treasure-hunter, Ambush)', player.filter((c) => c.sphere === sp && c.type === t && later.test(c.name)))
				continue
			}
			// split in two: these two need rules of their own
			if (sp === 'Lore' && t === 'Attachment' && s === 'L-Z') {
				const later = /^(Put Off Pursuit|Scroll of Isildur)$/
				add('P-lore-attachments-l-z', 'P', 'Lore attachments L-Z, first part', player.filter((c) => c.sphere === sp && c.type === t && within(s)(c) && !later.test(c.name)))
				add('P-lore-attachments-l-z-2', 'P', 'Lore attachments L-Z, second part (Put Off Pursuit, Scroll of Isildur)', player.filter((c) => c.sphere === sp && c.type === t && later.test(c.name)))
				continue
			}
			// split in two: the Actions, then the Responses
			if (sp === 'Tactics' && t === 'Event' && s === 'L-Z') {
				const resp = /^(Raise the Shire|Last Stand|Sterner than Steel|To the Eyrie|Proud Hunters|Valour of the North|Swift and Strong)$/
				add('P-tactics-events-l-z', 'P', 'Tactics events L-Z, first part', player.filter((c) => c.sphere === sp && c.type === t && within(s)(c) && !resp.test(c.name)))
				add('P-tactics-events-l-z-2', 'P', 'Tactics events L-Z, second part (the Responses: Raise the Shire, Last Stand, Sterner than Steel, To the Eyrie, Proud Hunters, Valour of the North, Swift and Strong)', player.filter((c) => c.sphere === sp && c.type === t && resp.test(c.name)))
				continue
			}
			// split in two: allies that come into play from your hand or go back, then the rest
			if (sp === 'Spirit' && t === 'Ally' && s === 'A-K') {
				const first = /^(Bofur|Curious Brandybuck|Elven Jeweler|Emery|Háma|Knight of Belfalas)$/
				add('P-spirit-allies-a-k', 'P', 'Spirit allies A-K, first part (Bofur, Curious Brandybuck, Elven Jeweler, Emery, Háma, Knight of Belfalas)', player.filter((c) => c.sphere === sp && c.type === t && first.test(c.name)))
				const third = /^(Glorfindel|Greyflood Wanderer)$/
				add('P-spirit-allies-a-k-2', 'P', 'Spirit allies A-K, second part (Blue Mountain Trader, Derufin, Dunedain Pathfinder, Erebor Toymaker, Galadhrim Weaver, Imladris Stargazer, Jubayr)', player.filter((c) => c.sphere === sp && c.type === t && within(s)(c) && !first.test(c.name) && !third.test(c.name)))
				add('P-spirit-allies-a-k-3', 'P', 'Spirit allies A-K, third part (Glorfindel, Greyflood Wanderer: how they are played)', player.filter((c) => c.sphere === sp && c.type === t && within(s)(c) && third.test(c.name)))
				continue
			}
			if (sp === 'Spirit' && t === 'Ally' && s === 'L-Z') {
				const later = /^(Long Lake Fisherman|Wild Stallion|Prince Imrahil|Linhir Sea-captain|Minas Tirith Lampwright)$/
				add('P-spirit-allies-l-z', 'P', 'Spirit allies L-Z, first part (Lindir, Pelargir Shipwright, Rider of Rohan, Rider of the Mark, Rohirrim Scout, Sam Gamgee, Woodland Courier)', player.filter((c) => c.sphere === sp && c.type === t && within(s)(c) && !later.test(c.name)))
				add('P-spirit-allies-l-z-2', 'P', 'Spirit allies L-Z, second part (Long Lake Fisherman, Minas Tirith Lampwright, Wild Stallion, Prince Imrahil, Linhir Sea-captain)', player.filter((c) => c.sphere === sp && c.type === t && later.test(c.name)))
				continue
			}
			if (sp === 'Lore' && t === 'Event' && s === 'A-K') {
				const third = /^(Arrows from the Trees|Bartering|Don't be Hasty!|The Door is Closed!|Heed the Dream|The Houses of Healing)$/
				const second = /^(Distant Stars|Expecting Mischief|Gildor's Counsel|The Hidden Way|Interrogation)$/
				const mine = player.filter((c) => c.sphere === sp && c.type === t && within(s)(c))
				const on = (re: RegExp) => mine.filter((c) => re.test(c.name.replace(/’/g, "'")))
				add('P-lore-events-a-k', 'P', 'Lore events A-K, first part', mine.filter((c) => !on(second).includes(c) && !on(third).includes(c)))
				add('P-lore-events-a-k-2', 'P', 'Lore events A-K, second part (Distant Stars, Expecting Mischief, Gildor\'s Counsel, The Hidden Way, Interrogation)', on(second))
				add('P-lore-events-a-k-3', 'P', 'Lore events A-K, third part (Arrows from the Trees, Bartering, Don\'t be Hasty!, The Door is Closed!, Heed the Dream, The Houses of Healing)', on(third))
				continue
			}
			if (sp === 'Spirit' && t === 'Event' && s === 'A-K') {
				const later = /^(Desperate Alliance|Backtrack|Elven-light|A Desperate Path|Elwing's Flight|Heirs of E[aä]rendil|Helm! Helm!)$/
				const plainName = (c: CardDef) => c.name.replace(/’/g, "'")
				add('P-spirit-events-a-k', 'P', 'Spirit events A-K, first part (Against the Shadow, A Elbereth!, Children of the Sea, Courage Awakened, Elevenses, Fair and Perilous, Flight to the Sea, Free to Choose, Inspiring Presence, Island Amid Perils)', player.filter((c) => c.sphere === sp && c.type === t && within(s)(c) && !later.test(plainName(c))))
				add('P-spirit-events-a-k-2', 'P', 'Spirit events A-K, second part (Backtrack, A Desperate Path, Desperate Alliance, Elven-light, Elwing’s Flight, Heirs of Eärendil, Helm! Helm!)', player.filter((c) => c.sphere === sp && c.type === t && later.test(plainName(c))))
				continue
			}
			if (sp === 'Spirit' && t === 'Event' && s === 'L-Z') {
				const later = /^(Renewed Friendship|Small Target|South Away!|Tale of Tin[uú]viel|The Muster of Rohan|Tides of Fate|Untroubled by Darkness|We Do Not Sleep|Well Warned|A Watchful Peace)$/
				add('P-spirit-events-l-z', 'P', 'Spirit events L-Z, first part (Late Adventurer, Lords of the Eldar, Mustering the Rohirrim, Out of Sight, Reforged, Ride Them Down, Shadows Give Way, Smoke and Think, Smoke Rings)', player.filter((c) => c.sphere === sp && c.type === t && within(s)(c) && !later.test(c.name)))
				add('P-spirit-events-l-z-2', 'P', 'Spirit events L-Z, second part (Renewed Friendship, Small Target, South Away!, Tale of Tinúviel, The Muster of Rohan, Tides of Fate, Untroubled by Darkness, We Do Not Sleep, Well Warned, A Watchful Peace)', player.filter((c) => c.sphere === sp && c.type === t && later.test(c.name)))
				continue
			}
			if (sp === 'Spirit' && t === 'Attachment' && s === 'L-Z') {
				const later = /^(Map of Earnil|Silver Harp|Silver Lamp|Thr[oó]r's Key|To the Sea, to the Sea!|Warden of Arnor|Windfola)$/
				const plainName = (c: CardDef) => c.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/’/g, "'")
				add('P-spirit-attachments-l-z', 'P', 'Spirit attachments L-Z, first part (Light of Valinor, Livery of the Tower, Mirror of Galadriel, Miruvor, Mithril Shirt, Snowmane, Star Brooch)', player.filter((c) => c.sphere === sp && c.type === t && within(s)(c) && !later.test(plainName(c))))
				add('P-spirit-attachments-l-z-2', 'P', 'Spirit attachments L-Z, second part (Map of Earnil, Silver Harp, Silver Lamp, Thrór’s Key, To the Sea, Warden of Arnor, Windfola)', player.filter((c) => c.sphere === sp && c.type === t && later.test(plainName(c))))
				continue
			}
			add(`P-${sp.toLowerCase()}-${name}-${s.toLowerCase()}`, 'P', `${sp} ${name}${s === 'A-Z' ? '' : ' ' + s}`, player.filter((c) => c.sphere === sp && c.type === t && within(s)(c)))
		}
add('P-rest', 'P', 'Baggins, Fellowship, player side quests and the rest', player)
// 4. the quests: The Hobbit and the Saga first (Kris), then in the order the game lists them
const FIRST = /^(The Hobbit|The Lord of the Rings)/
const FAN = /^ALeP/
const quests = (b: (typeof BOXES)[number]) =>
	b.quests.forEach((q) => {
		const ids = ['normal', 'easy', 'nightmare'].flatMap((m) => (q.modes[m] ? inDeck(q.modes[m]) : []))
		const nid = `Q-${slug(q.name)}`
		add(jobs.some((j) => j.id === nid) ? `${nid}_2` : nid, FIRST.test(b.name) ? 'S' : FAN.test(b.name) ? 'A' : 'Q', `${q.name.replace(/^ALeP /, '')} (${b.name})`, ids.filter((c) => !campaign(c) && c.back !== 'player'))
	})
for (const b of [...BOXES.filter((b) => FIRST.test(b.name)), ...BOXES.filter((b) => !FIRST.test(b.name) && !FAN.test(b.name))]) quests(b)
const packs = [...new Set(ALL.map((c) => c.pack))].sort()
// 5. contracts, campaign mode and what is left, by box
const deals = ALL.filter((c) => contract(c) && !fan(c)).sort((a, b) => a.name.localeCompare(b.name))
for (let i = 0; i < deals.length; i += 4) add(`C-contracts-${i / 4 + 1}`, 'C', `Contracts: ${[...new Set(deals.slice(i, i + 4).map((c) => c.name))].join(', ')}`, deals.slice(i, i + 4))
for (const p of packs) add(`C-${slug(p)}`, 'C', `Campaign cards, boons and burdens: ${p}`, ALL.filter((c) => campaign(c) && c.pack === p))
for (const p of packs) add(`M-${slug(p)}`, 'M', p, ALL.filter((c) => c.pack === p))
// 6. everything fan-made, last: heroes, player cards, contracts, quests, then what is left by box
add('A-heroes', 'A', 'ALeP heroes', heroes.filter(fan))
for (const sp of ['Leadership', 'Tactics', 'Spirit', 'Lore', 'Neutral']) add(`A-${sp.toLowerCase()}`, 'A', `ALeP ${sp} allies, attachments and events`, player.filter((c) => fan(c) && c.sphere === sp && ['Ally', 'Attachment', 'Event'].includes(c.type)))
add('A-rest', 'A', 'ALeP player side quests and the rest', player.filter(fan))
add('A-contracts', 'A', 'ALeP contracts', ALL.filter((c) => fan(c) && contract(c)))
BOXES.filter((b) => FAN.test(b.name)).forEach(quests)
for (const p of packs) add(`C-${slug(p)}`, 'A', `Campaign cards, boons and burdens: ${p}`, ALL.filter((c) => campaign(c) && c.pack === p))
for (const p of packs) add(`M-${slug(p)}`, 'A', p, ALL.filter((c) => c.pack === p))

// ───────── the file ─────────
if (finishing)
	for (const id of args.slice(1)) {
		const j = jobs.find((j) => j.id.toLowerCase() === id.toLowerCase())
		if (!j) throw new Error(`No job called ${id}`)
		if (j.rule) {
			if (j.list.length) console.log(`${j.id}: the checker still finds ${j.list.length} line(s); they now count under their cards.`)
		} else if (j.list.length) console.log(`${j.id} still has ${j.list.length} line(s) left, so it stays open (npm run todo -- ${j.id}).`)
	}
const isDone = (j: Job) => (j.part === 'F' ? ticked.has(j.id) : j.rule ? ticked.has(j.id) || !j.list.length : !j.list.length && !j.waits.length)
const PARTS: [string, string, string][] = [
	['F', '1. Game features', 'These come first.'],
	['R', '2. Shared rules', 'One engine change each, and every card that uses the rule starts working. The number is how many card lines it covers.'],
	['S', '3. The Hobbit and the Lord of the Rings trilogy', 'Every quest of The Hobbit and of the three books, with their enemies, locations and treacheries (easy and nightmare too).'],
	['D', '4. The decks on the start screen', 'The ready-made decks, so a game out of the box works best first.'],
	['H', '5. Heroes', 'Best known first.'],
	['P', '6. Allies, attachments and events', 'The cards you build decks with, by sphere.'],
	['Q', '7. The other quests', 'In the order the game lists them, with their enemies, locations and treacheries (easy and nightmare too).'],
	['C', '8. Contracts and campaign cards', 'The game has no contracts or campaign mode yet: the first job of each kind includes building that.'],
	['M', '9. Everything else', 'Cards that no quest in the game uses, by the box they came in.'],
	['A', '10. ALeP (fan-made)', 'Unofficial cards by A Long-extended Party. Kris wants these last, after every official card.'],
]
jobs.sort((a, b) => PARTS.findIndex(([p]) => p === a.part) - PARTS.findIndex(([p]) => p === b.part))
const open = ALL.filter((c) => found.get(c.id)!.length).length
function render() {
	const o = [
		'# To-do list',
		'',
		'Tell Claude: **"go down the LotR to-do list"**. It does the next open job, crosses it off and stops. How many jobs at a time is whatever uses the fewest tokens.',
		'',
		'The game features come first, then the cards. The numbers are how many lines of card text are left in that job.',
		'',
		`**${jobs.filter(isDone).length} of ${jobs.length} jobs done. ${ALL.length - open} of ${ALL.length} cards (${Math.round((100 * (ALL.length - open)) / ALL.length)}%) need nothing more.**`,
		'',
		'For Claude, each time:',
		'',
		'1. `npm run todo` prints the next job with only what it needs. Don\'t read the card data or this whole file.',
		'2. Cards: fix them in `src/engine/dsl.ts` / `text.ts` / `engine.ts`, preferring a general pattern over one card\'s wording. Add a test.',
		'3. `npm test` (it also plays every scenario with the bot).',
		'4. `npm run todo -- done` (add the number for a feature or shared rule: `-- done F4`). It recounts and crosses off. Never tick by hand.',
		'5. Commit this file with the code and push.',
		'6. How many per go (Kris\'s request): whatever is cheapest in tokens. Do jobs together when they touch the same code or text (say which and why); do a single one when the next needs different code to be read.',
		'',
		'- A card that works through special code, or can only be done by hand, goes in `HANDLED` in `tools/todo.ts` with the reason.',
		'- When a shared rule works, teach the checker in the same commit (`canHappen()`, `LIVE_KEYWORDS`, `LIVE_TEXT` in `tools/todo.ts`), then cross it off. Odd cards it doesn\'t cover move to their own card\'s job.',
		'- A shared rule too big for one go: do the most common wordings first (they are listed first), update the checker and leave it open with the smaller number.',
		'- The checker sees text the game skips. It can\'t see text that is read wrongly, so the tests matter.',
	]
	for (const [p, title, sub] of PARTS) {
		const js = jobs.filter((j) => j.part === p)
		if (!js.length) continue
		o.push('', `## ${title} (${js.filter(isDone).length}/${js.length})`, '', sub, '')
		for (const j of js) {
			const d = isDone(j)
			o.push(`- [${d ? 'x' : ' '}] **${j.id}** ${d ? `~~${j.title}~~` : j.title}${d || j.part === 'F' ? '' : j.list.length ? ` · ${j.list.length}` : ' · only needs the shared rules'}`)
			if (j.hint && !d) o.push(`  - ${j.hint}`)
		}
	}
	return o.join('\n') + '\n'
}
function show(j: Job, max: number) {
	if (j.part === 'F') return console.log(`\n${j.id} ${j.title}\n  - ${j.hint}`)
	console.log(`\n${j.id} ${j.title} (${j.list.length} to fix)${j.hint ? `\n  ${j.hint}` : ''}`)
	if (j.rule) {
		// many cards share a wording: show each wording once with a count
		const by = new Map<string, { n: number; card: CardDef }>()
		for (const p of j.list) {
			const k = p.text.split(p.card.name).join('<this>').replace(/^[a-z ]+: /i, '').replace(/\s+/g, ' ')
			by.set(k, { n: (by.get(k)?.n ?? 0) + 1, card: by.get(k)?.card ?? p.card })
		}
		const l = [...by].sort((a, b) => b[1].n - a[1].n)
		for (const [k, v] of l.slice(0, max)) console.log(`  ${v.n}× ${k.slice(0, 170)} [${v.card.name}]`)
		if (l.length > max) console.log(`  … ${l.length - max} more wordings (npm run todo -- ${j.id} --all)`)
	} else {
		for (const p of j.list.slice(0, max)) console.log(`  ${p.card.name} (${p.card.type}): ${p.text.replace(/\s+/g, ' ').slice(0, 260)}`)
		if (j.list.length > max) console.log(`  … ${j.list.length - max} more (npm run todo -- ${j.id} --all)`)
	}
}
if (finishing) {
	writeFileSync(FILE, render())
	const next = jobs.find((j) => !isDone(j) && (j.list.length || j.part === 'F'))
	console.log(`CARD-TODO.md: ${jobs.filter(isDone).length}/${jobs.length} jobs done. Next: ${next ? `${next.id} ${next.title}` : 'nothing, all done!'}`)
} else if (args[0] && !args[0].startsWith('--')) {
	const j = jobs.find((j) => j.id.toLowerCase() === args[0].toLowerCase())
	if (!j) throw new Error(`No job called ${args[0]}`)
	show(j, args.includes('--all') ? Infinity : 40)
} else {
	let n = 0
	for (const j of jobs) {
		if (j.part === 'F' && !isDone(j)) {
			show(j, 0)
			n = 1
			break
		}
		if (isDone(j) || !j.list.length) continue
		if (n && (j.rule || n + j.list.length > 25)) break
		show(j, 40)
		n += j.list.length
		if (j.rule) break
	}
	if (!n) console.log('All done!')
}
