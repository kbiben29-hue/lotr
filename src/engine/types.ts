import type { Stat } from '../data/data'
import type { Rule, Tally } from './constants'
import type { Step } from './dsl'

/** Where a card in play sits. */
export type Zone = 'play' | 'staging' | 'engaged' | 'active' | 'quest' | 'attached' | 'away'

/** A stat change that lasts until the end of the phase / round (or for good). */
export interface Mod {
	stat: Stat | 'eng'
	n: number
	until: 'phase' | 'round' | 'game' | 'attack'
	/** Only while attacking this enemy. */
	vs?: number
	/** Unseen Strike: only while attacking an enemy whose engagement cost is higher than this player's threat. */
	over?: number
	/** Swift and Strong: gone once this character has attacked. */
	next?: boolean
	/** Fair and Perilous: add the current [willpower] too. */
	addWill?: boolean
	/** "reduce its [willpower] to 0": the stat is this number, whatever else it gets. */
	set?: number
}

/** A card in play. */
export interface Inst {
	/** Hour of Wrath: the phase in which it doesn't exhaust to attack or defend. */
	tireless?: string
	/** The round it came into play (allies: Galadriel). */
	came?: number
	/** Wingfoot: the card type named, and in which round. */
	named?: { type: string; round: number }
	uid: number
	id: string
	side: 'A' | 'B'
	zone: Zone
	/** Zone 'away': whose staging area it is in (see split.ts), and the zone it has there. */
	area?: number
	was?: Zone
	/** Fallen into Evil: this hero is an enemy now. */
	evil?: boolean
	/** Player who controls it (player cards, engaged enemies); null = the encounter / shared. */
	ctl: number | null
	/** Whose deck / discard pile it belongs to (player cards). */
	owner: number | null
	exhausted: boolean
	damage: number
	progress: number
	/** Resource tokens (a hero's resource pool, or tokens on an encounter card). */
	res: number
	attachedTo: number | null
	/** Cards facedown on it (Eagles of the Misty Mountains). */
	facedown?: string[]
	/** Encounter cards dealt face down as shadow cards (card ids). */
	shadows: string[]
	/** Silver Lamp: those of them dealt face up. */
	lit?: string[]
	committed?: boolean
	/** Grappling Hook: quests with its attack this round. */
	hooked?: number
	/** Song of Mocking: who takes its damage, and in which phase. */
	mocked?: { by: number; at: string }
	/** Riddermark Knight: discarded once this attack is over. */
	spent?: boolean
	mods: Mod[]
	/** The round in which it last spent resources. */
	paidRound?: number
	/** The hero whose pool alone paid for this card. */
	paidBy?: number
	/** Linhir Sea-captain: the round in which it doesn't exhaust to quest. */
	easy?: number
	/** Wild Stallion: it is a Mount attachment now. */
	mount?: boolean
	/** Man the Walls: cannot quest in this round. */
	walled?: number
	/** Rounds in which this enemy skips a player's engagement checks, by player (Rohirrim Scout). */
	unchecked?: Record<number, number>
	/** Resource icons gained until the end of the phase (Narvi's Belt). */
	icons?: string[]
	/** Keywords gained ("Sentinel", "Ranged", "Surge"…), for the phase. */
	gains?: string[]
	/** Limit once per phase / round: ability index → used. */
	used?: Record<string, boolean>
	/** Progress placed on it in this round ("no more than 5 each round"). */
	got?: { round: number; n: number }
	/** Damage taken in this round ("cannot take more than 3 damage each round"). */
	hurt?: { round: number; n: number }
	/** Damage healed from it in this round (Port of Pelargir). */
	healed?: { round: number; n: number }
	/** Resources gained from its capped ability this round (Glóin). */
	gained?: { round: number; n: number }
	/** Encounter / quest card (goes to the encounter discard / victory display). */
	enc: boolean
	/** Guarded: the objective this encounter card is put with. */
	guards?: number
	/** An enemy that attacked this round (engagement order: lower = engaged first). */
	order?: number
	/** The round in which it last engaged a player ("if it was engaged this round"). */
	engagedAt?: number
	/** "Loses all keywords for the remainder of the game" (The Balrog). */
	noKw?: boolean
	/** Poison tokens (Flies and Spiders). */
	poison?: number
	/** Unconscious: can't quest, attack, defend, collect resources, use abilities, be poisoned or ready (except by effects for unconscious characters). */
	ko?: boolean
	/** "Treat its printed text box as if it were blank": the round it is blank for. */
	blank?: number
	/** …blank until this phase ends, whichever round that is (Poisoned Vapour). */
	blankTill?: Phase
	/** It has a shadow card that an effect put there: its next attack gets one as well. */
	held?: boolean
	/** The Uruk-hai: a Captive, under To Isengard! or held by Grishnákh (zone 'attached'): nobody's hero, its text is blank. */
	captive?: boolean
	/** "Loses the Phantom keyword for this attack" (Faithless Dead). */
	solid?: boolean
	/** "This attack deals no damage." (Gwaihir as a shadow card) */
	harmless?: boolean
	/** Small Target: this enemy's attack goes to that one. */
	aim?: number
}

