// Text that is always on ("Each Dwarf character you control gets +1 [willpower]", "While X is the active location,
// enemies cannot be optionally engaged"): read once into rules, then asked for by engine.ts (`ruled()`).
import { CARDS } from '../data/data'
import { filterOf, type Filter } from './dsl'

export type StatKey = 'will' | 'atk' | 'def' | 'hp' | 'threat' | 'qp' | 'eng'
/** base + per × players + mul × count(of) */
export interface Amount {
	base: number
	per?: number
	mul?: number
	of?: Count
	/** "(to a maximum of 13)" */
	max?: number
	/** And this much more ("engaged with him and in the staging area"). */
	plus?: Amount
}
export type Count =
	| { o: 'players' | 'stage' | 'activeThreat' | 'activeDamage' | 'activeProgress' | 'res' | 'hostRes' | 'damage' | 'x' | 'progress' | 'questProgress' | 'questRes' | 'hand' | 'firstHand' | 'vp' | 'yourTens' | 'firstTens' | 'pursuit' | 'pursuitTens' | /** The highest threat of any player. */ 'topThreat' }
	/** Players whose threat is at least n. */
	| { o: 'highThreat'; n: number }
	/** About what the effect just touched: "that enemy's [threat]", "the discarded card's cost". */
	| { o: 'that'; stat: StatKey | 'cost'; of?: 'attacker'; printed?: boolean }
	| { o: 'found'; stat: StatKey | 'cost' }
	/** "the combined printed cost of the cards he discarded" (from his hand, just now). */
	| { o: 'discardCost' }
	/** The hero just discarded to pay for this ("that hero's threat cost"). */
	| { o: 'lost' }
	/** The card just discarded at random from a hand (else the one from the deck). */
	| { o: 'binnedCost' }
	/** Poison on the card / in play. */
	| { o: 'poison' | 'poisonAll' }
	/** Events discarded at random by the current effect. */
	| { o: 'binnedEvents' }
	/** Mire X on the active location; on the location that just left (`Job.gone`); damage beyond what killed the character. */
	| { o: 'activeMire' | 'goneMire' | 'excess' }
	/** Resources on the card with this name. */
	| { o: 'resOn'; name: string }
	/** Facedown cards under this card (or under the one named). */
	/** Different player cards attached (by name), to a maximum of 3: Guardian of Esgaroth. */
	| { o: 'kinds' }
	/** Attachments on the active location (Forest Road Traveler). */
	| { o: 'onActive' }
	/** Different spheres among these cards. */
	| { o: 'spheres'; f: Filter }
	| { o: 'under'; name?: string }
	| { o: 'cards'; f: Filter }
	| { o: 'victory'; f: Filter }
	| { o: 'attached'; f: Filter; host?: boolean }
	/** Printed cost of the allies in the staging area (Retreat from Osgiliath). */
	| { o: 'strayCost' }
	| { o: 'discardAllies' }
	/** Other copies of this card in your discard pile. */
	| { o: 'discardCopies' }
	/** Hit points it has left. */
	| { o: 'hpLeft' }
	/** The [threat] an enemy had when it left play. */
	| { o: 'goneThreat' }
	/** Progress just placed ("After progress is placed on the quest, …"). */
	| { o: 'placed' }
	/** This stat of the card it is attached to. */
	| { o: 'hostStat'; stat: StatKey }
	| { o: 'attacking'; trait: string }
	/** Cards like this of the player who controls the most of them. */
	| { o: 'mostOf'; f: Filter }
export type Target = 'self' | 'attached' | 'active' | 'quest' | 'stage' | Filter
export type Act =
	/** 'readyCard': only by player card effects (the refresh phase still readies it). */
	| 'attack' | 'defend' | 'commit' | 'ready' | 'readyCard' | 'damage' | 'heal' | 'optEngage' | 'engage' | 'leaveStaging' | 'shadow' | 'progress' | 'travel' | 'trigger' | 'cancel' | 'attach' | 'attachRestricted' | 'attachPlayer' | 'attachNonObjective' | 'lowerWill'
	/** "does not exhaust to…" / "does not ready during the refresh phase". */
	| 'beAttacked'
	/** More than one attacker. */
	| 'gang'
	| 'tireQuest' | 'tireDefend' | 'tireAttack' | 'refresh' | 'check'
	/** Lindon Navigator: needn't be ready to commit (`questReady()`). */
	| 'readyToQuest'
	/** Players. */
	| 'gate'
	/** Play an ally / have one enter play at all; cancel "When Revealed" effects. */
	| 'playAlly' | 'enterAlly' | 'cancelWr'
	| 'draw' | 'lowerThreat' | 'travelAny' | 'optEngageAny' | 'events' | 'gain' | 'noTravel'
export type Eff =
	| { e: 'stat'; stat: StatKey; n: Amount }
	| { e: 'kw'; kw: string; lose?: boolean }
	| { e: 'trait'; trait: string }
	| { e: 'icon'; sphere: string }
	/** Counts as two of these when its controller counts them (Bombur). */
	| { e: 'twice'; trait: string }
	| { e: 'text'; text: string }
	| { e: 'no'; act: Act }
	| { e: 'cost'; n: Amount; first?: boolean }
	| { e: 'start'; exhausted?: boolean; res?: number; damage?: number }
	| { e: 'extra'; what: 'draw' | 'resource' | 'reveal'; n: number; per?: boolean; first?: boolean }
	| { e: 'mustTravel' }
	/** "Each player cannot commit more than 3 characters to the quest." */
	| { e: 'commitMax'; n: number }
	/** The first player controls it. */
	| { e: 'control' }
	| { e: 'end'; win: boolean }
	/** This stage can't be defeated. */
	| { e: 'block' }
	/** Progress that would go here discards encounter cards instead. */
	| { e: 'mill' }
	/** No more than this much progress each round. */
	| { e: 'cap'; n: Amount }
	/** Can't take more than this much damage each round. */
	| { e: 'hurtCap'; n: number }
	/** Can't be healed of more than this much damage each round. */
	| { e: 'healCap'; n: number }
	| { e: 'advance' }
	/** An enemy that engages the first player by itself. */
	| { e: 'engageFirst' }
	/** Damage from undefended attacks against its controller may go on it (Barliman Butterbur). */
	| { e: 'soak' }
	/** Ready it as each phase begins (Forlong). */
	| { e: 'phaseReady' }
	/** Discard it once its willpower is this low (Denethor). */
	| { e: 'discardAt'; will: number }
export type Cond =
	| { c: 'zone'; t: Target; z: 'attached' | 'staging' | 'active' | 'play' | 'victory' | 'engaged' | 'quest' }
	| { c: 'is'; t: Target; f: Filter }
	| { c: 'state'; t: Target; s: 'attacking' | 'defending' | 'questing' | 'exhausted' | 'ready' | 'damaged' }
	| { c: 'count'; of: Count; op: '>=' | '<=' | '='; n: number; /** + this many per player. */ per?: number }
	| { c: 'threat'; who: 'you' | 'any' | 'first' | 'defending'; op: '>=' | '<='; n: number }
	/** "you have failed a Hide test this round" */
	| { c: 'hidFail'; who: 'you' | 'defending'; when: 'phase' | 'round' }
	/** "a player has failed a Fortitude test this round" */
	| { c: 'fort'; who: 'you' | 'any' | 'defending' }
	| { c: 'kw'; t: Target; kw: string }
	| { c: 'noActive' }
	/** "the top card of your discard pile is an attachment" (Warden of the Havens). */
	| { c: 'topDiscard'; type: string }
	/** "the active location has an attachment on it" (Haldan). */
	| { c: 'activeAtt' }
	/** It is committed, and the current quest is a side quest (East Road Ranger). */
	| { c: 'sideNow' }
	/** What is being attacked. */
	| { c: 'foe'; f: Filter }
	/** The enemy being attacked has a higher engagement cost than your threat. */
	| { c: 'foeAbove' }
	/** The attacking enemy has a higher engagement cost than your threat. */
	| { c: 'attackerAbove' }
	/** An enemy engaged with you has an engagement cost higher than your threat. */
	| { c: 'engagedAbove' }
	/** A player isn't engaged with any enemy. */
	| { c: 'idle' }
	/** Defense: the encounter deck put progress on the stage at the last quest. */
	| { c: 'sieged' }
	| { c: 'free' }
	/** Shadow effects: this attack is undefended. */
	| { c: 'undefended' }
	/** "No characters were damaged this way": did the effect being carried out do any of it? */
	| { c: 'did'; what: Tally }
	/** "If that card is an enemy": what the effect turned up. */
	| { c: 'found'; f: Filter; cost?: number; op?: '<=' | '>=' }
	/** Attacking enemy / defending character / "that character". */
	| { c: 'fighter'; who: 'attacker' | 'defender' | 'that'; f?: Filter; s?: 'ready' | 'exhausted' | 'damaged' | 'questing' | 'staging' | 'fresh'; cost?: number; op?: '<=' | '>=' }
	| { c: 'phase'; phase: string }
	| { c: 'hands'; who: 'any' | 'each'; op: '>=' | '<='; n: number }
	| { c: 'stage'; n: number }
	| { c: 'holds'; t: Target; name: string }
	| { c: 'decksEmpty'; both: boolean }
	/** Two numbers compared ("that character's printed [willpower] is less than the discarded card's [threat]"). */
	| { c: 'cmp'; a: Amount; op: '<' | '>'; b: Amount }
/** What effects do, counted (`g.tally`). */
export type Tally = 'attach' | 'unquest' | 'attack' | 'discard' | 'damage' | 'exhaust' | 'stage' | 'reveal' | 'progress' | 'resource' | 'engage' | 'kill' | 'killAlly' | 'killHero' | 'return' | 'pass' | 'fail'
export interface Rule {
	cond: { x: Cond; not?: boolean }[]
	t: Target | 'you' | 'players' | 'first'
	eff: Eff[]
	/** The value of X on this card. */
	x?: Amount
}

