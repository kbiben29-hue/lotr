// Reads one effect ("Deal 2 damage to each exhausted character.") into steps the engine can run.
// Anything it doesn't understand becomes a `manual` step: the game shows the sentence and asks the
// players to do it by hand with the card tools.
import { CARDS, type Stat } from '../data/data'
import { condition, amount, canonTrait, isCardName, isTrait, type Amount, type C, type Eff, type StatKey } from './constants'
import { readCost } from './costs'
import { readGeneral, ref as anyRef } from './grammar'
import { abilities, sentences } from './text'

export type Who = 'you' | 'each' | 'first' | 'highest' | 'defending' | 'choose' | 'controller' | 'eachOther' | 'that'
export interface Filter {
	type?: 'side quest' | 'quest' | 'character' | 'hero' | 'ally' | 'enemy' | 'location' | 'attachment' | 'card' | 'treachery' | 'event' | 'objective'
	/** Whose: the acting player ("you"), defending player, any. */
	ctl?: 'you' | 'defending' | 'any' | 'encounter'
	exhausted?: boolean
	ready?: boolean
	committed?: boolean
	damaged?: boolean
	zone?: 'loose' | 'staging' | 'engaged' | 'play'
	trait?: string
	unique?: boolean
	/** A card by its name. */
	name?: string
	/** "non-unique". */
	common?: boolean
	/** The first player's. */
	first?: boolean
	sphere?: string
	/** Printed sphere is not this one. */
	otherSphere?: string
	/** Without this trait. */
	otherTrait?: string
	/** …or the card with this name, whatever its traits ("a Noldor, or Aragorn"). */
	orName?: string
	/** Has this keyword. */
	kw?: string
	nonObjective?: boolean
	/** Controlled by a player whose threat is at least this. */
	threatAtLeast?: number
	/** "another …": not the card itself. */
	other?: boolean
	noProgress?: boolean
	/** Without an attachment like this. */
	without?: { trait?: string; name?: string }
	/** With an attachment like this. */
	with?: { /** '' = any attachment. */ trait: string }
	/** "excluding Gandalf". */
	not?: string
	/** Not committed to the quest. */
	notCommitted?: boolean
	/** "with 0 [willpower]" */
	statIs?: { stat: StatKey; n: number; op: '=' | '<=' | '>=' }
	/** "non-[fellowship]" */
	nonSphere?: string
	/** "non-Burglar": without this trait. */
	nonTrait?: string
	/** Has poison on it. */
	poisoned?: boolean
	/** Unconscious (true) / not unconscious (false). */
	ko?: boolean
	/** Enemies: not engaged with you (in the staging area, or with another player). */
	apart?: boolean
	/** Attached to the same card as this one ("each attachment on it"). */
	onHost?: boolean
	/** "with at least 1 resource in its resource pool". */
	minRes?: number
}
export type Attr = 'type' | 'cost' | 'sphere' | 'title' | 'trait'
export type Ref =
	| { r: 'self' }
	/** "it": the card just spoken of, else this card. */
	| { r: 'it' }
	| { r: 'that' }
	/** "stage 3B". */
	| { r: 'stage'; n: number }
	| { r: 'attached' }
	| { r: 'attacker' }
	| { r: 'defender' }
	/** With 2 active locations: one of them, or `each`. */
	| { r: 'active'; each?: boolean }
	| { r: 'quest' }
	| { r: 'choose'; f: Filter; n?: number; by?: Who }
	| { r: 'each'; f: Filter }
	/** The one with the highest / lowest number (ties: the first player picks). */
	| { r: 'most'; f: Filter; stat: StatKey | 'cost' | 'res' | 'atts' | 'poison'; low?: boolean; printed?: boolean }
	| { r: 'named'; name: string }
	/** "the Ring-bearer": the hero with the Ring-bearer trait. */
	| { r: 'ringBearer' }