export interface Player {
	name: string
	deckName: string
	deck: string[]
	hand: string[]
	discard: string[]
	/** Set-aside allies this player has shuffled into the encounter deck (Ranger Summons). */
	rangers?: number
	/** Set-aside Eagles of the North shuffled in (Flight of the Eagles). */
	eagles?: number
	/** Flight to the Sea: set aside copies of Wind from the Sea already used. */
	winds?: number
	/** Knife-work: draws for each enemy destroyed by his attacks in this phase. */
	knife?: string
	threat: number
	/** Threat at the start of the game ("cannot reduce his threat below his initial threat level"). */
	start?: number
	/** Can't play cards in this round's phase (`round:phase`). */
	noPlay?: string
	/** Out of the game (threat 50, or every hero destroyed). */
	out?: string
	/** Planning phase done / passed this phase. */
	passed?: boolean
	/** Took a mulligan already (or kept). */
	kept?: boolean
	/** Allies played or put into play in this round (The Spider's Pass: 1 at most). */
	allies?: { round: number; n: number }
	/** The round in which an enemy last engaged him (Haldir). */
	engagedRound?: number
	/** O Lórien!: the next Silvan ally played in this phase (`round:phase`) costs `n` less. */
	cheaper?: { at: string; n: number }
	/** Smoke and Think: the next card costs this much less. */
	smoke?: number
	/** Erebor Toymaker: the next attachment this phase is cheaper. */
	tinker?: { at: string; n: number }
	/** To the Sea, to the Sea!: the next Noldor ally this phase costs this much less. */
	sea?: { at: string; n: number }
	/** Heir of Valandil. */
	heir?: { at: string; n: number }
	/** King of Dale: the next Dale ally this phase. */
	dale?: { at: string; n: number }
	/** Soldier of Dol Amroth. */
	soldier?: { at: string; n: number }
	/** Master of Lore: the next Lore card of each named type this phase. */
	lore?: { at: string; n: Record<string, number> }
	/** Man the Walls: the next ally this phase. */
	walls?: { at: string; n: number }
	/** The Gathering Storm: the next ally this phase is cheaper. */
	storm?: { at: string; n: number }
	/** Gríma: the round in which the next card played from hand costs 1 less and gains Doomed 1. */
	grima?: number
	/** “Only 1 copy each phase” cards played (`name:round:phase`). */
	once?: string[]
	/** The cards drawn at the beginning of this resource phase (Círdan the Shipwright). */
	resDrawn?: string[]
	/** A card that may be played right now with any hero's resources (Thranduil). */
	anyMatch?: string
	/** The card last played from the top of the deck (Gandalf); `held` while it passes through the hand. */
	top?: { id: string; at: string; held?: boolean }
	/** Cards played this round (ids). */
	played?: string[]
	/** Failed a Hide test: round and phase. */
	hidFail?: { round: number; phase: string }
	/** The round in which he last failed a Fortitude test (Mount Doom). */
	fortFail?: number
	/** Dire: how much player cards have reduced his threat in this round (1 at most). */
	eased?: { round: number; n: number }
	/** Card list the deck was built from. */
	heroes: string[]
}