const NUM: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 }
const num = (s: string) => NUM[s.toLowerCase()] ?? Number(s)
const bare = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘`]/g, "'")
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
let names: Set<string> | null = null
/** Is this the name of a card? (for "While Erebor is in play") */
let traits: Set<string> | null = null
/** Is it a trait any card has? */
export const isTrait = (s: string) => {
	traits ??= new Set(Object.values(CARDS).flatMap((c) => [c.traits ?? '', c.B?.traits ?? '']).flatMap((t) => t.split('.')).map((t) => t.trim().toLowerCase()).filter(Boolean))
	return traits.has(s.toLowerCase()) || !!canonTrait(s)
}
let canon: Map<string, string> | null = null
/** "nazgul" → "Nazgûl": a trait as it is printed (accents too). */
export const canonTrait = (s: string): string | undefined => {
	canon ??= new Map(Object.values(CARDS).flatMap((c) => [c.traits ?? '', c.B?.traits ?? '']).flatMap((t) => t.split('.')).map((t) => t.trim()).filter(Boolean).map((t) => [bare(t).toLowerCase(), t]))
	return canon.get(bare(s).toLowerCase())
}
export const isCardName = (s: string) => {
	names ??= new Set(Object.values(CARDS).flatMap((c) => [c.name, c.B?.name ?? c.name]).map((n) => bare(n).toLowerCase().replace(/^the /, '')))
	return names.has(bare(s).toLowerCase().replace(/^the /, ''))
}
const STAT: Record<string, StatKey> = { '[willpower]': 'will', '[attack]': 'atk', '[defense]': 'def', '[threat]': 'threat', 'hit point': 'hp', 'hit points': 'hp', 'quest point': 'qp', 'quest points': 'qp', 'engagement cost': 'eng' }

export const filter = (s: string): Filter | null => {
	const t = s.trim().replace(/ (?:currently )?(?:at|in) (?:this|your|the current) (?:quest )?(?:stage|staging area)$/i, (m) => (/staging area/i.test(m) ? ' in the staging area' : '')).replace(/ in any staging area$/i, ' in the staging area').replace(/^(?:other) /i, 'another ').replace(/^(?:any|all|each) /i, 'a ').replace(/ cards?$/i, (m) => (/(enemy|location|treachery|event|ally|attachment|objective)$/i.test(s.slice(0, -m.length)) ? '' : m))
	const f = filterOf(t, { name: '', players: 1 })
	if (f) return f
	// "each Dwarf", "each Reanimated Dead": a trait on its own
	const w = /^(?:an? |another )?([A-Z][\w-]+)s?$/.exec(t)
	return w && TRAITS().has(w[1]) ? { type: 'card', trait: w[1] } : null
}
let traitSet: Set<string> | null = null
const TRAITS = () => (traitSet ??= new Set(Object.values(CARDS).flatMap((c) => (c.traits ?? '').split('.').map((t) => t.trim()).filter(Boolean))))

export function target(s0: string): Target | null {
	const s = s0.trim().replace(/^the (?=attached|active|current)/i, '')
	if (/^(~|it|he|she|him|her|here|this (card|enemy|location|stage|quest|quest card|ally|hero|objective|character))$/i.test(s)) return 'self'
	if (/^attached (hero|character|characters|ally|enemy|location|quest)$/i.test(s)) return 'attached'
	if (/^active location$/i.test(s)) return 'active'
	if (/^(current quest|the main quest|main quest|current quest card)$/i.test(s)) return 'quest'
	if (/^(you|players?|the players?|each player|the first player|the engaged player|that player)$/i.test(s)) return null
	const f = /^(each|all|other|another|every|non-|un|[A-Z[]|enem|loc|char|all(y|ies)|hero|a |an |any )/.test(s) ? filter(s) : null
	if (f) return f
	return isCardName(s) ? { type: 'card', name: s.replace(/^the /i, '') } : null
}
export function count(s0: string): Count | null {
	const s = s0.trim().replace(/\.$/, '').replace(/^the number of /i, '')
	if (/^players?(?: in the game)?$/i.test(s)) return { o: 'players' }
	const mostOf = /^(ally|allies|characters?|heroe?s?) controlled by the player (?:who controls|with) the most (?:allies|characters|heroes)$/i.exec(s)
	if (mostOf) return { o: 'mostOf', f: { type: /^a/i.test(mostOf[1]) ? 'ally' : /^h/i.test(mostOf[1]) ? 'hero' : 'character' } }
	if (/^(?:the )?stage number of the (?:main|current) quest$/i.test(s)) return { o: 'stage' }
	if (/^(?:the )?\[threat\] of the active location$/i.test(s)) return { o: 'activeThreat' }
	if (/^damage(?: tokens?)? on (?:the|each) active location$/i.test(s)) return { o: 'activeDamage' }
	if (/^progress(?: tokens?)? on (?:the|each) active location$/i.test(s)) return { o: 'activeProgress' }
	if (/^the mire value of the active location$/i.test(s)) return { o: 'activeMire' }
	if (/^the total cost of each ally in the staging area$/i.test(s)) return { o: 'strayCost' }
	if (/^cop(?:y|ies) of ~ in your discard pile$/i.test(s)) return { o: 'discardCopies' }
	if (/^all(?:y|ies) in your discard pile$/i.test(s)) return { o: 'discardAllies' }
	if (/^that location's mire value$/i.test(s)) return { o: 'goneMire' }
	if (/^excess points? of damage$/i.test(s)) return { o: 'excess' }
	if (/^(?:resources?|mire)(?: tokens?)? (?:on (?:~|it|him|her|this \w+)|here|in (?:his|her|its) resource pool)$/i.test(s)) return { o: 'res' }
	if (/^resources? (?:on|in) attached hero(?:'s)?(?: resource)?(?: pool)?$/i.test(s)) return { o: 'hostRes' }
	if (/^(?:point of )?damage(?: tokens?)? (?:on (?:~|it|him|her)|here)$/i.test(s)) return { o: 'damage' }
	if (/^(?:the amount of )?progress(?: tokens?)? (?:on (?:~|it|this (?:stage|quest))|here)$/i.test(s)) return { o: 'progress' }
	if (/^resources?(?: tokens?)? on the (?:main|current) quest$/i.test(s)) return { o: 'questRes' }
	if (/^progress(?: tokens?)? on the (?:main|current) quest$/i.test(s)) return { o: 'questProgress' }
	if (/^progress tokens? on stage 1B$/i.test(s)) return { o: 'questProgress' }
	const resOn = /^resources?(?: tokens?)? on (.+)$/i.exec(s)
	if (resOn && isCardName(resOn[1])) return { o: 'resOn', name: resOn[1] }
	const below = /^facedown cards? under (?:(it|~)|(The .+))$/i.exec(s)
	if (below && (below[1] || isCardName(below[2]))) return { o: 'under', ...(below[2] ? { name: below[2] } : {}) }
	const printedIcon = /^hero you control with a printed \[(\w+)\] (?:hero )?resource icon$/i.exec(s)
	if (printedIcon) return count(`[${printedIcon[1]}] hero you control`)
	if (/^cards? in your hand$/i.test(s)) return { o: 'hand' }
	if (/^poison(?: tokens?)? (?:it has|on (?:it|~|him|her))$/i.test(s)) return { o: 'poison' }
	if (/^poison(?: tokens?)? in play$/i.test(s)) return { o: 'poisonAll' }
	if (/^attachments? attached to (?:a )?characters? (?:you|he|they) controls?$/i.test(s)) return { o: 'cards', f: { type: 'attachment', ctl: 'you' } }
	if (/^(?:the )?events? discarded by (?:this|~) effect$/i.test(s)) return { o: 'binnedEvents' }
	if (/^cards? in the first player's hand$/i.test(s)) return { o: 'firstHand' }
	if (/^victory points? in the victory display$/i.test(s)) return { o: 'vp' }
	if (/^the tens digit of (your|the engaged player's) threat(?: dial)?$/i.test(s)) return { o: 'yourTens' }
	if (/^the threat of the player with the highest threat$/i.test(s)) return { o: 'topThreat' }
	const high = /^players? with threat (\d+) or higher$/i.exec(s)
	if (high) return { o: 'highThreat', n: Number(high[1]) }
	if (/^the pursuit value$/i.test(s)) return { o: 'pursuit' }
	if (/^the tens digit of the pursuit value$/i.test(s)) return { o: 'pursuitTens' }
	if (/^the discarded card's cost$/i.test(s)) return { o: 'binnedCost' }
	if (/^the tens digit of the first player's threat(?: dial)?$/i.test(s)) return { o: 'firstTens' }
	if (/^that hero's threat cost$/i.test(s)) return { o: 'lost' }
	if (/^the cost of the discarded card$/i.test(s)) return { o: 'binnedCost' }
	const own = /^(that (?:enemy|location|character|ally|hero)|(?:the )?attacking enemy|the (?:enemy|location|character)|the discarded (?:card|enemy|location|ally)|that card|the revealed card)'s (?:printed )?(\[\w+\]|(?:resource )?cost|engagement cost|hit points|quest points)(?: strength)?$/i.exec(s)
	if (own) return { o: /card|discarded/i.test(own[1]) ? 'found' : 'that', stat: STAT[own[2].toLowerCase()] ?? 'cost', ...(/attacking/i.test(own[1]) ? { of: 'attacker' } : {}), ...(/^that (?!card)/i.test(own[1]) && /'s printed \[/i.test(s) ? { printed: true } : {}) } as Count
	if (/^quest stages?\b/i.test(s)) {
		const f = filter('a ' + s)
		return f && { o: 'cards', f }
	}
	if (/^attachment on the active location$/i.test(s)) return { o: 'onActive' }
	if (/^different player card attachments? (?:it|he|she) has$/i.test(s)) return { o: 'kinds' }
	let m = /^(.+?) in (?:the|a) victory display$/i.exec(s)
	if (m) {
		const q = /^(?:(\w+) )?(side quest|quest)(?:s| stages?| cards?)?$/i.exec(m[1])
		if (q) return { o: 'victory', f: { type: q[2].toLowerCase() as 'quest', ...(q[1] ? { trait: q[1] } : {}) } }
		const f = filter(m[1]) ?? (isCardName(m[1]) ? { type: 'card' as const, name: m[1] } : null)
		return f && { o: 'victory', f }
	}
	m = /^(.*?)\s?(?:attachments?|cards?)? ?(?:attached to|on) (~|it|him|her|attached (?:hero|character))$/i.exec(s) ?? /^(.*?)\s?attachments? (?:it|he|she) has$/i.exec(s)
	if (m) {
		const f = m[1] ? filter(`a ${m[1]} attachment`) : { type: 'attachment' as const }
		return f && { o: 'attached', f, host: /^attached/i.test(m[2] ?? '') }
	}
	const f = filter(s)
	return f && { o: 'cards', f }
}
/** "3 plus 2[pp]", "1 more than the number of players", "twice the number of …", "the [threat] of the active location". */
export function amount(s0: string): Amount | null {
	const s = s0.trim().replace(/\.$/, '').replace(/^equal to /i, '').replace(/, /g, ' ')
	const top = /^(.+?) \(to a maximum of (\d+)\)$/i.exec(s)
	if (top) {
		const a = amount(top[1])
		return a && { ...a, max: Number(top[2]) }
	}
	let m = /^(\d+) plus (\d+) ?(?:\[pp\]|per player|for each player(?: in the game)?)$/i.exec(s)
	if (m) return { base: Number(m[1]), per: Number(m[2]) }
	if ((m = /^(\d+) ?(?:\[pp\]|per player)$/i.exec(s))) return { base: 0, per: Number(m[1]) }
	if ((m = /^(\d+)$/.exec(s))) return { base: Number(m[1]) }
	if ((m = /^(\d+|one) (more|less) than (.+)$/i.exec(s))) {
		const of = count(m[3])
		return of && { base: (m[2].toLowerCase() === 'less' ? -1 : 1) * num(m[1]), mul: 1, of }
	}
	if ((m = /^(\d+) plus (.+)$/i.exec(s))) {
		const of = count(m[2])
		return of && { base: Number(m[1]), mul: 1, of }
	}
	if ((m = /^twice (.+)$/i.exec(s))) {
		const of = count(m[1])
		return of && { base: 0, mul: 2, of }
	}
	if ((m = /^(.+) times (\d+)$/i.exec(s))) {
		const of = count(m[1])
		return of && { base: 0, mul: Number(m[2]), of }
	}
	if (!/^(the |that |\[)/i.test(s)) return null
	if (/^the (?:combined|total) printed cost of the cards (?:he|you|they) discarded$/i.test(s)) return { base: 0, mul: 1, of: { o: 'discardCost' } }
	// "the total number of Goblin enemies engaged with him and in the staging area"
	if ((m = /^the (?:total )?number of (.+?) (engaged with (?:him|you|them|that player)) and (in the staging area)$/i.exec(s))) {
		const a = count(`${m[1]} ${m[2]}`)
		const b = count(`${m[1]} ${m[3]}`)
		return a && b ? { base: 0, mul: 1, of: a, plus: { base: 0, mul: 1, of: b } } : null
	}
	const of = count(s.replace(/^the (?:total )?(?:amount|number) of (?=(?:resource|damage|progress))/i, ''))
	return of && { base: 0, mul: 1, of }
}

export type C = { x: Cond; not?: boolean }
export function condition(s0: string): C[] | null {
	// "at least 1 Nazgûl enemy is in play" = "there is at least 1 Nazgûl enemy in play"
	const s = s0.trim().replace(/^(at least (?:\d+|one) .+?) (?:is|are) in play$/i, 'there is $1 in play')
	const both = /^(.+?) and (.+)$/.exec(s)
	const pp = /^(.*?)(?:fewer than|less than) (\d+) ?(?:\[pp\]|per player) (.+)$/i.exec(s)
	if (pp) {
		const c = condition(`${pp[1]}${pp[2]} or fewer ${pp[3]}`)
		if (c?.length === 1 && c[0].x.c === 'count') return [{ ...c[0], x: { ...c[0].x, n: -1, per: Number(pp[2]) } }]
	}
	const pp2 = /^(.*?)(\d+) ?(?:\[pp\]|per player)( or (?:more|fewer))? (.+)$/i.exec(s)
	if (pp2) {
		const c = condition(`${pp2[1]}${pp2[2]}${pp2[3] ?? ' or more'} ${pp2[4]}`)
		return c?.length === 1 && c[0].x.c === 'count' ? [{ ...c[0], x: { ...c[0].x, n: 0, per: Number(pp2[2]) } }] : null
	}
	const few = /^(.*?)(?:fewer than|less than) (\d+) (.+)$/i.exec(s)
	if (few && !/^your threat/i.test(s)) return condition(`${few[1]}${Number(few[2]) - 1} or fewer ${few[3]}`)
	const num = /^the (?:total )?number of (.+?) is (less than|greater than|equal to|less than or equal to) the number of players(?: in the game)?$/i.exec(s)
	if (num) {
		const of = count(num[1])
		return of && [{ x: { c: 'count', of, op: /^less/i.test(num[2]) ? '<=' : /^equal/i.test(num[2]) ? '=' : '>=', n: /or equal|^equal/i.test(num[2]) ? 0 : /^less/i.test(num[2]) ? -1 : 1, per: 1 } }]
	}
	const one1 = /^at least one (.+?) (?:is|are) in the staging area$/i.exec(s)
	if (one1) return one1[1] === '~' ? [{ x: { c: 'zone', t: 'self', z: 'staging' } }] : condition(`there is at least one ${one1[1]} in the staging area`)
	const sc = /^stage (\d)[AB]? is the current quest$|^(?:the players|they) are at stage (\d)[AB]?$/i.exec(s)
	if (sc) return [{ x: { c: 'stage', n: Number(sc[1] ?? sc[2]) } }]
	const foe = /^any player is engaged with (an? .+)$/i.exec(s)
	if (foe) {
		const f = filter(foe[1])
		return f && [{ x: { c: 'count', of: { o: 'cards', f: { ...f, zone: 'engaged' } }, op: '>=', n: 1 } }]
	}
	if (/^(?:~|it) is committed to a side quest$/i.test(s)) return [{ x: { c: 'sideNow' } }]
	if (/^the active location has an attachment on it$/i.test(s)) return [{ x: { c: 'activeAtt' } }]
	if (/^any player is not engaged with an enemy$/i.test(s)) return [{ x: { c: 'idle' } }]
	if (/^the encounter deck did not place at least 1 progress on this stage as the result of questing$/i.test(s)) return [{ x: { c: 'sieged' }, not: true }]
	const ft = /^(a player has|you have|you|the defending player has) failed a Fortitude test (?:this|~) round$/i.exec(s)
	if (ft) return [{ x: { c: 'fort', who: /^a /i.test(ft[1]) ? 'any' : /defending/i.test(ft[1]) ? 'defending' : 'you' } }]
	const hf = /^(you have|the defending player|you) (?:has )?failed a Hide test (?:this|~) (phase|round)$/i.exec(s)
	if (hf) return [{ x: { c: 'hidFail', who: /defending/i.test(hf[1]) ? 'defending' : 'you', when: hf[2].toLowerCase() as 'phase' } }]
	if (/^the first player controls the ring-bearer$/i.test(s)) return [{ x: { c: 'count', of: { o: 'cards', f: { type: 'character', trait: 'Ring-bearer', first: true } }, op: '>=', n: 1 } }]
	if (/^there (?:is|are) no progress(?: tokens?)? on this stage$/i.test(s)) return [{ x: { c: 'count', of: { o: 'progress' }, op: '<=', n: 0 } }]
	if (/^the current quest has no progress(?: tokens?)? on it$/i.test(s)) return [{ x: { c: 'count', of: { o: 'questProgress' }, op: '<=', n: 0 } }]
	const ph = /^it is the (resource|planning|quest|travel|encounter|combat|refresh) phase$/i.exec(s)
	if (ph) return [{ x: { c: 'phase', phase: ph[1].toLowerCase() } }]
	if (/^there are no cards (?:left |remaining )?in the encounter deck$/i.test(s)) return [{ x: { c: 'decksEmpty', both: false } }]
	const left = /^(there are no .+?) (?:left|remaining) in play$/i.exec(s)
	if (left) return condition(left[1] + ' in play')
	if (/^the encounter deck (?:and (?:the )?(?:encounter )?discard pile are both empty|is empty)$/i.test(s)) return [{ x: { c: 'decksEmpty', both: /both/.test(s) } }]
	const hand = /^(you|any player|each player|the first player) (?:has|have) (no|\d+ or (?:more|fewer)) cards in (?:your|his|their|his or her) hand$|^(any player) has (\d+ or (?:more|fewer)) cards in hand$/i.exec(s)
	if (hand) {
		const who = (hand[1] ?? hand[3]).toLowerCase()
		const q = hand[2] ?? hand[4]
		const op = /more/.test(q) ? ('>=' as const) : ('<=' as const)
		const n = Number(/\d+/.exec(q)?.[0] ?? 0)
		return [{ x: /any|each/.test(who) ? { c: 'hands', who: /any/.test(who) ? 'any' : 'each', op, n } : { c: 'count', of: { o: who === 'you' ? 'hand' : 'firstHand' }, op, n } }]
	}
	const dh = /^the defending player has (\d+) or (?:fewer|less) cards in (?:his )?hand$/i.exec(s)
	if (dh) return [{ x: { c: 'count', of: { o: 'hand' }, op: '<=', n: Number(dh[1]) } }]
	const has = /^(.+?) has (?:the |an? )?(.+?) attached$/i.exec(s)
	if (has && isCardName(has[2]) && target(has[1])) return [{ x: { c: 'holds', t: target(has[1])!, name: has[2] } }]
	// "While Aragorn has an Artifact attached"
	const host = has && isTrait(has[2]) ? target(has[1]) : null
	if (host === 'self' || host === 'attached') return [{ x: { c: 'count', of: { o: 'attached', f: { type: 'attachment', trait: has![2] }, ...(host === 'attached' ? { host: true } : {}) }, op: '>=', n: 1 } }]
	const tokens = /^there are (\d+) damage tokens here$/i.exec(s)
	if (tokens) return [{ x: { c: 'count', of: { o: 'damage' }, op: '>=', n: Number(tokens[1]) } }]
	const act = /^the active location is (?:an? )?(.+)$/i.exec(s) ?? /^there is (?:an? )(.+) active location$/i.exec(s)
	if (act && isTrait(act[1])) return [{ x: { c: 'is', t: 'active', f: { type: 'card', trait: act[1].replace(/\b[a-z]/g, (x) => x.toUpperCase()) } } }]
	if (act && isCardName(act[1])) return [{ x: { c: 'is', t: 'active', f: { type: 'card', name: act[1] } } }]
	const noAct = /^there is no (.+) active location$/i.exec(s)
	if (noAct && isTrait(noAct[1])) return [{ x: { c: 'is', t: 'active', f: { type: 'card', trait: noAct[1].replace(/\b[a-z]/g, (x) => x.toUpperCase()) } }, not: true }]
	if (/^(?:another|a) location is (?:currently )?active$|^there is an(?:other)? active location$/i.test(s)) return [{ x: { c: 'noActive' }, not: true }]
	if (/^there are \d+ or more (?:total )?victory points (?:on locations )?in the victory display$/i.test(s) && !/location/.test(s)) return [{ x: { c: 'count', of: { o: 'vp' }, op: '>=', n: Number(/\d+/.exec(s)![0]) } }]
	let m: RegExpExecArray | null
	if ((m = /^at least (\d+) (enemy|enemies|locations?) (?:is|are) in the staging area$/i.exec(s0.trim()))) return [{ x: { c: 'count', of: { o: 'cards', f: { type: /^enem/i.test(m[2]) ? 'enemy' : 'location', zone: 'staging' } }, op: '>=', n: Number(m[1]) } }]
	if (/^(?:(?:~|he|it|she) is )?free of encounters$/i.test(s)) return [{ x: { c: 'free' } }]
	if (/^a side quest is in the victory display$/i.test(s)) return [{ x: { c: 'zone', t: { type: 'side quest' }, z: 'victory' } }]
	if ((m = /^there is no active location$/i.exec(s))) return [{ x: { c: 'noActive' } }]
	if ((m = /^your threat is (?:less than (\d+)|(\d+) or (less|lower|higher|greater|more))$/i.exec(s))) return [{ x: { c: 'threat', who: 'you', op: m[1] || /less|lower/.test(m[3]) ? '<=' : '>=', n: m[1] ? Number(m[1]) - 1 : Number(m[2]) } }]
	if ((m = /^the pursuit value is (\d+) or (?:higher|greater|more)$/i.exec(s))) return [{ x: { c: 'count', of: { o: 'pursuit' }, op: '>=', n: Number(m[1]) } }]
	if ((m = /^the defending player's threat is (\d+) or (?:higher|greater|more)$/i.exec(s))) return [{ x: { c: 'threat', who: 'defending', op: '>=', n: Number(m[1]) } }]
	if ((m = /^(.+?'s (?:printed )?\[\w+\]) is (less|greater|higher|more) than (.+?'s (?:printed )?\[\w+\])$/i.exec(s))) {
		const [a, b] = [count(m[1]), count(m[3])]
		if (a && b) return [{ x: { c: 'cmp', a: { base: 0, mul: 1, of: a }, op: /less/i.test(m[2]) ? '<' : '>', b: { base: 0, mul: 1, of: b } } }]
	}
	if ((m = /^any player(?:'s threat is|s? has (?:a )?threat of) (\d+) or (?:higher|greater|more)$/i.exec(s))) return [{ x: { c: 'threat', who: 'any', op: '>=', n: Number(m[1]) } }]
	if ((m = /^(.+?) (?:is|are) (not )?(in the staging area|(?:the|your) active location|in play|in the victory display|engaged with (?:a player|you)|(?:the|your) current quest)$/i.exec(s))) {
		const neg = !!m[2]
		const z = /staging/i.test(m[3]) ? 'staging' : /active/i.test(m[3]) ? 'active' : /victory/i.test(m[3]) ? 'victory' : /engaged/i.test(m[3]) ? 'engaged' : /quest/i.test(m[3]) ? 'quest' : 'play'
		const thereIs = /^there (is|are)/i.test(s)
		const t = thereIs ? null : target(m[1])
		if (t) return [{ x: { c: 'zone', t, z }, not: neg }]
	}
	if ((m = /^(?:there (?:is|are)|you control|the players control|the first player controls|you are engaged with) (no|at least \d+|at least one|an?|\d+ or more|\d+ or fewer|exactly \d+|any) (.+?)$/i.exec(s))) {
		const q = m[1].toLowerCase()
		const mine = /^you control/i.test(s)
		const tail = /^there/i.test(s) ? m[2] : mine ? `${m[2]} you control` : /engaged/i.test(s) ? `${m[2]} engaged with you` : m[2]
		const of = count(tail) ?? (isCardName(m[2]) ? ({ o: 'cards', f: { type: 'card', name: m[2], ...(mine ? { ctl: 'you' as const } : {}) } } as Count) : null)
		if (of) {
			const k = /\d+/.exec(q)
			const n = k ? Number(k[0]) : 1
			if (q === 'no') return [{ x: { c: 'count', of, op: '<=', n: 0 } }]
			if (/fewer/.test(q)) return [{ x: { c: 'count', of, op: '<=', n } }]
			if (/exactly/.test(q)) return [{ x: { c: 'count', of, op: '=', n } }]
			return [{ x: { c: 'count', of, op: '>=', n } }]
		}
	}
	if ((m = /^you control ([A-Z].+)$/.exec(s)) && isCardName(m[1])) return [{ x: { c: 'count', of: { o: 'cards', f: { type: 'card', name: m[1], ctl: 'you' } }, op: '>=', n: 1 } }]
	if ((m = /^attached hero has at least (\d+) resources? in (?:his|her|its) resource pool$/i.exec(s))) return [{ x: { c: 'count', of: { o: 'hostRes' }, op: '>=', n: Number(m[1]) } }]
	if ((m = /^(~|it|he|she|this location|this enemy|there (?:is|are)) (?:has )?(no|at least \d+|\d+ or more) (resources?(?: tokens?)?|damage(?: tokens?)?|progress(?: tokens?)?)(?: (?:on ~|on (?:it|him|her)|here|in (?:his|her|its) resource pool))?$/i.exec(s))) {
		const of: Count = { o: /res/i.test(m[3]) ? 'res' : /dam/i.test(m[3]) ? 'damage' : 'progress' }
		return [{ x: m[2] === 'no' ? { c: 'count', of, op: '<=', n: 0 } : { c: 'count', of, op: '>=', n: Number(/\d+/.exec(m[2])![0]) } }]
	}
	if ((m = /^(.+?) is (?:an? )?(attacking|defending|questing|exhausted|ready|damaged|committed to (?:a|the) quest)$/i.exec(s))) {
		const t = target(m[1])
		return t && [{ x: { c: 'state', t, s: (/committed/i.test(m[2]) ? 'questing' : m[2].toLowerCase()) as 'ready' } }]
	}
	if ((m = /^(.+?) (?:has|have) (?:the )?(battle|siege|ranged|sentinel|surge)$/i.exec(s))) {
		const t = target(m[1])
		return t && [{ x: { c: 'kw', t, kw: m[2] } }]
	}
	if ((m = /^the top card of your discard pile is an? (attachment|ally|event)$/i.exec(s))) return [{ x: { c: 'topDiscard', type: m[1].toLowerCase() } }]
	if ((m = /^(?:~|it) has an? ([A-Z][\w-]+) attachment$/i.exec(s))) return [{ x: { c: 'is', t: 'self', f: { type: 'character', with: { trait: m[1] } } } }]
	// Barliman Butterbur: no hero of yours without the trait
	if ((m = /^each hero you control has the ([A-Z][\w-]+) trait$/i.exec(s)) && isTrait(m[1])) return [{ x: { c: 'count', of: { o: 'cards', f: { type: 'hero', ctl: 'you', otherTrait: canonTrait(m[1]) ?? m[1] } }, op: '<=', n: 0 } }]
	if ((m = /^(.+?) has the (?:printed )?([A-Z][\w-]+) trait$/i.exec(s))) {
		const t = target(m[1])
		return t && [{ x: { c: 'is', t, f: { type: 'card', trait: m[2] } } }]
	}
	if ((m = /^(?:the )?attached (?:hero|character) is (.+)$/i.exec(s))) {
		if (isCardName(m[1])) return [{ x: { c: 'is', t: 'attached', f: { type: 'card', name: m[1] } } }]
		const f = filter(m[1])
		return f && [{ x: { c: 'is', t: 'attached', f } }]
	}
	// Lord of Morthond: no hero of yours without it
	if ((m = /^each hero you control has a printed \[(\w+)\] resource icon$/i.exec(s))) return [{ x: { c: 'count', of: { o: 'cards', f: { type: 'hero', ctl: 'you', otherSphere: m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() } }, op: '<=', n: 0 } }]
	if (both) {
		const a = condition(both[1])
		const b = condition(both[2])
		if (a && b) return [...a, ...b]
	}
	return null
}

const MINUS = '[-–−]'
const KWS = 'ranged|sentinel|surge|doomed \\d+|archery \\d+|indestructible|battle|siege|toughness \\d+|regenerate \\d+|ambush|devoted|phantom|immune to player card effects'
/** What follows "gets / gains / cannot": a list of effects. */
export function effects(s0: string, verb: string): Eff[] | null {
	let s = s0.trim()
	const out: Eff[] = []
	let each: Amount | null = null
	// "+1 [attack] for each X", "+3 hit points per player", "+X [threat], where X is …"
	let m = /,? where X is (.+)$/i.exec(s)
	let X: Amount | null = null
	if (m) {
		X = amount(m[1])
		if (!X) return null
		s = s.slice(0, m.index)
	}
	if ((m = / for each (.+)$/i.exec(s))) {
		const of = count(m[1])
		if (!of) return null
		each = { base: 0, mul: 1, of }
		s = s.slice(0, m.index)
	} else if ((m = /(?: per player|\[pp\])$/i.exec(s))) {
		each = { base: 0, per: 1 }
		s = s.slice(0, m.index)
	}
	let v = verb
	while (s) {
		const j = /^(?:,? and |, )/i.exec(s)
		if (j) s = s.slice(j[0].length)
		const nv = !/^(cannot|do)/.test(v) && /^(gets?|gains?|has|have|loses?|cannot|does not|do not|is|are)(?: |(?=: ?"))/i.exec(s)
		if (nv) {
			v = nv[1].toLowerCase()
			s = s.slice(nv[0].length)
		}
		if (/^(cannot|does not|do not)/.test(v)) {
			const a = acts(s, v)
			if (!a) return null
			out.push(...a)
			s = ''
			break
		}
		if ((m = new RegExp(`^(\\+|${MINUS}) ?(\\d+|X)(\\[pp\\])? ?(\\[(?:willpower|attack|defense|threat)\\]|hit points?|quest points?|engagement cost)`, 'i').exec(s))) {
			const sign = m[1] === '+' ? 1 : -1
			let n: Amount
			if (m[2] === 'X') {
				if (!X) return null
				n = { base: X.base * sign, ...(X.per ? { per: X.per * sign } : {}), ...(X.of ? { mul: (X.mul ?? 1) * sign, of: X.of } : {}) }
			} else {
				const k = Number(m[2]) * sign
				if (m[3]) each = { base: 0, per: 1 }
				n = each ? { base: 0, ...(each.per ? { per: k } : {}), ...(each.of ? { mul: k, of: each.of } : {}) } : { base: k }
			}
			out.push({ e: 'stat', stat: STAT[m[4].toLowerCase()], n })
			s = s.slice(m[0].length)
			continue
		}
		if ((m = new RegExp(`^(?:the )?(${KWS})(?![\\w])(?: keyword)?`, 'i').exec(s))) {
			out.push({ e: 'kw', kw: m[1][0].toUpperCase() + m[1].slice(1).toLowerCase(), ...(/^lose/.test(v) ? { lose: true } : {}) })
			s = s.slice(m[0].length)
			continue
		}
		if ((m = /^the ([A-Z][\w-]+)(?:(?:,|,? and) ([A-Z][\w-]+))* traits?/.exec(s)) && /^gain/.test(v)) {
			for (const t of m[0].replace(/^the | traits?$/g, '').split(/,? and |, /)) out.push({ e: 'trait', trait: t })
			s = s.slice(m[0].length)
			continue
		}
		if (/^readies at the beginning of each combat phase/i.test(s)) {
			out.push({ e: 'text', text: 'Forced: At the beginning of the combat phase, ready ~.' })
			s = s.replace(/^readies at the beginning of each combat phase/i, '')
			continue
		}
		if ((m = /^an? \[(\w+)\] (?:resource )?icon/i.exec(s) ?? /^the \[(\w+)\] (?:sphere|resource icon)/i.exec(s))) {
			out.push({ e: 'icon', sphere: m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() })
			s = s.slice(m[0].length)
			continue
		}
		if ((m = new RegExp(`^: ?"(${KWS})\\.?"$`, 'i').exec(s)) && /^gain/.test(v)) {
			out.push({ e: 'kw', kw: m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() })
			s = ''
			continue
		}
		if ((m = /^:?,? ?["'](.+?)["']?$/.exec(s)) && /^gain/.test(v)) {
			out.push({ e: 'text', text: m[1] })
			s = ''
			continue
		}
		return null
	}
	return out.length ? out : null
}
const ACTS: [RegExp, Act][] = [
	[/^attack$/, 'attack'],
	[/^defend$/, 'defend'],
	[/^(?:commit to (?:a |the )?quests?|quest|be committed to (?:a|the) quest)$/, 'commit'],
	[/^(?:ready|be readied) (?:from|by) (?:player )?card effects$/, 'readyCard'],
	[/^(?:ready|be readied)$/, 'ready'],
	[/^(?:take damage|be damaged|be dealt damage)$/, 'damage'],
	[/^be healed(?: by (?:player )?card effects)?$/, 'heal'],
	[/^gain resources from (?:non-treasure cards|player card effects)$/, 'gain'],
	[/^be optionally engaged$/, 'optEngage'],
	[/^be engaged$/, 'engage'],
	[/^leave the staging area$/, 'leaveStaging'],
	[/^be dealt shadow cards?$/, 'shadow'],
	[/^trigger (?:effects|abilities)$/, 'trigger'],
	[/^be cancel+ed$/, 'cancel'],
	[/^be placed under the black gate$/, 'gate'],
	[/^have (?:any )?attachments$/, 'attach'],
	[/^have restricted attachments$/, 'attachRestricted'],
	[/^have player (?:card )?attachments$/, 'attachPlayer'],
	[/^have non-objective (?:player card )?attachments$/, 'attachNonObjective'],
]
export function acts(s0: string, verb: string): Eff[] | null {
	const s = s0.trim().replace(/\.$/, '')
	const out: Eff[] = []
	if (/^do/.test(verb)) {
		if (/^ready during the refresh phase$/i.test(s)) return [{ e: 'no', act: 'refresh' }]
		const m = /^exh?aust to (.+)$/i.exec(s) // ("exaust": Rider of Rohan's printing)
		if (!m) return null
		for (const p of m[1].split(/, or |, | or /)) {
			const a = /^(?:commit to (?:a|the) )?quest$/i.test(p) ? 'tireQuest' : /^defend$/i.test(p) ? 'tireDefend' : /^attack$/i.test(p) ? 'tireAttack' : null
			if (!a) return null
			out.push({ e: 'no', act: a })
		}
		return out
	}
	for (const p of s.split(/,? or |,? and cannot |,? and |, /)) {
		const q = p.trim().toLowerCase()
		const hit = ACTS.find(([re]) => re.test(q)) ?? ACTS.find(([re]) => re.test('be ' + q) || re.test('have ' + q))
		if (!hit) return null
		out.push({ e: 'no', act: hit[1] })
	}
	return out
}
const PLAYER_ACTS: [RegExp, Act][] = [
	[/^draw cards(?: (?:from|by|through) (?:player )?card effects)?$/, 'draw'],
	[/^(?:reduce|lower) (?:their|his|your) threat$/, 'lowerThreat'],
	[/^travel$/, 'travelAny'],
	[/^play allies$/, 'playAlly'],
	[/^optionally engage enemies$/, 'optEngageAny'],
	[/^play events?(?: cards)?$/, 'events'],
	[/^gain resources(?: from (?:player )?card effects)?$/, 'gain'],
]

const memo = new Map<string, Rule[] | null>()
/** One always-on sentence → rules (null = not understood). `name`: the card's own name. */
export function readConstant(sentence: string, name: string): Rule[] | null {
	const key = `${name}|${sentence}`
	const hit = memo.get(key)
	if (hit !== undefined) return hit
	// "+1 [willpower], +1 [attack] +1 [defense]" (a missing "and")
	let t = bare(sentence).replace(/~(?=[A-Z])/g, '').trim().replace(/\s+/g, ' ').replace(/(\[\w+\]) ([+-]\d+ \[\w+\])(?=\.?$)/, '$1 and $2')
	// Bilbo: the quest that deals him sees to the hero limit; there are no boons outside campaign mode
	t = t.replace(/does not count against the hero limit and /i, '').replace(/ and can trigger action and response effects on cards in the boons area/i, '')
	const nm = bare(name).trim()
	if (nm.length > 1) t = t.replace(new RegExp(`(?:\\b[Tt]he )?(?<![\\w])${esc(nm.replace(/^The /, ''))}(?![\\w])`, 'g'), '~')
	// Escort from Edoras: "While committed to a quest, ~ gets …"
	t = t.replace(/^~ gets (.+?) while committed to a side quest(\.?)$/i, '~ gets $1 while ~ is committed to a side quest$2').replace(/^while committed to (a|the) quest, ~ (.+?)\.?$/i, '~ $2 while ~ is committed to $1 quest')
	const out = read(t.replace(/(?<!["'])\.$/, ''), [])
	memo.set(key, out)
	return out
}
function read(t: string, cond: C[]): Rule[] | null {
	let m: RegExpExecArray | null
	// Lindon Navigator
	if (/^~ does not exhaust to commit to a quest, and can commit to quests while exhausted$/i.test(t)) return [{ cond, t: 'self', eff: [{ e: 'no', act: 'tireQuest' }, { e: 'no', act: 'readyToQuest' }] }]
	// The Two Watchers' enemy side, on stages 1B and 3B (that it counts as engaged: `farEngaged()` in engine.ts)
	if ((m = /^While (.+?) is in the staging area \(enemy side faceup\), it (gets \+(\d+) \[threat\] and \+(\d+) \[defense\] and )?is considered to be engaged with each player$/i.exec(t)))
		return [{ cond, t: { type: 'enemy', zone: 'staging', name: m[1] }, eff: m[2] ? [{ e: 'stat', stat: 'threat', n: { base: Number(m[3]) } }, { e: 'stat', stat: 'def', n: { base: Number(m[4]) } }] : [] }]
	// Forlong
	if ((m = /^while you control (\w+) allies that belong to (\d+) different spheres, ready ~ at the beginning of each phase$/i.exec(t)) && isTrait(m[1]))
		return [{ cond: [...cond, { x: { c: 'count', of: { o: 'spheres', f: { type: 'ally', trait: canonTrait(m[1]) ?? m[1], ctl: 'you' } }, op: '>=', n: Number(m[2]) } }], t: 'self', eff: [{ e: 'phaseReady' }] }]
	// Denethor
	if ((m = /^discard ~ if (?:his|her|its) \[willpower\] is (\d+) or less$/i.exec(t))) return [{ cond, t: 'self', eff: [{ e: 'discardAt', will: Number(m[1]) }] }]
	// Hobbit Cloak, Boromir (Tactics ally)
	if ((m = /^((?:attached hero|~) gets \+\d+ \[defense\]) while defending against (?:an attack by )?an enemy with an engagement cost higher than your threat$/i.exec(t))) return read(m[1], [...cond, { x: { c: 'state', t: /^~/.test(m[1]) ? 'self' : 'attached', s: 'defending' } }, { x: { c: 'attackerAbove' } }])
	// Bywater Shirriff
	if ((m = /^(.+?) while you are engaged with an enemy with (?:an )?engagement cost higher than your threat$/i.exec(t))) return read(m[1], [...cond, { x: { c: 'engagedAbove' } }])
	// Star Brooch
	if (/^while you are engaged with an enemy, attached hero gets \+1 \[willpower\] and cannot have its \[willpower\] reduced$/i.test(t)) {
		const when: typeof cond = [...cond, { x: { c: 'count', of: { o: 'cards', f: { type: 'enemy', zone: 'engaged', ctl: 'you' } }, op: '>=', n: 1 } }]
		const more = read('attached hero gets +1 [willpower]', when)
		return more && [...more, { cond: when, t: 'attached', eff: [{ e: 'no', act: 'lowerWill' }] }]
	}
	// Hauberk of Mail
	if ((m = /^(attached (?:hero|character|ally)) (gets \+\d+ \[\w+\]) \(and (\+\d+ hit points?) if attached character has the (sentinel|ranged) keyword\)$/i.exec(t))) {
		const base = read(`${m[1]} ${m[2]}`, cond)
		const more = read(`${m[1]} gets ${m[3]}`, [...cond, { x: { c: 'kw', t: 'attached', kw: m[4] } }])
		return base && more && [...base, ...more]
	}
	// Ranger Spear: the second bonus replaces the first
	if ((m = /^(attached character gets) \+(\d+) \[attack\] \(\+(\d+) \[attack\] instead when attacking an enemy with an attachment on it\)$/i.exec(t))) {
		const base = read(`${m[1]} +${m[2]} [attack]`, cond)
		const more = read(`${m[1]} +${Number(m[3]) - Number(m[2])} [attack]`, [...cond, { x: { c: 'state', t: 'attached', s: 'attacking' } }, { x: { c: 'foe', f: { type: 'enemy', with: { trait: '' } } } }])
		return base && more && [...base, ...more]
	}
	// Hobbit Archer
	if ((m = /^(~ gets \+\d+ \[attack\]) while attacking an enemy with (?:a higher engagement cost|an engagement cost higher) than your threat$/i.exec(t))) return read(m[1], [...cond, { x: { c: 'state', t: 'self', s: 'attacking' } }, { x: { c: 'foeAbove' } }])
	// "Attached hero gets +1 [attack] when attacking an Orc" (as a trait, or "an Orc enemy")
	if ((m = /^((?:attached (?:hero|character|ally)|~) gets \+\d+ \[attack\]) (?:when|while) attacking an? (\w+)(?: enemy)?$/i.exec(t)) && isTrait(m[2])) {
		const r = read(m[1], [...cond, { x: { c: 'state', t: /^~/.test(m[1]) ? 'self' : 'attached', s: 'attacking' } }, { x: { c: 'foe', f: { type: 'enemy', trait: m[2] } } }])
		if (r) return r
	}
	if (/^while attached(?: to .+?)?, (?:~ )?counts as an? /i.test(t)) t = t.replace(/^while attached(?: to .+?)?, /i, '')
	// "If A, or if B, …": a rule for each
	const or = /^(If .+?), or if (.+)$/i.exec(t)
	if (or && !/"/.test(t)) {
		const end = or[2].indexOf(', ')
		const a = end > 0 && read(or[1] + or[2].slice(end), cond)
		const b = a && read('If ' + or[2], cond)
		return a && b ? [...a, ...b] : null
	}
	if ((m = /^While attached, (.+)$/i.exec(t))) {
		const r = read(m[1], [...cond, { x: { c: 'zone', t: 'self', z: 'attached' } }])
		if (r) return r
	}
	if ((m = /^(.+?) while ~ is the active location$/i.exec(t))) {
		const r = read(m[1], [...cond, { x: { c: 'zone', t: 'self', z: 'active' } }])
		if (r) return r
	}
	if ((m = /^(.+?) while in the staging area$/i.exec(t))) {
		const r = read(m[1], [...cond, { x: { c: 'zone', t: 'self', z: 'staging' } }])
		if (r) return r
	}
	// Helm's Gate
	if ((m = /^(if any player is not engaged with an enemy, the first player reveals an encounter card) at the end of each staging step$/i.exec(t))) return [{ cond, t: 'self', eff: [{ e: 'text', text: `Forced: At the end of the staging step, ${m[1][0].toLowerCase()}${m[1].slice(1)}.` }] }]
	if ((m = /^(?:While|If|As long as) /i.exec(t))) {
		// the condition ends at one of the commas
		for (let i = t.indexOf(', '); i > 0; i = t.indexOf(', ', i + 2)) {
			const c = condition(t.slice(m[0].length, i))
			if (!c) continue
			const rest = /^(?:while|if|as long as) attached (hero|character|ally) /i.test(t) ? t.slice(i + 2).replace(/^(?:he|she|it)(?: also)? (?=gains?|gets?|has )/i, 'attached hero ') : t.slice(i + 2)
			const r = read(rest, [...cond, ...c]) ?? (/^[a-z]/.test(rest) ? read(rest[0].toUpperCase() + rest.slice(1), [...cond, ...c]) : null)
			if (r) return r
		}
		// "While ~ is in the staging area it gains: …"
		const g = / (?:it|he|she|is) gains/i.exec(t)
		if (g) {
			const c = condition(t.slice(m[0].length, g.index))
			if (c) return read('it gains' + t.slice(g.index + g[0].length), [...cond, ...c])
		}
		return null
	}
	if (/^(?:while attached(?: to .+?)?, )?(?:~ )?counts as an? [\w ,]+ attachment with the text:?,? ["'].+$/i.test(t)) return [{ cond: [], t: 'self', eff: [] }]
	const one = (tg: Rule['t'], eff: Eff[], more: Partial<Rule> = {}): Rule[] => [{ cond, t: tg, eff, ...more }]
	if ((m = /^X is (.+)$/.exec(t))) {
		const x = amount(m[1])
		return x && one('self', [], { x })
	}
	if ((m = /^(?:the players|players|they) (?:have )?(win|won|lose|lost) the game$/i.exec(t))) return cond.length ? one('players', [{ e: 'end', win: /^w/i.test(m[1]) }]) : null
	if (/^(?:the )?players cannot (?:advance(?: from this stage| to the next stage)?|defeat this stage|win(?: the game)?)$|^this stage cannot be (?:defeated|completed)$/i.test(t)) return one('players', [{ e: 'block' }])
	// "The players cannot defeat stage 3B (unless …)": only while they are there
	if ((m = /^(?:the )?players cannot defeat stage (\d)[AB]?$/i.exec(t))) return [{ cond: [...cond, { x: { c: 'stage', n: Number(m[1]) } }], t: 'players', eff: [{ e: 'block' }] }]
	if ((m = /^(?:the )?players cannot optionally engage (.+)$/i.exec(t))) {
		const f = target(m[1])
		if (f) return one(f, [{ e: 'no', act: 'optEngage' }])
	}
	if (/^~ and shadow cards dealt to ~ are immune to player card effects$/i.test(t)) return one('self', [{ e: 'kw', kw: 'Immune to player card effects' }])
	if (/^any time (?:the )?players would place (?:any )?progress(?: tokens?)? on (?:this quest|this stage|~), discard an equal number of cards from the encounter deck instead$/i.test(t)) return one('self', [{ e: 'mill' }])
	if ((m = /^(?:the )?players cannot play attachment(?: card)?s on (.+)$/i.exec(t))) {
		const f = target(m[1]) ?? filter('a ' + m[1].replace(/enemies/i, 'enemy').replace(/s$/, ''))
		return f && one(f, [{ e: 'no', act: 'attachPlayer' }])
	}
	if ((m = /^(?:the )?(?:players|characters) cannot attack (.+)$/i.exec(t))) {
		const f = target(m[1]) ?? filter('a ' + m[1].replace(/enemies/i, 'enemy'))
		return f && one(f, [{ e: 'no', act: 'beAttacked' }])
	}
	if ((m = /^(.+?) can only be attacked by (?:one|1) character at a time$/i.exec(t))) {
		const f = target(m[1]) ?? filter('a ' + m[1].replace(/enemies/i, 'enemy'))
		return f && one(f, [{ e: 'no', act: 'gang' }])
	}
	if (/^cannot leave the staging area(?: \(except by quest effects?\)(?: but is considered to be engaged with the first player)?| but is considered to be engaged with each player)$/i.test(t)) return one('self', [{ e: 'no', act: 'leaveStaging' }])
	if ((m = /^While attached, (.+)$/i.exec(t))) {
		const r = read(m[1], [...cond, { x: { c: 'zone', t: 'self', z: 'attached' } }])
		if (r) return r
	}
	// "Smaug the Magnificent cannot take damage unless A Bare Patch is attached to him."
	if ((m = /^(.+?) cannot take damage unless (.+?) is attached to (?:him|her|it)$/i.exec(t))) {
		const tg = target(m[1])
		if (tg && isCardName(m[2])) return [{ cond: [...cond, { x: { c: 'holds', t: tg, name: m[2] }, not: true }], t: tg, eff: [{ e: 'no', act: 'damage' }] }]
	}
	if (/^unconscious characters cannot quest, attack, defend, collect resources, trigger abilities, be poisoned, or ready\b/i.test(t)) return one({ type: 'character', ko: true }, (['commit', 'attack', 'defend', 'ready', 'trigger'] as const).map((act) => ({ e: 'no', act })))
	// "~ gets +3 [attack] while engaged with a player who controls at least 1 poisoned character"
	if ((m = /^(.+?) while (engaged with a player who controls at least (\d+) (.+?))$/i.exec(t))) {
		const f = filter(`a ${m[4].replace(/characters$/, 'character')} you control`)
		const r = f && read(m[1], [...cond, { x: { c: 'zone', t: 'self', z: 'engaged' } }, { x: { c: 'count', of: { o: 'cards', f }, op: '>=', n: Number(m[3]) } }])
		if (r) return r
	}
	if ((m = /^the (.+?) cards? gains? (surge|doomed \d+)$/i.exec(t)) && isCardName(m[1])) return one({ type: 'card', name: m[1] }, [{ e: 'kw', kw: m[2][0].toUpperCase() + m[2].slice(1) }])
	if ((m = /^(?:each player|players) cannot commit more than (\d+) characters to (?:the|a) quest$/i.exec(t))) return one('players', [{ e: 'commitMax', n: Number(m[1]) }])
	if ((m = /^reveal (\d+) additional encounter cards? per player during the staging step$/i.exec(t))) return one('players', [{ e: 'extra', what: 'reveal', n: Number(m[1]), per: true }])
	if ((m = /^no more than (\d+) progress(?: tokens?)? can be placed on attached location (?:each|per) round$/i.exec(t))) return one('attached', [{ e: 'cap', n: { base: Number(m[1]) } }])
	if ((m = /^no more than (\d+(?:\[pp\]| per player)?) progress(?: tokens?)? can be placed (?:on (?:this stage|this quest(?: stage| card)?|~|(the current quest))|here) (?:each|per|this) round$/i.exec(t))) {
		const n = amount(m[1])
		return n && one(m[2] ? 'quest' : 'self', [{ e: 'cap', n }])
	}
	if (/^(?:immediately )?advance to the next (?:quest )?stage$/i.test(t)) return cond.length ? one('players', [{ e: 'advance' }]) : null
	// what your opponents on the table can't do
	if (/^(?:during the travel phase, )?the players must travel to a location, if able$/i.test(t)) return one('players', [{ e: 'mustTravel' }])
	if (/^the first player gains control of (?:~|it|him|her)$/i.test(t)) return one('self', [{ e: 'control' }])
	if (/^progress cannot be placed on this (?:stage|quest)$/i.test(t)) return one('self', [{ e: 'no', act: 'progress' }])
	// "Shelob cannot leave the staging area and Smeagol cannot attack or defend"
	if ((m = /^(.+? cannot .+?) and ([A-Z]\S+ cannot .+)$/.exec(t))) {
		const a = read(m[1], cond)
		const b = a && read(m[2], cond)
		if (a && b) return [...a, ...b]
	}
	// The Crack of Doom
	if (/^allies cannot enter play and 'when revealed' effects cannot be cancel+ed$/i.test(t)) return one('players', [{ e: 'no', act: 'enterAlly' }, { e: 'no', act: 'cancelWr' }])
	// Wall of Morannon
	if (/^each enemy and location in the staging area is immune to player card effects$/i.test(t)) return (['enemy', 'location'] as const).flatMap((type) => one({ type, zone: 'staging' }, [{ e: 'kw', kw: 'Immune to player card effects' }]))
	if (/^~ engages the first player$/i.test(t)) return one('self', [{ e: 'engageFirst' }])
	if (/^(?:'when revealed'|shadow|encounter card) effects cannot be cancel+ed$/i.test(t)) return one('players', [{ e: 'no', act: 'cancel' }])
	if ((m = /^(?:the )?players cannot travel (?:here|to ~)$/i.exec(t))) return one('self', [{ e: 'no', act: 'travel' }])
	if ((m = /^(?:the )?players cannot travel to (.+)$/i.exec(t)) && isCardName(m[1])) return one({ type: 'card', name: m[1].replace(/^the /i, '') }, [{ e: 'no', act: 'travel' }])
	// The Cross-roads
	if ((m = /^the players cannot travel here unless there are no facedown cards under ~ and at least (\d+) progress tokens on stage 1B$/i.exec(t)))
		return [
			{ cond: [...cond, { x: { c: 'count', of: { o: 'under' }, op: '>=', n: 1 } }], t: 'self', eff: [{ e: 'no', act: 'travel' }] },
			{ cond: [...cond, { x: { c: 'count', of: { o: 'questProgress' }, op: '<=', n: Number(m[1]) - 1 } }], t: 'self', eff: [{ e: 'no', act: 'travel' }] },
		]
	// Oliphaunt
	// The Battle of the Pelennor Fields
	if ((m = /^~ has (\d+) hit points plus (\d+) for each player$/i.exec(t))) return one('self', [{ e: 'stat', stat: 'hp', n: { base: Number(m[1]), per: Number(m[2]) } }])
	if (/^damage from undefended attacks against you may be assigned to ~$/i.test(t)) return one('self', [{ e: 'soak' }])
	// Messenger Raven ("of" is the card's own typo)
	if (/^(?:~ )?cannot attack or defend$/i.test(t)) return one('self', [{ e: 'no', act: 'attack' }, { e: 'no', act: 'defend' }])
	if (/^cannot attack, defend, o[rf] have attachments$/i.test(t)) return one('self', [{ e: 'no', act: 'attack' }, { e: 'no', act: 'defend' }, { e: 'no', act: 'attach' }])
	if (/^cannot have attachments or be attacked by more than 1 character at a time$/i.test(t)) return one('self', [{ e: 'no', act: 'attach' }, { e: 'no', act: 'gang' }])
	if ((m = /^the players cannot travel to ([A-Z]\w+) locations$/i.exec(t)) && isTrait(m[1])) return one({ type: 'location', trait: canonTrait(m[1]) ?? m[1] }, [{ e: 'no', act: 'travel' }])
	if (/^progress cannot be placed on locations in the staging area$/i.test(t)) return one({ type: 'location', zone: 'staging' }, [{ e: 'no', act: 'progress' }])
	if ((m = /^(?:the )?(.+?) and encounter cards dealt to (?:the )?\1 are immune to player card effects$/i.exec(t)) && isCardName(m[1])) return one({ type: 'card', name: m[1] }, [{ e: 'kw', kw: 'Immune to player card effects' }])
	if ((m = /^attached hero gets \+1 \[(attack|willpower)\] while (attacking|committed to the quest) with another (\w+) character$/i.exec(t)) && isTrait(m[3])) {
		// (he has the trait himself)
		const fights = /^att/i.test(m[2])
		const of: Count = fights ? { o: 'attacking', trait: m[3] } : { o: 'cards', f: { type: 'character', trait: m[3], committed: true } }
		return [{ cond: [...cond, { x: { c: 'state', t: 'attached', s: fights ? 'attacking' : 'questing' } }, { x: { c: 'count', of, op: '>=', n: 2 } }], t: 'attached', eff: [{ e: 'stat', stat: fights ? 'atk' : 'will', n: { base: 1 } }] }]
	}
	if ((m = /^cannot (?:(have attachments) or )?take more than (\d+) damage each round$/i.exec(t))) return one('self', [...(m[1] ? [{ e: 'no', act: 'attach' } as Eff] : []), { e: 'hurtCap', n: Number(m[2]) }])
	// Port of Pelargir
	if ((m = /^no more than (\d+) damage can be healed from each character (?:each|per) round$/i.exec(t))) return one({ type: 'character' }, [{ e: 'healCap', n: Number(m[1]) }])
	// Rouse the Ents (phaseBody('staging') reveals nothing)
	if (/^do not commit characters to the quest or reveal encounter cards during the quest phase$/i.test(t)) return one({ type: 'character' }, [{ e: 'no', act: 'commit' }])
	if ((m = /^enters play exhausted$/i.exec(t)) || (m = /^~ enters play exhausted$/i.exec(t))) return one('self', [{ e: 'start', exhausted: true }])
	if ((m = /^~ enters play with (\d+) (resource|damage)(?: tokens?)? (?:on (?:it|him|her)|in (?:his|her) resource pool)$/i.exec(t))) return one('self', [{ e: 'start', ...(m[2] === 'damage' ? { damage: Number(m[1]) } : { res: Number(m[1]) }) }])
	if ((m = /^(?:(you|the first player|each player) )?draws? (\d+) additional cards? (?:during|in|at the beginning of) the resource phase$/i.exec(t))) return one(/first/i.test(m[1] ?? '') ? 'first' : /each/i.test(m[1] ?? '') ? 'players' : 'you', [{ e: 'extra', what: 'draw', n: Number(m[2]) }])
	if ((m = /^(?:the first player )?reveals? (\d+) additional (?:encounter )?cards?(?: from the encounter deck)?(?: and adds? it to the staging area)? during the (?:staging step|quest phase)(?: each round)?$/i.exec(t))) return one('players', [{ e: 'extra', what: 'reveal', n: Number(m[1]) }])
	if ((m = /^(.+?) collects (\d+|an) additional resources? (?:during|in|each) (?:the )?resource phase$/i.exec(t)) || (m = /^add (\d+) additional resource to (.+?)'s (?:resource )?pool when you collect resources during the resource phase$/i.exec(t))) {
		const [who, n] = /^add/i.test(t) ? [m[2], m[1]] : [m[1], m[2]]
		const tg = target(who)
		return tg && one(tg, [{ e: 'extra', what: 'resource', n: num(n) }])
	}
	// Bombur
	if ((m = /^when counting the number of (\w+) characters you control, ~ counts as two$/i.exec(t))) return one('self', [{ e: 'twice', trait: m[1] }])
	// Théoden
	if ((m = /^each \[(\w+)\] hero with a printed \[\1\] resource icon gets \+(\d+) \[willpower\]$/i.exec(t))) return one(filter(`a [${m[1]}] hero`)!, [{ e: 'stat', stat: 'will', n: { base: Number(m[2]) } }])
	// costs
	if ((m = /^(?:reduce|lower) the cost (?:to play|of) (~|this card) by (\d+)(?: for each (.+?))?(?: if (.+))?$/i.exec(t))) {
		const of = m[3] ? count(m[3].replace(/ with a printed \[(\w+)\] resource icon$/, '').replace(/^hero you control$/, (x) => (/printed \[(\w+)\]/.test(t) ? `[${/printed \[(\w+)\]/.exec(t)![1]}] hero you control` : x))) : undefined
		const c = m[4] ? condition(m[4]) : []
		if (of === null || !c) return null
		const k = -Number(m[2])
		return [{ cond: [...cond, ...c], t: 'self', eff: [{ e: 'cost', n: of ? { base: 0, mul: k, of } : { base: k } }] }]
	}
	if ((m = /^(?:reduce|lower) the cost (?:of|to play) (the first|each) (.+?) (?:you play|played by the players)(?: from your hand)?(?: each round)? by (\d+)(?: \(to a minimum of 0\))?$/i.exec(t)) || (m = /^increase the cost (?:of|to play) (the first|each) (.+?) by (\d+)$/i.exec(t)) || (m = /^the cost to play (the first|each) (.+?) is increased by (\d+)$/i.exec(t))) {
		const f = /^player card$/i.test(m[2]) ? ({ type: 'card' } as Filter) : filter('a ' + m[2])
		if (!f) return null
		const k = Number(m[3]) * (/^(reduce|lower)/i.test(t) ? -1 : 1)
		return one(f, [{ e: 'cost', n: { base: k }, ...(/first/i.test(m[1]) ? { first: true } : {}) }])
	}
	// progress and threat
	if ((m = /^progress(?: tokens?)? cannot be placed (?:on (.+?)|(here))( while .+| unless .+)?$/i.exec(t))) {
		const tg = m[2] ? 'self' : target(m[1]) ?? filter('each ' + m[1].replace(/^(other )?/, '$1'))
		if (!tg) return null
		let c: C[] = []
		if (m[3]) {
			const k = condition(m[3].replace(/^ (while|unless) /, ''))
			if (!k || (/unless/.test(m[3]) && k.length > 1)) return null
			c = /unless/.test(m[3]) ? k.map((x) => ({ ...x, not: !x.not })) : k
		}
		return [{ cond: [...cond, ...c], t: tg, eff: [{ e: 'no', act: 'progress' }] }]
	}
	if (/^(?:each player's|your) threat cannot be reduced$/i.test(t)) return one(/^your/i.test(t) ? 'you' : 'players', [{ e: 'no', act: 'lowerThreat' }])
	if (/^no attachments can be played on ~$/i.test(t)) return one('self', [{ e: 'no', act: 'attachPlayer' }])
	if (/^players cannot declare defenders against ~$/i.test(t)) return null
	if ((m = /^(players|the players|each player|you|the engaged player|that player|the first player)(?:, as a group,)? cannot (.+)$/i.exec(t))) {
		const who = /^(you|the engaged|that)/i.test(m[1]) ? 'you' : /first/i.test(m[1]) ? 'first' : 'players'
		const eff: Eff[] = []
		for (const p of m[2].split(/ or (?!more)/)) {
			const a = PLAYER_ACTS.find(([re]) => re.test(p.toLowerCase()))
			if (!a) {
				// "players cannot travel to ~ unless …"
				const w = /^(.+?) (while|if|unless) (.+)$/i.exec(t)
				const c = w && condition(w[3])
				return c && (w![2] !== 'unless' || c.length === 1) ? read(w![1], [...cond, ...(w![2] === 'unless' ? c.map((x) => ({ ...x, not: !x.not })) : c)]) : null
			}
			eff.push({ e: 'no', act: a[1] })
		}
		return one(who, eff)
	}
	if ((m = /^players do not make engagement checks against (attached enemy)$/i.exec(t))) return one('attached', [{ e: 'no', act: 'check' }])
	if (/^(?:enemies|players) do not make engagement checks$|^no engagement checks are made$/i.test(t)) return one({ type: 'enemy' }, [{ e: 'no', act: 'check' }])
	if (/^cannot /i.test(t)) t = '~ ' + t[0].toLowerCase() + t.slice(1)
	// "(+2 [attack] instead if X)"
	if ((m = /^(.+?) \((\+.+?)(?: instead)? if (.+?)\.?\)\.?$/i.exec(t))) {
		const c = condition(m[3])
		const a = read(m[1], cond)
		const v = /^(.+?) (gets?|gains?) /i.exec(m[1])
		const b = v && read(`${v[1]} gets ${m[2]}`, [])
		if (!c || c.length !== 1 || !a || !b) return null
		return [...a.map((r) => ({ ...r, cond: [...r.cond, { ...c[0], not: !c[0].not }] })), ...b.map((r) => ({ ...r, cond: [...cond, ...c] }))]
	}
	// a condition at the end: "… while your threat is 40 or higher"
	if ((m = /^((?:(?!["']).)+?) (while|if|unless) (.+)$/i.exec(t)) && !/^(while|if)/i.test(t)) {
		const c = condition(m[3])
		if (c && (m[2] !== 'unless' || c.length === 1)) {
			const r = read(m[1], [...cond, ...(m[2] === 'unless' ? c.map((x) => ({ ...x, not: !x.not })) : c)])
			if (r) return r
		}
		return null
	}
	if (/^immune to player card effects$/i.test(t)) return one('self', [{ e: 'kw', kw: 'Immune to player card effects' }])
	// WHO gets / gains / cannot WHAT
	const re = / (gets?|gains?|loses?|cannot|does not|do not|is|are|has|have)(?: also)?(?::|,)? /gi
	while ((m = re.exec(t))) {
		const who = t.slice(0, m.index)
		const verb = m[1].toLowerCase()
		const rest = t.slice(m.index + m[0].length)
		if (/^(is|are)$/.test(verb) && !/^immune/i.test(rest)) continue
		if (/^(has|have)$/.test(verb) && !/^([+-]|a \[|ranged|sentinel)/.test(rest)) continue
		const tg = target(who.replace(/ also$/, ''))
		// "The objective cards Troll Key and Troll Purse gain surge"
		const two = /^(?:the (?:objective|enemy|location|encounter) cards )?(.+?) and (.+)$/i.exec(who)
		if (!tg && two) {
			const ts = [target(two[1]), target(two[2])]
			const eff = ts[0] && ts[1] && effects(rest, verb)
			if (eff) return ts.flatMap((x) => one(x!, eff))
		}
		if (!tg) continue
		const eff = effects(rest, verb)
		if (eff) return one(tg, eff)
	}
	return null
}

/** Who an attachment goes on ("Attach to a [lore] or Noldor hero", "Attach to Elrond"): any of these filters. null = not understood. */
export interface Place {
	f?: Filter
	quest?: boolean
	/** "a quest card in play": side quests in the staging area too. */
	side?: boolean
	active?: boolean
	/** Holder of this attachment ("the hero with The One Ring"). */
	holds?: string
}
const placeMemo = new Map<string, Place[] | null>()
export function readAttach(sentence: string): Place[] | null {
	const hit = placeMemo.get(sentence)
	if (hit !== undefined) return hit
	const out = places(bare(sentence).trim().replace(/\.$/, ''))
	placeMemo.set(sentence, out)
	return out
}
function places(t: string): Place[] | null {
	const m = /^Attach(?: ~)? (?:to )?(.+)$/i.exec(t)
	if (!m) return null
	const s = m[1].replace(/, or to (?=[A-Z])/, ', or ').replace(/with the (?:printed )?(ranged|sentinel) keyword/i, 'with $1').replace(/\bhero hero\b/, 'hero').replace(/\bHaradrim\b/, 'Harad').replace(/\bNolder\b/, 'Noldor')
	if (/^a quest card in play$/i.test(s)) return [{ quest: true, side: true }]
	if (/^a quest(?: card)?(?: in play)?$|^the (?:main|current) quest$/i.test(s)) return [{ quest: true }]
	if (/^(?:the|an) active location$/i.test(s)) return [{ active: true }]
	if (/^the ring-bearer$/i.test(s)) return [{ holds: 'The One Ring' }]
	const h = /^the hero with (.+)$/i.exec(s)
	if (h) return isCardName(h[1]) ? [{ holds: h[1] }] : null
	// Hobbit Pipe, as some data has it: the noun is missing
	const whole = filterOf(/^a Hobbit$/i.test(s) ? 'a Hobbit character' : s, { name: '', players: 1 })
	if (whole && !/ or /.test(s)) return [{ f: whole }]
	// "a [spirit] or Noldor hero", "Tom Bombadil or a Hobbit character"
	const noun = /\b(hero|character|ally|enemy|location)\b(.*)$/i.exec(s)
	const out: Place[] = []
	for (const p of s.split(/,? or |, /)) {
		const q = p.trim().replace(/^the /, '')
		if (/^[A-Z]/.test(q) && isCardName(q)) {
			out.push({ f: { type: 'character', name: q } })
			continue
		}
		const full = /\b(hero|character|ally|enemy|location)\b/i.test(q) ? q : `${q} ${noun?.[0].split(',')[0] ?? ''}`
		// Armored Destrier: "[leadership] or sentinel hero"
		const f = filterOf(full.replace(/^(?:an? )?sentinel (hero|character)$/i, 'a $1 with sentinel'), { name: '', players: 1 })
		if (!f || !noun) return null
		out.push({ f })
	}
	return out.length ? out : null
}
/** "Play only if you control a Noldor hero", "… no other copies of X have been played this round". */
export type PlayIf = { has: Filter[] } | { onceRound: true } | { icon: string } | { when: 'quest' | 'planning' | 'combat' | 'encounter' } | { staging: 'before' | 'after' }
const playMemo = new Map<string, PlayIf | null>()
export function readPlayIf(sentence: string): PlayIf | null {
	const hit = playMemo.get(sentence)
	if (hit !== undefined) return hit
	const t = bare(sentence).trim().replace(/\.$/, '')
	let out: PlayIf | null = null
	let m: RegExpExecArray | null
	if (/^play only if each hero you control has (?:a|the) printed \[(leadership|tactics|spirit|lore)\] resource icon$/i.test(t)) out = { icon: /tactics/i.test(t) ? 'Tactics' : /spirit/i.test(t) ? 'Spirit' : /lore/i.test(t) ? 'Lore' : 'Leadership' }
	else if (/^play only if (?:no other cop(?:y|ies) of .+ ha(?:s|ve) been played|you have not played a copy of .+) this round$|^you can only play 1 .+ each round$/i.test(t)) out = { onceRound: true }
	else if ((m = /^play only (?:during|in) the (quest|planning|combat|encounter) phase$/i.exec(t))) out = { when: m[1].toLowerCase() as 'quest' }
	else if ((m = /^play only (before|after) (?:the )?staging step$/i.exec(t))) out = { staging: m[1].toLowerCase() as 'before' | 'after' }
	else if ((m = /^play only if you control (.+)$/i.exec(t))) {
		const fs = m[1].split(/ and (?=another|an? )/).map((x) => {
			const w = /^(.*?)(?: with the (?:printed )?([A-Z][\w-]+) trait)?$/.exec(x)!
			const f = filterOf(w[1].replace(/^another |^at least (?:1|one) /, 'a '), { name: '', players: 1 })
			return f && { ...f, ...(w[2] ? { trait: w[2] } : {}), ctl: 'you' as const }
		})
		if (fs.every(Boolean)) out = { has: fs as Filter[] }
	}
	playMemo.set(sentence, out)
	return out
}