/** A number, or one worked out when it happens ("X", "for each …"). */
export type Amt = number | Amount
export type Breaking = 'bearerOut' | 'freeEngage' | 'noTravel' | 'frodoOut' | 'split' | 'areaThreat' | 'discardLocation' | 'readyPlayer' | 'raiseToEngage' | 'hunter' | 'mustEngage' | 'smallBoost' | 'growing' | 'followFirst' | 'arrows' | 'arrowRain' | 'arrowDiscard' | 'discord' | 'fallen' | 'takeFirst' | 'areaDamage' | 'toFirst' | 'left' | 'toughest'
/** Sentences only that quest has, and what they do. */
const BREAKING: [RegExp, Breaking | null, number?][] = [
	[/^Remove the Ring-bearer, and each card attached to it, from the game/i, 'bearerOut'],
	[/^Reduce each enemy's engagement cost to 0 until the end of the engagement phase/i, 'freeEngage'],
	[/^Skip the travel phase this round/i, 'noTravel'],
	[/^shuffle the Seat of Seeing and Frodo's Choice into the encounter discard pile/i, 'frodoOut'],
	[/^Then, place the encounter discard pile on the bottom of the encounter deck/i, null],
	[/^Starting with the first player, each player creates his own staging area/i, 'split'],
	[/^(?:In player order, each player moves 1 encounter card from this staging area to his|When there are no encounter cards left at this stage, discard it)\.?$/i, null],
	[/^if the total \[threat\] of encounter cards in this staging area is less than 4, reveal 1 encounter card/i, 'areaThreat'],
	[/^discard a non-unique location in any staging area/i, 'discardLocation'],
	[/^Ready each of that player's heroes/i, 'readyPlayer'],
	[/^Either choose a player to reveal an encounter card, or .+ makes an immediate attack against you/i, 'hunter'],
	[/^A player at this staging area must engage an enemy in any staging area/i, 'mustEngage'],
	[/^Attacking enemy gets \+1 \[attack\] \(\+2 \[attack\] instead if the defending character has fewer printed hit points/i, 'smallBoost'],
	[/^Either move 1 enemy engaged with you to the first player's staging area, or .+ gains doomed 2 and surge/i, 'growing'],
	[/^After this attack, move attacking enemy to the first player's staging area/i, 'followFirst'],
	[/^Until the end of the round, add 1 to the archery total at this stage for each ally/i, 'arrows'],
	[/^Until the end of the round, add 6 to the archery total at this stage/i, 'arrowRain'],
	[/^You may discard X cards from hand to reduce the archery total/i, 'arrowDiscard'],
	[/^Until the end of the round, players cannot trigger Action or Response effects/i, 'discord'],
	[/^Attach to a hero and move it to the first player's staging area/i, 'fallen'],
	[/^\(?Counts as a Condition attachment with the text: "Attached hero loses the hero card type/i, null],
	[/^(?:Attached hero loses the hero card type|If Fallen into Evil is discarded, return attached hero)/i, null],
	[/^Take control of the first player token and the Ring-bearer/i, 'takeFirst'],
	[/^For the rest of the game, you cannot lose control of the first player token/i, null],
	[/^each player at this stage deals 2 damage to a character he controls/i, 'areaDamage', 2],
	[/^move it to the first player's staging area/i, 'toFirst'],
	[/^add it to the staging area to the left, if able/i, 'left'],
	[/moves to the staging area to the left, if able/i, 'left'],
	[/^A player at this stage must engage the highest toughness enemy in the staging area/i, 'toughest'],
]

export type Step =
	| { s: 'manual'; text: string }
	| { s: 'draw'; who: Who; n: Amt }
	| { s: 'threat'; who: Who; n: Amt }
	| { s: 'resource'; to: Ref; n: Amt }
	| { s: 'damage'; to: Ref; n: Amt; alt?: Amt; /** Less by what was spent on the `cut` step before it. */ cut?: boolean }
	| { s: 'heal'; to: Ref; n: Amt | 'all' }
	| { s: 'ready'; to: Ref }
	| { s: 'exhaust'; to: Ref; alt?: number }
	| { s: 'mod'; to: Ref; stat: Stat | 'eng'; n: Amt; until: 'phase' | 'round' | 'game' | 'attack'; alt?: Amt }
	/** `bypass`: straight on the quest; otherwise the active location comes first. */
	| { s: 'progress'; to: Ref; n: Amt; bypass?: boolean; /** On any active location first, then here. */ first?: boolean }
	| { s: 'unprogress'; to: Ref; n: Amt | 'all' }
	| { s: 'discard'; to: Ref; gone?: boolean }
	| { s: 'toHand'; to: Ref }
	/** Pay from any of your heroes (of a sphere). */
	| { s: 'pay'; n: number; sphere?: string }
	/** Choose cards from a hand to discard (what: "Harad ally", "event"…). */
	| { s: 'discardHand'; who: Who; n: Amt; what?: string }
	| { s: 'discardEvents'; who: Who }
	| { s: 'discardRandom'; who: Who; n: Amt }
	| { s: 'reveal'; n: Amt; perPlayer?: boolean; eachOther?: boolean; /** Bilbo Baggins may spend resources to reveal fewer (to a minimum of 1). */ bilbo?: boolean }
	| { s: 'surge' }
	| { s: 'shuffleEnc' }
	| { s: 'shuffleDiscardIn' }
	| { s: 'toStaging'; to: Ref }
	| { s: 'engage'; to: Ref; who: Who }
	| { s: 'attachSelf'; to: Ref; text?: string; /** "Limit 1 per hero": not onto one that has a copy already. */ limit?: boolean; /** To the hero this attack has damaged. */ struck?: boolean }
	| { s: 'addNamed'; name: string; to: 'staging' | 'active' | 'hand'; /** This side faceup. */ side?: 'B'; /** Search the victory display too. */ vp?: boolean }
	| { s: 'searchDeck'; top: number | null; n: number; what: string; to: 'hand' | 'play'; who: Who; must?: boolean }
	| { s: 'searchEnc'; what: string; to: 'staging'; who: Who; discardToo: boolean }
	| { s: 'extraAttack'; who?: 'you' }
	/** `at`: against that very player, whoever it is engaged with. */
	| { s: 'immediateAttack'; noShadow?: boolean; to: Ref; who: Who; at?: boolean }
	/** Every out of play card of this encounter set goes into the encounter deck. */
	| { s: 'shuffleSet'; set: string }
	| { s: 'extraShadow'; to: Ref; n?: Amt }
	| { s: 'victory'; to: Ref }
	| { s: 'removeFromQuest'; to: Ref }
	| { s: 'endPhase' }
	| { s: 'if'; cond: string; then: Step[] }
	| { s: 'shadowAgain' }
	/** Armored Destrier: a shadow card off another enemy engaged with the defending player. */
	| { s: 'dropShadow'; /** Off the enemy of this attack (Staff of Lebethron). */ that?: boolean; /** Off the enemy just chosen (Tireless Hunters). */ picked?: boolean }
	/** Mariner's Compass: a location from the top 5 of the encounter deck changes places with one in staging. */
	| { s: 'compass' }
	/** Tome of Atanatar: play a Leadership event from your discard pile; it goes under your deck. */
	| { s: 'tome'; sphere: 'Leadership' | 'Tactics' | 'Spirit' | 'Lore' }
	/** Tactics attachments: Grappling Hook, Golden Shield. */
	/** Tactics events A-K (engine.ts `tactics()`); `hail` and `weapon` are costs. */
	| { s: 'tev'; do: 'close' | 'discipline' | 'hail' | 'hailHit' | 'heavy' | 'weapon' | 'cleaver' | 'flight' | 'knife' | 'debt' | 'charge' | 'fury' | 'bilbo' | 'wrath' | 'wrathAll' | 'battle' | 'unseen' | 'skyward' | 'shire' | 'laststand' | 'steel' | 'eyrie' | 'proud' | 'swiftPay' | 'swift' }
	| { s: 'gear'; do: 'hook' | 'blade' | 'pony' | 'fall' | 'dale' | 'shield' | 'prowess' | 'mock' | 'eagle' | 'vigil' | 'guard' | 'double' | 'livery' | 'miruvor' | 'windfola' | 'harp' | 'sea' | 'pursuit' }
	/** Heir of Valandil: the next Dúnedain ally this phase is cheaper by 1 for each enemy engaged with you. */
	| { s: 'heir' }
	/** Leadership events: Descendants of Kings, Knowledge of the Enemy, Follow Me!, Ever Onward. */
	| { s: 'lead'; do: 'kin' | 'knowledge' | 'follow' | 'spare' }
	/** Dawn Take You All, Grave Cairn, Hold the Line, The Gathering Storm, Doom Hangs Still, Anchor Watch. */
	/** Spirit events (spiritEvent() in engine.ts). */
	| { s: 'spe'; do: 'shadow' | 'free' | 'islandPay' | 'island' | 'elevenses' | 'wind' | 'fair' | 'elbereth' | 'children' | 'home' | 'inspire' | 'backPay' | 'back' | 'path' | 'pathReady' | 'lend' | 'lendBack' | 'elven' | 'elwing' | 'heirs' | 'late' | 'lords' | 'ride' | 'shadows' | 'think' | 'rings' | 'warned' | 'muster' | 'mustered' | 'peace' | 'tale' | 'tides' | 'untroubled' | 'awake' | 'south' | 'friend' | 'small' }
	/** Lore events A-K (loreEvent() in engine.ts). */
	| { s: 'lev'; do: 'ancestral' | 'unseen' | 'song' | 'entmoot' | 'star' | 'trackers' | 'familiar' | 'patrol' | 'infight' | 'shadows' | 'counsel' | 'hidden' | 'mischief' | 'farStars' | 'question' }
	| { s: 'lead2'; do: 'dawn' | 'cairn' | 'hold' | 'storm' | 'doom' | 'calm' | 'skip' | 'anchor' }
	| { s: 'holdReady'; before: Record<number, number> }
	/** Second Breakfast, To me! O my kinsfolk!, Men of the West, Parting Gifts, Swift and Silent, Traffic from Dale. */
	| { s: 'lead3'; do: 'breakfast' | 'bury' | 'west' | 'gifts' | 'swift' | 'traffic' | 'rally' | 'rallyAll' | 'taste' | 'accord' | 'walls' | 'terrible' | 'reinforce' | 'belts' }
	| { s: 'pick'; to: Ref }
	| { s: 'spend'; n: number }
	| { s: 'undef'; yes: Step[]; no: Step[] }
	| { s: 'options'; labels: string[]; opts: Step[][] }
	| { s: 'pickPlayer'; who: Who }
	| { s: 'threatPer'; who: Who; n: number; per: 'uncommitted' | 'engaged' | 'enemiesEngaged' }
	| { s: 'noDefense'; to: Ref }
	| { s: 'stagingThreat'; n: Amt; /** For each damage on each active location. */ perDamage?: boolean }
	| { s: 'discardTop'; who: Who; n: Amt }
	| { s: 'shuffleDeck'; who: Who }
	| { s: 'peekEnc'; n: number; mayBottom: boolean }
	| { s: 'note'; text: string }
	/** A guarded attachment is free: its owner attaches it. */
	| { s: 'claim' }
	/** Side quests: choose which quest to work on this round. */
	| { s: 'currentQuest' }
	/** Marks a limited ability as used ("Limit once per round"). */
	| { s: 'used'; key: string }
	/** Response events in a player's hand that fit this moment. */
	| { s: 'offer'; ids: string[]; that: number[]; /** From the discard pile; then to the bottom of the deck. */ pile?: boolean }
	| { s: 'end'; win: boolean }
	/** A player is out of the game. */
	| { s: 'eliminate'; who: Who }
	/** If it's so (the game can check it), do this. */
	| { s: 'when'; cond: C[]; then: Step[]; else?: Step[] }
	/** "X may pay … to cancel this effect." */
	| { s: 'buyOff'; who: Who; cost: Step[]; text: string; then: Step[] }
	| { s: 'undiscard'; n: Amt; to: 'top' | 'bottom' | 'reveal'; random?: boolean }
	| { s: 'destroy'; to: Ref }
	| { s: 'aside'; to: Ref }
	| { s: 'addSet'; f: Filter }
	/** "Riddle: the first player names a card type and cost, shuffles his deck, then discards the top 3 cards." */
	| { s: 'riddle'; on: Attr[]; top: number }
	/** "The first player must choose to answer the riddle on this card." */
	| { s: 'asRiddle' }
	/** "If he finds at least 1 match, discard cards from the encounter deck until another card with a riddle is discarded. Then, answer that riddle." */
	| { s: 'riddleChain' }
	/** "names a card type and then discards the top 3 cards of the encounter deck. For each of those cards that does not match …, remove 1 progress token from stage 2." */
	| { s: 'riddleEnc'; top: number }
	/** "The first player may spend up to 3 [baggins] resources to reduce the damage dealt … by 1 for each": the next damage step is smaller. */
	| { s: 'cut'; max: number; sphere: string }
	| { s: 'burgle' }
	/** More quest stages in play beside the current one. */
	| { s: 'stagesIn'; ns: number[]; leave?: boolean; riddle?: boolean }
	/** A set-aside treasure goes to hand. */
	| { s: 'treasure' }
	| { s: 'duel'; by: Ref; on: Ref }
	/** "You may pay … to …" */
	| { s: 'buy'; cost: Step[]; text: string; then: Step[] }
	/** Put the top card of the Sack deck on somebody. */
	| { s: 'sack'; n: Amt }
	/** Hide X test: exhaust characters, discard X encounter cards, compare [willpower] with [threat]. */
	| { s: 'hide'; n: Amt; fail?: Step[]; pass?: Step[]; /** Set off by the Hide X keyword of this card. */ kw?: boolean }
	/** When the attack is over (and it destroyed a character). */
	| { s: 'after'; kill?: 'character' | 'ally' | 'hero' | 'enemy' | 'nodamage' | 'damage'; then: Step[]; /** The attack this card is about to make. */ mine?: boolean }
	/** Each of these players does it as "you". */
	| { s: 'perPlayer'; who: Who; steps: Step[] }
	/** Until the end of the phase / round. */
	| { s: 'lasting'; to: Ref; eff: Eff[]; until: 'phase' | 'round' | 'game' }
	| { s: 'discardEnc'; n: Amt }
	| { s: 'until'; f: Filter; n: Amt }
	| { s: 'found'; to: 'staging' | 'engaged' | 'reveal' | 'hand'; f?: Filter; /** Engaged with the defending player. */ defending?: boolean }
	| { s: 'shuffleSelf'; top?: boolean }
	| { s: 'shuffleNamed'; name: string }
	/** The second encounter deck takes over. */
	| { s: 'swapDeck' }
	| { s: 'asRevealed' }
	| { s: 'fetchEnc'; f: Filter; discardToo: boolean; /** One has to be picked if there is one. */ must?: boolean; /** The victory display too. */ vp?: boolean; only?: 'discard'; to: 'staging' | 'engaged' | 'active'; /** "a different enemy": not one another player found (`not`). */ differ?: boolean; not?: string[]; /** This card, while it can be found. */ prefer?: string; /** The player chooses which one (else the topmost). */ choose?: boolean; /** "reveal it": its "When Revealed" effects happen. */ reveal?: boolean }
	/** `ownSphere`: it must match the sphere of a hero you control (and you have to, if able). */
	| { s: 'putFromHand'; f: Filter; ownSphere?: boolean; /** Highest printed cost. */ max?: number; /** The chosen player's hand. */ that?: boolean }
	/** After a search of the top cards: the ones not taken go back in any order. */
	| { s: 'orderBack' }
	/** The top card of each player's deck is shown. */
	| { s: 'revealDecks' }
	/** A look at the shadow card dealt to an engaged enemy; “that card” is then this one. */
	| { s: 'lookShadow' }
	/** The players, as a group, spend resources of a sphere, or else. */
	| { s: 'toll'; n: number; sphere: string; or: Step[] }
	/** Doomed given by a card's own response. */
	| { s: 'doomed'; n: number }
	/** Helm's Deep: `aside` one copy per player (the rest leaves the game), `intoDecks` one copy into each deck, `bypass` stage 1B, `noAttacks` this round. */
	| { s: 'helm'; do: 'aside' | 'intoDecks' | 'bypass' | 'noAttacks'; name: string }
	| { s: 'assign'; n: Amt; f: Filter }
	/** Trigger the Wizardry effect on the active location (surge if it has none) / of the shadow card, as if you were alone. */
	| { s: 'wizardry'; shadow?: boolean }
	/** The Road to Isengard (engine.ts `roadToIsengard()`): on to stage 2, Saruman's Staff, Orthanc's 3 cards, the hand limit of 6. */
	| { s: 'isengard'; do: 'rouse' | 'staff' | 'orthanc' | 'handLimit'; n: number }
	| { s: 'token'; what: 'res' | 'damage' | 'progress'; to: Ref; n: Amt; /** No more than this many there. */ max?: number; /** No more than this many gained this way each round. */ perRound?: number }
	| { s: 'move'; what: 'res' | 'damage' | 'progress'; from: Ref; to: Ref; n: Amt }
	| { s: 'activate'; to: Ref; /** An active location already there stays: there are now 2. */ second?: boolean }
	/** "At the end of the quest phase, …": these steps wait for the end of that phase. */
	/** `at: 'phase'`: the phase it is now. */
	| { s: 'delay'; at: string; steps: Step[] }
	/** "Treat its printed text box as if it were blank until the end of the round." */
	| { s: 'blank'; to: Ref; till?: 'combat' | 'phase' }
	/** Poison tokens on characters (negative: discard). */
	| { s: 'poison'; to: Ref; n: Amt }
	/** "Discard 4 poison": from characters in play, the first player choosing. */
	| { s: 'unpoison'; n: Amt }
	/** "Make that hero unconscious." */
	| { s: 'ko'; to: Ref }
	/** "Each character takes damage equal to the number of poison it has." */
	| { s: 'poisonDamage' }
	/** "The first player names a sphere. Then, all non-Baggins characters who do not belong to the named sphere are removed from the quest." */
	| { s: 'nameSphere' }
	/** "This enemy attacks the character with the most poison attached." */
	| { s: 'strike'; to: Ref }
	/** Lost in the Dark: the first player goes on to stage 3 (one staging area is kept). */
	| { s: 'split' }
	/** "reset the quest deck to stage 2B" */
	| { s: 'resetStage'; n: number }
	/** "Each Dragon enemy in the staging area makes an immediate attack against the player with the highest total [willpower] committed to the quest." */
	| { s: 'willAttack'; f: Filter }
	/** "Each Dragon enemy in play makes an immediate attack against each player in turn order. … For each character destroyed …, place 1 progress on each Dragon enemy in play." */
	| { s: 'ire'; f: Filter; progress: boolean; block?: boolean }
	| { s: 'ireEnd'; f: Filter; base: number }
	/** "Then, spend X [baggins] resources or advance to stage 4A. X is the number of progress tokens on Smaug the Golden." */
	| { s: 'spendOr'; name: string; sphere: string; or: Step[] }
	/** "each player who played at least 1 ally this phase must raise his threat by 1" */
	| { s: 'playedAlly'; n: number }
	/** Secret Entrance: name a card type, then see whether the top encounter card is that type. */
	| { s: 'guessType' }
	/** "If the revealed card is not the named type, return Secret Entrance to the staging area." */
	| { s: 'guessMiss' }
	/** "Choose a different quest to be the current quest until the end of the round, if able. If it did not change, this card gains Doomed 3." */
	| { s: 'switchQuest'; doomed: number }
	/** "take control of Misty Mountain Eagle" (the first player) */
	| { s: 'takeControl'; to: Ref; /** You, not the first player. */ you?: boolean; /** The first player picks who. */ pick?: boolean }
	/** "The players (as a group) exhaust X characters": the first player picks them. */
	| { s: 'exhaustN'; n: Amt }
	/** After the attacks of an `ire` step: "the players cannot place progress on the current quest this round". */
	| { s: 'noQuestProgress'; base: number }
	/** "After this attack, the attacking enemy engages the next player then makes an immediate attack." */
	| { s: 'engageNext' }
	/** "shuffle a Nazgûl enemy from the discard pile into the encounter deck" */
	| { s: 'reshuffle'; f: Filter }
	/** "shuffle 1 out of play Ringwraith into the encounter deck" (from the set-aside cards) */
	| { s: 'shuffleAside'; name: string; all?: boolean; /** One of the player's own 3 set-aside copies (Ranger Summons). */ own?: boolean }
	/** "Search the encounter deck and discard pile and add each Nazgûl enemy found to the staging area." */
	| { s: 'fetchAll'; f: Filter }
	/** Weather Hills: an enemy goes face down under this location, out of play / comes back when it leaves. */
	| { s: 'tuck'; f: Filter }
	/** The top facedown card under The Cross-roads: revealed (into the staging area, or `engage`), or just put into play engaged with you. */
	| { s: 'under'; do: 'reveal' | 'play'; who: 'first' | 'you'; engage?: boolean }
	/** Facedown under The Black Gate. */
	| { s: 'gate'; to: Ref }
	/** Flight to the Ford: "Set the Ring-bearer's life at 15." / "Reduce the Ring-bearer's life by 1." (`g.life`) */
	| { s: 'life'; n: Amt; set?: boolean }
	/** The burden deck: its top card is shuffled into / put on the encounter deck, or revealed as if from the encounter deck. */
	/** The Uruk-hai: the pursuit value. */
	| { s: 'pursuit'; n: Amt; set?: boolean }
	/** Each player hands over a hero / Grishnákh takes a Captive / the one he has takes damage. */
	| { s: 'captive'; do: 'take' | 'attach' | 'hurt'; n?: number }
	/** "The players cannot place more than 3 progress on the current quest this round." */
	| { s: 'questCap'; n: number }
	/** "each enemy engaged with you adds its [threat] to the total [threat] in the staging area" (this round) */
	| { s: 'engagedThreat' }
	| { s: 'burden'; to: 'shuffle' | 'top' | 'reveal' }
	/** "Attach An Evil Wound to the Ring-bearer." (a card already in play or set aside) */
	| { s: 'attachNamed'; name: string; to: Ref }
	/** "reduce the Ring-bearer's [willpower], [attack], and [defense] to 0 until the end of the round" */
	| { s: 'zero'; to: Ref; stats: Stat[]; until?: 'phase' }
	| { s: 'untuck'; /** …engaged with the first player. */ first?: boolean }
	/** The Council of Elrond: 4 faceup cards; the first player plays 1 for free, 1 goes to hand, 1 is discarded, 1 is shuffled in. */
	| { s: 'council' }
	/** "reveals cards from the encounter deck until there is at least X [threat] in the staging area" */
	| { s: 'revealUntil'; n: Amt }
	/** The Ring-bearer goes under Watcher in the Water / comes back exhausted with 1 damage. */
	| { s: 'takeBearer'; by: string }
	| { s: 'freeBearer' }
	/** "The players as a group must discard X allies from play." */
	| { s: 'groupDiscard'; n: Amt; f: Filter }
	/** A set-aside card comes into play engaged with you. */
	| { s: 'asideIn'; name: string }
	/** "Undefended damage from this attack must be assigned to the active location." */
	| { s: 'undefActive' }
	/** Search the encounter deck, discard pile and victory display for a card by name and add it to the staging area. */
	| { s: 'fetchNamed'; name: string }
	| { s: 'advance'; n?: number; random?: boolean }
	| { s: 'setUndefended' }
	/** "Each player adds 1 different location to the staging area." */
	| { s: 'ownLocation' }
	/** One-card rules of Breaking of the Fellowship (run in engine.ts `breaking()`). */
	| { s: 'breaking'; do: Breaking; n?: number }
	/** "Any player may trigger this response": once somebody has, the others aren't asked. */
	| { s: 'anyOnce' }
	/** "Loses all keywords for the remainder of the game." */
	| { s: 'loseKw'; to: Ref }
	/** "Attach to the Balrog (even if out of play)": waits for him if need be. */
	| { s: 'attachFar'; name: string }
	/** The double-sided card shows this side now: tokens gone, a new card in play. */
	| { s: 'flip'; to: 'Gollum' | 'Smeagol'; exhaust?: boolean }
	/** Cards in the victory display: all of them shuffled into the encounter deck / a random one back to the staging area. */
	| { s: 'fromVictory'; f: Filter; to: 'deck' | 'staging' }
	/** This treachery goes to that enemy as a shadow card, if it's in play. */
	| { s: 'shadowSelf'; name: string }
	/** The Passing of the Grey Company (engine.ts `grey()`): Overcome by Fear dealt out / attached to your threat dial / set aside again, every hand discarded, no cards played this phase, no Phantom for this attack. */
	| { s: 'grey'; do: 'setup' | 'fear' | 'calm' | 'hands' | 'noPlay' | 'solid' }
	/** Cancels the effect about to resolve. */
	| { s: 'cancel'; what: 'wr' | 'shadow' }
	/** The Battle of the Pelennor Fields: `pelennor()` in engine.ts. */
	| { s: 'pelennor'; do: 'esquires' | 'retreat' | 'home' | 'orc' | 'fleet' }
	/** The Tower of Cirith Ungol (engine.ts `ungol()`): the Ring-bearer under Topmost Chamber, the enemy just discarded and its copy, The Two Watchers' other side, the attack turned on another enemy, the whole hand discarded. */
	| { s: 'ungol'; do: 'chamber' | 'copy' | 'flip' | 'turn' | 'hand' }

	/** A Fortitude test (engine.ts `fort()`): `cards` more encounter cards, `ring` more Eyes if The One Ring is exhausted. */
	| { s: 'fort'; cards?: number; ring?: number; pass?: Step[]; fail?: Step[] }
	/** Embassy from The Dark Tower: 4 player cards paired with 4 encounter cards (engine.ts `embassy()`). */
	| { s: 'embassy' }
	/** The cards being spoken of (again). */
	| { s: 'them'; uids: number[] }
	/** "This attack deals no damage." */
	| { s: 'noHarm' }
	/** An event that costs X: say how much and pay it. */
	| { s: 'payX' }
	/** Look at the top N cards of a player's deck: 1 to its owner's hand, the rest back on top in any order. */
	| { s: 'lookTop'; n: Amt }
	/** The topmost card like this in any player's discard pile goes to his hand. */
	| { s: 'fromDiscard'; f: Filter }
	/** A card chosen from a discard pile (`any`: any player's) goes to your hand, or into play under your / its owner's control. `x`: its cost is what was paid for X. */
	| { s: 'fromPile'; f: Filter; any?: boolean; to: 'hand' | 'play'; owner?: boolean; x?: boolean }
	/** The chosen player's discard pile is shuffled into his deck. */
	| { s: 'discardIn' }
	/** Another player takes control of this card ("that player" from here on). */
	| { s: 'giveSelf' }
	/** That enemy (`all`: every enemy engaged with him) can't attack that player this phase. */
	| { s: 'truce'; all?: boolean }
	/** That player may declare any number of defenders against each attack this phase. */
	| { s: 'together' }
	/** Exhaust a character of yours: it attacks an enemy it can reach, right now. */
	/** `hero`: only a hero (Battle-Fury). `self`: the card itself attacks (Haldir); `that`: the character just exhausted (Hands Upon the Bow); `where`: only enemies not engaged with you / in the staging area. */
	| { s: 'quickStrike'; hero?: boolean; self?: boolean; that?: boolean; where?: 'away' | 'staging'; bonus?: number; /** Against the enemy of the attack that set it off. */ back?: boolean; defLess?: number; /** The attached hero, against "that enemy". */ rider?: boolean; /** Great Yew Bow: the attached hero, against an enemy in the staging area. */ bow?: boolean }
	/** Ready a character of the player the trigger was about. */
	| { s: 'readyOf' }
	/** Return the attachments of the character that left to their owners' hands. */
	| { s: 'recover' }
	/** Defenders of Gondor. */
	| { s: 'gondor'; do: 'pillars' | 'emyn' | 'helm' | 'foehammer' }
	/** Elves of Lórien. */
	| { s: 'lorien'; do: 'host' | 'tree' | 'discount' | 'wingfoot' | 'nenya' | 'vilya' | 'archer' | 'thranduil' | 'cirdan' }
	/** Look at the shadow card that enemy was just dealt. */
	| { s: 'peekShadow' }
	/** "Put X into play from your hand": offered while it is in your hand (engine.ts `collect()`). */
	| { s: 'putSelf' }
	/** Dwarves of Durin (engine.ts `decked()`): what a card does when it is discarded from your deck. */
	| { s: 'decked'; do: 'play' | 'cache' | 'pipe'; ids?: string[] }
	/** Dori: the damage a hero was just assigned moves here. */
	| { s: 'takeDamage' }
	/** Dori: his [defense] is added to the defending hero's for this attack. */
	| { s: 'addDefense' }
	/** King Under the Mountain: 1 of the top 2 cards to hand, discard the other. */
	| { s: 'takeOne' }
	/** A resource icon until the end of the phase. */
	| { s: 'icon'; sphere: string }
	/** Famous heroes' own abilities (`heroStep()` in engine.ts). `name`: "If that hero is Legolas". */
	| { s: 'hero'; do: 'namesake' | 'title' | 'readyTitle' | 'sweep' | 'startThreat' | 'nurn' | 'rally' | 'unharmed' | 'bilbo' | 'bilboHit' | 'sam' | 'thengel' | 'grima' | 'unreveal' | 'caldara' | 'imrahil' | 'sendBack' | 'paidStrike'; name?: string; stat?: Stat; n?: number }
	/** Bombur: -1 [threat] on a location (none at all on an Underground one). */
	| { s: 'quiet' }
	/** Longbeard Elder, after looking at the top encounter card. */
	| { s: 'elder' }
	/** Choose a card in your discard pile and shuffle it into your deck. */
	| { s: 'shuffleBack' }
	/** Fili and Kili: search your deck for him and put him into play. */
	| { s: 'fetchPlay'; name: string }
	/** Zigil Miner: name a number. */
	| { s: 'zigil' }
	/** A Very Good Tale. */
	| { s: 'tale' }
	/** Erebor Guard: discard from your deck to play it for less? */
	| { s: 'offerLess'; id: string }
	| { s: 'whoPays'; id: string; less: number; top: boolean }
	/** Leadership allies with their own steps (Rosie Cotton, Messenger Raven, Wiglaf). */
	| { s: 'ally'; do: 'lindir' | 'scout' | 'rosie' | 'raven' | 'wiglaf' | 'wiglafPay' | 'maggot' | 'beechbone' | 'azain' | 'guardian' | 'emissary' | 'hunter' | 'windlord' | 'bear' | 'elfhelm' | 'knight' | 'nest' | 'honour' | 'honour5' | 'skin' | 'sentry' | 'nori' | 'soldier' | 'landroval' | 'smith' | 'bofur' | 'emery' | 'jeweler' | 'arrive' | 'anyCtl' | 'bury1' | 'gaze' | 'weave' | 'trade' | 'path' | 'tinker' | 'jubayr' | 'derufin' | 'fisher' | 'linhir' | 'lamp' | 'mount' | 'settler' | 'gaffer' | 'firyal' | 'lamedon' | 'tracker' | 'gildor' | 'messenger' | 'ghan' | 'faramir' | 'trader' | 'ravenhill' | 'explorer' | 'master' | 'hound' | 'robin' | 'isengard' | 'mablung' | 'woodSentry' | 'athelas' | 'pipeUnder' | 'longbowPay' | 'longbow' | 'hunch' | 'almanac' | 'ambush' | 'mend' }
	| { s: 'rohan'; do: 'arrow' | 'hirgon' | 'wait' | 'oath' | 'lothiriel' | 'home' | 'muster' | 'leave' | 'swap' | 'forth' | 'outrider' | 'spill' | 'charge' | 'spent' | 'bury' }

export interface Ctx {
	/** The card's name (its own references become "this"). */
	name: string
	/** Shadow effect (attacking enemy / defending player make sense). */
	shadow?: boolean
	/** Player card (you = its controller). */
	player?: boolean
	/** The card is an attachment ("attached hero"). */
	attachment?: boolean
	/** The card defines X somewhere in its text. */
	x?: boolean
	/** Number of players (for "X is the number of players"). */
	players: number
}

const NUM: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10 }
const num = (s: string | undefined): number | null => (s == null ? null : NUM[s.toLowerCase()] ?? (/^\d+$/.test(s) ? Number(s) : null))
const STAT: Record<string, Stat> = { willpower: 'will', attack: 'atk', defense: 'def', threat: 'threat', 'hit points': 'hp' }

/** "each exhausted character you control" → Filter. */
export function filterOf(t: string, ctx: Ctx): Filter | null {
	let s = t.trim().toLowerCase().replace(/\b(ally|enemy|hero|character|location) card\b/g, '$1')
	const f: Filter = {}
	const strip = (re: RegExp, set: () => void) => {
		if (re.test(s)) {
			set()
			s = s.replace(re, ' ').replace(/\s+/g, ' ').trim()
		}
	}
	strip(/\b(?:he|you|they) committed to (?:the|a) quest\b/, () => {
		f.committed = true
		f.ctl = 'you'
	})
	strip(/\b(?:controlled by|that) each player with a threat of (\d+) or higher(?: controls)?\b/, () => {
		f.threatAtLeast = Number(/threat of (\d+)/.exec(s)![1])
	})
	strip(/\bhe controls\b|\bthey control\b|\byou control\b|\bthat player controls\b|\bcontrolled by that player\b|\bhe owns\b/, () => (f.ctl = 'you'))
	strip(/\bwith at least (\d+) resources? in (?:its|his|her) resource pool\b/, () => (f.minRes = Number(/at least (\d+) resources?/.exec(s)![1])))
	const other = /\bwith a title other than (.+)$/.exec(s)
	if (other) {
		f.not = other[1].trim()
		s = s.slice(0, other.index).trim()
	}
	strip(/\s?\(?\bexcluding ([a-z]+)\)?/, () => (f.not = /excluding ([a-z]+)/.exec(s)![1]))
	strip(/\bwithout this(?: card)? attached\b/, () => (f.without = { name: ctx.name || 'this' }))
	strip(/\bwithout ([a-z][\w'-]*-[\w'-]+|[a-z][\w']+ [a-z][\w']+) attached\b/, () => {
		f.without = { name: /\bwithout (.+?) attached\b/.exec(s)![1] }
	})
	strip(/\bnon-([a-z]+)(?= characters?\b)/, () => {
		const w = /\bnon-([a-z]+)/.exec(s)![1]
		if (w !== 'unique' && w !== 'objective') f.nonTrait = w[0].toUpperCase() + w.slice(1)
	})
	strip(/\bwithout an? (?:attached )?([a-z]+)(?: card)?(?: attached)?\b/, () => {
		const w = /\bwithout an? (?:attached )?([a-z]+)/.exec(s)![1]
		f.without = { trait: w }
	})
	strip(/\bwith an? ([a-z]+) attachment\b/, () => (f.with = { trait: /\bwith an? ([a-z]+) attachment\b/.exec(s)![1] }))
	strip(/\b(?:with|that has) an? (?:attached )?([a-z]+)(?: cards?)? attached\b|\bwith an attached ([a-z]+)(?: card)?\b/, () => {
		const w = /\b(?:with|that has) an? (?:attached )?([a-z]+)/.exec(s)![1]
		f.with = { trait: w }
	})
	strip(/^(?:(?:the|a|an|each|1|one) )?engaged (?=.*\benem)/, () => (f.zone = 'engaged'))
	strip(/\b(?:in play )?with no progress(?: tokens?)?(?: on (?:it|them))?\b/, () => (f.noProgress = true))
	strip(/\bin play\b|\bcurrently\b/, () => {})
	strip(/\bthat (?:is|are) not (?:currently )?committed to (?:a|the) quest\b|\bnot committed to (?:a|the) quest\b/, () => (f.notCommitted = true))
	strip(/\bthe defending player controls\b|\bcontrolled by the defending player\b/, () => (f.ctl = 'defending'))
	strip(/\bin the staging area\b/, () => (f.zone = 'staging'))
	strip(/\bengaged with (?:you|him|them)\b/, () => {
		f.zone = 'engaged'
		f.ctl = 'you'
	})
	strip(/\bnot engaged with (?:a|any) player\b/, () => (f.zone = 'loose'))
	strip(/\bengaged with (?:a|any) player\b/, () => (f.zone = 'engaged'))
	strip(/\bengaged with that player\b/, () => {
		f.zone = 'engaged'
		f.ctl = 'you'
	})
	strip(/\bwith (?:the )?(ranged|sentinel)(?: keyword)?\b|^(?:an? )?(?=(?:ranged|sentinel) character)/, () => {
		f.kw = /ranged/.test(s) ? 'Ranged' : 'Sentinel'
		s = s.replace(/\b(ranged|sentinel) (?=character)/, '')
	})
	strip(/\bthat (?:is|are) committed to (a|the) quest\b|\bcurrently committed to (a|the) quest\b|\bcommitted to (a|the|that) quest\b|\bquesting\b/, () => (f.committed = true))
	strip(/\bwith (\d+) \[(willpower|attack|defense|threat)\](?: or (less|fewer|more|greater))?/, () => {
		const q = /\bwith (\d+) \[(willpower|attack|defense|threat)\](?: or (less|fewer|more|greater))?/.exec(s)!
		f.statIs = { stat: STAT[q[2]] as StatKey, n: Number(q[1]), op: !q[3] ? '=' : /less|fewer/.test(q[3]) ? '<=' : '>=' }
	})
	strip(/\bnon-\[(\w+)\]\s?/, () => (f.nonSphere = /\bnon-\[(\w+)\]/.exec(s)![1].replace(/^./, (c) => c.toUpperCase())))
	strip(/\b(?:that (?:is|are) )?not unconscious\b/, () => (f.ko = false))
	strip(/\bunconscious\b/, () => (f.ko = true))
	strip(/\bpoisoned\b/, () => (f.poisoned = true))
	strip(/\bexhausted\b/, () => (f.exhausted = true))
	strip(/\bready\b/, () => (f.ready = true))
	strip(/\bdamaged\b/, () => (f.damaged = true))
	strip(/\bnon-unique\b/, () => (f.common = true))
	strip(/\[(leadership|lore|spirit|tactics)\]/, () => {
		const sp = /\[(leadership|lore|spirit|tactics)\]/.exec(s)![1]
		f.sphere = sp[0].toUpperCase() + sp.slice(1)
	})
	strip(/\bcontrolled by the (?:first|1st) player\b|\bthe first player controls\b/, () => (f.first = true))
	strip(/\bthe players control\b/, () => {})
	strip(/\bunique\b/, () => (f.unique = true))
	strip(/\bnon-treasure,?\s?/, () => {})
	strip(/\bnon-objective\b/, () => (f.nonObjective = true))
	strip(/^another\s+/, () => (f.other = true))
	strip(/^(the|a|an|each|target|1|one)\s+/, () => {})
	if (/^quests?(?: stages?| cards?)?$/.test(s)) return { ...f, type: 'quest' }
	const tm = /^(?:([a-z\u00C0-\u024F][\w\u00C0-\u024F'-]*(?: or [a-z\u00C0-\u024F][\w\u00C0-\u024F'-]*)?)\s+)?(characters?|heroe?s?|allies|ally|enemies|enemy|locations?|attachments?|treachery|treacheries|events?|objectives?|cards?)$/i.exec(s)
	// "1 Stone-giant": a card by its name
	if (!tm) return isCardName(s) && !/\s(?:or|and)\s/.test(s) ? { ...f, type: 'card', name: s } : null
	const noun = tm[2].toLowerCase()
	f.type = noun.startsWith('char') ? 'character' : noun.startsWith('her') ? 'hero' : noun.startsWith('all') ? 'ally' : noun.startsWith('enem') ? 'enemy' : noun.startsWith('loc') ? 'location' : noun.startsWith('att') ? 'attachment' : noun.startsWith('trea') ? 'treachery' : noun.startsWith('eve') ? 'event' : noun.startsWith('obj') ? 'objective' : 'card'
	if (tm[1]) {
		const w = tm[1].toLowerCase()
		if (w === 'questing') f.committed = true
		else if (['current', 'other', 'single', 'different', 'non-unique'].includes(w)) {
			/* ignore */
		} else if (w === 'engaged') f.zone = 'engaged'
		else if (w === 'restricted') f.kw = 'Restricted'
		else if (!w.split(' or ').every(isTrait)) return null
		else f.trait = w
				.split(' or ')
				.map((x) => canonTrait(x) ?? x[0].toUpperCase() + x.slice(1))
				.join('|')
	}
	void ctx
	return f
}

/** A reference to one or more cards. */
function refOf(t0: string, ctx: Ctx): Ref | null {
	const t = t0.trim().replace(/^the\s+/i, (m) => m).replace(/\.$/, '')
	const lo = t.toLowerCase()
	if (/^(it|him|her|them)$/.test(lo)) return { r: 'it' }
	if (lo === 'this' || lo === 'this card' || lo === 'this enemy' || lo === 'this location' || lo === 'this character' || lo === 'this hero' || lo === 'this ally' || lo === 'itself' || lo === 'himself') return { r: 'self' }
	if (/^(that|the chosen|the same) (character|hero|ally|enemy|location|card)$/.test(lo) || lo === 'them' || lo === 'those characters') return { r: 'that' }
	// "that Stone-giant", "that Troll"
	if (/^(?:that|the chosen) [a-z][\w'-]*$/.test(lo) && (isCardName(lo.replace(/^\w+ /, '')) || isTrait(lo.replace(/^\w+ /, '')))) return { r: 'that' }
	if (/^(the )?attached (hero|character|ally|enemy|location|card)$/.test(lo)) return { r: 'attached' }
	if (/^(the )?attacking enemy$/.test(lo)) return { r: 'attacker' }
	if (/^(the )?defending character$/.test(lo)) return { r: 'defender' }
	if (/^(the |an )?active location$/.test(lo)) return { r: 'active' }
	if (/^each active location$/.test(lo)) return { r: 'active', each: true }
	if (/^(the )?ring-bearer$/.test(lo)) return { r: 'ringBearer' }
	if (/^(the )?current quest( card)?$/.test(lo) || lo === 'the main quest' || lo === 'the current main quest' || lo === 'that quest' || lo === 'the quest') return { r: 'quest' }
	if (/^each enemy and each location\b/.test(lo)) {
		const f = filterOf('card' + lo.replace(/^each enemy and each location/, ''), ctx)
		return f ? { r: 'each', f: { ...f, type: 'card' } } : null
	}
	const each = /^(each|all)\s+(.*)$/i.exec(t)
	if (each) {
		const f = filterOf(each[2], ctx)
		return f ? { r: 'each', f } : null
	}
	const one = /^(a|an|target|1|one|another|up to \w+)\s+(.*)$/i.exec(t)
	if (one) {
		const up = /^up to (\w+)$/i.exec(one[1])
		const f = filterOf(one[2], ctx)
		return f ? { r: 'choose', f, n: up ? num(up[1]) ?? 1 : 1 } : null
	}
	const two = /^(\w+)\s+(.*)$/i.exec(t)
	if (two && num(two[1]) && num(two[1])! > 1) {
		const f = filterOf(two[2], ctx)
		return f ? { r: 'choose', f, n: num(two[1])! } : null
	}
	if (/^[A-Z][\w'’ -]+$/.test(t)) return { r: 'named', name: t }
	return null
}

const STEP_RE: [RegExp, (m: RegExpExecArray, ctx: Ctx) => Step | Step[] | null][] = [
	[/^(?:Then, )?discard a shadow card from another enemy engaged with the defending player\.?$/i, () => [{ s: 'dropShadow' }]],
	// Ever Onward, Fresh Tracks
	[/^That player does not raise his threat\.?$/i, () => [{ s: 'lead', do: 'spare' }]],
	[/^Players ignore that enemy while making engagement checks this round\.?$/i, () => [{ s: 'lasting', to: { r: 'that' }, eff: [{ e: 'no', act: 'check' }], until: 'round' }]],
	[/^reduce the cost of the next D[uú]nedain ally you play this phase by 1 for each enemy engaged with you\.?$/i, () => [{ s: 'heir' }]],
	// Guthwinë
	[/^return a (Rohan|Gondor) ally from your discard pile to your hand\.?$/i, (m) => [{ s: 'fromPile', f: { type: 'ally', trait: m[1] }, to: 'hand' }]],
	// Aragorn, Gimli, Legolas, Boromir
	[/^if that hero is (Legolas|Gimli), he gets \+1 ?\[(willpower|attack)\] until the end of the phase$/i, (m) => ({ s: 'hero', do: 'namesake', name: m[1], stat: STAT[m[2].toLowerCase()], n: 1 })],
	[/^choose an enemy not engaged with you and engage that enemy$/i, () => ({ s: 'engage', to: { r: 'choose', f: { type: 'enemy', apart: true }, n: 1 }, who: 'you' })],
	[/^search your collection for a Title attachment with a printed cost of 1 and attach it to this$/i, () => ({ s: 'hero', do: 'title' })],
	[/^ready a Title attachment with a printed cost of 1 attached to this$/i, () => ({ s: 'hero', do: 'readyTitle' })],
	[/^deal (\d+) damage to each enemy engaged with a single player$/i, (m) => ({ s: 'hero', do: 'sweep', n: Number(m[1]) })],
	[/^reduce your threat to your starting threat level$/i, () => ({ s: 'hero', do: 'startThreat' })],
	// the Hobbit heroes: Merry, Frodo (Spirit), Bilbo (Mount Gundabad)
	[/^ready another character that participated in that attack$/i, () => ({ s: 'hero', do: 'rally' })],
	[/^cancel the damage and instead raise your threat by the amount of damage (?:he|she) would have been dealt$/i, () => ({ s: 'hero', do: 'unharmed' })],
	[/^if the players quest successfully, deal 1 damage to that enemy \(2 damage instead if it is guarding a card\)$/i, () => ({ s: 'hero', do: 'bilbo' })],
	// "that character's controller …" (Lieutenant of Orthanc), "its owner …" (Ring-wall): the player the event names
	[/^(?:that (?:character|hero|ally)'s controller|its owner) (?:must )?(discards .+)$/i, (m, c) => {
		const a = parseSentence(m[1].replace(/^discards/i, 'Discard').replace(/\bhis\b/g, 'your').replace(/\ba random card\b/i, '1 random card'), c)
		return a && !a.some((x) => x.s === 'manual') ? { s: 'perPlayer', who: 'that', steps: a } : null
	}],
	[/^this makes an additional attack against you after this one$/i, () => ({ s: 'extraAttack' })],
	// The Uruk-hai: Captives (removeInst() puts Grishnákh's back)
	[/^each player chooses 1 non-\[fellowship\] hero he controls to be a Captive\b.*$/i, () => ({ s: 'captive', do: 'take' })],
	[/^the first player attaches 1 of the Captives to (?:him|this)$/i, () => ({ s: 'captive', do: 'attach' })],
	[/^if this is defeated, place the attached Captive faceup underneath To Isengard$/i, () => []],
	// Thrór's Key: what it gains is read by keyed() in rules.ts
	[/^while attached to a location, thr.r's key gains: "treat attached location's printed text box as blank, except for traits\."$/i, () => []],
	// Mirror of Galadriel: searching the top of the deck shuffles it already
	[/^shuffle the rest back into your deck$/i, () => []],
	[/^deal (\d+) damage to the attached Captive$/i, (m) => ({ s: 'captive', do: 'hurt', n: Number(m[1]) })],
	[/^the players cannot place more than (\d+) progress on the current quest this round$/i, (m) => ({ s: 'questCap', n: Number(m[1]) })],
	// (stageBlocked() keeps to it)
	[/^the players cannot defeat this stage while .+ is in play$/i, () => []],
	[/^until the end of the round, each enemy engaged with you adds its \[threat\] to the total \[threat\] in the staging area$/i, () => ({ s: 'engagedThreat' })],
	// "increase the pursuit value by 1 to place 1 progress on Wold of Rohan"
	[/^(increase the pursuit value by \d+) to (?!travel)(.+)$/i, (m, c) => {
		const a = parseSentence(m[1], c)
		const b = parseSentence(m[2][0].toUpperCase() + m[2].slice(1), c)
		return a && b && [...a, ...b]
	}],
	// players choosing cards ("The first player chooses 1 character currently committed to a quest.")
	[/^(the first player|each player|the defending player|the player with the highest threat) (?:must )?chooses? (?:and (exhaust|discard)s? )?(1|a|an|one) (.+)$/i, (m, c) => {
		const f = filterOf(m[4], c)
		if (!f) return null
		const by: Who = /first/i.test(m[1]) ? 'first' : /each/i.test(m[1]) ? 'each' : /defending/i.test(m[1]) ? 'defending' : 'highest'
		// (King Spider: "must choose and exhaust 1 character")
		const s = (m[2]?.toLowerCase() ?? 'pick') as 'exhaust' | 'discard' | 'pick'
		return { s, to: { r: 'choose', f: by === 'each' && f.type !== 'enemy' && f.type !== 'location' ? { ...f, ctl: f.ctl ?? 'you' } : f, n: 1, by } }
	}],
	[/^choose a player$/i, () => ({ s: 'pickPlayer', who: 'choose' })],
	[/^cancel (?:the )?"?'?when revealed'?"? effects? of (?:a|an|that|the) (?:encounter |treachery )?card(?: that was)?(?: just)?(?: revealed)?(?: (?:from|by) the encounter deck)?$/i, () => ({ s: 'cancel', what: 'wr' })],
	[/^cancel (?:a|the) shadow effects?(?: of a card)?(?: just)?(?: triggered)?(?: during (?:combat|an attack)(?: that attached (?:hero|character) is defending)?)?$/i, () => ({ s: 'cancel', what: 'shadow' })],
	[/^that enemy cannot attack you this round$/i, () => ({ s: 'lasting', to: { r: 'that' }, eff: [{ e: 'no', act: 'attack' }], until: 'round' })],
	[/^(?:the players|you|they) (?:have )?(win|won|lose|lost)(?: the game)?$/i, (m) => ({ s: 'end', win: /^w/i.test(m[1]) })],
	[/^(?:its controller|the controlling player) is eliminated(?: from the game)?$/i, () => ({ s: 'eliminate', who: 'you' })],
	[/^any player may trigger this (?:action|ability|response)$/i, () => ({ s: 'note', text: '' })],
	[/^(?:discard|remove) this (?:card )?(?:from play|from the game)$/i, () => ({ s: 'discard', to: { r: 'self' } })],
	[/^(?:then,? )?shuffle (?:your deck|the (?:other|remaining|rest of the) (?:searched )?cards back into (?:your|his|their owners'?) decks?)$/i, () => ({ s: 'shuffleDeck', who: 'you' })],
	[/^the players must (?:find and )?defeat .+ to win(?: this game)?$/i, (m) => ({ s: 'note', text: `Remember: ${m[0]}.` })],
	[/^discarded objective cards are returned to the staging area$/i, () => ({ s: 'note', text: '' })],
	[/^discard all attachments you control$/i, (_m, c) => ({ s: 'discard', to: { r: 'each', f: { type: 'attachment', ctl: c.shadow ? 'defending' : 'you' } } })],
	[/^(?:choose and )?discard (?:an|1|a|one) (non-?objective )?attachments? you control$/i, (m, c) => ({ s: 'discard', to: { r: 'choose', f: { type: 'attachment', ctl: c.shadow ? 'defending' : 'you', nonObjective: !!m[1] }, n: 1, by: c.shadow ? 'defending' : 'you' } })],
	[/^deal (\w+) shadow cards? to (?:this attacker|the attacking enemy|attacking enemy)$/i, (m) => Array.from({ length: num(m[1]) ?? 1 }, () => ({ s: 'extraShadow', to: { r: 'attacker' } }) as Step)],
	[/^that player draws (\w+) cards?$/i, (m) => ({ s: 'draw', who: 'that', n: num(m[1]) ?? 1 })],
	[/^that player (?:reduces|lowers) his threat by (\w+)$/i, (m) => ({ s: 'threat', who: 'that', n: -(num(m[1]) ?? 0) })],
	[/^each player raises his threat by (\w+) for each character he controls that is not (?:currently )?committed to (?:a|the) quest$/i, (m) => ({ s: 'threatPer', who: 'each', n: num(m[1]) ?? 1, per: 'uncommitted' })],
	[/^raise your threat by (\w+) for each enemy engaged with you$/i, (m, c) => ({ s: 'threatPer', who: c.shadow ? 'defending' : 'you', n: num(m[1]) ?? 1, per: 'enemiesEngaged' })],
	[/^(?:the )?defending player raises his threat by the number of enemies (?:with which he is engaged|engaged with him)$/i, () => ({ s: 'threatPer', who: 'defending', n: 1, per: 'enemiesEngaged' })],
	[/^defending character does not count its \[defense\](?: for this attack)?$/i, () => ({ s: 'noDefense', to: { r: 'defender' } })],
	[/^until the end of the phase, raise the total \[threat\] in the staging area by (\w+)$/i, (m) => ({ s: 'stagingThreat', n: num(m[1]) ?? 1 })],
	[/^discard the top (\w+) cards? of your deck$/i, (m) => ({ s: 'discardTop', who: 'you', n: num(m[1]) ?? 1 })],
	[/^look at the top card of the encounter deck(?:\. you may (?:move|put|place) (?:that card|it) (?:on|to) the bottom of the (?:encounter )?deck)?$/i, (m) => ({ s: 'peekEnc', n: 1, mayBottom: /bottom/i.test(m[0]) })],
	[/^look at the top (\w+) cards of the encounter deck$/i, (m) => ({ s: 'peekEnc', n: num(m[1]) ?? 1, mayBottom: false })],
	[/^(?:players cannot|the players, as a group, cannot|players may not|once there are no enemies in play)\b.*$/i, (m) => ({ s: 'note', text: `Remember: ${m[0]}.` })],
	// the text itself is read by rules.ts once the card is attached
	[/^\(?counts as an? [\w ,]+ attachment with the text:?,? .*\)?$/i, () => ({ s: 'note', text: '' })],
	[/^\(the chosen character does not ready\.?\)$/i, () => ({ s: 'note', text: '' })],
	[/^each player reveals (?:1|one|an) cards? from the top of the encounter deck,? and adds it to the staging area$/i, () => ({ s: 'reveal', n: 1, perPlayer: true })],
	[/^reveal (\w+) (?:additional )?(?:encounter )?cards?(?: from the encounter deck)?(?: per player)?(?:,)? and add (?:them|it) to the staging area$/i, (m) => ({ s: 'reveal', n: num(m[1]) ?? 1, perPlayer: /per player/i.test(m[0]) })],
	[/^reveal (\w+) additional cards? from the encounter deck$/i, (m) => ({ s: 'reveal', n: num(m[1]) ?? 1 })],
	[/^search the encounter deck for (?:1|a|an) (.+?) \(if (?:one|it) is not already in play\),? and (?:place|add|put) it (?:in|into|to) the staging area$/i, (m) => ({ s: 'searchEnc', what: m[1], to: 'staging', who: 'first', discardToo: false })],
	// choosing a card for the next sentence ("Choose a location. Place 1 progress token on that location.")
	[/^choose (?:a|an|1|one|target) (.+)$/i, (m, c) => {
		const to = refOf('a ' + m[1], c)
		return to && to.r === 'choose' ? { s: 'pick', to } : null
	}],
	// threat
	[/^(?:each player )?raises? (?:his|their) threat by (\w+)$/i, (m) => ({ s: 'threat', who: 'each', n: num(m[1]) ?? 0 })],
	[/^raise each player's threat by (\w+)$/i, (m) => ({ s: 'threat', who: 'each', n: num(m[1]) ?? 0 })],
	[/^each player raises his threat by (\w+)$/i, (m) => ({ s: 'threat', who: 'each', n: num(m[1]) ?? 0 })],
	[/^raise your threat by (\w+)$/i, (m, c) => ({ s: 'threat', who: c.shadow ? 'defending' : 'you', n: num(m[1]) ?? 0 })],
	[/^raise (?:the )?defending player's threat by (\w+)$/i, (m) => ({ s: 'threat', who: 'defending', n: num(m[1]) ?? 0 })],
	[/^the first player raises his threat by (\w+)$/i, (m) => ({ s: 'threat', who: 'first', n: num(m[1]) ?? 0 })],
	[/^(?:reduce|lower) your threat by (\w+)$/i, (m) => ({ s: 'threat', who: 'you', n: -(num(m[1]) ?? 0) })],
	[/^each player (?:reduces|lowers) his threat by (\w+)$/i, (m) => ({ s: 'threat', who: 'each', n: -(num(m[1]) ?? 0) })],
	[/^(?:choose a player\. )?that player (?:reduces|lowers) his threat by (\w+)$/i, (m) => ({ s: 'threat', who: 'choose', n: -(num(m[1]) ?? 0) })],
	// cards
	[/^draw (\w+) cards?$/i, (m) => ({ s: 'draw', who: 'you', n: num(m[1]) ?? 1 })],
	[/^(?:you may )?draw (\w+) cards?$/i, (m) => ({ s: 'draw', who: 'you', n: num(m[1]) ?? 1 })],
	[/^each player (?:may )?draws? (\w+) cards?$/i, (m) => ({ s: 'draw', who: 'each', n: num(m[1]) ?? 1 })],
	[/^the first player (?:may )?draws? (\w+) cards?$/i, (m) => ({ s: 'draw', who: 'first', n: num(m[1]) ?? 1 })],
	[/^choose a player\.? that player draws (\w+) cards?$/i, (m) => ({ s: 'draw', who: 'choose', n: num(m[1]) ?? 1 })],
	[/^choose a player to draw (\w+) cards?$/i, (m) => ({ s: 'draw', who: 'choose', n: num(m[1]) ?? 1 })],
	[/^that player draws (\w+) cards?$/i, (m) => ({ s: 'draw', who: 'choose', n: num(m[1]) ?? 1 })],
	[/^each player discards all event cards in his hand$/i, () => ({ s: 'discardEvents', who: 'each' })],
	[/^discard (\w+) random cards? from your hand$/i, (m, c) => ({ s: 'discardRandom', who: c.shadow ? 'defending' : 'you', n: num(m[1]) ?? 1 })],
	[/^the first player (?:must )?discards? (\w+) cards? from his hand at random$/i, (m) => ({ s: 'discardRandom', who: 'first', n: num(m[1]) ?? 1 })],
	[/^discard (\w+) random cards? from each player's hand$/i, (m) => ({ s: 'discardRandom', who: 'each', n: num(m[1]) ?? 1 })],
	[/^each player discards (\w+) (?:random )?cards? (?:at random )?from his hand(?: at random)?$/i, (m) => ({ s: 'discardRandom', who: 'each', n: num(m[1]) ?? 1 })],
	// resources
	[/^add (\w+) resources? to (.+?)(?:'s|') resource pool$/i, (m, c) => {
		const who = m[2].trim()
		const to = /^(his|her|its|this hero)$/i.test(who) ? { r: 'self' as const } : /^that hero$/i.test(who) ? { r: 'that' as const } : /^(the )?attached hero$/i.test(who) ? { r: 'attached' as const } : /^(a|1) hero$/i.test(who) ? { r: 'choose' as const, f: { type: 'hero' as const }, n: 1 } : /^each hero$/i.test(who) ? { r: 'each' as const, f: { type: 'hero' as const, ctl: 'you' as const } } : refOf(who, c)
		return to ? { s: 'resource', to, n: num(m[1]) ?? 1 } : null
	}],
	// damage
	[/^deal (\w+) damage to (.+?)(?: \((\w+) damage instead if this attack is undefended\.?\))?$/i, (m, c) => {
		const to = refOf(m[2], c)
		// ("deal X damage": grammar.ts reads the X)
		return to && !/^X$/i.test(m[1]) ? { s: 'damage', to, n: num(m[1]) ?? 1, alt: m[3] ? num(m[3]) ?? undefined : undefined } : null
	}],
	[/^(?:the first player chooses|each player (?:must )?chooses?) (1|one|a) (.+?)\. deal (\w+) damage to (?:that|the chosen) (?:character|hero|ally)$/i, (m, c) => {
		const f = filterOf(m[2], c)
		return f ? { s: 'damage', to: { r: 'choose', f, n: 1, by: /each/i.test(m[0]) ? 'each' : 'first' }, n: num(m[3]) ?? 1 } : null
	}],
	[/^each player deals (\w+) damage to (?:a|1|one) (.+)$/i, (m, c) => {
		const f = filterOf(m[2], c)
		return f ? { s: 'damage', to: { r: 'choose', f: { ...f, ctl: 'you' }, n: 1, by: 'each' }, n: num(m[1]) ?? 1 } : null
	}],
	[/^heal (all|\w+) damage (?:on|from) (.+)$/i, (m, c) => {
		const to = refOf(m[2], c)
		return to ? { s: 'heal', to, n: m[1].toLowerCase() === 'all' ? 'all' : num(m[1]) ?? 1 } : null
	}],
	[/^heal (.+?) of (all|\w+) damage$/i, (m, c) => {
		const to = refOf(m[1], c)
		return to ? { s: 'heal', to, n: m[2].toLowerCase() === 'all' ? 'all' : num(m[2]) ?? 1 } : null
	}],
	// ready / exhaust
	[/^(?:choose and )?ready (.+)$/i, (m, c) => {
		const to = refOf(m[1], c)
		return to ? { s: 'ready', to } : null
	}],
	[/^(?:the first player may choose and ready|the first player may ready) (.+)$/i, (m, c) => {
		const to = refOf(m[1], c)
		return to && to.r === 'choose' ? { s: 'ready', to: { ...to, f: { ...to.f, ctl: 'any' }, by: 'first' } } : null
	}],
	[/^exhaust (.+)$/i, (m, c) => {
		const to = refOf(m[1], c)
		return to ? { s: 'exhaust', to } : null
	}],
	[/^each player (?:must )?(?:choose and )?exhausts? (1|a|one) (.+?)(?: he controls)?$/i, (m, c) => {
		const f = filterOf(m[2], c)
		return f ? { s: 'exhaust', to: { r: 'choose', f: { ...f, ctl: 'you' }, n: 1, by: 'each' } } : null
	}],
	[/^(?:the )?defending player (?:must )?(?:choose and )?exhausts? (1|a|one|2|two) (.+?)(?: he controls)?(?: \((\w+) characters? instead if this attack is undefended\.?\))?$/i, (m, c) => {
		const f = filterOf(m[2], c)
		return f ? { s: 'exhaust', to: { r: 'choose', f: { ...f, ctl: 'defending' }, n: num(m[1]) ?? 1, by: 'defending' }, alt: m[3] ? num(m[3]) ?? undefined : undefined } : null
	}],
	[/^exhaust a character you control$/i, (_m, c) => ({ s: 'exhaust', to: { r: 'choose', f: { type: 'character', ctl: c.shadow ? 'defending' : 'you' }, n: 1, by: c.shadow ? 'defending' : 'you' } })],
	// stat changes
	[/^(.+?) gets? ([+-−]\w+) \[(willpower|attack|defense|threat)\](?: and ([+-−]\w+) \[(willpower|attack|defense|threat)\])?(?: until the end of the (phase|round))?(?: \(([+-−]\w+) \[(?:willpower|attack|defense|threat)\] instead if (?:this attack is )?undefended\.?\))?$/i, (m, c) => {
		const to = refOf(m[1], c)
		if (!to) return null
		const v = (s: string) => {
			const sign = s[0] === '+' ? 1 : -1
			return sign * (num(s.slice(1)) ?? 0)
		}
		const until = (m[6]?.toLowerCase() as 'phase' | 'round') ?? (c.shadow || /attacking enemy/i.test(m[1]) ? 'phase' : 'phase')
		const out: Step[] = [{ s: 'mod', to, stat: STAT[m[3].toLowerCase()], n: v(m[2]), until, alt: m[7] ? v(m[7]) : undefined }]
		if (m[4]) out.push({ s: 'mod', to: out.length && to.r === 'choose' ? { r: 'that' } : to, stat: STAT[m[5].toLowerCase()], n: v(m[4]), until })
		return out
	}],
	// progress
	[/^place (\w+) progress(?: tokens?)? on (.+)$/i, (m, c) => {
		const to = refOf(m[2], c)
		return to ? { s: 'progress', to, n: num(m[1]) ?? 1 } : null
	}],
	[/^remove (all|\w+) progress(?: tokens?)? from (.+)$/i, (m, c) => {
		const to = refOf(m[2], c)
		return to ? { s: 'unprogress', to, n: m[1].toLowerCase() === 'all' ? 'all' : num(m[1]) ?? 1 } : null
	}],
	// encounter deck
	[/^shuffle the encounter deck$/i, () => ({ s: 'shuffleEnc' })],
	[/^(?:then, )?shuffle the encounter deck$/i, () => ({ s: 'shuffleEnc' })],
	[/^shuffle the encounter discard pile (?:back )?into the encounter deck$/i, () => ({ s: 'shuffleDiscardIn' })],
	[/^reveal (\w+) (?:additional )?encounter cards?$/i, (m) => ({ s: 'reveal', n: num(m[1]) ?? 1 })],
	[/^reveal the top card of the encounter deck(?: and add it to the staging area)?$/i, () => ({ s: 'reveal', n: 1 })],
	[/^reveal (\w+) encounter cards? per player$/i, (m) => ({ s: 'reveal', n: num(m[1]) ?? 1, perPlayer: true })],
	[/^each other player reveals an encounter card$/i, () => ({ s: 'reveal', n: 1, eachOther: true })],
	[/^(?:this|this card|it|this enemy|this location|this treachery) gains surge$/i, () => ({ s: 'surge' })],
	[/^discard this card$/i, () => ({ s: 'note', text: 'Discard this card.' })],
	[/^(?:then, )?each player reveals (?:an|1) encounter card$/i, () => ({ s: 'reveal', n: 1, perPlayer: true })],
	// staging / engagement
	// Journey to the Cross-roads
	[/^(?:the first player )?reveals? the top (?:card )?facedown card (?:from under|under|underneath) The Cross-roads and adds? it to the staging area(?: to travel here)?$/i, () => ({ s: 'under', do: 'reveal', who: 'first' })],
	[/^reveal the top facedown card from under The Cross-roads and put it into play engaged with you$/i, () => ({ s: 'under', do: 'reveal', who: 'you', engage: true })],
	[/^put the top card under The Cross-roads into play engaged with you$/i, () => ({ s: 'under', do: 'play', who: 'you' })],
	[/^place (.+?) facedown under (?:The Black Gate|(?:the )?(?:this card|it|this))$/i, (m, c) => {
		const to: Ref | null = /^this card$/i.test(m[1]) ? { r: 'self' } : /attacking enemy$/i.test(m[1]) ? { r: 'attacker' } : anyRef(m[1], c)
		return to && { s: 'gate', to }
	}],
	[/^return (?:the )?attacking enemy to the staging area$/i, () => ({ s: 'toStaging', to: { r: 'attacker' } })],
	[/^(?:add|put) (.+?) (?:in|into|to) the staging area$/i, (m, c) => {
		if (/^(this|it|this card|this enemy|this location)$/i.test(m[1])) return { s: 'toStaging', to: { r: /^it$/i.test(m[1]) ? 'it' : 'self' } }
		const nm = m[1].replace(/^(the )?set[- ]aside (copy of )?/i, '').replace(/^1 copy of /i, '')
		const all = isCardName(nm) ? [nm] : nm.split(/,? and (?:the )?|, (?:the )?/)
		const aside = (x: string): Step | null => {
			if (isCardName(x)) return null
			const n2 = /^(?:each|all|both) (?:set[- ]aside )?(?:cop(?:y|ies) of )(.+)$/i.exec(x)
			if (n2 && isCardName(n2[1])) return { s: 'addSet', f: { type: 'card', name: n2[1] } }
			const f = /set[- ]aside/i.test(m[1]) && /ies$|s$/i.test(x) ? filterOf('a ' + x.replace(/^(?:each|all) /i, '').replace(/ies$/, 'y').replace(/s$/, ''), c) : null
			return f && { s: 'addSet', f }
		}
		if (!all.every((x) => isCardName(x) || aside(x))) return null
		return all.map((x) => aside(x) ?? ({ s: 'addNamed', name: x.replace(/^the /i, ''), to: 'staging' }) as Step)
	}],
	[/^reveal the set[- ]aside (.+)$/i, (m) => (isCardName(m[1].replace(/^copy of /i, '')) ? { s: 'addNamed', name: m[1].replace(/^copy of /i, ''), to: 'staging' } : null)],
	[/^(?:it|this enemy) engages (?:you|the defending player)$/i, (m) => ({ s: 'engage', to: { r: /^it/i.test(m[0]) ? 'it' : 'self' }, who: 'you' })],
	[/^(?:it|this enemy|this card) engages the (?:first player|player with the highest threat)$/i, (m) => ({ s: 'engage', to: { r: /^it/i.test(m[0]) ? 'it' : 'self' }, who: /highest/i.test(m[0]) ? 'highest' : 'first' })],
	[/^attacking enemy makes an additional attack(?: against you)? after this one$/i, () => ({ s: 'extraAttack' })],
	[/^deal (?:the )?(?:attacking enemy|it) (?:another|an additional|1 additional) shadow card$/i, () => ({ s: 'extraShadow', to: { r: 'attacker' } })],
	[/^(?:it|this enemy) makes an immediate attack(?: against (?:you|the first player))?$/i, (m) => ({ s: 'immediateAttack', to: { r: /^it/i.test(m[0]) ? 'it' : 'self' }, who: 'first' })],
	[/^discard (?:an|1|a) (non-?objective )?attachment you control$/i, (m) => ({ s: 'discard', to: { r: 'choose', f: { type: 'attachment', ctl: 'defending', nonObjective: !!m[1] }, n: 1, by: 'defending' } })],
	[/^(?:the )?defending player (?:must )?(?:choose and )?discards? (?:1|an|a|one) (non-?objective )?attachments? he controls$/i, (m) => ({ s: 'discard', to: { r: 'choose', f: { type: 'attachment', ctl: 'defending', nonObjective: !!m[1] }, n: 1, by: 'defending' } })],
	[/^choose and discard (?:1|an|a) attachment from the defending character(?: \(.*\))?$/i, () => ({ s: 'discard', to: { r: 'choose', f: { type: 'attachment', ctl: 'defending' }, n: 1, by: 'defending' } })],
	[/^add (?:this card|it|this enemy|this location) to the victory display$/i, (m) => ({ s: 'victory', to: { r: /^add it/i.test(m[0]) ? 'it' : 'self' } })],
	[/^(?:the )?(?:player with the highest threat(?: level)?|first player|defending player|each player) (?:must )?attach(?:es)? this card to (?:one of his heroes|a hero he controls)(?: \(.*)?$/i, (m) => {
		const by: Who = /highest/i.test(m[0]) ? 'highest' : /first/i.test(m[0]) ? 'first' : /defending/i.test(m[0]) ? 'defending' : 'each'
		const t = /"(.*)"/.exec(m[0])
		return { s: 'attachSelf', to: { r: 'choose', f: { type: 'hero', ctl: 'you' }, n: 1, by }, text: t?.[1] }
	}],
	[/^attach (?:this card|it) to (.+?)(?: \(.*)?$/i, (m, c) => {
		const to = refOf(m[1], c)
		return to ? { s: 'attachSelf', to } : null
	}],
	[/^each player (?:must )?(?:choose|chooses) (1|one|a) (.+?)(?:,)? and removes? (?:that character|it) from the quest(?: \(.*\))?$/i, (m, c) => {
		const f = filterOf(m[2], c)
		return f ? { s: 'removeFromQuest', to: { r: 'choose', f: { ...f, ctl: 'you' }, n: 1, by: 'each' } } : null
	}],
	[/^end the (?:current )?(?:quest )?phase$/i, () => ({ s: 'endPhase' })],
	[/^(?:this effect|its 'when revealed' effects|it) cannot be canceled$|^cannot be canceled$/i, () => ({ s: 'note', text: '' })],
	// searching
	[/^search the top (\w+) cards of your deck for (?:any 1|1|a|an|one) (.+?)(?: card)? and (?:add|put) (?:it|that card) (?:to|into) your hand(?:\. (?:then, )?shuffle the (?:other|remaining) cards back into your deck)?$/i, (m) => ({ s: 'searchDeck', top: num(m[1]), n: 1, what: m[2], to: 'hand', who: 'you' })],
	[/^search your deck for (?:1|a|an|one) (.+?)(?: card)? and (?:add|put) (?:it|that card) (?:to|into) your hand(?:\. shuffle your deck)?$/i, (m) => ({ s: 'searchDeck', top: null, n: 1, what: m[1], to: 'hand', who: 'you' })],
	[/^each player may search the top (\w+) cards of his deck for (?:1|a|any) card and add it to his hand$/i, (m) => ({ s: 'searchDeck', top: num(m[1]), n: 1, what: 'card', to: 'hand', who: 'each' })],
	[/^(?:each player must )?search the encounter deck and discard pile for (?:1|a) (.+?)(?: of his choice)?,? and add it to the staging area$/i, (m) => ({ s: 'searchEnc', what: m[1], to: 'staging', who: /each player/i.test(m[0]) ? 'each' : 'first', discardToo: true })],
	[/^each player must search the encounter deck and discard pile for (?:1|a) (.+?)(?: of his choice)?,? and add it to the staging area$/i, (m) => ({ s: 'searchEnc', what: m[1], to: 'staging', who: 'each', discardToo: true })],
	[/^each (?:other )?player (?:must )?search(?:es)? the encounter deck(?: and discard pile)? for (?:a|1|one|a different|1 different) (.+?) and adds? it to the staging area$/i, (m) => ({ s: 'searchEnc', what: m[1], to: 'staging', who: /other/i.test(m[0]) ? 'eachOther' : 'each', discardToo: /discard pile/i.test(m[0]) })],
	[/^search the encounter deck for (?:1|a|an) (.+?)(?:,)? and add it to the staging area$/i, (m) => ({ s: 'searchEnc', what: m[1], to: 'staging', who: 'first', discardToo: false })],
]

/** One sentence → steps (or null = not understood). */
export function parseSentence(t0: string, ctx: Ctx): Step[] | null {
	// "exhaust The One Ring and reveal the top card of the encounter deck"
	const two = /^(Exhaust [A-Z][\w' ]+?) and (reveal .+)$/.exec(t0[0]?.toUpperCase() + t0.slice(1))
	if (two) {
		const a = parseSentence(two[1], ctx)
		const b = parseSentence('R' + two[2].slice(1), ctx)
		if (a && b) return [...a, ...b]
	}
	let t = t0
		.trim()
		.replace(/\.$/, '')
		.replace(/−/g, '-')
	if (!t) return []
	// Breaking of the Fellowship
	for (const [re, d, n] of BREAKING) if (re.test(t.replace(/^then,?\s+(?=move|add)/i, ''))) return d ? [{ s: 'breaking', do: d, ...(n ? { n } : {}) }] : []
	// "(If …, …)" written in parentheses
	const par = /^\((.+)\)$/.exec(t)
	if (par && !/instead if this attack is undefended/i.test(t)) t = par[1].replace(/\.$/, '')
	// the card's own name means "this"
	if (ctx.name) {
		const nm = ctx.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
		t = t.replace(new RegExp(`\\b${nm}\\b`, 'g'), 'this')
		// "Grishnakh" on Grishnákh
		const flat = nm.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
		if (flat !== nm) t = t.replace(new RegExp(`\\b${flat}\\b(?!'s [A-Z])`, 'g'), 'this')
	}
	t = t.replace(/^then,?\s+/i, '').replace(/^you may\s+/i, '')
	for (const [re, fn] of STEP_RE) {
		const m = re.exec(t)
		if (m) {
			const out = fn(m, ctx)
			if (out) return Array.isArray(out) ? out : [out]
		}
	}
	const whole = readGeneral(t, ctx, (x) => parseSentence(x, ctx))
	if (whole && whole.every((x) => x.s !== 'manual')) return whole
	// "If X, Y." → ask, then Y
	const cond = /^if ([^,]+),\s*(.+)$/i.exec(t)
	if (cond) {
		const then = parseSentence(cond[2], ctx)
		if (then && then.every((s) => s.s !== 'manual')) return [{ s: 'if', cond: cond[1], then }]
	}
	// "A and B" with two simple verbs
	const and = /^(.+?),? (?:and|then|and then) (draw|ready|heal|deal|raise|increase|add|exhaust|place|discard|reveal|return|remove|reduce|lower|put|attach|shuffle|engage|sack|set|immediately end|end the|it |that |this |each |attach) ?(.+)$/i.exec(t)
	if (and) {
		const a = parseSentence(and[1], ctx)
		const b = parseSentence(`${and[2]} ${and[3]}`, ctx)
		if (a && b && [...a, ...b].every((s) => s.s !== 'manual')) return [...a, ...b]
	}
	return null
}

const ICON = ['Leadership', 'Lore', 'Tactics', 'Spirit']
/** Effects read as a whole (their sentences lean on each other): Dwarves of Durin. */
const WHOLE: [RegExp, (m: RegExpExecArray) => Step[]][] = [
	// Lore events A-K, first part
	[/^Place 2 progress tokens on the active location\.? \(4 progress tokens instead if it is an Underground or Mountain location\.?\)\.?$/i, () => [{ s: 'lev', do: 'ancestral' }]],
	[/^Until the end of the phase, enemies do not make engagement checks\.?$/i, () => [{ s: 'lev', do: 'unseen' }]],
	[/^Draw 2 cards\. Then, discard 1 card for your hand\.?$/i, () => [{ s: 'draw', who: 'you', n: 2 }, { s: 'discardHand', who: 'you', n: 1 }]],
	[/^Count the number of cards in your hand and shuffle your hand into your deck\. Then, draw an equal number of cards\. Draw 1 additional card if you control a unique Hobbit character\.?$/i, () => [{ s: 'lev', do: 'song' }]],
	[/^Search the top 5 cards of your deck for any number of Ent cards and add them to your hand\. Shuffle the other cards back into your deck\.?$/i, () => [{ s: 'lev', do: 'entmoot' }]],
	[/^Place 2 progress on any location\. Resolve that effect again for each copy of The Evening Star currently in your discard pile.*$/i, () => [{ s: 'lev', do: 'star' }]],
	[/^Place X progress tokens on a location\. X is the engaged enemy['’]s printed \[threat\]\.?$/i, () => [{ s: 'lev', do: 'trackers' }]],
	[/^Each location with an attachment gets -2 \[threat\] until the end of the phase\.?$/i, () => [{ s: 'lev', do: 'familiar' }]],
	[/^Look at the top 5 cards of the encounter deck\. Put them back in the same order\.?$/i, () => [{ s: 'peekEnc', n: 5, mayBottom: false }]],
	[/^Deal 3 damage to an enemy with at least 1 Trap card attached to it\.?$/i, () => [{ s: 'lev', do: 'patrol' }]],
	[/^Move any number of damage from one enemy to another\.?$/i, () => [{ s: 'lev', do: 'infight' }]],
	[/^Each enemy engaged with you with engagement cost higher than your threat gets -1 \[attack\] and -1 \[defense\] until the end of the phase\.?$/i, () => [{ s: 'lev', do: 'shadows' }]],
	// Lore events A-K, second part
	[/^Reveal 1 less card from the encounter deck this phase\. \(To a minimum of 1\.?\)\.?$/i, () => [{ s: 'lev', do: 'counsel' }]],
	[/^search the top 5 cards of the encounter deck for a location and make it the active location, returning any previous active location to the staging area\. Then, reveal 1 less encounter card this phase \(to a minimum of 0\)\. Shuffle the encounter deck\.?$/i, () => [{ s: 'lev', do: 'hidden' }]],
	[/^Deal 2 damage to the first enemy revealed from the encounter deck this phase\.?$/i, () => [{ s: 'lev', do: 'mischief' }]],
	[/^Discard a non-unique active location\. Then, search the encounter deck and discard pile for a non-unique location and make it the active location\. Shuffle the encounter deck\.?$/i, () => [{ s: 'lev', do: 'farStars' }, { s: 'fetchEnc', f: { common: true, type: 'location' }, discardToo: true, to: 'active' }]],
	[/^Choose an enemy with an attached Trap card\. Look at the top X cards of the encounter deck, where X is that enemy['’]s printed \[threat\]\. You may discard 1 of those cards\. Return the rest to the top of the deck, in the same order\.?$/i, () => [{ s: 'lev', do: 'question' }]],
	// Spirit events A-K, first part
	[/^Until the end of the phase, \[spirit\] characters use their \[willpower\] instead of \[defense\]\.?$/i, () => [{ s: 'spe', do: 'shadow' }]],
	[/^reduce your threat by an equal amount\.?$/i, () => [{ s: 'spe', do: 'free' }]],
	[/^reduce your threat by X where X is the printed cost of the ally returned to your hand\.?$/i, () => [{ s: 'spe', do: 'island' }]],
	[/^Choose X questing Hobbit characters you control\.\s+Ready each chosen character and remove them from the quest\.\s+Then, reduce your threat by X\.?$/i, () => [{ s: 'spe', do: 'elevenses' }]],
	[/^Shuffle a set[ -]aside Wind from the Sea into the encounter deck\.\s+Then, remove Flight to the Sea from the game\.?$/i, () => [{ s: 'spe', do: 'wind' }]],
	[/^Choose a Noldor or Silvan character\.\s+Until the end of the phase, add that character['’]s \[willpower\] to its \[attack\]\.?$/i, () => [{ s: 'spe', do: 'fair' }]],
	[/^put that enemy on the bottom of the encounter deck\.\s+If your threat is lower than that enemy['’]s engagement cost, set your threat equal to the engagement cost of that enemy\.?$/i, () => [{ s: 'spe', do: 'elbereth' }]],
	[/^Choose a Silvan or Noldor ally you control\.\s+That ally gets \+2 \[willpower\] until the end of the phase\.\s+At the end of the phase, shuffle that ally into its owner['’]s deck if it is still in play\.?$/i, () => [{ s: 'spe', do: 'children' }]],
	[/^Choose a hero you control\.\s+Each hero with lower threat cost than the chosen hero gets \+2 \[defense\] until the end of the phase\.\s+Then, the players as a group may spend 2 \[leadership\] resources to give \+2 \[attack\] to each hero with lower threat cost than the chosen hero until the end of the phase\.?$/i, () => [{ s: 'spe', do: 'inspire' }]],
	[/^Choose a hero\.\s+That hero gets \+2 \[willpower\] until the end of the phase\.\s+Then, if your threat is 20 or less and this is the first time you played a copy of Courage Awakened this round, return this card to your hand instead of discarding it\.?$/i, () => [{ s: 'mod', to: { r: 'choose', f: { type: 'hero' }, n: 1 }, stat: 'will', n: 2, until: 'phase' }, { s: 'lead3', do: 'swift' }]],
	// Spirit events A-K, second part
	[/^place X progress on a location in the staging area\.?$/i, () => [{ s: 'spe', do: 'back' }]],
	[/^discard cards from the top of the encounter deck until you discard a treachery\.\s+Resolve its ['‘]when revealed['’] effects to ready each of your questing characters\.\s+Each of your questing characters gets \+1 \[willpower\] until the end of the phase\.?$/i, () => [{ s: 'spe', do: 'path' }]],
	[/^Choose a hero you control\.\s+Until the end of the phase, give control of that hero and all resources in that hero['’]s resource pool to another player\.?(?: \(Limit 1 per phase\.\))?$/i, () => [{ s: 'spe', do: 'lend' }]],
	[/^Return Elven-light to your hand from your discard pile\.\s+Then, draw 1 card\.?$/i, () => [{ s: 'spe', do: 'elven' }]],
	[/^Ready a questing character and give that character \+1 \[willpower\] until the end of the phase\.\s+Resolve that effect again for each copy of Elwing['’]s Flight .+$/i, () => [{ s: 'spe', do: 'elwing' }]],
	[/^Choose a non-unique location in the staging area and raise your threat by X to discard it\.\s+X is the chosen location['’]s printed quest points\.?$/i, () => [{ s: 'spe', do: 'heirs' }]],
	// Spirit events L-Z, first part
	[/^Exhaust a character you control that is not committed to the quest to commit that character to the quest\.?$/i, () => [{ s: 'spe', do: 'late' }]],
	[/^Place Lords of the Eldar on the bottom of your deck from your discard pile\.\s+Then, until the end of the round all Noldor characters get \+1 \[willpower\], \+1 \[attack\], and \+1 \[defense\]\.?$/i, () => [{ s: 'spe', do: 'lords' }]],
	[/^Enemies engaged with you cannot attack you this phase\.?$/i, () => [{ s: 'truce', all: true }]],
	[/^Choose an Item attachment with a printed cost of X in any player['’]s discard pile and play that attachment for no cost\.(?: \(The chosen attachment can belong to any sphere of influence\.\))?$/i, () => [{ s: 'fromPile', f: { type: 'attachment', trait: 'Item' }, any: true, to: 'play', x: true }]],
	[/^Choose a non-unique enemy in the staging area\.\s+Until the end of the phase, progress that would be placed on the quest from questing successfully is instead assigned as damage to the chosen enemy\..*$/i, () => [{ s: 'spe', do: 'ride' }]],
	[/^Discard each shadow card from each enemy in play\.?$/i, () => [{ s: 'spe', do: 'shadows' }]],
	[/^Reduce the cost of the next card you play by 1 for each Pipe you control\.?$/i, () => [{ s: 'spe', do: 'think' }]],
	[/^Reduce your threat by 1 for each Pipe you control\.\s+Each hero with a Pipe attachment gets \+1 \[willpower\] until the end of the phase\.?$/i, () => [{ s: 'spe', do: 'rings' }]],
	// Spirit events L-Z, second part
	[/^reduce his threat by X,? where X is that enemy['’]s printed \[threat\]\.?$/i, () => [{ s: 'spe', do: 'warned' }]],
	[/^~?Search the top 10 cards of your deck for up to 4 Rohan allies and put them into play\..*$/i, () => [{ s: 'spe', do: 'muster' }]],
	[/^return it to the top of the encounter deck\.?$/i, () => [{ s: 'spe', do: 'peace' }]],
	[/^(?:Exhaust a Noldor character to )?ready a Dúnedain character, or vice-versa\..*$/i, () => [{ s: 'spe', do: 'tale' }]],
	[/^increase the defending character['’]s \[defense\] by 3 for that attack\..*$/i, () => [{ s: 'spe', do: 'tides' }]],
	[/^Each Dwarf character gets \+1 \[willpower\] until the end of the phase\.\s+\(\+2 \[willpower\] instead .*$/i, () => [{ s: 'spe', do: 'untroubled' }]],
	[/^Until the end of the phase, Rohan characters do not exhaust to commit to quests\.?$/i, () => [{ s: 'spe', do: 'awake' }]],
	[/^Choose a location in the staging area with a player card attachment and make it the active location.*$/i, () => [{ s: 'spe', do: 'south' }]],
	[/^(?:you may,? )?\(choose 1\): ready 1 of that player['’]s heroes, have that player draw 1 card, or lower that player['’]s threat by 2\.?$/i, () => [{ s: 'spe', do: 'friend' }]],
	[/^choose another enemy engaged with you and reveal the attacking enemy['’]s shadow card\..*$/i, () => [{ s: 'spe', do: 'small' }]],
	// Spirit attachments L-Z, first part
	[/^cancel X damage just dealt to attached hero\.?$/i, () => [{ s: 'gear', do: 'livery' }]],
	[/^\(choose two\): ready attached hero, add 1 resource to attached hero['\u2019]s resource pool, attached hero gets \+1 \[willpower\] until the end of the round, or put Miruvor on the top of your deck\.?$/i, () => [{ s: 'gear', do: 'miruvor' }]],
	// Spirit attachments L-Z, second part
	[/^reduce the cost of the next Noldor ally played this phase by X \(to a minimum of 1\)\.?$/i, () => [{ s: 'gear', do: 'sea' }]],
	// Spirit attachments A-K
	[/^add attached hero's \[willpower\] to its \[attack\] for this attack\.?$/i, () => [{ s: 'gear', do: 'blade' }]],
	[/^add .+ to the victory display to reduce your threat by X, where X is the attached hero's threat cost\.?$/i, () => [{ s: 'gear', do: 'fall' }]],
	[/^reduce the cost of the next Dale ally you play this phase by 1 for each different player attachment on attached hero\. That ally does not require a resource match\.?$/i, () => [{ s: 'gear', do: 'dale' }]],
	[/^if attached hero is not committed to the quest, exhaust .+ and attached hero to commit attached hero to the quest\.?$/i, () => [{ s: 'gear', do: 'pony' }]],
	// Spirit allies L-Z, first part
	[/^if you have less than 3 cards in your hand, draw until you have 3 cards in your hand\.?$/i, () => [{ s: 'ally', do: 'lindir' }]],
	[/^place 1 progress on a location \(2 progress instead if that location has the Forest trait\.?\)?\.?$/i, () => [{ s: 'pick', to: { r: 'choose', f: { type: 'location' }, n: 1 } }, { s: 'when', cond: [{ x: { c: 'fighter', who: 'that', f: { type: 'card', trait: 'Forest' } } }], then: [{ s: 'progress', to: { r: 'that' }, n: 2 }], else: [{ s: 'progress', to: { r: 'that' }, n: 1 }] }]],
	[/^that player may spend 1 \[spirit\] resource to ready Sam Gamgee\. He gets \+1 \[willpower\],? \+1 \[attack\],? and \+1 \[defense\] until the end of the round\.?(?: \(Limit once per round\.\))?$/i, () => [{ s: 'perPlayer', who: 'that', steps: [{ s: 'buy', cost: [{ s: 'pay', n: 1, sphere: 'Spirit' }], text: 'spend 1 [spirit] resource to ready this', then: [{ s: 'ready', to: { r: 'self' } }, ...(['will', 'atk', 'def'] as const).map((stat): Step => ({ s: 'mod', to: { r: 'self' }, stat, n: 1, until: 'round' }))] }] }]],
	// Lore attachments A-K (allyStep() in engine.ts)
	[/^place 1 progress(?: token)? on any location\.? ?\(2 (?:progress )?(?:tokens )?instead if attached hero is Glorfindel\.?\)\.?$/i, () => [{ s: 'pick', to: { r: 'choose', f: { type: 'location' }, n: 1 } }, { s: 'when', cond: [{ x: { c: 'is', t: 'attached', f: { type: 'hero', name: 'Glorfindel' } } }], then: [{ s: 'progress', to: { r: 'that' }, n: 2 }], else: [{ s: 'progress', to: { r: 'that' }, n: 1 }] }]],
	[/^heal all damage on a character\. You may discard a Condition attachment from that character\.?$/i, () => [{ s: 'ally', do: 'athelas' }]],
	[/^deal 1 damage to that enemy for each card discarded this way\.?$/i, () => [{ s: 'ally', do: 'longbow' }]],
	[/^name a card type and discard the top card of your deck\. If the discarded card is the named type, take it into your hand\.?$/i, () => [{ s: 'ally', do: 'hunch' }]],
	// The Long Defeat
	[/^each player either draws 2 cards or heals up to 5 damage from among characters he controls\.?$/i, () => [{ s: 'perPlayer', who: 'each', steps: [{ s: 'options', labels: ['Draw 2 cards', 'Heal up to 5 damage among your characters'], opts: [[{ s: 'draw', who: 'you', n: 2 }], [{ s: 'ally', do: 'mend' }]] }] }]],
	// The Road Goes Ever On
	[/^the first player chooses a player\. That player searches his deck for a side quest, adds it to his hand, and shuffles his deck\.?$/i, () => [{ s: 'perPlayer', who: 'first', steps: [{ s: 'perPlayer', who: 'choose', steps: [{ s: 'searchDeck', top: null, n: 1, what: 'side quest', to: 'hand', who: 'you' }] }] }]],
	[/^The engaged player discards .+? to declare an attack against the attached enemy\.?$/i, () => [{ s: 'ally', do: 'ambush' }]],
	// Lore allies A-K (allyStep() in engine.ts)
	[/^cancel the .when revealed. effects? of an enemy just revealed from the encounter deck\.?$/i, () => [{ s: 'cancel', what: 'wr' }]],
	[/^discard a location in the staging(?: area)? with the same title as the just explored location\.?$/i, () => [{ s: 'ally', do: 'settler' }]],
	[/^choose an enemy with engagement cost higher than your threat\. Until the end of the round, that enemy cannot attack you\.?$/i, () => [{ s: 'ally', do: 'gaffer' }]],
	[/^look at the top card of the encounter deck\. Then, you may discard the looked at card\.?$/i, () => [{ s: 'ally', do: 'firyal' }]],
	[/^reveal the top card of your deck\. If it is an Outlands card, add it to your hand\. Otherwise, discard it\.?$/i, () => [{ s: 'ally', do: 'lamedon' }]],
	[/^lower the \[threat\] of the next enemy added to the staging area to 0 until the end of the phase\.?$/i, () => [{ s: 'ally', do: 'tracker' }]],
	[/^look at the top 3 cards of your deck\. Switch one of those cards with a card from your hand\. Then, return the 3 cards to the top of your deck, in any order\.?$/i, () => [{ s: 'ally', do: 'gildor' }]],
	[/^choose a player\. That player heals 1 damage from each character (?:he|they) controls? with a player card attachment\.?$/i, () => [{ s: 'pickPlayer', who: 'choose' }, { s: 'ally', do: 'messenger' }]],
	[/^travel to a location without resolving its Travel effect\.?$/i, () => [{ s: 'ally', do: 'ghan' }]],
	[/^return 1 Trap card from your discard pile to your hand\.?$/i, () => [{ s: 'fromPile', f: { type: 'card', trait: 'Trap' }, to: 'hand' }]],
	[/^choose a non-unique enemy in the staging area\. Engage that enemy and deal 2 damage to it \(4 damage instead if it has an attachment on it\)\.?$/i, () => [{ s: 'ally', do: 'faramir' }]],
	// Lore allies L-Z (allyStep() in engine.ts)
	[/^move an Item attachment from a character you control to another eligible character\.?$/i, () => [{ s: 'ally', do: 'trader' }]],
	[/^move up to 2 progress(?: tokens)? from 1 location to another location\.?$/i, () => [{ s: 'ally', do: 'ravenhill' }]],
	[/^move all progress from it to a location in play\.?$/i, () => [{ s: 'ally', do: 'explorer' }]],
	[/^name a card type\. Lower the cost for you to play the next \[lore\] card of that type by 1 until the end of the phase \(to a minimum of 1\)\.?$/i, () => [{ s: 'ally', do: 'master' }]],
	[/^raise the engagement cost of each enemy in play by X until the end of the round, where X is that location['’]s quest points\.(?: Any player may trigger this response\.)?$/i, () => [{ s: 'ally', do: 'robin' }, { s: 'anyOnce' }]],
	[/^give control of Soldier of Isengard to that player\.?$/i, () => [{ s: 'ally', do: 'isengard' }]],
	[/^choose an enemy to get \+5 en(?:gage|age)ment cost until the end of the round\. Then, you may engage that enemy, or return it to the staging area\.?$/i, () => [{ s: 'ally', do: 'mablung' }]],
	[/^choose an enemy or location in play\. If there is a copy of that card in the victory display, discard the chosen card\.?$/i, () => [{ s: 'ally', do: 'woodSentry' }]],
	[/^cancel up to 2 damage just dealt to a hero you control\.?$/i, () => [{ s: 'ally', do: 'hound' }]],
	[/^heal 1 damage on up to 2 different characters\. Then, you may pay 2 \[lore\] resources to ready Warden of Healing\.?$/i, () => [{ s: 'heal', to: { r: 'choose', f: { type: 'character' }, n: 2 }, n: 1 }, { s: 'buy', cost: [{ s: 'pay', n: 2, sphere: 'Lore' }], text: 'pay 2 [lore] resources to ready Warden of Healing', then: [{ s: 'ready', to: { r: 'self' } }] }]],
	// Spirit allies L-Z, second part (allyStep() in engine.ts)
	[/^name a number\. Then, search the top 5 cards of your deck for a card whose printed cost is equal to that number and add it to your hand\. Shuffle your deck\.?$/i, () => [{ s: 'ally', do: 'fisher' }]],
	[/^if you paid all of its resour?ce cost from a single hero's resource pool, both that hero and .+? do not exhaust to quest this round\.?$/i, () => [{ s: 'ally', do: 'linhir' }]],
	[/^(?:discard .+? to )?name enemy, location,? or treachery\. If the next encounter card revealed is the named type, discard it without resolving its effects\.?$/i, () => [{ s: 'ally', do: 'lamp' }]],
	[/^Attach Wild Stallion to an ally you control\.(?: \(Counts as .+\)\.?)?$/i, () => [{ s: 'ally', do: 'mount' }]],
	// Spirit allies A-K, second part (allyStep() in engine.ts)
	[/^choose a player\. That player looks at the top 5 cards of his deck and then returns them to the top of his deck in any order\.?$/i, () => [{ s: 'pickPlayer', who: 'choose' }, { s: 'ally', do: 'gaze' }]],
	[/^shuffle the top card of your discard pile into your deck\.?$/i, () => [{ s: 'ally', do: 'weave' }]],
	[/^Choose another player\. That player gains control of Blue Mountain Trader\. Then, (?:that|the) player moves 1 resource .+? or Blue Mountain Trader is discarded\.?(?: \(Limit once per round\.\))?$/i, () => [{ s: 'ally', do: 'trade' }]],
	[/^search the top 5 cards of the encounter deck for a non-unique location and add it to the staging area\. If no location enters play by this effect, discard .+?\. Shuffle the encounter deck\.?$/i, () => [{ s: 'ally', do: 'path' }]],
	[/^reduce the cost of the next attachment played this phase by 2\.?$/i, () => [{ s: 'ally', do: 'tinker' }]],
	[/^discard 1 facedown shadow card from a non-unique enemy\.?(?: \(Limit once per phase\.\))?$/i, () => [{ s: 'ally', do: 'jubayr' }]],
	[/^Reduce the engaged player['’]s threat by X, where X is the destroyed enemy['’]s printed \[threat\]\.?$/i, () => [{ s: 'ally', do: 'derufin' }]],
	[/^choose a location in the staging area\. Until the end of the phase, that location gets -X \[threat\], where X is .+?'s \[willpower\]\. If this effect reduces the location's \[threat\] to 0, place 1 progress on it\./i, () => [{ s: 'hero', do: 'nurn' }]],
	[/^choose an enemy in the staging area\. Until the end of the phase, that enemy gets -X \[threat\], where X is .+?'s \[attack\]\. If this effect reduces the enemy's \[threat\] to 0, deal 1 damage to it\./i, () => [{ s: 'hero', do: 'nurn', stat: 'atk' }]],
	// Tactics events L-Z
	[/^Until the end of the phase, if the current quest does not have Siege, it gains Battle\.?$/i, () => [{ s: 'tev', do: 'battle' }]],
	[/^Choose a non-unique enemy\. Until the end of the phase, treat the chosen enemy['\u2019]s printed text box as if it were blank \(except for Traits\)\.?$/i, () => [{ s: 'pick', to: { r: 'choose', f: { type: 'enemy', common: true }, n: 1 } }, { s: 'blank', to: { r: 'that' }, till: 'phase' }]],
	[/^Choose a character you control\. Until the end of the phase, that character gets \+3 \[attack\] while attacking an enemy with a higher engagement cost than your threat\.?$/i, () => [{ s: 'pick', to: { r: 'choose', f: { type: 'character', ctl: 'you' }, n: 1 } }, { s: 'tev', do: 'unseen' }]],
	[/^Each player chooses 1 enemy engaged with him\. Until the end of the phase, each chosen enemy cannot attack the player that chose it\.?$/i, () => [{ s: 'pick', to: { r: 'choose', f: { type: 'enemy', zone: 'engaged', ctl: 'you' }, n: 1, by: 'each' } }, { s: 'truce' }]],
	[/^Choose an enemy not engaged with you\. Engage that enemy\. Then, discard a shadow card from that enemy, if able\.?$/i, () => [{ s: 'pick', to: { r: 'choose', f: { type: 'enemy', apart: true }, n: 1 } }, { s: 'engage', to: { r: 'that' }, who: 'you' }, { s: 'dropShadow', picked: true }]],
	[/^Deal 2 damage to an enemy engaged with a player\. Resolve that effect again for each copy of Skyward Volley currently in your discard pile \(you may choose different targets\)\.?$/i, () => [{ s: 'tev', do: 'skyward' }]],
	[/^search the top 5 cards of your deck for a Hobbit ally and put it into play \(search you entire deck instead if that enemy['\u2019]s engagement cost is higher than your threat\)\. Shuffle your deck\. At the end of the round, if that ally is still in play, return it to your hand\.?$/i, () => [{ s: 'tev', do: 'shire' }]],
	[/^deal damage to the attacking enemy equal to that character['\u2019]s printed \[attack\]\.?$/i, () => [{ s: 'tev', do: 'laststand' }]],
	[/^Move that ally from the discard pile to its owner['\u2019]s hand\.?$/i, () => [{ s: 'tev', do: 'eyrie' }]],
	[/^add X resources to that hero['\u2019]s pool\. X is the just destroyed enemy['\u2019]s printed \[threat\]\.?$/i, () => [{ s: 'tev', do: 'proud' }]],
	[/^that character gets \+3 \[attack\] and \+3 \[defense\] until the end of this attack\.?$/i, () => (['atk', 'def'] as const).map((stat): Step => ({ s: 'mod', to: { r: 'that' }, stat, n: 3, until: 'attack' }))],
	[/^Ready that character and give it \+2 \[attack\] for its next attack this phase\.?$/i, () => [{ s: 'tev', do: 'swift' }]],
	// Leadership events A-K
	[/^Ready up to X D[uú]nedain characters you control\. X is the number of enemies engaged with you\.?$/i, () => [{ s: 'lead', do: 'kin' }]],
	[/^Ready up to X D[uú]nedain characters you control, where X is the number of enemies engaged with you\.?$/i, () => [{ s: 'lead', do: 'kin' }]],
	[/^Choose a hero you control\. Add 1 resource to its resource pool for each enemy engaged with you\. You can only play 1 .+? each round\.?$/i, () => [{ s: 'lead', do: 'knowledge' }]],
	[/^Take control of the first player token and draw 1 card\.?$/i, () => [{ s: 'lead', do: 'follow' }]],
	[/^Each player may put one ally card into play from his hand\. At the end of the phase, shuffle each of those allies that are still in play into their owners' decks\.?$/i, () => [{ s: 'perPlayer', who: 'each', steps: [{ s: 'if', cond: '__may:put one ally card into play from your hand', then: [{ s: 'putFromHand', f: { type: 'ally' } }, { s: 'hero', do: 'sendBack' }] }] }]],
	[/^Each player may choose and discard 1 facedown shadow card from an enemy with which he is engaged\.?$/i, () => [{ s: 'lead2', do: 'dawn' }]],
	[/^add its \[attack\] to another character['’]s \[attack\] until the end of the round\.?$/i, () => [{ s: 'lead2', do: 'cairn' }]],
	[/^that player may declare up to 3 eligible characters as defenders against this attack\. Then, the players as a group may spend 2 \[tactics\] resources to ready each defending character that takes no damage from this attack\.?$/i, () => [{ s: 'lead2', do: 'hold' }]],
	[/^Search the top 5 cards of the encounter deck for an enemy\. Add that enemy to the staging area to reduce the cost of the first ally you play this phase by X, where X is that enemy['’]s \[threat\]\. Shuffle the encounter deck\.?$/i, () => [{ s: 'lead2', do: 'storm' }]],
	[/^Until the end of the round, players do not raise their threat from questing unsuccessfully\.?$/i, () => [{ s: 'lead2', do: 'doom' }]],
	[/^Raise each player['’]s threat by 2 to skip the quest phase this round\.?$/i, () => [{ s: 'lead2', do: 'skip' }]],
	[/^declare an exhausted character you control as the defender\. Resolve that effect again for each copy of Anchor Watch currently in your discard pile(?: \(all chosen characters are defending against this attack\))?\.?$/i, () => [{ s: 'lead2', do: 'anchor' }]],
	// Leadership events L-Z
	[/^Each player returns the topmost attachment card from his discard pile to his hand\.?$/i, () => [{ s: 'lead3', do: 'breakfast' }]],
	[/^If you control at least 1 Dwarf hero, put a Dwarf ally from your discard pile into play under your control\. Put that ally on the bottom of your deck at the end of the phase\.?$/i, () => [{ s: 'fromPile', f: { type: 'ally', trait: 'Dwarf' }, to: 'play' }, { s: 'lead3', do: 'bury' }]],
	[/^Return X Outlands allies from your discard pile to your hand\.?$/i, () => [{ s: 'lead3', do: 'west' }]],
	[/^Move any number of resource tokens from a \[leadership\] hero['’]s resource pool to any other hero['’]s resource pool\.?$/i, () => [{ s: 'lead3', do: 'gifts' }]],
	[/^Draw 1 card and add 1 resource to the resource pool of a hero you control\.?$/i, () => [{ s: 'draw', who: 'you', n: 1 }, { s: 'token', what: 'res', to: { r: 'choose', f: { type: 'hero', ctl: 'you' }, n: 1 }, n: 1 }]],
	[/^Ready a hero you control\. Then, if your threat is 20 or less and this is the first time you played a copy of Swift and Silent this round, return this card to your hand instead of discarding it\.?$/i, () => [{ s: 'ready', to: { r: 'choose', f: { type: 'hero', ctl: 'you', exhausted: true }, n: 1 } }, { s: 'lead3', do: 'swift' }]],
	[/^give each hero committed to this quest \+1 \[willpower\] until the end of the phase\.?$/i, () => [{ s: 'mod', to: { r: 'each', f: { type: 'hero', committed: true } }, stat: 'will', n: 1, until: 'phase' }]],
	[/^Choose a Dale hero you control\. Add 1 resource to its pool for each character you control with a player attachment\. You can only play 1 copy of Traffic from Dale each round\.?$/i, () => [{ s: 'lead3', do: 'traffic' }]],
	[/^add it to its owner['’]s hand instead of placing it in the discard pile\.?$/i, () => [{ s: 'lead3', do: 'rally' }]],
	[/^Until the end of the phase, add each ally that leaves play to its owner['’]s hand instead of placing it in the discard pile\.?$/i, () => [{ s: 'lead3', do: 'rallyAll' }]],
	[/^ready that hero\. Until the end of the phase, that hero gets \+2 \[attack\] while attacking that enemy\.?$/i, () => [{ s: 'ready', to: { r: 'that' } }, { s: 'lead3', do: 'taste' }]],
	[/^Until the end of the phase, each Gondor card in play gains the Rohan trait, and each Rohan card in play gains the Gondor trait\.?$/i, () => [{ s: 'lead3', do: 'accord' }]],
	[/^Reduce the cost of the next ally played by each player this phase by 1\. Those allies cannot quest this round\.?$/i, () => [{ s: 'lead3', do: 'walls' }]],
	[/^return that enemy to the staging area\. Then, cancel the attack\.?$/i, () => [{ s: 'lead3', do: 'terrible' }]],
	[/^The players, as a group, can put up to 2 allies into play from their hands\. Each of these allies may enter play under any player['’]s control\. At the end of the phase, return each of those allies that are still in play to their owners['’] hands\.?$/i, () => [{ s: 'lead3', do: 'reinforce' }, { s: 'lead3', do: 'reinforce' }]],
	[/^Reveal the top 5 cards of your deck and put 1 revealed ally into play, if able\. Shuffle all other revealed cards back into your deck\.?$/i, () => [{ s: 'searchDeck', top: 5, n: 1, what: 'ally', to: 'play', who: 'you', must: true }]],
	[/^Choose a player\. Each hero that player controls that did not spend any resources this round gains 1 resource\. Only 1 copy of Tighten Our Belts can be played by the players each round\.?$/i, () => [{ s: 'lead3', do: 'belts' }]],
	// Leadership attachments L-Z
	[/^discard a shadow card from that enemy\.?$/i, () => [{ s: 'dropShadow', that: true }]],
	[/^declare attached hero as an attacker \(and resolve its attack\) against that enemy\.?$/i, () => [{ s: 'quickStrike', rider: true }]],
	[/^search the top 5 cards of the encounter deck for a location\. Switch that location with a location in the staging area\. Shuffle the encounter deck\.?$/i, () => [{ s: 'compass' }]],
	[/^play any \[(leadership|tactics|spirit|lore)\] event card in your discard pile as if it were in your hand\. Then, place that event on the bottom of your deck\.?$/i, (m) => [{ s: 'tome', sphere: (m[1][0].toUpperCase() + m[1].slice(1).toLowerCase()) as 'Lore' }]],
	[/^discard cards from the encounter deck until a location is discarded\. Add that location to the staging area to choose an? non-unique enemy in the staging area and shuffle it into the encounter deck\.?$/i, () => [{ s: 'until', f: { type: 'location' }, n: 1 }, { s: 'found', to: 'staging' }, { s: 'gear', do: 'pursuit' }]],
	// Tactics events A-K
	[/^cancel X damage just dealt to a hero\.?$/i, () => [{ s: 'tev', do: 'close' }]],
	[/^cancel up to 2 points of damage just dealt to a Gondor character\.?$/i, () => [{ s: 'tev', do: 'discipline' }]],
	[/^deal X damage to an enemy in the staging area\.?$/i, () => [{ s: 'tev', do: 'hailHit' }]],
	[/^deal an additional X damage to that enemy\.(?: \(Limit once per phase\.\))?$/i, () => [{ s: 'tev', do: 'heavy' }]],
	[/^(?:choose an enemy engaged with you\. )?deal 2 damage to that enemy\.? ?\(Deal 3 damage instead if the enemy is an Orc\.?\)\.?$/i, () => [{ s: 'tev', do: 'cleaver' }]],
	[/^search the top 5 cards of your deck for any number of Eagle cards and add them to your hand\. Shuffle the other cards back into your deck\.?$/i, () => [{ s: 'searchDeck', top: 5, n: 5, what: 'Eagle card', to: 'hand', who: 'you' }]],
	[/^search the top 5 cards of your deck for an Eagle or Istari ally and put it into play\. Shuffle your deck\. At the end of the round, if that ally is still in play, return it to your hand\.?$/i, () => [{ s: 'searchDeck', top: 5, n: 1, what: 'Eagle or Istari ally', to: 'play', who: 'you' }, { s: 'tev', do: 'debt' }]],
	[/^shuffle a set-aside Eagle of the North into the encounter deck\. Then, remove Flight of the Eagles from the game\.?$/i, () => [{ s: 'tev', do: 'flight' }]],
	[/^choose a player\. Each enemy engaged with that player gets -1 \[defense\] until the end of the phase\. Then, the players as a group may spend 2 \[lore\] resources to have the chosen player draw 1 card each time he attacks and destroys an enemy this phase\.?$/i, () => [{ s: 'tev', do: 'knife' }]],
	[/^You may declare and resolve an attack against each non-unique enemy in the staging area? as if it were engaged with you\.?$/i, () => [{ s: 'tev', do: 'charge' }]],
	[/^Exhaust a hero you control to immediately declare it as an attacker \(and resolve its attack\) against any eligible enemy target\. Then, the players as a group may spend 1 \[spirit\] resource to commit that hero to the quest\.?$/i, () => [{ s: 'quickStrike', hero: true }, { s: 'tev', do: 'fury' }]],
	[/^shuffle the encounter discard pile into the encounter deck and discard cards from the top until an enemy is discarded\. Add that enemy to the staging area to discard a non-unique location with \[threat\] equal to or less tha[tn] that enemy['\u2019]s \[threat\]\.?$/i, () => [{ s: 'tev', do: 'bilbo' }]],
	[/^Choose a hero\. Until the end of the phase, the chosen hero does not exhaust to attack or defend\.?$/i, () => [{ s: 'tev', do: 'wrath' }]],
	[/^Choose a player\. Until the end of the phase, each of that player['\u2019]s heroes do not exhaust to attack or defend\.?$/i, () => [{ s: 'tev', do: 'wrathAll' }]],
	// Tactics attachments L-Z
	[/^deal 1 damage to another enemy that shares a Trait with the enemy just destroyed\.?$/i, () => [{ s: 'gear', do: 'prowess' }]],
	[/^choose another hero\. Until the end of the phase, attached hero takes all damage assigned to the chosen hero\.?$/i, () => [{ s: 'gear', do: 'mock' }]],
	[/^choose an Eagle ally\. Until the end of the phase, attached hero adds that ally's \[attack\] or \[defense\] \(choose 1\) to its own\.?$/i, () => [{ s: 'gear', do: 'eagle' }]],
	[/^(?:prevent|cancel) 1 point of damage just dealt to attached character\.?$/i, () => [{ s: 'ally', do: 'honour' }]],
	[/^reduce each player's threat by the attached enemy's printed \[threat\]\.?$/i, () => [{ s: 'gear', do: 'vigil' }]],
	[/^place 1 of that damage on attached character instead\.?$/i, () => [{ s: 'gear', do: 'guard' }]],
	[/^double attached hero's printed \[attack\] for this attack\.?$/i, () => [{ s: 'gear', do: 'double' }]],
	[/^give attached character \+2 \[defense\] for this attack\.?$/i, () => [{ s: 'mod', to: { r: 'attached' }, stat: 'def', n: 2, until: 'attack' }]],
	// Tactics attachments A-K
	[/^commit attached character to the quest, using its \[attack\] instead of its \[willpower\] \(or instead of its \[defense\] if the current quest has the siege keyword\)\.?$/i, () => [{ s: 'gear', do: 'hook' }]],
	[/^deal 1 damage to the defending (?:enemy|character)\.?$/i, () => [{ s: 'damage', to: { r: 'defender' }, n: 1 }]],
	[/^choose an enemy in the staging area\. Exhaust .+ and attached hero to make a ranged attack against that enemy\. Declare attached hero as the attacker\. No other attackers can be declared for this attack\.?$/i, () => [{ s: 'quickStrike', bow: true }]],
	[/^add attached hero's \[willpower\] to it's \[defense\] for this attack\.?$/i, () => [{ s: 'gear', do: 'shield' }]],
	[/^add .+ to the victory display to give attached hero \+5 \[attack\] for this attack\.?$/i, () => [{ s: 'victory', to: { r: 'self' } }, { s: 'mod', to: { r: 'that' }, stat: 'atk', n: 5, until: 'attack' }]],
	[/^the first player adds 1 resource to each of his heroes['’] resource pools\.?$/i, () => [{ s: 'resource', to: { r: 'each', f: { type: 'hero', first: true } }, n: 1 }]],
	[/^put it into play under your control\.?$/i, () => [{ s: 'decked', do: 'play' }]],
	[/^add 2 resources to the resource pool of a hero you control\.?$/i, () => [{ s: 'decked', do: 'cache' }]],
	[/^place that card on the bottom of your deck\.?$/i, () => [{ s: 'decked', do: 'pipe' }]],
	[/^place that damage on Dori instead\.?$/i, () => [{ s: 'takeDamage' }]],
	[/^look at the top 2 cards of your deck\. Add 1 to your hand and discard the other\.?$/i, () => [{ s: 'takeOne' }]],
	[/^give attached hero an? \[leadership\], \[lore\], \[tactics\],? or \[spirit\] icon until the end of the phase\.?$/i, () => [{ s: 'options', labels: ICON.map((x) => `${x} icon`), opts: ICON.map((sphere) => [{ s: 'icon', sphere }]) }]],
	[/^(?:choose a location\. )?That location gets -1 \[threat\] until the end of the phase\.? ?\(That location does not contribute its \[threat\] instead if it is an Underground location\.?\)\.?$/i, () => [{ s: 'quiet' }]],
	[/^look at the top card of the encounter deck\. If that card is a location, place 1 progress token on the current quest\. Otherwise, Longbeard Elder gets -1 \[willpower\] until the end of the phase\.?$/i, () => [{ s: 'peekEnc', n: 1, mayBottom: false }, { s: 'elder' }]],
	[/^discard the top 3 cards of your deck\. Then, choose and shuffle 1 card from your discard pile back into your deck\.?$/i, () => [{ s: 'discardTop', who: 'you', n: 3 }, { s: 'shuffleBack' }]],
	[/^sear?ch your deck for (Fili|Kili) and put him into play under your control\.(?: Then,? shuffle your deck\.?)?$/i, (m) => [{ s: 'fetchPlay', name: m[1] }]],
	[/^discard the top 2 cards of your deck\. If at least one of those cards has cost equal to the named number, choose a hero you control\. For each card that matches the named number, add 1 resource to that hero's resource pool\.?$/i, () => [{ s: 'zigil' }]],
	[/^shuffle your deck and discard the top 5 cards\. Put up to 2 allies discarded by this effect into play under your control\. The total cost of the allies put into play cannot exceed the total cost of the allies exhausted to pay for this effect\.?$/i, () => [{ s: 'tale' }]],
	// Defenders of Gondor
	[/^Set your threat to 40\. If this effect raised your threat, draw a card \(draw 4 cards instead if it raised your threat by 10 or more\)\.?$/i, () => [{ s: 'gondor', do: 'pillars' }]],
	[/^Each player whose threat is 40 or higher readies all characters he controls\.?$/i, () => [{ s: 'ready', to: { r: 'each', f: { type: 'character', threatAtLeast: 40 } } }]],
	[/^sear?ch the top 5 cards of your deck for a Gondor ally and add it to your hand \(any number of Gondor allies instead if your threat is 40 or higher\)\. Shuffle your deck\.?$/i, () => {
		const take = (n: number): Step => ({ s: 'searchDeck', top: 5, n, what: 'Gondor ally', to: 'hand', who: 'you' })
		return [{ s: 'when', cond: condition('your threat is 40 or higher')!, then: [take(5)], else: [take(1)] }]
	}],
	[/^choose a Hobbit hero and an attribute \(.+?\)\. Add .+?'s \[willpower\] to that hero's chosen attribute until the end of the phase\.?/i, () => [{ s: 'ally', do: 'rosie' }]],
	[/^return Messenger Raven to it'?s owner's hand and name a card type\. Choose a player to look at the top card of (?:his|their) deck\./i, () => [{ s: 'toHand', to: { r: 'self' } }, { s: 'ally', do: 'raven' }]],
	[/^play an Item attachment on him from your hand for no cost\.?$/i, () => [{ s: 'ally', do: 'wiglaf' }]],
	// Tactics allies
	[/^choose an enemy in the staging area\. Engage that enemy and exhaust .+? to declare it as attacker \(and resolve its attack\) against that enemy\.?$/i, () => [{ s: 'ally', do: 'knight' }]],
	[/^you may attach that card facedown to Eagles of the Misty Mountains\.?$/i, () => [{ s: 'ally', do: 'nest' }]],
	[/^cancel 1 point of damage just dealt to a character\.?$/i, () => [{ s: 'ally', do: 'honour' }]],
	[/^cancel up to 5 damage just dealt to a character\.?$/i, () => [{ s: 'ally', do: 'honour5' }]],
	[/^Choose a Beorning ally with printed cost 3 or more in your hand or discard pile\. Discard .+? to put that ally into play\.?$/i, () => [{ s: 'ally', do: 'skin' }]],
	[/^search the top (\d+) cards of your deck for (?:1|a|an) (.+? attachment)\. Add that card to your hand and shuffle the other cards back into your deck\.?$/i, (m) => [{ s: 'searchDeck', top: Number(m[1]), n: 1, what: m[2], to: 'hand', who: 'you' }]],
	[/^deal 1 damage to an enemy engaged with you\.? ?\(Deal 2 damage instead if that enemy['’]s engagement cost is higher than your threat\.?\)\.?$/i, () => [{ s: 'ally', do: 'maggot' }]],
	[/^deal X damage to the defending enemy\.(?: X is the amount of damage on .+?\.?)?$|^deal X damage to the defending enemy, where X is the amount of damage on .+?\.?$/i, () => [{ s: 'ally', do: 'beechbone' }]],
	[/^deal 2 damage to another enemy that shares a Trait with the destroyed enemy\.(?: Any player may trigger this response\.)?$/i, () => [{ s: 'ally', do: 'azain' }, { s: 'anyOnce' }]],
	[/^place X progress on a location, where X is the destroyed enemy['’]s printed \[threat\]\.?$/i, () => [{ s: 'ally', do: 'guardian' }]],
	[/^Give .+? sentinel and \+1 \[defense\] until the end of the phase\.?$/i, () => [{ s: 'ally', do: 'sentry' }]],
	[/^put the top card of your discard pile on the bottom of your deck\.?$/i, () => [{ s: 'ally', do: 'nori' }]],
	[/^reduce the cost of the next +\[tactics\] card you play this phase by 1\.?$/i, () => [{ s: 'ally', do: 'soldier' }]],
	[/^put that hero back into play, with 1 damage token on it\.?$/i, () => [{ s: 'ally', do: 'landroval' }]],
	[/^if you paid all of its resource cost from a single hero's resource pool, attach a Weapon or Armor attachment from your hand or discard pile to that hero/i, () => [{ s: 'ally', do: 'smith' }]],
	[/^pay 1 \[tactics\] resource or discard (?:it|this|Winged Guardian) from play\.?$/i, () => [{ s: 'ally', do: 'emissary' }]],
	[/^search the top 5 cards of the encounter deck for a non-unique enemy and put it into play engaged with you\. If no enemy enters play by this effect, discard .+?\. Shuffle the encounter deck\.?$/i, () => [{ s: 'ally', do: 'hunter' }]],
	[/^search your discard pile for an Eagle ally and put it into play under your control\. At the end of the round, if that ally is still in play, add it to your hand\.?$/i, () => [{ s: 'fromPile', f: { type: 'ally', trait: 'Eagle' }, to: 'play' }, { s: 'ally', do: 'windlord' }]],
	[/^Ready (.+?)\. At the end of the phase in which you triggered this effect, shuffle \1 back into your deck\.(?: \(Limit once per phase\.\))?$/i, () => [{ s: 'ready', to: { r: 'self' } }, { s: 'ally', do: 'bear' }]],
	// (offered as a Gondor character defends: collect() in engine.ts)
	[/^Ready a defending Gondor character\. That character gets \+1 \[defense\] until the end of the phase\.?$/i, () => [{ s: 'ready', to: { r: 'that' } }, { s: 'mod', to: { r: 'that' }, stat: 'def', n: 1, until: 'phase' }]],
	[/^that enemy cannot attack you until the end of the round\.?$/i, () => [{ s: 'lasting', to: { r: 'that' }, eff: [{ e: 'no', act: 'attack' }], until: 'round' }]],
	[/^Choose a hero you control and discard all tokens from it\. Select a different .+ hero from your collection .+ Swap those heroes, moving all eligible attachments to the hero from your collection\.?$/i, () => [{ s: 'gondor', do: 'helm' }]],
	[/^Put 1 \[spirit\] ally from your discard pile into play for each other hero you control with a printed \[spirit\] resource icon\.?$/i, () => [{ s: 'hero', do: 'caldara' }]],
	[/^Search the top 5 cards of your deck for an ally who shares at least 1 Trait with .+?, and put that ally into play\. Shuffle your deck\. At the end of the phase, if that ally is still in play, shuffle it into your deck\.?$/i, () => [{ s: 'hero', do: 'imrahil' }, { s: 'hero', do: 'sendBack' }]],
	[/^choose an enemy with a Trap attachment\. Until the end of the phase, .+ gets \+X \[willpower\], where X is the chosen enemy's printed \[threat\]\.?$/i, () => [{ s: 'gondor', do: 'emyn' }]],
	// Riders of Rohan
	[/^add .+? to the victory display to search the top 5 cards of your deck for an ally and put it into play\.?$/i, () => [{ s: 'rohan', do: 'arrow' }]],
	[/^play a \[tactics\] ally from your hand, reducing its cost by 1 \(to a minimum of 1\)\. Then, you may raise your threat by 1 to give that ally \+1 \[attack\] and \+1 \[defense\]\s+until the end of the round\.?$/i, () => [{ s: 'rohan', do: 'hirgon' }]],
	[/^search the top 5 cards of the encounter deck for an enemy and put it into play engaged with you\. Then, reveal (?:one|1) (?:less|fewer) encounter card this phase \(to a minimum of 0\)\. Shuffle the encounter deck\.?$/i, () => [{ s: 'rohan', do: 'wait' }]],
	[/^you resolve the step in which you attack enemies before resolving enemy attacks this phase\./i, () => [{ s: 'rohan', do: 'oath' }]],
	[/^choose an ally in your hand\. If that ally shares a Trait with her, put that ally into play exhausted and committed to the quest\. At the end of the phase, if that ally is still in play, shuffle it into your deck\.?$/i, () => [{ s: 'rohan', do: 'lothiriel' }]],
	[/^if that character shares at least one trait with the attached hero, exhaust .+? to draw 1 card\.?$/i, () => [{ s: 'exhaust', to: { r: 'self' } }, { s: 'draw', who: 'you', n: 1 }]],
	[/^Search the top 10 cards of your deck for up to 4 Rohan allies and put them into play\. Shuffle your deck\. If any of those allies are still in play at the end of the round, discard them\.?$/i, () => [{ s: 'rohan', do: 'muster' }]],
	[/^switch the active location with any other location in the staging area\.?$/i, () => [{ s: 'rohan', do: 'swap' }]],
	[/^Each Rohan hero can be declared as an attacker against enemies in the staging area this phase\.?$/i, () => [{ s: 'rohan', do: 'forth' }]],
	[/^Choose an enemy not engaged with you\. Engage the chosen enemy\.?$/i, () => [{ s: 'rohan', do: 'outrider' }]],
	[/^Choose a non-unique enemy engaged with you\. Excess damage dealt by this attack is assigned to the chosen enemy\.?$/i, () => [{ s: 'rohan', do: 'spill' }]],
	[/^Until the end of the phase, each Rohan character with a Mount attachment gets \+3 \[attack\]\.?$/i, () => [{ s: 'rohan', do: 'charge' }]],
	// Elves of Lórien
	[/^Return each Silvan ally you control to your hand\. Then, play each of those allies from your hand one at a time at no cost\.?$/i, () => [{ s: 'lorien', do: 'host' }]],
	[/^that ally gets \+1 \[willpower\] \+1 \[attack\] and \+1 \[defense\] until the end of the round\.?$/i, () => (['will', 'atk', 'def'] as const).map((stat): Step => ({ s: 'mod', to: { r: 'that' }, stat, n: 1, until: 'round' }))],
	[/^Search the top 5 cards of your deck for a Silvan ally\. Put that ally into play and shuffle the other cards back into your deck\. You can only play 1 copy of .+ each phase\.?$/i, () => [{ s: 'lorien', do: 'tree' }]],
	[/^If you have not engaged an enemy this round, exhaust .+ to declare him as an attacker \(and resolve his attack\) against an enemy not engaged with you\.?$/i, () => [{ s: 'quickStrike', self: true, where: 'away' }]],
	[/^Lower the cost of the next Silvan ally played this phase by 1 \(to a minimum of 1\)\.?$/i, () => [{ s: 'lorien', do: 'discount' }]],
	[/^name enemy, location,? or treachery\. If a card of the named type is revealed during this quest phase, exhaust .+ to ready attached hero\.?$/i, () => [{ s: 'lorien', do: 'wingfoot' }]],
	[/^return a Silvan ally from your discard pile to your hand\.?$/i, () => [{ s: 'fromPile', f: { type: 'ally', trait: 'Silvan' }, to: 'hand' }]],
	[/^Add her \[willpower\] to another character's \[willpower\] until the end of the phase\.?$/i, () => [{ s: 'lorien', do: 'nenya' }]],
	[/^Reveal the top card of your deck\. You can immediately play or put into play the revealed card for no cost, if able\. Otherwise, move the revealed card to the bottom of your deck\.?$/i, () => [{ s: 'lorien', do: 'vilya' }]],
	[/^declare him as an attacker against that enemy \(and resolve his attack\)\.\s+The defending enemy gets -2 \[defense\] for this attack\.?$/i, () => [{ s: 'quickStrike', self: true, back: true, defLess: 2 }]],
	[/^choose and ready one of that player['’]s characters\.?$/i, () => [{ s: 'readyOf' }]],
	[/^return each attachment attached to that character to its owner['’]s hand\.?$/i, () => [{ s: 'recover' }]],
	[/^Immediately declare him as an attacker \(and resolve his attack\) against an enemy in the staging area\.?$/i, () => [{ s: 'quickStrike', self: true, where: 'staging' }]],
	[/^Immediately declare it as an attacker \(and resolve its attack\) against an enemy in the staging area\. It gets \+1 \[attack\] during this attack\.?$/i, () => [{ s: 'quickStrike', that: true, where: 'staging', bonus: 1 }]],
	[/^Play a Silvan ally from your hand\. You do not need a resource match for this ally\.?$/i, () => [{ s: 'lorien', do: 'thranduil' }]],
	[/^choose and discard 1 of those cards\.?$/i, () => [{ s: 'lorien', do: 'cirdan' }]],
	[/^add 1 resource to a Noldor's resource pool, or to Aragorn's resource pool\.?$/i, () => [{ s: 'resource', to: { r: 'choose', f: { type: 'hero', trait: 'Noldor', orName: 'Aragorn' }, n: 1 }, n: 1 }]],
	[/^Either discard a card from your hand or pay 1 resource from Glorfindel.s pool to heal 2 damage on any character\.?$/i, () => {
		const heal: Step = { s: 'heal', to: { r: 'choose', f: { type: 'character', damaged: true }, n: 1 }, n: 2 }
		return [{ s: 'options', labels: ['discard a card from your hand', 'pay 1 resource from Glorfindel\u2019s pool'], opts: [[{ s: 'discardHand', who: 'you', n: 1 }, heal], [{ s: 'spend', n: 1 }, heal]] }]
	}],
	[/^deal 1 damage to an enemy not engaged with you\.?$/i, () => [{ s: 'lorien', do: 'archer' }]],
	// Erebor Guard: offered as it is played (engine.ts play())
	[/^reduce its cost by 2\.?$/i, () => []],
]

/** A whole effect → steps; sentences it can't read become manual steps (in order). */
export function parseEffect(text: string, ctx: Ctx): Step[] {
	// "After Gandalf enters play, (choose 1): …"
	let t = text.replace(/^,\s*/, '')
	// Lanwyn: "either ready Lanwyn or give her +2 [willpower]": she is the one who gets it
	t = t.replace(/^(either ready (.+?) or )give (?:him|her) (?=\+\d)/i, '$1$2 gets ')
	// "Forced: After a player …, he deals 1 damage …": that player
	t = t.replace(/^he (?=deals|discards|raises|must|exhausts|readies)/i, 'That player ')
	// "X is the number of players …"
	if (/X is the number of players/i.test(t)) t = t.replace(/,?\s*where X is the number of players(?: in the game)?/gi, '').replace(/X is the number of players(?: in the game)?\.?/gi, '').replace(/\bX\b/g, String(ctx.players))
	// riddles: one step for the whole text
	const rid = /^(.*?)Riddle: The first player names (.+?),? shuffles his deck,? (?:and|then|and then) discards the top (?:(\d+) )?cards?\. For each (?:of those cards|card)[^.]*\.(.*)$/i.exec(t)
	if (rid) {
		const on = (['type', 'cost', 'sphere', 'title', 'trait'] as const).filter((x) => new RegExp(`\\b${x}\\b`, 'i').test(rid[2]))
		return [...(rid[1].trim() ? parseEffect(rid[1], ctx) : []), { s: 'riddle', on, top: Number(rid[3] ?? 1) }, ...(rid[4].trim() ? parseEffect(rid[4], ctx) : [])]
	}
	if (ctx.name === 'Mithril Shirt' && /^reduce that amount by 1\.?$/i.test(t.trim())) return [{ s: 'ally', do: 'honour' }]
	if (ctx.name === 'Silver Harp' && /^return that card to your hand\.?$/i.test(t.trim())) return [{ s: 'gear', do: 'harp' }]
	if (ctx.name === 'Windfola' && /^commit that character to the quest\.?$/i.test(t.trim())) return [{ s: 'gear', do: 'windfola' }]
	for (const [re, make] of WHOLE) {
		const m = re.exec(t.trim())
		if (m) return make(m)
	}
	if (/!/.test(ctx.name)) t = t.split(ctx.name).join('this card')
	t = t.replace(/ instead if undefended\.\)/g, ' instead if this attack is undefended.)')
	const out: Step[] = []
	// "(choose 1): draw 3 cards, deal 4 damage to 1 enemy in play, or reduce your threat by 5."
	const ch = /^\(?choose (?:1|one)\)?:?\s*(.+?)\.?$/i.exec(t.trim())
	if (ch) {
		const parts = ch[1].split(/,\s*(?:or\s+)?|\s+or\s+/).map((x) => x.trim()).filter(Boolean)
		const opts = parts.map((x) => parseSentence(x, ctx))
		if (parts.length > 1 && opts.every((o) => o && o.length)) return [{ s: 'options', labels: parts, opts: opts as Step[][] }]
	}
	// "Deal X damage to each enemy. X is the number of …"
	let list = sentences(t)
	list = list.reduce<string[]>((a, s) => {
		if (a.length && /^X is the number of progress tokens on /.test(s) && /spend X /.test(a[a.length - 1])) a[a.length - 1] += ' ' + s
		else if (a.length && /^X is /.test(s) && /\(as a group\) exhaust X characters\.$/.test(a[a.length - 1])) a[a.length - 1] = a[a.length - 1].replace(/\.$/, `, where ${s}`)
		else a.push(s)
		return a
	}, [])
	const xs = list.find((s) => /^X is /.test(s))
	if (xs && amount(xs.replace(/^X is /, '').replace(new RegExp(`\\b${ctx.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), '~'))) list = list.filter((s) => s !== xs).map((s) => (/\bX\b/.test(s) && !/where X is/.test(s) ? s.replace(/\.?$/, `, where ${xs}`) : s))
	// "(The first player may spend 2 [baggins] resources to cancel this effect.)"
	const off = list.findIndex((s) => /^\(?(?:the )?.+? may .+ to cancel (?:this|these) (?:shadow )?effects?\.?\)?$/i.test(s))
	if (off > 0) {
		const m = /^\(?(?:the )?(first player|engaged player|defending player|you) may (.+?) to cancel/i.exec(list[off])
		const cost = m && readCost(m[2].replace(/\b(his|their)\b/g, 'your'), ctx.name)
		if (m && cost) {
			const then = parseEffect(list.filter((_, i) => i !== off).join(' '), ctx)
			return [{ s: 'buyOff', who: /first/i.test(m[1]) ? 'first' : /def/i.test(m[1]) ? 'defending' : 'you', cost, text: m[2], then }]
		}
	}
	// "Deal 1 damage to it. (2 damage instead if X.)"
	list = list.reduce<string[]>((a, s) => {
		const p = a.length - 1
		if (p >= 0 && /^\(.+ instead(?: if .+)?\.?\)\.?$/i.test(s) && !/undefended/i.test(s)) a[p] = `${a[p].replace(/\.$/, '')} ${s.replace(/\.?\)\.?$/, ')')}`
		else a.push(s)
		return a
	}, [])
	list = list.filter((s) => !/^\((?:progress is placed|trigger forced|to a minimum|if able|deal and resolve|deal a new|this |these |players |characters |see )[^)]*\)\.?$/i.test(s))
	const bare = list.length
	list = list.filter((s) => !/^\(?do not deal (?:it |them )?(?:a )?shadow cards?(?: (?:for|to) .+)?\.?\)?$/i.test(s))
	const dark = list.length < bare
	for (const s of list) {
		// "(X instead if this attack is undefended.)" / "(If this attack is undefended, also X.)"
		const un1 = /^\((.+?) instead if this attack is undefended\.?\)$/i.exec(s)
		const un2 = /^\(if this attack is undefended,\s*(also\s+)?(.+?)\.?\)$/i.exec(s)
		if ((un1 || un2) && out.length) {
			const body = un1 ? un1[1] : un2![2]
			const st = parseSentence(body, ctx)
			if (st && st.every((x) => x.s !== 'manual')) {
				if (un1 || (un2 && !un2[1] && /instead/.test(body))) {
					const prev = out.pop()!
					out.push({ s: 'undef', yes: st, no: [prev] })
				} else out.push({ s: 'undef', yes: st, no: [] })
				continue
			}
		}
		// an "(… instead if this attack is undefended.)" right after a step
		const inst = /^\((?:\+|-)?(\w+) (?:\[\w+\] |damage |characters? |progress tokens? |resources? )?instead if (?:this attack is )?undefended\.?\)$/i.exec(s)
		if (inst && out.length) {
			const last = out[out.length - 1] as Step & { alt?: number }
			const v = num(inst[1])
			if (v != null && 'n' in last) {
				const sign = 'n' in last && typeof last.n === 'number' && last.n < 0 ? -1 : 1
				;(last as { alt?: number }).alt = sign * v
				continue
			}
			if (v != null && last.s === 'exhaust') {
				last.alt = v
				continue
			}
		}
		const hw = special(s, out, ctx)
		if (hw) {
			out.push(...hw)
			continue
		}
		let st = instead(s, ctx) ?? parseSentence(s, ctx)
		// "choose a player. Each character controlled by that player …": his, not yours
		if (st && /\bthat player\b/i.test(s) && out.some((x) => x.s === 'pickPlayer') && /"ctl":"you"/.test(JSON.stringify(st))) st = [{ s: 'perPlayer', who: 'that', steps: st }]
		// "the first player makes a burgle attempt." (a lower-case start), "Exhaust Bilbo Baggins and spend 1 [baggins] resource." (a Travel cost)
		if (!st && /^[a-z]/.test(s)) st = parseSentence(s[0].toUpperCase() + s.slice(1), ctx)
		if (!st && /^(?:Exhaust|Spend|Pay|Discard) /.test(s)) st = readCost(s.replace(/\.$/, ''), ctx.name)
		if (st) out.push(...st.filter((x) => !(x.s === 'note' && !x.text)))
		else out.push({ s: 'manual', text: s })
	}
	if (dark) for (const x of out.flatMap((x) => (x.s === 'perPlayer' ? x.steps : x.s === 'when' ? x.then : [x]))) if (x.s === 'immediateAttack') x.noShadow = true
	return out
}

/** Sentences of the Hobbit heroes that are more than one step. */
const HOBBITS: [RegExp, () => Step[]][] = [
	[/^until the end of the round, that enemy does not make engagement checks\.?$/i, () => [{ s: 'lasting', to: { r: 'that' }, eff: [{ e: 'no', act: 'check' }], until: 'round' }]],
	[/^That enemy does not make engagement checks against you this (?:round|phase)\.?$/i, () => [{ s: 'ally', do: 'scout' }]],
	[/^discard a shadow card dealt to an enemy you are engaged with\.?$/i, () => [{ s: 'dropShadow' }]],
	// Sam Gamgee
	[/^he gets \+1 \[willpower\] \+1 \[attack\] and \+1 \[defense\] until the end of the round\.?$/i, () => (['will', 'atk', 'def'] as const).map((stat): Step => ({ s: 'mod', to: { r: 'self' }, stat, n: 1, until: 'round' }))],
	[/^search the top 5 cards of your deck for an ally that shares a Trait with .+ and put it into play\.?$/i, () => [{ s: 'hero', do: 'sam' }]],
	[/^that ally's owner searches the top 5 cards of their deck for an ally that shares a Trait with the discarded ally, puts it into play exhausted, and shuffles their deck\.?$/i, () => [{ s: 'hero', do: 'thengel' }]],
	[/^Lower the cost of the next card you play from your hand this round by 1\.?$/i, () => [{ s: 'hero', do: 'grima' }]],
	[/^at the end of the round, if that ally is still in play, add it to your hand\.?$/i, () => [{ s: 'delay', at: 'refresh', steps: [{ s: 'toHand', to: { r: 'that' } }] }]],
	// Frodo (The Black Riders, The Road Darkens)
	[/^cancel the effect of an encounter card just revealed from the encounter deck\.?$/i, () => [{ s: 'hero', do: 'unreveal' }]],
	[/^shuffle that card back into the encounter deck and reveal another encounter card\.?$/i, () => []],
	[/^target the attacking enemy\.?$/i, () => []],
	[/^then, this attack deals no damage and each player raises his threat by 2\.?$/i, () => [{ s: 'noHarm' }, { s: 'threat', who: 'each', n: 2 }]],
]

/** Steps inside "each player …" and conditions too. */
const flat = (out: Step[]): Step[] => out.flatMap((x) => (x.s === 'perPlayer' ? flat(x.steps) : x.s === 'when' || x.s === 'if' || x.s === 'buy' ? [x, ...flat(x.then)] : [x]))
/** Sentences that change the step before them, or read as a few steps at once. [] = taken care of. */
function special(s: string, out: Step[], ctx: Ctx): Step[] | null {
	let m: RegExpExecArray | null
	const hob = HOBBITS.find(([re]) => re.test(s))
	if (hob) return hob[1]()
	// "Reveal 3 encounter cards per player. Bilbo Baggins may spend X resources to reduce the total number … by X."
	if (/^Bilbo Baggins may spend X resources to reduce the (?:total )?number of encounter cards revealed by X\.?$/i.test(s)) {
		const r = flat(out).filter((x) => x.s === 'reveal').pop()
		if (!r || r.s !== 'reveal') return null
		r.bilbo = true
		return []
	}
	if (/^\(If there was already an active location, there are now 2 active locations\.?\)$/i.test(s)) {
		const a = flat(out).filter((x) => x.s === 'activate').pop()
		if (!a || a.s !== 'activate') return null
		a.second = true
		return []
	}
	if (/^The first player must choose to answer the riddle on this card\.?$/i.test(s)) return [{ s: 'asRiddle' }]
	// "Place 3 progress on the current quest (bypassing any active location)."
	if (/\(bypassing any active locations?\)/i.test(s)) {
		const t = s.replace(/\s*\(bypassing any active locations?\)/i, '')
		const a = special(t, out, ctx) ?? parseSentence(t, ctx) ?? parseSentence(t[0].toUpperCase() + t.slice(1), ctx)
		if (!a) return null
		for (const x of flat(a)) if (x.s === 'progress') x.bypass = true
		return a
	}
	// Mount Doom: Fortitude tests
	const fort = () => flat(out).filter((x) => x.s === 'fort').pop() as Extract<Step, { s: 'fort' }> | undefined
	if ((m = /^(?:(Each player|The first player) )?makes? a Fortitude test(?: to travel here)?\.?$/i.exec(s))) {
		const t: Step = { s: 'fort' }
		return m[1] ? [{ s: 'perPlayer', who: /^each/i.test(m[1]) ? 'each' : 'first', steps: [t] }] : [t]
	}
	if ((m = /^If (?:(?:you fail|he fails|a player fails|the first player fails) this test|this test is unsuccessful), (.+?)\.?$/i.exec(s)) && fort()) {
		const t = m[1]
		const st: Step[] | null = /^the Ring-bearer claims The One Ring(?: for himself)? and the players lose the game$/i.test(t) ? [{ s: 'end', win: false }]
			: /^no more than \d+ progress can be placed here this round$/i.test(t) ? [{ s: 'lasting', to: { r: 'self' }, eff: [{ e: 'cap', n: { base: Number(/\d+/.exec(t)![0]) } }], until: 'round' }]
			: /^he discards cards from the top of the encounter deck until an enemy is discarded and puts that enemy into play engaged with him$/i.test(t) ? [{ s: 'until', f: { type: 'enemy' }, n: 1 }, { s: 'found', to: 'engaged' }]
			: parseSentence(t.replace(/^he raises his /i, 'raise your ').replace(/^./, (c) => c.toUpperCase()), ctx)
		if (!st || st.some((x) => x.s === 'manual')) return null
		fort()!.fail = st
		return []
	}
	if ((m = /^If (?:a player passes this test|the test is successful), (.+?)\.?$/i.exec(s)) && fort()) {
		const st: Step[] | null = /^he places a resource here$/i.test(m[1]) ? [{ s: 'token', what: 'res', to: { r: 'self' }, n: 1 }] : /the players win the game$/i.test(m[1]) ? [{ s: 'end', win: true }] : null
		if (!st) return null
		fort()!.pass = st
		return []
	}
	if (/^Discard 1 extra encounter card for each player\.?$/i.test(s) && fort()) return (fort()!.cards = ctx.players), []
	if ((m = /^If The One Ring is exhausted, add \((S+)\) to the test\.?$/i.exec(s)) && fort()) return (fort()!.ring = m[1].length), []
	if ((m = /^At the end of the quest phase, if the number of resources here is equal to or greater than the number of players, advance to stage (\d)A?\.?$/i.exec(s)))
		return [{ s: 'delay', at: 'quest', steps: [{ s: 'when', cond: [{ x: { c: 'count', of: { o: 'res' }, op: '>=', n: 0, per: 1 } }], then: [{ s: 'advance', n: Number(m[1]) }] }] }]
	if ((m = /^Shuffle the encounter discard pile into the encounter deck and travel to (.+?)\.?$/i.exec(s)) && isCardName(m[1])) return [{ s: 'shuffleDiscardIn' }, { s: 'addNamed', name: m[1], to: 'active' }]
	if (/^each player assigns X damage among characters he controls, where X is the tens digit of his threat(?: dial)?\.?$/i.test(s))
		return [{ s: 'perPlayer', who: 'each', steps: [{ s: 'assign', n: { base: 0, mul: 1, of: { o: 'yourTens' } }, f: { type: 'character', ctl: 'you' } }] }]
	if ((m = /^(.+?) engages that player and makes an immediate attack\.?$/i.exec(s)) && m[1] === ctx.name) return [{ s: 'engage', to: { r: 'self' }, who: 'that' }, { s: 'immediateAttack', to: { r: 'self' }, who: 'that' }]
	if ((m = /^If (.+?) is not in play, search the encounter deck and discard pile for (.+?) and put (?:him|her|it) into play engaged with the first player\.?$/i.exec(s)) && m[1] === m[2] && isCardName(m[1]))
		return [{ s: 'when', cond: [{ x: { c: 'zone', t: { type: 'card', name: m[1] }, z: 'play' }, not: true }], then: [{ s: 'perPlayer', who: 'first', steps: [{ s: 'fetchEnc', f: { type: 'enemy', name: m[1] }, discardToo: true, to: 'engaged', must: true }] }] }]
	// Heavy and Tired
	if (/^exhaust attached hero and discard each non-objective attachment on it\.?$/i.test(s)) return [{ s: 'exhaust', to: { r: 'attached' } }, { s: 'discard', to: { r: 'each', f: { type: 'attachment', nonObjective: true, onHost: true } } }]
	// "(+3 [attack] instead if it is The Mouth of Sauron)", "(+2 [attack] instead if you failed a Fortitude test this round)"
	if (ctx.shadow && (m = /^Attacking enemy gets \+(\d+) \[attack\] \(\+(\d+) \[attack\] instead if (?:it is (.+?)|(you failed a Fortitude test this round))\.?\)\.?$/i.exec(s)) && (m[4] || isCardName(m[3]))) {
		const up = (k: string): Step[] => [{ s: 'mod', to: { r: 'attacker' }, stat: 'atk', n: Number(k), until: 'phase' }]
		return [{ s: 'when', cond: [{ x: m[4] ? { c: 'fort', who: 'defending' } : { c: 'fighter', who: 'attacker', f: { type: 'card', name: m[3] } } }], then: up(m[2]), else: up(m[1]) }]
	}
	if (ctx.shadow && /^If you failed a Fortitude test this round, this attack is considered undefended\.?$/i.test(s)) return [{ s: 'when', cond: [{ x: { c: 'fort', who: 'defending' } }], then: [{ s: 'setUndefended' }] }]
	if (ctx.shadow && (m = /^If (?:the )?attacking enemy is (.+?), (?:she|he|it) makes an additional attack after this one\.?$/i.exec(s)) && isCardName(m[1])) return [{ s: 'when', cond: [{ x: { c: 'fighter', who: 'attacker', f: { type: 'card', name: m[1] } } }], then: [{ s: 'extraAttack' }] }]
	// (stageBlocked() keeps to it)
	if (/^This stage cannot be defeated unless .+ is the active location\.?$/i.test(s)) return []
	// The Black Gate Opens
	if (/^In player order, each player places the top card of his deck faceup in front of him until there are a total of 4 faceup player cards between the players\.?$/i.test(s)) return [{ s: 'embassy' }]
	if (out.some((x) => x.s === 'embassy') && /^(?:Place the top 4 cards of the encounter deck faceup|Starting with the highest cost player card, pair each|For each pair, the first player must choose)/i.test(s)) return []
	if ((m = /^Each player searches the encounter deck and discard pile for a different ([^.]+?) enemy and adds it to the staging area\.?$/i.exec(s))) {
		const ts = m[1].split(/,? or |, /).map((x) => x.trim())
		if (ts.length > 1) return [{ s: 'perPlayer', who: 'each', steps: [{ s: 'fetchEnc', f: { type: 'enemy', trait: ts.join('|') }, discardToo: true, to: 'staging', differ: true }] }]
	}
	if ((m = /^Shuffle 1 of your set aside (.+?) allies with the encounter keyword into the encounter deck\.?$/i.exec(s))) return [{ s: 'shuffleAside', name: m[1], own: true }]
	if ((m = /^The first player chooses a player to take control of (.+?)\.?$/i.exec(s)) && m[1] === ctx.name) return [{ s: 'takeControl', to: { r: 'self' }, pick: true }]
	if ((m = /^Shuffle ([A-Z][\w'-]+) into the encounter deck\.?$/.exec(s)) && isCardName(m[1])) return [{ s: 'shuffleAside', name: m[1] }]
	if (/^(?:This stage cannot be defeated|Each round the players survive gives the Ring-bearer more time to fulfill the quest to Mount Doom)\.?$/i.test(s)) return []
	if (/^Then, he puts that enemy into play engaged with him\.?$/i.test(s) && flat(out).some((x) => x.s === 'until')) return [{ s: 'perPlayer', who: 'first', steps: [{ s: 'found', to: 'engaged' }] }]
	if ((m = /^choose a non-unique, non-(\S+) enemy in the staging area and place it facedown under (.+?)\.?$/i.exec(s)) && m[2] === ctx.name) return [{ s: 'tuck', f: { type: 'enemy', common: true, nonTrait: m[1], zone: 'staging' } }]
	if (/^put each enemy under it into play engaged with the first player\.?$/i.test(s)) return [{ s: 'untuck', first: true }]
	if ((m = /^The first player must choose: either take control of (.+?), or spend (\d+) \[(\w+)\] resources? and discard \1 to discard a non-unique enemy in the staging area\.?$/i.exec(s)) && m[1] === ctx.name)
		return [{ s: 'perPlayer', who: 'first', steps: [{ s: 'options', labels: [`take control of ${m[1]}`, `spend ${m[2]} [${m[3]}] resource and discard ${m[1]}: discard a non-unique enemy in the staging area`], opts: [[{ s: 'takeControl', to: { r: 'self' } }], [{ s: 'pay', n: Number(m[2]), sphere: m[3][0].toUpperCase() + m[3].slice(1) }, { s: 'discard', to: { r: 'self' } }, { s: 'discard', to: { r: 'choose', f: { type: 'enemy', common: true, zone: 'staging' }, n: 1 } }]] }] }]
	if (/^This attack deals no damage\.?$/i.test(s) && ctx.shadow) return [{ s: 'noHarm' }]
	// "Choose a non-unique enemy in the staging area. Engage it and deal it a shadow card.": the chosen one, not the attacker
	if (ctx.shadow && /^Engage it and deal it a shadow card\.?$/i.test(s) && out[out.length - 1]?.s === 'pick') return [{ s: 'engage', to: { r: 'that' }, who: 'you' }, { s: 'extraShadow', to: { r: 'that' } }]
	// Core Set
	if (/^add 1 resource to his resource pool for each point of damage he just suffered\.?$/i.test(s)) return [{ s: 'token', what: 'res', to: { r: 'self' }, n: { base: 0, mul: 1, of: { o: 'placed' } } }]
	if ((m = /^add 1 resource to his resource pool for each point of damage he just suffered \(to a maximum of (\d+) resources per round\)\.?$/i.exec(s))) return [{ s: 'token', what: 'res', to: { r: 'self' }, n: { base: 0, mul: 1, of: { o: 'placed' } }, perRound: Number(m[1]) }]
	if (/^add his \[defense\] to the defending hero's \[defense\] for this attack\.?$/i.test(s)) return [{ s: 'addDefense' }]
	if ((m = /^put (.+?) into play from your hand(?:, under any player['’]s control)?\.?$/i.exec(s)) && m[1] === ctx.name) return [{ s: 'putSelf' }]
	// Curious Brandybuck, Háma
	if ((m = /^place (.+?) on the bottom of its owner['’]s deck\.?$/i.exec(s)) && m[1] === ctx.name) return [{ s: 'ally', do: 'bury1' }]
	if ((m = /^At the end of the phase, discard (.+?)\.?$/i.exec(s)) && m[1] === ctx.name) return [{ s: 'delay', at: 'phase', steps: [{ s: 'discard', to: { r: 'self' } }] }]
	if (/^choose an enemy(?: card)? in the staging area or (?:currently )?engaged with another player\.?$/i.test(s)) return [{ s: 'pick', to: { r: 'choose', f: { type: 'enemy', apart: true }, n: 1 } }]
	if (/^that card's controller draws (\d+) cards?\.?$/i.test(s)) return [{ s: 'draw', who: 'that', n: Number(/\d+/.exec(s)![0]) }]
	if ((m = /^All (\w+) characters also get (.+) until the end of the (phase|round)\.?$/i.exec(s))) return parseSentence(`Until the end of the ${m[3]}, each ${m[1]} character gets ${m[2]}`, ctx)
	if (/^Ready all characters? cards in play\.?$/i.test(s)) return [{ s: 'ready', to: { r: 'each', f: { type: 'character' } } }]
	// Riddermark Knight
	if ((m = /^At the end of this attack, discard (.+?)\.?$/i.exec(s)) && m[1] === ctx.name) return [{ s: 'rohan', do: 'spent' }]
	if ((m = /^At the end of the phase, if that (?:ally|character|card) is still in play, (?:(return it to (?:your|its owner's) hand)|discard it(?: from play)?)\.?$/i.exec(s))) return [{ s: 'delay', at: 'phase', steps: [{ s: m[1] ? 'toHand' : 'discard', to: { r: 'that' } }] }]
	if (/^You may move that card to the bottom of the deck\.?$/i.test(s) && out[out.length - 1]?.s === 'peekEnc') return ((out[out.length - 1] as { mayBottom: boolean }).mayBottom = true), []
	if ((m = /^Heal up to (\d+) damage (?:on|from) (?:any )?(?:1|a|an|one) (hero|character|ally)\.?$/i.exec(s))) return [{ s: 'heal', to: { r: 'choose', f: { type: m[2].toLowerCase() as 'hero' }, n: 1 }, n: Number(m[1]) }]
	if ((m = /^return the topmost (attachment|event|ally) in any player's discard pile to his hand\.?$/i.exec(s))) return [{ s: 'fromDiscard', f: { type: m[1].toLowerCase() as 'event' } }]
	if (/^Until the end of the phase, that (?:enemy|location|card) does not contribute its \[threat\](?: (?:to|towards) the total \[threat\] in the staging area)?\.?$/i.test(s)) return [{ s: 'zero', to: { r: 'that' }, stats: ['threat'], until: 'phase' }]
	if ((m = /^Look at the top (X|\d+) cards of any player's deck, add 1 of those cards to its owner's hand, and return the rest to the top of the deck in any order\.?$/i.exec(s))) return [{ s: 'lookTop', n: m[1] === 'X' ? { base: 0, mul: 1, of: { o: 'x' } } : Number(m[1]) }]
	if ((m = /^Give attached (?:hero|character) \+(\d+) \[(\w+)\] or \+(\d+) \[(\w+)\] until the end of the (phase|round)\.?$/i.exec(s))) {
		const one = (k: string, w: string): Step[] => [{ s: 'mod', to: { r: 'attached' }, stat: STAT[w.toLowerCase()], n: Number(k), until: m![5].toLowerCase() as 'phase' }]
		return [{ s: 'options', labels: [`+${m[1]} [${m[2]}]`, `+${m[3]} [${m[4]}]`], opts: [one(m[1], m[2]), one(m[3], m[4])] }]
	}
	if (/^look at that shadow card\.?$/i.test(s)) return [{ s: 'peekShadow' }]
	if ((m = /^Reduce one player's threat by (\d+), or reduce each player's threat by (\d+)\.?$/i.exec(s))) return [{ s: 'options', labels: [`one player's threat -${m[1]}`, `each player's threat -${m[2]}`], opts: [[{ s: 'threat', who: 'choose', n: -Number(m[1]) }], [{ s: 'threat', who: 'each', n: -Number(m[2]) }]] }]
	if (/^Put the remaining cards back in any order\.?$/i.test(s)) return [{ s: 'orderBack' }]
	if (/^reveal the top card of each player's deck\.?$/i.test(s)) return [{ s: 'revealDecks' }]
	if (/^Look at a facedown shadow card dealt to an engaged enemy\.?$/i.test(s)) return [{ s: 'lookShadow' }]
	if ((m = /^(?:Then, )?you may give control of (.+?) to another player\.?$/i.exec(s)) && m[1] === ctx.name) return [{ s: 'buy', cost: [], text: `give control of ${m[1]} to another player`, then: [{ s: 'giveSelf' }] }]
	if ((m = /^discard (.+?) unless the players as a group spend (\d+) \[(\w+)\] resources?\.?$/i.exec(s)) && m[1] === ctx.name) return [{ s: 'toll', n: Number(m[2]), sphere: m[3][0].toUpperCase() + m[3].slice(1), or: [{ s: 'discard', to: { r: 'self' } }] }]
	if (/^Until the end of the round, the chosen card does not contribute its \[threat\]\.?$/i.test(s)) return [{ s: 'zero', to: { r: 'that' }, stats: ['threat'] }]
	if ((m = /^give it doomed (\d+)\.?$/i.exec(s))) return [{ s: 'doomed', n: Number(m[1]) }]
	if ((m = /^That player may put into play 1 ally from his hand with a printed cost (\d+) or lower\.?$/i.exec(s))) return [{ s: 'putFromHand', f: { type: 'ally' }, max: Number(m[1]), that: true }]
	if ((m = /^Give control of (.+?) to another player\.?$/i.exec(s)) && m[1] === ctx.name) return [{ s: 'giveSelf' }]
	if (/^(?:Then, )?discard that card,? and replace it with the next card from the encounter deck\.?$/i.test(s) && out.some((x) => x.s === 'cancel')) return [{ s: 'perPlayer', who: 'that', steps: [{ s: 'reveal', n: 1 }] }]
	if (ctx.player && (m = /^Remove (.+?) from the game\.?$/i.exec(s)) && (m[1] === ctx.name || /^this (?:card|event)$/i.test(m[1]))) return [{ s: 'discard', to: { r: 'self' }, gone: true }]
	if (/^Shuffle that player's discard pile (?:back )?into his deck\.?$/i.test(s)) return [{ s: 'discardIn' }]
	if ((m = /^Return (?:1|an?|one) (?:\[(\w+)\] )?(card|ally|event|attachment)(?: card)? from your discard pile to your hand\.?$/i.exec(s))) return [{ s: 'fromPile', f: { type: m[2].toLowerCase() as 'card', ...(m[1] ? { sphere: m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() } : {}) }, to: 'hand' }]
	if ((m = /^Choose (?:an?|1) (ally|hero)( with a printed cost of X)? in any player's discard pile\.?$/i.exec(s))) return [{ s: 'fromPile', f: { type: m[1].toLowerCase() as 'ally' }, any: true, to: 'play', ...(m[2] ? { x: true } : {}) }]
	if ((m = /^Put that (?:card|ally|hero) into play,? under (your|its owner's) control\.?$/i.exec(s)) && out[out.length - 1]?.s === 'fromPile') {
		if (/^its/i.test(m[1])) (out[out.length - 1] as { owner?: boolean }).owner = true
		return []
	}
	if (/^\(The chosen ally can belong to any sphere of influence\.?\)$/i.test(s)) return []
	if ((m = /^At the end of the phase in which you trigger this effect, shuffle (.+?) back into your deck\.?$/i.exec(s)) && m[1] === ctx.name) return [{ s: 'delay', at: 'phase', steps: [{ s: 'shuffleSelf' }] }]
	if (/^Exhaust a character you control to immediately declare it as an attacker \(and resolve its attack\) against any eligible enemy target\.?$/i.test(s)) return [{ s: 'quickStrike' }]
	if (/^That enemy cannot attack that player (?:this phase|until the end of the phase)\.?$/i.test(s)) return [{ s: 'truce' }]
	if (/^That player's engaged enemies cannot attack that player (?:this phase|until the end of the phase)\.?$/i.test(s)) return [{ s: 'truce', all: true }]
	if (/^That player may declare any number of his eligible characters as defenders against each enemy attacking him this phase\.?$/i.test(s)) return [{ s: 'together' }]
	// The Tower of Cirith Ungol
	const ungol = (x: string) => flat(out).some((y) => y.s === 'ungol' && y.do === x)
	if (/^The first player loses control of the Ring-bearer, places it faceup under Topmost Chamber as a guarded objective\.?$/i.test(s)) return [{ s: 'ungol', do: 'chamber' }]
	if (/^(?:Then, )?the first player attaches Last of the Company to a hero he controls and attaches The One Ring to that hero\.?$/i.test(s) && ungol('chamber')) return []
	if ((m = /^Shuffle the encounter discard pile into the encounter deck and discard cards until (\d+) (enem(?:y|ies)|locations?|treacher(?:y|ies)) (?:is|are) discarded\.?$/i.exec(s)))
		return [{ s: 'shuffleDiscardIn' }, { s: 'until', f: { type: /^e/i.test(m[2]) ? 'enemy' : /^l/i.test(m[2]) ? 'location' : 'treachery' }, n: Number(m[1]) }]
	if (/^If there is a copy of that enemy in the staging area, discard that copy as well\.?$/i.test(s)) return [{ s: 'ungol', do: 'copy' }]
	if (/^If there is not, add the discarded enemy to the staging area\.?$/i.test(s) && ungol('copy')) return []
	// (stageBlocked() and freeBearer() keep to these)
	if (/^This stage cannot be defeated unless .+ is in the victory display\.?$/i.test(s) || /^When the Ring-bearer is free of encounters, the first player gains control of it\.?$/i.test(s)) return []
	if ((m = /^The first player moves (.+?) from the victory display to the staging area \((?:location|(enemy)) side faceup\)\.?$/i.exec(s)) && isCardName(m[1])) return [{ s: 'addNamed', name: m[1], to: 'staging', vp: true, ...(m[2] ? { side: 'B' as const } : {}) }]
	if ((m = /^flip (.+?) to its enemy side and move it to the staging area\.?$/i.exec(s)) && m[1] === ctx.name) return [{ s: 'ungol', do: 'flip' }]
	if (/^If you are engaged with another enemy, resolve this attack against that enemy\.?$/i.test(s) && ctx.shadow) return [{ s: 'ungol', do: 'turn' }]
	if (/^Each player must choose: either discard your hand \(with at least 3 cards in it\), or he reveals an encounter card\.?$/i.test(s))
		return [{ s: 'perPlayer', who: 'each', steps: [{ s: 'options', labels: ['discard your hand (at least 3 cards)', 'reveal an encounter card'], opts: [[{ s: 'ungol', do: 'hand' }], [{ s: 'reveal', n: 1 }]] }] }]
	if ((m = /^(.+?) gets -X engagement cost until the end of the round\.?$/i.exec(s)) && m[1] === ctx.name) return [{ s: 'mod', to: { r: 'self' }, stat: 'eng', n: { base: 0, mul: -1, of: { o: 'placed' } }, until: 'round' }]
	if (/^X is the amount of progress just placed\.?$/i.test(s) && /"placed"/.test(JSON.stringify(out))) return []
	if (/^Until the end of the phase, that enemy gets -X \[threat\], where X is the attached hero's \[willpower\]\.?$/i.test(s)) return [{ s: 'mod', to: { r: 'that' }, stat: 'threat', n: { base: 0, mul: -1, of: { o: 'hostStat', stat: 'will' } }, until: 'phase' }]
	// The Battle of the Pelennor Fields
	if (/^The players may attach Esquire of Rohan and Esquire of Gondor to different heroes\.?$/i.test(s)) return [{ s: 'pelennor', do: 'esquires' }]
	if ((m = /^Each player adds 1 set aside (.+?) to the staging area and reveals an encounter card\.?$/i.exec(s))) return [{ s: 'perPlayer', who: 'each', steps: [{ s: 'addNamed', name: m[1], to: 'staging' }, { s: 'reveal', n: 1 }] }]
	if (/^Starting with the first player, each player discards cards from the top of his deck until he discards an ally that is not in play\.?$/i.test(s)) return [{ s: 'pelennor', do: 'retreat' }]
	if (/^Put the discarded ally into play in the staging area and treat its text box as if it were blank until the end of the phase\.?$/i.test(s) && out.some((x) => x.s === 'pelennor')) return []
	if (/^Each player takes control of each ally he owns in the staging area and exhausts it\.?$/i.test(s)) return [{ s: 'pelennor', do: 'home' }]
	if ((m = /^The first player adds (.+?) \((?:Captain|(Sorcerer)) side faceup\) to the staging area\.?$/i.exec(s)) || (m = /^The first player adds (.+?) to the staging area \((?:Captain|(Sorcerer)) side faceup\)\.?$/i.exec(s))) {
		const names = m[1].split(/, and |, | and /)
		const side = m[2] ? { side: 'B' as const } : {}
		if (names.every(isCardName)) return names.map((name) => ({ s: 'addNamed', name, to: 'staging', ...(name === names[names.length - 1] ? side : {}) }))
	}
	if ((m = /^Then, he searches the encounter deck and discard pile for an? (.+?) and attaches it to (.+?), if able\.?$/i.exec(s)) && isCardName(m[1]) && isCardName(m[2])) return [{ s: 'attachNamed', name: m[1], to: { r: 'named', name: m[2] } }, { s: 'shuffleEnc' }]
	if (/^Each other player searches the encounter deck and discard pile for a different enemy and adds it to the staging area\.?$/i.test(s)) return [{ s: 'perPlayer', who: 'eachOther', steps: [{ s: 'fetchEnc', f: { type: 'enemy' }, discardToo: true, to: 'staging', differ: true }] }]
	if (/^place progress on this stage equal to its total \[threat\] \(progress must be placed on any active location first\.?\)\.?$/i.test(s)) return [{ s: 'progress', to: { r: 'self' }, n: { base: 0, mul: 1, of: { o: 'goneThreat' } }, first: true }]
	if (/^(?:Then, )?if .+ has no hit points remaining, the players lose the game\.?$/i.test(s)) return [{ s: 'when', cond: [{ x: { c: 'count', of: { o: 'hpLeft' }, op: '<=', n: 0 } }], then: [{ s: 'end', win: false }] }]
	if ((m = /^Remove a hero you control from the quest and attach (.+?) to that hero\.?$/i.exec(s)) && m[1] === ctx.name) return [{ s: 'removeFromQuest', to: { r: 'choose', f: { type: 'hero', ctl: 'you', without: { name: ctx.name } }, n: 1 } }, { s: 'attachSelf', to: { r: 'that' }, limit: true }]
	if (/^Limit 1 per (?:hero|character|enemy|location)\.?$/i.test(s)) {
		const at = flat(out).filter((x) => x.s === 'attachSelf').pop() as { limit?: boolean } | undefined
		if (at) {
			at.limit = true
			return []
		}
	}
	if ((m = /^If this attack damages a hero, attach (.+?) to that hero\.?$/i.exec(s)) && m[1] === ctx.name) return [{ s: 'after', kill: 'damage', then: [{ s: 'attachSelf', to: { r: 'that' }, limit: true, struck: true }] }]
	if (/^Until the end of the phase, add 1 to the total \[threat\] in the staging area for each ally in your discard pile\.?$/i.test(s)) return [{ s: 'stagingThreat', n: { base: 0, mul: 1, of: { o: 'discardAllies' } } }]
	if (/^Until the end of the round, treat the (?:printed )?text box of each damaged character as if it were blank(?:,? except for Traits| \(except for Traits\))?\.?$/i.test(s)) return [{ s: 'blank', to: { r: 'each', f: { type: 'character', damaged: true } } }]
	if ((m = /^If (.+?) is in play, engage (.+?) and deal it a shadow card\.?$/i.exec(s)) && ctx.shadow && isCardName(m[1]) && m[2] === ctx.name) return [{ s: 'when', cond: [{ x: { c: 'zone', t: { type: 'card', name: m[1] }, z: 'play' } }], then: [{ s: 'pelennor', do: 'orc' }] }]
	if ((m = /^(.+?) makes an immediate attack against each player, in turn order(?: to travel here)?\.?$/i.exec(s)) && isCardName(m[1])) return [{ s: 'immediateAttack', to: { r: 'named', name: m[1] }, who: 'each', at: true }]
	if ((m = /^place (\d+) resources? on (.+?) \(Limit (\d+) resources\.?\)\.?$/i.exec(s)) && m[2] === ctx.name) return [{ s: 'token', what: 'res', to: { r: 'self' }, n: Number(m[1]), max: Number(m[3]) }]
	if (/^Then, if there are no resources here, the first player takes control of Aragorn and adds The Corsair Fleet to the victory display\.?$/i.test(s)) return [{ s: 'when', cond: [{ x: { c: 'count', of: { o: 'res' }, op: '<=', n: 0 } }], then: [{ s: 'pelennor', do: 'fleet' }] }]
	// The Siege of Gondor
	if ((m = /^(?:Then, )?if there are (\d+) damage tokens here, discard (.+?) and assign (\d+) damage among characters in play\.?$/i.exec(s)) && m[2] === ctx.name)
		return [{ s: 'when', cond: [{ x: { c: 'count', of: { o: 'damage' }, op: '>=', n: Number(m[1]) } }], then: [{ s: 'discard', to: { r: 'self' } }, { s: 'assign', n: Number(m[3]), f: { type: 'character' } }] }]
	if ((m = /^(Each player must choose: )?either add (\d+) to the total \[threat\] in the staging area until the end of the phase, or (discard the highest cost attachment you control)\.?$/i.exec(s))) {
		const o: Step = { s: 'options', labels: [`add ${m[2]} to the total [threat] in the staging area`, m[3]], opts: [[{ s: 'stagingThreat', n: Number(m[2]) }], [{ s: 'discard', to: { r: 'most', f: { ctl: 'you', type: 'attachment' }, stat: 'cost' } }]] }
		return m[1] ? [{ s: 'perPlayer', who: 'each', steps: [o] }] : [o]
	}
	if ((m = /^(?:Then, )?(each player must choose: )?either (reveal an encounter card|immediately end the quest phase \(without resolving the quest\)), or (assign X damage among (questing )?characters (?:you control|he controls)), where X is (.+?)\.?$/i.exec(s))) {
		const n = amount(m[5])
		if (!n) return null
		const o: Step = { s: 'options', labels: [m[2], m[3].replace('he controls', 'you control').replace('X', `X (${m[5]})`)], opts: [[/^reveal/i.test(m[2]) ? { s: 'reveal', n: 1 } : { s: 'endPhase' }], [{ s: 'assign', n, f: { ctl: 'you', type: 'character', ...(m[4] ? { committed: true } : {}) } }]] }
		return m[1] ? [{ s: 'perPlayer', who: 'each', steps: [o] }] : [o]
	}
	// The Passing of the Grey Company
	if (/^Each player attaches a copy of Overcome by Fear to his threat dial\.?$/i.test(s)) return [{ s: 'grey', do: 'setup' }]
	if ((m = /^(each player must choose: )?(?:you must )?either attach a set aside Overcome by Fear to your threat dial, or (.+?)\.?$/i.exec(s))) {
		const mine = m[2].replace(/^it makes an immediate attack$/i, `${ctx.name} makes an immediate attack against you`)
		// (the enemy may still be in the staging area: against you, whoever it is engaged with)
		const b: Step[] = mine.toLowerCase() === `${ctx.name} makes an immediate attack against you`.toLowerCase() ? [{ s: 'immediateAttack', to: { r: 'self' }, who: 'you', at: true }] : parseEffect(mine[0].toUpperCase() + mine.slice(1), ctx)
		if (b.some((x) => x.s === 'manual')) return null
		const o: Step = { s: 'options', labels: ['attach a set-aside Overcome by Fear to your threat dial', mine], opts: [[{ s: 'grey', do: 'fear' }], b] }
		return m[1] ? [{ s: 'perPlayer', who: 'each', steps: [o] }] : [o]
	}
	if (/^Each player may add 1 resource to the resource pool of each hero he controls\.?$/i.test(s))
		return [{ s: 'perPlayer', who: 'each', steps: [{ s: 'if', cond: '__may:add 1 resource to each hero you control and raise your threat by 3', then: [{ s: 'resource', to: { r: 'each', f: { type: 'hero', ctl: 'you' } }, n: 1 }, { s: 'threat', who: 'you', n: 3 }] }] }]
	if (/^Each player who does so must raise his threat by 3\.?$/i.test(s) && flat(out).some((x) => x.s === 'if')) return []
	if (/^discard all cards in each player's hand and advance to stage 2A\.?$/i.test(s)) return [{ s: 'grey', do: 'hands' }, { s: 'advance', n: 2 }]
	if (/^each player must choose: either raise your threat by 1, or you cannot play cards this phase\.?$/i.test(s))
		return [{ s: 'perPlayer', who: 'each', steps: [{ s: 'options', labels: ['raise your threat by 1', 'you cannot play cards this phase'], opts: [[{ s: 'threat', who: 'you', n: 1 }], [{ s: 'grey', do: 'noPlay' }]] }] }]
	if (/^Each player searches the encounter deck for a different location and adds it to the staging area\.?$/i.test(s)) return [{ s: 'ownLocation' }]
	if (/^Add The Stone of Erech and Army of the Dead \(enemy side faceup\) to the staging area\.?$/i.test(s)) return ['Stone of Erech', 'Army of the Dead'].map((name) => ({ s: 'addNamed', name, to: 'staging' }) as Step)
	if (/^Each player may raise his threat by 3 to detach Overcome by Fear from his threat dial and set it aside, out of play\.?$/i.test(s))
		return [{ s: 'perPlayer', who: 'each', steps: [{ s: 'when', cond: [{ x: { c: 'count', of: { o: 'cards', f: { type: 'card', name: 'Overcome by Fear', ctl: 'you' } }, op: '>=', n: 1 } }], then: [{ s: 'if', cond: '__may:raise your threat by 3 to set Overcome by Fear aside, out of play', then: [{ s: 'threat', who: 'you', n: 3 }, { s: 'grey', do: 'calm' }] }] }] }]
	if (/^(?:Then,? )?you may spend 1 \[fellowship\] resource to detach Overcome by Fear and set it aside, out of play\.?$/i.test(s))
		return [{ s: 'buy', cost: [{ s: 'pay', n: 1, sphere: 'Fellowship' }], text: 'spend 1 [fellowship] resource to set Overcome by Fear aside, out of play', then: [{ s: 'grey', do: 'calm' }] }]
	if (/^Attacking enemy gets \+1 \[attack\] and loses the Phantom keyword for this attack\.?$/i.test(s)) return [{ s: 'mod', to: { r: 'attacker' }, stat: 'atk', n: 1, until: 'phase' }, { s: 'grey', do: 'solid' }]
	if ((m = /^Each player with threat (\d+) or higher deals (\d+) damage to each exhausted character he controls\.?$/i.exec(s)))
		return [{ s: 'perPlayer', who: 'each', steps: [{ s: 'when', cond: [{ x: { c: 'threat', who: 'you', op: '>=', n: Number(m[1]) } }], then: [{ s: 'damage', to: { r: 'each', f: { type: 'character', ctl: 'you', exhausted: true } }, n: Number(m[2]) }] }] }]
	if ((m = /^Either raise your threat by (\d+), or return (?:the )?attacking enemy to the staging area after this attack\.?$/i.exec(s)))
		return [{ s: 'options', labels: [`raise your threat by ${m[1]}`, 'return attacking enemy to the staging area after this attack'], opts: [[{ s: 'threat', who: ctx.shadow ? 'defending' : 'you', n: Number(m[1]) }], [{ s: 'after', then: [{ s: 'toStaging', to: { r: 'attacker' } }] }]] }]
	// Shelob's Lair
	if ((m = /^Add (.+?) to the staging area and shuffle all cards from (.+?) encounter set and the encounter discard pile into the encounter deck\.?$/i.exec(s)) && isCardName(m[1])) return [{ s: 'addNamed', name: m[1], to: 'staging' }, { s: 'shuffleSet', set: m[2] }, { s: 'shuffleDiscardIn' }]
	if ((m = /^either (place (\d+) resources? on (.+?)), or (?:she|he|it) (makes an immediate attack against (you|the first player))\.?$/i.exec(s)) && isCardName(m[3])) {
		const to: Ref = { r: 'named', name: m[3] }
		return [{ s: 'options', labels: [m[1], `${m[3]} ${m[4]}`], opts: [[{ s: 'token', what: 'res', to, n: Number(m[2]) }], [{ s: 'immediateAttack', to, who: /^you$/i.test(m[5]) ? 'you' : 'first', at: true }]] }]
	}
	if (/^Then, (?:she|he|it) makes an immediate attack against each player, in player order\.?$/i.test(s)) {
		const a = flat(out).filter((x) => 'to' in x && typeof x.to === 'object' && x.to.r === 'named').pop() as { to: Ref } | undefined
		return a ? [{ s: 'immediateAttack', to: a.to, who: 'each', at: true }] : null
	}
	if (/^Then, (?:she|he|it) gets \+1 \[attack\] for each resource on (?:her|him|it)\.?$/i.test(s)) {
		const w = out[out.length - 1]
		if (w?.s !== 'when' || w.cond[0]?.x.c !== 'fighter' || w.cond[0].x.who !== 'attacker') return null
		w.then.push({ s: 'lasting', to: { r: 'attacker' }, eff: [{ e: 'stat', stat: 'atk', n: { base: 0, mul: 1, of: { o: 'res' } } }], until: 'phase' })
		return []
	}
	if ((m = /^If (?:the )?attacking enemy is (.+?), (?:she|he|it) makes an additional attack against you after this one\.?$/i.exec(s)) && isCardName(m[1])) return [{ s: 'when', cond: [{ x: { c: 'fighter', who: 'attacker', f: { type: 'card', name: m[1] } } }], then: [{ s: 'extraAttack' }] }]
	if ((m = /^If (?:the )?attacking enemy is (.+?), resolve the 'When Revealed' effect on (.+?)\.?$/i.exec(s)) && isCardName(m[1])) {
		const c = Object.values(CARDS).find((x) => x.name === m![2])
		const wr = c && abilities(c.text).find((a) => a.kind === 'whenRevealed')
		return wr ? [{ s: 'when', cond: [{ x: { c: 'fighter', who: 'attacker', f: { type: 'card', name: m[1] } } }], then: parseEffect(wr.body, { ...ctx, name: c.name, shadow: false }) }] : null
	}
	if ((m = /^If the attacking enemy is (.+?) and this attack destroys a character, place (\d+) resources? on (.+?)\.?$/i.exec(s)) && isCardName(m[1]) && isCardName(m[3]))
		return [{ s: 'when', cond: [{ x: { c: 'fighter', who: 'attacker', f: { type: 'card', name: m[1] } } }], then: [{ s: 'after', kill: 'character', then: [{ s: 'token', what: 'res', to: { r: 'named', name: m[3] }, n: Number(m[2]) }] }] }]
	if ((m = /^Attacking enemy gets \+X \[attack\], where X is (.+?)\.?$/i.exec(s))) {
		const a = /^the active location's \[threat\]$/i.test(m[1]) ? ({ base: 0, mul: 1, of: { o: 'activeThreat' } } as Amount) : amount(m[1])
		if (a) return [{ s: 'mod', to: { r: 'attacker' }, stat: 'atk', n: a, until: 'phase' }]
	}
	if ((m = /^Each player discards (\d+) random cards? from his hand and 1 non-objective attachment he controls\.?$/i.exec(s)))
		return [{ s: 'perPlayer', who: 'each', steps: [{ s: 'discardRandom', who: 'you', n: Number(m[1]) }, { s: 'discard', to: { r: 'choose', f: { type: 'attachment', ctl: 'you', nonObjective: true }, n: 1, by: 'you' } }] }]
	if ((m = /^each player either exhausts a character he controls, or discards (\d+) random cards? from his hand\.?$/i.exec(s)))
		return [{ s: 'perPlayer', who: 'each', steps: parseEffect(`Either exhaust a character you control, or discard ${m[1]} random card from your hand.`, { ...ctx, shadow: false }) }]
	// Journey to the Cross-roads
	if (/^Each player, except the first player, searches the encounter deck for a different non-unique location,?(?: and)? adds it to the staging area\.?$/i.test(s)) return [{ s: 'perPlayer', who: 'eachOther', steps: [{ s: 'fetchEnc', f: { type: 'location', common: true }, discardToo: false, to: 'staging', differ: true }] }]
	// (settle() does this one)
	if (/^If there are at least X facedown cards under The Black Gate, the players lose the game, where X is \d+ more than the number of players\.?$/i.test(s)) return []
	// The Passage of the Marshes
	if (/^Each player searches the encounter deck for 1 location, reveals it,? and adds it to the staging area\.?$/i.test(s)) return [{ s: 'perPlayer', who: 'each', steps: [{ s: 'fetchEnc', f: { type: 'location' }, discardToo: false, to: 'staging', reveal: true }] }]
	if (/^he makes an immediate attack\.?$/i.test(s)) return [{ s: 'immediateAttack', to: { r: 'self' }, who: 'first' }]
	if ((m = /^(.+?) gets \+X \[(attack|defense)\] for this attack, where X is (.+?)\.?$/i.exec(s)) && isCardName(m[1])) {
		const a = amount(m[3])
		if (a) return [{ s: 'mod', to: { r: 'named', name: m[1] }, stat: STAT[m[2].toLowerCase()], n: a, until: 'phase' }]
	}
	// Helm's Deep
	if ((m = /^Each player sets 1 copy of (.+?) aside, out of play\.?$/i.exec(s))) return [{ s: 'helm', do: 'aside', name: m[1] }]
	if ((m = /^Then, the players must choose: either each player shuffles 1 copy of (.+?) into his deck, or advance to stage 2A\.?$/i.exec(s.replace(/\s*\(bypassing stage 1B\)/i, ''))))
		return [{ s: 'options', labels: [`each player shuffles 1 copy of ${m[1]} into his deck`, 'advance to stage 2A (bypassing stage 1B)'], opts: [[{ s: 'helm', do: 'intoDecks', name: m[1] }], [{ s: 'helm', do: 'bypass', name: m[1] }, { s: 'advance', n: 2 }]] }]
	if (/^Each player chooses 1 ally in his hand that matches the sphere of a hero he controls and puts it into play under his control\.?$/i.test(s)) return [{ s: 'perPlayer', who: 'each', steps: [{ s: 'putFromHand', f: { type: 'ally' }, ownSphere: true }] }]
	// phaseBody() reads these two from the quest card; so does defeatStage()
	if (/^Skip the quest phase and combat phase\.?$/i.test(s) || /^If this stage is defeated, the players lose the game\.?$/i.test(s)) return []
	if ((m = /^Search the encounter deck, discard pile, and victory display for (.+?) and add it to the staging area\.?$/i.exec(s)) && isCardName(m[1])) return [{ s: 'addNamed', name: m[1], to: 'staging', vp: true }]
	if ((m = /^(Make .+? the active location), returning any (?:previous|other) active location to the staging area\.?$/i.exec(s))) return parseSentence(`${m[1]}.`, ctx)
	if (/^until the end of the round, players cannot declare attacks\.?$/i.test(s)) return [{ s: 'helm', do: 'noAttacks', name: '' }]
	if (/^Until the end of the round, treat each character's text box as (?:if )?it was blank(?: \(except for Traits\))?\.?$/i.test(s)) return [{ s: 'blank', to: { r: 'each', f: { type: 'character' } } }]
	if ((m = /^If there are (\d+) resource tokens here, add (.+?) to the victory display and advance to stage (\d)A\.?$/i.exec(s))) {
		const a = parseSentence('Add this card to the victory display.', ctx)
		return a && [{ s: 'when', cond: [{ x: { c: 'count', of: { o: 'res' }, op: '>=', n: Number(m[1]) } }], then: [...a, { s: 'advance', n: Number(m[3]) }] }]
	}
	// The Road to Isengard
	if (/^Then, the players may advance to stage 2\.?$/i.test(s)) return [{ s: 'if', cond: '__may:advance to stage 2', then: [{ s: 'isengard', do: 'rouse', n: 2 }] }]
	if (/^(?:If the players advance, the first player shuffles the encounter discard pile|Then, remove each Ent objective in the staging area)/i.test(s) && flat(out).some((x) => x.s === 'isengard')) return []
	if ((m = /^Then, if there are (\d+) damage tokens here, advance to stage (\d)A\.?$/i.exec(s))) return [{ s: 'when', cond: [{ x: { c: 'count', of: { o: 'damage' }, op: '>=', n: Number(m[1]) } }], then: [{ s: 'advance', n: Number(m[2]) }] }]
	if ((m = /^Each player with more than (\d+) cards in his hand discards cards from his hand until he has only \d+\.?$/i.exec(s))) return [{ s: 'perPlayer', who: 'each', steps: [{ s: 'isengard', do: 'handLimit', n: Number(m[1]) }] }]
	// (settle() does these two)
	if (/^cancel any progress placed on the quest this phase and return Orthanc to the staging area\.?$/i.test(s) || /^If a player has 0 cards in his hand, he is eliminated from the game\.?$/i.test(s)) return []
	if (/^Trigger the Wizardry effect on the active location\.?$/i.test(s)) return [{ s: 'wizardry' }]
	if (/^If no Wizardry effect is triggered this way, .+ gains surge\.?$/i.test(s) && flat(out).some((x) => x.s === 'wizardry')) return []
	if (/^the defending player resolves (?:its|that Wizardry) effect as if he is the only player in the game\.?$/i.test(s)) return [{ s: 'wizardry', shadow: true }]
	if (/^Saruman attacks that player\.?$/i.test(s)) return [{ s: 'isengard', do: 'staff', n: 2 }]
	// Gríma: the Doomed comes with the cheaper card (play() in engine.ts)
	if (/^That card gains Doomed 1\.?$/i.test(s) && flat(out).some((x) => x.s === 'hero' && x.do === 'grima')) return []
	if (/^(?:Deal and resolve 2 shadow cards for this attack|Then, remove 1 damage from Saruman)\.?$/i.test(s) && flat(out).some((x) => x.s === 'isengard')) return []
	if ((m = /^the first player looks at the top (\d+) cards of the encounter deck, reveals 1, and discards the others\.?$/i.exec(s))) return [{ s: 'isengard', do: 'orthanc', n: Number(m[1]) }]
	if ((m = /^Then, if there are (\d+) resources here, discard them to take control of .+$/i.exec(s))) return [{ s: 'when', cond: [{ x: { c: 'count', of: { o: 'res' }, op: '>=', n: Number(m[1]) } }], then: [{ s: 'token', what: 'res', to: { r: 'self' }, n: -Number(m[1]) }, { s: 'takeControl', to: { r: 'self' }, you: true }] }]
	if ((m = /^If (.+?) is in play, (?:he|she|it) makes an immediate attack against you\.?$/i.exec(s)) && isCardName(m[1])) return [{ s: 'immediateAttack', to: { r: 'named', name: m[1] }, who: 'you' }]
	if (/^Until the end of the round, characters cannot be declared as attackers\.?$/i.test(s)) return [{ s: 'helm', do: 'noAttacks', name: '' }]
	if (/^Until the end of the combat phase, treat each damaged character's text box as if (?:it )?was blank\.?$/i.test(s)) return [{ s: 'blank', to: { r: 'each', f: { type: 'character', damaged: true } }, till: 'combat' }]
	if ((m = /^Discard (\d+) random cards? from your hand and assign X damage among characters you control, where X is the discarded card's printed cost\.?$/i.exec(s))) return [{ s: 'discardRandom', who: 'you', n: Number(m[1]) }, { s: 'assign', n: { base: 0, mul: 1, of: { o: 'binnedCost' } }, f: { type: 'character', ctl: 'you' } }]
	// Flight to the Ford
	if ((m = /^(?:then,? )?reduce (.+?)(?:'s|s'?) \[willpower\], \[attack\],? and \[defense\] to 0 until the end of the round\.?$/i.exec(s))) {
		const to = refOf(m[1], ctx)
		if (to) return [{ s: 'zero', to, stats: ['will', 'atk', 'def'] }]
	}
	if (/^Limit 1 per (?:hero|enemy|character)\.?$/i.test(s)) {
		const at = flat(out).filter((x) => x.s === 'attachSelf').pop() as { limit?: boolean } | undefined
		if (at) {
			at.limit = true
			return []
		}
	}
	if (/^\(Use this action only if you are playing campaign mode\.\)$/i.test(s)) return []
	// Journey in the Dark
	if (/^Each player adds 1 different location to the staging area\.?$/i.test(s)) return [{ s: 'ownLocation' }]
	if (/^\(?Any player may trigger this (?:response|effect|ability)\.?\)?$/i.test(s)) return [{ s: 'anyOnce' }]
	if ((m = /^(?:Then, )?(.+?) loses all keywords for the remainder of the game\.?$/i.exec(s))) {
		const to = refOf(m[1], ctx)
		if (to) return [{ s: 'loseKw', to }]
	}
	if ((m = /^Attach to (.+?) \(even if out of play\) as an? \w+ attachment with the text: ".+"\.?$/i.exec(s))) return [{ s: 'attachFar', name: m[1] }]
	if ((m = /^(.+?) makes an attack if (?:it|he) is in play\.?$/i.exec(s)) && isCardName(m[1])) return [{ s: 'immediateAttack', to: { r: 'named', name: m[1] }, who: 'first' }]
	// "Remove 1 damage token from Doom, Doom, Doom, or The Balrog makes an attack, if able.": he comes when the last token goes
	if ((m = /^(Remove 1 damage token from .+?), or (.+?) makes an attack, if able\.?$/i.exec(s)) && isCardName(m[2])) {
		const a = parseSentence(m[1], ctx)
		if (a && a.every((x) => x.s !== 'manual')) return [{ s: 'when', cond: [{ x: { c: 'zone', t: { type: 'card', name: m[2] }, z: 'play' } }], then: [{ s: 'immediateAttack', to: { r: 'named', name: m[2] }, who: 'first' }], else: a }]
	}
	if (/^Each player searches the encounter deck and discard pile for a different enemy and adds it to the staging area(?: to travel here)?\.?$/i.test(s)) return [{ s: 'perPlayer', who: 'each', steps: [{ s: 'fetchEnc', f: { type: 'enemy' }, discardToo: true, to: 'staging', differ: true }] }]
	// The Ring Goes South
	if (/^each player places the top card of his deck faceup in front of him, in player order, until there are a total of 4 faceup cards between the players\.?$/i.test(s)) return [{ s: 'council' }]
	if (/^The first player chooses 1 faceup card to play(?:er)? for 0 cost, 1 to add to its owner'?s hand, 1 to discard, and 1 to shuffle into its owner's deck\.?$/i.test(s) && flat(out).some((x) => x.s === 'council')) return []
	if ((m = /^(?:Then, )?either shuffle (.+?) into the encounter deck, or raise each player's threat by (\d+)\.?$/i.exec(s))) return [{ s: 'perPlayer', who: 'first', steps: [{ s: 'options', labels: [`shuffle ${m[1]} into the encounter deck`, `raise each player's threat by ${m[2]}`], opts: [[{ s: 'shuffleAside', name: m[1] }], [{ s: 'threat', who: 'each', n: Number(m[2]) }]] }] }]
	if ((m = /^The first player reveals cards from the encounter deck until there is at least X \[threat\] in the staging area, where X is (.+?)\.?$/i.exec(s))) {
		const a = amount(m[1])
		return a ? [{ s: 'revealUntil', n: a }] : null
	}
	if ((m = /^One of those enemies must be (.+?), if able\.?$/i.exec(s))) {
		// "Each player searches … for a Corsair enemy": the first player finds the one named, the others any
		const each = out[out.length - 1]
		const f = each?.s === 'searchEnc' && each.who === 'each' ? filterOf(each.what, ctx) : null
		if (f && each.s === 'searchEnc') {
			const find: Step = { s: 'fetchEnc', f, discardToo: each.discardToo, to: 'staging', must: true }
			out.splice(-1, 1, { s: 'perPlayer', who: 'first', steps: [{ ...find, prefer: m[1] }] }, { s: 'perPlayer', who: 'eachOther', steps: [find] })
			return []
		}
		const a = flat(out).filter((x) => x.s === 'fetchEnc').pop()
		if (!a || a.s !== 'fetchEnc') return null
		a.prefer = m[1]
		return []
	}
	if ((m = /^Discard all tokens from the Ring-bearer and place it \(and each card attached to it\) facedown under (.+?)\.?$/i.exec(s))) return [{ s: 'takeBearer', by: m[1] }]
	if (/^the first player takes control of the Ring-bearer, exhausted with 1 damage on it\.?$/i.test(s)) return [{ s: 'freeBearer' }]
	if ((m = /^the players,? as a group,? (exhaust|must discard) X (characters in play|allies from play), where X is (.+?)\.?$/i.exec(s))) {
		const a = amount(m[3])
		return !a ? null : /^exhaust/i.test(m[1]) ? [{ s: 'exhaustN', n: a }] : [{ s: 'groupDiscard', n: a, f: { type: 'ally' } }]
	}
	if (/^Undefended damage from this attack must be assigned to the active location\.?$/i.test(s)) return [{ s: 'undefActive' }]
	if ((m = /^each player puts 1 copy of (.+?) into play engaged with him\.?$/i.exec(s))) return [{ s: 'perPlayer', who: 'each', steps: [{ s: 'asideIn', name: m[1] }] }]
	if (/^Shuffle any remaining copies, and the encounter discard pile, into the encounter deck\.?$/i.test(s)) {
		const a = flat(out).filter((x) => x.s === 'asideIn').pop()
		return a && a.s === 'asideIn' ? [{ s: 'shuffleAside', name: a.name, all: true }, { s: 'shuffleDiscardIn' }] : null
	}
	if (/^Until the end of the phase, add 1 to the total \[threat\] in the staging area for each damage on each active location\.?$/i.test(s)) return [{ s: 'stagingThreat', n: 1, perDamage: true }]
	if ((m = /^If it destroys an? (character|ally|hero), (.+)$/i.exec(s)) && out[out.length - 1]?.s === 'immediateAttack') {
		const st = parseSentence(m[2][0].toUpperCase() + m[2].slice(1), ctx)
		return st && !st.some((x) => x.s === 'manual') ? [{ s: 'after', kill: m[1].toLowerCase() as 'character', then: st, mine: true }] : null
	}
	if ((m = /^If (.+?) is not attached to the active location, it gains surge\.?$/i.exec(s)) && m[1] === ctx.name) return [{ s: 'when', cond: [{ x: { c: 'did', what: 'attach' }, not: true }], then: [{ s: 'surge' }] }]
	if (/^\(Counts as an? [\w ]+ attachment with the text[,:]? "Limit 1 per (?:location|hero|character|enemy)\./i.test(s)) {
		const at = flat(out).filter((x) => x.s === 'attachSelf').pop() as { limit?: boolean } | undefined
		if (at) {
			at.limit = true
			return []
		}
	}
	// A Knife in the Dark
	if ((m = /^(.+?) engages the first player and makes an immediate attack\.?$/i.exec(s)) && (m[1] === ctx.name || m[1].slice(0, 6) === ctx.name.slice(0, 6))) return [{ s: 'engage', to: { r: 'self' }, who: 'first' }, { s: 'immediateAttack', to: { r: 'self' }, who: 'first' }]
	if (/^This effect cannot be canceled by the Ring-bearer's effect, or if The One Ring is exhausted\.?$/i.test(s)) return []
	if ((m = /^place 1 (non-unique enemy) in play facedown under this location\.?$/i.exec(s))) return [{ s: 'tuck', f: filterOf('a ' + m[1], ctx) ?? { type: 'enemy', common: true } }]
	if (/^While an enemy is under this location, it is out of play\.?$/i.test(s)) return []
	if (/^return each enemy under it to the staging area face-up\.?$/i.test(s)) return [{ s: 'untuck' }]
	// A Shadow of the Past (Hide tests)
	if ((m = /^(?:Starting with the first player, )?(The first player|The engaged player|Each player|That player|You) makes? a Hide (\d+) test\.?$/i.exec(s))) {
		const who: Who = /first/i.test(m[1]) ? 'first' : /each/i.test(m[1]) ? 'each' : /that/i.test(m[1]) ? 'that' : 'you'
		const h: Step = { s: 'hide', n: Number(m[2]) }
		return who === 'you' ? [h] : [{ s: 'perPlayer', who, steps: [h] }]
	}
	if ((m = /^The first player must make a Hide (\d+) test(?: to travel here)?\.?$/i.exec(s))) return [{ s: 'perPlayer', who: 'first', steps: [{ s: 'hide', n: Number(m[1]), fail: [{ s: 'note', text: '' }] }] }]
	if ((m = /^Each player who fails this Hide test (.+?)\.?$/i.exec(s))) {
		const h = flat(out).filter((x) => x.s === 'hide').pop()
		const st = parseSentence(m[1].replace(/^raises his/i, 'Raise your').replace(/\bhis\b/g, 'your'), ctx)
		if (!h || h.s !== 'hide' || !st) return null
		h.fail = st
		return []
	}
	if ((m = /^If the engaged player fails the hide test, (.+?)\.?$/i.exec(s))) {
		const h = flat(out).filter((x) => x.s === 'hide').pop()
		const st = parseSentence(m[1][0].toUpperCase() + m[1].slice(1), ctx)
		if (!h || h.s !== 'hide' || !st) return null
		h.fail = st
		return []
	}
	if ((m = /^each player (?:must|much) either (.+?) or make a Hide (\d+) test\.?$/i.exec(s.replace(/^Starting with the first player, /i, '')))) {
		const a = parseSentence(m[1][0].toUpperCase() + m[1].slice(1).replace(/\bhim\b/g, 'you'), ctx)
		if (!a || a.some((x) => x.s === 'manual')) return null
		return [{ s: 'perPlayer', who: 'each', steps: [{ s: 'options', labels: [m[1].replace(/\bhim\b/g, 'you'), `make a Hide ${m[2]} test`], opts: [a, [{ s: 'hide', n: Number(m[2]) }]] }] }]
	}
	if ((m = /^If you have failed a Hide test this (phase|round), (.+?)\.?$/i.exec(s))) {
		const st = parseSentence(m[2].replace(/\bform\b/, 'from'), ctx)
		return st && !st.some((x) => x.s === 'manual') ? [{ s: 'when', cond: [{ x: { c: 'hidFail', who: 'you', when: m[1].toLowerCase() as 'phase' } }], then: st }] : null
	}
	if ((m = /^Immediately travel to (.+?)\.?$/i.exec(s)) && (/^this( location)?$/i.test(m[1]) || m[1] === ctx.name)) return [{ s: 'activate', to: { r: 'self' } }]
	if ((m = /^shuffle an? (.+?) enemy from the (?:encounter )?discard pile into the encounter deck,? if able\.?$/i.exec(s))) return [{ s: 'reshuffle', f: { type: 'enemy', trait: m[1] } }]
	if (/^If another location is currently active, return it to the staging area\.?$/i.test(s)) return []
	if ((m = /^each player engaged with an? (.+?) enemy may ready a hero he controls\.?$/i.exec(s))) return [{ s: 'perPlayer', who: 'each', steps: [{ s: 'when', cond: [{ x: { c: 'count', of: { o: 'cards', f: { type: 'enemy', trait: m[1], zone: 'engaged', ctl: 'you' } }, op: '>=', n: 1 } }], then: [{ s: 'ready', to: { r: 'choose', f: { type: 'hero', ctl: 'you' }, n: 1 } }] }] }]
	if (/^After this attack, (?:the )?attacking enemy engages the next player then makes an (?:immediate )?attack\.?$/i.test(s)) return [{ s: 'after', then: [{ s: 'engageNext' }] }]
	if ((m = /^Search the encounter deck and discard pile for an? (.+?) enemy\.?$/i.exec(s))) return [{ s: 'note', text: `__piercing:${m[1]}` }]
	if ((m = /^Either add it to the staging area or put it into play engaged with the first player\.?$/i.exec(s))) {
		const p = out[out.length - 1]
		if (!p || p.s !== 'note' || !p.text.startsWith('__piercing:')) return null
		out.pop()
		const f: Filter = { type: 'enemy', trait: p.text.slice(11) }
		return [{ s: 'options', labels: ['add it to the staging area', 'put it into play engaged with the first player'], opts: [[{ s: 'fetchEnc', f, discardToo: true, to: 'staging' }], [{ s: 'perPlayer', who: 'first', steps: [{ s: 'fetchEnc', f, discardToo: true, to: 'engaged' }] }]] }]
	}
	if (/^\(Counts (?:as )?an? [\w ]+ attachment with the text:/i.test(s)) return []
	if ((m = /^if (.+?) is not in play, the first player searches the encounter deck, discard pile, and victory display for (.+?) and adds it to the staging area\.?$/i.exec(s))) return [{ s: 'when', cond: [{ x: { c: 'count', of: { o: 'cards', f: { type: 'card', name: m[2] } }, op: '<=', n: 0 } }], then: [{ s: 'fetchNamed', name: m[2] }] }]
	// The Battle of Five Armies
	if ((m = /^(.+?)\.? \((\d+) progress instead if 3 or more players (?:are )?in the game\.?\)$/i.exec(s))) return parseSentence(ctx.players >= 3 ? m[1].replace(/\b\d+ progress\b/, `${m[2]} progress`) : m[1], ctx)
	if ((m = /^Choose a different quest to be the current quest until the end of the round, if able\.?$/i.exec(s))) return [{ s: 'switchQuest', doomed: 0 }]
	if ((m = /^If the current quest did not change as a result of this effect, this card gains Doomed (\d+)\.?$/i.exec(s))) {
		const a = flat(out).filter((x) => x.s === 'switchQuest').pop()
		if (!a || a.s !== 'switchQuest') return null
		a.doomed = Number(m[1])
		return []
	}
	if ((m = /^The first player may spend (\d+) \[(\w+)\] resources to \(choose one\): take control of (.+?), or discard this ally to (.+?)\.?$/i.exec(s))) {
		const b = parseSentence(m[4][0].toUpperCase() + m[4].slice(1), ctx)
		if (!b || b.some((x) => x.s === 'manual')) return null
		return [{ s: 'perPlayer', who: 'first', steps: [{ s: 'pay', n: Number(m[1]), sphere: m[2][0].toUpperCase() + m[2].slice(1) }, { s: 'options', labels: [`take control of ${m[3]}`, `discard this ally to ${m[4]}`], opts: [[{ s: 'takeControl', to: { r: 'self' } }], [{ s: 'discard', to: { r: 'self' } }, ...b]] }] }]
	}
	if (/^the defending player must declare the character he controls with the most damage as the defender\.?$/i.test(s)) return [{ s: 'note', text: '' }]
	if (/^\(Even if exhausted\.\)$/i.test(s)) return []
	if ((m = /^The players \(as a group\) exhaust X characters, where X is (.+?)\.?$/i.exec(s))) {
		const a = amount(m[1])
		return a ? [{ s: 'exhaustN', n: a }] : null
	}
	if ((m = /^(\w[\w ]*?) makes an attack against each player in turn order\.?$/i.exec(s)) && isCardName(m[1])) return [{ s: 'ire', f: { type: 'enemy', name: m[1] }, progress: false }]
	if (/^If at least 1 character is destroyed by one of these attacks, the players cannot place progress on the current quest this round\.?$/i.test(s)) {
		const a = flat(out).filter((x) => x.s === 'ire').pop()
		if (!a || a.s !== 'ire') return null
		a.block = true
		return []
	}
	// The Lonely Mountain
	if (/^(?:Then,? )?the first player makes a burgle attempt\.?$/i.test(s)) return [{ s: 'burgle' }]
	if ((m = /^Then,? (.+)$/.exec(s)) && !/^Then,? (?:answer|all non-Baggins|make each)/i.test(s)) {
		const a = parseSentence(m[1][0].toUpperCase() + m[1].slice(1), ctx) ?? special(m[1][0].toUpperCase() + m[1].slice(1), out, ctx)
		if (a && !a.some((x) => x.s === 'manual')) return a
	}
	if ((m = /^(.+?) and reset the quest deck to stage (\d)[AB]?\.?$/i.exec(s))) {
		const a = parseSentence(m[1], ctx)
		return a && !a.some((x) => x.s === 'manual') ? [...a, { s: 'resetStage', n: Number(m[2]) }] : null
	}
	if ((m = /^Each (\w+) enemy in the staging area makes an immediate attack against the player with the highest total \[willpower\] committed to the quest\.?$/i.exec(s))) return [{ s: 'willAttack', f: { type: 'enemy', trait: m[1], zone: 'staging' } }]
	if ((m = /^Each (\w+) enemy in play makes an immediate attack against each player in turn order\.?$/i.exec(s))) return [{ s: 'ire', f: { type: 'enemy', trait: m[1] }, progress: false }]
	if (/^Do not deal shadow cards for these attacks\.?$/i.test(s) && flat(out).some((x) => x.s === 'ire')) return []
	if ((m = /^For each character that is destroyed by one of these attacks, place 1 progress on each \w+ enemy in play\.?$/i.exec(s))) {
		const a = flat(out).filter((x) => x.s === 'ire').pop()
		if (!a || a.s !== 'ire') return null
		a.progress = true
		return []
	}
	if ((m = /^spend X \[(\w+)\] resources or (.+?)\. X is the number of progress tokens on (.+?)\.?$/i.exec(s))) {
		const or = parseSentence(m[2][0].toUpperCase() + m[2].slice(1), ctx)
		return or && !or.some((x) => x.s === 'manual') ? [{ s: 'spendOr', name: m[3], sphere: m[1][0].toUpperCase() + m[1].slice(1), or }] : null
	}
	if ((m = /^each player who played at least 1 ally this (?:phase|round) must raise his threat by (\d+)\.?$/i.exec(s))) return [{ s: 'playedAlly', n: Number(m[1]) }]
	if (/^\(The players cannot travel again this round\.\)$/i.test(s)) return []
	if (/^The first player must exhaust a hero and name a card type(?: to travel here)?\.?$/i.test(s)) return [{ s: 'exhaust', to: { r: 'choose', f: { type: 'hero', ctl: 'you' }, n: 1, by: 'first' } }, { s: 'guessType' }]
	if (/^If the revealed card is not the named type, return .+? to the staging area\.?$/i.test(s) && flat(out).some((x) => x.s === 'guessType')) return [{ s: 'guessMiss' }]
	if ((m = /^(?:Each player|You) discards? (\d+) random cards? from (?:his |your )?hand\.?$/i.exec(s))) return [{ s: 'perPlayer', who: /^each/i.test(s) ? 'each' : 'you', steps: [{ s: 'discardRandom', who: 'you', n: Number(m[1]) }] }]
	if ((m = /^(?:he|it) makes an additional attack immediately after this one\.?$/i.exec(s))) return [{ s: 'extraAttack' }]
	// Flies and Spiders
	if (/^Reveal stage 3 and create a separate staging area for the first player using that stage\.?$/i.test(s)) return [{ s: 'split' }, { s: 'advance', n: 3 }]
	if (/^If there are no other players in the game, discard this stage and each card in its staging area\.?$|^All other players advance to stage 4\.?$/i.test(s) && flat(out).some((x) => x.s === 'split')) return []
	if (/^\(While attached, counts as an? [\w ]+ attachment with the text:/i.test(s)) return []
	if ((m = /^Choose (an? \w+) to be removed from the quest and make that \w+ unconscious\.?$/i.exec(s))) {
		const a = parseSentence(`Choose ${m[1]}`, ctx)
		return a && !a.some((x) => x.s === 'manual') ? [...a, { s: 'removeFromQuest', to: { r: 'that' } }, { s: 'ko', to: { r: 'that' } }] : null
	}
	if (/^If no (?:hero|character)e?s? (?:was|were) removed from the quest (?:by this effect|this way), this card gains surge\.?$/i.test(s)) return [{ s: 'when', cond: [{ x: { c: 'did', what: 'unquest' }, not: true }], then: [{ s: 'surge' }] }]
	if (/^The first player names a sphere\.?$/i.test(s)) return [{ s: 'nameSphere' }]
	if (/^Then, all non-Baggins characters who do not belong to the named sphere are removed from the quest\.?$/i.test(s) && flat(out).some((x) => x.s === 'nameSphere')) return []
	if ((m = /^\(Give (\d+) poison to a character you control if undefended\.?\)$/i.exec(s)) && out.length) {
		const prev = out.pop()!
		return [{ s: 'undef', yes: [{ s: 'poison', to: { r: 'choose', f: { type: 'character', ctl: 'you' }, n: 1 }, n: Number(m[1]) }], no: [prev] }]
	}
	if ((m = /^If the defending character is destroyed by this attack, its controller must (.+)$/i.exec(s))) return parseSentence(`If this attack destroys a character, ${m[1].replace(/\bhis\b/g, 'your')}`, ctx)
	if ((m = /^Until the end of the (round|phase), (exhausted|damaged|questing|poisoned) characters get (.+)$/i.exec(s))) return parseSentence(`Until the end of the ${m[1]}, each ${m[2]} character gets ${m[3]}`, ctx)
	if ((m = /^search the encounter deck for 1 (\w+) enemy and add it to the staging area \(2 \w+ enemies instead if 3 or more players are at this stage\)\.?$/i.exec(s))) {
		const one: Step = { s: 'fetchEnc', f: { type: 'enemy', trait: m[1] }, discardToo: false, to: 'staging' }
		return ctx.players >= 3 ? [one, { ...one }] : [one]
	}
	if ((m = /^A player at this stage must (.+)$/i.exec(s))) return parseSentence(`The first player must ${m[1]}`, ctx)
	if (/^If he finds at least 1 match, discard cards from the encounter deck until another card with a riddle is discarded\.?$/i.test(s)) return [{ s: 'riddleChain' }]
	if (/^Then,? answer that riddle\.?$/i.test(s) && flat(out).some((x) => x.s === 'riddleChain')) return []
	if ((m = /^The first player names a card type and then discards the top (\d+) cards of the encounter deck\.?$/i.exec(s))) return [{ s: 'riddleEnc', top: Number(m[1]) }]
	if (/^For each of those cards that does not match the named type, remove 1 progress token from stage 2\.?$/i.test(s) && flat(out).some((x) => x.s === 'riddleEnc')) return []
	// "Deal 3 damage to each ready character. The first player may spend up to 3 [baggins] resources to reduce the damage dealt to each character by 1 for each [baggins] resource spent."
	if ((m = /^The first player may spend up to (\d+) \[(\w+)\] resources to reduce the damage dealt to each character by 1 for each \[\w+\] resource spent\.?$/i.exec(s))) {
		const d = out[out.length - 1]
		if (!d || d.s !== 'damage') return null
		out.pop()
		return [{ s: 'cut', max: Number(m[1]), sphere: m[2][0].toUpperCase() + m[2].slice(1) }, { ...d, cut: true }]
	}
	// "Discard 2 resources from Bilbo Baggins's resource pool, or Gollum makes an attack against Bilbo Baggins."
	if ((m = /^((?!If |When |While |After |Each |For )[^,]+), or ([^,]+?)\.?$/.exec(s))) {
		const a = parseSentence(m[1], ctx)
		const b = parseSentence(m[2][0].toUpperCase() + m[2].slice(1), ctx)
		if (a && b && ![...a, ...b].some((x) => x.s === 'manual')) return [{ s: 'options', labels: [m[1], m[2]], opts: [a, b] }]
	}
	if ((m = /^Starting with the first player, (.+)$/i.exec(s))) return parseSentence(m[1][0].toUpperCase() + m[1].slice(1), ctx)
	if ((m = /^At the end of the (resource|planning|quest|travel|encounter|combat|refresh) phase, (.+)$/i.exec(s)) || ((m = /^(.+?) at the end of the (resource|planning|quest|travel|encounter|combat|refresh) phase\.?$/i.exec(s)) && (m = [m[0], m[2], m[1]] as unknown as RegExpExecArray))) {
		const st = parseSentence(m[2][0].toUpperCase() + m[2].slice(1), ctx)
		return st && !st.some((x) => x.s === 'manual') ? [{ s: 'delay', at: m[1].toLowerCase(), steps: st }] : null
	}
	// "That character takes 3 damage and is removed from the quest."
	if ((m = /^((?:that|this|the chosen) \w+|it) (.+?) and (?:is|are) removed from the quest\.?$/i.exec(s))) {
		const a = parseSentence(`${m[1]} ${m[2]}`, ctx)
		const b = parseSentence(`Remove ${m[1].toLowerCase()} from the quest`, ctx)
		return a && b ? [...a, ...b] : null
	}
	// "If it is a Goblin enemy, put it into play engaged with the defending player and deal it a shadow card."
	if ((m = /^If it is (an? .+?), put it into play engaged with (the defending player|you|that player)( and deal it a shadow card)?\.?$/i.exec(s))) {
		const f = filterOf(m[1], ctx)
		if (!f) return null
		return [{ s: 'found', to: 'engaged', f, ...(/defending/i.test(m[2]) ? { defending: true } : {}) }, ...(m[3] ? [{ s: 'extraShadow', to: { r: 'that' } } as Step] : [])]
	}
	// "Choose a location in the staging area … and make it the active location."
	if ((m = /^Choose (an? .+?) and make it the active location\.?$/i.exec(s))) {
		const a = parseSentence(`Choose ${m[1]}`, ctx)
		return a && !a.some((x) => x.s === 'manual') ? [...a, { s: 'activate', to: { r: 'that' } }] : null
	}
	return null
}

/** "Attacking enemy gets +1 [attack]. (+3 [attack] instead if it is a Troll.)" */
function instead(s: string, ctx: Ctx): Step[] | null {
	const m = /^(.+?)\.? \((.+?) instead if (.+?)\.?\)\.?$/i.exec(s)
	if (!m || /undefended/i.test(m[3])) return null
	// ("if it is an Orc" on a shadow card is about the attacker)
	const c = parseSentence(`If ${ctx.shadow ? m[3].replace(/^his threat/i, "the defending player's threat").replace(/^it (?=is an? |has )/i, 'attacking enemy ') : m[3]}, surge`, ctx)
	const a = parseSentence(m[1], ctx)
	const num2 = /^([+−–-]?(?:\d+|an?|one|two|three|X))\b ?(.*)$/i.exec(m[2])
	let alt = m[2]
	if (num2) {
		// the same sentence with the other number
		const unit = num2[2].replace(/s\b.*$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
		const re = new RegExp(`[+−–-]?\\b(?:\\d+|an?|one|two|three|X)(?= ${unit || '[a-z\\[]'})`, 'i')
		const re2 = new RegExp(`[+−–-](?:\\d+|X)(?= ${unit || '[a-z\\[]'})`, 'i')
		const hit = re2.test(m[1]) ? re2 : re
		if (!hit.test(m[1])) return null
		alt = m[1].replace(hit, num2[1])
	}
	const b = parseSentence(alt, ctx)
	if (!a || !b || !c || c[0].s !== 'when' || [...a, ...b].some((x) => x.s === 'manual')) return null
	return [{ s: 'when', cond: c[0].cond, then: b, else: a }]
}

/** The same step with its number worked out. */
export type Fixed = Step extends infer S ? (S extends { n: infer N } ? Omit<S, 'n'> & { n: Exclude<N, Amount> } : S) : never
/** How much of an effect runs by itself (for coverage checks): 1 = all, 0 = none. */
export const autoShare = (steps: Step[]) => (steps.length ? steps.filter((s) => s.s !== 'manual').length / steps.length : 1)