/** An effect being carried out (card text the engine runs step by step). */
export interface Job {
	/** The [attack] of the character that left play (Grave Cairn). */
	fallen?: number
	/** Rallying Cry: the ally that has just left play. */
	runaway?: { id: string; owner: number }
	/** Cards an effect discarded and still speaks of (A Very Good Tale). */
	cards?: string[]
	/** The character whose damage set this off (Dori). */
	hurt?: number
	/** Who defended the attack that just resolved (Outmatched). */
	defenders?: number[]
	title: string
	steps: Step[]
	i: number
	/** Card it comes from. */
	src: number | null
	/** Card id (for effects of cards no longer in play: treacheries, events). */
	srcId?: string
	/** Player the effect belongs to ("you"). */
	player: number
	/** Cards bound by earlier steps ("that character", "it"). */
	that: number[]
	/** Answers to choices, by step index. */
	picks: Record<string, number[]>
	/** Answer to a yes/no condition. */
	asked?: Record<string, boolean | number>
	/** Host of Galadhrim: the allies still to be played. */
	left?: string[]
	/** Shadow effect: this attack is undefended. */
	undefended?: boolean
	/** Shadow effect: the attack being resolved. */
	attack?: number
	/** The shadow card with a Wizardry effect that set it off (Saruman, Wolf of Isengard). */
	wizard?: string
	/** Who took part in the attack that destroyed it (Merry). */
	by?: number[]
	/** System job. */
	sys?: SysJob
	/** Part of another effect ("each player …"): goes on counting with it. */
	sub?: boolean
	/** `g.tally` when the effect began. */
	base?: Partial<Record<Tally, number>>
	/** Player choice made (for "each player" loops). */
	who?: number
	/** What was on its card when it left play ("X is the number of damage here" on an explored location). */
	last?: { damage: number; progress: number; res: number }
	/** The card this is about left play: its Mire X, and the damage it had beyond its hit points. */
	/** The attachments a character had as it left play (Bard son of Brand). */
	had?: { id: string; owner: number }[]
	gone?: { mire: number; over: number; threat?: number; id?: string; owner?: number }
	/** The progress that set it off (Shagrat). */
	placed?: number
	/** What was paid for X (events that cost X). */
	x?: number
	/** The Fortitude test being made: the heroes in it, the cards discarded for it, their Eyes. */
	fort?: { who: number[]; cards: string[]; eyes: number }
	/** Cards discarded by this effect so far ("that hero's threat cost"). */
	lost?: string[]
	/** Skip it when its card has left play meanwhile. */
	alive?: boolean
	/** Can be cancelled: a "When Revealed" effect / a shadow effect. */
	fx?: 'wr' | 'shadow'
	/** "instead" alternative (if undefended). */
	alt?: Step[]
}
export type SysJob =
	| { k: 'reveal'; player: number; /** …and it engages that player. */ engage?: boolean }
	| { k: 'questResolve'; done?: boolean; offered?: boolean; /** Explorer's Almanac has been asked about. */ mapped?: boolean }
	| { k: 'attacksOver' }
	| { k: 'afterStaging' }
	| { k: 'engageChecks'; /** Advance Warning has been asked about. */ offered?: boolean }
	/** Threat for questing unsuccessfully, after the responses to it. */
	| { k: 'failThreat'; n: number }
	| { k: 'combat' }
	| { k: 'enemyAttack'; enemy: number; player: number; noShadow?: boolean; /** Even if it's engaged with someone else. */ any?: boolean }
	| { k: 'shadowWas'; enemy: number }
	| { k: 'shadowRaised'; enemy: number; player: number; defender: number | null }
	| { k: 'afterAttack'; enemy: number; base: Partial<Record<Tally, number>> }
	| { k: 'attackDamage'; enemy: number; player: number; defender: number | null; /** Stand Together: the other defenders. */ more?: number[] }
	| { k: 'playerAttacks'; player: number }
	| { k: 'nextAttacks' }
	| { k: 'refresh' }
	| { k: 'time' }
	/** End of the refresh phase: 1 mire token on each location in the staging area. */
	| { k: 'mire' }
	/** Leave this phase (its "at the end of" effects first) for another. */
	| { k: 'phase'; to: Phase; done?: boolean }
	/** What a phase does, after its "at the beginning of" effects. */
	| { k: 'body'; phase: Phase }
	| { k: 'askCommit'; offered?: boolean }
	| { k: 'askDefend'; enemy: number; player: number; /** Hold the Line: up to 3 defenders. */ hold?: boolean; /** Anchor Watch: these are the defenders. */ chosen?: number[] }
	| { k: 'playerHit'; enemy: number; player: number; attackers: number[]; bonus?: number; defLess?: number }
	| { k: 'stageDone' }
	/** Prompts that waited while an ability used in the middle of them was carried out. */
	| { k: 'resume'; queue: Prompt[] }

export type Phase = 'setup' | 'resource' | 'planning' | 'quest' | 'staging' | 'travel' | 'encounter' | 'combat' | 'refresh' | 'over'

export type Prompt =
	| { kind: 'mulligan'; player: number }
	| { kind: 'commit'; player: number }
	| { kind: 'choose'; title: string; text: string; options: number[]; min: number; max: number; player: number; key: string; /** What tapping each option means (the same card may appear twice). */ notes?: string[] }
	| { kind: 'choosePlayer'; title: string; text: string; options: number[]; player: number; key: string }
	| { kind: 'ask'; title: string; text: string; player: number; yes?: string; no?: string; key: string; options?: string[]; /** Cards it's about, shown with it. */ cards?: string[]; /** An action window: abilities and events can be used while it's open. */ window?: boolean }
	| { kind: 'peek'; title: string; player: number; cards: string[]; mayBottom: boolean; /** What they are, if not the top of the encounter deck. */ what?: string }
	| { kind: 'manual'; title: string; text: string; player: number; src?: string }
	| { kind: 'travel'; options: number[] }
	| { kind: 'optEngage'; player: number; options: number[] }
	| { kind: 'defend'; player: number; enemy: number; options: number[]; /** Any number of your own characters (Stand Together). */ many?: boolean; /** No more than this many (Hold the Line). */ max?: number; /** All of the options defend (Anchor Watch). */ all?: boolean }
	| { kind: 'undefended'; player: number; enemy: number; dmg: number; options: number[]; /** The attack was defended by all of these: one of them takes the damage. */ among?: boolean }
	| { kind: 'attack'; player: number; options: number[]; /** Charge into Battle: against the staging area, and no further attacks. */ charge?: boolean; /** Ambush: one attack on top of the usual one. */ extra?: boolean }
	| { kind: 'assign'; player: number; n: number; title: string; options: number[]; /** These have to be assigned all they can take before the others get any (Plain of Isengard). */ first?: number[] }
	| { kind: 'search'; player: number; title: string; cards: string[]; from: 'deck' | 'hand' | 'encounter' | 'discard' | 'encDiscard'; pick: number; to: 'hand' | 'staging' | 'play' | 'discard' | 'engaged' | 'active' | 'name'; key: string; rest: 'shuffle' | 'bottom' | 'keep' | 'discard'; /** Instructions, when the usual ones don't fit. */ note?: string; /** What the card is for; one has to be picked. */ must?: string; /** Fewer than `pick` will do. */ upTo?: boolean; /** Put into play exhausted. */ exhausted?: boolean; /** The card is revealed: its "When Revealed" effects happen. */ reveal?: boolean }
	/** Play one of these events from your hand now? */
	| { kind: 'offer'; player: number; title: string; cards: string[] }
	| { kind: 'action'; why: string; next: string }
	| { kind: 'gameOver'; win: boolean; reason: string }

export interface Game {
	/** Warden of Arnor: the round in which the first location has been revealed. */
	locRound?: number
	/** Minas Tirith Lampwright: the card type named for the next encounter card revealed. */
	lamp?: string
	v: 1
	rng: { seed: number }
	scenario: string
	mode: 'easy' | 'normal' | 'nightmare'
	players: Player[]
	inst: Record<number, Inst>
	next: number
	encounter: string[]
	encDiscard: string[]
	/** Other encounter decks / piles (second encounter deck, set-aside cards…). */
	piles: Record<string, string[]>
	questDeck: string[]
	questDiscard: string[]
	/** uid of the current quest card (side B up). */
	quest: number | null
	active: number | null
	/** A second active location (Dark Passages): progress goes on it after the first. */
	active2?: number | null
	/** "At the end of the quest phase, …": effects waiting for the end of a phase. */
	delayed?: { at: string; job: Job }[]
	/** Cards discarded at random by the current effect ("each event discarded by this effect"). */
	binned?: string[]
	/** Round in which the first treachery was revealed. */
	firstTreachery?: number
	/** The same, counting only those revealed in the quest phase (The Land of Mordor, The Last Gasp). */
	firstQuestTreachery?: number
	/** Embassy from The Dark Tower: the pairs still to choose about. */
	pairs?: { id: string; owner: number; enc: string }[]
	/** Matches found by the last riddle answered. */
	lastRiddle?: number
	/** Cards the player just discarded from his hand (for "the cards he discarded"). */
	discarded?: string[]
	/** A side quest chosen as this round's quest (none = the main quest). */
	current?: number | null
	victory: string[]
	round: number
	phase: Phase
	first: number
	/** Player whose turn it is in the planning phase / who acts now. */
	turn: number
	queue: Prompt[]
	jobs: Job[]
	log: string[]
	/** Combat: which player's attacks are being resolved, enemies still to attack. */
	combat?: { player: number; enemies: number[]; stage: 'enemy' | 'player' }
	/** What has happened so far, counted: "if no cards were discarded this way". */
	tally?: Partial<Record<Tally, number>>
	/** Cards the current effect has discarded from a deck. */
	found?: string[]
	/** "After this attack" / "if this attack destroys a character": waits for the attack to be over. */
	later?: { kill?: 'character' | 'ally' | 'hero' | 'enemy' | 'nodamage' | 'damage'; enemy: number; job: Job }[]
	/** "Until the end of the round, …": rules for these cards. */
	lasting?: { src: number; uids: number[]; rule: Rule; until: 'phase' | 'round' | 'game' }[]
	/** The attack being resolved: "while attacking / defending". */
	fight?: { attackers: number[]; defender: number | null }
	/** Explorer's Almanac: locations that take this quest's progress before the stage does. */
	almanac?: number[]
	/** Cards revealed during this staging step (uids or ids for treacheries). */
	revealed?: number
	/** Engagement counter (order enemies engaged). */
	engageSeq: number
	ended?: { win: boolean; reason: string; score: number }
	/** Willpower committed / threat totals at the last quest resolution. */
	/** `enemy`: progress the encounter deck put on the stage by questing (Defense). */
	lastQuest?: { will: number; threat: number; result: number; enemy?: number }
	/** "Players cannot draw cards" and other sticky notes. */
	notes?: string[]
	/** "Raise the total [threat] in the staging area by N" until the end of the phase. */
	stagingBonus?: number
	/** Trained for War: a quest without Siege has Battle until the end of the phase. */
	battle?: boolean
	/** Against the Shadow: the phase in which [spirit] characters defend with [willpower]. */
	willDef?: string
	/** Lords of the Eldar: the bonus Noldor characters have this round. */
	/** We Do Not Sleep: the phase Rohan characters commit without exhausting. */
	awake?: string
	/** Advance Warning: the phase without engagement checks, and the card that did it. */
	unwary?: { at: string; by: string }
	/** The attacker's [attack] before the shadow effect being resolved. */
	shadowWas?: number
	lords?: { round: number; n: number }
	/** Ride Them Down: quest progress goes to this enemy as damage. */
	ride?: { at: string; uid: number }
	/** The phase in which the enemy attacks are over (Helm! Helm!). */
	attacksOver?: string
	/** Each damage on an active location adds this much [threat] to the staging area until the end of the phase (Shelterless Land). */
	stagingDamage?: number
	/** The Council of Elrond: the faceup cards, with whose they are. */
	faceup?: { id: string; owner: number }[]
	/** Which cards of the last `search` prompt were picked (their places). */
	picked?: number[]
	/** The Ring-bearer (and what's attached) is facedown under this enemy (Watcher in the Water). */
	/** …or faceup under Topmost Chamber (`guarded`): he comes back unhurt and ready. */
	taken?: { by: number; cards: Inst[]; guarded?: boolean }
	/** This enemy's undefended damage goes on the active location (Regiments of Crows). */
	toActive?: number
	/** Weapons waiting for an enemy that isn't in play yet (Fiery Whip, Flaming Sword on The Balrog). */
	waiting?: { on: string; id: string }[]
	/** Encounter cards the first player reveals on top of the usual ones this round (Drums in the Deep). */
	moreReveals?: number
	/** Wait no Longer, The Hidden Way: encounter cards not revealed this round. */
	fewer?: { round: number; n: number }
	/** Gildor's Counsel: cards not revealed this phase, though never the last one. */
	counsel?: { at: string; n: number }
	/** Expecting Mischief: the events waiting for the first enemy revealed this phase. */
	mischief?: { at: string; by: string[] }
	/** Oath of Eorl: who attacks before the enemies do this round. */
	oath?: { round: number; players: number[] }
	/** Forth Eorlingas!: the phase in which Rohan heroes reach the staging area. */
	forth?: string
	/** Separate staging areas: the one in focus, the others' quest / active location, and who is still to play this phase. */
	split?: { here: number; solo: boolean; todo: number[]; areas: Record<number, { quest: number | null; stage: number; active: number | null; active2: number | null; current: number | null }> }
	/** Enemies' engagement costs are 0 until the end of the engagement phase. */
	freeEngage?: boolean
	/** The round in which the travel phase is skipped. */
	noTravel?: number
	/** The round in which players can't declare attacks (Postern Door). */
	noAttacks?: number
	/** Added to the archery total until the end of the round. */
	archery?: number
	/** The round in which Actions and Responses can't be triggered (Discord and Distrust). */
	noTrigger?: number
	/** The first player token stays where it is for the rest of the game. */
	keepFirst?: boolean
	/** Players who don't raise their threat from this failed quest (Ever Onward). */
	spared?: number[]
	/** Rallying Cry (Valour), Mutual Accord: the phase they last for. */
	rally?: string
	accord?: string
	/** Doom Hangs Still: the round without threat from failed quests / without a quest phase. */
	calm?: number
	skipQuest?: number
	/** Cards that can't be played twice in a game, once played. */
	spentOnce?: string[]
	/** The phase in which an attack has resolved (Dawn Take You All). */
	resolvedAt?: string
	/** Hold the Line: the attacking enemy. */
	hold?: number
	/** Stage of the current quest (number).  */
	stage: number
	/** Flight to the Ford: the Ring-bearer's life (An Evil Wound). */
	life?: number
	/** The Uruk-hai: how far ahead the Orcs are. */
	pursuit?: number
	/** Progress placed on the current quest in this round, and the most it can get in that round (Unseen Barrier). */
	questGot?: { round: number; n: number }
	questCap?: { round: number; n: number }
	/** Progress placed on the current quest in this phase (Orthanc cancels it). */
	questPhase?: { key: string; n: number }
	/** Until the end of the phase: this enemy (none = every enemy engaged with him) can't attack this player (Feint, Thicket of Spears). `src` = the card that says so. */
	truce?: { player: number; enemy?: number; src?: string }[]
	/** Until the end of the round: this enemy can't attack this player (Gaffer Gamgee). */
	kept?: { player: number; enemy: number; round: number }[]
	/** Until the end of the phase: Ithilien Tracker. `next` = waiting for the next enemy to reach the staging area. */
	tracked?: { next: boolean; uids: number[] }
	/** Until the end of the phase: players who may declare any number of defenders (Stand Together). */
	together?: number[]
	/** Characters damaged by the enemy attack being resolved (Black Dart: “attach to that hero”). */
	struck?: number[]
	/** Players whose engaged enemies add their [threat] to the staging area in that round (Fighting Uruk-hai). */
	engagedThreat?: { round: number; players: number[] }
}

export type Intent =
	| { t: 'keep'; player: number; mulligan: boolean; discard?: number[] }
	| { t: 'play'; player: number; hand: number; target?: number | null }
	| { t: 'ability'; player: number; uid: number; line: number }
	/** An Action used from your hand (Elfhelm). */
	| { t: 'handAct'; player: number; hand: number; pay?: number }
	| { t: 'commit'; player: number; uids: number[] }
	| { t: 'pass' }
	| { t: 'choose'; uids: number[]; /** Which of the options was tapped, when they carry notes. */ at?: number }
	| { t: 'choosePlayer'; player: number }
	| { t: 'answer'; yes: boolean; pick?: number }
	| { t: 'offer'; id: string | null }
	| { t: 'peek'; bottom: boolean }
	| { t: 'manualDone' }
	| { t: 'travel'; uid: number | null }
	| { t: 'engage'; uid: number | null }
	| { t: 'defend'; uid: number | null; /** Stand Together: who else defends. */ more?: number[] }
	| { t: 'undefended'; uid: number }
	| { t: 'attack'; enemy: number | null; attackers: number[] }
	| { t: 'assign'; uids: number[] }
	| { t: 'search'; picks: number[] }
	| { t: 'gameOver' }
	| { t: 'manual'; op: ManualOp }

export type ManualOp =
	| { op: 'tokens'; uid: number; what: 'damage' | 'progress' | 'res'; delta: number }
	| { op: 'exhaust'; uid: number }
	| { op: 'mod'; uid: number; stat: Stat; delta: number; until: 'phase' | 'round' | 'game' }
	| { op: 'discard'; uid: number }
	| { op: 'toHand'; uid: number }
	| { op: 'toStaging'; uid: number }
	| { op: 'engage'; uid: number; player: number }
	| { op: 'activate'; uid: number }
	| { op: 'victory'; uid: number }
	| { op: 'shuffleIn'; uid: number }
	| { op: 'attach'; uid: number; to: number }
	| { op: 'control'; uid: number; player: number }
	| { op: 'threat'; player: number; delta: number }
	| { op: 'draw'; player: number; n: number }
	| { op: 'reveal'; n: number }
	| { op: 'discardHand'; player: number; index: number }
	| { op: 'fetch'; from: string; id: string; player: number; to: 'hand' | 'staging' | 'play' | 'encTop' | 'engaged' }
	| { op: 'advance' }
	| { op: 'shadow'; uid: number }
	| { op: 'note'; text: string }
	| { op: 'shuffleEncDiscard' }
	| { op: 'end'; win: boolean }

export type { Step }
