// The rules of the Lord of the Rings LCG (one scenario), as a pure state machine:
// `newGame(setup)` and `apply(state, intent)`. Prompts wait in `g.queue`; card effects run as jobs
// in `g.jobs` (`runJobs`), stopping only when a player has to decide something.
import { cardPool } from '../data/builder'
import { focus, GONE, hide, leftOf, moveToArea, show } from './split'
import { card, CARDS, DECKS, n, sideOf, type PlayerDeck, type Side, type Stat } from '../data/data'
import { filterOf, parseEffect, type Amt, type Attr, type Filter, type Fixed, type Ref, type Step, type Who, type Breaking } from './dsl'
import { readCost } from './costs'
import { condition, readAttach, readConstant, readPlayIf, type Amount, type C, type StatKey, type Tally } from './constants'
import * as R from './rules'
import { shuffle, pick } from './rng'
import { triggersOf, trigMatches, type Ev, type Look, type TimeOf } from './triggers'
import { abilities, keywordsIn, plain, riddleOf, sentences, type Ability } from './text'
import type { Game, Inst, Intent, Job, ManualOp, Phase, Player, Prompt, SysJob, Zone } from './types'

export interface GameSetup {
	seed: number
	scenario: string
	mode: 'easy' | 'normal' | 'nightmare'
	players: { name: string; deck: PlayerDeck }[]
}

// ───────────────────────────── card facts ─────────────────────────────

export const sideDef = (g: Game, uid: number): Side => sideOf(g.inst[uid].id, g.inst[uid].side)
export const nameOf = (g: Game, uid: number) => sideDef(g, uid)?.name ?? '?'
export const typeOf = (g: Game, uid: number): string => (g.inst[uid]?.evil ? 'Enemy' : g.inst[uid]?.mount ? 'Attachment' : risen(g, uid) ? 'Hero' : printedType(g, uid))
/** Prince Imrahil (ally): a hero while there is a hero in his controller's discard pile. */
function risen(g: Game, uid: number): boolean {
	const i = g.inst[uid]
	if (i?.zone !== 'play' || i.ctl == null || !/^Prince Imrahil$/.test(sideDef(g, uid)?.name ?? '')) return false
	return /loses the ally card type and gains the hero card type/i.test(sideDef(g, uid).text ?? '') && g.players[i.ctl].discard.some((id) => card(id).type === 'Hero')
}
const printedType = (g: Game, uid: number) => sideDef(g, uid)?.type ?? ''
export const traitsOf = (g: Game, uid: number) => [
	...(sideDef(g, uid)?.traits ?? '')
		.split('.')
		.map((s) => s.trim())
		.filter(Boolean),
	...R.traitGains(g, uid),
	...(g.inst[uid]?.mount ? ['Mount'] : []),
	// Mutual Accord
	...(g.accord && g.accord === phaseKey(g) ? accordTraits(sideDef(g, uid)?.traits ?? '') : []),
]
const accordTraits = (t: string) => [...(/\bGondor\b/.test(t) ? ['Rohan'] : []), ...(/\bRohan\b/.test(t) ? ['Gondor'] : [])]
export const isCharacterType = (t: string) => t === 'Hero' || t === 'Ally' || t === 'Objective Ally' || t === 'Objective Hero'
export const isEnemyType = (t: string) => t === 'Enemy' || t === 'Ship Enemy'
export const isHero = (g: Game, uid: number) => /Hero/.test(typeOf(g, uid))
export const isCharacter = (g: Game, uid: number) => !!g.inst[uid] && g.inst[uid].zone === 'play' && isCharacterType(typeOf(g, uid))
export const isEnemy = (g: Game, uid: number) => !!g.inst[uid] && isEnemyType(typeOf(g, uid)) && (g.inst[uid].zone === 'staging' || g.inst[uid].zone === 'engaged')
export const isLocation = (g: Game, uid: number) => !!g.inst[uid] && typeOf(g, uid) === 'Location' && (g.inst[uid].zone === 'staging' || g.inst[uid].zone === 'active')
export const isSideQuest = (g: Game, uid: number) => typeOf(g, uid) === 'Side Quest' && g.inst[uid].zone === 'staging'
/** Another stage of the main quest that's in play at the same time (The Battle of Five Armies, the riddle area). */
export const isExtraStage = (g: Game, uid: number) => typeOf(g, uid) === 'Quest' && g.inst[uid].zone === 'staging'
const extraStages = (g: Game) => Object.values(g.inst).filter((i) => isExtraStage(g, i.uid))
/** Only riddles put progress on it. */
const riddleStage = (g: Game, uid: number) => isExtraStage(g, uid) && /except by answering riddles/i.test(plain(sideDef(g, uid).text))
export const attachments = (g: Game, uid: number) => Object.values(g.inst).filter((i) => i.attachedTo === uid)

const PER_RESTRICTED = /gets? \+1 \[attack\] for each attachment (?:it|he|she) has with the restricted keyword/i
const ATTACH_MOD = /attached (hero|character|ally|enemy|location)(?: \([^)]*\))? gets ([+-−]\d+) \[(willpower|attack|defense|threat)\](?:,? (?:and )?([+-−]\d+) \[(willpower|attack|defense|threat)\])?(?:,? (?:and )?([+-−]\d+) \[(willpower|attack|defense|threat)\])?(?: and ([+-−]\d+) hit points?)?/i
const HP_MOD = /attached (?:hero|character|ally|enemy)(?: \([^)]*\))? gets ([+-−]\d+) hit points?/i
const STATN: Record<string, Stat> = { willpower: 'will', attack: 'atk', defense: 'def', threat: 'threat' }
const sgn = (s: string) => Number(s.replace('−', '-'))

/** A card's current value for a stat: printed + attachments + temporary changes. */
export function stat(g: Game, uid: number, s: StatKey): number {
	const i = g.inst[uid]
	if (!i) return 0
	// "reduce its [willpower] to 0 until the end of the round"
	const held = s === 'will' && R.forbidden(g, 'lowerWill', uid)
	const fixed = held ? undefined : i.mods.filter((m) => m.stat === s && m.set != null).pop()
	if (fixed) return fixed.set!
	if (s === 'eng' && g.freeEngage && isEnemy(g, uid)) return 0
	if (s === 'threat' && g.tracked?.uids.includes(uid)) return 0
	// Against the Shadow
	if (s === 'def' && g.willDef === phaseKey(g) && isCharacter(g, uid) && hasIcon(g, uid, 'Spirit')) return stat(g, uid, 'will')
	// Fallen into Evil: the hero's threat is its willpower, its engagement cost its threat cost
	if (i.evil && (s === 'threat' || s === 'eng')) return s === 'threat' ? stat(g, uid, 'will') : n(sideDef(g, uid).cost)
	const d = sideDef(g, uid)
	const own = s === 'threat' && /Hero/.test(d.type) ? undefined : (d as unknown as Record<string, number | string | undefined>)[s]
	let v = own === 'X' ? R.xOf(g, uid) : n(own)
	// Lords of the Eldar
	if ((s === 'will' || s === 'atk' || s === 'def') && g.lords?.round === g.round && isCharacter(g, uid) && traitsOf(g, uid).some((t) => bareName(t) === 'noldor')) v += g.lords.n
	for (const a of attachments(g, uid)) {
		if (R.isBlank(g, a)) continue
		// wordings constants.ts can't read whole: at least the numbers
		const t = sentences(plain(card(a.id).text))
			.filter((x) => /^attached/i.test(x) && !readConstant(x, card(a.id).name) && !PER_RESTRICTED.test(x) && !/for each resource token on another copy of/i.test(x))
			.join(' ')
		if (!t) continue
		const m = ATTACH_MOD.exec(t)
		if (m) {
			for (const [sv, st] of [
				[m[2], m[3]],
				[m[4], m[5]],
				[m[6], m[7]],
			])
				if (sv && st && STATN[st.toLowerCase()] === s && !(held && sgn(sv) < 0)) v += sgn(sv)
			if (m[8] && s === 'hp') v += sgn(m[8])
		}
		const h = HP_MOD.exec(t)
		if (h && s === 'hp' && !(m && m[8])) v += sgn(h[1])
	}
	// Rivendell Bow: with the printed ranged keyword, during a ranged attack
	if (s === 'atk' && i.ctl != null && g.fight?.defender != null && g.inst[g.fight.defender] && g.fight.attackers.includes(uid) && !facing(g, g.fight.defender, i.ctl) && printedKw(d).includes('Ranged'))
		v += attachments(g, uid).filter((a) => !R.isBlank(g, a) && /If attached character has the printed ranged keyword, it gets \+1 \[attack\] during a ranged attack/i.test(plain(card(a.id).text))).length
	for (const m of i.mods) if (m.stat === s && (m.vs == null || g.fight?.defender === m.vs) && (m.over == null || outranked(g, uid, m.over)) && !(held && (m.n < 0 || m.set != null))) v += m.n
	// Fair and Perilous
	if (s === 'atk' && i.mods.some((m) => m.addWill)) v += i.mods.filter((m) => m.addWill).length * stat(g, uid, 'will')
	// Bow of the Galadhrim: "+2 [attack] instead if attacking an enemy not engaged with you"
	if (s === 'atk' && i.ctl != null && g.fight?.defender != null && g.inst[g.fight.defender] && g.fight.attackers.includes(uid) && !facing(g, g.fight.defender, i.ctl))
		v += attachments(g, uid).filter((a) => !R.isBlank(g, a) && /\(\+2 \[attack\] instead if attacking an enemy not engaged with you/i.test(plain(card(a.id).text))).length
	// Dagger of Westernesse: "+2 [attack] instead if attacking an enemy with an engagement cost higher than your threat"
	if (s === 'atk' && i.ctl != null && g.fight?.defender != null && g.inst[g.fight.defender] && g.fight.attackers.includes(uid) && stat(g, g.fight.defender, 'eng') > g.players[i.ctl].threat)
		v += attachments(g, uid).filter((a) => !R.isBlank(g, a) && /\(\+2 \[attack\] instead if attacking an enemy with an engagement cost higher than your threat/i.test(plain(card(a.id).text))).length
	// Keeping Count: +1 for each token another copy has over this one
	if (s === 'atk')
		for (const a of attachments(g, uid))
			if (!R.isBlank(g, a) && /for each resource token on another copy of Keeping Count/i.test(plain(card(a.id).text)))
				v += Math.max(0, ...Object.values(g.inst).filter((o) => o.uid !== a.uid && o.zone === 'attached' && card(o.id).name === card(a.id).name).map((o) => o.res - a.res))
	// War Axe: one for each restricted attachment
	if (s === 'atk')
		for (const a of attachments(g, uid))
			if (!R.isBlank(g, a) && PER_RESTRICTED.test(plain(card(a.id).text))) v += attachments(g, uid).reduce((t, x) => t + slots(g, x.id, uid), 0)
	// Spear of the Mark: "+2 [attack] instead if attacking an enemy in the staging area"
	if (s === 'atk' && g.fight?.defender != null && g.inst[g.fight.defender]?.zone === 'staging' && g.fight.attackers.includes(uid))
		v += attachments(g, uid).filter((a) => !R.isBlank(g, a) && /\(\+2 \[attack\] instead if attacking an enemy in the staging area/i.test(plain(card(a.id).text))).length
	// Rossiel: a Trait shared with a location / the attacking enemy shared with an enemy in the victory display
	if ((s === 'will' || s === 'def') && !R.isBlank(g, i)) {
		const m = /If the (active location|attacking enemy) shares a Trait with an? (location|enemy) in the victory display, .+? gets \+(\d+) \[(willpower|defense)\]/gi
		for (const [, who, type, k, what] of plain(d.text).matchAll(m)) {
			if ((what === 'defense') !== (s === 'def')) continue
			const them = who === 'active location' ? actives(g) : g.fight?.defender === uid ? g.fight.attackers : []
			const mine = them.flatMap((u) => traitsOf(g, u)).map(bareName)
			if (g.victory.some((id) => card(id).type.toLowerCase() === type.toLowerCase() && (card(id).traits ?? '').split('.').some((t) => t.trim() && mine.includes(bareName(t.trim()))))) v += Number(k)
		}
	}
	// Eagles of the Misty Mountains
	const under = g.inst[uid].facedown?.length
	if (under && (s === 'atk' || s === 'def') && /gets \+1 \[attack\] and \+1 \[defense\] for each facedown attachment it has/i.test(plain(sideDef(g, uid).text)) && !R.isBlank(g, g.inst[uid])) v += under
	// Glorfindel (Tactics): "+2 [attack] while attacking alone" / "while attacking a unique enemy"
	if (s === 'atk' && g.fight?.attackers.includes(uid) && !R.isBlank(g, i)) {
		for (const m of plain(d.text).matchAll(/gets \+(\d+) \[attack\] while attacking (alone|a unique enemy)\./gi))
			if (m[2] === 'alone' ? g.fight.attackers.length === 1 : g.fight.defender != null && g.inst[g.fight.defender] && card(g.inst[g.fight.defender].id).unique) v += Number(m[1])
	}
	// Uruk-hai Tracker: "+2 [attack] against characters with 2 or fewer printed hit points"
	if (s === 'atk' && g.fight?.defender != null && g.inst[g.fight.defender] && g.fight.attackers.includes(uid)) {
		const m = /gets \+(\d+) \[attack\] against characters with (\d+) or fewer printed hit points/i.exec(plain(d.text))
		if (m && n(sideDef(g, g.fight.defender).hp) <= Number(m[2])) v += Number(m[1])
	}
	v += R.statBonus(g, uid, s)
	if (s === 'threat' && isLocation(g, uid)) {
		// "gets -2 [threat] for each card stacked under it"
		const st = /gets -(\d+) \[threat\] for each card stacked under it/i.exec(plain(d.text))
		if (st) v -= Number(st[1]) * stacked(g)
		// Secret Entrance: "The Lonely Mountain's [threat] is reduced by half (round up)."
		const half = g.active != null && /^While .+? is the active location, (.+?)'s \[threat\] is reduced by half \(round up\)/i.exec(plain(sideDef(g, g.active).text))
		if (half && bareName(half[1]) === bareName(nameOf(g, uid))) v -= Math.ceil(Math.max(0, v) / 2)
	}
	return Math.max(0, v)
}
/** Cards stacked under The Lonely Mountain: the Erebor treasures not yet burgled. */
export const stacked = (g: Game) => Object.values(g.piles).reduce((t, p) => t + p.filter((id) => card(id).type === 'Treasure').length, 0)

const kwMemo = new WeakMap<Side, string[]>()
const printedKw = (d: Side) => kwMemo.get(d) ?? (kwMemo.set(d, keywordsIn(d.kw, d.text)), kwMemo.get(d)!)
/** Keywords on the card plus those gained (from attachments and effects). */
export function keywords(g: Game, uid: number): string[] {
	const i = g.inst[uid]
	if (!i) return []
	if (i.noKw) return []
	const d = sideDef(g, uid)
	const out = R.isBlank(g, i) ? [] : printedKw(d).slice()
	const k2 = R.kwGains(g, uid)
	out.push(...k2.gain)
	for (const k of i.gains ?? []) out.push(k)
	return k2.lose.length ? out.filter((k) => !k2.lose.includes(k)) : out
}
export const hasKw = (g: Game, uid: number, k: string) => keywords(g, uid).some((x) => x.toLowerCase() === k.toLowerCase() || x.toLowerCase().startsWith(k.toLowerCase() + ' '))
export const kwNum = (g: Game, uid: number, k: string): number => {
	// the same keyword twice adds up (Archery 2 + gained Archery 1)
	return keywords(g, uid)
		.filter((x) => x.toLowerCase().startsWith(k.toLowerCase() + ' '))
		.reduce((t, x) => t + (x.split(' ')[1] === 'X' ? R.xOf(g, uid) : Number(x.split(' ')[1]) || 0), 0)
}
export const isUnique = (id: string) => !!card(id).unique

// ───────────────────────────── basic moves ─────────────────────────────

const clone = <T>(x: T): T => structuredClone(x)
export function log(g: Game, s: string) {
	g.log.push(s)
	if (g.log.length > 400) g.log.splice(0, g.log.length - 400)
}
export const pname = (g: Game, p: number) => g.players[p]?.name ?? 'Player'
const alive = (g: Game) => g.players.map((_, p) => p).filter((p) => !g.players[p].out)
/** The players taking part now: with separate staging areas, the one whose stage is being played. */
export const active = (g: Game) => (g.split?.solo && !g.players[g.split.here].out ? [g.split.here] : alive(g))

function addInst(g: Game, id: string, zone: Zone, ctl: number | null, owner: number | null, side: 'A' | 'B' = 'A'): number {
	const uid = g.next++
	const enc = card(id).back !== 'player'
	g.inst[uid] = { uid, id, side, zone, ctl, owner, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc }
	if (zone === 'play' && ctl != null && g.round > 0 && card(id).type === 'Ally') {
		g.inst[uid].came = g.round
		const P = g.players[ctl]
		P.allies = { round: g.round, n: (P.allies?.round === g.round ? P.allies.n : 0) + 1 }
	}
	return uid
}
/** The Spider's Pass: "Each player cannot play, or put into play, more than 1 ally each round." */
const allyFull = (g: Game, p: number) => R.barred(g, 'enterAlly', p) || g.players[p].allies?.round === g.round && g.players[p].allies!.n >= Number(g.quest != null && g.inst[g.quest] ? /Each player cannot play, or put into play, more than (\d+) ally each round/i.exec(plain(sideDef(g, g.quest).text))?.[1] ?? Infinity : Infinity)
export const inZone = (g: Game, zone: Zone, ctl: number | null = null) => Object.values(g.inst).filter((i) => i.zone === zone && (ctl == null || i.ctl === ctl))
export const characters = (g: Game, p: number) => Object.values(g.inst).filter((i) => i.zone === 'play' && i.ctl === p && isCharacterType(typeOf(g, i.uid)))
export const heroes = (g: Game, p: number) => characters(g, p).filter((i) => isHero(g, i.uid))
export const staging = (g: Game) => inZone(g, 'staging')
export const engaged = (g: Game, p: number) => [...inZone(g, 'engaged', p).filter((i) => isEnemyType(typeOf(g, i.uid))), ...farEngaged(g).filter((i) => p === g.first || engagesAll(g, i.uid))]
/** "Cannot leave the staging area … but is considered to be engaged with the first player." (Smaug the Magnificent) */
/** Watcher in the Water: "Cannot leave the staging area but is considered to be engaged with each player." */
const engagesAll = (g: Game, uid: number) => /considered to be engaged with each player/i.test(plain(sideDef(g, uid).text)) || watching(g, uid)
/** The Two Watchers: "While … in the staging area (enemy side faceup), it is considered to be engaged with each player." (on stages 1B and 3B) */
const watching = (g: Game, uid: number) => {
	const m = g.quest != null && g.inst[g.quest] && isEnemy(g, uid) && g.inst[uid].zone === 'staging' ? /While ([^.]+?) is in the staging area \(enemy side faceup\), it [^.]*?is considered to be engaged with each player/i.exec(plain(sideDef(g, g.quest).text)) : null
	return !!m && bareName(m[1]) === bareName(nameOf(g, uid))
}
/** Enemies in the staging area that count as engaged. */
const farEngaged = (g: Game) => {
	// "While Bolg is in the staging area, it is considered to be engaged with the first player." (on the quest card)
	// The Voice of Saruman: "While Orthanc is the active location, Saruman is considered to be engaged with the first player."
	const wizard = questSays(g, /While Orthanc is the active location, Saruman is considered to be engaged with the first player/i) && actives(g).some((u) => nameOf(g, u) === 'Orthanc') ? ['saruman'] : []
	const named = Object.values(g.inst).flatMap((i) => (i.zone === 'quest' && i.side === 'A' ? [] : [...plain(sideDef(g, i.uid).text).matchAll(/While (.+?) is in the staging area, it is considered to be engaged with the first player/gi)].map((m) => bareName(m[1]))))
	return Object.values(g.inst).filter((i) => i.zone === 'staging' && isEnemyType(typeOf(g, i.uid)) && (/considered to be engaged with (?:the first|each) player/i.test(plain(sideDef(g, i.uid).text)) || [...named, ...wizard].includes(bareName(nameOf(g, i.uid))) || watching(g, i.uid)))
}

/** The Uruk-hai: the heroes the Orcs carry off, and the card they are under. */
export const captives = (g: Game) => Object.values(g.inst).filter((i) => i.captive)
const isengard = (g: Game) => Object.values(g.inst).find((i) => card(i.id).name === 'To Isengard!')?.uid ?? null
const NO_RETURN = /When (.+?) leaves play, remove it from the game/i
/** A card leaves play: to its owner's discard, the encounter discard or the victory display. */
function removeInst(g: Game, uid: number, to: 'discard' | 'hand' | 'victory' | 'deckShuffle' | 'deckBottom' | 'encTop' | 'gone' = 'discard', effect = false) {
	if (g.inst[uid]?.evil) delete g.inst[uid].evil
	// Fallen into Evil is discarded: "return attached hero to its owner's control"
	const host = g.inst[g.inst[uid]?.attachedTo ?? -1]
	if (host?.evil && card(g.inst[uid].id).name === 'Fallen into Evil') fallenFree(g, host.uid)
	const i = g.inst[uid]
	if (!i) return
	// Rallying Cry (Valour)
	if (to === 'discard' && !i.enc && !i.mount && g.rally === phaseKey(g) && card(i.id).type === 'Ally') to = 'hand'
	for (const id of i.facedown ?? []) g.players[i.owner ?? i.ctl ?? g.first].discard.push(id)
	delete i.facedown
	if (to !== 'gone' && i.zone !== 'quest' && !(i.ctl != null && g.players[i.ctl]?.out)) {
		const had = attachments(g, uid).map((a) => ({ id: a.id, owner: a.owner ?? a.ctl ?? g.first }))
		fire(g, { k: 'leaves', uid, to, effect, ...(had.length && isCharacter(g, uid) ? { had } : {}) })
		if (to === 'victory') fire(g, { k: 'victory', uid })
	}
	for (const a of attachments(g, uid))
		if (!a.captive) removeInst(g, a.uid, 'discard')
		else {
			// Grishnákh: "place the attached Captive faceup underneath To Isengard!"
			a.attachedTo = isengard(g)
			log(g, `${nameOf(g, a.uid)} is a Captive under To Isengard! again.`)
		}
	for (const s of i.shadows) g.encDiscard.push(s)
	// Nightmare: "When Ent of Fangorn leaves play, remove it from the game."
	if (Object.values(g.inst).some((x) => bareName(NO_RETURN.exec(plain(sideDef(g, x.uid).text))?.[1] ?? '') === bareName(nameOf(g, uid)))) to = 'gone'
	if (g.taken?.by === uid) freeBearer(g)
	dropActive(g, uid)
	if (g.quest === uid) g.quest = null
	delete g.inst[uid]
	if (to === 'gone') return
	if (to === 'discard' && i.enc) {
		const t = plain(card(i.id).text)
		// "If this Sack card is removed, shuffle it into the sack deck."
		if (/\bSack\b/.test(card(i.id).traits ?? '') && /into the sack deck/i.test(t)) {
			;(g.piles['Sack deck'] ??= []).push(i.id)
			return
		}
		// "If Troll Key is discarded, add it to the staging area."
		const m = /If (.+?) is discarded(?: from play)?, (?:add|return) it to the staging area/i.exec(t)
		if (m && bareName(m[1]) === bareName(card(i.id).name)) {
			addInst(g, i.id, 'staging', null, null)
			log(g, `${card(i.id).name} goes to the staging area.`)
			return
		}
	}
	tally(g, to === 'discard' ? 'discard' : 'return')
	if (to === 'victory') {
		g.victory.push(i.id)
		return
	}
	if (!i.enc && i.owner != null) {
		const P = g.players[i.owner]
		if (to === 'hand') P.hand.push(i.id)
		else if (to === 'deckShuffle') P.deck = shuffle([...P.deck, i.id], g.rng)
		else if (to === 'deckBottom') P.deck.push(i.id)
		else P.discard.push(i.id)
		return
	}
	if (to === 'encTop') g.encounter.unshift(i.id)
	else if (to === 'deckShuffle') g.encounter = shuffle([...g.encounter, i.id], g.rng)
	else g.encDiscard.push(i.id)
}

export function canDraw(g: Game): boolean {
	return !g.players.some((_, p) => R.barred(g, 'draw', p))
}
export function draw(g: Game, p: number, k = 1, why = 'draws', res = false) {
	if (R.barred(g, 'draw', p)) {
		log(g, `${pname(g, p)} can't draw cards.`)
		return
	}
	const P = g.players[p]
	let got = 0
	for (let i = 0; i < k && P.deck.length; i++) {
		const id = P.deck.shift()!
		// Poisoned Counsels: "After you draw this card, discard all other cards in your hand."
		if (/After you draw this card, discard all other cards in your hand/i.test(plain(card(id).text))) {
			P.discard.push(...P.hand.splice(0))
			log(g, `☠ ${pname(g, p)} draws ${card(id).name} and discards all other cards in hand.`)
		}
		P.hand.push(id)
		got++
	}
	if (!got) return
	log(g, `${pname(g, p)} ${why} ${got} card${got === 1 ? '' : 's'}.`)
	if (res) P.resDrawn = P.hand.slice(-got)
	if (g.round > 0) fire(g, { k: 'drawn', player: p, card: !!running?.srcId && card(running.srcId).back === 'player', res: res || undefined })
}
/** The main quest has the Dire keyword (The Black Gate Opens, Mount Doom): out at 99 threat, and hardly any way to lower it. */
export const isDire = (g: Game) => g.quest != null && !!g.inst[g.quest] && hasKw(g, g.quest, 'Dire')
/** The threat that eliminates a player. */
export const maxThreat = (g: Game) => (isDire(g) ? 99 : 50)
export function raiseThreat(g: Game, p: number, k: number, why = '', mine = false) {
	const P = g.players[p]
	if (!P || P.out) return
	if (k < 0 && R.barred(g, 'lowerThreat', p)) {
		log(g, `${pname(g, p)}'s threat can't be reduced.`)
		return
	}
	// The Paths of the Dead: "Each player cannot reduce his threat below his initial threat level."
	if (k < 0 && P.start != null && questSays(g, /cannot reduce his threat below his initial threat level/i)) {
		k = Math.min(0, Math.max(k, P.start - P.threat))
		if (!k) return log(g, `${pname(g, p)}'s threat can't go below its initial level (${P.start}).`)
	}
	// Saruman: "When a player card effect would reduce your threat by any amount, reduce that amount to 1."
	const cause = running?.srcId ?? (running?.src != null ? g.inst[running.src]?.id : undefined)
	if (k < -1 && cause && card(cause).back === 'player' && heroes(g, p).some((h) => /would reduce your threat by any amount, reduce that amount to 1/i.test(plain(sideDef(g, h.uid).text)) && !R.isBlank(g, h))) k = -1
	// Dire: "each player's threat cannot be reduced by more than 1 each round by non-boon player card effects"
	const by = running?.srcId ?? (running?.src != null ? g.inst[running.src]?.id : undefined)
	if (k < 0 && isDire(g) && by && card(by).back === 'player' && card(by).sphere !== 'Boon') {
		const had = P.eased?.round === g.round ? P.eased.n : 0
		if (-k > 1 - had) log(g, 'Dire: player cards can reduce a threat by no more than 1 each round.')
		k = -Math.min(-k, Math.max(0, 1 - had))
		if (!k) return
		P.eased = { round: g.round, n: had - k }
	}
	P.threat = Math.max(0, P.threat + k)
	log(g, `${pname(g, p)}'s threat ${k >= 0 ? 'rises' : 'drops'} by ${Math.abs(k)} to ${P.threat}${why ? ` (${why})` : ''}.`)
	if (P.threat >= maxThreat(g)) eliminate(g, p, `threat reached ${maxThreat(g)}`)
	else if (k && g.round > 0) fire(g, { k: k > 0 ? 'threatUp' : 'threatDown', player: p, doomed: /^Doomed/.test(why), event: !!by && card(by).type === 'Event', n: Math.abs(k), enc: k > 0 && !mine && !(by && card(by).back === 'player') && !/^(failed quest|refresh|by hand)$/.test(why) })
}
/** Resources on The Black Gate. */
const blackGate = (g: Game) => Object.values(g.inst).find((i) => nameOf(g, i.uid) === 'The Black Gate')?.res ?? 0
function eliminate(g: Game, p: number, why: string) {
	const P = g.players[p]
	if (P.out) return
	P.out = why
	log(g, `⚠ ${pname(g, p)} is eliminated: ${why}.`)
	for (const i of Object.values(g.inst)) if (i.ctl === p && (i.zone === 'play' || i.zone === 'engaged')) {
		if (i.zone === 'engaged') {
			i.zone = 'staging'
			i.ctl = null
			for (const s of i.shadows) g.encDiscard.push(s)
			i.shadows = []
		} else if (alive(g).length && (R.selfEff(g, i.uid, 'control') || attachments(g, i.uid).some((a) => /The first player gains control of (?:the )?attached hero/i.test(plain(card(a.id).text))))) continue // the next first player takes over (settle)
		else removeInst(g, i.uid, nameOf(g, i.uid) === FEAR ? 'gone' : 'discard')
	}
	// his allies in the staging area too (Retreat from Osgiliath)
	for (const i of Object.values(g.inst)) if (i.owner === p && R.stray(g, i)) removeInst(g, i.uid, 'discard')
	// his staging area goes with him
	for (const i of Object.values(g.inst)) if (i.zone === 'away' && i.area === p) {
		if (i.enc) g.encDiscard.push(i.id)
		delete g.inst[i.uid]
	}
	// The Battle of the Morannon can't be won: what counts is how long the Black Gate was held
	const gate = questSays(g, /This stage cannot be defeated\. Each round the players survive gives the Ring-bearer more time/i) ? blackGate(g) : null
	if (!alive(g).length) endGame(g, false, gate != null ? `You held out for ${gate} round${gate === 1 ? '' : 's'} before the Black Gate. This battle can't be won: every round gives the Ring-bearer more time (7 or more is a good result).` : `Every player is out (${why})`)
	else if (g.first === p) g.first = nextPlayer(g, p)
}
const nextPlayer = (g: Game, p: number) => {
	for (let k = 1; k <= g.players.length; k++) {
		const q = (p + k) % g.players.length
		if (!g.players[q].out) return q
	}
	return p
}

export function score(g: Game): number {
	let s = 10 * g.round
	g.players.forEach((P, p) => {
		if (P.out) {
			s += 50
			return
		}
		s += P.threat
		// a Captive isn't lost
		for (const h of captives(g)) if (h.owner === p) s += h.damage - n(sideDef(g, h.uid).cost)
		for (const h of heroes(g, p)) s += h.damage
		for (const id of P.heroes) if (!heroes(g, p).some((h) => h.id === id)) s += n(card(id).cost)
	})
	for (const id of g.victory) s -= n(sideOf(id).vp)
	return s
}
function endGame(g: Game, win: boolean, reason: string) {
	if (g.ended) return
	g.ended = { win, reason, score: score(g) }
	g.phase = 'over'
	g.jobs = []
	g.queue = [{ kind: 'gameOver', win, reason }]
	log(g, win ? `🏆 Victory! ${reason}` : `💀 Defeat. ${reason}`)
}

function dealDamage(g: Game, uid: number, k: number, why = '', by: number[] = [], undefended = false) {
	let i = g.inst[uid]
	if (!i || k <= 0) return
	// Song of Mocking: its hero takes the damage instead
	const to = i.mocked?.at === phaseKey(g) ? g.inst[i.mocked.by] : undefined
	if (to?.zone === 'play') {
		log(g, `${nameOf(g, to.uid)} takes the damage meant for ${nameOf(g, uid)}.`)
		i = to
		uid = to.uid
	}
	if (R.forbidden(g, 'damage', uid)) {
		log(g, `${nameOf(g, uid)} can't take damage.`)
		return
	}
	// City Wall: "While City Wall is the active location, damage that would be placed on Minas Tirith must be placed here first."
	for (const w of actives(g)) {
		const m = /While .+? is the active location, damage that would be placed on (.+?) must be placed here first/i.exec(plain(sideDef(g, w).text))
		if (!m || w === uid || bareName(m[1]) !== bareName(nameOf(g, uid))) continue
		const put = Math.min(k, Math.max(0, (questPoints(g, w) ?? 0) - g.inst[w].damage))
		dealDamage(g, w, put, why)
		k -= put
		if (k <= 0) return
	}
	// Shagrat: "Cannot take non-combat damage."
	if (!/^(?:undefended )?attack\b/.test(why) && /Cannot take non-combat damage/i.test(plain(sideDef(g, uid).text))) return log(g, `${nameOf(g, uid)} can't take non-combat damage.`)
	const tough = kwNum(g, uid, 'Toughness')
	if (tough) {
		k -= tough
		log(g, `${nameOf(g, uid)}: toughness ${tough}.`)
		if (k <= 0) return
	}
	// Gollum's Betrayal: "When Shelob is dealt any amount of damage, cancel that damage and discard 1 resource from Shelob instead."
	const spared = g.quest != null && i.res > 0 ? /While (.+?) has at least 1 resource on \w+, \w+ gains: "Forced: When .+? is dealt any amount of damage, cancel that damage and discard 1 resource/i.exec(plain(sideDef(g, g.quest).text)) : null
	if (spared && g.inst[g.quest!].side === 'B' && bareName(spared[1]) === bareName(nameOf(g, uid))) {
		i.res--
		log(g, `${nameOf(g, uid)}: ${k} damage cancelled, 1 resource discarded instead (${i.res} left).`)
		return
	}
	// Oliphaunt: "Cannot … take more than 3 damage each round."
	const most = R.hurtCap(g, uid)
	if (most != null) {
		const had = i.hurt?.round === g.round ? i.hurt.n : 0
		if (k > most - had) log(g, `${nameOf(g, uid)} can't take more than ${most} damage each round.`)
		k = Math.min(k, most - had)
		if (k <= 0) return
		i.hurt = { round: g.round, n: had + k }
	}
	// An Evil Wound: "When attached hero would take any amount of damage, reduce the Ring-bearer's life an equal amount instead."
	if (attachments(g, uid).some((a) => /When attached hero would take any amount of damage, reduce the Ring-bearer's life an equal amount instead/i.test(plain(card(a.id).text)))) {
		log(g, `${nameOf(g, uid)} would take ${k} damage${why ? ` (${why})` : ''}: An Evil Wound.`)
		loseLife(g, k)
		return
	}
	i.damage += k
	tally(g, 'damage', k)
	log(g, `${nameOf(g, uid)} takes ${k} damage${why ? ` (${why})` : ''}.`)
	if (by.length && isCharacter(g, uid)) g.struck?.push(uid)
	fire(g, { k: 'damaged', uid, by, undefended, ...(/^(undefended )?attack/.test(why) ? { attack: true } : {}), was: i.damage - k, now: i.damage, ...(isLocation(g, uid) && i.damage >= (questPoints(g, uid) ?? Infinity) ? { full: true } : {}) })
}
const hailTargets = (g: Game) => Object.values(g.inst).filter((i) => i.zone === 'staging' && isEnemy(g, i.uid) && !hasKw(g, i.uid, 'Immune to player card effects')).map((i) => i.uid)
const weapons = (g: Game, p: number) => heroes(g, p).flatMap((h) => attachments(g, h.uid)).filter((a) => !a.exhausted && /\bWeapon\b/.test(card(a.id).traits ?? '')).map((a) => a.uid)
/** Spirit events L-Z, second part. */
const unique = (g: Game, p: number, trait: RegExp) => characters(g, p).filter((x) => sideDef(g, x.uid).unique && trait.test(traitsOf(g, x.uid).join(' '))).map((x) => x.uid)
const nobleScout = (g: Game, p: number) => unique(g, p, /\bNoble\b/).some((a) => unique(g, p, /\bScout\b/).some((b) => a !== b))
const smallTargets = (g: Game, p: number, foe: number) => engaged(g, p).filter((e) => e.uid !== foe && !hasKw(g, e.uid, 'Immune to player card effects')).map((e) => e.uid)
const gifted = (g: Game) => staging(g).filter((l) => isLocation(g, l.uid) && !hasKw(g, l.uid, 'Immune to player card effects') && attachments(g, l.uid).some((a) => card(a.id).back === 'player')).map((l) => l.uid)
const taleKin = (g: Game, u: number) => [...new Set(traitsOf(g, u).map((t) => t.replace('ú', 'u')))].filter((t) => t === 'Noldor' || t === 'Dunedain')
/** Tale of Tinúviel: who `u` can exhaust for. */
const taleTo = (g: Game, u: number) => active(g).flatMap((q) => characters(g, q)).filter((x) => x.uid !== u && x.exhausted && taleKin(g, u).some((t) => taleKin(g, x.uid).some((o) => o !== t))).map((x) => x.uid)
const taleFrom = (g: Game, p: number) => characters(g, p).filter((x) => !x.exhausted && !x.ko && taleTo(g, x.uid).length).map((x) => x.uid)
/** Spirit events. */
/** Lore events A-K: what each can be aimed at (`id`: the event, for cards immune to it). */
const byEvent = (id: string) => ({ srcId: id }) as Job
const openPlaces = (g: Game, id: string) => locationsOut(g).filter((u) => !immuneTo(g, u, byEvent(id)))
const snared = (g: Game, id: string) => foesOut(g, byEvent(id)).filter((u) => attachments(g, u).some((a) => /\bTrap\b/.test(card(a.id).traits ?? '')))
const hurtFoes = (g: Game, id: string) => foesOut(g, byEvent(id)).filter((u) => g.inst[u].damage > 0)
const slowFoes = (g: Game, p: number, id: string) => foesOut(g, byEvent(id)).filter((u) => g.inst[u].zone === 'engaged' && facing(g, u, p) && stat(g, u, 'eng') > g.players[p].threat)
/** Advance Warning: this enemy makes no engagement checks this phase. */
const unwary = (g: Game, uid: number) => g.unwary?.at === phaseKey(g) && !immuneTo(g, uid, byEvent(g.unwary.by))
/** Distant Stars, The Hidden Way: active locations the event can move. */
const openActive = (g: Game, id: string) => openPlaces(g, id).filter((u) => g.inst[u].zone === 'active')
function loreEvent(g: Game, what: Extract<Step, { s: 'lev' }>['do'], job: Job, key: string): 'ok' | 'wait' {
	const p = job.player
	const P = g.players[p]
	const id = job.srcId ?? ''
	const a = (job.asked ??= {})
	if (what === 'ancestral') {
		const us = chooseCards(g, job, key, openPlaces(g, id).filter((u) => g.inst[u].zone === 'active'), 1, p, `${job.title}: which active location?`)
		if (!us) return 'wait'
		for (const u of us) addProgress(g, u, traitsOf(g, u).some((t) => t === 'Underground' || t === 'Mountain') ? 4 : 2)
	} else if (what === 'unseen') {
		g.unwary = { at: phaseKey(g), by: id }
		log(g, 'Enemies do not make engagement checks until the end of the phase.')
	} else if (what === 'song') {
		const k = P.hand.length
		P.deck = shuffle([...P.deck, ...P.hand.splice(0)], g.rng)
		log(g, `${P.name} shuffles ${k} card${k === 1 ? '' : 's'} into the deck.`)
		draw(g, p, k + (unique(g, p, /\bHobbit\b/).length ? 1 : 0))
	} else if (what === 'entmoot') {
		const ents = P.deck.slice(0, 5).filter((x) => handFits(x, 'Ent')).length
		if (ents) job.steps.splice(job.i + 1, 0, { s: 'searchDeck', top: 5, n: ents, what: 'Ent card', to: 'hand', who: 'you' })
		else {
			P.deck = shuffle(P.deck, g.rng)
			log(g, `${P.name} finds no Ent card.`)
		}
	} else if (what === 'star') {
		// this copy is already in the discard pile
		const times = Math.max(1, P.discard.filter((x) => card(x).name === card(id).name).length)
		for (let k = 0; k < times; k++) {
			if (a[`${key}:${k}:did`]) continue
			const all = openPlaces(g, id)
			const open = all.filter((u) => g.inst[u].progress < (questPoints(g, u) ?? Infinity))
			const us = chooseCards(g, job, `${key}:${k}`, open.length ? open : all, 1, p, `${job.title}: 2 progress on which location? (${k + 1} of ${times})`)
			if (!us) return 'wait'
			a[`${key}:${k}:did`] = true
			for (const u of us) addProgress(g, u, 2)
		}
	} else if (what === 'trackers') {
		const foe = Number(a.foe ?? -1)
		const x = g.inst[foe] ? n(sideDef(g, foe).threat) : 0
		const us = chooseCards(g, job, key, x > 0 ? openPlaces(g, id) : [], 1, p, `${job.title}: ${x} progress on which location?`)
		if (!us) return 'wait'
		for (const u of us) addProgress(g, u, x)
	} else if (what === 'familiar') {
		for (const u of openPlaces(g, id))
			if (attachments(g, u).length) {
				g.inst[u].mods.push({ stat: 'threat', n: -2, until: 'phase' })
				log(g, `${nameOf(g, u)} gets -2 [threat] until the end of the phase.`)
			}
	} else if (what === 'patrol') {
		const us = chooseCards(g, job, key, snared(g, id), 1, p, `${job.title}: 3 damage to which enemy with a Trap?`)
		if (!us) return 'wait'
		for (const u of us) dealDamage(g, u, 3, job.title)
		checkDeaths(g)
	} else if (what === 'counsel') {
		g.counsel = { at: phaseKey(g), n: (g.counsel?.at === phaseKey(g) ? g.counsel.n : 0) + 1 }
		log(g, '1 encounter card less is revealed this phase (to a minimum of 1).')
	} else if (what === 'hidden') {
		const can = g.encounter.slice(0, 5).filter((x) => card(x).type === 'Location')
		if (can.length && !job.picks[key]) {
			g.queue.push({ kind: 'search', player: p, title: job.title, cards: can, from: 'encounter', pick: 1, to: 'name', key, rest: 'keep', must: 'make the active location' })
			return 'wait'
		}
		const got = can.length ? can[g.picked?.[0] ?? 0] : undefined
		if (got) {
			g.encounter.splice(g.encounter.indexOf(got), 1)
			g.fewer = { round: g.round, n: (g.fewer?.round === g.round ? g.fewer.n : 0) + 1 }
		} else log(g, `${job.title}: no location among the top 5 cards.`)
		g.encounter = shuffle(g.encounter, g.rng)
		if (got) comeIn(g, got, 'active', p)
	} else if (what === 'mischief') {
		g.mischief = { at: phaseKey(g), by: [...(g.mischief?.at === phaseKey(g) ? g.mischief.by : []), id] }
		log(g, 'The first enemy revealed this phase will take 2 damage.')
	} else if (what === 'farStars') {
		const us = chooseCards(g, job, key, openActive(g, id).filter((u) => !sideDef(g, u).unique), 1, p, `${job.title}: discard which active location?`)
		if (!us) return 'wait'
		for (const u of us) {
			log(g, `${nameOf(g, u)} is discarded.`)
			removeInst(g, u, 'discard', true)
		}
	} else if (what === 'question') {
		const us = chooseCards(g, job, `${key}:foe`, snared(g, id), 1, p, `${job.title}: which enemy with a Trap?`)
		if (!us) return 'wait'
		const top = us.length ? g.encounter.slice(0, n(sideDef(g, us[0]).threat)) : []
		if (!top.length) return 'ok'
		if (!job.picks[key]) {
			g.queue.push({ kind: 'search', player: p, title: job.title, cards: top, from: 'encounter', pick: 1, to: 'name', key, rest: 'keep', note: `The top ${top.length === 1 ? 'card' : `${top.length} cards`} of the encounter deck, the next one first. Tap a card to discard it, or take nothing to leave them all.` })
			return 'wait'
		}
		if (g.picked?.length) {
			const gone = g.encounter.splice(g.picked[0], 1)[0]
			log(g, `${job.title}: ${card(gone).name} is discarded from the encounter deck.`)
			milled(g, gone)
		}
	} else if (what === 'infight') {
		const from = chooseCards(g, job, `${key}:from`, hurtFoes(g, id), 1, p, `${job.title}: move damage from which enemy?`)
		if (!from) return 'wait'
		if (!from.length) return 'ok'
		const to = chooseCards(g, job, key, foesOut(g, job).filter((u) => u !== from[0]), 1, p, `${job.title}: move it to which enemy?`)
		if (!to) return 'wait'
		if (!to.length) return 'ok'
		const most = g.inst[from[0]].damage
		if (most > 1 && a[`${key}:n`] == null) {
			g.queue.push({ kind: 'ask', title: job.title, text: 'Move how much damage?', player: p, key: `${key}:n`, options: Array.from({ length: most }, (_, x) => `${x + 1}`) })
			return 'wait'
		}
		const k = Math.min(most, Number(a[`${key}:n`] ?? 0) + 1)
		g.inst[from[0]].damage -= k
		g.inst[to[0]].damage += k
		log(g, `${k} damage moves from ${nameOf(g, from[0])} to ${nameOf(g, to[0])}.`)
		checkDeaths(g)
	} else
		for (const u of slowFoes(g, p, id)) {
			g.inst[u].mods.push({ stat: 'atk', n: -1, until: 'phase' }, { stat: 'def', n: -1, until: 'phase' })
			log(g, `${nameOf(g, u)} gets -1 [attack] and -1 [defense] until the end of the phase.`)
		}
	return 'ok'
}
function spiritEvent(g: Game, what: Extract<Step, { s: 'spe' }>['do'], job: Job, key: string): 'ok' | 'wait' {
	const p = job.player
	const P = g.players[p]
	if (what === 'shadow') {
		g.willDef = phaseKey(g)
		log(g, 'Until the end of the phase, [spirit] characters defend with their [willpower].')
	} else if (what === 'free') raiseThreat(g, p, -(job.placed ?? 0), job.title)
	else if (what === 'islandPay') {
		const us = chooseCards(g, job, key, characters(g, p).filter((x) => silvanAlly(x.id)).map((x) => x.uid), 1, p, `${job.title}: return which Silvan ally?`)
		if (!us) return 'wait'
		for (const u of us) {
			job.fallen = n(card(g.inst[u].id).cost)
			log(g, `${nameOf(g, u)} returns to its owner's hand.`)
			removeInst(g, u, 'hand')
		}
	} else if (what === 'island') raiseThreat(g, p, -(job.fallen ?? 0), job.title)
	else if (what === 'elevenses') {
		const us = chooseCards(g, job, key, hobbitsQuesting(g, p), hobbitsQuesting(g, p).length, p, `${job.title}: tap the questing Hobbits to ready.`, true)
		if (!us) return 'wait'
		for (const u of us) {
			g.inst[u].committed = false
			g.inst[u].exhausted = false
			tally(g, 'unquest')
			fire(g, { k: 'unquest', uid: u })
			log(g, `${nameOf(g, u)} readies and leaves the quest.`)
		}
		if (us.length) raiseThreat(g, p, -us.length, job.title)
	} else if (what === 'wind') {
		const wind = Object.values(CARDS).find((c) => c.back === 'encounter' && c.name === 'Wind from the Sea')
		if (wind && (P.winds ?? 0) < (wind.limit ?? 3)) {
			P.winds = (P.winds ?? 0) + 1
			g.encounter = shuffle([...g.encounter, wind.id], g.rng)
			log(g, 'A set aside Wind from the Sea is shuffled into the encounter deck.')
		}
		const at = P.discard.lastIndexOf(job.srcId!)
		if (at >= 0) P.discard.splice(at, 1)
	} else if (what === 'backPay') {
		const q = g.inst[g.quest!]
		const left = staging(g).filter((l) => isLocation(g, l.uid)).map((l) => (questPoints(g, l.uid) ?? 0) - l.progress)
		// never more than a location can still take
		const most = Math.min(q.progress, Math.max(1, ...left))
		if (most > 1 && job.asked?.[key] == null) {
			g.queue.push({ kind: 'ask', title: job.title, text: 'Move how much progress off the quest?', player: p, key, options: Array.from({ length: most }, (_, x) => `${x + 1}`) })
			return 'wait'
		}
		job.fallen = Math.min(most, Number(job.asked?.[key] ?? 0) + 1)
		q.progress -= job.fallen
	} else if (what === 'back') {
		const us = chooseCards(g, job, key, staging(g).filter((l) => isLocation(g, l.uid)).map((l) => l.uid), 1, p, `${job.title}: which location gets ${job.fallen} progress?`)
		if (!us) return 'wait'
		for (const u of us) addProgress(g, u, job.fallen ?? 0)
	} else if (what === 'path') {
		let found: string | undefined
		while (g.encounter.length && !found) {
			const id = g.encounter.shift()!
			g.encDiscard.push(id)
			log(g, `${card(id).name} is discarded.`)
			if (card(id).type === 'Treachery') found = id
		}
		if (found) {
			const c = card(found)
			const wr = abilities(c.text).filter((a) => a.kind === 'whenRevealed').map((a) => effJob(g, `When Revealed: ${c.name}`, a.body, null, p, { srcId: found }))
			g.jobs.splice(1, 0, ...wr, { title: job.title, steps: [{ s: 'spe', do: 'pathReady' }], i: 0, src: null, srcId: job.srcId, player: p, that: [], picks: {} })
		}
	} else if (what === 'pathReady') {
		for (const x of characters(g, p).filter((x) => x.committed)) {
			if (x.exhausted && !R.forbidden(g, 'ready', x.uid)) {
				x.exhausted = false
				fire(g, { k: 'ready', uid: x.uid })
			}
			x.mods.push({ stat: 'will', n: 1, until: 'phase' })
		}
		log(g, 'Your questing characters ready and get +1 [willpower].')
	} else if (what === 'lend') {
		const us = chooseCards(g, job, key, heroes(g, p).map((h) => h.uid), 1, p, `${job.title}: lend which hero?`)
		if (!us) return 'wait'
		const others = active(g).filter((q) => q !== p)
		if (!us.length || !others.length) return 'ok'
		if (others.length > 1 && job.asked?.[`${key}:who`] == null) {
			g.queue.push({ kind: 'ask', title: job.title, text: 'Who takes control?', player: p, key: `${key}:who`, options: others.map((q) => pname(g, q)) })
			return 'wait'
		}
		const to = others[Number(job.asked?.[`${key}:who`] ?? 0)]
		job.that = us
		for (const u of us) {
			g.inst[u].ctl = to
			log(g, `${pname(g, to)} takes control of ${nameOf(g, u)} until the end of the phase.`)
		}
		job.steps.splice(job.i + 1, 0, { s: 'delay', at: 'phase', steps: [{ s: 'spe', do: 'lendBack' }] })
	} else if (what === 'lendBack') {
		for (const u of job.that)
			if (g.inst[u]?.zone === 'play') {
				g.inst[u].ctl = p
				log(g, `${nameOf(g, u)} returns to ${pname(g, p)}.`)
			}
	} else if (what === 'elven') {
		const at = P.discard.lastIndexOf(job.srcId!)
		if (at >= 0) P.hand.push(...P.discard.splice(at, 1))
		draw(g, p, 1)
	} else if (what === 'elwing') {
		// this copy is already in the discard pile
		const times = P.discard.filter((id) => card(id).name === card(job.srcId!).name).length
		const can = active(g).flatMap((q) => characters(g, q)).filter((x) => x.committed).map((x) => x.uid)
		const chosen: number[] = []
		for (let k = 0; k < Math.max(1, times); k++) {
			const us = chooseCards(g, job, `${key}:${k}`, can, 1, p, `${job.title}: ready which questing character? (${k + 1} of ${Math.max(1, times)})`)
			if (!us) return 'wait'
			chosen.push(...us)
		}
		for (const u of chosen) {
			const x = g.inst[u]
			if (x.exhausted && !R.forbidden(g, 'ready', u)) {
				x.exhausted = false
				fire(g, { k: 'ready', uid: u })
			}
			x.mods.push({ stat: 'will', n: 1, until: 'phase' })
			log(g, `${nameOf(g, u)} readies and gets +1 [willpower].`)
		}
	} else if (what === 'heirs') {
		const us = chooseCards(g, job, key, heirTargets(g), 1, p, `${job.title}: discard which location?`)
		if (!us) return 'wait'
		for (const u of us) {
			raiseThreat(g, p, questPoints(g, u) ?? 0, job.title, true)
			log(g, `${nameOf(g, u)} is discarded.`)
			removeInst(g, u, 'discard', true)
		}
	} else if (what === 'warned') {
		const u = job.that[0]
		const foe = u != null ? g.inst[u] : undefined
		if (foe && foe.ctl != null) raiseThreat(g, foe.ctl, -n(sideDef(g, u).threat), job.title)
	} else if (what === 'muster') {
		job.steps.splice(job.i + 1, 0, { s: 'searchDeck', top: 10, n: 4, what: 'Rohan ally', to: 'play', who: 'you' }, { s: 'spe', do: 'mustered' })
		;(job.asked ??= {}).mark = g.next
	} else if (what === 'mustered') {
		const came = characters(g, p).filter((x) => x.uid >= Number(job.asked?.mark ?? g.next) && card(x.id).type === 'Ally' && traitsOf(g, x.uid).includes('Rohan')).map((x) => x.uid)
		if (came.length) (g.delayed ??= []).push({ at: 'refresh', job: { title: job.title, steps: [{ s: 'discard', to: { r: 'that' } }], i: 0, src: null, player: p, that: came, picks: {} } })
	} else if (what === 'peace') {
		const id = job.gone?.id
		const at = id ? g.encDiscard.lastIndexOf(id) : -1
		if (at >= 0) {
			g.encounter.unshift(...g.encDiscard.splice(at, 1))
			log(g, `${card(id!).name} returns to the top of the encounter deck.`)
		}
	} else if (what === 'tale') {
		const from = chooseCards(g, job, `${key}:from`, taleFrom(g, p), 1, p, `${job.title}: exhaust which Noldor or Dúnedain?`)
		if (!from) return 'wait'
		const a = from[0]
		if (a === undefined) return 'ok'
		const to = chooseCards(g, job, key, taleTo(g, a), 1, p, `${job.title}: ready whom?`)
		if (!to) return 'wait'
		for (const u of to) {
			const will = stat(g, a, 'will')
			g.inst[a].exhausted = true
			g.inst[u].exhausted = false
			for (const st of ['will', 'atk', 'def'] as const) g.inst[u].mods.push({ stat: st, n: will, until: 'phase' })
			log(g, `${nameOf(g, a)} exhausts; ${nameOf(g, u)} readies with +${will} [willpower], [attack] and [defense].`)
			g.jobs.splice(1, 0, ...collect(g, { k: 'exhaust', uid: a }), ...collect(g, { k: 'ready', uid: u }))
		}
	} else if (what === 'tides') {
		// (choosing who pays replaces `that`)
		const u = Number(((job.asked ??= {}).def ??= job.that[0] ?? -1))
		if (!g.inst[u]) return 'ok'
		const lead = active(g).flatMap((q) => heroes(g, q)).filter((h) => h.res > 0 && hasIcon(g, h.uid, 'Tactics'))
		const can = lead.reduce((t, h) => t + h.res, 0) >= 2 ? lead.map((h) => h.uid) : []
		const got = chooseCards(g, job, `${key}:pay`, can, 2, p, `${job.title}: tap Tactics heroes to spend 2 resources to ready the defender with +3 [attack]. Tap none to skip.`, true)
		if (!got) return 'wait'
		g.inst[u].mods.push({ stat: 'def', n: 3, until: 'attack' })
		log(g, `${nameOf(g, u)} gets +3 [defense] for this attack.`)
		const [a, b] = got.map((x) => g.inst[x])
		if (a && (b || a.res >= 2)) {
			a.res -= b ? 1 : 2
			if (b) b.res -= 1
			g.inst[u].exhausted = false
			g.inst[u].mods.push({ stat: 'atk', n: 3, until: 'phase', next: true })
			log(g, `${nameOf(g, u)} readies, with +3 [attack] for its next attack.`)
		} else if (a) log(g, 'Not enough [tactics] resources chosen: none spent.')
	} else if (what === 'untroubled') {
		const deep = actives(g).some((l) => traitsOf(g, l).some((t) => t === 'Underground' || t === 'Dark'))
		for (const u of active(g).flatMap((q) => characters(g, q)))
			if (traitsOf(g, u.uid).includes('Dwarf')) u.mods.push({ stat: 'will', n: deep ? 2 : 1, until: 'phase' })
		log(g, `Dwarf characters get +${deep ? 2 : 1} [willpower] until the end of the phase.`)
	} else if (what === 'awake') {
		g.awake = phaseKey(g)
		log(g, 'Until the end of the phase, Rohan characters do not exhaust to commit to quests.')
	} else if (what === 'south') {
		const us = chooseCards(g, job, key, gifted(g), 1, p, `${job.title}: which location becomes active?`)
		if (!us) return 'wait'
		for (const u of us) {
			if (g.active != null) toStaging(g, g.active)
			g.inst[u].zone = 'active'
			g.active = u
			log(g, `${nameOf(g, u)} is the active location.`)
			fire(g, { k: 'active', uid: u })
			const x = attachments(g, u).length
			for (const q of active(g)) raiseThreat(g, q, -x, job.title)
		}
	} else if (what === 'friend') {
		const q = job.who
		if (q === undefined || g.players[q]?.out) return 'ok'
		const tired = heroes(g, q).filter((h) => h.exhausted).map((h) => h.uid)
		const picks = [...(tired.length ? ['ready'] : []), 'draw', 'threat']
		const a = (job.asked ??= {})
		if (a[`${key}:which`] === undefined) {
			g.queue.push({ kind: 'ask', title: job.title, text: `${pname(g, q)}: choose one.`, player: p, key: `${key}:which`, options: picks.map((x) => ({ ready: 'Ready a hero', draw: 'Draw 1 card', threat: 'Lower threat by 2' })[x]!) })
			return 'wait'
		}
		const pick = picks[Number(a[`${key}:which`])]
		if (pick === 'draw') job.steps.splice(job.i + 1, 0, { s: 'draw', who: 'that', n: 1 })
		else if (pick === 'threat') raiseThreat(g, q, -2, job.title)
		else {
			const us = chooseCards(g, job, key, tired, 1, p, `${job.title}: ready which hero?`)
			if (!us) return 'wait'
			for (const u of us) {
				g.inst[u].exhausted = false
				log(g, `${nameOf(g, u)} readies.`)
				g.jobs.splice(1, 0, ...collect(g, { k: 'ready', uid: u }))
			}
		}
	} else if (what === 'small') {
		const d = job.that[0]
		const foe = job.attack != null ? g.inst[job.attack] : undefined
		if (d == null || !foe?.shadows.length) return 'ok'
		const us = chooseCards(g, job, key, smallTargets(g, p, foe.uid), 1, p, `${job.title}: aim the attack at which other enemy?`)
		if (!us) return 'wait'
		const none = foe.shadows.every((s) => !abilities(undefined, card(s).shadow).some((a) => a.kind === 'shadow'))
		for (const u of us) {
			if (none) foe.aim = u
			log(g, none ? `No shadow effect: the attack will hit ${nameOf(g, u)}.` : 'There is a shadow effect: the attack resolves as normal.')
		}
	} else if (what === 'late') {
		const us = chooseCards(g, job, key, lateOnes(g, p), 1, p, `${job.title}: who joins the quest?`)
		if (!us) return 'wait'
		for (const u of us) {
			g.inst[u].exhausted = true
			g.inst[u].committed = true
			log(g, `${nameOf(g, u)} exhausts and is committed to the quest.`)
			g.jobs.splice(1, 0, ...collect(g, { k: 'exhaust', uid: u }), ...collect(g, { k: 'commit', uid: u }))
		}
	} else if (what === 'lords') {
		const at = P.discard.lastIndexOf(job.srcId!)
		if (at >= 0) P.deck.push(...P.discard.splice(at, 1))
		g.lords = { round: g.round, n: (g.lords?.round === g.round ? g.lords.n : 0) + 1 }
		log(g, 'Until the end of the round, Noldor characters get +1 [willpower], [attack] and [defense].')
	} else if (what === 'ride') {
		const us = chooseCards(g, job, key, rideTargets(g), 1, p, `${job.title}: ride down which enemy?`)
		if (!us) return 'wait'
		for (const u of us) {
			g.ride = { at: phaseKey(g), uid: u }
			log(g, `This phase, quest progress is dealt to ${nameOf(g, u)} as damage.`)
		}
	} else if (what === 'shadows') {
		for (const u of shadowed(g)) {
			log(g, `${nameOf(g, u)}: shadow cards discarded.`)
			g.encDiscard.push(...g.inst[u].shadows.splice(0))
		}
	} else if (what === 'think') {
		P.smoke = (P.smoke ?? 0) + pipes(g, p).length
		log(g, `The next card ${P.name} plays costs ${P.smoke} less.`)
	} else if (what === 'rings') {
		raiseThreat(g, p, -pipes(g, p).length, job.title)
		for (const h of active(g).flatMap((q) => heroes(g, q)))
			if (attachments(g, h.uid).some((a) => /\bPipe\./.test(card(a.id).traits ?? ''))) h.mods.push({ stat: 'will', n: 1, until: 'phase' })
	} else if (what === 'fair') {
		const us = chooseCards(g, job, key, noldorOrSilvan(g), 1, p, `${job.title}: who adds [willpower] to [attack]?`)
		if (!us) return 'wait'
		for (const u of us) g.inst[u].mods.push({ stat: 'atk', n: 0, until: 'phase', addWill: true })
	} else if (what === 'elbereth') {
		const u = job.that[0]
		const foe = u != null ? g.inst[u] : undefined
		if (!foe || !isEnemy(g, u) || (foe.zone !== 'engaged' && foe.zone !== 'staging') || hasKw(g, u, 'Immune to player card effects')) return 'ok'
		const cost = stat(g, u, 'eng')
		const id = foe.id
		log(g, `${nameOf(g, u)} goes to the bottom of the encounter deck.`)
		removeInst(g, u, 'gone')
		g.encounter.push(id)
		if (P.threat < cost) raiseThreat(g, p, cost - P.threat, job.title, true)
	} else if (what === 'children') {
		const us = chooseCards(g, job, key, noldorOrSilvan(g).filter((u) => g.inst[u].ctl === p && !isHero(g, u)), 1, p, `${job.title}: which ally gets +2 [willpower]?`)
		if (!us) return 'wait'
		job.that = us
		for (const u of us) g.inst[u].mods.push({ stat: 'will', n: 2, until: 'phase' })
		job.steps.splice(job.i + 1, 0, { s: 'delay', at: 'phase', steps: [{ s: 'spe', do: 'home' }] })
	} else if (what === 'home') {
		for (const u of job.that)
			if (g.inst[u] && (g.inst[u].zone === 'play' || g.inst[u].zone === 'attached')) {
				log(g, `${nameOf(g, u)} is shuffled into its owner's deck.`)
				removeInst(g, u, 'deckShuffle')
			}
	} else {
		const chosen = chooseCards(g, job, key, heroes(g, p).map((h) => h.uid), 1, p, `${job.title}: choose your hero.`)
		if (!chosen) return 'wait'
		if (!chosen.length) return 'ok'
		const threatCost = (u: number) => n(sideDef(g, u).cost)
		const lower = active(g).flatMap((q) => heroes(g, q)).map((h) => h.uid).filter((u) => threatCost(u) < threatCost(chosen[0]))
		if (!lower.length) return 'ok'
		const lead = active(g).flatMap((q) => heroes(g, q)).filter((h) => h.res > 0 && hasIcon(g, h.uid, 'Leadership'))
		const can = lead.reduce((t, h) => t + h.res, 0) >= 2 ? lead.map((h) => h.uid) : []
		const got = chooseCards(g, job, `${key}:pay`, can, 2, p, `${job.title}: tap Leadership heroes to spend 2 resources for +2 [attack] too. Tap none to skip.`, true)
		if (!got) return 'wait'
		const [a, b] = got.map((u) => g.inst[u])
		const paid = !!a && (!!b || a.res >= 2)
		if (paid) {
			a.res -= b ? 1 : 2
			if (b) b.res -= 1
		} else if (a) log(g, 'Not enough [leadership] resources chosen: none spent.')
		for (const u of lower) {
			g.inst[u].mods.push({ stat: 'def', n: 2, until: 'phase' })
			if (paid) g.inst[u].mods.push({ stat: 'atk', n: 2, until: 'phase' })
		}
		log(g, `${lower.map((u) => nameOf(g, u)).join(', ')} get +2 [defense]${paid ? ' and +2 [attack]' : ''} this phase.`)
	}
	return 'ok'
}
/** Late Adventurer: ready characters not on the quest yet. */
const lateOnes = (g: Game, p: number) => characters(g, p).filter((x) => !x.committed && !x.exhausted && !x.ko && !R.forbidden(g, 'commit', x.uid)).map((x) => x.uid)
const rideTargets = (g: Game) => staging(g).filter((e) => isEnemy(g, e.uid) && !card(e.id).unique && !hasKw(g, e.uid, 'Immune to player card effects')).map((e) => e.uid)
const shadowed = (g: Game) => Object.values(g.inst).filter((i) => (i.zone === 'engaged' || i.zone === 'staging') && i.shadows.length && isEnemy(g, i.uid) && !hasKw(g, i.uid, 'Immune to player card effects')).map((i) => i.uid)
const pipes = (g: Game, p: number) => Object.values(g.inst).filter((i) => i.zone === 'attached' && i.ctl === p && /\bPipe\./.test(card(i.id).traits ?? ''))
const heirTargets = (g: Game) => staging(g).filter((l) => isLocation(g, l.uid) && !card(l.id).unique && !hasKw(g, l.uid, 'Immune to player card effects')).map((l) => l.uid)
const hobbitsQuesting = (g: Game, p: number) => characters(g, p).filter((x) => x.committed && /\bHobbit\b/.test(traitsOf(g, x.uid).join(' '))).map((x) => x.uid)
const noldorOrSilvan = (g: Game) => active(g).flatMap((q) => characters(g, q)).filter((x) => /\b(Noldor|Silvan)\b/.test(traitsOf(g, x.uid).join(' '))).map((x) => x.uid)
/** Tactics events A-K. */
/** Charge into Battle: the enemies it can be declared against. */
const chargeable = (g: Game) => staging(g).filter((i) => isEnemy(g, i.uid) && !card(i.id).unique && !R.forbidden(g, 'beAttacked', i.uid)).map((i) => i.uid)
function tactics(g: Game, what: Extract<Step, { s: 'tev' }>['do'], job: Job, key: string): 'ok' | 'wait' {
	if (what === 'battle') {
		// (questStat: a Siege quest keeps Siege)
		g.battle = true
		return 'ok'
	}
	if (what === 'unseen') {
		for (const u of job.that) g.inst[u]?.mods.push({ stat: 'atk', n: 3, until: 'phase', over: job.player })
		return 'ok'
	}
	if (what === 'skyward') {
		// the copy being played is already in the pile: that one is the first time
		const copies = g.players[job.player].discard.filter((id) => id === job.srcId || card(id).name === 'Skyward Volley').length
		const shot: Step = { s: 'damage', to: { r: 'choose', f: { type: 'enemy', zone: 'engaged' }, n: 1 }, n: 2 }
		job.steps.splice(job.i + 1, 0, ...Array.from({ length: Math.max(1, copies) }, () => structuredClone(shot)))
		return 'ok'
	}
	if (what === 'shire') {
		const p = job.player
		const foe = job.that[0]
		const all = foe != null && !!g.inst[foe] && stat(g, foe, 'eng') > g.players[p].threat
		// whoever is found becomes `that`; with nobody, there is nothing to send back
		job.that = []
		job.steps.splice(job.i + 1, 0, { s: 'searchDeck', top: all ? null : 5, n: 1, what: 'Hobbit ally', to: 'play', who: 'you' }, { s: 'tev', do: 'debt' })
		return 'ok'
	}
	if (what === 'laststand') {
		const foe = job.attack
		if (foe != null && g.inst[foe] && job.gone?.id) {
			dealDamage(g, foe, Number(card(job.gone.id).atk) || 0, job.title)
			checkDeaths(g)
		}
		return 'ok'
	}
	if (what === 'eyrie') {
		const { id, owner } = job.gone ?? {}
		const P = owner != null ? g.players[owner] : undefined
		const at = id ? P?.discard.lastIndexOf(id) ?? -1 : -1
		if (P && at >= 0) {
			P.hand.push(...P.discard.splice(at, 1))
			log(g, `${card(id!).name} returns to ${pname(g, owner!)}'s hand.`)
		}
		return 'ok'
	}
	if (what === 'proud') {
		const x = job.gone?.id ? Number(card(job.gone.id).threat) || 0 : 0
		const mine = (job.by ?? []).filter((u) => g.inst[u]?.ctl === job.player && isHero(g, u))
		const got = chooseCards(g, job, key, mine, 1, job.player, `${job.title}: tap the hero to get ${x} resources.`)
		if (!got) return 'wait'
		job.that = got
		if (x) job.steps.splice(job.i + 1, 0, { s: 'token', what: 'res', to: { r: 'that' }, n: x })
		return 'ok'
	}
	if (what === 'steel' || what === 'swiftPay') {
		const list = what === 'steel' ? steelCards(g, job.player, job.that[0]) : swiftCards(g, job.player, job.by ?? [])
		const got = chooseCards(g, job, key, list, 1, job.player, `${job.title}: tap the card to exhaust.`)
		if (!got) return 'wait'
		for (const u of got) g.inst[u].exhausted = true
		if (what === 'swiftPay') job.that = got.map((u) => g.inst[u].attachedTo!)
		return 'ok'
	}
	if (what === 'swift') {
		for (const u of job.that) {
			const i = g.inst[u]
			if (!i) continue
			i.exhausted = false
			i.mods.push({ stat: 'atk', n: 2, until: 'phase', next: true })
			log(g, `${nameOf(g, u)} readies, with +2 [attack] for the next attack.`)
		}
		return 'ok'
	}
	if (what === 'charge') {
		const p = job.player
		// for as long as it lasts, they count as engaged with that player
		if (!job.picks[key]) {
			job.picks[key] = chargeable(g)
			for (const u of job.picks[key]) Object.assign(g.inst[u], { zone: 'engaged', ctl: p })
		}
		const left = job.picks[key].filter((u) => g.inst[u]?.zone === 'engaged')
		const open = left.filter((u) => !g.inst[u].used?.[hitKey(g, u, p)])
		if (open.length && !job.picks.chargeStop && g.noAttacks !== g.round && characters(g, p).some((c) => !c.exhausted && !R.forbidden(g, 'attack', c.uid))) {
			g.queue.push({ kind: 'attack', player: p, options: open, charge: true })
			return 'wait'
		}
		for (const u of left) Object.assign(g.inst[u], { zone: 'staging', ctl: null })
		return 'ok'
	}
	if (what === 'fury') {
		const p = job.player
		const u = job.that[0]
		if (u == null || !g.inst[u] || g.inst[u].committed || R.forbidden(g, 'commit', u)) return 'ok'
		const who = [p, ...active(g).filter((q) => q !== p)].flatMap((q) => purse(g, q, 'Spirit')).find((h) => h.res > 0)
		if (!who) return 'ok'
		const got = chooseCards(g, job, `${key}:commit`, [u], 1, p, `${job.title}: tap ${nameOf(g, u)} to spend 1 [spirit] resource and commit them to the quest.`, true)
		if (!got) return 'wait'
		if (got[0] == null) return 'ok'
		who.res -= 1
		who.paidRound = g.round
		g.inst[u].committed = true
		log(g, `${nameOf(g, who.uid)} spends 1 resource: ${nameOf(g, u)} is committed to the quest.`)
		g.jobs.splice(1, 0, ...collect(g, { k: 'commit', uid: u }))
		return 'ok'
	}
	if (what === 'wrath' || what === 'wrathAll') {
		const all = active(g).flatMap((q) => heroes(g, q))
		// (the Valour Action covers all of one player's heroes, so it is never the worse choice)
		const valour = what === 'wrathAll' || valiant(g, job.player)
		const got = chooseCards(g, job, `${key}:hero`, all.map((h) => h.uid), 1, job.player, `${job.title}: ${valour ? 'tap a hero; all of that player\u2019s heroes' : 'choose the hero who'} won't exhaust to attack or defend this phase.`)
		if (!got) return 'wait'
		if (got[0] == null || !g.inst[got[0]]) return 'ok'
		const them = valour ? all.filter((h) => h.ctl === g.inst[got[0]].ctl) : [g.inst[got[0]]]
		for (const h of them) h.tireless = phaseKey(g)
		log(g, `${them.map((h) => nameOf(g, h.uid)).join(', ')} won't exhaust to attack or defend this phase.`)
		return 'ok'
	}
	if (what === 'bilbo') {
		const under = (id: string) => Object.values(g.inst).filter((i) => (i.zone === 'staging' || i.zone === 'active') && isLocation(g, i.uid) && !card(i.id).unique && stat(g, i.uid, 'threat') <= n(card(id).threat)).map((i) => i.uid)
		if (!job.picks[`${key}:dug`]) {
			job.picks[`${key}:dug`] = [1]
			g.encounter = shuffle([...g.encounter, ...g.encDiscard], g.rng)
			g.encDiscard = []
			g.found = []
			while (g.encounter.length && !g.found.length) {
				const id = g.encounter.shift()!
				g.encDiscard.push(id)
				if (card(id).type === 'Enemy') g.found.push(id)
			}
			log(g, g.found.length ? `Turned up: ${card(g.found[0]).name}.` : 'Nothing turned up.')
		}
		const id = g.found?.[0]
		if (!id || !under(id).length) return 'ok'
		const got = chooseCards(g, job, `${key}:loc`, under(id), 1, job.player, `${job.title}: tap a location to discard it (${card(id).name} joins the staging area), or none.`, true)
		if (!got) return 'wait'
		if (got[0] == null) return 'ok'
		log(g, `${nameOf(g, got[0])} is discarded; ${card(id).name} joins the staging area.`)
		removeInst(g, got[0], 'discard')
		job.steps = [...job.steps.slice(0, job.i + 1), { s: 'found', to: 'staging' }, ...job.steps.slice(job.i + 1)]
		return 'ok'
	}
	const p = job.player
	const P = g.players[p]
	switch (what) {
		case 'close': {
			const h = g.inst[job.hurt ?? -1]
			const most = Math.min(job.placed ?? 0, h?.damage ?? 0)
			if (!most) return 'ok'
			const ks = Array.from({ length: most }, (_, k) => most - k)
			const got = chooseCards(g, job, key, ks.map(() => h.uid), 1, p, `${job.title}: tap how much [damage] to cancel. Each player raises threat by the same amount.`, false, ks.map((k) => `-${k} [damage] / +${k} [threat]`))
			if (!got) return 'wait'
			const k = ks[Number(job.asked?.[`${key}:at`] ?? 0)] ?? most
			h.damage -= k
			log(g, `${nameOf(g, h.uid)}: ${k} damage cancelled.`)
			for (const q of active(g)) raiseThreat(g, q, k, `Doomed ${k}: ${job.title}`)
			return 'ok'
		}
		case 'discipline': {
			const h = g.inst[job.hurt ?? -1]
			const k = Math.min(2, job.placed ?? 0, h?.damage ?? 0)
			if (!k) return 'ok'
			h.damage -= k
			log(g, `${nameOf(g, h.uid)}: ${k} damage cancelled.`)
			return 'ok'
		}
		case 'hail': {
			const can = characters(g, p).filter((c) => !c.exhausted).map((c) => c.uid)
			const got = job.picks[key] ?? (g.queue.push({ kind: 'choose', title: job.title, text: 'Tap the characters to exhaust: 1 [damage] for each.', options: can, min: 1, max: can.length, player: p, key }), null)
			if (!got) return 'wait'
			for (const u of got) g.inst[u].exhausted = true
			job.x = got.length
			return 'ok'
		}
		case 'hailHit': {
			const got = chooseCards(g, job, key, hailTargets(g), 1, p, `${job.title}: tap the enemy to deal ${job.x ?? 0} [damage] to.`)
			if (!got) return 'wait'
			for (const u of got) dealDamage(g, u, job.x ?? 0, job.title)
			checkDeaths(g)
			return 'ok'
		}
		case 'heavy': {
			if (job.hurt != null && g.inst[job.hurt]) dealDamage(g, job.hurt, job.placed ?? 0, job.title)
			checkDeaths(g)
			return 'ok'
		}
		case 'weapon': {
			const got = chooseCards(g, job, key, weapons(g, p), 1, p, `${job.title}: tap the Weapon to exhaust.`)
			if (!got) return 'wait'
			for (const u of got) g.inst[u].exhausted = true
			return 'ok'
		}
		case 'cleaver': {
			const got = chooseCards(g, job, key, engagedWith(g, p).filter((u) => !hasKw(g, u, 'Immune to player card effects')), 1, p, `${job.title}: tap the enemy to damage.`)
			if (!got) return 'wait'
			for (const u of got) dealDamage(g, u, traitsOf(g, u).some((t) => bareName(t) === 'orc') ? 3 : 2, job.title)
			checkDeaths(g)
			return 'ok'
		}
		case 'flight': {
			const eagle = Object.values(CARDS).find((c) => c.type === 'Ally' && c.back === 'encounter' && c.name === 'Eagle of the North')
			if (!eagle || (P.eagles ?? 0) >= (eagle.limit ?? 3)) log(g, '(No set aside Eagle of the North is left.)')
			else {
				P.eagles = (P.eagles ?? 0) + 1
				g.encounter = shuffle([...g.encounter, eagle.id], g.rng)
				log(g, 'A set aside Eagle of the North is shuffled into the encounter deck.')
			}
			// Flight of the Eagles is removed from the game
			const at = P.discard.lastIndexOf(job.srcId!)
			if (at >= 0) P.discard.splice(at, 1)
			return 'ok'
		}
		case 'debt': {
			const us = job.that.filter((u) => g.inst[u]?.zone === 'play')
			if (us.length) (g.delayed ??= []).push({ at: 'refresh', job: { title: job.title, steps: [{ s: 'toHand', to: { r: 'that' } }], i: 0, src: null, player: p, that: us, picks: {} } })
			return 'ok'
		}
		case 'knife': {
			const ps = active(g)
			let who = ps[0]
			if (ps.length > 1) {
				const faces = ps.map((q) => heroes(g, q)[0]?.uid).filter((u) => u != null)
				const got = chooseCards(g, job, `${key}:player`, faces, 1, p, `${job.title}: tap a hero of the player you choose.`, false, faces.map((u) => pname(g, g.inst[u].ctl!)))
				if (!got) return 'wait'
				who = g.inst[got[0]].ctl!
			}
			const lore = ps.flatMap((q) => heroes(g, q)).filter((h) => h.res > 0 && hasIcon(g, h.uid, 'Lore'))
			const can = lore.reduce((t, h) => t + h.res, 0) >= 2 ? lore.map((h) => h.uid) : []
			const got = chooseCards(g, job, `${key}:pay`, can, 2, p, `${job.title}: tap Lore heroes to spend 2 resources, so ${pname(g, who)} draws a card for each enemy destroyed. Tap none to skip.`, true)
			if (!got) return 'wait'
			for (const e of engagedWith(g, who)) if (!hasKw(g, e, 'Immune to player card effects')) g.inst[e].mods.push({ stat: 'def', n: -1, until: 'phase' })
			log(g, `Enemies engaged with ${pname(g, who)} get -1 [defense] this phase.`)
			const [a, b] = got.map((u) => g.inst[u])
			if (a && (b || a.res >= 2)) {
				a.res -= b ? 1 : 2
				if (b) b.res -= 1
				g.players[who].knife = phaseKey(g)
			} else if (a) log(g, 'Not enough [lore] resources chosen: none spent.')
			return 'ok'
		}
	}
}
/** Vigilant Guard: set while it moves damage onto its own character. */
let guarding = false
/** Mighty Prowess: enemies sharing a Trait with the one destroyed. */
const kin = (g: Game, gone?: string) => {
	const traits = (card(gone ?? '')?.traits ?? '').split('.').map((t) => bareName(t.trim())).filter(Boolean)
	return Object.values(g.inst).filter((i) => (i.zone === 'staging' || i.zone === 'engaged') && isEnemy(g, i.uid) && !hasKw(g, i.uid, 'Immune to player card effects') && traitsOf(g, i.uid).some((t) => traits.includes(bareName(t)))).map((i) => i.uid)
}
/** Support of the Eagles */
const eagles = (g: Game) => Object.values(g.inst).filter((i) => i.zone === 'play' && typeOf(g, i.uid) === 'Ally' && traitsOf(g, i.uid).some((t) => bareName(t) === 'eagle')).map((i) => i.uid)
/** Great Cave-troll: "For each point of excess combat damage dealt by … remove 1 progress from the current quest." */
function trample(g: Game, enemy: number, uid: number) {
	if (!g.inst[enemy] || !g.inst[uid] || !/For each point of excess combat damage dealt by .+ remove 1 progress from the current quest/i.test(plain(sideDef(g, enemy).text))) return
	const q = g.inst[g.current ?? g.quest ?? -1]
	const k = Math.min(q?.progress ?? 0, g.inst[uid].damage - stat(g, uid, 'hp'))
	if (k <= 0) return
	q.progress -= k
	log(g, `${nameOf(g, enemy)}: ${k} progress removed from ${nameOf(g, q.uid)}.`)
}
/** Flight to the Ford: the Ring-bearer's life goes down; at 0 the players lose (An Evil Wound). */
function loseLife(g: Game, k: number) {
	if (g.life == null || k <= 0) return
	g.life = Math.max(0, g.life - k)
	log(g, `💔 The Ring-bearer's life is reduced by ${k} (${g.life} left).`)
	if (g.life <= 0 && Object.values(g.inst).some((i) => /If the Ring-bearer's life reaches zero, the players lose the game/i.test(plain(sideDef(g, i.uid).text)))) endGame(g, false, "The Ring-bearer's life reached zero.")
}
/** The Gates of Moria: the first player gets the Ring-bearer back from under Watcher in the Water, exhausted with 1 damage. */
function freeBearer(g: Game) {
	const t = g.taken
	if (!t) return
	g.taken = undefined
	for (const i of t.cards) {
		g.inst[i.uid] = i
		i.ctl = g.first
		if (i.zone !== 'play') continue
		if (t.guarded) {
			i.exhausted = false
			log(g, `💍 The Ring-bearer is free: ${pname(g, g.first)} gains control of ${nameOf(g, i.uid)}.`)
			continue
		}
		i.exhausted = true
		i.damage = 1
		log(g, `💍 ${pname(g, g.first)} takes control of ${nameOf(g, i.uid)}, exhausted with 1 damage.`)
	}
}
/** The hero with the Ring-bearer trait (or the one The One Ring is attached to). */
export function ringBearer(g: Game): number | null {
	const hs = Object.values(g.inst).filter((i) => isCharacter(g, i.uid) && i.zone === 'play')
	return hs.find((i) => traitsOf(g, i.uid).includes('Ring-bearer'))?.uid ?? hs.find((i) => attachments(g, i.uid).some((a) => bareName(card(a.id).name) === 'one ring'))?.uid ?? null
}
function heal(g: Game, uid: number, k: number | 'all') {
	const i = g.inst[uid]
	if (!i || !i.damage) return
	if (R.forbidden(g, 'heal', uid)) {
		log(g, `${nameOf(g, uid)} can't be healed.`)
		return
	}
	let h = k === 'all' ? i.damage : Math.min(k, i.damage)
	const had = i.healed?.round === g.round ? i.healed.n : 0
	const most = R.healCap(g, uid)
	if (most != null && h > most - had) {
		log(g, `No more than ${most} damage can be healed from ${nameOf(g, uid)} each round.`)
		h = Math.max(0, most - had)
		if (!h) return
	}
	i.healed = { round: g.round, n: had + h }
	i.damage -= h
	log(g, `${nameOf(g, uid)} heals ${h} damage.`)
	fire(g, { k: 'healed', uid, ...((i.owner ?? i.ctl) != null ? { player: (i.owner ?? i.ctl)! } : {}) })
}
/** A new attack: “for this attack” boosts and “once per attack” limits start over. */
function endAttack(g: Game) {
	for (const i of Object.values(g.inst)) {
		i.mods = i.mods.filter((m) => m.until !== 'attack')
		if (i.used) for (const k of Object.keys(i.used)) if (k.endsWith(':attack')) delete i.used[k]
	}
}
/** Destroyed characters and enemies leave play. */
function checkDeaths(g: Game, by: number[] = []) {
	for (const i of Object.values(g.inst)) {
		if (!g.inst[i.uid]) continue
		const hp = stat(g, i.uid, 'hp')
		if (i.damage <= 0 || hp <= 0 || i.damage < hp) continue
		// Dori may still take that damage
		if (g.jobs.some((j) => j.hurt === i.uid && j.i < j.steps.length && (isCharacter(g, i.uid) && /"offer"|"do":"close"|"do":"discipline"/.test(JSON.stringify(j.steps)) || /takeDamage|"unharmed"|"honour|"hound"|"guard"|"livery"/.test(JSON.stringify(j.steps))))) continue
		if (i.captive) {
			log(g, `☠ ${nameOf(g, i.uid)} is destroyed.`)
			tally(g, 'kill')
			tally(g, 'killHero')
			removeInst(g, i.uid, 'discard')
		} else if (R.stray(g, i)) {
			log(g, `☠ ${nameOf(g, i.uid)} is destroyed.`)
			removeInst(g, i.uid, 'discard')
		} else if (isCharacter(g, i.uid)) {
			const p = i.ctl!
			log(g, `☠ ${nameOf(g, i.uid)} is destroyed.`)
			tally(g, 'kill')
			tally(g, typeOf(g, i.uid) === 'Hero' ? 'killHero' : 'killAlly')
			const foe = g.fight?.defender === i.uid && by.includes(g.fight.attackers[0]) ? g.fight.attackers[0] : undefined
			fire(g, { k: 'destroyed', uid: i.uid, by, player: p, ...(foe != null ? { foe } : {}) })
			removeInst(g, i.uid, 'discard')
			if (!heroes(g, p).length && !g.players[p].out) eliminate(g, p, 'every hero is destroyed')
		} else if (isEnemy(g, i.uid) && !hasKw(g, i.uid, 'Indestructible')) {
			const nm = nameOf(g, i.uid)
			const vp = n(sideDef(g, i.uid).vp)
			const src = i.uid
			log(g, `⚔ ${nm} is destroyed${vp ? ` (+${vp} victory)` : ''}.`)
			const back = /would be destroyed, shuffle it (?:back )?into the encounter deck instead/i.test(plain(sideDef(g, src).text))
			if (!back) fire(g, { k: 'destroyed', uid: src, by, ...(g.inst[src].zone === 'engaged' ? { foeOf: g.inst[src].ctl! } : {}) })
			// "When Gollum is defeated, flip him to Smeagol and exhaust Smeagol."
			// (Gollum's Betrayal: "If Gollum is defeated, add him to the victory display. (Do not flip him over.)")
			const kept = nm === 'Gollum' && questSays(g, /If Gollum is defeated, add him to the victory display/i)
			if (!kept && /is defeated, flip him to Smeagol and exhaust Smeagol/i.test(plain(sideDef(g, src).text))) {
				flipCard(g, src, true)
				continue
			}
			removeInst(g, src, back ? 'deckShuffle' : vp || kept ? 'victory' : 'discard')
			// "The players must find and defeat X to win this game."
			const q = g.quest != null ? plain(sideDef(g, g.quest).text) : ''
			const m = /must (?:find and )?defeat (.+?) to win/i.exec(q)
			if (m && m[1].toLowerCase().replace(/^the /, '') === nm.toLowerCase().replace(/^the /, '')) endGame(g, true, `${nm} is defeated.`)
		}
	}
}

/** Gollum / Smeagol: the card turns over. Damage and other tokens are discarded and it counts as a new card in play, with the first player. */
function flipCard(g: Game, uid: number, exhaust = false) {
	const i = g.inst[uid]
	if (!i || !card(i.id).B) return
	const was = nameOf(g, uid)
	fire(g, { k: 'leaves', uid })
	for (const a of attachments(g, uid)) removeInst(g, a.uid, 'discard')
	g.encDiscard.push(...i.shadows)
	Object.assign(i, { side: i.side === 'A' ? 'B' : 'A', damage: 0, progress: 0, res: 0, shadows: [], mods: [], used: {}, gains: undefined, committed: false, poison: undefined, ko: undefined, exhausted: exhaust })
	log(g, `🔄 ${was} is now ${nameOf(g, uid)}${exhaust ? ', exhausted' : ''}.`)
	if (isCharacterType(typeOf(g, uid))) Object.assign(i, { zone: 'play', ctl: g.first })
	else engage(g, uid, g.first)
	fire(g, { k: 'enter', uid })
}
const twoFaced = (g: Game, showing: string) => Object.values(g.inst).find((i) => card(i.id).name === 'Gollum' && card(i.id).B?.name === 'Smeagol' && card(i.id).back !== 'player' && nameOf(g, i.uid) === showing)

// ───────────────────────────── setup ─────────────────────────────

/**
 * The Saga and Hobbit quests deal their own Fellowship / Baggins hero (Frodo, Aragorn, Bilbo) to the first player.
 * A deck that brings a copy of that hero too doesn't get it twice.
 */
function startingHeroes(ids: string[], dealt: [string, number, string][], p: number): string[] {
	const given = new Set(dealt.map(([id]) => card(id)).filter((c) => c.type === 'Hero').map((c) => c.name))
	const own = ids.filter((id) => !(/^(Fellowship|Baggins)$/.test(card(id).sphere ?? '') && given.has(card(id).name)))
	return own.length || p === 0 ? own : ids
}
export function newGame(s: GameSetup): Game {
	const g: Game = {
		v: 1,
		rng: { seed: s.seed >>> 0 || 1 },
		scenario: s.scenario,
		mode: s.mode,
		players: [],
		inst: {},
		next: 1,
		encounter: [],
		encDiscard: [],
		piles: {},
		questDeck: [],
		questDiscard: [],
		quest: null,
		active: null,
		victory: [],
		round: 0,
		phase: 'setup',
		first: 0,
		turn: 0,
		queue: [],
		jobs: [],
		log: [],
		engageSeq: 0,
		stage: 0,
	}
	const sc = DECKS[s.scenario]
	log(g, `${sc?.label ?? s.scenario} (${s.mode}) — ${s.players.length} player${s.players.length === 1 ? '' : 's'}.`)
	s.players.forEach((sp, p) => {
		const P: Player = { name: sp.name, deckName: sp.deck.name, deck: shuffle(sp.deck.cards, g.rng), hand: [], discard: [], threat: 0, heroes: startingHeroes(sp.deck.heroes, sc?.cards ?? [], p) }
		g.players.push(P)
		for (const id of startingHeroes(sp.deck.heroes, sc?.cards ?? [], p)) {
			const uid = addInst(g, id, 'play', p, p)
			P.threat += n(card(id).cost)
			if (s.mode === 'easy') g.inst[uid].res += 1
		}
		P.threat -= threatDiscount(P.heroes)
		for (let k = 0; k < 6 && P.deck.length; k++) P.hand.push(P.deck.shift()!)
		log(g, `${P.name} (${P.deckName}): starting threat ${P.threat}.`)
	})
	// the scenario, as DragnCards lays it out (setup cards already in the staging area / set aside)
	const PILE: Record<string, string> = {
		sharedSetAside: 'Set aside',
		sharedEncounterDeck2: 'Encounter deck 2',
		sharedEncounterDeck3: 'Encounter deck 3',
		sharedQuestDeck2: 'Quest deck 2',
		sharedBoons: 'Campaign cards',
		sharedMap: 'Map',
		sharedExtra1: 'Extra 1',
		sharedExtra2: 'Extra 2',
		sharedExtra3: 'Extra 3',
		sharedExtra4: 'Extra 4',
		sharedExtra5: 'Extra 5',
		sharedExtra6: 'Extra 6',
	}
	// Flight to the Ford: "Shuffle each burden card … into a Burden deck."
	const firstQuest = (sc?.cards ?? []).find(([id, , to]) => to === 'sharedQuestDeck' || to === 'sharedMainQuest')?.[0]
	if (firstQuest && /into a Burden deck/i.test(plain(card(firstQuest).text))) PILE.sharedEncounterDeck2 = 'Burden deck'
	// Journey to the Cross-roads: the Men of Harad lie facedown under it
	if (firstQuest && /facedown under The Cross-roads/i.test(plain(card(firstQuest).text))) PILE.sharedEncounterDeck2 = CROSSROADS
	// Shelob's Lair: "Set … The Great Spider encounter set aside"
	if (firstQuest && /The Great Spider encounter set aside/i.test(plain(card(firstQuest).text))) PILE.sharedEncounterDeck2 = 'The Great Spider'
	for (const [id, k, to] of sc?.cards ?? []) {
		for (let c = 0; c < k; c++) {
			if (to === 'sharedQuestDeck' || to === 'sharedMainQuest') g.questDeck.push(id)
			else if (to === 'sharedEncounterDeck') g.encounter.push(id)
			// the Nightmare card lies beside the quest with its rules (side B) up
			else if (to === 'sharedStagingArea') addInst(g, id, 'staging', null, null, card(id).type === 'Nightmare' && card(id).B ? 'B' : 'A')
			else if (to === 'sharedActiveLocation') g.active = addInst(g, id, 'active', null, null)
			// (Mount Doom's list has the Ring-bearer and the Ring beside the table)
			else if (to === 'player1Play1' || (to === 'sharedSetAside' && ((card(id).type === 'Hero' && card(id).sphere === 'Fellowship') || card(id).name === 'The One Ring'))) addInst(g, id, 'play', 0, 0)
			else if (to === 'playerNPlay1') for (let p = 0; p < s.players.length; p++) addInst(g, id, 'play', p, p)
			else if (to === 'playerNDeck') for (const P of g.players) P.deck = shuffle([...P.deck, id], g.rng)
			else (g.piles[PILE[to] ?? to] ??= []).push(id)
		}
	}
	for (const P of g.players) P.start = P.threat
	g.encounter = shuffle(g.encounter, g.rng)
	// Nightmare: "Place 1 Southron Warrior per player facedown under The Cross-roads"
	const more = Object.values(g.inst).map((i) => /Place 1 (.+?) per player facedown under The Cross-roads/i.exec(plain(sideDef(g, i.uid).text))?.[1]).find(Boolean)
	for (let k = more ? s.players.length : 0; k > 0; k--) {
		const at = (g.piles['Set aside'] ?? []).findIndex((id) => card(id).name === more)
		if (at >= 0) (g.piles[CROSSROADS] ??= []).push(...g.piles['Set aside'].splice(at, 1))
	}
	for (const k of ['Encounter deck 2', 'Burden deck', CROSSROADS]) if (g.piles[k]) g.piles[k] = shuffle(g.piles[k], g.rng)
	// "Setup: The first player claims The One Ring and attaches it to the Ring-bearer."
	const ring = Object.values(g.inst).find((i) => i.zone === 'play' && /claims The One Ring and attaches it to the Ring-bearer/i.test(plain(card(i.id).text)))
	const bearer = ring && ringBearer(g)
	if (ring && bearer != null) Object.assign(ring, { zone: 'attached', attachedTo: bearer })
	g.queue = g.players.map((_, p) => ({ kind: 'mulligan', player: p }) as Prompt)
	return g
}

/** Folco Boffin ("for each Hobbit hero you control") and Mirlonde ("each hero with a printed [lore] icon gets -1 threat cost"). */
function threatDiscount(ids: string[]): number {
	let k = 0
	for (const id of ids) {
		const t = plain(card(id).text)
		const trait = /gets -1 threat cost for each (\w+) hero you control/i.exec(t)?.[1]
		if (trait) k += ids.filter((h) => (card(h).traits ?? '').split('.').some((x) => x.trim() === trait)).length
		const icon = /Each hero you control with a printed \[(\w+)\] resource icon gets -1 threat cost/i.exec(t)?.[1]
		if (icon) k += ids.filter((h) => card(h).sphere?.toLowerCase() === icon.toLowerCase()).length
	}
	return k
}
/** Galdor of the Havens: discard any of the setup hand instead of a mulligan. */
export const canSiftHand = (g: Game, p: number) => heroes(g, p).some((h) => !R.isBlank(g, h) && /instead of taking a mulligan, you may discard any number of cards/i.test(plain(sideDef(g, h.uid).text)))

/** Journey to the Cross-roads: the facedown cards under The Cross-roads (from the top) and under The Black Gate. */
const CROSSROADS = 'Under The Cross-roads'
const BLACK_GATE = 'Under The Black Gate'
/** Henneth Annûn: "ignore the Forced effects on stage 1B and The Black Gate" while it is the active location. */
const hushed = (g: Game, uid: number) => (g.inst[uid].zone === 'quest' || nameOf(g, uid) === 'The Black Gate') && actives(g).some((u) => /ignore the Forced effects on stage 1B and The Black Gate/i.test(plain(sideDef(g, u).text)))
/** Can this card go under The Black Gate now? (The lowest one, if several fit.) */
function gateable(g: Game, r: Ref, job: Job): boolean {
	const ok = (u: number | null | undefined) => u != null && !!g.inst[u] && !R.forbidden(g, 'gate', u)
	if (r.r === 'self') return true
	if (r.r === 'attacker') return ok(job.attack)
	if (r.r !== 'most' && r.r !== 'each') return true
	const us = Object.keys(g.inst).map(Number).filter((u) => matches(g, u, r.f, job.player, job))
	if (r.r === 'each') return us.some(ok)
	const v = (u: number) => stat(g, u, r.stat as StatKey)
	return us.some((u) => ok(u) && us.every((x) => (r.low ? v(x) >= v(u) : v(x) <= v(u))))
}
/** `before`: effects of the old stage, which come first. */
function startQuestDeck(g: Game, before: Job[] = []) {
	const id = g.questDeck.shift()
	if (!id) return
	const uid = addInst(g, id, 'quest', null, null, 'A')
	g.quest = uid
	g.stage = n(card(id).cost) || g.stage + 1
	const next = [...before]
	const A = plain(card(id).text)
	const setup = /Setup:\s*(.*)$/i.exec(A)?.[1]
	if (setup && g.round === 0) {
		// DragnCards' scenario lists already did the card-placing part of setup
		const left = setupLeft(setup)
		log(g, `Setup: ${setup}`)
		if (left) next.push(effJob(g, `Setup: ${card(id).name}`, left, null, g.first, { srcId: id }))
		// Gollum lies in the staging area in DragnCards' lists: "Put Smeagol into play under the first player's control."
		const his = /Put Smeagol into play under the first player's control/i.test(setup) ? twoFaced(g, 'Gollum') : null
		if (his) Object.assign(his, { side: 'B', zone: 'play', ctl: g.first })
		// "Make Brake of Thorns the active location.": it's there already, but nothing has happened yet
		if (g.active != null && /Make .+? the active location/i.test(setup)) next.push(...collect(g, { k: 'active', uid: g.active }))
		// "Set Redhorn Pass … aside, out of play.": DragnCards has some of them on the table already
		for (const m of setup.matchAll(/\bSet (.+?) aside, out of play/g)) {
			const others = setup.replace(m[0], '')
			for (const i of Object.values(g.inst)) {
				const nm = nameOf(g, i.uid)
				if (!i.enc || !['staging', 'active'].includes(i.zone) || !m[1].includes(nm) || others.includes(nm)) continue
				removeInst(g, i.uid, 'gone')
				;(g.piles['Set aside'] ??= []).push(i.id)
			}
		}
	}
	const wr = abilities(card(id).text).find((a) => a.kind === 'whenRevealed')
	if (wr) next.push(effJob(g, `When Revealed: ${card(id).name}`, wr.body, null, g.first, { srcId: id }))
	next.push(...flipQuest(g))
	// side A's effect, then side B's: right away, before the phase goes on
	g.jobs.splice(running && g.jobs[0] === running ? 1 : 0, 0, ...next)
}
/** The part of a quest's Setup text that the prepared scenario list doesn't already cover. */
export function setupLeft(setup: string): string {
	const DONE = /^(?:then,? )?(?:search the encounter deck for|shuffle|remove .+ (?:into an? .+ deck|and set (?:it|them) aside)|set (?:.+ )?aside|add .+ to the staging area|make .+ the active location|remove .+ from the (?:encounter deck|game)|place .+ (?:in|into) the staging area|put .+ into play|each player (?:searches|puts|takes|adds) .+ (?:into play|set aside)|.+ (?:is|are) set aside|reveal and make .+ the active location|reveal (?:1|a|one) cop(?:y|ies) of .+ and (?:make it the active location|add (?:it|them) to the staging area)|(?:the )?first player takes control of|place .+ in the riddle area|each player may shuffle 1 copy (?:of )?Bilbo's Magic Ring into his deck|the players? (?:start|begins?) the game|players cannot|choose a player to be the first player)/i
	return sentences(setup)
		.map((x) => {
			// the list has the card there already, but not what goes on it
			const m = /^Add (.+?) to the staging area and (place \d+ (?:damage|resource) tokens?) on it\.?$/i.exec(x.trim())
			return m ? `P${m[2].slice(1)} on ${m[1]}.` : x
		})
		.filter((x) => !DONE.test(x.trim()))
		.join(' ')
		.trim()
}
function flipQuest(g: Game): Job[] {
	if (g.quest == null) return []
	const q = g.inst[g.quest]
	q.side = 'B'
	log(g, `📜 Quest stage ${g.stage}: ${nameOf(g, q.uid)}${sideDef(g, q.uid).qp != null ? ` (${sideDef(g, q.uid).qp} quest points)` : ''}.`)
	q.res = kwNum(g, q.uid, 'Time')
	const out = collect(g, { k: 'stageNew', uid: q.uid, n: g.stage })
	const wr = abilities(sideDef(g, q.uid).text).find((a) => a.kind === 'whenRevealed')
	if (wr) out.push(effJob(g, `When Revealed: ${nameOf(g, q.uid)}`, wr.body, q.uid, g.first, {}))
	return out
}

// ───────────────────────────── jobs ─────────────────────────────

function effJob(g: Game, title: string, body: string, src: number | null, player: number, extra: Partial<Job> & { srcId?: string; shadow?: boolean }): Job {
	const id = extra.srcId ?? (src != null ? g.inst[src]?.id : undefined)
	const c = id ? card(id) : undefined
	const steps = parseEffect(body, { name: src != null ? nameOf(g, src) : c?.name ?? '', x: R.definesX(src != null ? sideDef(g, src) : c) || (!!c && paysX(c.id)), shadow: extra.shadow, players: active(g).length, player: c?.back === 'player' })
	const { shadow: _s, ...rest } = extra
	void _s
	return { title, steps, i: 0, src, player, that: [], picks: {}, ...rest, srcId: id }
}
/** An event that costs X, where X is just what you pay. */
const paysX = (id: string) => card(id).type === 'Event' && card(id).cost === 'X' && !R.definesX(card(id))
const sys = (k: SysJob, player = 0): Job => ({ title: k.k, steps: [], i: 0, src: null, player, that: [], picks: {}, sys: k })
function addJob(g: Game, j: Job, where: 'front' | 'end' = 'end') {
	if (where === 'front') g.jobs.unshift(j)
	else g.jobs.push(j)
}

function whoList(g: Game, w: Who, job: Job): number[] | null {
	switch (w) {
		case 'you':
		case 'controller':
			return [job.player]
		case 'that':
			return [job.who ?? job.player]
		case 'defending':
			return [g.combat?.player ?? job.player]
		case 'first':
			return [g.first]
		case 'each':
			return active(g)
		case 'eachOther':
			return active(g).filter((p) => p !== job.player)
		case 'highest': {
			const ps = active(g)
			const top = Math.max(...ps.map((p) => g.players[p].threat))
			return [ps.find((p) => g.players[p].threat === top) ?? g.first]
		}
		case 'choose': {
			const ps = active(g)
			if (ps.length === 1) return ps
			const key = `${job.i}:player`
			if (job.picks[key]) return job.picks[key]
			g.queue.push({ kind: 'choosePlayer', title: job.title, text: 'Choose a player.', options: ps, player: job.player, key })
			return null
		}
	}
}

const bareName = (x: string) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’`]/g, "'").replace(/^the /, '').replace('pillard', 'pillared')
/** "Immune to non-[fellowship] player card effects.": the one sphere that still works. */
const notFrom = (g: Game, uid: number) => /Immune to non-\[(\w+)\] player card effects/i.exec(`${sideDef(g, uid).kw ?? ''} ${sideDef(g, uid).text ?? ''}`)?.[1].toLowerCase()
/** A player card's effect can't touch cards that are immune to them. */
const immuneTo = (g: Game, uid: number, job: Job) => {
	const id = job.srcId ?? (job.src != null ? g.inst[job.src]?.id : undefined)
	// Nightmare: "Each captive is immune to player card effects."
	if (id && card(id).back === 'player' && g.inst[uid].captive) return Object.values(g.inst).some((i) => typeOf(g, i.uid) === 'Nightmare' && /Each captive is immune to player card effects/i.test(plain(sideDef(g, i.uid).text)))
	if (id && card(id).back === 'player' && R.stray(g, g.inst[uid])) return true
	const but = notFrom(g, uid)
	if (id && but && card(id).back === 'player') return (card(id).sphere ?? '').toLowerCase() !== but
	return !!id && card(id).back === 'player' && g.inst[uid].enc && hasKw(g, uid, 'Immune to player card effects')
}
export function matches(g: Game, uid: number, f: Filter, you: number, job?: Job): boolean {
	const i = g.inst[uid]
	if (!i) return false
	const t = typeOf(g, uid)
	if (f.minRes && i.res < f.minRes) return false
	// Captive heroes are in play: "a hero" can be one of them, "a hero you control" can't
	const held = !!i.captive && !!job
	switch (f.type) {
		case 'character':
			if (!isCharacter(g, uid) && !held) return false
			break
		case 'hero':
			if ((!isCharacter(g, uid) && !held) || !/Hero/.test(t)) return false
			break
		case 'ally':
			if (!(isCharacter(g, uid) || (f.zone === 'staging' && R.stray(g, i))) || !/Ally/.test(t)) return false
			break
		case 'enemy':
			if (!isEnemy(g, uid)) return false
			break
		case 'location':
			if (!isLocation(g, uid)) return false
			break
		case 'attachment':
			if (i.zone !== 'attached' || i.captive) return false
			break
		case 'treachery':
			if (t !== 'Treachery') return false
			break
		case 'event':
			return false
		case 'side quest':
		case 'quest':
			if (!t.toLowerCase().endsWith(f.type)) return false
			break
		case 'objective':
			if (!/Objective/.test(t)) return false
			break
		default:
			if ((i.zone === 'quest' || isExtraStage(g, uid)) && !f.name) return false
	}
	const ctl = i.captive ? null : i.zone === 'attached' ? (i.ctl ?? (i.attachedTo != null ? g.inst[i.attachedTo]?.ctl : null)) : i.ctl
	// Bolg, Watcher in the Water: in the staging area, but counted as engaged
	const far = f.zone === 'engaged' && i.zone === 'staging' && isEnemyType(t) && (f.ctl === 'you' ? engaged(g, you) : farEngaged(g)).some((e) => e.uid === uid)
	if (f.ctl === 'you' && ctl !== you && !far) return false
	if (f.onHost && (job?.src == null || i.attachedTo == null || i.attachedTo !== g.inst[job.src]?.attachedTo)) return false
	if (f.apart && i.zone === 'engaged' && ctl === you) return false
	if (f.ctl === 'defending' && ctl !== (g.combat?.player ?? you)) return false
	if (f.exhausted && !i.exhausted) return false
	if (f.ready && i.exhausted) return false
	if (f.committed && !i.committed) return false
	if (f.damaged && !i.damage) return false
	if (f.poisoned && !i.poison) return false
	if (f.ko != null && !!i.ko !== f.ko) return false
	if (f.zone === 'staging' && i.zone !== 'staging') return false
	if (f.noProgress && i.progress) return false
	if (f.zone === 'loose' && i.zone === 'engaged') return false
	if (f.with && !attachments(g, uid).some((a) => new RegExp(`\\b${f.with!.trait}\\b`, 'i').test(`${sideDef(g, a.uid).traits ?? ''} ${nameOf(g, a.uid)}`))) return false
	if (f.zone === 'engaged' && i.zone !== 'engaged' && !far) return false
	if (f.unique && !card(i.id).unique) return false
	if (f.nonObjective && /Objective/.test(t)) return false
	if (f.trait) {
		const want = f.trait.toLowerCase().split('|')
		if (!traitsOf(g, uid).some((x) => want.includes(x.toLowerCase())) && !(f.orName && bareName(nameOf(g, uid)) === f.orName)) return false
	}
	if (f.sphere && sideDef(g, uid).sphere !== f.sphere) return false
	if (f.kw && !hasKw(g, uid, f.kw)) return false
	if (f.other && job?.src === uid) return false
	if (f.name && bareName(nameOf(g, uid)) !== bareName(f.name)) return false
	if (f.common && card(i.id).unique) return false
	if (f.first && ctl !== g.first) return false
	if (f.otherSphere && sphereOf(i.id) === f.otherSphere) return false
	if (f.otherTrait && traitsOf(g, uid).includes(f.otherTrait)) return false
	if (f.not && bareName(nameOf(g, uid)) === bareName(f.not)) return false
	if (f.without && attachments(g, uid).some((a) => (f.without!.name ? bareName(nameOf(g, a.uid)) === bareName(f.without!.name === 'this' && job?.srcId ? card(job.srcId).name : f.without!.name) : new RegExp(`\\b${f.without!.trait}\\b`, 'i').test(`${sideDef(g, a.uid).traits ?? ''} ${nameOf(g, a.uid)}`)))) return false
	if (f.nonTrait && traitsOf(g, uid).includes(f.nonTrait)) return false
	if (f.nonSphere && sideDef(g, uid).sphere === f.nonSphere) return false
	if (f.statIs) {
		const v = stat(g, uid, f.statIs.stat)
		if (f.statIs.op === '=' ? v !== f.statIs.n : f.statIs.op === '<=' ? v > f.statIs.n : v < f.statIs.n) return false
	}
	// "Immune to player card effects"
	if (job && immuneTo(g, uid, job)) return false
	if (f.notCommitted && i.committed) return false
	if (f.threatAtLeast != null && (ctl == null || (g.players[ctl]?.threat ?? 0) < f.threatAtLeast)) return false
	void job
	return true
}

function chooseCards(g: Game, job: Job, key: string, options: number[], k: number, chooser: number, text: string, optional = false, notes?: string[]): number[] | null {
	if (job.picks[key]) return job.picks[key]
	if (!options.length) return []
	if (options.length <= k && !optional) return options
	g.queue.push({ kind: 'choose', title: job.title, text, options, min: optional ? 0 : Math.min(k, options.length), max: k, player: chooser, key, ...(notes ? { notes } : {}) })
	return null
}

/** Resolves a reference to card uids (null = waiting for a choice). */
function refs(g: Game, r: Ref, job: Job, key: string, verb: string, k?: number): number[] | null {
	const all = Object.keys(g.inst).map(Number)
	switch (r.r) {
		case 'self':
			return job.src != null && g.inst[job.src] ? [job.src] : []
		case 'it': {
			const u = job.that.filter((u) => g.inst[u])
			// shadow effects: "it" is the attacker
			if (!u.length && job.attack != null && g.inst[job.attack]) return [job.attack]
			return u.length ? u.slice(0, 1) : job.src != null && g.inst[job.src] ? [job.src] : []
		}
		case 'stage':
			return all.filter((u) => typeOf(g, u) === 'Quest' && n(sideDef(g, u).cost) === r.n)
		case 'that':
			return job.that.filter((u) => g.inst[u])
		case 'attached': {
			const a = job.src != null ? g.inst[job.src]?.attachedTo : null
			return a != null && g.inst[a] ? [a] : []
		}
		case 'attacker':
			return job.attack != null && g.inst[job.attack] ? [job.attack] : []
		case 'defender': {
			if (job.defenders) return chooseCards(g, job, `${key}:defender`, job.defenders.filter((u) => g.inst[u]?.exhausted), 1, job.player, `${job.title}: tap the defender to ${verb}.`)
			const d = (job as Job & { defender?: number | null }).defender
			return d != null && g.inst[d] ? [d] : []
		}
		case 'active': {
			const us = actives(g)
			return r.each ? us : chooseCards(g, job, `${key}:active`, us, 1, g.first, `${job.title}: choose an active location to ${verb}.`)
		}
		case 'ringBearer': {
			const u = ringBearer(g)
			return u != null ? [u] : []
		}
		case 'quest':
			return g.quest != null ? [g.quest] : []
		case 'named': {
			const want = bareName(r.name)
			return all.filter((u) => bareName(nameOf(g, u)) === want).slice(0, 1)
		}
		case 'most': {
			const opts = all.filter((u) => matches(g, u, r.f, job.player, job))
			const num = (u: number) => (r.stat === 'cost' ? n(sideDef(g, u).cost) : r.stat === 'res' ? g.inst[u].res : r.stat === 'atts' ? attachments(g, u).length : r.stat === 'poison' ? g.inst[u].poison ?? 0 : r.printed ? n((sideDef(g, u) as unknown as Record<string, number>)[r.stat]) : stat(g, u, r.stat))
			const best = opts.length ? (r.low ? Math.min(...opts.map(num)) : Math.max(...opts.map(num))) : 0
			return chooseCards(g, job, `${key}:most`, opts.filter((u) => num(u) === best), 1, g.first, `${job.title}: choose one to ${verb}.`)
		}
		case 'each':
			return all.filter((u) => matches(g, u, r.f, job.player, job))
		case 'choose': {
			const by = r.by ?? 'you'
			const ps = by === 'each' ? active(g) : whoList(g, by, job)
			if (!ps) return null
			const out: number[] = []
			for (const p of ps) {
				const opts = all.filter((u) => matches(g, u, r.f, p, job))
				const got = chooseCards(g, job, `${key}:${p}`, opts, k ?? r.n ?? 1, p, `${ps.length > 1 ? `${pname(g, p)}: ` : ''}choose ${describe(r.f, k ?? r.n ?? 1)} to ${verb}.`)
				if (!got) return null
				out.push(...got)
			}
			return out
		}
	}
}
function describe(f: Filter, k: number): string {
	const noun = f.type ?? 'card'
	const adj = [f.exhausted && 'exhausted', f.ready && 'ready', f.damaged && 'damaged', f.committed && 'questing', f.trait].filter(Boolean).join(' ')
	return `${k === 1 ? 'a' : k} ${adj ? adj + ' ' : ''}${noun}${k === 1 ? '' : 's'}${f.ctl === 'you' ? ' you control' : f.ctl === 'defending' ? ' the defending player controls' : ''}`
}

const attrMatch = (x: Attr, a: string, b: string): boolean => {
	const A = card(a)
	const B = card(b)
	if (x === 'title') return A.name === B.name
	if (x === 'trait') return (A.traits ?? '').split('.').some((t) => t.trim() && (B.traits ?? '').split('.').some((u) => u.trim() === t.trim()))
	return (A as unknown as Record<string, unknown>)[x] === (B as unknown as Record<string, unknown>)[x]
}
/** "Burgle: … He may discard 2 cards from his hand that match the revealed card's cost and type." */
function burgleOf(id: string): { n: number; on: Attr[] } | null {
	const m = /Burgle:.*?discard (\d+) cards? from his hand that match(?:es)? the revealed card's ([^.]+)/is.exec(`${plain(card(id).text)} ${plain(card(id).shadow)}`.replace(/[’`]/g, "'"))
	return m && { n: Number(m[1]), on: (['sphere', 'type', 'cost'] as const).filter((x) => m[2].includes(x)) }
}
const tally = (g: Game, k: Tally, n = 1) => {
	const t = (g.tally ??= {})
	t[k] = (t[k] ?? 0) + n
}
/** A condition about the effect being carried out (the attack, what it has done so far), or about the table. */
function jobCond(g: Game, job: Job, c: C): boolean {
	const x = c.x
	const ok = (() => {
		switch (x.c) {
			case 'undefended':
				return !!job.undefended
			case 'did':
				return (g.tally?.[x.what] ?? 0) > (job.base?.[x.what] ?? 0)
			case 'found': {
				const id = g.found?.[g.found.length - 1]
				if (!id || !R.printed(card(id), x.f)) return false
				return x.cost == null || (x.op === '<=' ? n(card(id).cost) <= x.cost : n(card(id).cost) >= x.cost)
			}
			case 'cmp': {
				const [a, b] = [numberNow(g, x.a, job), numberNow(g, x.b, job)]
				return x.op === '<' ? a < b : a > b
			}
			case 'fighter': {
				const u = (x.who === 'attacker' ? refs(g, { r: 'attacker' }, job, '', '') : x.who === 'defender' ? refs(g, { r: 'defender' }, job, '', '') : job.that)?.[0]
				const i = u != null ? g.inst[u] : undefined
				if (!i) return false
				if (x.s === 'fresh') return i.engagedAt === g.round
				if (x.s) return x.s === 'ready' ? !i.exhausted : x.s === 'exhausted' ? i.exhausted : x.s === 'damaged' ? i.damage > 0 : x.s === 'questing' ? !!i.committed : i.zone === 'staging'
				return !x.f || matches(g, i.uid, x.f, job.player, job)
			}
			default:
				return forPlayer(g, job, () => fromCard(g, job, (u) => R.holds(g, u, { cond: [{ x }] })))
		}
	})()
	return ok !== !!c.not
}
/** The card an effect comes from, on the table or not. */
const fromCard = <T,>(g: Game, job: Job, f: (uid: number) => T): T => (job.src != null && g.inst[job.src] ? f(job.src) : job.srcId ? R.asIf(g, job.srcId, job.player, f, job.last) : f(-1))
const numberNow = (g: Game, a: Amt, job: Job): number => {
	if (typeof a === 'number') return a
	R.about.x = job.x
	R.about.that = job.that
	R.about.attacker = job.attack
	R.about.lost = job.lost
	R.about.placed = job.placed
	R.about.gone = job.gone
	R.about.found = g.found ?? []
	return forPlayer(g, job, () => fromCard(g, job, (u) => R.amountOf(g, u, a)))
}
/** "Each player … characters he controls": counted for the player it's carried out for, not for whoever has the card. */
const forPlayer = <T,>(g: Game, job: Job, f: () => T): T => {
	const was = R.about.at
	R.about.at = job.src != null && g.inst[job.src] ? { src: job.src, p: job.player } : undefined
	try {
		return f()
	} finally {
		R.about.at = was
	}
}
/** Runs one step. 'ok' = go on, 'wait' = a prompt is up. */
function runStep(g: Game, s0: Step, job: Job): 'ok' | 'wait' {
	const key = String(job.i)
	// numbers that depend on the table are worked out now
	const s = ('n' in s0 && typeof s0.n === 'object' ? { ...s0, n: Math.max(numberNow(g, s0.n as Amt, job), 'what' in s0 || s0.s === 'threat' || s0.s === 'mod' ? -999 : 0) } : s0) as Fixed
	const und = !!job.undefended
	switch (s.s) {
		case 'note':
			if (s.text) log(g, s.text)
			return 'ok'
		case 'manual':
			if (job.picks[key]) return 'ok'
			g.queue.push({ kind: 'manual', title: job.title, text: s.text, player: job.player, src: job.srcId })
			job.picks[key] = [1]
			return 'wait'
		case 'draw': {
			const ps = whoList(g, s.who, job)
			if (!ps) return 'wait'
			for (const p of ps) draw(g, p, s.n, `draws (${job.title})`)
			return 'ok'
		}
		case 'threat': {
			const ps = whoList(g, s.who, job)
			if (!ps) return 'wait'
			const k = und && (s as { alt?: number }).alt != null ? (s as { alt?: number }).alt! : s.n
			for (const p of ps) raiseThreat(g, p, k, job.title)
			return 'ok'
		}
		case 'resource': {
			const us = refs(g, s.to, job, key, 'add resources to')
			if (!us) return 'wait'
			for (const u of us) {
				if (R.forbidden(g, 'gain', u) || (g.inst[u].ctl != null && R.barred(g, 'gain', g.inst[u].ctl!))) {
					log(g, `${nameOf(g, u)} can't gain resources.`)
					continue
				}
				g.inst[u].res += s.n
				log(g, `${nameOf(g, u)} gains ${s.n} resource${s.n === 1 ? '' : 's'}.`)
				if (s.n > 0) fire(g, { k: 'gained', uid: u })
			}
			job.that = us
			return 'ok'
		}
		case 'damage': {
			const us = refs(g, s.to, job, key, 'deal damage to')
			if (!us) return 'wait'
			const k = Math.max(0, (und && s.alt != null ? numberNow(g, s.alt, job) : s.n) - (s.cut ? Number(job.asked?.[`cut`] ?? 0) : 0))
			for (const u of us) dealDamage(g, u, k, job.title, job.src != null ? [job.src] : [])
			job.that = us
			checkDeaths(g)
			return 'ok'
		}
		case 'heal': {
			const us = refs(g, s.to, job, key, 'heal')
			if (!us) return 'wait'
			for (const u of us) heal(g, u, s.n)
			job.that = us
			return 'ok'
		}
		case 'ready':
		case 'exhaust': {
			const k = s.s === 'exhaust' && und && s.alt != null ? s.alt : undefined
			const r = s.to.r === 'choose' ? { ...s.to, f: { ...s.to.f, ...(s.s === 'ready' ? { exhausted: true } : { ready: true }) } } : s.to
			const us = refs(g, r, job, key, s.s, k)
			if (!us) return 'wait'
			for (const u of us) {
				if (!g.inst[u] || g.inst[u].exhausted === (s.s === 'exhaust')) continue
				// "Ready an unconscious character": effects aimed at unconscious characters still work
				const forKo = r.r === 'choose' && r.f.ko === true
				if (s.s === 'ready') {
					if (forKo || !R.forbidden(g, 'ready', u)) g.inst[u].ko = false
				}
				if (s.s === 'ready' && !forKo && (R.forbidden(g, 'ready', u) || (job.srcId && card(job.srcId).back === 'player' && R.forbidden(g, 'readyCard', u)))) {
					log(g, `${nameOf(g, u)} can't ready.`)
					continue
				}
				g.inst[u].exhausted = s.s === 'exhaust'
				tally(g, 'exhaust')
				log(g, `${nameOf(g, u)} is ${s.s === 'exhaust' ? 'exhausted' : 'readied'}.`)
				fire(g, { k: s.s, uid: u })
			}
			job.that = us
			return 'ok'
		}
		case 'mod': {
			const us = refs(g, s.to, job, key, 'give it the change')
			if (!us) return 'wait'
			const k = und && s.alt != null ? numberNow(g, s.alt, job) : s.n
			for (const u of us) {
				g.inst[u].mods.push({ stat: s.stat, n: k, until: s.until })
				log(g, `${nameOf(g, u)} gets ${k >= 0 ? '+' : ''}${k} ${STAT_LABEL[s.stat]} ${s.until === 'attack' ? 'for this attack' : `until the end of the ${s.until}`}.`)
			}
			job.that = us
			return 'ok'
		}
		case 'progress': {
			const us = refs(g, s.to, job, key, 'place progress on')
			if (!us) return 'wait'
			const mine = !!job.srcId && card(job.srcId).back === 'player'
			for (const u of us)
				if ((s.to.r === 'quest' && !s.bypass) || s.first) onQuest(g, s.n, false, mine, s.first ? u : undefined)
				else if (mine && besieged(g, u)) log(g, `Assault: player card effects can't place progress on ${nameOf(g, u)}.`)
				else addProgress(g, u, s.n)
			return 'ok'
		}
		case 'unprogress': {
			const us = refs(g, s.to, job, key, 'remove progress from')
			if (!us) return 'wait'
			for (const u of us) {
				const i = g.inst[u]
				const k = s.n === 'all' ? i.progress : Math.min(i.progress, s.n)
				i.progress -= k
				log(g, `${k} progress removed from ${nameOf(g, u)}.`)
			}
			return 'ok'
		}
		case 'discard': {
			const us = refs(g, s.to, job, key, 'discard')
			if (!us) return 'wait'
			// "Remove Will of the West from the game." (the event just played)
			if (s.gone && s.to.r === 'self' && job.src == null && job.srcId) {
				const pile = g.players[job.player].discard
				const k = pile.lastIndexOf(job.srcId)
				if (k >= 0) pile.splice(k, 1)
				log(g, `${card(job.srcId).name} is removed from the game.`)
			}
			for (const u of us) {
				if (!g.inst[u]) continue // left with a card before it
				log(g, `${nameOf(g, u)} is discarded.`)
				;(job.lost ??= []).push(g.inst[u].id)
				const own = isCharacter(g, u) && isHero(g, u) ? g.inst[u].ctl : null
				removeInst(g, u, s.gone && g.inst[u].enc ? 'gone' : 'discard', true)
				if (own != null && !heroes(g, own).length && !g.players[own].out) eliminate(g, own, 'no heroes are left')
				if (s.gone && job.srcId) {
					const pile = g.players[job.player].discard
					const k = pile.lastIndexOf(job.srcId)
					if (k >= 0) pile.splice(k, 1)
				}
			}
			return 'ok'
		}
		case 'toHand': {
			const us = refs(g, s.to, job, key, 'return to your hand')
			if (!us) return 'wait'
			for (const u of us) {
				log(g, `${nameOf(g, u)} returns to its owner's hand.`)
				removeInst(g, u, 'hand')
			}
			return 'ok'
		}
		case 'pay': {
			let left = s.n
			for (const h of purse(g, job.player, s.sphere).sort((a, b) => b.res - a.res)) {
				const k = Math.min(left, h.res)
				h.res -= k
				if (k) h.paidRound = g.round
				left -= k
				if (k && sideDef(g, h.uid).sphere === 'Baggins') bagginsGone(g, k)
				if (k) log(g, `${nameOf(g, h.uid)} spends ${k} resource${k === 1 ? '' : 's'}.`)
			}
			return 'ok'
		}
		case 'discardHand': {
			const ps = whoList(g, s.who, job)
			if (!ps) return 'wait'
			for (const p of ps) {
				const k2 = `${key}:${p}`
				if (job.picks[k2]) continue
				const can = g.players[p].hand.filter((id) => handFits(id, s.what))
				if (!can.length) continue
				g.queue.push({ kind: 'search', player: p, title: `${job.title}: discard ${Math.min(s.n, can.length)} ${s.what ? s.what + ' ' : ''}card${s.n === 1 ? '' : 's'} from your hand`, cards: can, from: 'hand', pick: Math.min(s.n, can.length), to: 'discard', key: k2, rest: 'keep' })
				return 'wait'
			}
			return 'ok'
		}
		case 'discardEvents': {
			const ps = whoList(g, s.who, job)
			if (!ps) return 'wait'
			for (const p of ps) {
				const P = g.players[p]
				const ev = P.hand.filter((id) => card(id).type === 'Event')
				P.hand = P.hand.filter((id) => card(id).type !== 'Event')
				P.discard.push(...ev)
				handGone(g, p, ev)
				log(g, `${pname(g, p)} discards ${ev.length} event${ev.length === 1 ? '' : 's'}.`)
			}
			return 'ok'
		}
		case 'discardRandom': {
			const ps = whoList(g, s.who, job)
			if (!ps) return 'wait'
			for (const p of ps) {
				const P = g.players[p]
				if (!job.sub || job.player === turnOrder(g)[0]) g.binned = []
				const gone: string[] = []
				for (let k = 0; k < s.n && P.hand.length; k++) {
					const [id] = P.hand.splice(pick(P.hand.length, g.rng), 1)
					P.discard.push(id)
					gone.push(id)
					;(g.binned ??= []).push(id)
					tally(g, 'discard')
					log(g, `${pname(g, p)} discards ${card(id).name} at random.`)
				}
				handGone(g, p, gone)
			}
			return 'ok'
		}
		case 'reveal': {
			let k = s.perPlayer ? s.n * active(g).length : s.eachOther ? active(g).length - 1 : s.n
			if (s.bilbo) {
				// "Bilbo Baggins may spend X resources to reduce the total number of encounter cards revealed by X. (To a minimum of 1.)"
				const k2 = `${key}:bilbo`
				const b = Object.values(g.inst).find((i) => bareName(nameOf(g, i.uid)) === bareName('Bilbo Baggins') && isCharacter(g, i.uid) && i.ctl != null)
				let most = Math.min(b?.res ?? 0, k - 1)
				// Nightmare: "no more than X resources may be spent from Bilbo Baggins's resource pool"
				if (Object.values(g.inst).some((i) => /no more than X resources may be spent from Bilbo Baggins/i.test(plain(sideDef(g, i.uid).text)))) most = Math.min(most, active(g).length)
				if (b && most > 0) {
					if (job.asked?.[k2] == null) {
						g.queue.push({ kind: 'ask', title: job.title, text: `Bilbo Baggins may spend resources to reveal fewer encounter cards (${k} now).`, player: b.ctl!, key: k2, options: Array.from({ length: most + 1 }, (_, x) => (x ? `Spend ${x}: reveal ${k - x}` : `Spend none: reveal ${k}`)) })
						return 'wait'
					}
					const x = Math.min(Number(job.asked[k2]) || 0, most)
					if (x) {
						b.res -= x
						if (x) b.paidRound = g.round
						bagginsGone(g, x)
						k -= x
						log(g, `Bilbo Baggins spends ${x} resource${x === 1 ? '' : 's'}: ${k} encounter card${k === 1 ? '' : 's'} revealed.`)
					}
				}
			}
			const ps = s.perPlayer || s.eachOther ? active(g).filter((p) => !s.eachOther || p !== job.player) : [job.player]
			const add: Job[] = []
			for (let c = 0; c < k; c++) add.push(sys({ k: 'reveal', player: ps[c % ps.length] }, ps[c % ps.length]))
			g.jobs.splice(1, 0, ...add)
			return 'ok'
		}
		case 'surge':
			g.jobs.splice(1, 0, ...surged(g, job.player))
			log(g, `${job.title}: surge.`)
			return 'ok'
		case 'shuffleEnc':
			g.encounter = shuffle(g.encounter, g.rng)
			return 'ok'
		case 'shuffleDiscardIn':
			g.encounter = shuffle([...g.encounter, ...g.encDiscard], g.rng)
			g.encDiscard = []
			log(g, 'The encounter discard pile is shuffled into the encounter deck.')
			return 'ok'
		case 'toStaging': {
			const us = refs(g, s.to, job, key, 'return to the staging area')
			if (!us) return 'wait'
			for (const u of us) toStaging(g, u)
			return 'ok'
		}
		case 'engage': {
			const us = refs(g, s.to, job, key, 'engage')
			if (!us) return 'wait'
			const ps = whoList(g, s.who, job)
			if (!ps) return 'wait'
			// already engaged with that player: nothing happens (Goblin Follower would set itself off for ever)
			for (const u of us) if (!(g.inst[u].zone === 'engaged' && g.inst[u].ctl === ps[0])) engage(g, u, ps[0])
			return 'ok'
		}
		case 'attachSelf': {
			// ("Limit 1 per enemy": one that has a copy already can't be chosen)
			const free = s.limit && s.to.r === 'choose' && job.srcId ? { ...s.to, f: { ...s.to.f, without: { name: card(job.srcId).name } } } : s.to
			const us = s.struck ? (g.struck ?? []).filter((u) => g.inst[u] && isHero(g, u)).slice(0, 1) : refs(g, free, job, key, `attach ${job.title.replace(/^When Revealed: /, '')} to`)
			if (!us) return 'wait'
			if (!us.length || !job.srcId) return 'ok'
			job.that = us
			// "Limit 1 per hero."
			if ((s.limit || /"Limit 1 per (?:hero|enemy|character)/i.test(plain(card(job.srcId).text))) && attachments(g, us[0]).some((a) => bareName(card(a.id).name) === bareName(card(job.srcId!).name))) {
				log(g, `${nameOf(g, us[0])} already has ${card(job.srcId).name}.`)
				return 'ok'
			}
			// "Shadow: If attacking enemy is the Balrog, attach Fiery Whip to it": it stops being his shadow card
			const sh = job.fx === 'shadow' && job.attack != null ? g.inst[job.attack]?.shadows : undefined
			const dealt = sh ? sh.indexOf(job.srcId) : -1
			if (sh && dealt >= 0) sh.splice(dealt, 1)
			const k = dealt >= 0 ? -1 : g.encDiscard.lastIndexOf(job.srcId)
			const here = job.src != null && g.inst[job.src] && job.src !== us[0] ? job.src : null
			if (here == null && k >= 0) g.encDiscard.splice(k, 1)
			const uid = here ?? addInst(g, job.srcId, 'attached', null, null)
			if (here != null) {
				g.inst[here].zone = 'attached'
				if (g.active === here) g.active = null
			}
			tally(g, 'attach')
			const from = g.inst[uid].attachedTo
			g.inst[uid].attachedTo = us[0]
			g.inst[uid].ctl = g.inst[us[0]].ctl
			log(g, `${card(job.srcId).name} is attached to ${nameOf(g, us[0])}.`)
			if (from !== us[0]) fire(g, { k: 'attached', uid, host: us[0] })
			return 'ok'
		}
		case 'ownLocation': {
			// during setup the prepared list has every different location in the staging area: each player keeps one
			// (the ones the quest itself puts there don't count: Mount Doom)
			const fixed = (i: Inst) => job.srcId != null && [...plain(card(job.srcId).text).matchAll(/\bAdd ([^.]+?) to the staging area/g)].some((m) => m[1].includes(nameOf(g, i.uid)))
			if (g.round > 0 || (!job.picks[`${key}:${turnOrder(g)[0]}`] && staging(g).filter((i) => isLocation(g, i.uid) && !fixed(i)).length < 2)) {
				job.steps.splice(job.i + 1, 0, { s: 'perPlayer', who: 'each', steps: [{ s: 'fetchEnc', f: { type: 'location' }, discardToo: false, to: 'staging', differ: true }] })
				return 'ok'
			}
			const kept: number[] = []
			for (const p of turnOrder(g)) {
				const opts = staging(g).filter((i) => isLocation(g, i.uid) && !fixed(i) && !kept.includes(i.uid)).map((i) => i.uid)
				const got = chooseCards(g, job, `${key}:${p}`, opts, 1, p, `${active(g).length > 1 ? `${pname(g, p)}: ` : ''}choose a location for the staging area. The others are shuffled into the encounter deck.`)
				if (!got) return 'wait'
				kept.push(...got)
			}
			for (const i of staging(g)) {
				if (!isLocation(g, i.uid) || fixed(i) || kept.includes(i.uid)) continue
				removeInst(g, i.uid, 'gone')
				g.encounter.push(i.id)
			}
			g.encounter = shuffle(g.encounter, g.rng)
			log(g, `In the staging area: ${kept.map((u) => nameOf(g, u)).join(', ')}.`)
			return 'ok'
		}
		case 'anyOnce':
			g.jobs = g.jobs.filter((j) => j === job || j.title !== job.title || j.srcId !== job.srcId || j.i > 0)
			return 'ok'
		case 'loseKw': {
			const us = refs(g, s.to, job, key, 'affect')
			if (!us) return 'wait'
			for (const u of us) {
				g.inst[u].noKw = true
				log(g, `${nameOf(g, u)} loses all keywords for the rest of the game.`)
			}
			return 'ok'
		}
		case 'attachFar': {
			const at = job.srcId ? g.encDiscard.lastIndexOf(job.srcId) : -1
			if (at < 0) return 'ok'
			const want = bareName(s.name)
			const foe = Object.values(g.inst).find((i) => isEnemy(g, i.uid) && bareName(nameOf(g, i.uid)) === want)
			if (!foe && !Object.values(g.piles).some((p) => p.some((id) => bareName(card(id).name) === want))) {
				log(g, `(${s.name} not found.)`)
				return 'ok'
			}
			const [id] = g.encDiscard.splice(at, 1)
			if (foe) wield(g, foe.uid, id)
			else {
				;(g.waiting ??= []).push({ on: want, id })
				log(g, `${card(id).name} waits for ${s.name}.`)
			}
			return 'ok'
		}
		case 'addNamed': {
			// "Make Helm's Gate the active location": the one that was just put in the staging area
			const here = s.to === 'active' ? staging(g).find((i) => isLocation(g, i.uid) && bareName(nameOf(g, i.uid)) === bareName(s.name)) : undefined
			if (here) {
				if (g.active != null) toStaging(g, g.active)
				here.zone = 'active'
				g.active = here.uid
				log(g, `${nameOf(g, here.uid)} is the active location.`)
				fire(g, { k: 'active', uid: here.uid })
				return 'ok'
			}
			let id = takeNamed(g, s.name)
			if (!id && s.vp) {
				const k = g.victory.findIndex((x) => bareName(card(x).name) === bareName(s.name))
				if (k >= 0) id = g.victory.splice(k, 1)[0]
			}
			if (!id) {
				// (nothing to say when it's there already, or beaten)
				if (![...Object.values(g.inst).map((i) => i.id), ...g.victory].some((x) => bareName(card(x).name) === bareName(s.name))) log(g, `(${s.name} not found.)`)
				return 'ok'
			}
			const uid = addInst(g, id, s.to === 'active' ? 'active' : 'staging', null, null, s.side ?? 'A')
			if (s.to === 'active') {
				if (g.active != null) toStaging(g, g.active)
				g.active = uid
			}
			log(g, `${card(id).name} is added to the ${s.to === 'active' ? 'active location' : 'staging area'}.`)
			if (s.to === 'active') fire(g, { k: 'active', uid })
			else arrived(g, uid)
			return 'ok'
		}
		case 'searchDeck': {
			const ps = whoList(g, s.who, job)
			if (!ps) return 'wait'
			// "Put the remaining cards back in any order": no shuffle, and orderBack needs to know how many are left
			const back = !!s.top && job.steps[job.i + 1]?.s === 'orderBack'
			const rest = back ? 'keep' : 'shuffle'
			const hosts = (id: string, p: number) => Object.values(g.inst).filter((i) => !attachTargetOk(g, id, i.uid, p)).map((i) => i.uid)
			for (const p of ps) {
				const k2 = `${key}:${p}`
				const P = g.players[p]
				if (job.picks[k2]) {
					// an attachment put into play needs something to go on
					const got = s.to === 'play' ? g.inst[Number((job.asked ??= {})[`${k2}:uid`] ??= job.that[0] ?? -1)] : undefined
					if (got && got.zone === 'play' && got.attachedTo == null && card(got.id).type === 'Attachment') {
						const to = chooseCards(g, job, `${k2}:on`, hosts(got.id, p), 1, p, `${job.title}: attach ${card(got.id).name} to…`)
						if (!to) return 'wait'
						if (to.length) Object.assign(got, { zone: 'attached', attachedTo: to[0] })
					}
					continue
				}
				const pool = s.top ? P.deck.slice(0, s.top) : P.deck.slice()
				if (back) job.asked = { ...job.asked, deck: P.deck.length, top: pool.length }
				// "an attachment of cost 3 or less": the cost is judged apart from the words
				const under = / (?:of|with a)(?: printed)? cost (?:of )?(\d+) or (?:less|lower)/i.exec(s.what ?? '')
				const want = s.what?.replace(under?.[0] ?? '', '').replace(/\b(cards?|an?|1)\b/gi, ' ').replace(/\s+/g, ' ').trim()
				// "an ally that matches the sphere of a hero he controls" (Rohan has Come!)
				if (/^ally that matches the sphere of (?:a )?hero/i.test(want ?? '')) {
					const own = pool.filter((id) => card(id).type === 'Ally' && purse(g, p, sphereOf(id)).length > 0 && !allyFull(g, p))
					if (!own.length) {
						log(g, `${pname(g, p)} finds no ally of a matching sphere.`)
						continue
					}
					g.queue.push({ kind: 'search', player: p, title: `${job.title}: put an ally into play`, cards: own, from: 'deck', pick: s.n, to: s.to, key: k2, rest: 'shuffle' })
					return 'wait'
				}
				const fit = (want ? pool.filter((id) => handFits(id, want)) : pool).filter((id) => (!under || Number(card(id).cost) <= Number(under[1])) && !(s.to === 'play' && card(id).type === 'Ally' && allyFull(g, p)) && !(s.to === 'play' && card(id).type === 'Attachment' && !hosts(id, p).length))
				if (back && !fit.length) continue
				// The Road Goes Ever On: no side quest left, so nothing else may be taken
				if (want === 'side quest' && !fit.length) {
					P.deck = shuffle(P.deck, g.rng)
					log(g, `${pname(g, p)} finds no side quest.`)
					continue
				}
				if (s.must && !fit.length) {
					P.deck = shuffle(P.deck, g.rng)
					log(g, `${pname(g, p)} finds no ${want} to put into play.`)
					continue
				}
				if (s.to === 'play' && allyFull(g, p) && !fit.length) {
					log(g, `${pname(g, p)} can't put another ally into play this round.`)
					continue
				}
				g.queue.push({ kind: 'search', player: p, title: want ? `${job.title}: find ${s.what}` : job.title, cards: fit.length ? fit : pool, from: 'deck', pick: s.n, to: s.to, key: k2, rest, ...(s.must && fit.length ? { must: 'to put into play' } : {}) })
				return 'wait'
			}
			return 'ok'
		}
		case 'orderBack': {
			const P = g.players[job.player]
			const a = (job.asked ??= {})
			const n = Math.max(0, Number(a.top ?? 0) - (Number(a.deck ?? 0) - P.deck.length))
			for (a.pos ??= 0; n - Number(a.pos) > 1; a.pos = Number(a.pos) + 1) {
				const at = Number(a.pos)
				if (!job.picks[`${key}:back${at}`]) {
					g.queue.push({ kind: 'search', player: job.player, title: job.title, cards: P.deck.slice(at, n), from: 'deck', pick: 1, to: 'name', key: `${key}:back${at}`, rest: 'keep', must: at ? 'put back next' : 'put back on top' })
					return 'wait'
				}
				const [id] = P.deck.splice(at + g.picked![0], 1)
				P.deck.splice(at, 0, id)
			}
			return 'ok'
		}
		case 'revealDecks': {
			if (job.picks[key]) return 'ok'
			const ps = active(g).filter((p) => g.players[p].deck.length)
			if (!ps.length) return 'ok'
			job.picks[key] = [1]
			const what = ps.map((p) => `${g.players[p].name}: ${card(g.players[p].deck[0]).name}`).join(', ')
			log(g, `${job.title} reveals the top cards. ${what}.`)
			g.queue.push({ kind: 'peek', title: job.title, player: job.player, cards: ps.map((p) => g.players[p].deck[0]), mayBottom: false, what: `Top of each deck. ${what}` })
			return 'wait'
		}
		case 'lookShadow': {
			if (job.picks[`${key}:seen`]) return 'ok'
			const foes = active(g).flatMap((p) => engaged(g, p)).filter((e) => e.shadows.length).map((e) => e.uid)
			const to = chooseCards(g, job, key, foes, 1, job.player, `${job.title}: look at the shadow card of which enemy?`)
			if (!to) return 'wait'
			if (!to.length) return 'ok'
			const id = g.inst[to[0]].shadows.at(-1)!
			job.picks[`${key}:seen`] = [1]
			job.asked = { ...job.asked, shadow: abilities(undefined, card(id).shadow).some((a) => a.kind === 'shadow') ? 1 : 0 }
			g.queue.push({ kind: 'peek', title: job.title, player: job.player, cards: [id], mayBottom: false, what: `A shadow card dealt to ${nameOf(g, to[0])}:` })
			return 'wait'
		}
		case 'toll': {
			const all = () => active(g).flatMap((p) => purse(g, p, s.sphere))
			// can't pay it all: nothing is spent
			const short = !job.asked?.[`${key}:paid`] && all().reduce((k, h) => k + h.res, 0) < s.n
			for (let paid = Number(job.asked?.[`${key}:paid`] ?? 0); paid < s.n; paid++) {
				const can = all().filter((h) => h.res > 0).map((h) => h.uid)
				if (!short && !job.picks[`${key}:${paid}`]) {
					g.queue.push({ kind: 'choose', title: job.title, text: `Tap a hero to spend 1 [${s.sphere.toLowerCase()}] resource${paid ? '' : ', or choose nobody'}.`, options: can, min: paid ? 1 : 0, max: 1, player: g.first, key: `${key}:${paid}` })
					return 'wait'
				}
				const h = short ? undefined : g.inst[job.picks[`${key}:${paid}`][0]]
				if (!h) {
					job.steps.splice(job.i + 1, 0, ...structuredClone(s.or))
					return 'ok'
				}
				h.res--
				log(g, `${nameOf(g, h.uid)} spends 1 resource.`)
				job.asked = { ...job.asked, [`${key}:paid`]: paid + 1 }
			}
			return 'ok'
		}
		case 'doomed':
			for (const q of active(g)) raiseThreat(g, q, s.n, `Doomed ${s.n}: ${job.title}`)
			return 'ok'
		case 'searchEnc': {
			const ps = whoList(g, s.who, job)
			if (!ps) return 'wait'
			for (const p of ps) {
				const k2 = `${key}:${p}`
				if (job.picks[k2]) continue
				const pool = [...g.encounter, ...(s.discardToo ? g.encDiscard : [])]
				const want = s.what.replace(/ card$/i, '').toLowerCase()
				const ok = pool.filter((id) => fits(id, want))
				g.queue.push({ kind: 'search', player: p, title: `${job.title}: find ${s.what}`, cards: ok, from: 'encounter', pick: 1, to: 'staging', key: k2, rest: 'shuffle' })
				return 'wait'
			}
			return 'ok'
		}
		case 'extraAttack':
			// "after this one": a shadow effect waits until the attack it belongs to has done its damage
			if (job.attack != null && g.jobs.some((j) => j.sys?.k === 'attackDamage' && j.sys.enemy === job.attack)) (g.later ??= []).push({ enemy: job.attack, job: { ...job, steps: [{ ...s }], i: 0, picks: {}, asked: {}, sub: true, alive: false, fx: undefined } })
			else if (job.attack != null) g.jobs.splice(1, 0, sys({ k: 'enemyAttack', enemy: job.attack, player: g.combat?.player ?? job.player }, job.player))
			else if (job.src != null && isEnemy(g, job.src)) g.jobs.splice(1, 0, sys({ k: 'enemyAttack', enemy: job.src, player: g.inst[job.src].ctl ?? job.player }, job.player))
			return 'ok'
		case 'immediateAttack': {
			const us = refs(g, s.to, job, key, 'attack')
			if (!us) return 'wait'
			const ps = whoList(g, s.who, job)
			if (!ps) return 'wait'
			if (s.at) {
				g.jobs.splice(1, 0, ...turnOrder(g).filter((p) => ps.includes(p)).flatMap((p) => us.map((u) => sys({ k: 'enemyAttack', enemy: u, player: p, any: true }, p))))
				return 'ok'
			}
			for (const u of us) g.jobs.splice(1, 0, sys({ k: 'enemyAttack', enemy: u, player: g.inst[u].ctl ?? ps[0], ...(s.noShadow ? { noShadow: true } : {}) }, ps[0]))
			return 'ok'
		}
		case 'extraShadow': {
			const us = refs(g, s.to, job, key, 'deal a shadow card to')
			if (!us) return 'wait'
			for (const u of us) for (let k = 0; k < Number(s.n ?? 1); k++) dealShadow(g, u)
			return 'ok'
		}
		case 'victory': {
			const us = refs(g, s.to, job, key, 'add to the victory display')
			if (!us) return 'wait'
			for (const u of us) removeInst(g, u, 'victory')
			return 'ok'
		}
		case 'removeFromQuest': {
			const us = refs(g, s.to.r === 'choose' ? { ...s.to, f: { ...s.to.f, committed: true } } : s.to, job, key, 'remove from the quest')
			if (!us) return 'wait'
			for (const u of us) {
				const was = g.inst[u].committed
				if (was) tally(g, 'unquest')
				g.inst[u].committed = false
				if (was) fire(g, { k: 'unquest', uid: u })
				log(g, `${nameOf(g, u)} is removed from the quest.`)
			}
			job.that = us
			return 'ok'
		}
		case 'endPhase':
			log(g, `${job.title}: the phase ends.`)
			if (g.phase === 'staging') {
				g.jobs = g.jobs.filter((j) => j === job || !(j.sys && (j.sys.k === 'reveal' || j.sys.k === 'questResolve' || (j.sys.k === 'body' && j.sys.phase === 'staging'))))
				for (const i of Object.values(g.inst)) i.committed = false
				g.jobs.push(sys({ k: 'phase', to: 'travel' }))
			}
			return 'ok'
		case 'if': {
			const k2 = `${key}:if`
				// the shadow card just looked at answers for itself
			if (s.cond === 'that card has a shadow effect' && job.asked?.shadow != null) job.asked[k2] = job.asked.shadow
			if (job.asked?.[k2] == null) {
				if (s.cond.startsWith('__may:')) g.queue.push({ kind: 'ask', title: job.title, text: `You may ${s.cond.slice(6)}.`, player: job.player, key: k2, yes: 'Do it', no: 'No' })
				else if (s.cond.startsWith('__use:')) g.queue.push({ kind: 'ask', title: job.title, text: s.cond.slice(6), player: job.player, key: k2, yes: 'Use it', no: 'Not now' })
				else g.queue.push({ kind: 'ask', title: job.title, text: `Is this true? “If ${s.cond}…”`, player: job.player, key: k2, yes: 'Yes', no: 'No' })
				return 'wait'
			}
			if (job.asked[k2]) job.steps.splice(job.i + 1, 0, ...s.then)
			return 'ok'
		}
		case 'shadowAgain':
			return 'ok'
		case 'dropShadow': {
			const p = g.combat?.player ?? job.player
			if (s.that || s.picked) {
				const at = s.picked ? job.that[0] : job.attack
				const foe = at != null ? g.inst[at] : undefined
				if (foe?.shadows.length) {
					g.encDiscard.push(...foe.shadows.splice(-1))
					log(g, `A shadow card is discarded from ${nameOf(g, foe.uid)}.`)
				}
				return 'ok'
			}
			const foes = engaged(g, p).filter((e) => e.uid !== job.attack && e.shadows.length).map((e) => e.uid)
			if (!foes.length) return 'ok'
			const to = chooseCards(g, job, key, foes, 1, job.player, `${job.title}: discard a shadow card from which enemy?`)
			if (!to) return 'wait'
			if (to.length) {
				g.encDiscard.push(...g.inst[to[0]].shadows.splice(-1))
				log(g, `A shadow card is discarded from ${nameOf(g, to[0])}.`)
			}
			return 'ok'
		}
		case 'lead': {
			const p = job.player
			const then = (...steps: Step[]) => job.steps.splice(job.i + 1, 0, ...steps)
			const foes = engaged(g, p).length
			if (s.do === 'kin') {
				const tired = Object.values(g.inst).filter((i) => (i.zone === 'play' || i.zone === 'attached') && i.ctl === p && i.exhausted && isCharacter(g, i.uid) && /\bD[uú]nedain\b/.test(traitsOf(g, i.uid).join(' '))).map((i) => i.uid)
				const us = foes ? chooseCards(g, job, key, tired, foes, p, `${job.title}: ready up to ${foes} Dúnedain.`, true) : []
				if (!us) return 'wait'
				job.that = us
				if (us.length) then({ s: 'ready', to: { r: 'that' } })
			} else if (s.do === 'knowledge') {
				const us = chooseCards(g, job, key, heroes(g, p).map((h) => h.uid), 1, p, `${job.title}: choose who gets ${foes} resource${foes === 1 ? '' : 's'}.`)
				if (!us) return 'wait'
				job.that = us
				if (us.length && foes) then({ s: 'token', what: 'res', to: { r: 'that' }, n: foes })
			} else if (s.do === 'follow') {
				// a token that can't be lost stays where it is
				if (!g.keepFirst && g.first !== p) {
					g.first = p
					log(g, `${pname(g, p)} takes the first player token.`)
				}
				then({ s: 'draw', who: 'you', n: 1 })
			} else (g.spared ??= []).push(job.who ?? p)
			return 'ok'
		}
		case 'lead3': {
			const p = job.player
			const P = g.players[p]
			if (s.do === 'breakfast') {
				for (const q of turnOrder(g)) {
					const pile = g.players[q].discard
					const at = pile.map((id) => card(id).type).lastIndexOf('Attachment')
					if (at < 0) continue
					const [id] = pile.splice(at, 1)
					g.players[q].hand.push(id)
					log(g, `${card(id).name} goes back to ${pname(g, q)}'s hand.`)
				}
			} else if (s.do === 'bury') {
				if (job.that.length) (g.delayed ??= []).push({ at: 'phase', job: { title: job.title, steps: [{ s: 'rohan', do: 'bury' }], i: 0, src: null, player: p, that: [...job.that], picks: {} } })
			} else if (s.do === 'rally') {
				const L = job.runaway
				const at = L ? g.players[L.owner].discard.lastIndexOf(L.id) : -1
				if (at >= 0) {
					g.players[L!.owner].hand.push(...g.players[L!.owner].discard.splice(at, 1))
					log(g, `${card(L!.id).name} goes back to ${pname(g, L!.owner)}'s hand.`)
				}
			} else if (s.do === 'rallyAll') {
				g.rally = phaseKey(g)
			} else if (s.do === 'accord') {
				g.accord = phaseKey(g)
			} else if (s.do === 'walls') {
				for (const q of active(g)) g.players[q].walls = { at: phaseKey(g), n: 1 }
			} else if (s.do === 'taste') {
				if (job.attack != null) for (const u of job.that) g.inst[u]?.mods.push({ stat: 'atk', n: 2, until: 'phase', vs: job.attack })
			} else if (s.do === 'terrible') {
				const foe = job.attack
				if (foe != null && g.inst[foe]) {
					toStaging(g, foe)
					g.jobs = g.jobs.filter((j) => j === job || !((j.sys?.k === 'attackDamage' && j.sys.enemy === foe) || (j.fx === 'shadow' && j.attack === foe)))
					log(g, 'The attack is cancelled.')
				}
			} else if (s.do === 'belts') {
				const who = turnOrder(g)
				const a = (job.asked ??= {})
				if (who.length > 1 && a[key] == null) {
					g.queue.push({ kind: 'ask', title: job.title, text: 'Which player’s heroes?', player: p, key, options: who.map((q) => pname(g, q)) })
					return 'wait'
				}
				for (const h of heroes(g, who[Number(a[key] ?? 0)])) {
					if (h.paidRound === g.round) continue
					h.res += 1
					log(g, `${nameOf(g, h.uid)} gains 1 resource.`)
				}
			} else if (s.do === 'reinforce') {
				const a = (job.asked ??= {})
				const room = (q: number) => !allyFull(g, q)
				const fits = (id: string) => card(id).type === 'Ally' && !(card(id).unique && Object.values(g.inst).some((i) => !i.enc && card(i.id).unique && card(i.id).name === card(id).name))
				for (const q of turnOrder(g)) {
					const k = `${key}:${q}`
					if (!job.picks[k]) {
						const cards = g.players[q].hand.filter(fits)
						if (!cards.length || !active(g).some(room)) continue
						g.found = []
						g.queue.push({ kind: 'search', player: q, title: `${job.title}: ${pname(g, q)}’s hand`, note: 'Pick an ally to put into play, or nothing.', cards, from: 'hand', pick: 1, to: 'name', key: k, rest: 'keep' })
						return 'wait'
					}
					const at = (job.picks[`${k}:at`] ??= [g.players[q].hand.indexOf(g.found?.[0] ?? '')])[0]
					const id = g.players[q].hand[at]
					if (!id) continue
					const seats = turnOrder(g).filter(room)
					if (seats.length > 1 && a[`${k}:ctl`] == null) {
						g.queue.push({ kind: 'ask', title: job.title, text: `Who takes control of ${card(id).name}?`, player: q, key: `${k}:ctl`, options: seats.map((x) => pname(g, x)) })
						return 'wait'
					}
					const to = seats[Number(a[`${k}:ctl`] ?? 0)]
					g.players[q].hand.splice(at, 1)
					const uid = addInst(g, id, 'play', to, q)
					startsWith(g, uid)
					log(g, `${card(id).name} enters play under ${pname(g, to)}'s control.`)
					;(g.delayed ??= []).push({ at: 'phase', job: { title: job.title, steps: [{ s: 'toHand', to: { r: 'that' } }], i: 0, src: null, player: q, that: [uid], picks: {} } })
					fire(g, { k: 'enter', uid })
					break
				}
			} else if (s.do === 'west') {
				job.steps.splice(job.i + 1, 0, ...Array.from({ length: job.x ?? 0 }, (): Step => ({ s: 'fromPile', f: { type: 'ally', trait: 'Outlands' }, to: 'hand' })))
			} else if (s.do === 'gifts') {
				// (a choice overwrites job.that)
				const from = chooseCards(g, job, `${key}:from`, givers(g), 1, p, `${job.title}: move resources from whom?`)
				if (!from) return 'wait'
				if (!from.length) return 'ok'
				const to = chooseCards(g, job, `${key}:to`, active(g).flatMap((q) => heroes(g, q)).map((h) => h.uid).filter((u) => u !== from[0]), 1, p, `${job.title}: who gets them?`)
				if (!to) return 'wait'
				if (!to.length) return 'ok'
				const have = g.inst[from[0]].res
				const a = (job.asked ??= {})
				if (have > 1 && a[key] == null) {
					g.queue.push({ kind: 'ask', title: job.title, text: `How many resources from ${nameOf(g, from[0])} to ${nameOf(g, to[0])}?`, player: p, key, options: Array.from({ length: have }, (_, k) => `${have - k}`) })
					return 'wait'
				}
				const k = have - Number(a[key] ?? 0)
				g.inst[from[0]].res -= k
				g.inst[to[0]].res += k
				log(g, `${k} resource${k === 1 ? '' : 's'} moved from ${nameOf(g, from[0])} to ${nameOf(g, to[0])}.`)
			} else if (s.do === 'swift') {
				const at = job.srcId ? P.discard.lastIndexOf(job.srcId) : -1
				if (at >= 0 && P.threat <= 20 && (P.played ?? []).filter((id) => card(id).name === job.title).length === 1) {
					P.hand.push(...P.discard.splice(at, 1))
					log(g, `${job.title} returns to ${pname(g, p)}'s hand.`)
				}
			} else {
				const dale = heroes(g, p).filter((h) => /\bDale\b/.test(traitsOf(g, h.uid).join(' '))).map((h) => h.uid)
				const us = chooseCards(g, job, key, dale, 1, p, `${job.title}: choose a Dale hero.`)
				if (!us) return 'wait'
				const k = Object.values(g.inst).filter((i) => (i.zone === 'play' || i.zone === 'attached') && i.ctl === p && isCharacter(g, i.uid) && attachments(g, i.uid).some((a) => !a.enc)).length
				job.that = us
				if (us.length && k) job.steps.splice(job.i + 1, 0, { s: 'token', what: 'res', to: { r: 'that' }, n: k })
			}
			return 'ok'
		}
		case 'lead2': {
			const p = job.player
			const then = (...steps: Step[]) => job.steps.splice(job.i + 1, 0, ...steps)
			const spent = () => void (g.spentOnce = [...new Set([...(g.spentOnce ?? []), job.title])])
			// the attack this answers, still waiting for its defender
			// (a choice overwrites job.that: the enemy is remembered)
			const foe = (job.picks[`${key}:foe`] ??= job.that.slice(0, 1))[0]
			const asked = () => g.jobs.map((j) => j.sys).find((k) => k?.k === 'askDefend' && k.enemy === foe) as Extract<SysJob, { k: 'askDefend' }> | undefined
			if (s.do === 'dawn') {
				const picks: number[] = []
				for (const q of turnOrder(g)) {
					const opts = engaged(g, q).filter((e) => e.shadows.length && !hasKw(g, e.uid, 'Immune to player card effects')).map((e) => e.uid)
					const us = chooseCards(g, job, `${key}:${q}`, opts, 1, q, `${job.title}: discard a shadow card from which enemy?`, true)
					if (!us) return 'wait'
					picks.push(...us)
				}
				for (const u of picks) {
					g.encDiscard.push(...g.inst[u].shadows.splice(-1))
					log(g, `A shadow card is discarded from ${nameOf(g, u)}.`)
				}
			} else if (s.do === 'cairn') {
				const opts = Object.keys(g.inst).map(Number).filter((u) => (g.inst[u].zone === 'play' || g.inst[u].zone === 'attached') && u !== job.that[0] && isCharacter(g, u))
				const us = chooseCards(g, job, key, opts, 1, p, `${job.title}: who gets +${job.fallen ?? 0} [attack]?`)
				if (!us) return 'wait'
				job.that = us
				if (us.length && job.fallen) then({ s: 'mod', to: { r: 'that' }, stat: 'atk', n: job.fallen, until: 'round' })
			} else if (s.do === 'hold') {
				const k = asked()
				if (k) {
					k.hold = true
					g.hold = k.enemy
				}
			} else if (s.do === 'anchor') {
				const k = asked()
				if (!k) return 'ok'
				// (the copy just played is in the discard pile already: it stands for the first "declare")
				const times = Math.max(1, g.players[p].discard.filter((x) => card(x).name === job.title).length)
				const opts = sunk(g, p)
				const us = chooseCards(g, job, key, opts, Math.min(times, opts.length), p, `${job.title}: choose the exhausted defender${times > 1 ? 's' : ''}.`)
				if (!us) return 'wait'
				if (us.length) k.chosen = us
			} else if (s.do === 'storm') {
				const k2 = `${key}:got`
				if (!job.picks[k2]) {
					const top = g.encounter.slice(0, 5).filter((id) => card(id).type === 'Enemy')
					g.found = []
					if (top.length) {
						g.queue.push({ kind: 'search', player: p, title: job.title, cards: top, from: 'encounter', pick: 1, to: 'name', key: k2, rest: 'keep', note: 'Tap the enemy to add to the staging area.' })
						return 'wait'
					}
					log(g, 'No enemy found.')
				}
				const id = g.found?.[0]
				if (id) {
					g.encounter.splice(g.encounter.indexOf(id), 1)
					const had = new Set(Object.keys(g.inst))
					comeIn(g, id, 'staging', p)
					const uid = Object.keys(g.inst).find((u) => !had.has(u) && g.inst[Number(u)].id === id)
					const x = uid ? stat(g, Number(uid), 'threat') : 0
					g.players[p].storm = { at: phaseKey(g), n: x }
					log(g, `The first ally ${pname(g, p)} plays this phase costs ${x} less.`)
				}
				g.encounter = shuffle(g.encounter, g.rng)
			} else if (s.do === 'doom') {
				const valour = abilities(card(job.srcId!).text).some((a) => a.valour)
				if (valour && valiant(g, p)) then({ s: 'options', labels: ['No threat from questing unsuccessfully', 'Valour: all raise threat by 2 and skip the quest phase'], opts: [[{ s: 'lead2', do: 'calm' }], [{ s: 'lead2', do: 'skip' }]] })
				else then({ s: 'lead2', do: 'calm' })
			} else if (s.do === 'calm') {
				spent()
				g.calm = g.round
				log(g, 'No threat from questing unsuccessfully this round.')
			} else {
				spent()
				for (const q of active(g)) raiseThreat(g, q, 2, job.title)
				g.skipQuest = g.round
			}
			return 'ok'
		}
		case 'holdReady': {
			// (paying overwrites job.that: the defenders are remembered)
			const us = (job.picks[`${key}:who`] ??= [...job.that]).filter((u) => g.inst[u] && isCharacter(g, u) && g.inst[u].exhausted && g.inst[u].damage <= (s.before[u] ?? 0))
			if (!us.length) return 'ok'
			const paid: number[] = []
			const purse = () => active(g).flatMap((q) => heroes(g, q)).filter((h) => (card(h.id).sphere === 'Tactics' || hasIcon(g, h.uid, 'Tactics')) && h.res > paid.filter((u) => u === h.uid).length).map((h) => h.uid)
			if (purse().reduce((t, u) => t + g.inst[u].res, 0) < 2) return 'ok'
			for (let k = 0; k < 2; k++) {
				const got = chooseCards(g, job, `${key}:${k}`, purse(), 1, job.player, `${job.title}: pay 2 [tactics] to ready ${us.map((u) => nameOf(g, u)).join(', ')}? Resource ${k + 1}.`, k === 0)
				if (!got) return 'wait'
				if (!got.length) return 'ok'
				paid.push(got[0])
			}
			for (const u of paid) (g.inst[u].res -= 1), (g.inst[u].paidRound = g.round)
			job.that = us
			job.steps.splice(job.i + 1, 0, { s: 'ready', to: { r: 'that' } })
			return 'ok'
		}
		case 'heir': {
			const P = g.players[job.player]
			P.heir = { at: phaseKey(g), n: (P.heir?.at === phaseKey(g) ? P.heir.n : 0) + engaged(g, job.player).length }
			log(g, `The next Dúnedain ally ${P.name} plays this phase costs ${P.heir.n} less.`)
			return 'ok'
		}
		case 'claim': {
			const opts = Object.keys(g.inst).map(Number).filter((u) => job.srcId && !attachTargetOk(g, job.srcId, u, job.player))
			const us = chooseCards(g, job, key, opts, 1, job.player, `${job.title} is free: choose who gets it.`)
			if (!us) return 'wait'
			const i = job.src != null ? g.inst[job.src] : null
			if (!i || !us.length) return 'ok'
			i.zone = 'attached'
			i.attachedTo = us[0]
			i.ctl = job.player
			log(g, `${job.title} is attached to ${nameOf(g, us[0])}.`)
			return 'ok'
		}
		case 'hero':
			return heroStep(g, s, job, key)
		case 'when': {
			const ok = s.cond.every((c) => jobCond(g, job, c))
			const next = ok ? s.then : s.else
			if (next) job.steps.splice(job.i + 1, 0, ...structuredClone(next))
			return 'ok'
		}
		case 'buyOff': {
			const ps = whoList(g, s.who, job)
			if (!ps) return 'wait'
			const p = ps[0] ?? job.player
			if (job.asked?.[key] == null && canPay(g, s.cost, job.src, p)) {
				g.queue.push({ kind: 'ask', title: job.title, text: `${pname(g, p)} may ${s.text} to cancel this effect.`, player: p, key, yes: 'Cancel it', no: 'Let it happen' })
				return 'wait'
			}
			if (job.asked?.[key]) {
				log(g, `${job.title} is cancelled.`)
				if (job.fx === 'wr' && job.srcId) fire(g, { k: 'canceled', id: job.srcId, player: p })
				g.jobs.splice(1, 0, { ...job, steps: structuredClone(s.cost), i: 0, picks: {}, asked: {}, player: p, sub: true, alive: false })
			} else job.steps.splice(job.i + 1, 0, ...structuredClone(s.then))
			return 'ok'
		}
		case 'undiscard': {
			for (let k = 0; k < s.n && g.encDiscard.length; k++) {
				const at = s.random ? pick(g.encDiscard.length, g.rng) : g.encDiscard.length - 1
				const [id] = g.encDiscard.splice(at, 1)
				;(g.found ??= []).push(id)
				if (s.to === 'bottom') g.encounter.push(id)
				else g.encounter.unshift(id)
				log(g, `${card(id).name} goes ${s.to === 'bottom' ? 'to the bottom' : 'on top'} of the encounter deck.`)
				if (s.to === 'reveal') g.jobs.splice(1, 0, sys({ k: 'reveal', player: job.player }, job.player))
			}
			return 'ok'
		}
		case 'destroy': {
			const us = refs(g, s.to, job, key, 'destroy')
			if (!us) return 'wait'
			for (const u of us) g.inst[u].damage = Math.max(g.inst[u].damage, stat(g, u, 'hp'), 1)
			return 'ok'
		}
		case 'stagesIn': {
			const take = (k: number) => {
				const at = g.questDeck.findIndex((id) => n(card(id).cost) === k)
				return at < 0 ? null : g.questDeck.splice(at, 1)[0]
			}
			const ids = s.ns.map(take).filter((x): x is string => !!x)
			if (s.leave && ids.length && g.quest != null) {
				g.questDiscard.push(g.inst[g.quest].id)
				removeInst(g, g.quest, 'gone')
				g.questDeck.unshift(ids.shift()!)
				startQuestDeck(g)
			}
			for (const id of ids) {
				const uid = addInst(g, id, 'staging', null, null, 'B')
				log(g, `📜 ${nameOf(g, uid)} is in play too.`)
				if (!s.riddle) continue
				for (const nm of ['Gollum', 'Bilbo Baggins', "Bilbo's Magic Ring"]) {
					const c = Object.values(g.inst).find((i) => bareName(nameOf(g, i.uid)) === bareName(nm))
					if (!c) continue
					const bilbo = Object.values(g.inst).find((i) => nameOf(g, i.uid) === 'Bilbo Baggins')
					c.attachedTo = /Ring/.test(nm) && bilbo ? bilbo.uid : uid
					c.zone = 'attached'
				}
			}
			return 'ok'
		}
		case 'riddle': {
			const area = extraStages(g).find((i) => riddleStage(g, i.uid))
			if (!area || riddlesOff(g)) return 'ok'
			const p = g.first
			const P = g.players[p]
			// Bilbo's Magic Ring: "When answering a riddle, spend 1 [baggins] resource to discard an additional player card from the top of your deck."
			const ring = Object.values(g.inst).find((i) => /^When answering a riddle, spend 1 \[baggins\] resource to discard an additional/i.test(plain(sideDef(g, i.uid).text).replace(/^Action:\s*/i, '')))
			const bilbo = ring && Object.values(g.inst).find((i) => bareName(nameOf(g, i.uid)) === bareName('Bilbo Baggins') && i.res > 0)
			if (bilbo && job.picks[key] && job.asked?.[`${key}:ring`] == null) {
				g.queue.push({ kind: 'ask', title: "Bilbo's Magic Ring", text: `Spend [baggins] resources from Bilbo Baggins to discard more cards for this riddle (${s.top} now)?`, player: p, key: `${key}:ring`, options: Array.from({ length: bilbo.res + 1 }, (_, x) => (x ? `Spend ${x}: discard ${s.top + x}` : `Spend none`)) })
				return 'wait'
			}
			const more = bilbo ? Math.min(Number(job.asked?.[`${key}:ring`] ?? 0), bilbo.res) : 0
			if (bilbo && more) {
				bilbo.res -= more
				bilbo.paidRound = g.round
				bagginsGone(g, more)
			}
			const same = (a: string, b: string) => s.on.every((x) => attrMatch(x, a, b))
			if (!job.picks[key]) {
				const seen: string[] = []
				for (const id of P.deck) if (!seen.some((x) => same(x, id))) seen.push(id)
				if (seen.length) {
					g.queue.push({ kind: 'search', player: p, title: `Riddle: name a ${s.on.join(' and ')}. Pick a card that has ${s.on.length > 1 ? 'them' : 'it'}; the top ${s.top} of your shuffled deck ${s.top === 1 ? 'is' : 'are'} compared with it.`, cards: seen, from: 'deck', pick: 1, to: 'name', key, rest: 'shuffle' })
					return 'wait'
				}
			}
			const named = g.found?.[0]
			const top = P.deck.splice(0, s.top + more)
			P.discard.push(...top)
			decked(g, p, top)
			const hits = named ? top.filter((id) => same(id, named)).length : 0
			g.lastRiddle = hits
			log(g, `Riddle: ${top.map((id) => card(id).name).join(', ') || 'no cards'} – ${hits} match${hits === 1 ? '' : 'es'}.`)
			if (hits) {
				riddling = true
				addProgress(g, area.uid, hits)
				riddling = false
			} else fire(g, { k: 'riddleFail' })
			return 'ok'
		}
		case 'asRiddle': {
			const r = job.srcId ? riddleOf(card(job.srcId).text) : null
			if (r) job.steps.splice(job.i + 1, 0, ...parseEffect(r, { name: card(job.srcId!).name, players: active(g).length }))
			return 'ok'
		}
		case 'riddleChain': {
			if (!g.lastRiddle || riddlesOff(g)) return 'ok'
			while (g.encounter.length) {
				const id = g.encounter.shift()!
				milled(g, id)
				const r = riddleOf(card(id).text)
				if (!r) continue
				log(g, `Another riddle: ${card(id).name}.`)
				job.steps.splice(job.i + 1, 0, ...parseEffect(r, { name: card(id).name, players: active(g).length }))
				break
			}
			return 'ok'
		}
		case 'riddleEnc': {
			const area = extraStages(g).find((i) => riddleStage(g, i.uid))
			const TYPES = ['Enemy', 'Location', 'Treachery', 'Objective']
			if (job.asked?.[key] == null) {
				g.queue.push({ kind: 'ask', title: job.title, text: `Name a card type: the top ${s.top} cards of the encounter deck are discarded, and stage 2 loses 1 progress for each that is not that type.`, player: g.first, key, options: TYPES })
				return 'wait'
			}
			const named = TYPES[Number(job.asked[key]) || 0]
			const top = g.encounter.splice(0, s.top)
			for (const id of top) milled(g, id)
			const miss = top.filter((id) => !card(id).type.includes(named)).length
			log(g, `Named ${named}: ${top.map((id) => card(id).name).join(', ') || 'no cards'} – ${miss} miss${miss === 1 ? '' : 'es'}.`)
			if (area && miss) {
				const k = Math.min(miss, g.inst[area.uid].progress)
				g.inst[area.uid].progress -= k
				if (k) log(g, `${nameOf(g, area.uid)} loses ${k} progress.`)
			}
			return 'ok'
		}
		case 'cut': {
			const purse2 = Object.values(g.inst).filter((i) => i.ctl != null && isHero(g, i.uid) && sideDef(g, i.uid).sphere === s.sphere && i.res > 0)
			const have = purse2.reduce((t, i) => t + i.res, 0)
			const most = Math.min(s.max, have)
			if (!most) return 'ok'
			if (job.asked?.cut == null) {
				g.queue.push({ kind: 'ask', title: job.title, text: `Spend up to ${most} [${s.sphere.toLowerCase()}] resources to reduce the damage by 1 each?`, player: g.first, key: 'cut', options: Array.from({ length: most + 1 }, (_, x) => (x ? `Spend ${x}` : 'Spend none')) })
				return 'wait'
			}
			let left = Math.min(Number(job.asked.cut) || 0, most)
			job.asked.cut = left
			for (const h of purse2) {
				const k = Math.min(left, h.res)
				h.res -= k
				if (k) h.paidRound = g.round
				left -= k
			}
			if (job.asked.cut) bagginsGone(g, Number(job.asked.cut))
			return 'ok'
		}
		case 'burgle': {
			const p = g.first
			const P = g.players[p]
			if (!job.picks[key]) {
				let want: { n: number; on: Attr[] } | null = null
				const wk = `${key}:w`
				if (job.asked?.[wk] == null) {
					while (g.encounter.length && !want) {
						const id = g.encounter.shift()!
						g.encDiscard.push(id)
						want = burgleOf(id)
						if (want) log(g, `Burgle: ${card(id).name}.`)
					}
					job.asked = { ...job.asked, [wk]: want ? g.encDiscard.length - 1 : -1 }
					P.deck = shuffle(P.deck, g.rng)
					if (P.deck[0]) log(g, `${P.name} reveals ${card(P.deck[0]).name}.`)
				} else want = Number(job.asked[wk]) >= 0 ? burgleOf(g.encDiscard[Number(job.asked[wk])]) : null
				// The Lonely Mountain: "While making a burgle attempt, the first player may spend 2 [baggins] resources to take the revealed card into hand and reveal the next card of his deck."
				const lk = `${key}:lm`
				const lm = Object.values(g.inst).some((i) => i.zone !== 'quest' && /While making a burgle attempt, the first player may spend 2 \[baggins\] resources to take the revealed card into hand/i.test(sideDef(g, i.uid).text ?? ''))
				const bag = heroes(g, p).find((h) => sideDef(g, h.uid).sphere === 'Baggins' && h.res >= 2)
				if (job.asked?.[lk] === true && bag && P.deck.length) {
					const [id] = P.deck.splice(0, 1)
					P.hand.push(id)
					bag.res -= 2
					bagginsGone(g, 2)
					log(g, `${P.name} takes ${card(id).name} into hand${P.deck[0] ? ` and reveals ${card(P.deck[0]).name}` : ''}.`)
					delete job.asked[lk]
				}
				if (want && lm && bag && bag.res >= 2 && P.deck.length > 1 && job.asked?.[lk] == null) {
					g.queue.push({ kind: 'ask', title: 'The Lonely Mountain', text: `Spend 2 [baggins] resources to take ${card(P.deck[0]).name} into hand and reveal the next card?`, player: p, key: lk, yes: 'Spend 2', no: 'No' })
					return 'wait'
				}
				const top = P.deck[0]
				const can = want && top ? P.hand.filter((id) => want!.on.every((x) => attrMatch(x, id, top))) : []
				job.base = { ...g.tally }
				if (!want || can.length < want.n) {
					tally(g, 'fail')
					log(g, 'The burgle attempt fails.')
					fire(g, { k: 'burgleFail' })
					return 'ok'
				}
				job.asked = { ...job.asked, [key]: P.discard.length }
				g.queue.push({ kind: 'search', player: p, title: `Burgle: the revealed card is ${card(top).name}. Discard ${want.n} card${want.n === 1 ? '' : 's'} with the same ${want.on.join(' and ')}?`, cards: can, from: 'hand', pick: want.n, to: 'name', key, rest: 'keep' })
				return 'wait'
			}
			const ids = g.found ?? []
			for (const id of ids) {
				P.hand.splice(P.hand.indexOf(id), 1)
				P.discard.push(id)
			}
			handGone(g, job.player, ids)
			tally(g, ids.length ? 'pass' : 'fail')
			log(g, ids.length ? 'The burgle attempt succeeds!' : 'The burgle attempt fails.')
			if (!ids.length) fire(g, { k: 'burgleFail' })
			return 'ok'
		}
		case 'treasure': {
			for (const pile of Object.values(g.piles)) {
				const k = pile.findIndex((id) => card(id).type === 'Treasure')
				if (k < 0) continue
				const [id] = pile.splice(k, 1)
				g.players[job.player].hand.push(id)
				log(g, `${pname(g, job.player)} takes ${card(id).name}!`)
				return 'ok'
			}
			return 'ok'
		}
		case 'duel': {
			const [a] = refs(g, s.by, job, key, '') ?? []
			const [b] = refs(g, s.on, job, key, '') ?? []
			if (a == null || b == null) return 'ok'
			tally(g, 'attack')
			dealDamage(g, b, Math.max(0, stat(g, a, 'atk') - stat(g, b, 'def')), `attack by ${nameOf(g, a)}`, [a])
			if (!isCharacter(g, b) && g.inst[b].damage >= stat(g, b, 'hp')) removeInst(g, b)
			return 'ok'
		}
		case 'shuffleNamed': {
			const is = (id: string) => bareName(card(id).name) === bareName(s.name)
			const k = g.encDiscard.filter(is).length
			g.encounter = shuffle([...g.encounter, ...g.encDiscard.filter(is)], g.rng)
			g.encDiscard = g.encDiscard.filter((id) => !is(id))
			log(g, `${k} × ${s.name} shuffled into the encounter deck.`)
			return 'ok'
		}
		case 'swapDeck': {
			const next = g.piles['Encounter deck 2']
			if (!next?.length) return 'ok'
			g.piles['First encounter deck'] = [...g.encounter, ...g.encDiscard]
			g.encounter = shuffle(next, g.rng)
			g.encDiscard = []
			delete g.piles['Encounter deck 2']
			log(g, 'The second encounter deck is now in use.')
			return 'ok'
		}
		case 'aside': {
			const us = refs(g, s.to, job, key, 'set aside')
			if (!us) return 'wait'
			for (const u of us) {
				const id = g.inst[u].id
				log(g, `${nameOf(g, u)} is set aside.`)
				removeInst(g, u, 'gone')
				;(g.piles['Set aside'] ??= []).push(id)
			}
			return 'ok'
		}
		case 'addSet': {
			// every set-aside card like this
			for (const pile of Object.values(g.piles))
				for (let k = pile.length - 1; k >= 0; k--) if (R.printed(card(pile[k]), s.f)) comeIn(g, pile.splice(k, 1)[0], 'staging', job.player)
			return 'ok'
		}
		case 'buy': {
			if (!canPay(g, s.cost, job.src, job.player)) return 'ok'
			if (s.then[0]?.s === 'giveSelf' && active(g).length < 2) return 'ok'
			if (job.asked?.[key] == null) {
				g.queue.push({ kind: 'ask', title: job.title, text: `You may ${s.text}.`, player: job.player, key, yes: 'Do it', no: 'No' })
				return 'wait'
			}
			if (job.asked[key]) job.steps.splice(job.i + 1, 0, ...structuredClone(s.cost), ...structuredClone(s.then))
			return 'ok'
		}
		case 'sack': {
			for (let k = 0; k < s.n; k++) {
				const pile = Object.values(g.piles).find((p) => p.some((id) => /\bSack\b/.test(card(id).traits ?? '')))
				if (!pile) break
				const at = pile.map((id, i) => (/\bSack\b/.test(card(id).traits ?? '') ? i : -1)).filter((i) => i >= 0)
				const [id] = pile.splice(at[pick(at.length, g.rng)], 1)
				log(g, `Sack: ${card(id).name}.`)
				const a = abilities(card(id).text).find((a) => /^When Sacked/i.test(a.raw))
				if (a) g.jobs.splice(1 + k, 0, effJob(g, card(id).name, a.body, null, job.player, { srcId: id }))
			}
			return 'ok'
		}
		case 'hide': {
			// what in play changes Hide tests
			const texts = Object.values(g.inst).filter((i) => i.zone !== 'quest' || i.side === 'B').map((i) => ({ i, t: plain(sideDef(g, i.uid).text) }))
			const on = (re: RegExp, where?: (i: Inst) => boolean) => texts.filter(({ i, t }) => re.test(t) && (!where || where(i))).length
			const p = job.player
			let x = s.n
			x += on(/While .+? is engaged with a player, that player adds 1 to the Hide value for each Hide test he makes/i, (i) => i.zone === 'engaged' && i.ctl === p)
			x += on(/While .+? is in the staging area, add 1 to each Hide X value/i, (i) => i.zone === 'staging')
			x -= on(/While .+? is the Active location, reduce each Hide X value by 1/i, (i) => i.uid === g.active)
			x = Math.max(0, x)
			const most = on(/While .+? is in the staging area, players cannot commit more than 2 characters to a Hide test/i, (i) => i.zone === 'staging') ? 2 : 99
			const opts = characters(g, p).filter((c) => !c.exhausted).map((c) => c.uid)
			if (!job.picks[key] && opts.length) {
				g.queue.push({ kind: 'choose', player: p, title: `${job.title}: Hide ${x}`, text: `Choose characters to exhaust (up to ${Math.min(most, opts.length)}): their [willpower] against the [threat] of the top ${x} card${x === 1 ? '' : 's'}.`, options: opts, min: 0, max: Math.min(most, opts.length), key })
				return 'wait'
			}
			const who = (job.picks[key] ?? []).filter((u) => g.inst[u]).slice(0, most)
			for (const u of who) g.inst[u].exhausted = true
			const plus = on(/While .+? is the active location, characters get \+1 \[willpower\] while committed to Hide tests/i, (i) => i.uid === g.active)
			const minus = on(/While .+? is engaged with you, characters you control get -1 \[willpower\] during Hide tests/i, (i) => i.zone === 'engaged' && i.ctl === p)
			const will = who.reduce((k, u) => k + Math.max(0, stat(g, u, 'will') + plus - minus), 0)
			let threat = 0
			for (let k = 0; k < x && g.encounter.length; k++) {
				const id = g.encounter.shift()!
				g.encDiscard.push(id)
				threat += n((card(id) as { threat?: number }).threat)
				log(g, `Hide: ${card(id).name}.`)
			}
			threat += 2 * on(/While .+? is in the staging area, add 2 to the total \[threat\] of the discarded cards when a player resolves a Hide test/i, (i) => i.zone === 'staging')
			// "When a player makes a Hide test, add 1 to the total [threat] for each ally that player controls."
			if (on(/When a player makes a Hide test, add 1 to the total \[threat\] for each ally that player controls/i, (i) => i.uid === g.quest)) threat += characters(g, p).filter((c) => /Ally/.test(typeOf(g, c.uid))).length
			job.that = who
			const ok = will >= threat
			tally(g, ok ? 'pass' : 'fail')
			if (!ok) g.players[p].hidFail = { round: g.round, phase: g.phase }
			log(g, `Hide ${x}: ${will} [willpower] against ${threat} [threat]: ${pname(g, p)} ${ok ? 'passes' : 'fails'}.`)
			const then = ok ? s.pass : s.fail
			if (then) job.steps.splice(job.i + 1, 0, ...structuredClone(then))
			fire(g, { k: 'hide', player: p, ok })
			return 'ok'
		}
		case 'life': {
			const k = numberNow(g, s.n, job)
			if (s.set) {
				g.life = k
				log(g, `The Ring-bearer's life is ${k}.`)
			} else if (k < 0) loseLife(g, -k)
			else if (g.life != null) g.life += k
			return 'ok'
		}
		case 'pursuit': {
			const k = numberNow(g, s.n, job)
			if (s.set) g.pursuit = k
			// (a game saved before the pursuit value was kept: nothing to change)
			else if (g.pursuit == null || !k) return 'ok'
			else g.pursuit = Math.max(0, g.pursuit + k)
			log(g, s.set ? `👣 The pursuit value is ${g.pursuit}.` : `👣 The pursuit value ${k > 0 ? 'rises' : 'drops'} by ${Math.abs(k)} to ${g.pursuit} (${job.title}).`)
			return 'ok'
		}
		case 'captive': {
			const at = isengard(g)
			if (s.do === 'take') {
				for (const p of active(g)) {
					const opts = heroes(g, p).filter((h) => sideDef(g, h.uid).sphere !== 'Fellowship').map((h) => h.uid)
					const got = chooseCards(g, job, `${key}:${p}`, opts, 1, p, `${pname(g, p)}: choose the hero the Orcs carry off (a Captive).`)
					if (!got) return 'wait'
				}
				for (const u of active(g).flatMap((p) => job.picks[`${key}:${p}`] ?? heroes(g, p).filter((h) => sideDef(g, h.uid).sphere !== 'Fellowship').map((h) => h.uid))) {
					Object.assign(g.inst[u], { zone: 'attached', attachedTo: at, ctl: null, captive: true, committed: false })
					log(g, `⛓ ${nameOf(g, u)} is a Captive under To Isengard!`)
				}
				return 'ok'
			}
			const mine = captives(g).find((c) => c.attachedTo === job.src)
			if (s.do === 'attach') {
				if (mine || job.src == null || !g.inst[job.src]) return 'ok'
				const got = chooseCards(g, job, key, captives(g).map((c) => c.uid), 1, g.first, `${job.title}: choose the Captive he takes.`)
				if (!got) return 'wait'
				for (const u of got) {
					g.inst[u].attachedTo = job.src
					log(g, `⛓ ${nameOf(g, job.src)} takes ${nameOf(g, u)}.`)
				}
			} else if (mine) dealDamage(g, mine.uid, s.n ?? 1, job.title)
			return 'ok'
		}
		case 'questCap':
			g.questCap = { round: g.round, n: Math.min(s.n, g.questCap?.round === g.round ? g.questCap.n : s.n) }
			log(g, `No more than ${s.n} progress on the current quest this round.`)
			return 'ok'
		case 'engagedThreat':
			g.engagedThreat = { round: g.round, players: [...new Set([...(g.engagedThreat?.round === g.round ? g.engagedThreat.players : []), job.player])] }
			log(g, `Enemies engaged with ${pname(g, job.player)} add their [threat] to the staging area this round.`)
			return 'ok'
		case 'burden': {
			const deck = g.piles['Burden deck']
			const id = deck?.shift()
			if (!id) {
				log(g, '(The burden deck is empty.)')
				return 'ok'
			}
			if (s.to === 'shuffle') {
				g.encounter = shuffle([...g.encounter, id], g.rng)
				log(g, 'The top card of the burden deck is shuffled into the encounter deck.')
			} else {
				g.encounter.unshift(id)
				if (s.to === 'top') log(g, 'The top card of the burden deck goes on top of the encounter deck.')
				else {
					log(g, 'The top card of the burden deck is revealed.')
					g.jobs.splice(1, 0, sys({ k: 'reveal', player: job.player }, job.player))
				}
			}
			return 'ok'
		}
		case 'attachNamed': {
			const us = refs(g, s.to, job, key, `attach ${s.name} to`)
			if (!us) return 'wait'
			if (!us.length) return 'ok'
			const want = bareName(s.name)
			let uid = Object.values(g.inst).find((i) => bareName(nameOf(g, i.uid)) === want && i.attachedTo == null)?.uid
			if (uid == null) {
				const id = takeNamed(g, s.name)
				// it moves from another card (The One Ring, back to the Ring-bearer)
				uid = id ? addInst(g, id, 'attached', null, null) : Object.values(g.inst).find((i) => bareName(nameOf(g, i.uid)) === want)?.uid
				if (uid == null) {
					log(g, `(${s.name} not found.)`)
					return 'ok'
				}
			}
			const from = g.inst[uid].attachedTo
			g.inst[uid].zone = 'attached'
			g.inst[uid].attachedTo = us[0]
			g.inst[uid].ctl = g.inst[us[0]].ctl
			log(g, `${nameOf(g, uid)} is attached to ${nameOf(g, us[0])}.`)
			if (from !== us[0]) fire(g, { k: 'attached', uid, host: us[0] })
			return 'ok'
		}
		case 'zero': {
			const us = refs(g, s.to, job, key, 'reduce')
			if (!us) return 'wait'
			for (const u of us) {
				for (const st of s.stats) g.inst[u].mods.push({ stat: st, n: 0, set: 0, until: s.until ?? 'round' })
				log(g, `${nameOf(g, u)}'s ${s.stats.map((x) => STAT_LABEL[x]).join(', ')} ${s.stats.length > 1 ? 'are' : 'is'} 0 until the end of the ${s.until ?? 'round'}.`)
			}
			return 'ok'
		}
		case 'shuffleAside': {
			const want = bareName(s.name)
			if (s.own) {
				const P = g.players[job.player]
				const ally = Object.values(CARDS).find((c) => c.type === 'Ally' && c.back === 'encounter' && bareName(c.name) === want)
				if (!ally || (P.rangers ?? 0) >= (ally.limit ?? 3)) {
					log(g, `(No set aside ${s.name} is left.)`)
					return 'ok'
				}
				P.rangers = (P.rangers ?? 0) + 1
				g.encounter = shuffle([...g.encounter, ally.id], g.rng)
				log(g, `A set aside ${ally.name} is shuffled into the encounter deck.`)
				return 'ok'
			}
			if (s.all) {
				for (const pile of Object.values(g.piles)) for (let k = pile.length - 1; k >= 0; k--) if (bareName(card(pile[k]).name) === want) g.encounter.push(...pile.splice(k, 1))
				g.encounter = shuffle(g.encounter, g.rng)
				return 'ok'
			}
			for (const pile of Object.values(g.piles)) {
				const k = pile.findIndex((id) => bareName(card(id).name) === want)
				if (k < 0) continue
				const [id] = pile.splice(k, 1)
				g.encounter = shuffle([...g.encounter, id], g.rng)
				log(g, `An out of play ${card(id).name} is shuffled into the encounter deck.`)
				return 'ok'
			}
			log(g, `(No out of play ${s.name} is left.)`)
			return 'ok'
		}
		case 'shuffleSet': {
			for (const pile of Object.values(g.piles)) for (let k = pile.length - 1; k >= 0; k--) if (bareName(card(pile[k]).set ?? '') === bareName(s.set)) g.encounter.push(...pile.splice(k, 1))
			for (const [k, pile] of Object.entries(g.piles)) if (!pile.length) delete g.piles[k]
			g.encounter = shuffle(g.encounter, g.rng)
			log(g, `${s.set} is shuffled into the encounter deck.`)
			return 'ok'
		}
		case 'fetchAll': {
			const ids = [...g.encounter, ...g.encDiscard].filter((id) => R.printed(card(id), s.f))
			for (const id of ids) {
				let k = g.encounter.indexOf(id)
				if (k >= 0) g.encounter.splice(k, 1)
				else if ((k = g.encDiscard.indexOf(id)) >= 0) g.encDiscard.splice(k, 1)
				comeIn(g, id, 'staging', job.player)
			}
			if (!ids.length) log(g, '(None found.)')
			return 'ok'
		}
		case 'tuck': {
			const opts = Object.values(g.inst).filter((i) => matches(g, i.uid, s.f, job.player, job)).map((i) => i.uid)
			if (!opts.length || job.src == null) return 'ok'
			const us = chooseCards(g, job, key, opts, 1, g.first, `${job.title}: choose an enemy to put under it (out of play).`)
			if (!us) return 'wait'
			for (const u of us) {
				;(g.piles[`Under ${nameOf(g, job.src)} #${job.src}`] ??= []).push(g.inst[u].id)
				log(g, `${nameOf(g, u)} goes face down under ${nameOf(g, job.src)}.`)
				removeInst(g, u, 'gone')
			}
			return 'ok'
		}
		case 'under': {
			const top = g.piles[CROSSROADS]?.shift()
			if (!top) {
				log(g, 'No cards are left under The Cross-roads.')
				return 'ok'
			}
			const p = s.who === 'first' ? g.first : job.player
			log(g, `The top card under The Cross-roads is ${card(top).name}.`)
			if (s.do === 'play') comeIn(g, top, 'engaged', p)
			else {
				g.encounter.unshift(top)
				g.jobs.splice(1, 0, sys({ k: 'reveal', player: p, ...(s.engage ? { engage: true } : {}) }, p))
			}
			return 'ok'
		}
		case 'gate': {
			const pile = (g.piles[BLACK_GATE] ??= [])
			// a treachery puts itself there
			if (s.to.r === 'self' && (job.src == null || !g.inst[job.src])) {
				const at = job.srcId ? g.encDiscard.lastIndexOf(job.srcId) : -1
				if (at < 0) return 'ok'
				pile.push(...g.encDiscard.splice(at, 1))
				log(g, `${card(job.srcId!).name} goes facedown under The Black Gate (${pile.length}).`)
				return 'ok'
			}
			const us = refs(g, s.to, job, key, 'place under The Black Gate')
			if (!us) return 'wait'
			for (const u of us) {
				if (!g.inst[u] || R.forbidden(g, 'gate', u)) continue
				pile.push(g.inst[u].id)
				log(g, `${nameOf(g, u)} goes facedown under The Black Gate (${pile.length}).`)
				removeInst(g, u, 'gone')
			}
			return 'ok'
		}
		case 'untuck': {
			const k = Object.keys(g.piles).find((x) => x.endsWith(`#${job.src}`))
			if (!k) return 'ok'
			for (const id of g.piles[k]) comeIn(g, id, s.first ? 'engaged' : 'staging', g.first)
			delete g.piles[k]
			return 'ok'
		}
		case 'council':
			return council(g, job)
		case 'revealUntil': {
			const a = (job.asked ??= {})
			const now = staging(g).reduce((t, i) => t + stat(g, i.uid, 'threat'), 0)
			if (now >= s.n || !(g.encounter.length || g.encDiscard.length) || Number(a.shown ?? 0) >= 40) {
				log(g, `${now} [threat] in the staging area.`)
				return 'ok'
			}
			// reveal one, then look again
			a.shown = Number(a.shown ?? 0) + 1
			job.i--
			g.jobs.unshift(sys({ k: 'reveal', player: g.first }, g.first))
			return 'ok'
		}
		case 'takeBearer': {
			const u = ringBearer(g)
			const by = Object.values(g.inst).find((i) => bareName(nameOf(g, i.uid)) === bareName(s.by))
			if (u == null || !by) return 'ok'
			const h = g.inst[u]
			Object.assign(h, { damage: 0, progress: 0, res: 0, poison: undefined, committed: false, mods: [] })
			log(g, `💍 ${nameOf(g, u)} is facedown under ${nameOf(g, by.uid)}.`)
			// not discarded and not out of play for good: nothing "leaves play"
			g.taken = { by: by.uid, cards: [h, ...attachments(g, u)] }
			for (const i of g.taken.cards) delete g.inst[i.uid]
			return 'ok'
		}
		case 'freeBearer':
			freeBearer(g)
			return 'ok'
		case 'groupDiscard': {
			const opts = Object.values(g.inst).filter((i) => i.zone === 'play' && i.ctl != null && matches(g, i.uid, s.f, job.player, job)).map((i) => i.uid)
			const k = Math.min(s.n, opts.length)
			if (!k) return 'ok'
			const us = chooseCards(g, job, key, opts, k, g.first, `${job.title}: discard ${k} ${k === 1 ? 'ally' : 'allies'} (the players as a group).`)
			if (!us) return 'wait'
			for (const u of us) {
				log(g, `${nameOf(g, u)} is discarded.`)
				removeInst(g, u, 'discard')
			}
			return 'ok'
		}
		case 'asideIn': {
			const want = bareName(s.name)
			for (const pile of Object.values(g.piles)) {
				const k = pile.findIndex((id) => bareName(card(id).name) === want)
				if (k < 0) continue
				comeIn(g, pile.splice(k, 1)[0], 'engaged', job.player)
				break
			}
			return 'ok'
		}
		case 'undefActive':
			g.toActive = job.attack
			return 'ok'
		case 'reshuffle': {
			const k = g.encDiscard.map((id, i) => (R.printed(card(id), s.f) ? i : -1)).filter((i) => i >= 0).pop()
			if (k == null) return 'ok'
			const [id] = g.encDiscard.splice(k, 1)
			g.encounter = shuffle([...g.encounter, id], g.rng)
			log(g, `${card(id).name} is shuffled into the encounter deck.`)
			return 'ok'
		}
		case 'engageNext': {
			const e = job.attack
			if (e == null || !g.inst[e] || !isEnemy(g, e)) return 'ok'
			const from = g.inst[e].ctl ?? g.first
			const to = nextPlayer(g, from)
			engage(g, e, to)
			g.jobs.splice(1, 0, sys({ k: 'enemyAttack', enemy: e, player: to }, to))
			return 'ok'
		}
		case 'flip': {
			const i = twoFaced(g, s.to === 'Gollum' ? 'Smeagol' : 'Gollum')
			if (i) flipCard(g, i.uid, s.exhaust)
			return 'ok'
		}
		case 'fromVictory': {
			const ids = g.victory.filter((id) => R.printed(card(id), s.f))
			const out = s.to === 'deck' ? ids : ids.length ? [ids[pick(ids.length, g.rng)]] : []
			for (const id of out) g.victory.splice(g.victory.indexOf(id), 1)
			if (s.to === 'staging') for (const id of out) comeIn(g, id, 'staging', g.first)
			else if (out.length) {
				g.encounter = shuffle([...g.encounter, ...out], g.rng)
				log(g, `Shuffled from the victory display into the encounter deck: ${out.map((id) => card(id).name).join(', ')}.`)
			}
			return 'ok'
		}
		case 'shadowSelf': {
			const foe = Object.values(g.inst).find((i) => isEnemy(g, i.uid) && bareName(nameOf(g, i.uid)) === bareName(s.name))
			const k = foe && job.srcId ? g.encDiscard.lastIndexOf(job.srcId) : -1
			if (!foe || k < 0) return 'ok'
			foe.shadows.push(...g.encDiscard.splice(k, 1))
			foe.held = true
			log(g, `${job.title}: dealt to ${nameOf(g, foe.uid)} as a shadow card.`)
			fire(g, { k: 'shadowDealt', uid: foe.uid })
			return 'ok'
		}
		case 'fetchNamed': {
			const want = bareName(s.name)
			for (const pile of [g.encounter, g.encDiscard, g.victory]) {
				const k = pile.findIndex((id) => bareName(card(id).name) === want || bareName(card(id).name).replace(/u/g, 'û') === want.replace(/u/g, 'û'))
				if (k < 0) continue
				const [id] = pile.splice(k, 1)
				comeIn(g, id, 'staging', g.first)
				break
			}
			g.encounter = shuffle(g.encounter, g.rng)
			return 'ok'
		}
		case 'after': {
			const j: Job = { ...job, steps: structuredClone(s.then), i: 0, picks: {}, asked: {}, sub: true, alive: false }
			// "X makes an immediate attack against you. If this attack destroys a character, …"
			const hit = job.steps[job.i - 1]
			const him = hit?.s === 'immediateAttack' && job.attack == null ? refs(g, hit.to, job, String(job.i - 1), '')?.find((u) => isEnemy(g, u)) : undefined
			if (hit?.s === 'immediateAttack' && job.attack == null && him == null && s.kill) return 'ok'
			const foe = s.mine ? job.src : job.attack ?? him
			if (foe == null) g.jobs.splice(1, 0, j)
			else (g.later ??= []).push({ kill: s.kill, enemy: foe, job: j })
			return 'ok'
		}
		case 'perPlayer': {
			const ps = whoList(g, s.who, job)
			if (!ps) return 'wait'
			// what follows waits until every player is done
			const rest = { ...job, steps: job.steps.slice(job.i + 1), i: 0, picks: {}, asked: {}, alive: false, sub: true }
			job.steps = job.steps.slice(0, job.i + 1)
			g.jobs.splice(1, 0, ...ps.map((p) => ({ ...job, steps: structuredClone(s.steps), i: 0, picks: {}, asked: {}, player: p, who: p, alive: false, sub: true })), ...(rest.steps.length ? [rest] : []))
			return 'ok'
		}
		case 'lasting': {
			const us = refs(g, s.to, job, key, 'affect')
			if (!us) return 'wait'
			// "+X, where X is the discarded card's cost": worked out once, now
			// (a shadow effect's "you" is the defending player, so that is counted now too)
			const eff = s.eff.map((e) => (e.e === 'stat' && e.n.of && (job.fx === 'shadow' || /^(binnedCost|found|that|lost|discardCost)$/.test(e.n.of.o)) ? { ...e, n: { base: numberNow(g, e.n, job) } } : e))
			if (us.length) (g.lasting ??= []).push({ src: job.src ?? -1, uids: us, rule: { cond: [], t: 'players', eff }, until: s.until })
			for (const u of us) log(g, `${nameOf(g, u)}: until the end of the ${s.until} (${job.title}).`)
			job.that = us
			return 'ok'
		}
		case 'discardEnc': {
			for (let k = 0; k < s.n && g.encounter.length; k++) {
				const id = g.encounter.shift()!
				milled(g, id)
				;(g.found ??= []).push(id)
				tally(g, 'discard')
				log(g, `Discarded from the encounter deck: ${card(id).name}.`)
			}
			return 'ok'
		}
		case 'until': {
			g.found = []
			while (g.encounter.length && g.found.length < s.n) {
				const id = g.encounter.shift()!
				g.encDiscard.push(id)
				if (R.printed(card(id), s.f)) g.found.push(id)
			}
			log(g, g.found.length ? `Turned up: ${g.found.map((id) => card(id).name).join(', ')}.` : 'Nothing turned up.')
			return 'ok'
		}
		case 'found': {
			const came: number[] = []
			const p = s.defending ? (job.attack != null ? g.inst[job.attack]?.ctl : null) ?? g.combat?.player ?? job.player : job.player
			for (const id of (g.found ?? []).filter((id) => !s.f || R.printed(card(id), s.f))) {
				const k = g.encDiscard.lastIndexOf(id)
				if (k < 0) continue
				g.encDiscard.splice(k, 1)
				if (s.to === 'reveal') {
					g.encounter.unshift(id)
					g.jobs.splice(1, 0, sys({ k: 'reveal', player: job.player }, job.player))
					continue
				}
				const was = g.next
				comeIn(g, id, s.to === 'hand' ? 'staging' : s.to, p)
				if (g.inst[was]) came.push(was)
			}
			job.that = came
			g.found = []
			return 'ok'
		}
		case 'fetchEnc': {
			const k2 = `${key}:got`
			if (job.picks[k2]) return 'ok'
			let pool = [...(s.only ? [] : g.encounter), ...(s.discardToo ? (s.only ? g.encDiscard.slice().reverse() : g.encDiscard) : []), ...(s.vp ? g.victory : [])].filter((id) => R.printed(card(id), s.f))
			// "One of those enemies must be Great Warg Chief, if able."
			const first = s.prefer ? pool.filter((id) => bareName(card(id).name) === bareName(s.prefer!)) : []
			if (first.length) pool = first
			else if (s.not?.length) pool = pool.filter((id) => !s.not!.includes(card(id).name))
			if (!pool.length) {
				log(g, '(None found.)')
				if (!s.only) g.encounter = shuffle(g.encounter, g.rng)
				return 'ok'
			}
			if (s.only && s.choose) {
				g.queue.push({ kind: 'search', player: job.player, title: job.title, cards: pool, from: 'encDiscard', pick: 1, to: s.to, key: k2, rest: 'keep' })
				return 'wait'
			}
			if (s.only) {
				// the topmost one: no choice
				g.encDiscard.splice(g.encDiscard.lastIndexOf(pool[0]), 1)
				comeIn(g, pool[0], s.to, job.player)
				return 'ok'
			}
			g.queue.push({ kind: 'search', player: job.player, title: job.title, cards: pool, from: 'encounter', pick: 1, to: s.to, key: k2, rest: 'shuffle', ...(s.differ || s.must ? { must: 'to add to the staging area' } : s.reveal ? { must: 'to reveal' } : {}), ...(s.reveal ? { reveal: true } : {}) })
			return 'wait'
		}
		case 'putFromHand': {
			const k2 = `${key}:got`
			const who = s.that ? job.who ?? job.player : job.player
			const mine = heroes(g, who).map((h) => sideDef(g, h.uid).sphere)
			const can = g.players[who].hand.filter((id) => R.printed(card(id), s.f) && (s.max == null || Number(card(id).cost) <= s.max) && !(card(id).type === 'Ally' && allyFull(g, who)) && (!s.ownSphere || mine.includes(card(id).sphere)))
			if (job.picks[k2] || !can.length) return 'ok'
			g.queue.push({ kind: 'search', player: who, title: `${job.title}: put a card into play from your hand`, cards: can, from: 'hand', pick: 1, to: 'play', key: k2, rest: 'keep', ...(s.ownSphere ? { must: 'to put into play' } : {}) })
			return 'wait'
		}
		case 'helm': {
			if (s.do === 'noAttacks') {
				g.noAttacks = g.round
				log(g, 'Players cannot declare attacks this round.')
				return 'ok'
			}
			// DragnCards lays every copy in the staging area
			const all = staging(g).filter((i) => bareName(nameOf(g, i.uid)) === bareName(s.name))
			for (const i of all) removeInst(g, i.uid, 'gone')
			const each = all.slice(0, active(g).length).map((i) => i.id)
			if (s.do === 'aside') (g.piles['Set aside'] ??= []).push(...each)
			else if (s.do === 'intoDecks')
				active(g).forEach((p, k) => {
					if (!each[k]) return
					g.players[p].deck = shuffle([...g.players[p].deck, each[k]], g.rng)
					log(g, `${pname(g, p)} shuffles ${s.name} into the deck.`)
				})
			// stage 1B never happens: drop what it was about to do
			else g.jobs = g.jobs.filter((j) => j === job || j.src == null || j.src !== g.quest)
			return 'ok'
		}
		case 'shuffleSelf': {
			if (job.srcId && card(job.srcId).back === 'player') {
				// Beorn: "shuffle Beorn back into your deck" (if he is still in play)
				if (job.src == null || !g.inst[job.src]) return 'ok'
				removeInst(g, job.src, 'deckShuffle')
				log(g, `${card(job.srcId).name} is shuffled back into the deck.`)
				return 'ok'
			}
			if (job.src != null && g.inst[job.src]) removeInst(g, job.src, s.top ? 'encTop' : 'deckShuffle')
			else if (job.srcId) {
				const k = g.encDiscard.lastIndexOf(job.srcId)
				if (k >= 0) g.encDiscard.splice(k, 1)
				g.encounter = s.top ? [job.srcId, ...g.encounter] : shuffle([...g.encounter, job.srcId], g.rng)
			}
			log(g, `${job.title} ${s.top ? 'goes on top of' : 'is shuffled into'} the encounter deck.`)
			return 'ok'
		}
		case 'asRevealed': {
			const c = job.srcId ? card(job.srcId) : null
			const wr = c && abilities(c.text).find((a) => a.kind === 'whenRevealed')
			if (c && wr) g.jobs.splice(1, 0, effJob(g, `When Revealed: ${c.name}`, wr.body, null, job.player, { srcId: job.srcId }))
			return 'ok'
		}
		case 'assign': {
			const opts = Object.keys(g.inst).map(Number).filter((u) => matches(g, u, s.f, job.player, job))
			if (!opts.length || s.n <= 0 || job.picks[key]) return 'ok'
			job.picks[key] = [1]
			const all = Math.min(s.n, roomFor(g, opts) || s.n)
			g.queue.push({ kind: 'assign', player: job.player, n: all, title: `${job.title}: assign ${all} damage`, options: opts })
			return 'wait'
		}
		case 'token': {
			const us = refs(g, s.to, job, key, s.n < 0 ? 'remove tokens from' : 'place tokens on')
			if (!us) return 'wait'
			for (const u of us) {
				const i = g.inst[u]
				if (s.what === 'damage' && s.n > 0) dealDamage(g, u, s.n, job.title)
				else if (s.what === 'damage') heal(g, u, -s.n)
				else if (s.what === 'progress' && s.n > 0) {
					if (job.srcId && card(job.srcId).back === 'player' && besieged(g, u)) log(g, `Assault: player card effects can't place progress on ${nameOf(g, u)}.`)
					else addProgress(g, u, s.n)
				}
				else if (s.what === 'progress' && s.n < 0 && /Quest/.test(typeOf(g, u)) && nightmareTaker(g)) {
					const nm = nightmareTaker(g)!
					nm.progress += 1
					log(g, `${nameOf(g, nm.uid)}: progress is placed here instead (${nm.progress}).`)
				}
				else {
					const was = i[s.what]
					if (s.perRound != null && s.n > 0) {
						const had = i.gained?.round === g.round ? i.gained.n : 0
						const k = Math.min(s.n, s.perRound - had)
						i.gained = { round: g.round, n: had + k }
						i.res += k
						if (k) log(g, `${nameOf(g, u)}: +${k} resource.`)
						continue
					}
					i[s.what] = Math.max(0, s.max != null && s.n > 0 ? Math.max(was, Math.min(s.max, was + s.n)) : was + s.n)
					if (s.what === 'res' && i.res < was && sideDef(g, u).sphere === 'Baggins') bagginsGone(g, was - i.res)
					if (i[s.what] !== was) log(g, `${nameOf(g, u)}: ${i[s.what] > was ? '+' : ''}${i[s.what] - was} ${s.what === 'res' ? 'resource' : 'progress'}.`)
					if (s.what === 'res' && was && !i.res && hasKw(g, u, 'Time')) fire(g, { k: 'timeUp', uid: u })
				}
			}
			job.that = us
			return 'ok'
		}
		case 'move': {
			const a = refs(g, s.from, job, key + 'a', 'take from')
			if (!a) return 'wait'
			const b = refs(g, s.to, job, key + 'b', 'give to')
			if (!b) return 'wait'
			if (!a.length || !b.length) return 'ok'
			const k = Math.min(s.n, g.inst[a[0]][s.what])
			g.inst[a[0]][s.what] -= k
			g.inst[b[0]][s.what] += k
			log(g, `${k} moves from ${nameOf(g, a[0])} to ${nameOf(g, b[0])}.`)
			return 'ok'
		}
		case 'activate': {
			const us = refs(g, s.to, job, key, 'make the active location')
			if (!us) return 'wait'
			if (!us.length || !isLocation(g, us[0])) return 'ok'
			if ((s.second || (twoActive(g) && g.active2 == null)) && g.active != null && g.active !== us[0]) {
				if (g.active2 != null && g.inst[g.active2]) toStaging(g, g.active2)
				g.inst[us[0]].zone = 'active'
				g.active2 = us[0]
				log(g, `${nameOf(g, us[0])} is a second active location.`)
				fire(g, { k: 'active', uid: us[0] })
				return 'ok'
			}
			if (g.active != null && g.active !== us[0]) toStaging(g, g.active)
			g.inst[us[0]].zone = 'active'
			g.active = us[0]
			log(g, `${nameOf(g, us[0])} is the active location.`)
			fire(g, { k: 'active', uid: us[0] })
			return 'ok'
		}
		case 'advance': {
			if (g.quest == null) return 'ok'
			if (s.n != null) {
				const ks = g.questDeck.map((id, k) => (n(card(id).cost) === s.n ? k : -1)).filter((k) => k >= 0)
				if (!ks.length) {
					log(g, `(There is no stage ${s.n} to go to.)`)
					return 'ok'
				}
				const [id] = g.questDeck.splice(s.random ? ks[pick(ks.length, g.rng)] : ks[0], 1)
				g.questDeck.unshift(id)
			}
			if (!g.questDeck.length) return 'ok'
			const q = g.inst[g.quest]
			g.questDiscard.push(q.id)
			removeInst(g, q.uid, 'gone')
			startQuestDeck(g)
			return 'ok'
		}
		case 'setUndefended':
			for (const j of g.jobs) if (j.sys?.k === 'attackDamage') j.sys = { ...j.sys, defender: null }
			log(g, 'The attack counts as undefended.')
			return 'ok'
		case 'end':
			endGame(g, s.win, job.title.replace(/^Forced: /, ''))
			return 'ok'
		case 'eliminate': {
			const ps = whoList(g, s.who, job)
			if (!ps) return 'wait'
			for (const p of ps) eliminate(g, p, job.title.replace(/^Forced: /, ''))
			return 'ok'
		}
		case 'currentQuest': {
			const opts = [g.quest!, ...staging(g).filter((i) => isSideQuest(g, i.uid) || (isExtraStage(g, i.uid) && !riddleStage(g, i.uid))).map((i) => i.uid)]
			const us = chooseCards(g, job, key, opts, 1, g.first, 'Choose the quest to work on this round.')
			if (!us) return 'wait'
			g.current = us[0] === g.quest ? null : us[0]
			log(g, `This round's quest: ${nameOf(g, us[0])}.`)
			if (g.current != null) fire(g, { k: 'stageNew', uid: g.current, n: -1 })
			return 'ok'
		}
		case 'used': {
			const i = job.src != null ? g.inst[job.src] : null
			if (i) i.used = { ...(i.used ?? {}), [s.key]: true }
			return 'ok'
		}
		case 'compass': {
			const k2 = `${key}:got`
			const spots = staging(g).filter((i) => isLocation(g, i.uid)).map((i) => i.uid)
			if (!job.picks[k2]) {
				const top = g.encounter.slice(0, 5).filter((id) => card(id).type === 'Location')
				g.found = []
				if (top.length && spots.length) {
					g.queue.push({ kind: 'search', player: job.player, title: job.title, cards: top, from: 'encounter', pick: 1, to: 'name', key: k2, rest: 'keep', note: 'Tap the location to switch in.' })
					return 'wait'
				}
				log(g, 'No location to switch.')
			}
			const id = g.found?.[0]
			if (id) {
				const out = chooseCards(g, job, `${key}:out`, spots, 1, job.player, `${job.title}: switch ${card(id).name} with which location?`)
				if (!out) return 'wait'
				if (out[0] != null) {
					const back = g.inst[out[0]].id
					g.encounter.splice(g.encounter.indexOf(id), 1)
					removeInst(g, out[0], 'gone')
					g.encounter.push(back)
					comeIn(g, id, 'staging', job.player)
				}
			}
			g.encounter = shuffle(g.encounter, g.rng)
			return 'ok'
		}
		case 'tome': {
			const k2 = `${key}:got`
			if (!job.picks[k2]) {
				const ids = tomeable(g, job.player, s.sphere)
				g.found = []
				if (!ids.length) {
					log(g, 'No event to play.')
					return 'ok'
				}
				g.queue.push({ kind: 'search', player: job.player, title: job.title, cards: ids, from: 'deck', pick: 1, to: 'name', key: k2, rest: 'keep', note: 'Tap the event to play.' })
				return 'wait'
			}
			if (g.found?.length) job.steps = [...job.steps.slice(0, job.i + 1), { s: 'offer', ids: [...g.found], that: [], pile: true }, ...job.steps.slice(job.i + 1)]
			return 'ok'
		}
		case 'offer': {
			const P = g.players[job.player]
			if (s.pile) {
				s.ids = s.ids.filter((id) => P.discard.includes(id))
				if (job.picks[key] || !s.ids.length) return 'ok'
				g.queue.push({ kind: 'offer', player: job.player, title: job.title, cards: s.ids })
				return 'wait'
			}
			const top = topUsed(g, job.player) ? undefined : topCard(g, job.player)
			s.ids = s.ids.filter((id) => !spentUp(g, job.player, id)).filter((id) => (P.hand.includes(id) && (card(id).type === 'Ally' || canAfford(g, job.player, id))) || (id === top && (card(id).type === 'Ally' || affordsTop(g, job.player, id))))
			if (job.picks[key] || !s.ids.length) return 'ok'
			g.queue.push({ kind: 'offer', player: job.player, title: job.title, cards: s.ids })
			return 'wait'
		}
		case 'cancel': {
			if (R.barred(g, 'cancel', job.player) || (s.what === 'wr' && R.barred(g, 'cancelWr', job.player))) {
				log(g, 'It can’t be canceled.')
				return 'ok'
			}
			const had = g.jobs.some((j) => j.fx === s.what)
			// Fire-filled Trench: an event that would cancel a treachery's effects is cancelled itself
			const top = s.what === 'wr' ? g.jobs.find((j) => j.fx === 'wr') : undefined
			const trench = top?.srcId && card(top.srcId).type === 'Treachery' && job.srcId && card(job.srcId).type === 'Event' ? Object.values(g.inst).find((i) => isLocation(g, i.uid) && /When a player plays an event that would cancel the effects of a treachery card just revealed from the encounter deck, cancel the effects of that event/i.test(plain(sideDef(g, i.uid).text))) : undefined
			if (trench) {
				log(g, `🔥 ${nameOf(g, trench.uid)} cancels ${card(job.srcId!).name}.`)
				job.steps = job.steps.slice(0, job.i + 1)
				removeInst(g, trench.uid, 'discard')
				return 'ok'
			}
			if (s.what === 'wr') {
				const hit = g.jobs.find((j) => j.fx === 'wr')
				g.jobs = g.jobs.filter((j) => j.fx !== 'wr')
				if (hit?.srcId) fire(g, { k: 'canceled', id: hit.srcId, player: job.player })
			} else {
				const k = g.jobs.findIndex((j) => j.fx === 'shadow')
				// "The Balrog and shadow cards dealt to The Balrog are immune to player card effects."
				const dark = k >= 0 ? g.jobs[k].srcId : undefined
				const foe = k >= 0 ? g.jobs[k].attack : undefined
				if (foe != null && g.inst[foe] && !g.inst[foe].noKw && job.srcId && card(job.srcId).back === 'player' && (/shadow cards dealt to .+? are immune to player card effects/i.test(plain(sideDef(g, foe).text)) || (questSays(g, /encounter cards dealt to .+? are immune to player card effects/i) && hasKw(g, foe, 'Immune to player card effects')))) {
					log(g, 'Its shadow cards are immune to player card effects.')
					return 'ok'
				}
				if (k >= 0) g.jobs.splice(k, 1)
				if (dark) fire(g, { k: 'canceled', id: dark, shadow: true })
			}
			log(g, had ? `${s.what === 'wr' ? 'The “When Revealed” effects are' : 'The shadow effect is'} canceled.` : '(Nothing to cancel.)')
			return 'ok'
		}
		case 'spend': {
			const from = poolOf(g, job.src)
			if (from) {
				from.res = Math.max(0, from.res - s.n)
				log(g, `${nameOf(g, from.uid)} spends ${s.n} resource${s.n === 1 ? '' : 's'}.`)
			}
			return 'ok'
		}
		case 'undef':
			job.steps.splice(job.i + 1, 0, ...(und ? s.yes : s.no))
			return 'ok'
		case 'breaking':
			return breaking(g, s.do, s.n ?? 0, job, key)
		case 'options': {
			const k2 = `${key}:opt`
			if (job.asked?.[k2] == null) {
				// "either discard an ally, or …" without an ally: only what can be done
				const can = s.opts.map((o) => {
					const x = o[0]
					// "or exhaust The One Ring and …", "either flip Smeagol to Gollum, or Gollum makes an immediate attack"
					if (o.some((y) => y.s === 'exhaust' && y.to.r === 'named' && !refs(g, y.to, job, '', '')?.some((u) => !g.inst[u].exhausted))) return false
					if (x?.s === 'flip') return !!twoFaced(g, x.to === 'Gollum' ? 'Smeagol' : 'Gollum')
					// 1 for each threat dial at most
					if (x?.s === 'grey' && x.do === 'fear') return !fearOf(g, facingIt(g, job)) && !!g.piles['Set aside']?.some((id) => card(id).name === FEAR)
					if (x?.s === 'ungol' && x.do === 'hand') return g.players[job.player].hand.length >= 3
					if (o[1]?.s === 'heal' && (x?.s === 'spend' || x?.s === 'discardHand')) return canPay(g, [x], job.src, job.player)
					if (x?.s === 'ally' && x.do === 'mend') return mendable(g, job.player).length > 0
					if (x?.s === 'assign') return Object.keys(g.inst).some((u) => matches(g, Number(u), x.f, job.player, job))
					if (x?.s === 'endPhase') return g.phase === 'staging'
					// Gwaihir: "spend 1 [fellowship] resource and discard Gwaihir to discard a non-unique enemy"
					if (x?.s === 'pay' && o[1]?.s === 'discard') return canPay(g, [x], job.src, job.player) && o.every((y) => y.s !== 'discard' || y.to.r !== 'choose' || Object.keys(g.inst).some((u) => matches(g, Number(u), (y.to as Extract<Ref, { r: 'choose' }>).f, job.player, job)))
					const deep = x?.s === 'after' ? x.then[0] : x
					if (deep?.s === 'gate') return gateable(g, deep.to, job)
					if (x?.s === 'under') return !!g.piles[CROSSROADS]?.length
					if (x?.s === 'fromVictory') return g.victory.some((id) => R.printed(card(id), x.f))
					if (x?.s === 'fetchEnc' && x.vp) return [...g.encounter, ...g.encDiscard, ...g.victory].some((id) => R.printed(card(id), x.f))
					// "either discard 1 card from your hand, or …" with an empty hand
					const h = o.length === 1 ? o[0] : null
					if (h?.s === 'discardRandom' && h.who === 'each') return active(g).some((p) => g.players[p].hand.length)
					if (h && (h.s === 'discardHand' || h.s === 'discardRandom') && (h.who === 'you' || h.who === 'defending') && typeof h.n === 'number') return g.players[h.who === 'you' ? job.player : g.combat?.player ?? job.player].hand.length >= h.n
					const to = o.length === 1 && 'to' in o[0] ? (o[0].to as Ref | string) : null
					if (!to || typeof to === 'string' || (to.r !== 'named' && to.r !== 'each' && to.r !== 'most' && !(to.r === 'choose' && (to.by ?? 'you') === 'you'))) return true
					return Object.keys(g.inst).map(Number).some((u) => (to.r === 'named' ? bareName(nameOf(g, u)) === bareName(to.name) : matches(g, u, to.f, job.player, job)) && !(h?.s === 'exhaust' && g.inst[u].exhausted))
				})
				if (can.filter(Boolean).length === 1) {
					log(g, `${job.title}: ${s.labels[can.indexOf(true)]}.`)
					job.steps.splice(job.i + 1, 0, ...s.opts[can.indexOf(true)])
					return 'ok'
				}
				if (!can.includes(true) && s.opts.every((o) => (o[0]?.s === 'grey' && o[0].do === 'fear') || (s.opts[0][0]?.s === 'grey' && o[0]?.s === 'discard') || ['under', 'gate'].includes(o[0]?.s) || (o[0]?.s === 'immediateAttack') || (o.length === 1 && ['exhaust', 'discardRandom'].includes(o[0].s)))) {
					log(g, `${job.title}: neither can be done.`)
					return 'ok'
				}
				g.queue.push({ kind: 'ask', title: job.title, text: 'Choose one:', player: job.player, key: k2, options: s.labels })
				return 'wait'
			}
			job.steps.splice(job.i + 1, 0, ...(s.opts[Number(job.asked[k2])] ?? []))
			return 'ok'
		}
		case 'pickPlayer': {
			const ps = whoList(g, s.who, job)
			if (!ps) return 'wait'
			job.who = ps[0]
			return 'ok'
		}
		case 'threatPer': {
			const ps = whoList(g, s.who, job)
			if (!ps) return 'wait'
			for (const p of ps) {
				const k = s.per === 'uncommitted' ? characters(g, p).filter((c) => !c.committed).length : engaged(g, p).length
				if (k) raiseThreat(g, p, s.n * k, job.title)
			}
			return 'ok'
		}
		case 'noDefense': {
			const us = refs(g, s.to, job, key, 'affect')
			if (!us) return 'wait'
			for (const u of us) {
				const d = stat(g, u, 'def')
				if (d) g.inst[u].mods.push({ stat: 'def', n: -d, until: 'phase' })
				log(g, `${nameOf(g, u)} doesn't count its [defense].`)
			}
			return 'ok'
		}
		case 'stagingThreat':
			if (s.perDamage) {
				g.stagingDamage = (g.stagingDamage ?? 0) + s.n
				log(g, `The staging area gets +${s.n} [threat] for each damage on an active location until the end of the phase.`)
				return 'ok'
			}
			g.stagingBonus = (g.stagingBonus ?? 0) + s.n
			log(g, `The staging area gets +${s.n} [threat] until the end of the phase.`)
			return 'ok'
		case 'discardTop': {
			const ps = whoList(g, s.who, job)
			if (!ps) return 'wait'
			for (const p of ps) {
				const P = g.players[p]
				;(g.found ??= []).push(...fromDeck(g, p, s.n))
			}
			return 'ok'
		}
		case 'shuffleDeck': {
			const ps = whoList(g, s.who, job)
			if (!ps) return 'wait'
			for (const p of ps) g.players[p].deck = shuffle(g.players[p].deck, g.rng)
			return 'ok'
		}
		case 'peekEnc': {
			if (job.picks[key]) return 'ok'
			job.picks[key] = [1]
			g.queue.push({ kind: 'peek', title: job.title, player: job.player, cards: g.encounter.slice(0, s.n), mayBottom: s.mayBottom })
			return 'wait'
		}
		case 'pick': {
			const us = refs(g, s.to, job, key, 'choose')
			if (!us) return 'wait'
			job.that = us
			return 'ok'
		}
		case 'poison': {
			const r = s.to.r === 'choose' ? { ...s.to, f: { ...s.to.f, ko: false } } : s.to
			const us = refs(g, r, job, key, `give ${s.n} poison to`)
			if (!us) return 'wait'
			for (const u of us) {
				const i = g.inst[u]
				if (!i || !isCharacter(g, u) || i.ko || s.n <= 0) continue
				i.poison = (i.poison ?? 0) + s.n
				log(g, `🕷 ${nameOf(g, u)} gets ${s.n} poison (${i.poison}).`)
			}
			job.that = us
			return 'ok'
		}
		case 'unpoison': {
			// the most poisoned characters first, heroes before allies
			let left = s.n
			const ps = Object.values(g.inst).filter((i) => i.poison).sort((a, b) => Number(isHero(g, b.uid)) - Number(isHero(g, a.uid)) || (b.poison ?? 0) - (a.poison ?? 0))
			for (const i of ps) {
				const k = Math.min(left, i.poison ?? 0)
				i.poison = (i.poison ?? 0) - k
				left -= k
				if (k) log(g, `${nameOf(g, i.uid)} loses ${k} poison.`)
			}
			return 'ok'
		}
		case 'ko': {
			const us = refs(g, s.to, job, key, 'make unconscious')
			if (!us) return 'wait'
			for (const u of us) {
				const i = g.inst[u]
				if (!i || !isCharacter(g, u) || i.ko) continue
				i.ko = true
				i.exhausted = true
				const was = i.committed
				if (was) tally(g, 'unquest')
				i.committed = false
				if (was) fire(g, { k: 'unquest', uid: u })
				log(g, `💤 ${nameOf(g, u)} is unconscious.`)
				// "When attached hero becomes unconscious, discard Spider Bite."
				for (const a of attachments(g, u)) if (/When attached hero becomes unconscious, discard/i.test(plain(card(a.id).text))) removeInst(g, a.uid, 'discard')
			}
			job.that = us
			return 'ok'
		}
		case 'poisonDamage': {
			for (const i of Object.values(g.inst)) if (i.poison && isCharacter(g, i.uid)) dealDamage(g, i.uid, i.poison, job.title, job.src != null ? [job.src] : [])
			checkDeaths(g)
			return 'ok'
		}
		case 'nameSphere': {
			const SP = ['Leadership', 'Lore', 'Spirit', 'Tactics', 'Neutral']
			if (job.asked?.[key] == null) {
				g.queue.push({ kind: 'ask', title: job.title, text: 'Name a sphere: every questing character outside it (except Baggins characters) is removed from the quest.', player: g.first, key, options: SP })
				return 'wait'
			}
			const sp = SP[Number(job.asked[key]) || 0]
			log(g, `${pname(g, g.first)} names ${sp}.`)
			for (const i of Object.values(g.inst)) {
				const own = sideDef(g, i.uid).sphere
				if (!i.committed || !isCharacter(g, i.uid) || own === 'Baggins' || own === sp) continue
				i.committed = false
				tally(g, 'unquest')
				fire(g, { k: 'unquest', uid: i.uid })
				log(g, `${nameOf(g, i.uid)} is removed from the quest.`)
			}
			return 'ok'
		}
		case 'strike': {
			const us = refs(g, s.to, job, key, 'be attacked')
			const me = job.src
			if (!us) return 'wait'
			if (!us.length || me == null || !g.inst[me]) return 'ok'
			const d = us[0]
			const atk = attackTotal(g, [me], d)
			const dmg = Math.max(0, atk - stat(g, d, 'def'))
			log(g, `${nameOf(g, me)} attacks ${nameOf(g, d)}: ${atk} [attack] vs ${stat(g, d, 'def')} [defense].`)
			dealDamage(g, d, dmg, 'attack', [me])
			checkDeaths(g, [me])
			return 'ok'
		}
		case 'split': {
			if (active(g).length === 1) {
				for (const i of staging(g)) if (i.enc && !isExtraStage(g, i.uid)) removeInst(g, i.uid, 'discard')
				log(g, 'Lost in the Dark: with no other players, this stage and its staging area are discarded.')
			} else log(g, 'Lost in the Dark: the first player is captured (stage 3). This table keeps one staging area for everyone.')
			return 'ok'
		}
		case 'resetStage': {
			// "reset the quest deck to stage 2B": the current stage goes back on top of the quest deck
			const k = g.questDiscard.findIndex((id) => n(card(id).cost) === s.n)
			if (k < 0 || g.quest == null) return 'ok'
			const [id] = g.questDiscard.splice(k, 1)
			g.questDeck.unshift(g.inst[g.quest].id)
			removeInst(g, g.quest, 'gone')
			const uid = addInst(g, id, 'quest', null, null, 'B')
			g.quest = uid
			g.stage = s.n
			log(g, `📜 Back to stage ${s.n}: ${nameOf(g, uid)}.`)
			return 'ok'
		}
		case 'willAttack': {
			const ps = active(g)
			const will = (p: number) => Object.values(g.inst).filter((i) => i.committed && i.ctl === p && isCharacter(g, i.uid)).reduce((t, i) => t + stat(g, i.uid, questingWith(g, i)), 0)
			const top = Math.max(...ps.map(will))
			const p = ps.find((q) => will(q) === top) ?? g.first
			for (const u of Object.values(g.inst).filter((i) => matches(g, i.uid, s.f, job.player, job)).map((i) => i.uid).reverse()) g.jobs.splice(1, 0, sys({ k: 'enemyAttack', enemy: u, player: p, noShadow: true }, p))
			return 'ok'
		}
		case 'ire': {
			const ds = Object.values(g.inst).filter((i) => matches(g, i.uid, s.f, job.player, job)).map((i) => i.uid)
			const add: Job[] = []
			for (const p of turnOrder(g)) for (const u of ds) add.push(sys({ k: 'enemyAttack', enemy: u, player: p, noShadow: true }, p))
			if (s.progress) add.push({ title: job.title, steps: [{ s: 'ireEnd', f: s.f, base: g.tally?.kill ?? 0 }], i: 0, src: null, player: job.player, that: [], picks: {} })
			if (s.block) add.push({ title: job.title, steps: [{ s: 'noQuestProgress', base: g.tally?.kill ?? 0 }], i: 0, src: null, player: job.player, that: [], picks: {} })
			g.jobs.splice(1, 0, ...add)
			return 'ok'
		}
		case 'ireEnd': {
			const k = (g.tally?.kill ?? 0) - s.base
			if (k > 0) for (const i of Object.values(g.inst)) if (matches(g, i.uid, s.f, job.player, job)) addProgress(g, i.uid, k)
			return 'ok'
		}
		case 'spendOr': {
			const it = Object.values(g.inst).find((i) => bareName(nameOf(g, i.uid)) === bareName(s.name))
			const x = it?.progress ?? 0
			const purse2 = Object.values(g.inst).filter((i) => i.ctl != null && isHero(g, i.uid) && sideDef(g, i.uid).sphere === s.sphere)
			const have = purse2.reduce((t, i) => t + i.res, 0)
			if (have < x) {
				log(g, `Not enough [${s.sphere.toLowerCase()}] resources (${x} needed).`)
				job.steps.splice(job.i + 1, 0, ...s.or)
				return 'ok'
			}
			if (job.asked?.[key] == null) {
				g.queue.push({ kind: 'ask', title: job.title, text: `Spend ${x} [${s.sphere.toLowerCase()}] resource${x === 1 ? '' : 's'}? If not: ${s.or.length ? 'the other effect happens' : ''}.`, player: g.first, key, yes: `Spend ${x}`, no: 'No' })
				return 'wait'
			}
			if (!job.asked[key]) {
				job.steps.splice(job.i + 1, 0, ...s.or)
				return 'ok'
			}
			let left = x
			for (const h of purse2) {
				const k = Math.min(left, h.res)
				h.res -= k
				if (k) h.paidRound = g.round
				left -= k
			}
			bagginsGone(g, x)
			return 'ok'
		}
		case 'guessType': {
			const TYPES = ['Enemy', 'Location', 'Treachery', 'Objective']
			if (job.asked?.[key] == null) {
				g.queue.push({ kind: 'ask', title: job.title, text: 'Name a card type: if the top card of the encounter deck is not that type, you go back.', player: g.first, key, options: TYPES })
				return 'wait'
			}
			const top = g.encounter[0]
			job.asked.miss = !top || !card(top).type.includes(TYPES[Number(job.asked[key]) || 0])
			return 'ok'
		}
		case 'noQuestProgress': {
			const q = g.current ?? g.quest
			if ((g.tally?.kill ?? 0) > s.base && q != null) {
				;(g.lasting ??= []).push({ src: q, uids: [q], rule: { cond: [], t: 'self', eff: [{ e: 'no', act: 'progress' }] }, until: 'round' })
				log(g, 'No progress can be placed on the current quest this round.')
			}
			return 'ok'
		}
		case 'switchQuest': {
			const cur = g.current ?? g.quest
			const opts = [g.quest, ...staging(g).filter((i) => isSideQuest(g, i.uid) || (isExtraStage(g, i.uid) && !riddleStage(g, i.uid))).map((i) => i.uid)].filter((u): u is number => u != null && u !== cur)
			if (!opts.length) {
				if (s.doomed) for (const q of active(g)) raiseThreat(g, q, s.doomed, `Doomed ${s.doomed}: ${job.title}`)
				return 'ok'
			}
			const us = chooseCards(g, job, key, opts, 1, g.first, `${job.title}: choose the current quest until the end of the round.`)
			if (!us) return 'wait'
			g.current = us[0] === g.quest ? null : us[0]
			log(g, `${nameOf(g, us[0])} is the current quest this round.`)
			return 'ok'
		}
		case 'takeControl': {
			const us = refs(g, s.to, job, key, 'take control of')
			if (!us) return 'wait'
			let to = s.you ? job.player : g.first
			if (s.pick) {
				const who = turnOrder(g)
				const a = (job.asked ??= {})
				if (who.length > 1 && a[key] == null) {
					g.queue.push({ kind: 'ask', title: job.title, text: 'Who takes control?', player: g.first, key, options: who.map((q) => pname(g, q)) })
					return 'wait'
				}
				to = who[Number(a[key] ?? 0)]
			}
			for (const u of us) {
				const i = g.inst[u]
				i.zone = 'play'
				i.ctl = to
				i.attachedTo = null
				log(g, `${pname(g, i.ctl)} takes control of ${nameOf(g, u)}.`)
			}
			return 'ok'
		}
		case 'wizardry': {
			if (s.shadow) {
				const w = job.wizard ? wizardry(g, job.wizard, job.who ?? job.player, true) : null
				if (w) g.jobs.splice(1, 0, w)
				return 'ok'
			}
			const ws = actives(g).flatMap((u) => wizardry(g, g.inst[u].id, g.first) ?? [])
			if (ws.length) g.jobs.splice(1, 0, ...ws)
			else {
				log(g, `${job.title}: no Wizardry effect, so it gains surge.`)
				g.jobs.splice(1, 0, ...surged(g, job.player))
			}
			return 'ok'
		}
		case 'fort':
			return fort(g, s, job, key)
		case 'embassy':
			return embassy(g, job, key)
		case 'noHarm':
			if (job.attack != null && g.inst[job.attack]) g.inst[job.attack].harmless = true
			return 'ok'
		case 'them':
			job.that = s.uids.filter((u) => g.inst[u])
			return 'ok'
		case 'putSelf':
			return 'ok'
		case 'payX': {
			if (!job.srcId) return 'ok'
			const most = payers(g, job.player, job.srcId).reduce((t, u) => t + g.inst[u].res, 0)
			// Stand and Fight: only what an ally in a discard pile costs
			const ally = job.steps.find((x) => x.s === 'fromPile')
			const can = ally?.s === 'fromPile' && ally.x ? [...new Set(inPiles(g, ally, job.player, job.srcId).map((c) => n(card(c.id).cost)))].filter((k) => k <= most).sort((a, b) => a - b) : Array.from({ length: Math.min(most, job.steps.some((x) => x.s === 'lead3' && x.do === 'west') ? outlands(g, job.player) : most) + 1 }, (_, k) => k)
			if (can.length > 1 && job.asked?.[key] == null) {
				g.queue.push({ kind: 'ask', title: job.title, text: `How much do you pay for X? (You have ${most}.)`, player: job.player, key, options: can.map((k) => `X = ${k}`) })
				return 'wait'
			}
			job.x = can[Number(job.asked?.[key] ?? 0)] ?? 0
			pay(g, job.player, job.srcId, job.x)
			log(g, `X is ${job.x}.`)
			return 'ok'
		}
		case 'lookTop': {
			const ps = whoList(g, 'choose', job)
			if (!ps) return 'wait'
			const P = g.players[ps[0]]
			const a = (job.asked ??= {})
			const ask = (k: string, from: number, must: string) => g.queue.push({ kind: 'search', player: job.player, title: job.title, cards: P.deck.slice(from, Number(a.left)), from: 'deck', pick: 1, to: 'name', key: k, rest: 'keep', must })
			a.left ??= Math.min(s.n, P.deck.length)
			if (!a.left) return 'ok'
			if (!a.took) {
				if (!job.picks[`${key}:take`]) {
					ask(`${key}:take`, 0, `add to ${job.player === ps[0] ? 'your' : `${P.name}'s`} hand`)
					return 'wait'
				}
				const [id] = P.deck.splice(g.picked![0], 1)
				P.hand.push(id)
				log(g, `${job.title}: ${P.name} gets 1 of the top ${a.left} cards of the deck.`)
				a.took = 1
				a.left = Number(a.left) - 1
				a.pos = 0
			}
			// the others go back in any order
			for (; Number(a.left) - Number(a.pos) > 1; a.pos = Number(a.pos) + 1) {
				const at = Number(a.pos)
				if (!job.picks[`${key}:back${at}`]) {
					ask(`${key}:back${at}`, at, at ? 'put back next' : 'put back on top')
					return 'wait'
				}
				const [id] = P.deck.splice(at + g.picked![0], 1)
				P.deck.splice(at, 0, id)
			}
			return 'ok'
		}
		case 'decked': {
			const P = g.players[job.player]
			if (s.do === 'pipe') {
				const pipe = job.src != null ? g.inst[job.src] : null
				const can = (s.ids ?? []).filter((id) => P.discard.includes(id))
				if (!pipe || !can.length) return 'ok'
				if (!job.picks[key]) {
					if (pipe.exhausted) return 'ok'
					g.queue.push({ kind: 'search', player: job.player, title: job.title, cards: can, from: 'discard', pick: 1, to: 'name', key, rest: 'keep', note: 'Tap a card to put it on the bottom of your deck (Dwarf Pipe is exhausted), or take nothing.' })
					return 'wait'
				}
				const id = g.picked?.length ? can[g.picked[0]] : null
				if (!id) return 'ok'
				P.discard.splice(P.discard.lastIndexOf(id), 1)
				P.deck.push(id)
				pipe.exhausted = true
				fire(g, { k: 'exhaust', uid: pipe.uid })
				log(g, `Dwarf Pipe: ${card(id).name} goes to the bottom of ${P.name}'s deck.`)
				return 'ok'
			}
			const id = job.srcId!
			if (!P.discard.includes(id)) return 'ok'
			if (s.do === 'play' && (allyFull(g, job.player) || R.barred(g, 'enterAlly', job.player) || (card(id).unique && Object.values(g.inst).some((i) => !i.enc && card(i.id).name === card(id).name)))) return 'ok'
			const a = (job.asked ??= {})
			if (a[key] === undefined) {
				g.queue.push({ kind: 'ask', title: job.title, text: s.do === 'play' ? `${card(id).name} was discarded from your deck: put it into play?` : `${card(id).name} was discarded from your deck: add 2 resources to a hero?`, player: job.player, key, yes: 'Use it', no: 'Not now' })
				return 'wait'
			}
			if (!a[key]) return 'ok'
			if (s.do === 'play') {
				P.discard.splice(P.discard.lastIndexOf(id), 1)
				enterFree(g, id, job.player)
				return 'ok'
			}
			const us = chooseCards(g, job, `${key}:hero`, heroes(g, job.player).map((h) => h.uid), 1, job.player, 'Choose the hero who gets 2 resources.')
			if (!us) return 'wait'
			if (us.length) {
				g.inst[us[0]].res += 2
				log(g, `${card(id).name}: ${nameOf(g, us[0])} gets 2 resources.`)
			}
			return 'ok'
		}
		case 'addDefense': {
			const d = g.inst[job.that[0]]
			if (!d || job.src == null || !g.inst[job.src]) return 'ok'
			const k = stat(g, job.src, 'def')
			d.mods.push({ stat: 'def', n: k, until: 'attack' })
			log(g, `${nameOf(g, d.uid)} gets +${k} [defense] for this attack.`)
			return 'ok'
		}
		case 'takeDamage': {
			const h = g.inst[job.hurt ?? -1]
			const k = Math.min(job.placed ?? 0, h?.damage ?? 0)
			if (!k || job.src == null || !g.inst[job.src]) return 'ok'
			h.damage -= k
			dealDamage(g, job.src, k, `taken from ${nameOf(g, h.uid)}`)
			return 'ok'
		}
		case 'takeOne': {
			const P = g.players[job.player]
			const top = P.deck.slice(0, 2)
			if (!top.length) return 'ok'
			if (!job.picks[key]) {
				g.queue.push({ kind: 'search', player: job.player, title: job.title, cards: top, from: 'deck', pick: 1, to: 'name', key, rest: 'keep', must: 'add to your hand' })
				return 'wait'
			}
			P.hand.push(...P.deck.splice(g.picked![0], 1))
			if (top.length > 1) fromDeck(g, job.player, 1)
			return 'ok'
		}
		case 'icon': {
			const i = job.src != null ? g.inst[job.src] : null
			const h = i?.attachedTo != null ? g.inst[i.attachedTo] : null
			if (!h) return 'ok'
			h.icons = [...(h.icons ?? []), s.sphere]
			log(g, `${nameOf(g, h.uid)} has a [${s.sphere.toLowerCase()}] resource icon until the end of the phase.`)
			return 'ok'
		}
		case 'quiet': {
			const us = refs(g, { r: 'choose', f: { type: 'location' }, n: 1 }, job, key, 'lower the [threat] of')
			if (!us) return 'wait'
			for (const u of us) {
				const under = (sideDef(g, u).traits ?? '').includes('Underground')
				g.inst[u].mods.push({ stat: 'threat', n: under ? 0 : -1, until: 'phase', ...(under ? { set: 0 } : {}) })
				log(g, `${nameOf(g, u)} ${under ? 'adds no [threat]' : 'gets -1 [threat]'} until the end of the phase.`)
			}
			return 'ok'
		}
		case 'elder': {
			const top = g.encounter[0]
			if (!top) return 'ok'
			if (card(top).type === 'Location') onQuest(g, 1, false, true)
			else if (job.src != null && g.inst[job.src]) {
				g.inst[job.src].mods.push({ stat: 'will', n: -1, until: 'phase' })
				log(g, `${nameOf(g, job.src)} gets -1 [willpower] until the end of the phase.`)
			}
			return 'ok'
		}
		case 'shuffleBack': {
			const P = g.players[job.player]
			if (!P.discard.length) return 'ok'
			const can = [...P.discard]
			if (!job.picks[key]) {
				g.queue.push({ kind: 'search', player: job.player, title: job.title, cards: can, from: 'discard', pick: 1, to: 'name', key, rest: 'keep', must: 'shuffle back into your deck' })
				return 'wait'
			}
			const [id] = P.discard.splice(g.picked![0], 1)
			P.deck = shuffle([...P.deck, id], g.rng)
			log(g, `${card(id).name} is shuffled back into ${P.name}'s deck.`)
			return 'ok'
		}
		case 'fetchPlay': {
			const P = g.players[job.player]
			const at = P.deck.findIndex((id) => card(id).name === s.name)
			if (at >= 0 && !allyFull(g, job.player) && !R.barred(g, 'enterAlly', job.player) && !Object.values(g.inst).some((i) => !i.enc && card(i.id).name === s.name && card(i.id).unique)) enterFree(g, P.deck.splice(at, 1)[0], job.player)
			else log(g, `${job.title}: ${s.name} can't be found.`)
			P.deck = shuffle(P.deck, g.rng)
			return 'ok'
		}
		case 'zigil': {
			const a = (job.asked ??= {})
			const NUMBERS = [0, 1, 2, 3, 4, 5, 6]
			if (a.n === undefined) {
				g.queue.push({ kind: 'ask', title: job.title, text: 'Name a number: the top 2 cards of your deck are discarded, and each one with that cost gives a resource.', player: job.player, key: 'n', options: NUMBERS.map(String) })
				return 'wait'
			}
			const named = NUMBERS[Number(a.n)]
			const top = (job.picks[`${key}:top`] ??= []) as number[]
			if (!top.length) top.push(fromDeck(g, job.player, 2).filter((id) => card(id).cost === named).length, 1)
			if (!top[0]) return 'ok'
			const us = chooseCards(g, job, `${key}:hero`, heroes(g, job.player).map((h) => h.uid), 1, job.player, `Choose the hero who gets ${top[0]} resource${top[0] === 1 ? '' : 's'}.`)
			if (!us) return 'wait'
			if (us.length) {
				g.inst[us[0]].res += top[0]
				log(g, `${job.title}: ${nameOf(g, us[0])} gets ${top[0]} resource${top[0] === 1 ? '' : 's'}.`)
			}
			return 'ok'
		}
		case 'tale': {
			const P = g.players[job.player]
			const a = (job.asked ??= {})
			const k = Number(a.k ?? 0)
			if (a.left === undefined) {
				a.left = job.that.reduce((t, u) => t + (g.inst[u] ? n(card(g.inst[u].id).cost) : 0), 0)
				P.deck = shuffle(P.deck, g.rng)
				job.cards = fromDeck(g, job.player, 5)
			}
			const takePick = job.picks[`${key}:${k}`]
			const fit = (job.cards ?? []).filter((id) => card(id).type === 'Ally' && n(card(id).cost) <= Number(a.left) && P.discard.includes(id) && !(card(id).unique && Object.values(g.inst).some((i) => !i.enc && card(i.id).name === card(id).name)))
			if (!takePick) {
				if (k >= 2 || !fit.length || allyFull(g, job.player) || R.barred(g, 'enterAlly', job.player)) return 'ok'
				g.queue.push({ kind: 'search', player: job.player, title: job.title, cards: fit, from: 'discard', pick: 1, to: 'name', key: `${key}:${k}`, rest: 'keep', note: `Tap an ally to put into play (cost ${a.left} or less), or take nothing.` })
				return 'wait'
			}
			const id = g.picked?.length ? fit[g.picked[0]] : null
			if (!id) return 'ok'
			P.discard.splice(P.discard.lastIndexOf(id), 1)
			job.cards!.splice(job.cards!.indexOf(id), 1)
			a.left = Number(a.left) - n(card(id).cost)
			a.k = k + 1
			enterFree(g, id, job.player)
			job.i-- // once more
			return 'ok'
		}
		case 'tev':
			return tactics(g, s.do, job, key)
		case 'lev':
			return loreEvent(g, s.do, job, key)
		case 'spe':
			return spiritEvent(g, s.do, job, key)
		case 'gear': {
			const self = job.src != null ? g.inst[job.src] : undefined
			const host = self?.attachedTo != null ? g.inst[self.attachedTo] : undefined
			// Windfola: back on the quest (no need to exhaust)
			if (s.do === 'windfola') {
				if (!host || host.zone !== 'play' || host.ko || host.committed || R.forbidden(g, 'commit', host.uid)) return 'ok'
				host.committed = true
				log(g, `${nameOf(g, host.uid)} commits to the quest again.`)
				g.jobs.splice(1, 0, ...collect(g, { k: 'commit', uid: host.uid }))
				return 'ok'
			}
			// Silver Harp: one of the cards just discarded comes back
			if (s.do === 'harp') {
				const P = g.players[job.player]
				const can = (job.cards ?? []).filter((id) => P.discard.includes(id))
				if (!can.length) return 'ok'
				let id: string | undefined = can[0]
				if (new Set(can).size > 1) {
					if (!job.picks[key]) {
						g.queue.push({ kind: 'search', player: job.player, title: job.title, cards: can, from: 'discard', pick: 1, to: 'name', key, rest: 'keep', note: 'Tap the card to return to your hand.' })
						return 'wait'
					}
					id = (g.found ?? [])[0]
				}
				if (!id) return 'ok'
				P.discard.splice(P.discard.lastIndexOf(id), 1)
				P.hand.push(id)
				log(g, `${card(id).name} returns to ${P.name}'s hand.`)
				return 'ok'
			}
			// Put Off Pursuit: adding the location is the cost, so without one no enemy goes
			if (s.do === 'pursuit') {
				if (!job.that.length) return 'ok'
				const can = staging(g).filter((i) => isEnemy(g, i.uid) && !card(i.id).unique && !R.forbidden(g, 'leaveStaging', i.uid) && !immuneTo(g, i.uid, job)).map((i) => i.uid)
				const got = chooseCards(g, job, key, can, 1, job.player, `${job.title}: choose an enemy to shuffle into the encounter deck.`)
				if (!got) return 'wait'
				for (const u of got) {
					log(g, `${nameOf(g, u)} is shuffled into the encounter deck.`)
					removeInst(g, u, 'deckShuffle')
				}
				return 'ok'
			}
			// To the Sea, to the Sea!: tap X, then the X cards
			if (s.do === 'sea') {
				const P = g.players[job.player]
				if (job.src == null || !P.hand.length) return 'ok'
				const ks = P.hand.slice(0, 8).map((_, k) => k + 1)
				const got = chooseCards(g, job, `${key}:x`, ks.map(() => job.src!), 1, job.player, `${job.title}: how many cards to discard? The next Noldor ally costs that much less.`, false, ks.map((k) => `discard ${k}`))
				if (!got) return 'wait'
				const k = ks[Number(job.asked?.[`${key}:x:at`] ?? 0)]
				if (!job.picks[key]) {
					g.queue.push({ kind: 'search', player: job.player, title: job.title, cards: [...P.hand], from: 'hand', pick: k, to: 'discard', key, rest: 'keep' })
					return 'wait'
				}
				P.sea = { at: phaseKey(g), n: (P.sea?.at === phaseKey(g) ? P.sea.n : 0) + k }
				log(g, `The next Noldor ally ${P.name} plays this phase costs ${P.sea.n} less.`)
				return 'ok'
			}
			// Livery of the Tower: X resources from the hero cancel X of the damage just dealt
			if (s.do === 'livery') {
				const h = g.inst[job.hurt ?? -1]
				const most = h ? Math.min(job.placed ?? 0, h.damage, h.res) : 0
				if (!h || !most) return 'ok'
				const ks = Array.from({ length: most }, (_, k) => most - k)
				const got = chooseCards(g, job, key, ks.map(() => h.uid), 1, job.player, `${job.title}: tap how much [damage] to cancel, 1 resource each.`, false, ks.map((k) => `-${k} [damage] / -${k} resource${k === 1 ? '' : 's'}`))
				if (!got) return 'wait'
				const k = ks[Number(job.asked?.[`${key}:at`] ?? 0)] ?? most
				h.damage -= k
				h.res -= k
				log(g, `${nameOf(g, h.uid)}: ${k} damage cancelled.`)
				return 'ok'
			}
			// Miruvor: two of the four, one after the other (its hero was noted before it was discarded)
			if (s.do === 'miruvor') {
				const u = job.picks.host?.[0]
				if (u == null || !g.inst[u]) return 'ok'
				const all = ['Ready the hero', '+1 resource', '+1 [willpower] this round', 'Miruvor on top of your deck']
				const done: number[] = []
				for (let turn = 0; turn < 2; turn++) {
					const left = [0, 1, 2, 3].filter((k) => !done.includes(k))
					const k2 = `${key}:${turn}`
					if (!chooseCards(g, job, k2, left.map(() => u), 1, job.player, `${job.title}: tap ${turn ? 'the second' : 'the first'} of two.`, false, left.map((k) => all[k]))) return 'wait'
					done.push(left[Number(job.asked?.[`${k2}:at`] ?? 0)])
				}
				for (const k of done) {
					const h = g.inst[u]
					if (k === 0) h.exhausted = false
					else if (k === 1) h.res++
					else if (k === 2) h.mods.push({ stat: 'will', n: 1, until: 'round' })
					else {
						const P = g.players.find((q) => job.srcId && q.discard.includes(job.srcId))
						if (P && job.srcId) {
							P.discard.splice(P.discard.lastIndexOf(job.srcId), 1)
							P.deck.unshift(job.srcId)
						}
					}
				}
				log(g, `${job.title}: ${done.map((k) => all[k]).join(', ')}.`)
				return 'ok'
			}
			// (Secret Vigil and Mighty Prowess act on an enemy that has left play)
			if (s.do === 'vigil') {
				const k = job.gone ? n(card(job.gone.id!).threat) : 0
				for (const p of alive(g)) raiseThreat(g, p, -k, job.title)
				return 'ok'
			}
			if (s.do === 'prowess') {
				const got = chooseCards(g, job, key, kin(g, job.gone?.id), 1, job.player, `${job.title}: tap the enemy to deal 1 damage to.`)
				if (!got) return 'wait'
				for (const u of got) dealDamage(g, u, 1, job.title, host ? [host.uid] : [])
				checkDeaths(g)
				return 'ok'
			}
			// The Fall of Gil-Galad: by now it went to the discard pile with its hero
			if (s.do === 'fall') {
				const id = g.inst[job.src ?? -1]?.id ?? job.srcId
				const pile = g.players.find((P) => id && P.discard.includes(id))
				if (!pile || !job.gone?.id) return 'ok'
				pile.discard.splice(pile.discard.lastIndexOf(id!), 1)
				g.victory.push(id!)
				raiseThreat(g, job.player, -n(card(job.gone.id).cost), job.title)
				return 'ok'
			}
			if (!self || !host) return 'ok'
			if (s.do === 'blade') {
				const k = stat(g, host.uid, 'will')
				host.mods.push({ stat: 'atk', n: k, until: 'attack' })
				log(g, `${nameOf(g, host.uid)} gets +${k} [attack] for this attack.`)
				return 'ok'
			}
			if (s.do === 'dale') {
				const P = g.players[job.player]
				const k = new Set(attachments(g, host.uid).filter((a) => !a.enc).map((a) => card(a.id).name)).size
				P.dale = { at: phaseKey(g), n: k }
				log(g, `The next Dale ally ${P.name} plays this phase costs ${k} less and needs no resource match.`)
				return 'ok'
			}
			if (s.do === 'pony') {
				if (host.committed || host.exhausted) return 'ok'
				self.exhausted = true
				Object.assign(host, { committed: true, exhausted: true })
				log(g, `${nameOf(g, host.uid)} commits to the quest.`)
				g.jobs.splice(1, 0, ...collect(g, { k: 'commit', uid: host.uid }), ...collect(g, { k: 'exhaust', uid: host.uid }))
				return 'ok'
			}
			if (s.do === 'mock') {
				const got = chooseCards(g, job, key, alive(g).flatMap((p) => heroes(g, p)).map((h) => h.uid).filter((u) => u !== host.uid), 1, job.player, `${job.title}: tap the hero whose damage ${nameOf(g, host.uid)} will take.`)
				if (!got) return 'wait'
				for (const u of got) {
					g.inst[u].mocked = { by: host.uid, at: phaseKey(g) }
					log(g, `${nameOf(g, host.uid)} takes all damage assigned to ${nameOf(g, u)} this phase.`)
				}
				return 'ok'
			}
			if (s.do === 'eagle') {
				// each Eagle is shown twice: one card for its [attack], one for its [defense]
				const us = eagles(g)
				const both = us.flatMap((u) => [u, u])
				const notes = us.flatMap((u) => [`+${stat(g, u, 'atk')} [attack]`, `+${stat(g, u, 'def')} [defense]`])
				const got = chooseCards(g, job, key, both, 1, job.player, `Tap the card marked [attack] or [defense] to add that to ${nameOf(g, host.uid)}.`, false, notes)
				if (!got) return 'wait'
				if (!got.length) return 'ok'
				const st = Number(job.asked?.[`${key}:at`] ?? 0) % 2 ? 'def' : 'atk'
				const k = stat(g, got[0], st)
				host.mods.push({ stat: st, n: k, until: 'phase' })
				log(g, `${nameOf(g, host.uid)} gets +${k} [${st === 'atk' ? 'attack' : 'defense'}] until the end of the phase.`)
				return 'ok'
			}
			if (s.do === 'guard') {
				const hurt = g.inst[job.hurt ?? -1]
				if (!hurt || hurt === host || !hurt.damage) return 'ok'
				hurt.damage--
				// (no second Vigilant Guard takes it on from there)
				guarding = true
				dealDamage(g, host.uid, 1, `taken from ${nameOf(g, hurt.uid)}`)
				guarding = false
				checkDeaths(g)
				return 'ok'
			}
			if (s.do === 'double') {
				host.mods.push({ stat: 'atk', n: n(sideDef(g, host.uid).atk), until: 'attack' })
				log(g, `${nameOf(g, host.uid)} doubles its printed [attack] for this attack.`)
				return 'ok'
			}
			if (s.do === 'shield') {
				const k = stat(g, host.uid, 'will')
				host.mods.push({ stat: 'def', n: k, until: 'attack' })
				log(g, `${nameOf(g, host.uid)} gets +${k} [defense] for this attack.`)
				return 'ok'
			}
			removeInst(g, self.uid, 'discard')
			Object.assign(host, { committed: true, exhausted: true, hooked: g.round })
			log(g, `${nameOf(g, host.uid)} commits to the quest with its [attack].`)
			g.jobs.splice(1, 0, ...collect(g, { k: 'commit', uid: host.uid }), ...collect(g, { k: 'exhaust', uid: host.uid }))
			return 'ok'
		}
		case 'whoPays': {
			const P = g.players[job.player]
			const k = Math.max(0, Number(costOf(g, job.player, s.id)) - s.less)
			// Gandalf: the card from the deck still counts as played from there
			if (s.top && P.top) P.top.held = true
			const can = payers(g, job.player, s.id).filter((u) => g.inst[u].res >= k)
			const got = chooseCards(g, job, key, can, 1, job.player, `Tap the hero who pays all ${k} for ${card(s.id).name}. ${card(s.id).name === 'Master Ironsmith' ? 'A Weapon or Armor can then go on that hero for free.' : 'Neither of the two will exhaust to quest this round.'}`)
			if (got && P.hand.includes(s.id)) {
				const why = play(g, { t: 'play', player: job.player, hand: P.hand.lastIndexOf(s.id) }, undefined, s.less, got[0])
				if (why) log(g, why)
			}
			if (s.top && P.top) P.top.held = false
			return got ? 'ok' : 'wait'
		}
		case 'offerLess': {
			const P = g.players[job.player]
			const d = discount(g, job.player, s.id)
			if (!P.hand.includes(s.id) || !d) return 'ok'
			const full = canAfford(g, job.player, s.id)
			if (job.asked?.[key] === undefined) {
				g.queue.push({ kind: 'ask', title: job.title, text: `Discard the top ${d.n} cards of your deck to pay ${d.less} less?`, player: job.player, key, options: [`Discard ${d.n}, pay ${d.less} less`, ...(full ? ['Pay the full cost'] : []), 'Keep it in hand'] })
				return 'wait'
			}
			const pickd = Number(job.asked[key])
			if (pickd === (full ? 2 : 1)) return 'ok'
			const why = play(g, { t: 'play', player: job.player, hand: P.hand.indexOf(s.id) }, undefined, pickd === 0 ? d.less : 0)
			if (why) log(g, why)
			else if (pickd === 0) fromDeck(g, job.player, d.n)
			return 'ok'
		}
		case 'fromDiscard': {
			const top = (p: number) => g.players[p].discard.map((id, k) => (R.printed(card(id), s.f) ? k : -1)).filter((k) => k >= 0).pop()
			const can = active(g).filter((p) => top(p) != null)
			if (!can.length) return 'ok'
			if (!job.picks[key] && can.length > 1) {
				g.queue.push({ kind: 'choosePlayer', title: job.title, text: `Whose discard pile? ${can.map((p) => `${pname(g, p)}: ${card(g.players[p].discard[top(p)!]).name}`).join(', ')}.`, options: can, player: job.player, key })
				return 'wait'
			}
			const p = job.picks[key]?.[0] ?? can[0]
			const [id] = g.players[p].discard.splice(top(p)!, 1)
			g.players[p].hand.push(id)
			log(g, `${card(id).name} goes back to ${pname(g, p)}'s hand.`)
			return 'ok'
		}
		case 'fromPile': {
			const can = inPiles(g, s, job.player, job.srcId).filter((c) => !s.x || n(card(c.id).cost) === job.x)
			if (!can.length) {
				log(g, `${job.title}: no card to choose.`)
				return 'ok'
			}
			if (!job.picks[key]) {
				g.queue.push({ kind: 'search', player: job.player, title: job.title, cards: can.map((c) => c.id), from: 'discard', pick: 1, to: 'name', key, rest: 'keep', must: s.to === 'hand' ? 'take back into your hand' : `put into play under ${s.owner ? 'its owner’s' : 'your'} control` })
				return 'wait'
			}
			const at = Number(((job.asked ??= {})[`${key}:i`] ??= g.picked?.[0] ?? 0))
			const c = can[at]
			// Reforged: an attachment also needs someone to go on
			let host: number | undefined
			if (s.to === 'play' && card(c.id).type === 'Attachment') {
				const us = chooseCards(g, job, `${key}:host`, hostsFor(g, c.id, job.player), 1, job.player, `${job.title}: attach ${card(c.id).name} to what?`)
				if (!us) return 'wait'
				host = us[0]
				if (host == null) return 'ok'
			}
			g.players[c.owner].discard.splice(c.at, 1)
			if (host != null) {
				const uid = addInst(g, c.id, 'attached', job.player, c.owner)
				g.inst[uid].attachedTo = host
				log(g, `${card(c.id).name} is attached to ${nameOf(g, host)}.`)
				trapped(g, uid, host)
				fire(g, { k: 'enter', uid })
				fire(g, { k: 'attached', uid, host })
				job.that = [uid]
				return 'ok'
			}
			if (s.to === 'hand') {
				g.players[job.player].hand.push(c.id)
				log(g, `${card(c.id).name} goes back to ${pname(g, job.player)}'s hand.`)
				return 'ok'
			}
			const uid = addInst(g, c.id, 'play', s.owner ? c.owner : job.player, c.owner)
			startsWith(g, uid)
			log(g, `${card(c.id).name} comes into play from ${pname(g, c.owner)}'s discard pile.`)
			fire(g, { k: 'enter', uid })
			job.that = [uid]
			return 'ok'
		}
		case 'discardIn': {
			const p = job.who ?? job.player
			const P = g.players[p]
			// the event being played isn't in the discard pile yet
			const own = p === job.player && job.src == null && job.srcId ? P.discard.lastIndexOf(job.srcId) : -1
			const kept = own >= 0 ? P.discard.splice(own, 1) : []
			log(g, `${pname(g, p)} shuffles the discard pile (${P.discard.length}) into the deck.`)
			P.deck = shuffle([...P.deck, ...P.discard], g.rng)
			P.discard = kept
			return 'ok'
		}
		case 'giveSelf': {
			const i = job.src != null ? g.inst[job.src] : undefined
			const ps = active(g).filter((p) => p !== (i?.ctl ?? job.player))
			if (!i || !ps.length) return 'ok'
			if (ps.length > 1 && !job.picks[key]) {
				g.queue.push({ kind: 'choosePlayer', title: job.title, text: `Who takes control of ${nameOf(g, i.uid)}?`, options: ps, player: job.player, key })
				return 'wait'
			}
			i.ctl = job.who = job.picks[key]?.[0] ?? ps[0]
			log(g, `${pname(g, i.ctl)} takes control of ${nameOf(g, i.uid)}.`)
			fire(g, { k: 'control', uid: i.uid })
			return 'ok'
		}
		case 'truce': {
			if (s.all) {
				const p = job.who ?? job.player
				;(g.truce ??= []).push({ player: p, src: job.srcId })
				log(g, `Enemies engaged with ${pname(g, p)} can't attack ${pname(g, p)} this phase.`)
			} else
				for (const u of job.that) {
					if (!g.inst[u]) continue
					const p = g.inst[u].ctl ?? g.first
					;(g.truce ??= []).push({ player: p, enemy: u, src: job.srcId })
					log(g, `${nameOf(g, u)} can't attack ${pname(g, p)} this phase.`)
				}
			return 'ok'
		}
		case 'together': {
			const p = job.who ?? job.player
			;(g.together ??= []).push(p)
			log(g, `${pname(g, p)} may declare any number of defenders against each attack this phase.`)
			return 'ok'
		}
		case 'recover': {
			for (const a of job.had ?? []) {
				const pile = g.players[a.owner]?.discard
				const at = pile?.lastIndexOf(a.id) ?? -1
				if (at < 0) continue
				pile.splice(at, 1)
				g.players[a.owner].hand.push(a.id)
				log(g, `${card(a.id).name} returns to ${pname(g, a.owner)}'s hand.`)
			}
			return 'ok'
		}
		case 'readyOf': {
			const p = job.who ?? job.player
			const got = chooseCards(g, job, key, characters(g, p).filter((i) => i.exhausted && !R.forbidden(g, 'ready', i.uid) && !R.forbidden(g, 'readyCard', i.uid)).map((i) => i.uid), 1, job.player, `${job.title}: choose a character of ${pname(g, p)} to ready.`)
			if (!got) return 'wait'
			const u = got[0]
			if (u != null && g.inst[u]) {
				g.inst[u].exhausted = false
				log(g, `${nameOf(g, u)} readies.`)
				fire(g, { k: 'ready', uid: u, player: p })
			}
			return 'ok'
		}
		case 'quickStrike': {
			const p = job.player
			const fixed = s.bow ? (g.inst[job.src!]?.attachedTo ?? -1) : s.self ? job.src : s.that ? job.that[0] : s.rider ? (g.inst[job.src!]?.attachedTo ?? -1) : undefined
			const got = fixed !== undefined ? [fixed!] : chooseCards(g, job, `${key}:who`, strikers(g, p).filter((u) => !s.hero || isHero(g, u)), 1, p, `${job.title}: choose the character that attacks (it exhausts).`)
			if (!got) return 'wait'
			const u = got[0]
			if (u == null || !g.inst[u]) return 'ok'
			const at = s.rider ? job.that.filter((e) => targetsOf(g, p, u).includes(e)) : s.back ? (job.attack != null && g.inst[job.attack] ? [job.attack] : []) : chooseCards(g, job, `${key}:foe`, s.where || s.bow ? farTargets(g, p, u, s.where ?? 'staging') : targetsOf(g, p, u), 1, p, `${job.title}: choose the enemy ${nameOf(g, u)} attacks.`)
			if (!at) return 'wait'
			if (at[0] == null) return 'ok'
			// (Éomer is already exhausted from questing)
			const was = g.inst[u].exhausted
			g.inst[u].exhausted = true
			if (s.hero) job.that = [u]
			if (s.bow && g.inst[job.src!]) g.inst[job.src!].exhausted = true
			g.jobs.splice(1, 0, ...collect(g, { k: 'attacker', uid: u, foe: at[0] }), ...(was ? [] : collect(g, { k: 'exhaust', uid: u })), ...collect(g, { k: 'attacked', uid: at[0], player: p }), sys({ k: 'playerHit', enemy: at[0], player: p, attackers: [u], bonus: s.bonus, defLess: s.defLess }, p))
			return 'ok'
		}
		case 'gondor':
			return gondor(g, s.do, job, key)
		case 'ally':
			return allyStep(g, s.do, job, key)
		case 'rohan':
			return rohan(g, s.do, job, key)
		case 'lorien':
			return lorien(g, s.do, job, key)
		case 'peekShadow': {
			const foe = job.that.find((u) => g.inst[u]?.shadows.length)
			if (foe == null || job.picks[key]) return 'ok'
			job.picks[key] = [1]
			g.queue.push({ kind: 'peek', title: job.title, player: job.player, cards: g.inst[foe].shadows.slice(-1), mayBottom: false, what: `The shadow card just dealt to ${nameOf(g, foe)}:` })
			return 'wait'
		}
		case 'ungol':
			return ungol(g, s.do, job, key)
		case 'pelennor':
			return pelennor(g, s.do, job, key)
		case 'grey':
			grey(g, s.do, job)
			return 'ok'
		case 'isengard':
			return roadToIsengard(g, s.do, s.n, job, key)
		case 'exhaustN': {
			const opts = Object.values(g.inst).filter((i) => isCharacter(g, i.uid) && !i.exhausted && i.ctl != null).map((i) => i.uid)
			const k = Math.min(s.n, opts.length)
			if (!k) return 'ok'
			const us = chooseCards(g, job, key, opts, k, g.first, `${job.title}: exhaust ${k} character${k === 1 ? '' : 's'} (the players as a group).`)
			if (!us) return 'wait'
			for (const u of us) g.inst[u].exhausted = true
			log(g, `Exhausted: ${us.map((u) => nameOf(g, u)).join(', ')}.`)
			return 'ok'
		}
		case 'guessMiss':
			if (job.asked?.miss && job.src != null && g.inst[job.src]) toStaging(g, job.src)
			return 'ok'
		case 'playedAlly':
			for (const p of active(g)) if ((g.players[p].played ?? []).some((id) => card(id).type === 'Ally')) raiseThreat(g, p, s.n, job.title)
			return 'ok'
		case 'delay':
			;(g.delayed ??= []).push({ at: s.at === 'phase' ? (g.phase === 'staging' ? 'quest' : g.phase) : s.at, job: { title: job.title, steps: s.steps, i: 0, src: job.src, srcId: job.srcId, player: job.player, that: job.that.slice(), picks: {} } })
			return 'ok'
		case 'blank': {
			const us = refs(g, s.to, job, key, 'blank')
			if (!us) return 'wait'
			for (const u of us) {
				// (committing → staging is still the quest phase)
				if (s.till) g.inst[u].blankTill = s.till === 'phase' ? (g.phase === 'quest' ? 'staging' : g.phase) : s.till
				else g.inst[u].blank = g.round
				log(g, `${nameOf(g, u)}'s text box is blank until the end of the ${s.till === 'phase' ? 'phase' : s.till ? `${s.till} phase` : 'round'}.`)
			}
			return 'ok'
		}
	}
}
/** The cards in discard piles an effect can take (`event`: the event asking, which isn't really there yet). */
function inPiles(g: Game, s: Extract<Step, { s: 'fromPile' }>, p: number, event?: string): { id: string; owner: number; at: number }[] {
	return (s.any ? active(g) : [p]).flatMap((owner) => {
		const pile = g.players[owner].discard
		const own = owner === p && event && card(event).type === 'Event' ? pile.lastIndexOf(event) : -1
		return pile
			.map((id, at) => ({ id, owner, at }))
			.filter(({ id, at }) => at !== own && R.printed(card(id), s.f) && (!s.f.sphere || sphereOf(id) === s.f.sphere) && (!s.x || typeof card(id).cost === 'number'))
			.filter(({ id }) => s.to === 'hand' || card(id).type !== 'Attachment' || hostsFor(g, id, p).length > 0)
			.filter(({ id }) => s.to === 'hand' || (!(card(id).unique && Object.values(g.inst).some((i) => !i.enc && card(i.id).unique && card(i.id).name === card(id).name)) && !(card(id).type === 'Ally' && allyFull(g, s.owner ? owner : p))))
	})
}
const hostsFor = (g: Game, id: string, p: number) => Object.keys(g.inst).map(Number).filter((u) => !attachTargetOk(g, id, u, p))
/** Men of the West: how many there are to take back. */
const outlands = (g: Game, p: number) => g.players[p].discard.filter((id) => card(id).type === 'Ally' && /\bOutlands\b/.test(card(id).traits ?? '')).length
/** Parting Gifts: the [leadership] heroes with something to give. */
const givers = (g: Game) => active(g).flatMap((q) => heroes(g, q)).filter((h) => h.res > 0 && sphereOf(h.id) === 'Leadership').map((h) => h.uid)
/** Caldara: the other heroes with a printed [spirit] icon. */
const caldaraCount = (g: Game, p: number, self?: number) => heroes(g, p).filter((h) => h.uid !== self && sphereOf(h.id) === 'Spirit').length
const STAT_LABEL: Record<Stat | 'eng', string> = { eng: 'engagement cost', will: '[willpower]', atk: '[attack]', def: '[defense]', hp: 'hit points', threat: '[threat]' }
const fits = (id: string, want: string) => {
	const c = card(id)
	const w = want.replace(/^(a|an|1) /, '').replace(/^(different|non-unique|unique) /, '')
	return c.name.toLowerCase() === w || w.split(/ or /).some((x) => (c.traits ?? '').toLowerCase().split('.').map((s) => s.trim()).includes(x.replace(/ (card|enemy|location)s?$/, '').trim())) || c.type.toLowerCase() === w || w === 'card'
}
function takeNamed(g: Game, name: string): string | null {
	const want = bareName(name)
	const hit = (id: string) => bareName(card(id).name) === want || bareName(card(id).B?.name ?? '') === want
	for (const pile of Object.values(g.piles)) {
		const k = pile.findIndex(hit)
		if (k >= 0) return pile.splice(k, 1)[0]
	}
	for (const pile of [g.encounter, g.encDiscard]) {
		const k = pile.findIndex(hit)
		if (k >= 0) return pile.splice(k, 1)[0]
	}
	return null
}

/** The effect being carried out right now: what it triggers comes straight after it. */
let running: Job | null = null
export function runJobs(g: Game) {
	running = null
	let guard = 0
	while (g.jobs.length && !g.queue.length && !g.ended && guard++ < 2000) {
		const job = g.jobs[0]
		if (job.sys) {
			g.jobs.shift()
			sysJob(g, job.sys)
			checkDeaths(g)
			settle(g)
			continue
		}
		if (job.i >= job.steps.length) {
			g.jobs.shift()
			// (The Last Gasp is over once the travel to Mount Doom is done)
			if (job.title.startsWith('Travel: ')) settle(g)
			continue
		}
		// its card left play before the effect could start
		if (job.alive && job.i === 0 && job.src != null && !g.inst[job.src]) {
			g.jobs.shift()
			continue
		}
		running = job
		if (job.i === 0 && !job.sub && !job.base) {
			job.base = { ...g.tally }
			g.found = []
			g.binned = undefined
		}
		const r = runStep(g, job.steps[job.i], job)
		if (r === 'wait') {
			running = null
			break
		}
		job.i++
		checkDeaths(g)
		settle(g)
		running = null
	}
	// a character that has just died can't be picked any more
	const q = g.queue[0]
	if (q?.kind === 'defend') q.options = q.options.filter((u) => g.inst[u])
}

// ───────────────────────────── events (responses / forced) ─────────────────────────────

const look = (g: Game): Look => ({
	matches: (uid, f, you) => matches(g, uid, f, you),
	attachedTo: (uid) => g.inst[uid]?.attachedTo ?? null,
	active: () => actives(g),
	quest: () => g.quest,
	first: () => g.first,
	phase: () => g.phase,
	eng: (uid) => stat(g, uid, 'eng'),
	hp: (uid) => n(sideDef(g, uid).hp),
	threat: (p) => g.players[p]?.threat ?? 0,
	has: (uid) => !!g.inst[uid],
	atts: (uid) => attachments(g, uid).length,
})
/** Events about cards on their way out: their own effects still happen. */
const GOING = new Set(['destroyed', 'leaves', 'explored', 'stageDone', 'victory', 'mired'])
/** Mirkwood Runner, Skinbark (Orcs only): attacking alone, the enemy's defense doesn't count. */
export function alonePast(g: Game, uid: number, foe: number) {
	const m = /While .+? is attacking alone(?: against an? (\w+) enemy)?, (?:the defending|that) enemy does not count its \[defense\]/i.exec(plain(sideDef(g, uid).text))
	return !!m && !R.isBlank(g, g.inst[uid]) && (!m[1] || traitsOf(g, foe).includes(m[1]))
}
/** Heroes that can pay resources of a sphere (none = any hero). */
const purse = (g: Game, p: number, sphere?: string) => heroes(g, p).filter((h) => !sphere || hasIcon(g, h.uid, sphere))
/** The card whose pool "its resource pool" means: the hero itself, or the hero an attachment is on. */
const poolOf = (g: Game, uid: number | null) => {
	const i = uid != null ? g.inst[uid] : null
	if (!i) return null
	return isHero(g, i.uid) ? i : i.attachedTo != null ? g.inst[i.attachedTo] ?? null : i.res ? i : null
}
/** Elfhelm: "Spend 1 resource from a Rohan hero's resource pool to put Elfhelm into play from your hand…" */
const HAND_ACT = /^Action: Spend 1 resource from a Rohan hero's resource pool to put (.+?) into play from your hand under your control\. At the end of the phase, discard \1 if (?:he|she|it) is still in play\./i
/** Other allies with an Action that brings them in from your hand. */
const HAND_ACTS: [string, RegExp, string][] = [
	['elfhelm', HAND_ACT, 'Tap a Rohan hero to pay 1: %s enters play until the phase ends'],
	['emery', /^Action: Discard the top 3 cards? of your deck to put (.+?) into play from your hand, under any player['’]s control\./i, 'Tap %s: discard the top 3 cards of your deck to put her into play'],
	['bofur', /^Quest Action: Spend 1 \[spirit\] resource to put (.+?) into play from your hand, exhausted and commit{1,2}ed to a quest\./i, 'Tap a Spirit hero to pay 1: %s joins the quest'],
	['jeweler', /^Action: Discard 2 cards from your hand to put (.+?) into play from your hand, under your control\./i, 'Tap %s: discard 2 other cards to put it into play'],
]
const handKind = (id: string) => HAND_ACTS.find(([, re]) => re.test(plain(card(id).text ?? '')))
export const handAction = (id: string) => handKind(id)?.[2].replace('%s', card(id).name) ?? null
export const rohanPurse = (g: Game, p: number) => heroes(g, p).filter((h) => h.res > 0 && traitsOf(g, h.uid).includes('Rohan')).map((h) => h.uid)
/** The heroes who can pay for this hand Action (null: it costs no resource). */
export const handPayers = (g: Game, p: number, id: string) => {
	const k = handKind(id)?.[0]
	return k === 'elfhelm' ? rohanPurse(g, p) : k === 'bofur' ? purse(g, p, 'Spirit').filter((h) => h.res > 0).map((h) => h.uid) : null
}
export function cantHandAct(g: Game, p: number, index: number): string | null {
	const id = g.players[p]?.hand[index]
	const k = id ? handKind(id)?.[0] : undefined
	if (!id || !k) return 'No such action.'
	const c = card(id)
	if (g.noTrigger === g.round) return 'No Actions or Responses until the end of the round.'
	if (g.players[p].noPlay === `${g.round}:${g.phase}`) return 'You can\u2019t play cards this phase.'
	if (allyFull(g, p)) return 'No more allies can enter play.'
	if (c.unique && Object.values(g.inst).some((i) => !i.enc && i.zone === 'play' && card(i.id).name === c.name)) return `${c.name} is already in play.`
	if (k === 'elfhelm' && !rohanPurse(g, p).length) return 'No Rohan hero has a resource.'
	if (k === 'bofur' && g.phase !== 'quest' && g.phase !== 'staging') return 'Only in the quest phase.'
	if (k === 'bofur' && !handPayers(g, p, id)!.length) return 'No Spirit hero has a resource.'
	if (k === 'emery' && g.players[p].deck.length < 3) return 'Your deck has fewer than 3 cards.'
	if (k === 'jeweler' && g.players[p].hand.length < 3) return 'You need 2 other cards to discard.'
	return null
}
const bearsFor = (g: Game, p: number) => [...new Set([...g.players[p].hand, ...g.players[p].discard])].filter((id) => {
	const c = card(id)
	return c.type === 'Ally' && /\bBeorning\b/.test(c.traits ?? '') && Number(c.cost) >= 3 && !(c.unique && Object.values(g.inst).some((i) => !i.enc && i.zone === 'play' && card(i.id).name === c.name))
})
/** Master Ironsmith: the Weapons and Armor that can go on this hero for free. */
const smithFor = (g: Game, p: number, host: number) => [...new Set([...g.players[p].hand, ...g.players[p].discard])].filter((id) => card(id).type === 'Attachment' && /\b(Weapon|Armou?r)\b/.test(card(id).traits ?? '') && !attachTargetOk(g, id, host, p))
const engagedWith = (g: Game, p: number) => Object.values(g.inst).filter((i) => i.zone === 'engaged' && i.ctl === p && isEnemy(g, i.uid)).map((i) => i.uid)
const locationsOut = (g: Game) => Object.values(g.inst).filter((i) => (i.zone === 'staging' || i.zone === 'active') && isLocation(g, i.uid)).map((i) => i.uid)
/** Enemies in play sharing a Trait with a (destroyed) card. */
const sharingFoes = (g: Game, id?: string) => {
	const traits = (id ? card(id).traits ?? '' : '').split('.').map((t) => bareName(t.trim())).filter(Boolean)
	return Object.values(g.inst).filter((i) => (i.zone === 'staging' || i.zone === 'engaged') && isEnemy(g, i.uid) && traitsOf(g, i.uid).some((t) => traits.includes(bareName(t)))).map((i) => i.uid)
}
const handFits = (id: string, what?: string) => !what || (/^side quest$/i.test(what) && card(id).type === 'Side Quest') || what.split(' or ').some((w) => w.trim().split(' ').every((x) => fits(id, x.toLowerCase()) || (/^unique$/i.test(x) && !!card(id).unique)))
/** Can these costs be paid right now? (Choices: enough cards to choose from.) */
function canPay(g: Game, steps: Step[], uid: number | null, p: number): boolean {
	const job: Job = { title: '', steps: [], i: 0, src: uid, player: p, that: [], picks: {} }
	const some = (r: Ref, extra: Partial<Filter>): boolean => {
		if (r.r === 'choose') return Object.keys(g.inst).map(Number).filter((u) => matches(g, u, { ...r.f, ...extra }, p)).length >= (r.n ?? 1)
		const us = refs(g, r, job, '0', '')
		return !!us?.length && us.every((u) => (!extra.ready || !g.inst[u].exhausted))
	}
	return steps.every((s0) => {
		const s = ('n' in s0 && typeof s0.n === 'object' ? { ...s0, n: R.amountOf(g, uid ?? -1, s0.n as Amount) } : s0) as Fixed
		switch (s.s) {
			case 'spe':
				return s.do !== 'islandPay' || characters(g, p).some((x) => silvanAlly(x.id))
			case 'tev':
				if (s.do === 'hail') return characters(g, p).some((c) => !c.exhausted) && hailTargets(g).length > 0
				return s.do !== 'weapon' || (weapons(g, p).length > 0 && engagedWith(g, p).length > 0)
			case 'exhaust':
				return some(s.to, { ready: true })
			case 'spend':
				return (poolOf(g, uid)?.res ?? 0) >= s.n
			case 'pay':
				return purse(g, p, s.sphere).reduce((k, h) => k + h.res, 0) >= s.n
			case 'discardHand':
				return g.players[p].hand.filter((id) => handFits(id, s.what)).length >= s.n
			case 'discardRandom':
				return (s.who === 'each' ? active(g) : [p]).every((q) => g.players[q].hand.length >= s.n)
			case 'discardTop':
				return g.players[p].deck.length >= s.n
			case 'ally':
				if (s.do === 'pipeUnder' || s.do === 'longbowPay') return g.players[p].hand.length > 0
				return s.do !== 'wiglafPay' || (uid != null && attachments(g, uid).some((a) => !a.exhausted))
			case 'discard':
			case 'toHand':
			case 'toStaging':
			case 'damage':
				return some(s.to, {})
			case 'unprogress': {
				const us = refs(g, s.to, job, '0', '')
				return !!us?.length && us.every((u) => g.inst[u].progress >= Number(s.n))
			}
			default:
				return true
		}
	})
}
/** An ability's cost: can it be paid now, and the steps that pay it. */
function costSteps(g: Game, cost: string | undefined, uid: number | null, p: number, name: string): { ok: boolean; steps: Step[] } {
	if (!cost) return { ok: true, steps: [] }
	const steps = readCost(cost, name)
	if (!steps) return { ok: true, steps: [{ s: 'manual', text: `Pay the cost: ${cost}` }] }
	return { ok: canPay(g, steps, uid, p), steps }
}
/** "After an enemy …, exhaust X to … that enemy": paying with X itself doesn't change which card is spoken of. */
const again = (cost: Step[], that: number[]): Step[] => (cost.length && that.length && cost.every((x) => !('to' in x) || (typeof x.to === 'object' && 'r' in x.to && (x.to.r === 'self' || x.to.r === 'attached'))) ? [{ s: 'them', uids: that }] : [])
/** "Put X into play from your hand" on X itself. */
const fromHand = (a: Ability, name: string) => a.body.replace(/, under any player['’]s control/i, '').replace(/\.$/, '').toLowerCase() === `put ${name} into play from your hand`.toLowerCase()
/** "Limit 3 times per phase": the next free use (or the last one, when they are all used). */
const limitKey = (i: Inst, line: number, a: Ability, p = 0): string => {
	if (a.each) return `${line}p${p}:${a.limit}`
	if (!a.times) return `${line}:${a.limit}`
	let k = 1
	while (k < a.times && i.used?.[`${line}#${k}:${a.limit}`]) k++
	return `${line}#${k}:${a.limit}`
}
/** Cards leave the top of a player's deck for the discard pile. */
function fromDeck(g: Game, p: number, k: number): string[] {
	const P = g.players[p]
	const top = P.deck.splice(0, k)
	P.discard.push(...top)
	tally(g, 'discard', top.length)
	log(g, `${pname(g, p)} discards ${top.map((id) => card(id).name).join(', ') || 'nothing'} from the top of the deck.`)
	decked(g, p, top)
	return top
}
/** "After X / a card is discarded from your deck". */
export const DECKED = /^(?:after|when) .+ is discarded from your deck$/i
function decked(g: Game, p: number, ids: string[]) {
	if (!ids.length || g.ended) return
	const add: Job[] = []
	const effect = (title: string, a: Ability, name: string) => parseEffect(a.body, { name, players: active(g).length, player: true })
	for (const id of ids) {
		const c = card(id)
		for (const a of abilities(c.text))
			if (a.kind === 'response' && DECKED.test(a.timing ?? '') && !/^\w+ a card /i.test(a.timing!)) add.push({ title: `Response: ${c.name}`, steps: effect(c.name, a, c.name), i: 0, src: null, srcId: id, player: p, that: [], picks: {} })
	}
	for (const i of Object.values(g.inst)) {
		if (i.enc || i.ctl !== p || i.exhausted || R.isBlank(g, i)) continue
		for (const a of R.abilitiesOf(g, i.uid))
			if (a.kind === 'response' && /a card is discarded from your deck$/i.test(a.timing ?? '')) add.push({ title: `Response: ${nameOf(g, i.uid)}`, steps: effect(nameOf(g, i.uid), a, nameOf(g, i.uid)).map((s) => (s.s === 'decked' ? { ...s, ids } : s)), i: 0, src: i.uid, srcId: i.id, player: p, that: [], picks: {} })
	}
	if (add.length) g.jobs.splice(running && g.jobs[0] === running ? 1 : 0, 0, ...add)
}
/** A card comes into play without being paid for. */
function enterFree(g: Game, id: string, p: number): number {
	const uid = addInst(g, id, 'play', p, p)
	startsWith(g, uid)
	log(g, `${card(id).name} comes into play.`)
	fire(g, { k: 'enter', uid })
	return uid
}
/** Erebor Guard: "discard the top 2 cards of your deck to reduce its cost by 2." */
function discount(g: Game, p: number, id: string): { n: number; less: number } | null {
	const m = /discard the top (\d+) cards of your deck to reduce its cost by (\d+)/i.exec(plain(card(id).text))
	return m && g.players[p].deck.length >= Number(m[1]) ? { n: Number(m[1]), less: Number(m[2]) } : null
}
/** Offered as the card is played, not an ability of the card in play. */
const whilePlaying = (a: Ability) => /^reduce its cost by \d+/i.test(a.body)
/** The effects an event sets off: Forced ones run by themselves, Responses ask first, events in hand are offered. */
function collect(g: Game, ev: Ev): Job[] {
	if (g.ended || g.jobs.length > 80) return []
	const add: Job[] = []
	const replies: Job[] = []
	// Na'asiyah: her Action is offered when she is declared
	if (ev.k === 'attacker' || ev.k === 'defender') {
		const i = g.inst[ev.uid]
		if (i?.res && PAID_STRIKE.test(plain(sideDef(g, i.uid).text)) && !R.isBlank(g, i) && g.noTrigger !== g.round && !R.forbidden(g, 'trigger', i.uid))
			replies.push({ title: nameOf(g, i.uid), steps: [{ s: 'hero', do: 'paidStrike', stat: ev.k === 'attacker' ? 'atk' : 'def' }], i: 0, src: i.uid, srcId: i.id, player: i.ctl ?? g.first, that: [], picks: {} })
	}
	const L = look(g)
	const uid = 'uid' in ev ? ev.uid : undefined
	// "that hero" is the one it was attached to
	const that = ev.k === 'attached' ? [ev.host] : uid != null && ev.k !== 'time' ? [uid] : []
	for (const i of Object.values(g.inst)) {
		// a face-down or set-aside side does nothing; quest cards count once flipped
		const d = sideDef(g, i.uid)
		if (i.zone === 'quest' && i.side === 'A') continue
		const list = R.abilitiesOf(g, i.uid)
		for (let line = 0; line < list.length; line++) {
			const a = list[line]
			if (a.kind !== 'forced' && a.kind !== 'response') continue
			if (NO_RETURN.test(a.raw)) continue // removeInst()
			if (fromHand(a, d.name)) continue // only while it's in your hand
			if (whilePlaying(a)) continue
			if (a.kind === 'forced' && hushed(g, i.uid)) continue
			const ts = triggersOf(a, d.name)
			if (!ts) continue
			const mine = i.ctl ?? i.owner ?? g.first
			if (!ts.some((t) => trigMatches(t, ev, i.uid, mine, L))) continue
			if (a.valour && !valiant(g, mine)) continue
			// Horn of the Mark: judged while the character is still there
			if (/^if that character shares at least one trait with the attached hero/i.test(a.body) && (i.exhausted || uid == null || i.attachedTo == null || !isCharacter(g, uid) || uid === i.attachedTo || !shareTrait(g, uid, i.attachedTo))) continue
			// Éomer: only with an enemy in the staging area to attack
			if (/^Immediately declare him as an attacker/i.test(a.body) && !farTargets(g, mine, i.uid, 'staging').length) continue
			// Firefoot: only with somewhere for the damage to go
			if (ev.k === 'alone' && !spillTargets(g, mine).length) continue
			// Bard son of Brand: only for a character with attachments; Grimbeorn: only while the enemy is still there
			if (/^return each attachment attached to that character/i.test(a.body) && !(ev.k === 'leaves' && ev.had)) continue
			if (ev.k === 'stood' && !(g.inst[ev.foe] && isEnemy(g, ev.foe))) continue
			// Vigilant Guard (another character), Round Shield (its character defends), Outmatched, Mighty Prowess
			if (/^place 1 of that damage on attached character instead/i.test(a.body) && (guarding || uid === i.attachedTo)) continue
			if (ev.k === 'shadowFx' && /that attached (?:hero|character) is defending/i.test(a.body) && ev.defender !== i.attachedTo) continue
			if (ev.k === 'shadowFx' && /to give attached character \+2 \[defense\]|^give attached character \+2 \[defense\]/i.test(a.body) && ev.defender !== i.attachedTo) continue
			if (/^ready the defending character/i.test(a.body) && !(ev.k === 'attacks' && ev.defenders?.some((u) => g.inst[u]?.exhausted))) continue
			if (/^deal 1 damage to another enemy that shares a Trait/i.test(a.body) && !(ev.k === 'destroyed' && uid != null && g.inst[uid] && kin(g, g.inst[uid].id).some((u) => u !== uid))) continue
			const key = limitKey(i, line, a)
			if (a.limit && i.used?.[key]) continue
			// "Any player may trigger this response.": each is asked, until one does
			for (const you of a.kind === 'response' && /any player may trigger this (?:response|effect|ability)/i.test(a.raw) ? turnOrder(g) : [mine]) {
				const cost = costSteps(g, a.cost, i.uid, you, d.name)
				if (!cost.ok) continue
				const steps = [...(a.limit ? [{ s: 'used', key } as Step] : []), ...cost.steps, ...again(cost.steps, that), ...parseEffect(a.body, { name: d.name, x: R.definesX(d), players: active(g).length, player: card(i.id).back === 'player' })]
				// nothing to do it to (The Great Bridge without The Balrog)
				const lose = steps.find((x) => x.s === 'loseKw')
				const him = lose?.s === 'loseKw' && lose.to.r === 'named' ? bareName(lose.to.name) : null
				if (him && !Object.values(g.inst).some((x) => bareName(nameOf(g, x.uid)) === him)) continue
				const job: Job = { title: `${a.kind === 'forced' ? 'Forced' : 'Response'}: ${d.name}`, steps, i: 0, src: i.uid, srcId: i.id, player: you, that, picks: {} }
				if ('player' in ev && ev.player != null) job.who = ev.player
				else if (GOING.has(ev.k) && uid != null && g.inst[uid]?.ctl != null) job.who = g.inst[uid].ctl!
				if ('foe' in ev) job.attack = ev.foe
				if (ev.k === 'destroyed' && ev.foeOf !== undefined) job.who = ev.foeOf
				if (ev.k === 'leaves' && ev.had) job.had = ev.had
				if (uid != null && GOING.has(ev.k) && g.inst[uid]) job.gone = { mire: kwNum(g, uid, 'Mire'), over: Math.max(0, g.inst[uid].damage - stat(g, uid, 'hp')), threat: isEnemy(g, uid) ? stat(g, uid, 'threat') : 0, id: g.inst[uid].id, owner: g.inst[uid].owner ?? undefined }
				if (ev.k === 'damaged') Object.assign(job, { placed: (ev.now ?? 0) - (ev.was ?? 0), hurt: ev.uid })
				if (ev.k === 'handDiscard') job.cards = ev.ids
				if (ev.k === 'progress') job.placed = (ev.now ?? 0) - (ev.was ?? 0)
				if (ev.k === 'alone') job.placed = ev.excess
				if (ev.k === 'destroyed') job.by = ev.by
				// Rivendell Blade: "that enemy" is the one attacked
				if (ev.k === 'attacker' && /^that enemy gets -\d+ \[defense\]/i.test(a.body)) job.that = [ev.foe]
				if (ev.k === 'attacks' && ev.defenders) job.defenders = ev.defenders
				// Livery of the Tower: the hero needs a resource to pay with
				if (steps.some((x) => x.s === 'gear' && x.do === 'livery') && !g.inst[i.attachedTo ?? -1]?.res) continue
				// Merry: nobody to ready, nothing to ask
				if (steps.some((x) => x.s === 'hero' && x.do === 'rally') && !rallied(g, i.uid, job.by).length) continue
				// Soldier of Isengard (already that player's), Woodland Sentry, Robin Smallburrow, Mablung: nothing to do
				if (steps.some((x) => x.s === 'ally' && ((x.do === 'isengard' && job.who === i.ctl) || (x.do === 'woodSentry' && !beatenCopies(g, job).length) || ((x.do === 'robin' || x.do === 'mablung') && !foesOut(g, job).length)))) continue
				// Azain, Beorning Guardian, Farmer Maggot: don't pay for nothing
				if (steps.some((x) => x.s === 'ally' && ((x.do === 'azain' && !sharingFoes(g, job.gone?.id).length) || (x.do === 'guardian' && !locationsOut(g).length) || (x.do === 'maggot' && !engagedWith(g, you).length) || (x.do === 'settler' && !staging(g).some((l) => that.some((u) => g.inst[u] && l.uid !== u && nameOf(g, l.uid) === nameOf(g, u)))) || (x.do === 'messenger' && !Object.values(g.inst).some((c) => c.damage > 0 && Object.values(g.inst).some((w) => w.attachedTo === c.uid && card(w.id).back === 'player'))) || (x.do === 'jubayr' && !facedownShadows(g, job.attack).length) || (x.do === 'linhir' && i.paidBy == null) || (x.do === 'smith' && !(i.paidBy != null && g.inst[i.paidBy] && smithFor(g, you, i.paidBy).length))))) continue
				if (ev.k === 'justRevealed') job.wizard = ev.id
				if (ev.k === 'shadowWizard') Object.assign(job, { attack: ev.uid, wizard: ev.id })
				if (ev.k === 'attacks' || ev.k === 'shadowNone') job.attack = ev.uid
				// your own attack: "the defending enemy"
				if ((ev.k === 'attacker' || ev.k === 'attacks') && ev.foe != null) (job as Job & { defender?: number | null }).defender = ev.foe
				// (Ranger Provisions is discarded with the location it was on)
				if (!(GOING.has(ev.k) && i.uid === uid) && !((ev.k === 'explored' || ev.k === 'destroyed' || ev.k === 'stageDone') && i.attachedTo === uid)) job.alive = true
				else job.last = { damage: i.damage, progress: i.progress, res: i.res }
				if (a.kind === 'response') {
					job.steps = [{ s: 'if', cond: `__use:${a.raw}`, then: job.steps }]
					replies.push(job)
				} else add.push(job)
			}
		}
	}
	// Peril: only the player who revealed the card may respond
	const peril = (ev.k === 'wr' || ev.k === 'revealed' || ev.k === 'justRevealed') && /\bPeril\b/.test(`${card(ev.id).kw ?? ''} ${card(ev.id).text ?? ''}`) ? ev.player : null
	for (const p of active(g)) {
		if ((peril != null && p !== peril) || g.players[p].noPlay === `${g.round}:${g.phase}`) continue
		const top = topUsed(g, p) ? undefined : topCard(g, p)
		const ids = [...new Set([...g.players[p].hand, ...(top ? [top] : [])])].filter((id) => {
			const c = card(id)
			// Brok Ironfist: "Response: After …, put Brok Ironfist into play from your hand."
			if (c.type === 'Ally') return !allyFull(g, p) && !(c.unique && Object.values(g.inst).some((i) => !i.enc && card(i.id).name === c.name)) && abilities(c.text).some((a) => a.kind === 'response' && fromHand(a, c.name) && triggersOf(a, c.name)?.some((t) => trigMatches(t, ev, null, p, L)))
			if (c.type !== 'Event' || offeredOnly(id) || spentUp(g, p, id)) return false
			// Heavy Stroke: nothing to add to an enemy that is already destroyed
			if (ev.k === 'damaged' && /deal an additional X damage to that enemy/i.test(plain(c.text)) && !(g.inst[ev.uid] && g.inst[ev.uid].damage < stat(g, ev.uid, 'hp'))) return false
			// Anchor Watch: only with somebody exhausted to send
			if (/declare an exhausted character you control as the defender/i.test(plain(c.text)) && !sunk(g, p).length) return false
			// Proud Hunters: "Play only if you control…"; To the Eyrie: a player card; the two that exhaust a particular card
			if (!partners(g, p, id)) return false
			// Well Warned's two characters; Small Target's shadow card and second enemy; Tides of Fate's defender
			if (c.name === 'Well Warned' && !nobleScout(g, p)) return false
			if (c.name === 'Expert Trackers' && !(ev.k === 'engaged' && n(sideDef(g, ev.uid).threat) > 0 && openPlaces(g, c.id).length)) return false
			if (c.name === 'Small Target' && !(ev.k === 'defender' && g.inst[ev.foe]?.shadows.length && smallTargets(g, p, ev.foe).length)) return false
			if (c.name === 'Tides of Fate' && !(ev.k === 'atkRaised' && ev.defender != null)) return false
			if (c.name === 'Renewed Friendship' && ev.k !== 'attached') return false
			if (c.name === 'To the Eyrie' && !(ev.k === 'destroyed' && g.inst[ev.uid] && !g.inst[ev.uid].enc)) return false
			if (c.name === 'Sterner than Steel' && !(ev.k === 'shadowFx' && steelCards(g, p, ev.defender).length)) return false
			if (c.name === 'Swift and Strong' && !(ev.k === 'destroyed' && swiftCards(g, p, ev.by).length)) return false
			return (id === top && !g.players[p].hand.includes(id) ? affordsTop(g, p, id) : canAfford(g, p, id)) && abilities(c.text).some((a) => a.kind === 'response' && triggersOf(a, c.name)?.some((t) => trigMatches(t, ev, null, p, L)) && costSteps(g, a.cost, null, p, c.name).ok)
		})
		// Foe-hammer and Behind Strong Walls carry their own `that`: the Weapons of the hero who won, the defender
		for (const id of new Set(g.players[p].hand)) {
			const c = card(id)
			if (c.type !== 'Event' || !offeredOnly(id) || !canAfford(g, p, id)) continue
			const def = /Ready a defending (\w+) character/i.exec(plain(c.text))
			let mine: number[] = []
			if (def) {
				if (ev.k === 'defender' && g.inst[ev.uid] && new RegExp(`\\b${def[1]}\\b`).test(sideDef(g, ev.uid).traits ?? '')) mine = [ev.uid]
			} else if (ev.k === 'destroyed' && abilities(c.text).some((a) => a.kind === 'response' && triggersOf(a, c.name)?.some((t) => trigMatches(t, ev, null, p, L))))
				mine = ev.by.filter((u) => g.inst[u]?.ctl === p && isHero(g, u)).flatMap((u) => attachments(g, u)).filter((a) => !a.exhausted && /\bWeapon\b/.test(card(a.id).traits ?? '')).map((a) => a.uid)
			if (mine.length) replies.push({ title: 'Play an event now?', steps: [{ s: 'offer', ids: [id], that: mine }], i: 0, src: null, player: p, that: mine, picks: {} })
		}
		if (ids.length) replies.push({ title: ids.every((id) => card(id).type === 'Ally') ? 'Put it into play from your hand?' : 'Play an event now?', steps: [{ s: 'offer', ids, that: (ev.k === 'shadowFx' || ev.k === 'atkRaised') && ev.defender != null ? [ev.defender] : that }], i: 0, src: null, player: p, that, picks: {}, ...('foe' in ev ? { attack: ev.foe } : {}), ...(ev.k === 'destroyed' && g.inst[ev.uid] ? { by: ev.by, gone: { mire: 0, over: 0, id: g.inst[ev.uid].id, owner: g.inst[ev.uid].owner ?? g.inst[ev.uid].ctl ?? g.first } } : {}), ...(ev.k === 'attached' && ev.hand !== undefined ? { who: ev.hand } : {}), ...(ev.k === 'explored' && g.inst[ev.uid] ? { gone: { mire: 0, over: 0, id: g.inst[ev.uid].id, owner: g.first } } : {}), ...(ev.k === 'threatUp' ? { placed: ev.n } : {}), ...(ev.k === 'damaged' ? { hurt: ev.uid, placed: (ev.now ?? 0) - (ev.was ?? 0) } : {}), ...(ev.k === 'leaves' && ev.to === 'discard' && g.inst[ev.uid] && !g.inst[ev.uid].enc ? { runaway: { id: g.inst[ev.uid].id, owner: g.inst[ev.uid].owner ?? g.inst[ev.uid].ctl ?? g.first } } : {}), ...(ev.k === 'leaves' && g.inst[ev.uid] && isCharacter(g, ev.uid) ? { fallen: stat(g, ev.uid, 'atk') } : {}), ...(GOING.has(ev.k) && uid != null && g.inst[uid]?.ctl != null ? { who: g.inst[uid].ctl! } : {}) })
	}
	return [...add, ...replies]
}
/** Exhausted characters who could still be made to defend (Anchor Watch). */
const sunk = (g: Game, p: number) => Object.values(g.inst).filter((i) => (i.zone === 'play' || i.zone === 'attached') && i.ctl === p && i.exhausted && isCharacter(g, i.uid) && !R.forbidden(g, 'defend', i.uid)).map((i) => i.uid)
/** Something happened: its effects come next (right after the effect that caused it). */
function fire(g: Game, ev: Ev) {
	const add = collect(g, ev)
	if (add.length) g.jobs.splice(running && g.jobs[0] === running ? 1 : 0, 0, ...add)
}
/** Silver Harp: cards have just gone from a hand to its discard pile. */
function handGone(g: Game, p: number, ids: string[]) {
	if (ids.length) fire(g, { k: 'handDiscard', player: p, ids: [...ids] })
}
/** Sets off events first, then carries on with the rules (at once if nothing happened). */
function fireThen(g: Game, evs: Ev[], next: SysJob) {
	const add = evs.flatMap((ev) => collect(g, ev))
	if (add.length) g.jobs.unshift(...add, sys(next))
	else sysJob(g, next)
}

// ───────────────────────────── staging, travel, engagement ─────────────────────────────

function toStaging(g: Game, uid: number) {
	const i = g.inst[uid]
	if (!i) return
	if (i.zone !== 'staging') tally(g, 'stage')
	for (const s of i.shadows) g.encDiscard.push(s)
	i.shadows = []
	i.zone = 'staging'
	i.ctl = null
	dropActive(g, uid)
	log(g, `${nameOf(g, uid)} goes to the staging area.`)
	springTraps(g, uid)
}
/** "All riddle effects are ignored." (stage 3 of Dungeons Deep and Caverns Dim) */
const riddlesOff = (g: Game) => Object.values(g.inst).some((i) => (i.zone !== 'quest' || i.side === 'B') && /All riddle effects are ignored/i.test(plain(sideDef(g, i.uid).text)))
/** [baggins] resources spent or discarded: "Each time a [baggins] resource is spent or discarded, …" */
function bagginsGone(g: Game, k: number) {
	for (let x = 0; x < k; x++) fire(g, { k: 'baggins' })
}
/** The active location, or both of them. */
export const actives = (g: Game) => [g.active, g.active2].filter((u): u is number => u != null && !!g.inst[u])
/** The Gates of Moria: "There can be 2 active locations." */
const twoActive = (g: Game) => g.quest != null && /There can be 2 active locations/i.test(plain(sideDef(g, g.quest).text))
/** Doors of Durin: "Progress must be placed on each other active location before it can be placed here." */
const lastInLine = (g: Game, uid: number) => /Progress must be placed on each other active location before it can be placed here/i.test(plain(sideDef(g, uid).text))
/** An active location is gone: a second active location (Dark Passages) becomes the only one. */
function dropActive(g: Game, uid: number) {
	if (g.active2 === uid) g.active2 = null
	if (g.active !== uid) return
	g.active = g.active2 != null && g.inst[g.active2] ? g.active2 : null
	g.active2 = null
}
/** "Enters play exhausted / with 3 resource tokens on it". */
function startsWith(g: Game, uid: number) {
	const i = g.inst[uid]
	const e = i && R.selfEff(g, uid, 'start')
	if (!e || e.e !== 'start') return
	if (e.exhausted) i.exhausted = true
	if (e.res) i.res += e.res
	if (e.damage) i.damage += e.damage
}
export const isGuarded = (g: Game, uid: number) => Object.values(g.inst).some((i) => i.guards === uid)
/** Guarded: the next encounter card (of the right type) is put with it and has to be dealt with first. */
function guard(g: Game, uid: number) {
	const kw = keywords(g, uid).find((k) => /^Guarded/.test(k))
	if (!kw) return
	const want = /\((.+)\)/.exec(kw)?.[1]
	for (let k = 0; k < 60; k++) {
		if (!g.encounter.length) return
		const id = g.encounter.shift()!
		const t = card(id).type
		if (want ? !want.split(' or ').some((w) => t.toLowerCase().includes(w)) : /Objective/.test(t)) {
			if (want) g.encDiscard.push(id)
			else {
				const o = addInst(g, id, 'staging', null, null)
				log(g, `${card(id).name} is added to the staging area.`)
				arrived(g, o)
			}
			continue
		}
		log(g, `${nameOf(g, uid)} is guarded by ${card(id).name}.`)
		g.encounter.unshift(id)
		if (want) {
			const u = addInst(g, g.encounter.shift()!, 'staging', null, null)
			g.inst[u].guards = uid
			arrived(g, u)
		} else {
			const before = new Set(Object.keys(g.inst))
			reveal(g, g.first)
			const u = Object.keys(g.inst).find((x) => !before.has(x))
			if (u) g.inst[Number(u)].guards = uid
		}
		return
	}
}
/** An encounter card comes into play from the deck or discard pile. */
function comeIn(g: Game, id: string, to: 'staging' | 'engaged' | 'active', p: number) {
	const uid = addInst(g, id, 'staging', null, null)
	log(g, `${card(id).name} ${to === 'active' ? 'is the active location' : to === 'engaged' ? 'comes into play' : 'is added to the staging area'}.`)
	if (to === 'active' && isLocation(g, uid)) {
		if (g.active != null) toStaging(g, g.active)
		g.inst[uid].zone = 'active'
		g.active = uid
		fire(g, { k: 'active', uid })
		return
	}
	tally(g, 'stage')
	arrived(g, uid)
	if (to === 'engaged' && isEnemy(g, uid)) engage(g, uid, p)
}
/** Fiery Whip, Flaming Sword: attached to The Balrog. */
function wield(g: Game, foe: number, id: string) {
	const u = addInst(g, id, 'attached', g.inst[foe].ctl, null)
	g.inst[u].attachedTo = foe
	log(g, `${card(id).name} is attached to ${nameOf(g, foe)}.`)
}
/** A card has come into the staging area (revealed or added). */
/** Ithilien Tracker: the next enemy in the staging area counts no threat this phase. */
function track(g: Game, uid: number) {
	if (!g.tracked?.next || !isEnemy(g, uid) || g.inst[uid].zone !== 'staging') return
	g.tracked = { next: false, uids: [...g.tracked.uids, uid] }
	log(g, `${nameOf(g, uid)} has 0 [threat] until the end of the phase.`)
}
/** Gaffer Gamgee: enemies whose engagement cost is higher than this player's threat. */
const tooStrong = (g: Game, p: number) => Object.values(g.inst).filter((i) => isEnemy(g, i.uid) && stat(g, i.uid, 'eng') > g.players[p].threat && !immuneTo(g, i.uid, { srcId: GAFFER } as Job)).map((i) => i.uid)
const GAFFER = '3ea6d276-cdff-4520-a590-9c79f57e5791'
function arrived(g: Game, uid: number) {
	const i = g.inst[uid]
	if (!i) return
	if (!i.res) i.res = kwNum(g, uid, 'Time')
	for (const w of (g.waiting ?? []).filter((w) => w.on === bareName(nameOf(g, uid)))) {
		wield(g, uid, w.id)
		g.waiting = g.waiting!.filter((x) => x !== w)
	}
	startsWith(g, uid)
	guard(g, uid)
	springTraps(g, uid)
	track(g, uid)
	fire(g, { k: 'staged', uid })
	fire(g, { k: 'enter', uid })
	// Ambush: an engagement check against this enemy right away
	if (isEnemy(g, uid) && hasKw(g, uid, 'Ambush'))
		for (const q of turnOrder(g))
			if (g.inst[uid].zone === 'staging' && stat(g, uid, 'eng') <= g.players[q].threat && typeof sideDef(g, uid).eng !== 'undefined' && !unwary(g, uid) && !R.forbidden(g, 'check', uid) && g.inst[uid].unchecked?.[q] !== g.round) {
				log(g, `${nameOf(g, uid)}: ambush!`)
				engage(g, uid, q)
			}
}
function engage(g: Game, uid: number, p: number, optional = false) {
	const i = g.inst[uid]
	if (!i || g.players[p]?.out) return
	i.zone = 'engaged'
	i.ctl = p
	i.order = ++g.engageSeq
	i.engagedAt = g.round
	g.players[p].engagedRound = g.round
	log(g, `⚔ ${nameOf(g, uid)} engages ${pname(g, p)}.`)
	for (const t of Object.values(g.inst)) {
		if (t.zone !== 'play' || t.ctl !== p || t.attachedTo != null || !IN_PLAY_AREA.test(plain(card(t.id).text))) continue
		if (attachments(g, uid).some((a) => card(a.id).name === card(t.id).name) || R.forbidden(g, 'attach', uid) || R.forbidden(g, 'attachPlayer', uid) || hasKw(g, uid, 'Immune to player card effects')) continue
		Object.assign(t, { zone: 'attached', attachedTo: uid })
		log(g, `${nameOf(g, t.uid)} is attached to ${nameOf(g, uid)}.`)
		trapped(g, t.uid, uid)
	}
	fire(g, { k: 'engaged', uid, player: p, optional })
}
/** Silver Lamp: its hero is ready, so the shadows of the enemies engaged with you are dealt face up. */
const lamplit = (g: Game, e: Inst) =>
	e.zone === 'engaged' &&
	Object.values(g.inst).some((a) => {
		const h = a.zone === 'attached' && a.attachedTo != null ? g.inst[a.attachedTo] : undefined
		return !!h && h.ctl === e.ctl && !h.exhausted && !R.isBlank(g, a) && /shadow cards dealt to enemies engaged with you are dealt face up/i.test(plain(card(a.id).text))
	})
function dealShadow(g: Game, uid: number) {
	if (!g.encounter.length && g.encDiscard.length) {
		g.encounter = shuffle(g.encDiscard, g.rng)
		g.encDiscard = []
	}
	const id = g.encounter.shift()
	if (!id) return
	if (R.forbidden(g, 'shadow', uid) || noShadowHere(g, uid)) {
		g.encounter.unshift(id)
		return
	}
	const e = g.inst[uid]
	e.shadows.push(id)
	if (e.lit) e.lit = e.lit.filter((x) => x !== id)
	if (lamplit(g, e)) {
		e.lit = [...(e.lit ?? []), id]
		log(g, `${nameOf(g, uid)} is dealt ${card(id).name} as a faceup shadow card.`)
	}
	fire(g, { k: 'shadowDealt', uid, ...(riddleOf(card(id).text) && !riddlesOff(g) ? { riddle: true } : {}), ...(burgleOf(id) ? { burgle: true } : {}) })
}

/** Ettenmoors: "While Ettenmoors is the active location, do not deal Nazgûl enemies a shadow card during the combat phase." */
export function noShadowHere(g: Game, uid: number): boolean {
	if (g.active == null || g.phase !== 'combat') return false
	const m = /While .+? is the active location, do not deal (\S+) enemies a shadow card during the combat phase/i.exec(plain(sideDef(g, g.active).text))
	return !!m && traitsOf(g, uid).some((t) => bareName(t) === bareName(m[1]))
}
/** Another card comes for surge ("After an encounter card with surge is revealed"). */
const surged = (g: Game, p: number): Job[] => [...collect(g, { k: 'surged', player: p }), sys({ k: 'reveal', player: p }, p)]
/** Reveals one encounter card. */
function reveal(g: Game, p: number, engages = false) {
	if (!g.encounter.length) {
		if (!g.encDiscard.length) {
			log(g, 'The encounter deck is empty.')
			return
		}
		g.encounter = shuffle(g.encDiscard, g.rng)
		g.encDiscard = []
		log(g, 'The encounter discard pile is shuffled to make a new encounter deck.')
	}
	const id = g.encounter.shift()!
	const c = card(id)
	g.revealed = (g.revealed ?? 0) + 1
	log(g, `🂠 Revealed: ${c.name} (${c.type}).`)
	// Minas Tirith Lampwright: the card after the naming, whatever it is
	const named = g.lamp
	delete g.lamp
	if (named === c.type) {
		g.encDiscard.push(id)
		log(g, `Minas Tirith Lampwright: ${c.name} is discarded without resolving its effects.`)
		return
	}
	if (g.phase === 'quest' || g.phase === 'staging')
		for (const w of Object.values(g.inst)) {
			const h = w.attachedTo != null ? g.inst[w.attachedTo] : undefined
			if (w.named?.round !== g.round || w.named.type !== c.type || w.exhausted || !h?.exhausted || R.forbidden(g, 'ready', h.uid)) continue
			w.exhausted = true
			h.exhausted = false
			log(g, `${nameOf(g, w.uid)}: ${nameOf(g, h.uid)} readies.`)
			fire(g, { k: 'ready', uid: h.uid })
		}
	const kws = keywordsIn(c.kw, c.text)
	let uid: number | null = null
	if (c.type === 'Treachery') g.encDiscard.push(id)
	else uid = addInst(g, id, 'staging', null, null)
	const jobs: Job[] = []
	// "The first treachery revealed each quest phase is immune to player card effects and gains surge."
	const proof = c.type === 'Treachery' && (g.phase === 'quest' || g.phase === 'staging') && g.firstQuestTreachery !== g.round && questSays(g, /The first treachery revealed each quest phase is immune to player card effects and gains surge/i)
	if (c.type === 'Treachery' && (g.phase === 'quest' || g.phase === 'staging')) g.firstQuestTreachery = g.round
	if (uid != null) arrived(g, uid)
	if (engages && uid != null && isEnemy(g, uid) && g.inst[uid].zone === 'staging') engage(g, uid, p)
	fire(g, { k: 'revealed', id, player: p, ...(uid != null ? { uid } : {}) })
	// Thalin: "While Thalin is committed to a quest, deal 1 damage to each enemy as it is revealed by the encounter deck."
	// (before its "When Revealed" effects, which don't happen if that destroys it; its keywords still count)
	let shot = false
	if (uid != null && isEnemy(g, uid))
		for (const i of Object.values(g.inst)) {
			const m = i.committed && !R.isBlank(g, i) ? /While .+? is committed to a quest, deal (\d+) damage to each enemy as it is revealed by the encounter deck/i.exec(plain(sideDef(g, i.uid).text)) : null
			if (!m || !g.inst[uid] || immuneTo(g, uid, { srcId: i.id } as Job)) continue
			dealDamage(g, uid, Number(m[1]), nameOf(g, i.uid), [i.uid])
			checkDeaths(g, [i.uid])
			shot = !g.inst[uid]
		}
	// Expecting Mischief: 2 damage to the first enemy revealed this phase, at the same moment
	if (g.mischief && c.type === 'Enemy') {
		const due = g.mischief
		delete g.mischief
		for (const by of due.at === phaseKey(g) ? due.by : []) {
			if (uid == null || !g.inst[uid] || immuneTo(g, uid, byEvent(by))) continue
			dealDamage(g, uid, 2, card(by).name)
			checkDeaths(g)
			shot = !g.inst[uid]
		}
	}
	if (shot) uid = null
	const doom = uid != null ? kwNum(g, uid, 'Doomed') : Number(kws.find((k) => /^Doomed \d+/i.test(k))?.split(' ')[1] ?? (kws.includes('Doomed X') ? active(g).length : 0))
	if (doom) for (const q of active(g)) raiseThreat(g, q, doom, `Doomed: ${c.name}`)
	const hideKw = Number(kws.find((k) => /^Hide \d+$/i.test(k))?.split(' ')[1] ?? 0)
	if (hideKw) jobs.push({ title: `Hide ${hideKw}: ${c.name}`, steps: [{ s: 'hide', n: hideKw, kw: true }], i: 0, src: uid, srcId: id, player: p, that: [], picks: {} })
	if (!shot) for (const a of abilities(c.text)) if (a.kind === 'whenRevealed') jobs.push({ ...effJob(g, `When Revealed: ${c.name}`, a.body, uid, p, { srcId: id }), ...(proof ? {} : { fx: 'wr' as const }) })
	if (proof) log(g, `${c.name} is the first treachery this quest phase: it is immune to player card effects and gains surge.`)
	if (jobs.length && !proof && !R.barred(g, 'cancelWr', p) && !/cannot be canceled/i.test(plain(c.text))) jobs.unshift(...collect(g, { k: 'wr', id, player: p, ...(uid != null ? { uid } : {}) }))
	// The Ring-bearer Sets Out: "After an enemy is revealed at this stage, raise your threat by X to engage that enemy … once per round."
	if (uid != null && isEnemy(g, uid) && g.noTrigger !== g.round && questSays(g, /After an enemy is revealed at this stage, raise your threat by X/i)) {
		const who = active(g).find((q) => g.players[q].played?.indexOf('ringBearerSetsOut') == null || !g.players[q].played!.includes('ringBearerSetsOut'))
		if (who != null) jobs.push({ title: nameOf(g, g.quest!), steps: [{ s: 'if', cond: `__may:raise your threat by ${stat(g, uid, 'threat')} to engage ${c.name}`, then: [{ s: 'breaking', do: 'raiseToEngage' }] }], i: 0, src: uid, srcId: id, player: who, that: [], picks: {} })
	}
	// Desolation of Smaug: "the first treachery card revealed each round gains surge"
	const firstT = c.type === 'Treachery' && g.firstTreachery !== g.round
	if (c.type === 'Treachery') g.firstTreachery = g.round
	if (firstT && g.active != null && /^While .+? is the active location, the first treachery card revealed each round gains surge/i.test(plain(sideDef(g, g.active).text))) {
		log(g, `${c.name} gains surge.`)
		jobs.push(...surged(g, p))
	}
	// Bolg: "The first Goblin revealed each round gains surge."
	for (const i of Object.values(g.inst)) {
		if (i.zone === 'quest' && i.side === 'A') continue
		const m = /^The first (\w+) revealed each round gains surge/im.exec(sentences(plain(sideDef(g, i.uid).text)).join('\n'))
		if (!m || /treachery/i.test(m[1]) || !(c.traits ?? '').split('.').map((x) => x.trim().toLowerCase()).includes(m[1].toLowerCase())) continue
		const k = `first:${m[1].toLowerCase()}`
		if (g.inst[i.uid].used?.[k + g.round]) continue
		g.inst[i.uid].used = { ...(g.inst[i.uid].used ?? {}), [k + g.round]: true }
		log(g, `${c.name} is the first ${m[1]} this round: it gains surge.`)
		jobs.push(...surged(g, p))
	}
	// "Riddle: …": the first player may answer it when the card is revealed ("must" cards answer it in their own effect)
	const rid = riddleOf(c.text)
	if (rid && !/must choose to answer the riddle on this card/i.test(plain(c.text)) && extraStages(g).some((i) => riddleStage(g, i.uid)) && !riddlesOff(g)) jobs.push({ title: `Riddle: ${c.name}`, steps: [{ s: 'if', cond: `__may:answer the riddle on ${c.name}`, then: parseEffect(rid, { name: c.name, players: active(g).length }) }], i: 0, src: null, srcId: id, player: g.first, that: [], picks: {} })
	if (proof || kws.some((k) => /^surge$/i.test(k)) || (uid != null && g.inst[uid] ? hasKw(g, uid, 'Surge') : uid == null && R.asIf(g, id, p, (u) => R.kwGains(g, u).gain.includes('Surge')))) {
		log(g, `${c.name} has surge.`)
		jobs.push(...surged(g, p))
	}
	// Warden of Arnor: the first location revealed each round
	if (c.type === 'Location' && uid != null && g.locRound !== g.round) {
		g.locRound = g.round
		for (const a of Object.values(g.inst)) {
			const h = a.zone === 'attached' && a.attachedTo != null ? g.inst[a.attachedTo] : undefined
			if (h?.committed && !R.isBlank(g, a) && /place 1 progress on the first location revealed by the encounter deck/i.test(plain(card(a.id).text)))
				jobs.push({ title: nameOf(g, a.uid), steps: [{ s: 'progress', to: { r: 'that' }, n: 1 }], i: 0, src: a.uid, player: h.ctl ?? p, that: [uid], picks: {} })
		}
	}
	// Frodo, before anything the card does (not for a card that's immune, can't be canceled or is guarding)
	if (!proof && !/cannot be canceled/i.test(plain(c.text)) && !R.barred(g, 'cancel', p) && (uid == null || (g.inst[uid] && g.inst[uid].guards == null && !immuneTo(g, uid, { srcId: 'player' } as Job)))) jobs.unshift(...collect(g, { k: 'justRevealed', id, player: p, ...(uid != null ? { uid } : {}) }))
	g.jobs.splice(0, 0, ...jobs)
}

export /** A card goes from the encounter deck to the discard pile ("When this card is discarded from the encounter deck, …"). */
function milled(g: Game, id: string) {
	// Frodo's Choice: "If Frodo's Choice is discarded, reveal it instead."
	if (/If .+? is discarded, reveal it instead/i.test(plain(card(id).text))) {
		g.encounter.unshift(id)
		g.jobs.splice(running && g.jobs[0] === running ? 1 : 0, 0, sys({ k: 'reveal', player: g.split?.here ?? g.first }, g.split?.here ?? g.first))
		return
	}
	g.encDiscard.push(id)
	const a = abilities(card(id).text).find((a) => a.kind === 'forced' && MILLED.test(a.timing ?? ''))
	if (a) g.jobs.splice(running && g.jobs[0] === running ? 1 : 0, 0, effJob(g, card(id).name, a.body, null, g.first, { srcId: id }))
}
export const MILLED = /^(?:when|after) .+ is discarded from (?:the top of )?the encounter deck/i
let riddling = false
function addProgress(g: Game, uid: number, k: number, quest = false) {
	const i = g.inst[uid]
	if (!i || k <= 0) return
	// Mines of Moria: "While … in the staging area, progress must be placed on Mines of Moria before it can be placed on the current quest."
	if (uid === (g.current ?? g.quest))
		for (const l of staging(g)) {
			if (k <= 0 || !/While .+? is in the staging area, progress must be placed on .+? before it can be placed on the current quest/i.test(plain(sideDef(g, l.uid).text)) || R.forbidden(g, 'progress', l.uid)) continue
			const put = Math.min(k, Math.max(0, (questPoints(g, l.uid) ?? 0) - l.progress))
			addProgress(g, l.uid, put, quest)
			k -= put
		}
	if (k <= 0) return
	if (quest && !isLocation(g, uid) && !/Quest/.test(typeOf(g, uid))) return
	if (riddleStage(g, uid) && !riddling) return
	if (R.forbidden(g, 'progress', uid)) {
		log(g, `Progress can't be placed on ${nameOf(g, uid)}.`)
		return
	}
	if (lastInLine(g, uid) && actives(g).some((u) => u !== uid && g.inst[u].progress < (questPoints(g, u) ?? 0))) {
		log(g, `Progress goes on the other active location before ${nameOf(g, uid)}.`)
		return
	}
	if (R.mills(g, uid) || (/any time players would place progress on this quest, discard an equal number of cards/i.test(plain(sideDef(g, uid).text)) && !Object.values(g.inst).some((c) => nameOf(g, c.uid) === 'Frodo\'s Choice' && c.zone === 'attached'))) {
		for (let c = 0; c < k && g.encounter.length; c++) milled(g, g.encounter.shift()!)
		log(g, `${k} card${k === 1 ? '' : 's'} discarded from the encounter deck instead of placing progress.`)
		return
	}
	// Deep Dark Passage: "When any amount of progress would be placed on a location in the staging area, reduce that amount by 1."
	if (i.zone === 'staging' && isLocation(g, uid)) {
		const less = staging(g).filter((x) => !R.isBlank(g, x) && /When any amount of progress would be placed on a location in the staging area, reduce that amount by 1/i.test(plain(sideDef(g, x.uid).text))).length
		if (less) log(g, `Deep Dark Passage: ${Math.min(k, less)} progress less.`)
		k -= less
		if (k <= 0) return
	}
	const cap = R.cap(g, uid)
	if (cap != null) {
		const now = i.got?.round === g.round ? i.got.n : 0
		k = Math.min(k, Math.max(0, cap - now))
		i.got = { round: g.round, n: now + k }
		if (k <= 0) {
			log(g, `No more progress can be placed on ${nameOf(g, uid)} this round.`)
			return
		}
	}
	if (uid === (g.current ?? g.quest)) {
		// Unseen Barrier: "The players cannot place more than 3 progress on the current quest this round."
		const now = g.questGot?.round === g.round ? g.questGot.n : 0
		if (g.questCap?.round === g.round) k = Math.min(k, Math.max(0, g.questCap.n - now))
		if (k <= 0) return log(g, `No more progress can be placed on ${nameOf(g, uid)} this round.`)
		g.questGot = { round: g.round, n: now + k }
		g.questPhase = { key: phaseKey(g), n: (g.questPhase?.key === phaseKey(g) ? g.questPhase.n : 0) + k }
	}
	tally(g, 'progress', k)
	i.progress += k
	log(g, `${k} progress on ${nameOf(g, uid)}.`)
	fire(g, { k: 'progress', uid, quest, was: i.progress - k, now: i.progress })
}
const phaseKey = (g: Game) => `${g.round}:${g.phase === 'staging' ? 'quest' : g.phase}`
/** Defense (Helm's Deep): the encounter deck quests against the players. */
export const isDefense = (g: Game) => {
	const q = g.current ?? g.quest
	return q != null && !!g.inst[q] && hasKw(g, q, 'Defense')
}
/** Assault (The White City Besieged): neither questing nor player card effects put progress on the stage; an unsuccessful quest damages Minas Tirith. */
export const isAssault = (g: Game) => {
	const q = g.current ?? g.quest
	return q != null && !!g.inst[q] && hasKw(g, q, 'Assault')
}
const besieged = (g: Game, uid: number) => /Quest/.test(typeOf(g, uid)) && hasKw(g, uid, 'Assault')
const minasTirith = (g: Game) => Object.values(g.inst).find((i) => nameOf(g, i.uid) === 'Minas Tirith' && typeOf(g, i.uid) === 'Objective')
/** Retreat from Osgiliath: X (the allies in the staging area) is 0 once its "When Revealed" effect is done: nobody is left to save. */
const emptied = (g: Game, uid: number) => /X is the total cost of each ally in the staging area/i.test(plain(sideDef(g, uid).text)) && !g.jobs.some((j) => j.title === `When Revealed: ${nameOf(g, uid)}`)
/** Embassy from The Dark Tower has 0 quest points: over as soon as the pairs are dealt with. */
const embassyDone = (g: Game) => questSays(g, /pair each player card with the highest threat encounter card/i) && !g.jobs.some((j) => j.title === `When Revealed: ${nameOf(g, g.quest!)}`)
/** Hit points these cards have left together: no point in assigning more damage than that. */
const roomFor = (g: Game, us: number[]) => us.reduce((t, u) => t + Math.max(0, stat(g, u, 'hp') - g.inst[u].damage), 0)
/** Explorer's Almanac: "Progress from questing successfully may be placed on the attached location before it is placed on the current quest." */
const almanacs = (g: Game) => staging(g).filter((l) => isLocation(g, l.uid) && !R.forbidden(g, 'progress', l.uid) && (questPoints(g, l.uid) ?? 0) > l.progress && attachments(g, l.uid).some((a) => !R.isBlank(g, a) && /Progress from questing successfully may be placed on the attached location/i.test(plain(card(a.id).text)))).map((l) => l.uid)
/** Progress for the current quest: the active location comes first. Returns what reached the quest. */
function onQuest(g: Game, k: number, questing: boolean, mine = false, to?: number): number {
	let left = k
	for (const a of actives(g).sort((x, y) => Number(lastInLine(g, x)) - Number(lastInLine(g, y)))) {
		if (R.forbidden(g, 'progress', a)) {
			log(g, `Progress can't be placed on ${nameOf(g, a)}.`)
			continue
		}
		const put = Math.min(left, Math.max(0, (questPoints(g, a) ?? 0) - g.inst[a].progress))
		addProgress(g, a, put, questing)
		left -= put
	}
	if (questing)
		for (const u of g.almanac ?? []) {
			const put = Math.min(left, Math.max(0, (questPoints(g, u) ?? 0) - g.inst[u].progress))
			addProgress(g, u, put, true)
			left -= put
		}
	const cur = to ?? (g.current != null && g.inst[g.current] ? g.current : g.quest)
	if (left <= 0 || cur == null) return 0
	// Ride Them Down
	const ridden = questing && g.ride?.at === phaseKey(g) ? g.inst[g.ride.uid] : undefined
	if (ridden && (ridden.zone === 'staging' || ridden.zone === 'engaged')) {
		dealDamage(g, ridden.uid, Math.min(left, roomFor(g, [ridden.uid])), 'Ride Them Down')
		return 0
	}
	if ((questing || mine) && besieged(g, cur)) {
		log(g, `Assault: no progress can be placed on ${nameOf(g, cur)} this way.`)
		return 0
	}
	// Rohan has Come!: "Progress that would be placed on this stage by questing successfully is instead assigned as damage among enemies in play."
	if (questing && /Progress that would be placed on this stage by questing successfully is instead assigned as damage among enemies in play/i.test(plain(sideDef(g, cur).text))) {
		const foes = Object.values(g.inst).filter((i) => isEnemy(g, i.uid) && !R.forbidden(g, 'damage', i.uid)).map((i) => i.uid)
		const k = Math.min(left, roomFor(g, foes))
		if (k > 0) g.queue.push({ kind: 'assign', player: g.first, n: k, title: `${nameOf(g, cur)}: assign ${k} damage among enemies`, options: foes })
		else log(g, 'There is no enemy to assign the damage to.')
		return 0
	}
	if (questing && /any time players would place progress on this quest(?!, discard)/i.test(plain(sideDef(g, cur).text))) {
		log(g, `${nameOf(g, cur)}: progress can't be placed this way (see the quest card).`)
		return 0
	}
	const was = g.inst[cur].progress
	addProgress(g, cur, left, questing)
	return (g.inst[cur]?.progress ?? was) - was
}
/** The Uruk-hai: the pursuit value (this stage's quest points) is down to 0. */
const caught = (g: Game, uid: number) => g.pursuit === 0 && /X is the pursuit value/i.test(plain(sideDef(g, uid).text))
/** Quest points needed (null = can't be explored / defeated by progress). */
export function questPoints(g: Game, uid: number): number | null {
	const v = sideDef(g, uid).qp
	const k = v === 'X' ? R.xOf(g, uid) || (caught(g, uid) || emptied(g, uid) ? 0 : null) : typeof v === 'number' ? v : null
	if (k == null) return null
	const all = Math.max(0, k + R.statBonus(g, uid, 'qp'))
	// Woodmen's Path
	return all > 1 && g.inst[uid].zone === 'active' && attachments(g, uid).some((a) => !R.isBlank(g, a) && /While attached location is the active location, reduce its quest point value to 1/i.test(plain(card(a.id).text))) ? 1 : all
}
/** Explored locations leave play; a completed quest stage moves on. */
function settle(g: Game) {
	if (g.ended) return
	for (const i of Object.values(g.inst))
		if (!i.enc && i.zone === 'staging' && typeOf(g, i.uid) === 'Attachment' && !unattached(i.id) && !i.used?.['claim:game'] && !isGuarded(g, i.uid)) {
			i.used = { ...(i.used ?? {}), 'claim:game': true }
			g.jobs.splice(running && g.jobs[0] === running ? 1 : 0, 0, { title: nameOf(g, i.uid), steps: [{ s: 'claim' }], i: 0, src: i.uid, srcId: i.id, player: i.owner ?? g.first, that: [], picks: {} })
		}
	for (const i of Object.values(g.inst)) {
		if (!g.inst[i.uid] || i.zone !== 'play') continue
		const spent = R.selfEff(g, i.uid, 'discardAt')
		if (spent?.e !== 'discardAt' || stat(g, i.uid, 'will') > spent.will) continue
		log(g, `${nameOf(g, i.uid)} is discarded: no willpower left.`)
		removeInst(g, i.uid, 'discard')
	}
	for (const i of Object.values(g.inst)) {
		if (!i.enc && !/Objective|Hero/.test(typeOf(g, i.uid))) continue
		if ((i.zone !== 'play' && i.zone !== 'staging') || (i.ctl === g.first && i.zone === 'play') || !R.selfEff(g, i.uid, 'control')) continue
		if (i.zone === 'staging' && !isCharacterType(typeOf(g, i.uid))) continue
		i.zone = 'play'
		i.ctl = g.first
		log(g, `${pname(g, g.first)} gains control of ${nameOf(g, i.uid)}.`)
	}
	// "Gollum engages the first player.": always, so also when the first player token moves on
	if (!g.split && !g.players[g.first].out)
		for (const i of Object.values(g.inst)) if (isEnemy(g, i.uid) && !(i.zone === 'engaged' && i.ctl === g.first) && R.selfEff(g, i.uid, 'engageFirst') && canEngage(g, i.uid)) engage(g, i.uid, g.first)
	// The One Ring: "The first player gains control of attached hero."
	for (const i of Object.values(g.inst)) {
		const host = i.zone === 'attached' && i.attachedTo != null && i.ctl !== g.first && /The first player gains control of (?:the )?attached hero/i.test(plain(card(i.id).text)) ? g.inst[i.attachedTo] : null
		if (!host || g.players[g.first].out) continue
		i.ctl = g.first
		if (host.ctl === g.first) continue
		host.ctl = g.first
		log(g, `💍 ${pname(g, g.first)} gains control of ${nameOf(g, host.uid)}.`)
	}
	for (const i of Object.values(g.inst)) {
		// "If Troll Key is unattached and in the staging area, attach it to a Troll enemy, if able."
		if (!i.enc || i.zone !== 'staging' || typeOf(g, i.uid) !== 'Objective') continue
		const m = /If .+? is unattached and in the staging area, attach it to (an? [^.]+?),? if able/i.exec(plain(sideDef(g, i.uid).text))
		const f = m && filterOf(m[1], { name: '', players: 1 })
		const to = f && Object.values(g.inst).find((x) => matches(g, x.uid, f, g.first) && !attachments(g, x.uid).length)
		if (to) {
			i.zone = 'attached'
			i.attachedTo = to.uid
			log(g, `${nameOf(g, i.uid)} is attached to ${nameOf(g, to.uid)}.`)
		}
	}
	for (const i of Object.values(g.inst)) {
		if (!g.inst[i.uid] || !(isLocation(g, i.uid) || isSideQuest(g, i.uid))) continue
		const qp = questPoints(g, i.uid)
		if (qp != null && qp > 0 && i.progress >= qp) {
			const vp = n(sideDef(g, i.uid).vp)
			log(g, `🗺 ${nameOf(g, i.uid)} is ${isSideQuest(g, i.uid) ? 'completed' : 'explored'}${vp ? ` (+${vp} victory)` : ''}.`)
			const side = isSideQuest(g, i.uid)
			fire(g, side ? { k: 'stageDone', uid: i.uid } : { k: 'explored', uid: i.uid, active: i.zone === 'active', vp })
			if (g.current === i.uid) g.current = null
			if (nameOf(g, i.uid) === 'Orthanc' && questSays(g, /When Orthanc is explored, cancel any progress placed on the quest this phase and return Orthanc to the staging area/i)) {
				const q = g.inst[g.quest!]
				const k = g.questPhase?.key === phaseKey(g) ? Math.min(g.questPhase.n, q.progress) : 0
				q.progress -= k
				g.questPhase = undefined
				if (k) log(g, `${nameOf(g, q.uid)}: the ${k} progress placed this phase is cancelled.`)
				i.progress = 0
				toStaging(g, i.uid)
				continue
			}
			const w = side ? null : wizardry(g, i.id, g.first)
			if (w) g.jobs.splice(running && g.jobs[0] === running ? 1 : 0, 0, w)
			// completed side quests go to the victory display
			const won = questSays(g, new RegExp(`When ${nameOf(g, i.uid).replace(/[^\w\s'-]/g, '.')} is explored, the players win the game`, 'i')) ? nameOf(g, i.uid) : null
			removeInst(g, i.uid, vp || side ? 'victory' : 'discard')
			if (won) return endGame(g, true, `${won} is explored.`)
		}
	}
	// Mire X: "When a location with the mire keyword has mire tokens equal to its mire X value, it is immediately discarded."
	const sunk: Job[] = []
	for (const i of Object.values(g.inst)) {
		const x = i.res && isLocation(g, i.uid) ? kwNum(g, i.uid, 'Mire') : 0
		if (!x || i.res < x) continue
		log(g, `🌫 ${nameOf(g, i.uid)} has ${i.res} mire token${i.res === 1 ? '' : 's'}: it is discarded.`)
		sunk.push(...collect(g, { k: 'mired', uid: i.uid }))
		removeInst(g, i.uid, 'discard')
	}
	if (sunk.length) g.jobs.splice(running && g.jobs[0] === running ? 1 : 0, 0, ...sunk)
	// The Voice of Saruman: "If a player has 0 cards in his hand, he is eliminated from the game." (once its "When Revealed" cards are drawn)
	if (questSays(g, /If a player has 0 cards in his hand, he is eliminated from the game/i) && !g.jobs.some((j) => j.title === `When Revealed: ${nameOf(g, g.quest!)}`))
		for (const p of alive(g)) if (!g.players[p].hand.length) eliminate(g, p, 'no cards in hand')
	if (g.ended) return
	// Nightmare Five Armies: "If there are X progress tokens here, the players lose the game. … 1 player: X equals 5 2 players: X equals 7 …"
	for (const i of Object.values(g.inst)) {
		const t = plain(sideDef(g, i.uid).text)
		if (!/If there are X progress tokens here, the players lose the game/i.test(t)) continue
		const x = new RegExp(`${active(g).length} players?: X equals (\\d+)`, 'i').exec(t)
		if (x && i.progress >= Number(x[1])) return endGame(g, false, nameOf(g, i.uid))
	}
	// Doors of Durin: "If there are 9 damage tokens here, the players lose the game."
	for (const i of Object.values(g.inst)) {
		const m = i.damage ? /If there are (\d+) damage tokens here, the players lose the game/i.exec(plain(sideDef(g, i.uid).text)) : null
		if (m && i.damage >= Number(m[1])) return endGame(g, false, `${nameOf(g, i.uid)} has ${i.damage} damage.`)
	}
	// The Black Gate: "If there are at least X facedown cards under The Black Gate, the players lose the game. X is 3 more than the number of players."
	const gone = g.piles[BLACK_GATE]?.length ?? 0
	if (gone >= active(g).length + 3) return endGame(g, false, `${gone} cards are under The Black Gate.`)
	// To Isengard!: "If there are no Captives in play, the players lose the game."
	if (g.pursuit != null && g.round > 0 && !captives(g).length && isengard(g) != null) return endGame(g, false, 'No Captive is left to rescue.')
	if (!g.jobs.length && !g.queue.length && g.round > 0) {
		const v = R.verdict(g, 'end')
		if (v) return endGame(g, v.win, nameOf(g, v.src))
		if (g.quest != null && R.verdict(g, 'advance')) return defeatStage(g)
	}
	if (g.quest != null && g.inst[g.quest]) {
		const q = g.inst[g.quest]
		// Inside Information: "If the total number of progress on this stage is greater than the total remaining hit points on Smaug the Magnificent, remove Smaug the Magnificent from play."
		const ii = /If the total number of progress on this stage is greater than the total remaining hit points on (.+?), remove .+? from play/i.exec(plain(sideDef(g, q.uid).text))
		const sm = ii && Object.values(g.inst).find((i) => bareName(nameOf(g, i.uid)) === bareName(ii[1]))
		if (sm && q.progress > stat(g, sm.uid, 'hp') - sm.damage) {
			log(g, `${nameOf(g, sm.uid)} is removed from play.`)
			removeInst(g, sm.uid, 'gone')
		}
		const qp = questPoints(g, q.uid)
		const wait = /do not advance to stage \d+ until the end of the quest phase/i.test(plain(sideDef(g, q.uid).text)) && (g.phase === 'quest' || g.phase === 'staging')
		if (qp != null && q.progress >= qp && (qp > 0 || q.progress > 0 || caught(g, q.uid) || emptied(g, q.uid) || embassyDone(g) || /This stage cannot be defeated while .+? is in play/i.test(plain(sideDef(g, q.uid).text))) && !stageBlocked(g) && !wait) defeatStage(g)
	}
}
/** "Players cannot defeat this stage while X is in play / unless they have N victory points." */
export function stageBlocked(g: Game): string | null {
	if (g.quest == null) return null
	const open = extraStages(g).find((i) => i.progress < (questPoints(g, i.uid) ?? 0))
	if (open) return `${nameOf(g, open.uid)} isn't complete yet.`
	const no = R.verdict(g, 'block')
	if (no) return `${nameOf(g, no.src)} says this stage can't be defeated yet.`
	for (const i of Object.values(g.inst)) {
		const m = /While there is at least 1 card stacked underneath .+?, the players cannot advance to stage (\d)/i.exec(plain(sideDef(g, i.uid).text))
		if (m && stacked(g) && g.stage === Number(m[1]) - 1) return 'Cards are still stacked under The Lonely Mountain.'
	}
	const way = !g.questDeck.length && /When (.+?) leaves play as an explored location, the players win the game/i.exec(plain(sideDef(g, g.quest).text))
	if (way) return `This stage is won by exploring ${way[1]}.`
	const held = Object.values(g.inst).find((i) => /While .+? is in play, the players cannot win the game/i.test(plain(sideDef(g, i.uid).text)))
	if (held && !g.questDeck.length) return `The players can't win while ${nameOf(g, held.uid)} is in play.`
	// Saruman's Staff: "While Saruman has any hit points remaining, the players cannot win the game."
	if (!g.questDeck.length)
		for (const i of Object.values(g.inst)) {
			const m = /While (.+?) has any hit points remaining, the players cannot win the game/i.exec(plain(sideDef(g, i.uid).text))
			const foe = m && Object.values(g.inst).find((x) => bareName(nameOf(g, x.uid)) === bareName(m[1]))
			if (foe && foe.damage < stat(g, foe.uid, 'hp')) return `${m![1]} still has hit points.`
		}
	const t = plain(sideDef(g, g.quest).text)
	// "The players cannot advance unless the first player controls Smeagol and there are at least 4 locations in the victory display."
	const his = /players cannot (?:advance|defeat this stage) unless the first player controls (Smeagol)(?: and there are at least (\d+) locations in the victory display)?/i.exec(t)
	if (his) {
		if (!characters(g, g.first).some((i) => bareName(nameOf(g, i.uid)) === bareName(his[1]))) return `The first player has to control ${his[1]}.`
		const have = g.victory.filter((id) => card(id).type === 'Location').length
		if (have < Number(his[2] ?? 0)) return `${his[2]} locations are needed in the victory display (there ${have === 1 ? 'is' : 'are'} ${have}).`
	}
	// Drums in the Deep: "The players cannot advance unless there are X resource tokens on this stage."
	if (/players cannot advance unless there are X resource tokens on this stage/i.test(t)) {
		const x = R.xOf(g, g.quest)
		if (g.inst[g.quest].res < x) return `This stage needs ${x} resource tokens (it has ${g.inst[g.quest].res}).`
	}
	// Gollum's Betrayal: "The players cannot defeat this stage unless Shelob and Gollum are in the victor display."
	const beaten = /cannot defeat this stage unless (.+?) and (.+?) are in the victory? display/i.exec(t)
	for (const nm of beaten ? beaten.slice(1) : []) if (!g.victory.some((id) => bareName(card(id).name) === bareName(nm))) return `${nm} has to be in the victory display.`
	// Fighting in the Fields: "The players cannot defeat this stage unless Aragorn is in play and The Witch-king is in the victory display."
	const both = /cannot defeat this stage unless (.+?) is in play and (.+?) is in the victory display/i.exec(t)
	if (both) {
		if (!Object.values(g.inst).some((i) => isCharacter(g, i.uid) && bareName(nameOf(g, i.uid)) === bareName(both[1]))) return `${both[1]} has to be in play.`
		if (!g.victory.some((id) => bareName(card(id).name) === bareName(both[2]))) return `${both[2]} has to be in the victory display.`
	}
	// Fighting in the Tower: "This stage cannot be defeated unless Topmost Chamber is in the victory display."
	const got = /This stage cannot be defeated unless ([^.]+?) is in the victory display/i.exec(t)
	if (got && !g.victory.some((id) => bareName(card(id).name) === bareName(got[1]))) return `${got[1]} has to be in the victory display.`
	// The Last Gasp: "This stage cannot be defeated unless Mount Doom is the active location." (once the travel there is done)
	const there = /This stage cannot be defeated unless ([^.]+?) is the active location/i.exec(t)
	if (there && (!actives(g).some((u) => bareName(nameOf(g, u)) === bareName(there[1])) || g.jobs.some((j) => j.title === `Travel: ${there[1]}`))) return `${there[1]} has to be the active location.`
	const m = /(?:cannot (?:defeat|advance past) this stage|this stage cannot be defeated) (?:while|if) ([^.]+?) (?:is|are) in play/i.exec(t)
	if (m) {
		const want = bareName(m[1])
		if (Object.values(g.inst).some((i) => bareName(nameOf(g, i.uid)) === want)) return `${m[1]} is in play.`
	}
	const v = /cannot defeat this stage unless (?:they have|there are) (\d+) victory points/i.exec(t)
	if (v) {
		const have = g.victory.reduce((s, id) => s + n(sideOf(id).vp), 0)
		if (have < Number(v[1])) return `You need ${v[1]} victory points (you have ${have}).`
	}
	if (/must (?:find and )?defeat .+? to win/i.test(t)) return 'This stage is won by defeating an enemy.'
	return null
}
function defeatStage(g: Game) {
	const q = g.inst[g.quest!]
	const d = sideDef(g, q.uid)
	const t = plain(d.text)
	log(g, `✔ Quest stage ${g.stage} (${d.name}) is defeated.`)
	if (/If this stage is defeated, the players lose the game/i.test(t)) return endGame(g, false, `${d.name} is complete.`)
	const after = collect(g, { k: 'stageDone', uid: q.uid })
	if (/(?:have|has) won the game|win the game|players win/i.test(t) && !/cannot defeat this stage unless/i.test(t) && /defeat this stage|this stage is defeated/i.test(t)) return endGame(g, true, `${d.name} is complete.`)
	if (!g.questDeck.length) return endGame(g, true, `${d.name} — the last stage — is complete.`)
	// "proceed to one of the 2 "A Chosen Path" stages, at random"
	const rnd = /proceed to one of the (?:\w+) "?(.+?)"? stages,? at random/i.exec(t)
	if (rnd) {
		const nm = rnd[1].toLowerCase()
		const opts = g.questDeck.map((id, k) => (card(id).name.toLowerCase() === nm ? k : -1)).filter((k) => k >= 0)
		if (opts.length) {
			const keep = opts[pick(opts.length, g.rng)]
			const id = g.questDeck[keep]
			g.questDeck = [id, ...g.questDeck.filter((x, k) => !opts.includes(k) && x)]
		}
	}
	g.questDiscard.push(q.id)
	removeInst(g, q.uid, 'gone')
	dropExtraStages(g)
	startQuestDeck(g, after)
}
/** The stages beside the main one leave too; who was waiting there comes back. */
function dropExtraStages(g: Game) {
	for (const x of extraStages(g)) {
		for (const a of attachments(g, x.uid)) {
			a.attachedTo = null
			const hero = isCharacterType(typeOf(g, a.uid))
			a.zone = hero ? 'play' : 'staging'
			a.ctl = hero ? g.first : null
		}
		g.questDiscard.push(x.id)
		removeInst(g, x.uid, 'gone')
	}
	g.current = null
}

// ───────────────────────────── phases ─────────────────────────────

const PHASE_NAME: Record<Phase, string> = {
	setup: 'Setup',
	resource: 'Resource phase',
	planning: 'Planning phase',
	quest: 'Quest phase',
	staging: 'Staging',
	travel: 'Travel phase',
	encounter: 'Encounter phase',
	combat: 'Combat phase',
	refresh: 'Refresh phase',
	over: 'Game over',
}
export const phaseName = (p: Phase) => PHASE_NAME[p]

function endPhaseMods(g: Game) {
	g.lasting = g.lasting?.filter((l) => l.until !== 'phase' && l.uids.some((u) => g.inst[u]))
	g.stagingBonus = 0
	delete g.battle
	g.stagingDamage = 0
	g.truce = undefined
	g.tracked = undefined
	g.together = undefined
	for (const i of Object.values(g.inst)) {
		i.mods = i.mods.filter((m) => m.until !== 'phase')
		delete i.icons
		if (i.used) for (const k of Object.keys(i.used)) if (k.endsWith(':phase')) delete i.used[k]
	}
}
function setPhase(g: Game, p: Phase) {
	if (g.ended) return
	// (committing → staging is still the quest phase: “until the end of the phase” lasts)
	if (!(g.phase === 'quest' && p === 'staging')) endPhaseMods(g)
	g.phase = p
	if (g.split && p !== 'staging') {
		// one staging area at a time from the quest phase to the end of combat
		g.split.solo = LOOPED.has(p)
		const order = turnOrder({ ...g, split: undefined })
		focus(g, order[0])
		g.split.todo = LOOPED.has(p) ? order.slice(1) : []
		if (g.split.solo) log(g, `${pname(g, order[0])}’s staging area.`)
	}
	if (p === 'encounter' || p === 'combat') g.freeEngage = p === 'encounter' && g.freeEngage
	if (p === 'resource') {
		g.archery = 0
		g.freeEngage = false
		g.round++
		for (const P of g.players) P.played = []
	}
	log(g, `— ${PHASE_NAME[p]} —`)
	for (const i of Object.values(g.inst)) if (i.zone === 'play' && i.exhausted && R.selfEff(g, i.uid, 'phaseReady')) i.exhausted = false
	if (p === 'resource') log(g, `Round ${g.round}.`)
	for (const P of g.players) P.passed = false
	if (p === 'planning') g.turn = g.first
	const evs: Ev[] = p === 'resource' ? [{ k: 'time', at: 'start', of: 'round' }] : []
	if (TIMED.has(p)) evs.push({ k: 'time', at: 'start', of: p as TimeOf })
	fireThen(g, evs, { k: 'body', phase: p })
}
const LOOPED = new Set<Phase>(['quest', 'travel', 'encounter', 'combat'])
/** This phase again for the next player's staging area, if one is left. */
function nextArea(g: Game): boolean {
	const s = g.split
	if (!s?.solo || !s.todo.length || g.ended) return false
	const p = s.todo.shift()!
	if (g.players[p].out) return nextArea(g)
	const phase = g.phase === 'staging' ? 'quest' : g.phase
	endPhaseMods(g)
	focus(g, p)
	g.phase = phase
	log(g, `${pname(g, p)}’s staging area.`)
	fireThen(g, [{ k: 'time', at: 'start', of: phase as TimeOf }], { k: 'body', phase })
	return true
}
const questSays = (g: Game, re: RegExp) => g.quest != null && !!g.inst[g.quest] && re.test(plain(sideDef(g, g.quest).text))
/** "Exhaust Smeagol to travel here.": a Travel cost that can't be paid keeps the players out. */
export function canPayTravel(g: Game, uid: number): boolean {
	// Shelob's Lair, Nightmare: "While X is in the staging area, players cannot travel to locations not named X."
	for (const i of Object.values(g.inst)) {
		const only = /While (.+?) is in the staging area, players cannot travel to locations not named (.+?)\.(?:$| )/i.exec(plain(sideDef(g, i.uid).text))
		if (only && bareName(nameOf(g, uid)) !== bareName(only[2]) && staging(g).some((x) => bareName(nameOf(g, x.uid)) === bareName(only[1]))) return false
	}
	// Topmost Chamber: "The players cannot travel here unless there is at least 18 progress on stage 2B."
	const far = /players cannot travel here unless there is at least (\d+) progress on stage (\d)B?/i.exec(plain(sideDef(g, uid).text))
	if (far && !(g.quest != null && g.stage === Number(far[2]) && g.inst[g.quest].progress >= Number(far[1]))) return false
	const tr = R.abilitiesOf(g, uid).find((a) => a.kind === 'travel')
	// Winding Stairs
	// Old Water-course
	if (tr && /^Each player must exhaust a hero he controls to travel here/i.test(tr.body)) return active(g).every((p) => heroes(g, p).some((i) => !i.exhausted))
	if (tr && /^Each player exhausts a character he controls to travel here/i.test(tr.body)) return active(g).every((p) => characters(g, p).some((i) => !i.exhausted))
	const on = tr && /^Place \d+ resources? on (.+?) to travel here/i.exec(tr.body)
	if (on) return Object.values(g.inst).some((i) => bareName(nameOf(g, i.uid)) === bareName(on[1]))
	// The Stone of Erech
	const back = tr && /^Remove (\d+) progress from stage (\d)B? to travel here/i.exec(tr.body)
	if (back) return g.quest != null && g.stage === Number(back[2]) && g.inst[g.quest].progress >= Number(back[1])
	// Smeagol's Secret Way
	if (tr && /^Either exhaust Smeagol, or discard 1 random card from each player's hand/i.test(tr.body)) return characters(g, g.first).some((i) => nameOf(g, i.uid) === 'Smeagol' && !i.exhausted) || active(g).every((p) => g.players[p].hand.length)
	// Southward Road, Shadowy Thicket; Foothills of Ephel Dúath
	if (tr && /^The first player reveals the top facedown card under/i.test(tr.body)) return !!g.piles[CROSSROADS]?.length
	if (tr && /^The first player engages an enemy in the staging area to travel here/i.test(tr.body)) return staging(g).some((i) => isEnemy(g, i.uid) && canEngage(g, i.uid))
	// Grond
	const foe = tr && /^(.+?) makes an immediate attack against each player, in turn order/i.exec(tr.body)
	if (foe) return Object.values(g.inst).some((i) => isEnemy(g, i.uid) && bareName(nameOf(g, i.uid)) === bareName(foe[1]))
	if (!tr || !/^(?:Exhaust|Spend) .+ to travel here\.?$/i.test(tr.body)) return true
	return canPay(g, effJob(g, '', tr.body.replace(/\s*to travel here\.?$/i, '.'), uid, g.first, {}).steps, uid, g.first)
}
const mustEngageToTravel = (g: Game, uid: number) => /must engage an enemy in any staging area to travel here/i.test(plain(sideDef(g, uid).text))
/** Enemies in every staging area. */
const enemiesAnywhere = (g: Game) => Object.values(g.inst).filter((i) => (i.zone === 'staging' || (i.zone === 'away' && i.was === 'staging')) && isEnemyType(typeOf(g, i.uid)))
const TIMED = new Set<Phase>(['resource', 'planning', 'quest', 'staging', 'travel', 'encounter', 'combat', 'refresh'])
/** Leaves the current phase: "at the end of" effects, then the next phase. */
function nextPhase(g: Game, to: Phase) {
	const evs: Ev[] = []
	const now = g.phase
	for (const i of Object.values(g.inst)) if (i.blankTill === now) delete i.blankTill
	// shadow cards that were never resolved go at the end of the combat phase (Nightmare: Shelob keeps hers)
	if (now === 'combat')
		for (const i of Object.values(g.inst)) {
			if (!i.shadows.length || i.zone === 'away') continue
			if (Object.values(g.inst).some((x) => bareName(/Do not discard unresolved shadow cards from (.+?) at the end of the combat phase/i.exec(plain(sideDef(g, x.uid).text))?.[1] ?? '') === bareName(nameOf(g, i.uid)))) i.held = true
			else {
				g.encDiscard.push(...i.shadows)
				i.shadows = []
				delete i.held
			}
		}
	if (now === 'staging') evs.push({ k: 'time', at: 'end', of: 'quest' })
	else if (TIMED.has(now) && now !== 'quest') evs.push({ k: 'time', at: 'end', of: now as TimeOf })
	if (now === 'refresh') evs.push({ k: 'time', at: 'end', of: 'round' })
	const ending = now === 'staging' ? 'quest' : now
	if (ending === 'quest') {
		// "When this stage is complete, do not advance to stage 4 until the end of the quest phase."
		g.phase = 'travel'
		settle(g)
		g.phase = now
	}
	// (committing → staging is still the quest phase)
	const due = to === 'staging' ? [] : (g.delayed ?? []).filter((d) => d.at === ending)
	if (due.length) {
		g.delayed = g.delayed!.filter((d) => d.at !== ending)
		g.jobs.unshift(...due.map((d) => d.job), ...evs.flatMap((ev) => collect(g, ev)), sys({ k: 'phase', to, done: true }))
		return
	}
	fireThen(g, evs, { k: 'phase', to, done: true })
}
/** "Forced: When faced with the option to travel, if X, the players must travel to this location if able." */
function forcedTravel(g: Game): number | null {
	for (const i of staging(g)) {
		const m = /When faced with the option to travel, if (.+?),? the players must travel to (.+?),? if able/i.exec(plain(sideDef(g, i.uid).text))
		if (!m || bareName(m[2]) !== bareName(nameOf(g, i.uid))) continue
		const c = condition(m[1].replace(new RegExp(`\\b${nameOf(g, i.uid)}\\b`, 'g'), '~'))
		if (c && R.holds(g, i.uid, { cond: c })) return i.uid
	}
	return null
}
const canEngage = (g: Game, uid: number) => !R.forbidden(g, 'engage', uid) && !R.forbidden(g, 'leaveStaging', uid)
function phaseBody(g: Game, p: Phase) {
	switch (p) {
		case 'resource':
			for (const q of active(g)) {
				for (const h of heroes(g, q)) if (!h.ko && !questSays(g, /^Players cannot draw cards or gain resources\./i)) h.res += 1 + R.extraRes(g, h.uid)
				draw(g, q, 1 + R.extra(g, 'draw', q), 'draws', true)
			}
			g.jobs.push(sys({ k: 'phase', to: 'planning' }))
			return
		case 'planning':
			return
		case 'quest':
			g.turn = g.first
			g.current = null
			// Drums in the Deep: "If there are no enemies in the staging area at the beginning of the quest phase, the first player reveals an additional encounter card during the staging step."
			g.moreReveals = g.quest != null && g.inst[g.quest] && /If there are no enemies in the staging area at the beginning of the quest phase, the first player reveals an additional encounter card during the staging step/i.test(plain(sideDef(g, g.quest).text)) && !staging(g).some((i) => isEnemy(g, i.uid)) ? 1 : 0
			// "Skip the Quest phase."
			if (g.skipQuest === g.round || g.quest != null && g.inst[g.quest] && /Skip the Quest phase/i.test(plain(sideDef(g, g.quest).text))) {
				log(g, 'The quest phase is skipped.')
				g.jobs.push(sys({ k: 'phase', to: 'travel' }))
				return
			}
			if (staging(g).some((i) => isSideQuest(g, i.uid) || (isExtraStage(g, i.uid) && !riddleStage(g, i.uid))) && g.quest != null) {
				g.jobs.unshift({ title: 'Current quest', steps: [{ s: 'currentQuest' }], i: 0, src: null, player: g.first, that: [], picks: {} }, sys({ k: 'askCommit' }))
				return
			}
			sysJob(g, { k: 'askCommit' })
			return
		case 'staging': {
			g.revealed = 0
			// Rouse the Ents
			if (questSays(g, /Do not commit characters to the quest or reveal encounter cards during the quest phase/i)) {
				g.jobs.push(sys({ k: 'questResolve' }))
				return
			}
			for (const q of toReveal(g)) g.jobs.push(sys({ k: 'reveal', player: q }, q))
			g.jobs.push(sys({ k: 'questResolve' }))
			return
		}
		case 'travel': {
			const locs = active(g).some((p) => R.barred(g, 'travelAny', p)) ? [] : staging(g).filter((i) => typeOf(g, i.uid) === 'Location' && (!mustEngageToTravel(g, i.uid) || enemiesAnywhere(g).length > 0) && canPayTravel(g, i.uid) && !R.forbidden(g, 'travel', i.uid) && !R.forbidden(g, 'leaveStaging', i.uid) && !(stacked(g) && /While at least 1 card is stacked underneath, .+? cannot leave the staging area/i.test(sideDef(g, i.uid).text ?? '')))
			const must = forcedTravel(g)
			if (g.noTravel === g.round) {
				log(g, 'The travel phase is skipped.')
				g.jobs.push(sys({ k: 'phase', to: 'encounter' }))
				return
			}
			if ((g.active == null || (twoActive(g) && g.active2 == null)) && locs.length) g.queue.push({ kind: 'travel', options: must != null && locs.some((i) => i.uid === must) ? [must] : locs.map((i) => i.uid) })
			else g.jobs.push(sys({ k: 'phase', to: 'encounter' }))
			return
		}
		case 'encounter': {
			// The Great River: "Skip the encounter phase."
			if (questSays(g, /Skip the encounter phase/i) || actives(g).some((u) => /While .+? is the active location, skip both the encounter phase and combat phase/i.test(plain(sideDef(g, u).text)))) {
				log(g, 'The encounter phase is skipped.')
				g.jobs.push(sys({ k: 'phase', to: 'combat' }))
				return
			}
			const order = active(g)
			const fi = order.indexOf(g.first)
			for (let k = 0; k < order.length; k++) {
				const q = order[(fi + k) % order.length]
				const en = R.barred(g, 'optEngageAny', q) ? [] : staging(g).filter((i) => isEnemyType(typeOf(g, i.uid)) && !R.forbidden(g, 'optEngage', i.uid) && canEngage(g, i.uid))
				// Southward Road: "each player may optionally engage an additional enemy during the encounter phase"
				const twice = actives(g).some((u) => /each player may optionally engage an additional enemy during the encounter phase/i.test(plain(sideDef(g, u).text)))
				// Halbarad: "You may optionally engage 1 additional enemy during the encounter phase."
				const own = heroes(g, q).filter((h) => !R.isBlank(g, h) && /You may optionally engage 1 additional enemy during the encounter phase/i.test(plain(sideDef(g, h.uid).text))).length
				for (let t = Math.min((twice ? 2 : 1) + own, en.length); t > 0; t--) g.queue.push({ kind: 'optEngage', player: q, options: en.map((i) => i.uid) })
			}
			g.jobs.push(sys({ k: 'engageChecks' }))
			return
		}
		case 'combat':
			if (questSays(g, /Skip the (?:quest phase and )?combat phase/i) || actives(g).some((u) => /While .+? is the active location, (?:it gains: "?)?skip (?:the|both the encounter phase and) combat phase/i.test(plain(sideDef(g, u).text)))) {
				log(g, 'The combat phase is skipped.')
				g.jobs.push(sys({ k: 'phase', to: 'refresh' }))
				return
			}
			g.jobs.push(sys({ k: 'combat' }))
			return
		case 'refresh':
			g.jobs.push(sys({ k: 'refresh' }))
			return
	}
}
/** Who reveals the encounter cards of the staging step, in order. */
function toReveal(g: Game): number[] {
	// Rouse the Ents
	if (questSays(g, /Do not commit characters to the quest or reveal encounter cards during the quest phase/i)) return []
	const order = active(g)
	const fi = order.indexOf(g.first)
	const who: number[] = []
	for (let k = 0; k < order.length; k++) {
		const q = order[(fi + k) % order.length]
		// The Battle of the Morannon: "the first player … reveals 1 encounter card for each resource on The Black Gate"
		const times = q === g.first && questSays(g, /the first player does not reveal an encounter card as normal\. Instead, he reveals 1 encounter card for each resource on The Black Gate/i) ? blackGate(g) : 1
		for (let t = 0; t < times; t++) who.push(q)
	}
	const lead = order.includes(g.first) ? g.first : order[0]
	for (let k = R.extra(g, 'reveal', lead) + (g.moreReveals ?? 0); k > 0; k--) who.push(lead)
	// "During the quest phase, reveal 1 additional encounter card for each player in the game."
	if (questSays(g, /reveal 1 additional encounter card for each player in the game/i)) for (let k = 0; k < alive(g).length; k++) who.push(lead)
	if (g.fewer?.round === g.round) who.splice(0, g.fewer.n)
	// Gildor's Counsel: never the last one
	if (g.counsel?.at === phaseKey(g)) who.splice(0, Math.min(g.counsel.n, who.length - 1))
	return who
}
/** Players in turn order starting with the first player. */
export const turnOrder = (g: Game) => {
	const a = active(g)
	const fi = Math.max(0, a.indexOf(g.first))
	return a.map((_, k) => a[(fi + k) % a.length])
}

/** Events tied to one side of the staging step: nothing else stops there, so they are offered. */
const stagingOffers = (g: Game, name: string, title: string): Job[] =>
	active(g).flatMap((q): Job[] => {
		const at = g.players[q].hand.findIndex((id) => card(id).name === name)
		if (at < 0 || cantPlay(g, q, at)) return []
		return [{ title, steps: [{ s: 'offer', ids: [g.players[q].hand[at]], that: [] }], i: 0, src: null, player: q, that: [], picks: {} }]
	})
function sysJob(g: Game, k: SysJob) {
	switch (k.k) {
		case 'phase':
			if (g.phase === 'setup') setPhase(g, k.to)
			else if (!k.done) nextPhase(g, k.to)
			else if (k.to === 'staging' || !nextArea(g)) setPhase(g, k.to)
			return
		case 'askCommit': {
			const offers = k.offered ? [] : stagingOffers(g, 'Battle-Fury', 'Before committing: play an event?')
			if (offers.length) return void g.jobs.unshift(...offers, sys({ k: 'askCommit', offered: true }))
			g.queue.push(...active(g).map((q, k, a) => ({ kind: 'commit', player: a[(a.indexOf(g.first) + k) % a.length] }) as Prompt))
			return
		}
		case 'body':
			phaseBody(g, k.phase)
			return
		case 'time':
			for (const i of Object.values(g.inst)) {
				if (!i.res || !['quest', 'staging', 'active', 'engaged'].includes(i.zone) || !hasKw(g, i.uid, 'Time')) continue
				i.res -= 1
				log(g, `⏳ ${nameOf(g, i.uid)}: ${i.res} time counter${i.res === 1 ? '' : 's'} left.`)
				fire(g, { k: 'timeTick', uid: i.uid })
				if (!i.res) fire(g, { k: 'timeUp', uid: i.uid })
			}
			return
		case 'mire':
			for (const i of staging(g)) if (isLocation(g, i.uid) && kwNum(g, i.uid, 'Mire')) i.res += 1
			return
		case 'reveal':
			reveal(g, k.player, k.engage)
			return
		case 'attacksOver': {
			g.attacksOver = phaseKey(g)
			const offers = stagingOffers(g, 'Helm! Helm!', 'Enemy attacks are over: play an event?')
			if (offers.length) g.jobs.unshift(...offers)
			return
		}
		case 'questResolve': {
			if (!k.done && !k.offered) {
				const offers = ['Charge into Battle', 'Elwing’s Flight', "Elwing's Flight", 'Late Adventurer', 'Ride Them Down', 'Familiar Lands'].flatMap((name) => stagingOffers(g, name, 'Staging is over: play an event?'))
				if (offers.length) return void g.jobs.unshift(...offers, sys({ k: 'questResolve', offered: true }))
			}
			if (!k.done) return fireThen(g, [{ k: 'time', at: 'end', of: 'staging' }], { k: 'questResolve', done: true })
			const { will, threat } = questTotals(g)
			const result = will - threat
			if (result > 0 && !k.mapped && !isDefense(g)) {
				const maps = almanacs(g)
				const left = result - actives(g).filter((u) => !R.forbidden(g, 'progress', u)).reduce((t, u) => t + Math.max(0, (questPoints(g, u) ?? 0) - g.inst[u].progress), 0)
				if (maps.length && left > 0) return void g.jobs.unshift({ title: "Explorer's Almanac", steps: [{ s: 'ally', do: 'almanac' }], i: 0, src: null, player: g.first, that: maps, picks: { left: [left] } }, sys({ k: 'questResolve', done: true, mapped: true }))
			}
			g.lastQuest = { will, threat, result }
			log(g, `Quest: ${will} ${STAT_LABEL[questStat(g)]} vs ${threat} [threat].`)
			const after: Job[] = []
			// Bilbo (Mount Gundabad): "If the players quest successfully, deal 1 damage to that enemy"
			if (result > 0) after.push(...(g.delayed ?? []).filter((d) => d.at === 'questOk').map((d) => d.job))
			g.delayed = g.delayed?.filter((d) => d.at !== 'questOk')
			if (result !== 0) {
				after.push(...collect(g, { k: result > 0 ? 'questOk' : 'questFail' }))
				for (const i of Object.values(g.inst)) if (i.committed && isCharacter(g, i.uid)) after.push(...collect(g, { k: 'quested', uid: i.uid, ok: result > 0 }))
			}
			const defense = isDefense(g)
			if (defense) {
				// Defense: the encounter deck is the one that makes progress; nobody's threat goes up
				if (result < 0) {
					log(g, `✖ The players quest unsuccessfully: the enemy makes ${-result} progress.`)
					g.lastQuest.enemy = onQuest(g, -result, true)
				} else log(g, `✔ The defense holds${result ? ': the players quest successfully' : ''}. No progress is made.`)
			} else if (result > 0) {
				onQuest(g, result, true)
				delete g.almanac
				log(g, '✔ The players quest successfully.')
			} else if (result < 0) {
				log(g, '✖ The players quest unsuccessfully.')
				const city = isAssault(g) ? minasTirith(g) : undefined
				if (city) dealDamage(g, city.uid, -result, 'Assault')
				else if (!isAssault(g) && g.calm === g.round) log(g, 'Nobody raises their threat.')
				else if (!isAssault(g)) {
					// Ever Onward is played before the threat goes up
					if (active(g).some((q) => g.players[q].hand.some((x) => /That player does not raise his threat/i.test(card(x).text ?? '')))) after.push(sys({ k: 'failThreat', n: -result }))
					else for (const q of active(g)) raiseThreat(g, q, -result, 'failed quest')
				}
			} else log(g, 'No progress and no threat.')
			after.push(...collect(g, { k: 'questDone' }))
			for (const i of Object.values(g.inst)) i.committed = false
			g.jobs.push(...after, sys({ k: 'phase', to: 'travel' }))
			return
		}
		case 'failThreat':
			for (const q of active(g)) if (!g.spared?.includes(q)) raiseThreat(g, q, k.n, 'failed quest')
			delete g.spared
			return
		case 'engageChecks': {
			const offers = k.offered || !staging(g).some((i) => isEnemy(g, i.uid)) ? [] : stagingOffers(g, 'Advance Warning', 'Before engagement checks: play an event?')
			if (offers.length) return void g.jobs.unshift(...offers, sys({ k: 'engageChecks', offered: true }))
			for (const i of staging(g)) if (isEnemy(g, i.uid) && R.selfEff(g, i.uid, 'engageFirst') && canEngage(g, i.uid)) engage(g, i.uid, g.first)
			let guard = 0
			for (;;) {
				let any = false
				for (const q of turnOrder(g)) {
					const en = staging(g)
						.filter((i) => isEnemyType(typeOf(g, i.uid)) && stat(g, i.uid, 'threat') >= 0)
						.filter((i) => ['number', 'string'].includes(typeof sideDef(g, i.uid).eng) && sideDef(g, i.uid).eng !== '-' && stat(g, i.uid, 'eng') <= g.players[q].threat && canEngage(g, i.uid) && i.unchecked?.[q] !== g.round && !unwary(g, i.uid) && !R.forbidden(g, 'check', i.uid))
						.sort((a, b) => stat(g, b.uid, 'eng') - stat(g, a.uid, 'eng'))
					if (en.length) {
						engage(g, en[0].uid, q)
						any = true
					}
				}
				if (!any || guard++ > 50) break
			}
			g.jobs.push(sys({ k: 'phase', to: 'combat' }))
			return
		}
		case 'combat': {
			// deal shadow cards, then archery, then enemy attacks player by player
			const dealt = new Set<number>()
			for (const q of turnOrder(g))
				for (const e of engaged(g, q).sort((a, b) => stat(g, b.uid, 'eng') - stat(g, a.uid, 'eng'))) {
					// one engaged with every player gets a new card for each later attack
					if (!dealt.has(e.uid)) dealShadow(g, e.uid)
					dealt.add(e.uid)
				}
			let arch = g.archery ?? 0
			for (const i of [...staging(g), ...Object.values(g.inst).filter((x) => x.zone === 'engaged' && active(g).includes(x.ctl!))]) arch += kwNum(g, i.uid, 'Archery')
			// The Hornburg
			if (actives(g).some((u) => /While .+? is the active location, reduce the archery total by 1 for each player in the game/i.test(plain(sideDef(g, u).text)))) arch -= alive(g).length
			if (arch > 0) {
				log(g, `🏹 Archery ${arch}.`)
				const opts = Object.values(g.inst)
					.filter((i) => isCharacter(g, i.uid) && active(g).includes(i.ctl!))
					.map((i) => i.uid)
				// Plain of Isengard: "While … in the staging area, archery damage must be assigned to allies, if able."
				const plainOf = staging(g).some((i) => /archery damage must be assigned to allies, if able/i.test(plain(sideDef(g, i.uid).text)))
				const allies = plainOf ? opts.filter((u) => /Ally/.test(typeOf(g, u))) : []
				if (opts.length) g.queue.push({ kind: 'assign', player: g.first, n: arch, title: `Archery: assign ${arch} damage among characters${allies.length ? ' (allies first)' : ''}`, options: opts, ...(allies.length ? { first: allies } : {}) })
			}
			const jobs: Job[] = []
			// (the attacks follow at once)
			jobs.push(...stagingOffers(g, 'In the Shadows', 'Before the attacks: play an event?'))
			const early = g.oath?.round === g.round ? turnOrder(g).filter((q) => g.oath!.players.includes(q)) : []
			for (const q of early) jobs.push(sys({ k: 'playerAttacks', player: q }, q))
			for (const q of turnOrder(g)) for (const e of engaged(g, q).sort((a, b) => stat(g, b.uid, 'eng') - stat(g, a.uid, 'eng'))) jobs.push(sys({ k: 'enemyAttack', enemy: e.uid, player: q }, q))
			jobs.push(sys({ k: 'attacksOver' }))
			for (const q of turnOrder(g)) if (!early.includes(q)) jobs.push(sys({ k: 'playerAttacks', player: q }, q))
			jobs.push(sys({ k: 'phase', to: 'refresh' }))
			g.jobs.push(...jobs)
			return
		}
		case 'enemyAttack': {
			const e = g.inst[k.enemy]
			if (!e || !isEnemy(g, k.enemy) || g.players[k.player]?.out) return
			if (R.forbidden(g, 'attack', k.enemy)) {
				log(g, `${nameOf(g, k.enemy)} can't attack.`)
				return
			}
			if (e.ctl != null && e.ctl !== k.player && e.zone === 'engaged' && !k.any) return
			// Gaffer Gamgee
			if (g.kept?.some((x) => x.round === g.round && x.player === k.player && x.enemy === k.enemy)) {
				log(g, `${nameOf(g, k.enemy)} can't attack ${pname(g, k.player)} this round.`)
				return
			}
			// Feint, Thicket of Spears
			if (g.truce?.some((t) => t.player === k.player && (t.enemy === k.enemy || (t.enemy == null && facing(g, k.enemy, k.player) && !immuneTo(g, k.enemy, { srcId: t.src } as Job))))) {
				log(g, `${nameOf(g, k.enemy)} can't attack ${pname(g, k.player)} this phase.`)
				return
			}
			g.combat = { player: k.player, enemies: [], stage: 'enemy' }
			tally(g, 'attack')
			endAttack(g)
			// (a card an effect has put there doesn't count: Gollum's Rage)
			if (!k.noShadow && (!e.shadows.length || e.held) && (e.zone !== 'engaged' || g.phase !== 'combat' || (e.used?.['attacked:phase'] ?? false))) dealShadow(g, k.enemy)
			delete e.held
			delete g.hold
			e.used = { ...(e.used ?? {}), 'attacked:phase': true }
			return fireThen(g, [{ k: 'attacks', uid: k.enemy, after: false, player: k.player }], { k: 'askDefend', enemy: k.enemy, player: k.player })
		}
		case 'askDefend': {
			if (!isEnemy(g, k.enemy) || g.players[k.player]?.out) return
			let opts = defenders(g, k.player, k.enemy)
			// Ravenous Warg: "the defending player must declare the character he controls with the most damage as the defender. (Even if exhausted.)"
			const most = mustDefend(g, k.enemy, k.player)
			if (most != null) opts = [most]
			const anchor = most == null ? (k.chosen ?? []).filter((u) => g.inst[u]) : []
			if (anchor.length) {
				g.queue.push({ kind: 'defend', player: k.player, enemy: k.enemy, options: anchor, many: true, all: true })
				return
			}
			if (most == null && k.hold) {
				g.queue.push({ kind: 'defend', player: k.player, enemy: k.enemy, options: opts, many: true, max: 3 })
				return
			}
			g.queue.push({ kind: 'defend', player: k.player, enemy: k.enemy, options: opts, ...(most == null && g.together?.includes(k.player) ? { many: true } : {}) })
			return
		}
		case 'attackDamage': {
			const e = g.inst[k.enemy]
			if (!e) return
			g.resolvedAt = phaseKey(g)
			// Stand Together: whoever is still there adds up; the first of them counts as "the defending character"
			const all = k.defender == null ? [] : [k.defender, ...(k.more ?? [])].filter((u) => g.inst[u])
			if (k.more?.length && all.length) k.defender = all[0]
			g.fight = { attackers: [k.enemy], defender: k.defender }
			const wall = () => {
				const sum = all.reduce((t, u) => ((g.fight!.defender = u), t + stat(g, u, 'def')), 0)
				g.fight!.defender = k.defender
				return sum
			}
			const base = { ...g.tally }
			const before = Object.fromEntries(all.map((u) => [u, g.inst[u].damage]))
			g.struck = []
			const atk = stat(g, k.enemy, 'atk')
			// "During the 'determine combat damage' step of an attack made by an enemy with Phantom, if any damage would be dealt by the attack,
			// it is cancelled and the defending player raises his threat by an equal amount instead."
			const eyes = /deals any amount of damage, cancel the damage and raise the defending player's threat by X instead/i.test(plain(sideDef(g, k.enemy).text)) // The Two Watchers
			// Small Target: the attack goes to another enemy instead
			const aim = e.aim != null && g.inst[e.aim] && isEnemy(g, e.aim) && (g.inst[e.aim].zone === 'engaged' || g.inst[e.aim].zone === 'staging') ? e.aim : null
			delete e.aim
			if (aim != null && !e.harmless) {
				const dmg = Math.max(0, atk - stat(g, aim, 'def'))
				log(g, `${nameOf(g, k.enemy)} attacks ${nameOf(g, aim)}: ${atk} [attack] vs ${stat(g, aim, 'def')} [defense].`)
				dealDamage(g, aim, dmg, 'attack', [k.enemy])
				checkDeaths(g, [k.enemy])
			} else if (e.harmless) log(g, `${nameOf(g, k.enemy)} attacks ${pname(g, k.player)}: this attack deals no damage.`)
			else if (((hasKw(g, k.enemy, 'Phantom') && !e.solid) || eyes) && (k.defender == null || g.inst[k.defender])) {
				const dmg = k.defender == null ? atk : R.forbidden(g, 'damage', k.defender) ? 0 : Math.max(0, atk - wall() - kwNum(g, k.defender, 'Toughness'))
				log(g, `👻 ${nameOf(g, k.enemy)} attacks ${pname(g, k.player)}${k.defender == null ? ', undefended' : `, ${nameOf(g, k.defender)} defends`}: ${dmg} damage becomes threat${eyes ? '' : ' (Phantom)'}.`)
				if (dmg) raiseThreat(g, k.player, dmg, eyes ? nameOf(g, k.enemy) : 'Phantom')
				if (g.ended) return
			} else if (k.defender != null && g.inst[k.defender]) {
				const def = wall()
				const dmg = Math.max(0, atk - def)
				log(g, `${nameOf(g, k.enemy)} attacks ${all.map((u) => nameOf(g, u)).join(' + ')}: ${atk} [attack] vs ${def} [defense].`)
				// all of it goes to one of the defenders
				if (all.length > 1 && dmg) g.queue.push({ kind: 'undefended', player: k.player, enemy: k.enemy, dmg, options: all, among: true })
				else {
					dealDamage(g, k.defender, dmg, 'attack', [k.enemy])
					trample(g, k.enemy, k.defender)
				}
				checkDeaths(g, [k.enemy])
			} else if (k.defender == null) {
				// Barliman Butterbur may take it for the heroes
				let hs = [...heroes(g, k.player), ...characters(g, k.player).filter((c) => !isHero(g, c.uid) && !R.isBlank(g, c) && R.selfEff(g, c.uid, 'soak'))].map((h) => h.uid)
				// "Damage from undefended attacks made by Gollum must be placed on Bilbo Baggins."
				for (const i of Object.values(g.inst)) {
					const m = (i.zone !== 'quest' || i.side === 'B') && /Damage from undefended attacks made by (.+?) must be placed on (.+?)\./i.exec(plain(sideDef(g, i.uid).text))
					if (!m || bareName(m[1]) !== bareName(nameOf(g, k.enemy))) continue
					const to = Object.values(g.inst).filter((x) => isCharacter(g, x.uid) && bareName(nameOf(g, x.uid)) === bareName(m[2])).map((x) => x.uid)
					if (to.length) hs = to
				}
				// Regiments of Crows: "Undefended damage from this attack must be assigned to the active location."
				// Mordor Orc: "While Minas Tirith is in play, undefended damage dealt by Mordor Orc must be assigned to Minas Tirith."
				const city = /undefended damage dealt by .+? must be assigned to Minas Tirith/i.test(plain(sideDef(g, k.enemy).text)) ? minasTirith(g) : undefined
				if (city) dealDamage(g, city.uid, atk, `undefended attack by ${nameOf(g, k.enemy)}`, [k.enemy], true)
				else if (g.toActive === k.enemy && g.active != null) g.jobs.unshift({ title: 'Undefended attack', steps: [{ s: 'damage', to: { r: 'active' }, n: atk }], i: 0, src: k.enemy, player: k.player, that: [], picks: {} })
				else if (hs.length) g.queue.push({ kind: 'undefended', player: k.player, enemy: k.enemy, dmg: atk, options: hs })
			}
			g.fight = undefined
			g.toActive = undefined
			for (const i of Object.values(g.inst)) i.mods = i.mods.filter((m) => m.until !== 'attack')
			// (several defenders and damage still to be placed: who takes it isn't known yet)
			const held = g.hold === k.enemy && all.length ? [{ title: 'Hold the Line', steps: [{ s: 'holdReady', before }], i: 0, src: null, player: k.player, that: [...all], picks: {} } as Job] : []
			if (g.hold === k.enemy) delete g.hold
			const stood = g.queue.some((q) => q.kind === 'undefended' && q.among) ? [] : all.filter((u) => g.inst[u] && !g.struck!.includes(u))
			delete e.solid
			delete e.harmless
			for (const s of e.shadows) g.encDiscard.push(s)
			e.shadows = []
			// (undefended damage on a location comes before what follows the attack)
			g.jobs.splice(g.jobs[0]?.title === 'Undefended attack' ? 1 : 0, 0, ...all.filter((u) => g.inst[u]).flatMap((u) => collect(g, { k: 'stood', uid: u, player: k.player, foe: k.enemy })), ...stood.flatMap((u) => collect(g, { k: 'defended', uid: u, player: k.player, foe: k.enemy })), ...collect(g, { k: 'attacks', uid: k.enemy, after: true, player: k.player, ...(all.length ? { defenders: all } : {}) }), ...held)
			if (g.later?.length) g.jobs.unshift(sys({ k: 'afterAttack', enemy: k.enemy, base }, k.player))
			return
		}
		case 'shadowWas': {
			if (g.inst[k.enemy]) g.shadowWas = stat(g, k.enemy, 'atk')
			return
		}
		case 'shadowRaised': {
			if (g.inst[k.enemy] && g.shadowWas !== undefined && stat(g, k.enemy, 'atk') > g.shadowWas) fire(g, { k: 'atkRaised', uid: k.enemy, player: k.player, defender: k.defender })
			delete g.shadowWas
			return
		}
		case 'afterAttack': {
			const did = (t: Tally) => (g.tally?.[t] ?? 0) > (k.base[t] ?? 0)
			const mine = (g.later ?? []).filter((l) => l.enemy === k.enemy)
			g.later = g.later?.filter((l) => l.enemy !== k.enemy)
			g.jobs.unshift(...mine.filter((l) => !l.kill || (l.kill === 'nodamage' ? !did('damage') : did(l.kill === 'damage' ? 'damage' : l.kill === 'ally' ? 'killAlly' : l.kill === 'hero' ? 'killHero' : 'kill'))).map((l) => l.job))
			return
		}
		case 'playerAttacks': {
			if (g.players[k.player]?.out) return
			if (g.noAttacks === g.round) {
				log(g, `${pname(g, k.player)} cannot declare attacks this round.`)
				return
			}
			g.combat = { player: k.player, enemies: [], stage: 'player' }
			const opts = attackable(g, k.player)
			if (opts.length && characters(g, k.player).some((c) => !c.exhausted)) g.queue.push({ kind: 'attack', player: k.player, options: opts })
			return
		}
		case 'playerHit': {
			if (!isEnemy(g, k.enemy)) return
			g.resolvedAt = phaseKey(g)
			const who = k.attackers.filter((u) => isCharacter(g, u))
			g.fight = { attackers: who, defender: k.enemy }
			const atk = attackTotal(g, who, k.enemy) + (k.bonus ?? 0)
			// Mirkwood Runner: alone, it goes past the defense
			const past = who.length === 1 && alonePast(g, who[0], k.enemy)
			// Bard the Bowman: a ranged attack (on an enemy engaged with another player) takes 2 off its defense for the phase
			const foe = g.inst[k.enemy]
			if (foe.zone === 'engaged' && foe.ctl !== k.player)
				for (const u of who) {
					const m = /makes a ranged attack, the enemy .+? attacks gets -(\d+) \[defense\] until the end of the phase/i.exec(plain(sideDef(g, u).text))
					if (m && !R.isBlank(g, g.inst[u])) foe.mods.push({ stat: 'def', n: -Number(m[1]), until: 'phase' })
				}
			const def = past ? 0 : Math.max(0, stat(g, k.enemy, 'def') - (k.defLess ?? 0))
			log(g, `${who.map((u) => nameOf(g, u)).join(' + ')} attack ${nameOf(g, k.enemy)}: ${atk} [attack] vs ${def} [defense].`)
			const after = who.flatMap((u) => collect(g, { k: 'attacks', uid: u, after: true, player: k.player, foe: k.enemy }))
			const excess = who.length === 1 ? Math.max(0, atk - def - Math.max(0, stat(g, k.enemy, 'hp') - g.inst[k.enemy].damage)) : 0
			dealDamage(g, k.enemy, Math.max(0, atk - def), 'attack', who)
			g.fight = undefined
			for (const u of who) if (g.inst[u]) g.inst[u].mods = g.inst[u].mods.filter((m) => m.until !== 'attack' && !m.next)
			checkDeaths(g, who)
			if (g.players[k.player].knife === phaseKey(g) && g.inst[k.enemy]?.zone !== 'engaged' && g.inst[k.enemy]?.zone !== 'staging') draw(g, k.player, 1, 'draws (Knife-work)')
			// "If this attack destroys an enemy, …", "After this attack resolves, …" (Guthwinë, Haradrim Spear)
			const mine = (g.later ?? []).filter((l) => l.enemy === k.enemy)
			if (mine.length) {
				g.later = g.later!.filter((l) => l.enemy !== k.enemy)
				const e = g.inst[k.enemy]
				const died = !e || (e.zone !== 'engaged' && e.zone !== 'staging') || e.damage >= stat(g, k.enemy, 'hp')
				after.push(...mine.filter((l) => !l.kill || (l.kill === 'enemy' ? died : l.kill === 'nodamage' ? atk <= def : l.kill === 'damage' && atk > def)).map((l) => l.job))
			}
			if (excess && g.inst[who[0]]) after.push(...collect(g, { k: 'alone', uid: who[0], excess, player: k.player }))
			g.jobs.unshift(...after)
			for (const u of who) if (g.inst[u]?.spent) removeInst(g, u, 'discard')
			return
		}
		case 'refresh': {
			g.combat = undefined
			for (const i of Object.values(g.inst)) {
				if (i.zone === 'play' || i.zone === 'attached') {
					const att = attachments(g, i.uid).some((a) => /does not ready during the refresh phase/i.test(plain(card(a.id).text))) || R.forbidden(g, 'refresh', i.uid) || R.forbidden(g, 'ready', i.uid)
					if (att && i.exhausted) {
						log(g, `${nameOf(g, i.uid)} doesn't ready.`)
						continue
					}
					if (i.exhausted) {
						i.exhausted = false
						fire(g, { k: 'ready', uid: i.uid })
					}
				}
				i.mods = i.mods.filter((m) => m.until === 'game')
				i.gains = undefined
				if (i.used) for (const key of Object.keys(i.used)) if (!key.endsWith(':game')) delete i.used[key]
			}
			g.lasting = g.lasting?.filter((l) => l.until === 'game')
			// The Tower of Barad-dur: "Players do not raise their threat at the end of the refresh phase."
			if (!Object.values(g.inst).some((i) => i.zone === 'staging' && /Players do not raise their threat at the end of the refresh phase/i.test(plain(sideDef(g, i.uid).text)))) for (const q of active(g)) raiseThreat(g, q, 1, 'refresh')
			if (g.ended) return
			const old = g.first
			// "Do not pass the first player token."
			// Last of the Company: "You cannot lose control of the first player token."
			const keep = g.keepFirst || Object.values(g.inst).some((i) => i.zone === 'attached' && /You cannot lose control of the first player token/i.test(plain(sideDef(g, i.uid).text))) || g.quest != null && g.inst[g.quest] && /Do not pass the first player token/i.test(plain(sideDef(g, g.quest).text))
			if (!keep) g.first = nextPlayer(g, g.first)
			if (old !== g.first) log(g, `${pname(g, g.first)} is now the first player.`)
			for (const i of Object.values(g.inst)) {
				const k = isEnemy(g, i.uid) ? kwNum(g, i.uid, 'Regenerate') : 0
				if (k) heal(g, i.uid, k)
			}
			g.jobs.push(sys({ k: 'time' }), sys({ k: 'mire' }), sys({ k: 'phase', to: 'resource' }))
			return
		}
		case 'stageDone':
			return
		case 'resume': {
			const had = k.queue.some((q) => q.kind === 'commit')
			for (const q of k.queue) {
				if ('player' in q && q.player != null && g.players[q.player]?.out) continue
				if (q.kind === 'defend') {
					if (!isEnemy(g, q.enemy)) continue
					const most = mustDefend(g, q.enemy, q.player)
					q.options = most != null ? [most] : defenders(g, q.player, q.enemy)
					q.many = (most == null && g.together?.includes(q.player)) || undefined
				} else if (q.kind === 'attack') {
					q.options = q.extra ? q.options.filter((u) => isEnemy(g, u) && !R.forbidden(g, 'beAttacked', u)) : attackable(g, q.player)
					if (!q.options.length || !characters(g, q.player).some((c) => !c.exhausted)) continue
				} else if (q.kind === 'optEngage' || q.kind === 'travel') {
					q.options = q.options.filter((u) => g.inst[u]?.zone === 'staging')
					if (q.kind === 'optEngage' && !q.options.length) continue
				}
				// Ghân-buri-Ghân: the players have travelled already
				if (q.kind === 'travel' && g.active != null && !(twoActive(g) && g.active2 == null)) {
					g.jobs.push(sys({ k: 'phase', to: 'encounter' }))
					continue
				}
				g.queue.push(q)
			}
			if (had && !g.queue.some((q) => q.kind === 'commit')) g.jobs.push(sys({ k: 'phase', to: 'staging' }))
			return
		}
		case 'nextAttacks':
			return
	}
}
/** Characters that can defend for a player: their own ready characters, plus Sentinel characters of others. */
export function defenders(g: Game, p: number, enemy?: number): number[] {
	return Object.values(g.inst)
		.filter((i) => active(g).includes(i.ctl!) && isCharacter(g, i.uid) && !i.exhausted && !R.forbidden(g, 'defend', i.uid) && (i.ctl === p || hasKw(g, i.uid, 'Sentinel')) && !(enemy != null && (shuns(g, enemy, i.uid) || weakDefender(g, enemy, i.uid))))
		.map((i) => i.uid)
}
/** "While the players are at stage 5B, this card gains: Forced: When the players are instructed to remove any amount of progress from a quest stage, place 1 progress here instead." */
const nightmareTaker = (g: Game) => Object.values(g.inst).find((i) => /While the players are at stage (\d)B, this card gains: "Forced: When the players are instruc?ted to remove any amount of progress from a quest stage, place 1 progress here instead/i.test(plain(sideDef(g, i.uid).text)) && g.stage === Number(/at stage (\d)B/.exec(plain(sideDef(g, i.uid).text))![1]))
/** "Characters with 1 [willpower] or less cannot defend attacks made by The Witch-king." */
function weakDefender(g: Game, enemy: number, uid: number): boolean {
	// "Allies cannot defend against Orc-chieftan."
	const no = /(?:^|\. )Allies cannot defend against (.+?)\./i.exec(plain(sideDef(g, enemy).text))
	if (no && bareName(no[1]) === bareName(nameOf(g, enemy)) && /Ally/.test(typeOf(g, uid))) return true
	// Uruk-hai Captain: "Allies with fewer printed hit points than Uruk-hai Captain cannot defend against Uruk-hai Captain."
	if (/Allies with fewer printed hit points than .+? cannot defend against/i.test(plain(sideDef(g, enemy).text)) && /Ally/.test(typeOf(g, uid)) && n(sideDef(g, uid).hp) < n(sideDef(g, enemy).hp)) return true
	const m = /Characters with (\d+) \[willpower\] or less cannot defend attacks made by (.+?)\./i.exec(plain(sideDef(g, enemy).text))
	return !!m && bareName(m[2]) === bareName(nameOf(g, enemy)) && stat(g, uid, 'will') <= Number(m[1])
}
/** "must declare the character he controls with the most damage as the defender (even if exhausted)" */
function mustDefend(g: Game, enemy: number, p: number): number | null {
	if (!/must declare the character he controls with the most damage as the defender/i.test(plain(sideDef(g, enemy).text))) return null
	const cs = Object.values(g.inst).filter((i) => i.ctl === p && i.zone === 'play' && isCharacter(g, i.uid))
	if (!cs.length) return null
	const top = Math.max(...cs.map((i) => i.damage))
	return cs.find((i) => i.damage === top)!.uid
}
/** "Poisoned characters cannot be declared as attackers or defenders against Attercop." */
export function shuns(g: Game, enemy: number, uid: number): boolean {
	const no = /Allies cannot (?:be declared as attackers or defenders|attack or defend) against (.+?)\./i.exec(plain(sideDef(g, enemy).text))
	if (no && bareName(no[1]) === bareName(nameOf(g, enemy)) && /Ally/.test(typeOf(g, uid))) return true
	const m = /^(\w+) characters cannot be declared as attackers or defenders against (.+?)\.?$/im.exec(sentences(plain(sideDef(g, enemy).text)).join('\n'))
	if (!m || bareName(m[2]) !== bareName(nameOf(g, enemy))) return false
	return m[1].toLowerCase() === 'poisoned' ? !!g.inst[uid]?.poison : false
}
/** Engaged with this player (or counted as engaged with him). */
export const facing = (g: Game, enemy: number, p: number) => engaged(g, p).some((i) => i.uid === enemy)
/** One attack per player against an enemy each phase; against one engaged with every player, each gets his own. */
const hitKey = (g: Game, enemy: number, p: number) => (engagesAll(g, enemy) ? `attackedBy${p}:phase` : 'attackedBy:phase')
/** The Witch-king (Sorcerer): "Only the engaged player can declare attackers against The Witch-king." */
const onlyEngaged = (g: Game, uid: number) => /Only the engaged player can declare attackers against/i.test(plain(sideDef(g, uid).text))
/** Dúnhere: "can target enemies in the staging area when he attacks alone. When doing so, he gets +1 [attack]." */
const loner = (g: Game, uid: number) => /can target enemies in the staging area when (?:he|she|it) attacks alone/i.test(plain(sideDef(g, uid).text)) && !R.isBlank(g, g.inst[uid])
/** In the staging area, and not counted as engaged with anybody. */
/** Forth Eorlingas!: a Rohan hero that may attack into the staging area. */
const rider = (g: Game, uid: number) => g.forth === phaseKey(g) && isHero(g, uid) && traitsOf(g, uid).includes('Rohan')
const aloof = (g: Game, enemy: number) => g.inst[enemy].zone === 'staging' && !exposed(g, enemy) && !farEngaged(g).some((i) => i.uid === enemy)
/** The attack these characters make on this enemy, with everything that only counts while they do. */
/** Unseen Strike: attacking an enemy with a higher engagement cost than that player's threat. */
const outranked = (g: Game, uid: number, p: number) => {
	const foe = g.fight?.attackers.includes(uid) ? g.fight.defender : null
	return foe != null && !!g.inst[foe] && stat(g, foe, 'eng') > g.players[p].threat
}
export function attackTotal(g0: Game, who: number[], enemy: number): number {
	const g = { ...g0, fight: { attackers: who, defender: enemy } }
	const alone = who.length === 1 && g.inst[enemy]?.zone === 'staging' && loner(g, who[0]) ? Number(/When doing so, (?:he|she|it) gets \+(\d+) \[attack\]/i.exec(plain(sideDef(g, who[0]).text))?.[1] ?? 0) : 0
	return who.reduce((t, u) => t + stat(g, u, 'atk'), alone)
}
/** Enemies one character of this player could attack by itself right now (Quick Strike: outside the player's own attacks). */
function targetsOf(g: Game, p: number, uid: number): number[] {
	return Object.values(g.inst)
		.filter((i) => isEnemy(g, i.uid) && ((i.zone === 'engaged' && active(g).includes(i.ctl!)) || i.zone === 'staging'))
		.map((i) => i.uid)
		.filter((e) => p === g.first || !/only the first player can declare attackers against/i.test(plain(sideDef(g, e).text)))
		.filter((e) => facing(g, e, p) || exposed(g, e) || (!onlyEngaged(g, e) && (aloof(g, e) ? loner(g, uid) || rider(g, uid) : hasKw(g, uid, 'Ranged'))))
		.filter((e) => !R.forbidden(g, 'beAttacked', e) && !shuns(g, e, uid))
}
const strikers = (g: Game, p: number): number[] => (g.noAttacks === g.round ? [] : characters(g, p).filter((c) => !c.exhausted && !c.ko && !R.forbidden(g, 'attack', c.uid) && targetsOf(g, p, c.uid).length).map((c) => c.uid))
/** Enemies one character can be declared against outside the usual rules: in the staging area, or not engaged with its player. */
function farTargets(g: Game, p: number, uid: number, where: 'away' | 'staging'): number[] {
	return Object.values(g.inst)
		.filter((i) => isEnemy(g, i.uid) && (i.zone === 'staging' || (where === 'away' && i.zone === 'engaged' && active(g).includes(i.ctl!))))
		.map((i) => i.uid)
		.filter((e) => where === 'staging' || !facing(g, e, p))
		.filter((e) => (p === g.first || !/only the first player can declare attackers against/i.test(plain(sideDef(g, e).text))) && !onlyEngaged(g, e) && !R.forbidden(g, 'beAttacked', e) && !shuns(g, e, uid))
}
/** Enemies a player can attack: engaged with them, or with anyone (needs a Ranged character). */
export function attackable(g: Game, p: number): number[] {
	const reach = characters(g, p).some((c) => !c.exhausted && !R.forbidden(g, 'attack', c.uid) && (loner(g, c.uid) || rider(g, c.uid)))
	return (Object.values(g.inst)
		.filter((i) => ((i.zone === 'engaged' && active(g).includes(i.ctl!)) || farEngaged(g).includes(i) || (i.zone === 'staging' && (reach || exposed(g, i.uid)))) && isEnemy(g, i.uid) && !i.used?.[hitKey(g, i.uid, p)])
		.filter((i) => p === g.first || !/only the first player can declare attackers against/i.test(plain(sideDef(g, i.uid).text)))
		.filter((i) => facing(g, i.uid, p) || exposed(g, i.uid) || !onlyEngaged(g, i.uid))
		.filter((i) => facing(g, i.uid, p) || exposed(g, i.uid) || aloof(g, i.uid) || characters(g, p).some((c) => !c.exhausted && hasKw(g, c.uid, 'Ranged')))
		.map((i) => i.uid)).filter((u) => !R.forbidden(g, 'beAttacked', u))
}

function afterMulligans(g: Game) {
	log(g, '— Setup —')
	startQuestDeck(g)
	// Aragorn (Blood in the Isen): "Setup: Search your collection for a Title attachment …"
	for (const i of Object.values(g.inst)) {
		if (i.zone !== 'play' || i.ctl == null || i.enc) continue
		const a = abilities(card(i.id).text).find((x) => x.kind === 'setup' && /^Search your collection for a Title/i.test(x.body))
		if (a) g.jobs.push(effJob(g, `Setup: ${card(i.id).name}`, a.body, i.uid, i.ctl, {}))
	}
	g.jobs.push(sys({ k: 'phase', to: 'resource' }))
}

// ───────────────────────────── playing cards ─────────────────────────────

export const sphereOf = (id: string) => card(id).sphere ?? 'Neutral'
/** Does this hero have the sphere (printed, or a gained resource icon)? */
const hasIcon = (g: Game, uid: number, sp: string) => sphereOf(g.inst[uid].id) === sp || (/gains a resource icon matching each Title attachment/i.test(plain(sideDef(g, uid).text)) && !R.isBlank(g, g.inst[uid]) && attachments(g, uid).some((a) => /\bTitle\b/.test(card(a.id).traits ?? '') && sphereOf(a.id) === sp)) || !!g.inst[uid].icons?.includes(sp) || R.icons(g, uid).includes(sp) || attachments(g, uid).some((a) => !R.isBlank(g, a) && sentences(plain(card(a.id).text)).some((x) => !readConstant(x, card(a.id).name) && new RegExp(`gains? an? \\[${sp}\\] resource icon`, 'i').test(x)))
/** `hand` in a play intent: the top card of your deck (Gandalf, The Road Darkens). */
export const TOP = -1
const playsTop = (g: Game, uid: number) => /Play with the top card of your deck faceup/i.test(plain(sideDef(g, uid).text)) && !R.isBlank(g, g.inst[uid])
/** The top card of his deck, while Gandalf shows it. */
export function topCard(g: Game, p: number): string | undefined {
	return heroes(g, p).some((h) => playsTop(g, h.uid)) ? g.players[p].deck[0] : undefined
}
/** Glorfindel: a card that can be played from your discard pile has the hand index TOP - 1 - its place there. */
const fromPile = (id: string) => [`${card(id).name} can be played from your discard pile.`, `${card(id).name} can only be played from your discard pile.`].includes(sentences(plain(card(id).text))[0])
const pileAt = (index: number) => TOP - 1 - index
/** One index for each such card in the discard pile. */
export function pileCards(g: Game, p: number): number[] {
	const d = g.players[p].discard
	return d.flatMap((id, at) => (d.indexOf(id) === at && fromPile(id) ? [TOP - 1 - at] : []))
}
/** The card a hand index names: in hand, on top of the deck, or in the discard pile. */
export function handCard(g: Game, p: number, index: number): string | undefined {
	const P = g.players[p]
	return index === TOP ? topCard(g, p) : index < TOP ? P.discard.filter((_, at) => at === pileAt(index)).find(fromPile) : P.hand[index]
}
const topUsed = (g: Game, p: number) => !!g.players[p].once?.includes(`top:${phaseKey(g)}`)
/** The card being played from the deck: Gandalf has all four icons for it (also while an X cost is paid). */
function fromTop(g: Game, p: number, id: string): boolean {
	const P = g.players[p]
	return P.top?.id === id && P.top.at === phaseKey(g) && (!!P.top.held || !P.hand.includes(id))
}
/** Heroes that can pay for a card of this sphere. */
export function payers(g: Game, p: number, id: string): number[] {
	const sp = sphereOf(id)
	// Devoted: no resource match if every hero shares a trait with the card
	const hs = heroes(g, p)
	const mine = (card(id).traits ?? '').split('.').map((t) => t.trim()).filter(Boolean)
	const devoted = /\bDevoted\b/.test(`${card(id).kw ?? ''} ${card(id).text ?? ''}`) && hs.filter((h) => !/Baggins|Fellowship/.test(sphereOf(h.id))).every((h) => traitsOf(g, h.uid).some((t) => mine.includes(t)))
	const elrond = (uid: number) => card(id).type === 'Ally' && /Spirit|Leadership|Tactics/.test(sp) && /resource pool to pay for \[spirit\], \[leadership\], and \[tactics\] allies/i.test(plain(sideDef(g, uid).text)) && !R.isBlank(g, g.inst[uid])
	// The Muster of Rohan
	const lent = /While paying for .+?, each (\w+) hero you control is considered to have an? \[(\w+)\] icon/i.exec(plain(card(id).text))
	const lends = (uid: number) => !!lent && lent[2].toLowerCase() === sp.toLowerCase() && traitsOf(g, uid).includes(lent[1])
	// Hirluin the Fair
	const outlands = (uid: number) => card(id).type === 'Ally' && mine.includes('Outlands') && /resource pool to pay for Outlands ally cards of any sphere/i.test(plain(sideDef(g, uid).text)) && !R.isBlank(g, g.inst[uid])
	// Kahliel: Harad allies
	const harad = (uid: number) => {
		const t = /resource pool to pay for (Harad) ally cards of any sphere/i.exec(plain(sideDef(g, uid).text))?.[1]
		return !!t && card(id).type === 'Ally' && mine.includes(t) && !R.isBlank(g, g.inst[uid])
	}
	// Saruman, Radagast, Bard son of Brand: "While playing a Creature ally, Radagast gains the printed [...] icons."
	const playing = (uid: number) => {
		const m = /While playing an? (?:(\w+) )?(event|attachment|ally)( with the printed doomed keyword)?, .+? (?:gains|is considered to have) the printed (.+?) icons/i.exec(plain(sideDef(g, uid).text))
		return !!m && card(id).type.toLowerCase() === m[2].toLowerCase() && (!m[1] || mine.includes(m[1])) && (!m[3] || keywordsIn(card(id).kw, card(id).text).some((k) => /^doomed/i.test(k))) && m[4].toLowerCase().includes(`[${sp.toLowerCase()}]`) && !R.isBlank(g, g.inst[uid])
	}
	// Na'asiyah: her resources don't pay for allies
	const keeps = (uid: number) => card(id).type === 'Ally' && /resource pool cannot be used to pay for allies/i.test(plain(sideDef(g, uid).text)) && !R.isBlank(g, g.inst[uid])
	// Tom Cotton: the first Hobbit ally each round needs no match while a bigger enemy is engaged with you
	const cotton = card(id).type === 'Ally' && mine.includes('Hobbit') && !(g.players[p].played ?? []).some((x) => card(x).type === 'Ally' && /\bHobbit\b/.test(card(x).traits ?? '')) &&
		hs.some((h) => /the first Hobbit ally you play each round does not require a resource match/i.test(plain(sideDef(g, h.uid).text)) && !R.isBlank(g, h)) &&
		Object.values(g.inst).some((x) => x.zone === 'engaged' && x.ctl === p && stat(g, x.uid, 'eng') > g.players[p].threat)
	return hs.filter((h) => !keeps(h.uid)).filter((h) => cotton || playing(h.uid) || sp === 'Neutral' || devoted || g.players[p].anyMatch === id || (g.players[p].dale?.at === phaseKey(g) && daleAlly(id)) || (playsTop(g, h.uid) && /Leadership|Lore|Tactics|Spirit/.test(sp) && fromTop(g, p, id)) || hasIcon(g, h.uid, sp) || elrond(h.uid) || outlands(h.uid) || harad(h.uid) || lends(h.uid)).map((h) => h.uid)
}
/** Beregond: "Lower the cost to play Weapon and Armor attachments on Beregond by 2." With no target yet: the best there is. */
function cheaperOn(g: Game, p: number, id: string, target?: number): number {
	const traits = card(id).traits ?? ''
	if (card(id).type !== 'Attachment') return 0
	// Herugrim: "Reduce the cost to play Herugrim on Théoden by 1."
	const own = /Reduce the cost to play (.+?) on (.+?) by (\d+)/i.exec(plain(card(id).text))
	const onIt = own && own[1] === card(id).name && (target != null ? [target] : Object.keys(g.inst).map(Number)).some((u) => g.inst[u]?.zone === 'play' && nameOf(g, u) === own[2] && !attachTargetOk(g, id, u, p))
	return (onIt ? Number(own![3]) : 0) + Math.max(0, ...(target != null ? [target] : Object.keys(g.inst).map(Number)).map((u) => {
		const m = g.inst[u]?.zone === 'play' && /(?:Lower|Reduce) the cost to play (\w+)(?: and (\w+))? attachments on .+? by (\d+)/i.exec(plain(sideDef(g, u).text))
		return m && [m[1], m[2]].some((t) => t && new RegExp(`\\b${t}\\b`).test(traits)) && !attachTargetOk(g, id, u, p) && !R.isBlank(g, g.inst[u]) ? Number(m[3]) : 0
	}))
}
export function costOf(g: Game, p: number, id: string, target?: number): number | 'X' {
	const c = card(id).cost
	if (typeof c !== 'number') return c === 'X' ? 'X' : 0
	const full = Math.max(0, c + R.costChange(g, p, id) - cheaperOn(g, p, id, target))
	const less = g.players[p].cheaper
	let k = less && less.at === phaseKey(g) && silvanAlly(id) ? Math.min(full, Math.max(1, full - less.n)) : full
	const tinker = g.players[p].tinker
	if (tinker && tinker.at === phaseKey(g) && card(id).type === 'Attachment') k = Math.max(0, k - tinker.n)
	const sea = g.players[p].sea
	if (sea && sea.at === phaseKey(g) && noldorAlly(id)) k = Math.min(k, Math.max(1, k - sea.n))
	const heir = g.players[p].heir
	if (heir && heir.at === phaseKey(g) && dunedainAlly(id)) k = Math.max(0, k - heir.n)
	const dale = g.players[p].dale
	if (dale && dale.at === phaseKey(g) && daleAlly(id)) k = Math.max(0, k - dale.n)
	const walls = g.players[p].walls
	if (walls && walls.at === phaseKey(g) && card(id).type === 'Ally') k = Math.max(0, k - walls.n)
	const storm = g.players[p].storm
	if (storm && storm.at === phaseKey(g) && card(id).type === 'Ally') k = Math.max(0, k - storm.n)
	const soldier = g.players[p].soldier
	if (soldier && soldier.at === phaseKey(g) && card(id).sphere === 'Tactics') k = Math.max(0, k - soldier.n)
	const lore = g.players[p].lore
	if (lore && lore.at === phaseKey(g) && card(id).sphere === 'Lore') k = Math.min(k, Math.max(1, k - (lore.n[card(id).type] ?? 0)))
	k = Math.max(0, k - (g.players[p].smoke ?? 0))
	return g.players[p].grima === g.round ? Math.max(0, k - 1) : k
}
const dunedainAlly = (id: string) => card(id).type === 'Ally' && /\bDúnedain\./.test(card(id).traits ?? '')
const daleAlly = (id: string) => card(id).type === 'Ally' && /\bDale\./.test(card(id).traits ?? '')
/** Gríma: the card he made cheaper is Doomed 1. */
function grimaPaid(g: Game, p: number, id: string) {
	if (g.players[p].grima !== g.round) return
	delete g.players[p].grima
	for (const q of active(g)) raiseThreat(g, q, 1, `Doomed: ${card(id).name}`, true)
}
/** Thranduil: could this Silvan ally be played now, paid by any of the player's heroes? */
function anyMatchPlayable(g: Game, p: number, id: string): boolean {
	if (!silvanAlly(id)) return false
	const P = g.players[p]
	const was = P.anyMatch
	P.anyMatch = id
	const ok = !cantPlay(g, p, P.hand.indexOf(id))
	if (was) P.anyMatch = was
	else delete P.anyMatch
	return ok
}
const silvan = (id: string) => /\bSilvan\b/.test(card(id).traits ?? '')
const silvanAlly = (id: string) => card(id).type === 'Ally' && silvan(id)
const oncePhase = (id: string) => /You can only play 1 copy of .+ each phase|\(Limit (?:once|1) per phase\.\)/i.test(plain(card(id).text))
/** Knight of the White Tower: one hero pays all of it. */
const onePool = (id: string) => /resource cost must be paid from a single hero.s resource pool/i.test(plain(card(id).text))
/** The most these heroes can put toward this card. */
const funds = (g: Game, p: number, id: string) => payers(g, p, id).reduce((s, u) => (onePool(id) ? Math.max(s, g.inst[u].res) : s + g.inst[u].res), 0)
export function canAfford(g: Game, p: number, id: string): boolean {
	const c = costOf(g, p, id)
	const k = c === 'X' ? 0 : c
	return funds(g, p, id) >= k
}
function affordsTop(g: Game, p: number, id: string): boolean {
	const P = g.players[p]
	const was = P.top
	P.top = { id, at: phaseKey(g), held: true }
	const ok = canAfford(g, p, id)
	if (was) P.top = was
	else delete P.top
	return ok
}
function pay(g: Game, p: number, id: string, k: number, from?: number): string | null {
	const ps = payers(g, p, id)
	const have = funds(g, p, id)
	if (have < k) return `Not enough ${sphereOf(id) === 'Neutral' ? '' : sphereOf(id) + ' '}resources: ${card(id).name} costs ${k}, you have ${have}.`
	const mustSpread = /(?:use|spend) resources from (\d|three|two) different heroes/i.exec(plain(card(id).text))
	const apart = mustSpread ? { two: 2, three: 3 }[mustSpread[1].toLowerCase()] ?? Number(mustSpread[1]) : 0
	if (apart && ps.filter((u) => g.inst[u].res > 0).length < apart) return `${card(id).name} needs resources from ${apart} different heroes.`
	let left = k
	// take from the richest hero first (keeps the others flexible)
	const order = from != null ? [from] : ps.slice().sort((a, b) => g.inst[b].res - g.inst[a].res)
	if (mustSpread) {
		for (const u of order) if (left > 0 && g.inst[u].res > 0) {
			g.inst[u].res -= 1
			g.inst[u].paidRound = g.round
			left -= 1
		}
	}
	for (const u of order) {
		const t = Math.min(left, g.inst[u].res)
		g.inst[u].res -= t
		if (t) g.inst[u].paidRound = g.round
		left -= t
	}
	return null
}
export function attachTargetOk(g: Game, id: string, target: number, p?: number): string | null {
	const c = card(id)
	const i = g.inst[target]
	if (!i) return 'Pick a card to attach it to.'
	const you = p ?? g.turn
	const list = sentences(plain(c.text))
	const line = list.find((s) => /^Attach/i.test(s))
	const where = line ? readAttach(line) : null
	const what = line?.replace(/^Attach (?:to )?/i, '').replace(/\.$/, '') ?? 'a character'
	if (where) {
		const ok = where.some((w) => (w.quest ? target === g.quest || target === g.current || (!!w.side && isSideQuest(g, target)) : w.active ? actives(g).includes(target) : w.holds ? attachments(g, target).some((a) => bareName(nameOf(g, a.uid)) === bareName(w.holds!)) : matches(g, target, w.f!, you)))
		if (!ok) return `${c.name} attaches to ${what}.`
	} else {
		const kind = /hero|character|ally/i.test(what) ? isCharacter(g, target) : /enemy/i.test(what) ? isEnemy(g, target) : /location/i.test(what) ? isLocation(g, target) : true
		if (!kind) return `${c.name} attaches to ${what}.`
	}
	const same = attachments(g, target).filter((a) => a.id === id || nameOf(g, a.uid) === c.name).length
	const lim = /limit (\d+) per (hero|character|location|enemy|ally|quest)\b/i.exec(plain(c.text))
	if (lim && same >= Number(lim[1])) return `Only ${lim[1]} ${c.name} per ${lim[2]}.`
	// "Cannot have non-Morgul attachments."
	const only = /Cannot have non-(\w+) attachments/i.exec(plain(sideDef(g, target).text))
	if (only && !(c.traits ?? '').split('.').some((x) => x.trim().toLowerCase() === only[1].toLowerCase())) return `${nameOf(g, target)} can only have ${only[1]} attachments.`
	if (R.forbidden(g, 'attach', target) || R.forbidden(g, 'attachPlayer', target) || R.forbidden(g, 'attachNonObjective', target)) return `${nameOf(g, target)} can't have attachments.`
	if (slots(g, id, target)) {
		if (R.forbidden(g, 'attachRestricted', target)) return `${nameOf(g, target)} can't have restricted attachments.`
		const room = 2 + attachments(g, target).filter((a) => /can have 1 additional restricted attachment/i.test(plain(card(a.id).text)) && !R.isBlank(g, a)).length
		if (attachments(g, target).reduce((t, a) => t + (a.mount ? 1 : slots(g, a.id, target)), 0) + slots(g, id, target) > room) return `${nameOf(g, target)} already has ${room} restricted attachments.`
	}
	const but = notFrom(g, target)
	if (but && (c.sphere ?? '').toLowerCase() !== but) return `${nameOf(g, target)} is immune to non-${but[0].toUpperCase() + but.slice(1)} player card effects.`
	if (i.enc && hasKw(g, target, 'Immune to player card effects')) return `${nameOf(g, target)} is immune to player card effects.`
	return null
}
const noldorAlly = (id: string) => card(id).type === 'Ally' && /\bNoldor\b/.test(card(id).traits ?? '')
/** Restricted slots it takes on that host (Raiment of War: two; Snowmane on Théoden: none). */
function slots(g: Game, id: string, host: number): number {
	const t = plain(card(id).text)
	const free = /If attached hero is (.+?), .+? loses the restricted keyword/i.exec(t)
	if (free && bareName(free[1]) === bareName(nameOf(g, host))) return 0
	return /counts as 2 Restricted attachments/i.test(t) ? 2 : keywordsIn(card(id).kw, card(id).text).includes('Restricted') ? 1 : 0
}
export function eventAbility(id: string): Ability | undefined {
	const list = abilities(card(id).text)
	// (Hidden Cache has both: played from hand, it's the Action)
	const found = list.find((a) => a.kind === 'action') ?? list.find((a) => a.kind === 'response')
	// "As an additional cost to play Skyward Volley, exhaust a ranged character you control."
	const extra = found && !found.cost ? /As an additional cost to play [^,]+, (exhaust [^.]+)\./i.exec(plain(card(id).text))?.[1] : undefined
	// Late Adventurer: the exhausting and the committing are one step
	if (found?.cost && /^Exhaust a character you control that is not committed/i.test(found.cost)) return { ...found, cost: undefined, body: `${found.cost} to commit that character to the quest.` }
	if (found) return extra ? { ...found, cost: extra } : found
	// Descendants of Kings is printed without the "Action:"
	const body = plain(card(id).text)
	return /^Ready up to X D[uú]nedain/i.test(body) ? { kind: 'action', body, raw: body } : undefined
}
/** Already played as often as it may be. */
const spentUp = (g: Game, p: number, id: string) => (oncePhase(id) && !!g.players[p].once?.includes(`${card(id).name}:${phaseKey(g)}`)) || (/no other copies of .+ have been played this round/i.test(plain(card(id).text)) && !!g.players[p].played?.some((x) => card(x).name === card(id).name))
/** Events that need to know which character: only from the offer. */
/** Responses that mean nothing outside their moment: only from the offer. */
const MOMENT = /^(Raise the Shire|Last Stand|Sterner than Steel|To the Eyrie|Proud Hunters|Valour of the North|Swift and Strong|Expert Trackers|Free to Choose|A Elbereth! Gilthonial!)$/
/** "Play only if you control a … and another …": each "and another" needs its own card. */
function controlsAll(g: Game, p: number, list: Filter[]): boolean {
	const used = new Set<number>()
	return list.every((f) => {
		const u = Object.keys(g.inst).map(Number).find((x) => !used.has(x) && matches(g, x, f, p))
		if (u != null) used.add(u)
		return u != null
	})
}
const partners = (g: Game, p: number, id: string) => sentences(plain(card(id).text)).every((s) => {
	const w = /^play only/i.test(s) ? readPlayIf(s) : null
	return !w || !('has' in w) || controlsAll(g, p, w.has)
})
const ready = (g: Game, p: number, uid: number, trait: RegExp) => attachments(g, uid).filter((a) => a.ctl === p && !a.exhausted && trait.test(card(a.id).traits ?? '')).map((a) => a.uid)
const steelCards = (g: Game, p: number, defender: number | null | undefined) => (defender != null && g.inst[defender] ? ready(g, p, defender, /\b(Weapon|Armor)\b/) : [])
const swiftCards = (g: Game, p: number, by: number[]) => by.filter((u) => g.inst[u]?.ctl === p).flatMap((u) => ready(g, p, u, /\bWeapon\b/))
const offeredOnly = (id: string) => /attached to that hero|Ready a defending \w+ character/i.test(plain(card(id).text))
/** Why a card in hand can't be played now (null = it can). */
export function cantPlay(g: Game, p: number, index: number, free = false, pile = false): string | null {
	if (index === TOP) {
		const top = topCard(g, p)
		if (!top) return 'No such card.'
		if (topUsed(g, p)) return 'Only once each phase from the top of your deck.'
		// look at it as a card in hand, then put everything back
		const P = g.players[p]
		const was = P.top
		P.top = { id: top, at: phaseKey(g), held: true }
		P.deck.shift()
		P.hand.push(top)
		const why = cantPlay(g, p, P.hand.length - 1, free)
		P.hand.pop()
		P.deck.unshift(top)
		if (was) P.top = was
		else delete P.top
		return why
	}
	if (index < TOP) {
		if (!handCard(g, p, index)) return 'No such card.'
		// look at it as a card in hand, then put it back
		const P = g.players[p]
		const [id] = P.discard.splice(pileAt(index), 1)
		P.hand.push(id)
		const why = cantPlay(g, p, P.hand.length - 1, free, true)
		P.hand.pop()
		P.discard.splice(pileAt(index), 0, id)
		return why
	}
	const id = g.players[p].hand[index]
	if (!id) return 'No such card.'
	if (g.ended) return 'The game is over.'
	if (g.phase === 'setup' && !free) return 'Finish setting up first.'
	const c = card(id)
	if (!pile && /can only be played from your discard pile/i.test(plain(c.text))) return 'Play it from your discard pile.'
	if (g.players[p].out) return `${pname(g, p)} is out of the game.`
	if (g.players[p].noPlay === `${g.round}:${g.phase}`) return 'You can’t play cards this phase.'
	if (c.type === 'Event' && R.barred(g, 'events', p)) return 'Events can’t be played right now.'
	if (g.spentOnce?.includes(c.name) && /no other copies of .+ have been played during this game/i.test(plain(c.text))) return `Only one ${c.name} each game.`
	if (/^Play after shadow cards have been dealt, before any attacks have resolved/i.test(plain(c.text))) {
		if (g.phase !== 'combat' || g.resolvedAt === phaseKey(g)) return 'Play it in the combat phase, before any attack has resolved.'
		if (!active(g).some((q) => engaged(g, q).some((e) => e.shadows.length))) return 'No enemy has a shadow card.'
	}
	// Tireless Hunters
	if (/^Play only before the resolving enemy attacks step/i.test(plain(c.text)) && (g.phase !== 'combat' || g.resolvedAt === phaseKey(g))) return 'Play it in the combat phase, before any attack has resolved.'
	// Northern Bowmaster
	if (!free && /You cannot play .+? from your hand unless you are engaged with an enemy/i.test(plain(c.text)) && !engagedWith(g, p).length) return 'Play it only while you are engaged with an enemy.'
	for (const s of sentences(plain(c.text))) {
		const w = /^(play only|you can only play)/i.test(s) ? readPlayIf(s) : null
		if (w && 'onceRound' in w && (g.players[p].played ?? []).some((x) => card(x).name === c.name)) return `Only one ${c.name} each round.`
		if (w && 'when' in w && g.phase !== w.when && !(w.when === 'quest' && g.phase === 'staging')) return `Play it in the ${w.when} phase.`
		if (w && 'staging' in w) {
			if (w.staging === 'before' && g.phase !== 'quest') return 'Play it before the staging step.'
			if (w.staging === 'after' && (g.phase !== 'staging' || g.jobs.some((j) => j.sys?.k === 'reveal'))) return 'Play it after the staging step.'
		}
		if (w && 'icon' in w && heroes(g, p).some((h) => sphereOf(h.id) !== w.icon)) return s
		if (w && 'has' in w && !controlsAll(g, p, w.has)) return s
		const lim = /^limit (\d+) (?:cop(?:y|ies)(?: of .+?)? in play|per player)\.?$/i.exec(s)
		if (lim && Object.values(g.inst).filter((i) => card(i.id).name === c.name && (!/per player/i.test(s) || i.ctl === p)).length >= Number(lim[1])) return s
	}
	if (c.unique && Object.values(g.inst).some((i) => !i.enc && card(i.id).name === c.name && card(i.id).unique)) return `${c.name} is unique and already in play.`
	if (c.type === 'Ally' && R.barred(g, 'enterAlly', p)) return 'Allies can’t enter play at this stage.'
	if (c.type === 'Ally' && R.barred(g, 'playAlly', p)) return 'Allies can’t be played right now.'
	if (c.type === 'Ally' && allyFull(g, p)) return 'Only 1 ally each round at this stage.'
	if (oncePhase(id) && g.players[p].once?.includes(`${c.name}:${phaseKey(g)}`)) return `Only 1 ${c.name} each phase.`
	if (c.type === 'Ally' || c.type === 'Attachment') {
		if (!free && g.players[p].anyMatch !== id && g.phase !== 'planning' && !/^action:|play only during|can be played during/i.test(plain(c.text))) return 'Allies and attachments are played in the planning phase.'
	} else if (c.type === 'Event') {
		const a = eventAbility(id)
		if (a?.phase && a.phase !== g.phase && !(a.phase === 'quest' && g.phase === 'staging')) return `Play it in the ${a.phase} phase.`
	} else return `${c.type} cards aren't played from hand.`
	if (c.type === 'Event' && (offeredOnly(id) || (!free && MOMENT.test(c.name)))) return 'It is offered to you when it happens.'
	if (c.name === 'Flight of the Eagles' && (g.players[p].eagles ?? 0) >= 3) return 'No set aside Eagle of the North is left.'
	if (c.name === 'Ranger Summons' && (g.players[p].rangers ?? 0) >= 3) return 'No set aside Ranger of the North is left.'
	if (c.type === 'Event') {
		const a = eventAbility(id)
		if (a && !costSteps(g, a.cost, null, p, c.name).ok) return `You can’t pay for that now: ${a.cost}.`
		// nothing to do it to: don't waste the card
		if (a && /^Return each Silvan ally you control/i.test(a.body) && !characters(g, p).some((x) => silvanAlly(x.id))) return 'You control no Silvan ally.'
		const has = (name: string) => heroes(g, p).some((h) => new RegExp(`\\b${name}\\b`).test(traitsOf(g, h.uid).join(' ')))
		if (c.name === 'To me! O my kinsfolk!' && !has('Dwarf')) return 'You control no Dwarf hero.'
		if (c.name === 'Traffic from Dale' && !has('Dale')) return 'You control no Dale hero.'
		if (c.name === 'Men of the West' && !outlands(g, p)) return 'No Outlands ally in your discard pile.'
		if (a?.valour && !valiant(g, p)) return `Valour: your threat must be ${isDire(g) ? 80 : 40} or more.`
		if ((c.name === 'Man the Walls' || c.name === 'Tighten Our Belts') && active(g).some((q) => g.players[q].played?.includes(id))) return `Only one ${c.name} each round.`
		const foes = () => Object.values(g.inst).filter((i) => (i.zone === 'engaged' || i.zone === 'staging') && isEnemy(g, i.uid))
		if (c.name === 'Skyward Volley' && !foes().some((i) => i.zone === 'engaged')) return 'No enemy is engaged with a player.'
		if (/^The Wizard.s Voice$/.test(c.name) && !active(g).some((q) => engaged(g, q).length)) return 'No enemy is engaged with a player.'
		if (c.name === 'Tireless Hunters' && !awayFrom(g, p).length) return 'There is no enemy to engage.'
		if (c.name === 'Revealed in Wrath' && !foes().some((i) => !card(i.id).unique)) return 'There is no non-unique enemy.'
		if (c.name === 'Backtrack') {
			if (keywordsIn(sideDef(g, g.quest!).kw, sideDef(g, g.quest!).text).length) return 'The main quest has a keyword.'
			if (!g.inst[g.quest!].progress || !staging(g).some((l) => isLocation(g, l.uid))) return 'No progress to move to a location in the staging area.'
		}
		if (c.name === 'Desperate Alliance' && active(g).length < 2) return 'There is no other player.'
		if (/^Elwing.s Flight$/.test(c.name) && !active(g).some((q) => characters(g, q).some((x) => x.committed))) return 'No character is questing.'
		if (c.name === 'Heirs of Earendil' && !heirTargets(g).length) return 'There is no non-unique location in the staging area.'
		if (c.name === 'Helm! Helm!') {
			if (g.phase !== 'combat' || g.attacksOver !== phaseKey(g)) return 'Play it after the enemy attacks are over.'
			if (!engaged(g, p).some((e) => !card(e.id).unique && !hasKw(g, e.uid, 'Immune to player card effects'))) return 'No non-unique enemy is engaged with you.'
		}
		if (c.name === 'Well Warned' && !nobleScout(g, p)) return 'You need a unique Noble character and another unique Scout.'
		if (c.name === 'Ancestral Knowledge' && !openActive(g, id).length) return 'There is no active location.'
		if (c.name === 'The Evening Star' && !openPlaces(g, id).length) return 'There is no location in play.'
		if (/^Gildor.s Counsel$/.test(c.name)) {
			if (g.phase !== 'quest' || active(g).some((q) => characters(g, q).some((x) => x.committed))) return 'Play it in the quest phase, before characters commit.'
			if (toReveal(g).length < 2) return 'No more than 1 card will be revealed, and it can’t go below 1.'
		}
		if (c.name === 'Expecting Mischief' && g.phase !== 'quest') return 'Play it in the quest phase, before staging.'
		if (c.name === 'The Hidden Way' && actives(g).length && !openActive(g, id).length) return 'The active location is immune to player card effects.'
		if (c.name === 'Distant Stars' && !openActive(g, id).some((u) => !sideDef(g, u).unique)) return 'There is no non-unique active location.'
		if (c.name === 'Interrogation' && !snared(g, id).length) return 'No enemy has a Trap attached.'
		if (c.name === 'Familiar Lands' && !openPlaces(g, id).some((u) => attachments(g, u).length)) return 'No location has an attachment.'
		if (c.name === 'Forest Patrol' && !snared(g, id).length) return 'No enemy has a Trap attached.'
		if (c.name === 'Infighting' && !(hurtFoes(g, id).length && foesOut(g, byEvent(id)).length > 1)) return 'You need a damaged enemy and another enemy.'
		if (c.name === 'In the Shadows' && !slowFoes(g, p, id).length) return 'No enemy engaged with you has an engagement cost above your threat.'
		if (c.name === 'South Away!' && !gifted(g).length) return 'No location in the staging area has a player card attached.'
		if (c.name === 'Tale of Tinúviel' && !taleFrom(g, p).length) return 'You need a ready Noldor and a Dúnedain to ready, or the reverse.'
		if (c.name === 'Late Adventurer' && !lateOnes(g, p).length) return 'You have no ready character off the quest.'
		if (c.name === 'Ride Them Down' && !rideTargets(g).length) return 'There is no non-unique enemy in the staging area.'
		if (c.name === 'Shadows Give Way' && !shadowed(g).length) return 'No enemy has a shadow card.'
		if ((c.name === 'Smoke Rings' || c.name === 'Smoke and Think') && !pipes(g, p).length) return 'You control no Pipe.'
		if (c.name === 'Elevenses' && !hobbitsQuesting(g, p).length) return 'You have no questing Hobbit.'
		if (c.name === 'Fair and Perilous' && !noldorOrSilvan(g).length) return 'There is no Noldor or Silvan character.'
		if (c.name === 'Children of the Sea' && !noldorOrSilvan(g).some((u) => g.inst[u].ctl === p && !isHero(g, u))) return 'You control no Silvan or Noldor ally.'
		if (c.name === 'Flight to the Sea' && (g.players[p].winds ?? 0) >= 3) return 'No set aside Wind from the Sea is left.'
		if (c.name === 'Parting Gifts' && !givers(g).length) return 'No [leadership] hero has a resource to move.'
		if (c.name === 'Charge into Battle' && !(chargeable(g).length && characters(g, p).some((x) => !x.exhausted && !x.ko && !R.forbidden(g, 'attack', x.uid)) && g.noAttacks !== g.round)) return 'No ready character and non-unique enemy in the staging area.'
		if (a && /discard pile|immediately declare/i.test(a.body)) {
			const steps = parseEffect(a.body, { name: c.name, players: active(g).length, player: true })
			const q = steps[0]?.s === 'quickStrike' ? steps[0] : null
			if (q && !(q.where === 'staging' ? characters(g, p).some((x) => !x.exhausted && !x.ko && hasKw(g, x.uid, 'Ranged') && !R.forbidden(g, 'attack', x.uid) && farTargets(g, p, x.uid, 'staging').length) : strikers(g, p).filter((u) => !q.hero || isHero(g, u)).length)) return 'None of your ready characters has an enemy to attack.'
			if (steps[0]?.s === 'fromPile') {
				const s = steps[0]
				const most = payers(g, p, id).reduce((t, u) => t + g.inst[u].res, 0)
				if (!inPiles(g, s, p).some((x) => !s.x || n(card(x.id).cost) <= most)) return s.x ? s.f.type === 'attachment' ? 'No card you can pay for in a discard pile.' : 'No ally you can pay for in a discard pile.' : 'No such card in the discard pile.'
			}
		}
	}
	const d = discount(g, p, id)
	const cost = costOf(g, p, id)
	if (!free && !canAfford(g, p, id) && !(d && cost !== 'X' && funds(g, p, id) >= cost - d.less)) return `Not enough ${sphereOf(id) === 'Neutral' ? '' : sphereOf(id) + ' '}resources.`
	return null
}

/** The Council of Elrond: 4 faceup cards from the players' decks, and what happens to each. */
function council(g: Game, job: Job): 'ok' | 'wait' {
	const a = (job.asked ??= {})
	const p = g.first
	if (a.stage == null) {
		g.faceup = []
		while (g.faceup.length < 4 && active(g).some((q) => g.players[q].deck.length))
			for (const q of turnOrder(g))
				if (g.faceup.length < 4 && g.players[q].deck.length) {
					const id = g.players[q].deck.shift()!
					g.faceup.push({ id, owner: q })
					log(g, `Faceup: ${card(id).name} (${pname(g, q)}).`)
				}
		a.stage = 0
	}
	const up = g.faceup ?? []
	const targets = (id: string) => Object.keys(g.inst).map(Number).filter((u) => !attachTargetOk(g, id, u, p))
	const playable = (id: string) => freePlayable(g, p, id)
	const FOR = ['play for free', "add to its owner's hand", 'discard', "shuffle into its owner's deck"]
	for (let k = Number(a.stage); k < 4; k++) {
		a.stage = k
		if (k === 0 && a.card == null) {
			const can = up.filter((x) => playable(x.id))
			if (!can.length) {
				log(g, 'None of the faceup cards can be played now.')
				continue
			}
			if (!job.picks.council0) {
				g.queue.push({ kind: 'search', player: p, title: job.title, cards: can.map((x) => x.id), from: 'deck', pick: 1, to: 'name', key: 'council0', rest: 'keep', must: FOR[0] })
				return 'wait'
			}
			a.card = up.indexOf(can[g.picked![0]])
		}
		if (k === 0) {
			const x = up[Number(a.card)]
			let target: number | undefined
			if (card(x.id).type === 'Attachment' && !unattached(x.id)) {
				const to = chooseCards(g, job, 'councilTo', targets(x.id), 1, p, `Attach ${card(x.id).name} to…`)
				if (!to) return 'wait'
				target = to[0]
			}
			up.splice(Number(a.card), 1)
			a.stage = 1
			g.players[p].hand.push(x.id)
			play(g, { t: 'play', player: p, hand: g.players[p].hand.length - 1, target }, x.owner)
			// an event does its thing before the other cards are dealt with
			if (g.jobs[0] !== job) {
				job.i--
				return 'ok'
			}
			continue
		}
		if (!up.length) break
		if (up.length > 1 && !job.picks[`council${k}`]) {
			g.queue.push({ kind: 'search', player: p, title: job.title, cards: up.map((x) => x.id), from: 'deck', pick: 1, to: 'name', key: `council${k}`, rest: 'keep', must: FOR[k] })
			return 'wait'
		}
		const [x] = up.splice(up.length > 1 ? g.picked![0] : 0, 1)
		const P = g.players[x.owner]
		if (k === 1) P.hand.push(x.id)
		else if (k === 2) P.discard.push(x.id)
		else P.deck = shuffle([...P.deck, x.id], g.rng)
		log(g, `${card(x.id).name}: ${k === 1 ? `to ${P.name}'s hand` : k === 2 ? 'discarded' : `shuffled into ${P.name}'s deck`}.`)
	}
	for (const x of up) g.players[x.owner].discard.push(x.id)
	g.faceup = undefined
	return 'ok'
}
/** Could this player play the card for nothing right now? (The Council of Elrond, Vilya) */
function freePlayable(g: Game, p: number, id: string): boolean {
	const c = card(id)
	if (c.type === 'Event' && eventAbility(id)?.kind !== 'action') return false
	if (c.type === 'Attachment' && !unattached(id) && !Object.keys(g.inst).some((u) => !attachTargetOk(g, id, Number(u), p))) return false
	const hand = g.players[p].hand
	hand.push(id)
	const why = cantPlay(g, p, hand.length - 1, true)
	hand.pop()
	return !why
}
/** Cards that can go on this hero from outside the game: "a Title attachment with a printed cost of 1". */
const isTitle = (id: string) => card(id).type === 'Attachment' && card(id).cost === 1 && /\bTitle\b/.test(card(id).traits ?? '')
const titlesFor = (g: Game, uid: number, p: number) => {
	const seen = new Set<string>()
	return Object.values(CARDS).filter((c) => {
		if (!isTitle(c.id) || c.back !== 'player' || seen.has(c.name)) return false
		if (c.unique && Object.values(g.inst).some((i) => !i.enc && card(i.id).name === c.name)) return false
		if (attachTargetOk(g, c.id, uid, p)) return false
		seen.add(c.name)
		return true
	}).map((c) => c.id)
}
/** Aragorn, Gimli, Legolas and Boromir. */
/** Merry: the other exhausted characters that took part in the attack. */
const rallied = (g: Game, self: number | null, by: number[] = []) => [...new Set(by)].filter((u) => u !== self && g.inst[u]?.exhausted && isCharacter(g, u) && !R.forbidden(g, 'ready', u))

function heroStep(g: Game, s: Extract<Step, { s: 'hero' }>, job: Job, key: string): 'ok' | 'wait' {
	const p = job.player
	const self = job.src != null && g.inst[job.src] ? job.src : null
	switch (s.do) {
		case 'paidStrike': {
			const i = self != null ? g.inst[self] : null
			if (!i?.res) return 'ok'
			const word = s.stat === 'atk' ? '[attack]' : '[defense]'
			if (job.asked?.[key] == null) {
				g.queue.push({ kind: 'ask', title: job.title, text: `Pay resources from ${nameOf(g, i.uid)} for +2 ${word} each, for this attack?`, player: p, key, options: Array.from({ length: i.res + 1 }, (_, x) => (x ? `Pay ${x}: +${2 * x} ${word}` : 'Pay nothing')) })
				return 'wait'
			}
			const x = Math.min(Number(job.asked[key]) || 0, i.res)
			if (x) {
				i.res -= x
				if (x) i.paidRound = g.round
				i.mods.push({ stat: s.stat!, n: 2 * x, until: 'attack' })
				log(g, `${nameOf(g, i.uid)} gets +${2 * x} ${word} for this attack.`)
			}
			return 'ok'
		}
		case 'namesake':
			for (const u of job.that) if (g.inst[u] && bareName(nameOf(g, u)) === bareName(s.name!)) g.inst[u].mods.push({ stat: s.stat!, n: s.n!, until: 'phase' })
			return 'ok'
		case 'startThreat': {
			const P = g.players[p]
			const start = P.start ?? P.heroes.reduce((t, id) => t + n(card(id).cost), 0)
			if (P.threat > start) raiseThreat(g, p, start - P.threat, job.title)
			return 'ok'
		}
		case 'sweep': {
			const ps = whoList(g, 'choose', job)
			if (!ps) return 'wait'
			for (const e of engaged(g, ps[0])) dealDamage(g, e.uid, s.n!, job.title, self != null ? [self] : [])
			checkDeaths(g)
			return 'ok'
		}
		case 'title': {
			if (self == null) return 'ok'
			if (!job.picks[key]) {
				const cards = titlesFor(g, self, p)
				if (!cards.length) return 'ok'
				g.queue.push({ kind: 'search', player: p, title: `${job.title}: choose a Title`, cards, from: 'deck', pick: 1, to: 'name', key, rest: 'keep', must: `attach to ${nameOf(g, self)}` })
				return 'wait'
			}
			const id = g.found?.[0]
			if (!id) return 'ok'
			const uid = addInst(g, id, 'attached', p, p)
			g.inst[uid].attachedTo = self
			log(g, `${card(id).name} is attached to ${nameOf(g, self)}.`)
			fire(g, { k: 'enter', uid })
			return 'ok'
		}
		case 'readyTitle': {
			const opts = self == null ? [] : attachments(g, self).filter((a) => a.exhausted && isTitle(a.id)).map((a) => a.uid)
			const got = chooseCards(g, job, key, opts, 1, p, `${job.title}: choose a Title to ready.`)
			if (!got) return 'wait'
			for (const u of got) {
				g.inst[u].exhausted = false
				log(g, `${nameOf(g, u)} is readied.`)
			}
			return 'ok'
		}
		case 'rally': {
			const got = chooseCards(g, job, key, rallied(g, self, job.by), 1, p, `${job.title}: choose a character to ready.`)
			if (!got) return 'wait'
			for (const u of got) {
				g.inst[u].exhausted = false
				log(g, `${nameOf(g, u)} is readied.`)
				fire(g, { k: 'ready', uid: u })
			}
			return 'ok'
		}
		case 'unharmed': {
			if (self == null) return 'ok'
			const k = Math.min(job.placed ?? 0, g.inst[self].damage)
			if (!k) return 'ok'
			g.inst[self].damage -= k
			log(g, `${nameOf(g, self)}: ${k} damage cancelled.`)
			raiseThreat(g, p, k, job.title)
			return 'ok'
		}
		case 'bilbo': {
			;(g.delayed ??= []).push({ at: 'questOk', job: { title: job.title, steps: [{ s: 'hero', do: 'bilboHit' }], i: 0, src: job.src, srcId: job.srcId, player: p, that: job.that.slice(), picks: {} } })
			return 'ok'
		}
		case 'bilboHit': {
			for (const u of job.that) if (g.inst[u] && isEnemy(g, u)) dealDamage(g, u, g.inst[u].guards != null ? 2 : 1, job.title, self != null ? [self] : [])
			checkDeaths(g, self != null ? [self] : [])
			return 'ok'
		}
		case 'grima':
			g.players[p].grima = g.round
			log(g, `The next card ${g.players[p].name} plays from hand this round costs 1 less and gains Doomed 1.`)
			return 'ok'
		case 'caldara': {
			// she has been discarded to pay, so these are the others
			const k = caldaraCount(g, p)
			job.steps.splice(job.i + 1, 0, ...Array.from({ length: k }, (): Step => ({ s: 'fromPile', f: { type: 'ally', sphere: 'Spirit' }, to: 'play' })))
			return 'ok'
		}
		case 'sendBack':
			// Imrahil: at the end of the phase the ally he found goes back into the deck
			if (job.that.length) (g.delayed ??= []).push({ at: 'phase', job: { title: job.title, steps: [{ s: 'rohan', do: 'home' }], i: 0, src: null, player: p, that: [...job.that], picks: {} } })
			return 'ok'
		case 'imrahil':
		case 'sam':
		case 'thengel': {
			// Sam: an ally like Sam, from your deck. Thengel: one like the ally just discarded, from its owner's.
			const gone = s.do === 'thengel' ? job.gone : undefined
			const who = s.do === 'thengel' ? gone?.owner : p
			if (job.picks[key] || who == null || (s.do === 'thengel' ? !gone?.id : self == null) || g.players[who].out) return 'ok'
			const P = g.players[who]
			const traits = (s.do === 'thengel' ? (card(gone!.id!).traits ?? '').split('.').map((t) => t.trim()).filter(Boolean) : traitsOf(g, self!)).map(bareName)
			const fit = P.deck.slice(0, 5).filter((id) => {
				const c = card(id)
				return c.type === 'Ally' && !allyFull(g, who) && !(c.unique && Object.values(g.inst).some((i) => !i.enc && card(i.id).name === c.name)) && (c.traits ?? '').split('.').some((t) => t.trim() && traits.includes(bareName(t.trim())))
			})
			// "that ally" is nobody until one comes into play
			job.that = []
			if (!fit.length) {
				P.deck = shuffle(P.deck, g.rng)
				log(g, `${job.title}: no ally among the top 5 cards shares a Trait.`)
				return 'ok'
			}
			g.queue.push({ kind: 'search', player: who, title: `${job.title}: put an ally into play`, cards: fit, from: 'deck', pick: 1, to: 'play', key, rest: 'shuffle', exhausted: s.do === 'thengel' })
			return 'wait'
		}
		case 'unreveal': {
			const id = job.wizard
			if (!id) return 'ok'
			const uid = job.that.find((u) => g.inst[u]?.id === id)
			const at = g.encDiscard.lastIndexOf(id)
			if (uid == null && at < 0) return 'ok'
			const name = card(id).name
			const had = g.jobs.some((j) => j !== job && j.fx === 'wr' && j.srcId === id)
			g.jobs = g.jobs.filter((j) => j === job || !((j.fx === 'wr' && j.srcId === id) || j.title === `Riddle: ${name}`))
			if (had) fire(g, { k: 'canceled', id, player: p })
			if (uid != null) removeInst(g, uid, 'deckShuffle')
			else {
				g.encDiscard.splice(at, 1)
				g.encounter = shuffle([...g.encounter, id], g.rng)
			}
			log(g, `${name} is canceled and shuffled back into the encounter deck.`)
			// after the card's surge and doomed, which still happen
			g.jobs.splice(1, 0, sys({ k: 'reveal', player: p }, p))
			return 'ok'
		}
		case 'nurn': {
			// Argalad is the same with his [attack], an enemy, and 1 damage
			const foe = s.stat === 'atk'
			const got = refs(g, { r: 'choose', f: { type: foe ? 'enemy' : 'location', zone: 'staging' }, n: 1 }, job, key, 'lower its threat')
			if (!got) return 'wait'
			const k = self != null ? Math.max(0, stat(g, self, s.stat ?? 'will')) : 0
			for (const u of got) {
				const before = stat(g, u, 'threat')
				g.inst[u].mods.push({ stat: 'threat', n: -k, until: 'phase' })
				log(g, `${nameOf(g, u)} gets -${k} threat until the end of the phase.`)
				if (before > 0 && stat(g, u, 'threat') <= 0) {
					if (foe) dealDamage(g, u, 1, job.title, self != null ? [self] : [])
					else addProgress(g, u, 1)
				}
			}
			return 'ok'
		}
	}
}
function gondor(g: Game, what: Extract<Step, { s: 'gondor' }>['do'], job: Job, key: string): 'ok' | 'wait' {
	const p = job.player
	const P = g.players[p]
	switch (what) {
		case 'pillars': {
			const d = 40 - P.threat
			job.steps.splice(job.i + 1, 0, { s: 'threat', who: 'you', n: d }, ...(d > 0 ? [{ s: 'draw', who: 'you', n: d >= 10 ? 4 : 1 } as Step] : []))
			return 'ok'
		}
		case 'foehammer': {
			const got = chooseCards(g, job, key, job.that.filter((u) => g.inst[u] && !g.inst[u].exhausted), 1, p, `${job.title}: choose the Weapon to exhaust.`)
			if (!got) return 'wait'
			for (const u of got) g.inst[u].exhausted = true
			return 'ok'
		}
		case 'emyn': {
			const trapped = Object.keys(g.inst).map(Number).filter((u) => isEnemy(g, u) && attachments(g, u).some((a) => /\bTrap\b/.test(card(a.id).traits ?? '')))
			const got = chooseCards(g, job, key, trapped, 1, p, `${job.title}: choose an enemy with a Trap.`)
			if (!got) return 'wait'
			if (job.src == null || !g.inst[job.src] || !got.length) return 'ok'
			const k = n(sideDef(g, got[0]).threat)
			g.inst[job.src].mods.push({ stat: 'will', n: k, until: 'phase' })
			log(g, `${nameOf(g, job.src)} gets +${k} [willpower] until the end of the phase.`)
			return 'ok'
		}
		case 'helm': {
			const taken = new Set(Object.values(g.inst).map((i) => card(i.id).name))
			const spare = (u: number) => cardPool().map((x) => x.c).filter((c) => c.type === 'Hero' && !/^(fellowship|baggins)$/i.test(c.sphere ?? '') && !taken.has(c.name) && n(c.cost) <= n(card(g.inst[u].id).cost)).map((c) => c.id)
			const got = chooseCards(g, job, `${key}:hero`, heroes(g, p).map((h) => h.uid).filter((u) => spare(u).length), 1, p, `${job.title}: choose the hero to swap out.`)
			if (!got) return 'wait'
			if (!got.length) return 'ok'
			const h = g.inst[got[0]]
			const cards = spare(h.uid)
			if (!job.picks[key]) {
				g.queue.push({ kind: 'search', player: p, title: job.title, cards, from: 'deck', pick: 1, to: 'name', key, rest: 'keep', must: `take ${nameOf(g, h.uid)}'s place` })
				return 'wait'
			}
			const old = nameOf(g, h.uid)
			const worn = attachments(g, h.uid)
			for (const a of worn) a.attachedTo = null
			Object.assign(h, { id: cards[g.picked![0]], exhausted: false, damage: 0, progress: 0, res: 0, mods: [] })
			delete h.used
			delete h.committed
			delete h.poison
			delete h.blank
			log(g, `${old} is swapped for ${nameOf(g, h.uid)}.`)
			for (const a of worn) {
				if (!attachTargetOk(g, a.id, h.uid, p)) a.attachedTo = h.uid
				else {
					a.attachedTo = h.uid
					removeInst(g, a.uid, 'discard')
				}
			}
			startsWith(g, h.uid)
			return 'ok'
		}
	}
}
/** "Play X into the staging area unattached." (Ranger Spikes, Ithilien Pit) */
const IN_PLAY_AREA = /Play into your play area unattached/i
/** Played with no host: it waits in the staging area (or your play area) for one. */
export const unattached = (id: string) => card(id).type === 'Attachment' && (/Play .+? into the staging area unattached/i.test(plain(card(id).text)) || IN_PLAY_AREA.test(plain(card(id).text)))
/** "If unattached, attach X to the next eligible enemy that enters the staging area." */
function springTraps(g: Game, uid: number) {
	if (!isEnemy(g, uid) || g.inst[uid].zone !== 'staging') return
	for (const t of Object.values(g.inst).filter((i) => i.zone === 'staging' && i.attachedTo == null && unattached(i.id))) {
		if (attachments(g, uid).some((a) => card(a.id).name === card(t.id).name) || R.forbidden(g, 'attach', uid) || R.forbidden(g, 'attachPlayer', uid) || R.forbidden(g, 'attachNonObjective', uid) || hasKw(g, uid, 'Immune to player card effects')) continue
		Object.assign(t, { zone: 'attached', attachedTo: uid })
		log(g, `${nameOf(g, t.uid)} is attached to ${nameOf(g, uid)}.`)
		trapped(g, t.uid, uid)
	}
}
/** Damrod: "After a Trap card you control is attached to an enemy". */
function trapped(g: Game, uid: number, host: number) {
	if (isEnemy(g, host) && /\bTrap\b/.test(card(g.inst[uid].id).traits ?? '')) fire(g, { k: 'trapped', uid })
}
/** Ithilien Pit: "Any character may choose attached enemy as the target of an attack." */
const exposed = (g: Game, enemy: number) => attachments(g, enemy).some((a) => /Any character may choose attached enemy as the target of an attack/i.test(plain(card(a.id).text)))
/** “Valour …”: 40 threat or more (80 in a Dire quest). */
const valiant = (g: Game, p: number) => g.players[p].threat >= (isDire(g) ? 80 : 40)
const shareTrait = (g: Game, a: number, b: number) => traitsOf(g, a).some((t) => traitsOf(g, b).includes(t))
/** Enemies a player could pull to them. */
const awayFrom = (g: Game, p: number) => Object.values(g.inst).filter((i) => isEnemy(g, i.uid) && (i.zone === 'staging' || (i.zone === 'engaged' && active(g).includes(i.ctl!))) && !facing(g, i.uid, p) && canEngage(g, i.uid)).map((i) => i.uid)
const spillTargets = (g: Game, p: number) => engaged(g, p).filter((i) => !card(i.id).unique && !hasKw(g, i.uid, 'Immune to player card effects')).map((i) => i.uid)
/** Could this ally come into play now? */
const canEnter = (g: Game, p: number, id: string) => card(id).type === 'Ally' && !allyFull(g, p) && !R.barred(g, 'enterAlly', p) && !(card(id).unique && Object.values(g.inst).some((i) => !i.enc && card(i.id).name === card(id).name))
/** Riders of Rohan. */
/** Enemies with a shadow card still facedown: not those that have already made their attack this phase. */
function facedownShadows(g: Game, attacking?: number) {
	const k = active(g).length
	const turn = (p: number) => (p - g.first + g.players.length) % g.players.length
	return Object.values(g.inst)
		.filter((i) => i.shadows.length && isEnemy(g, i.uid) && !card(i.id).unique)
		.filter((i) => {
			const c = g.combat
			if (i.uid === attacking || !c || c.stage !== 'enemy' || i.ctl == null || k < 1) return true
			return i.ctl === c.player ? c.enemies.includes(i.uid) : turn(i.ctl) > turn(c.player)
		})
		.map((i) => i.uid)
}
/** Allies Wild Stallion can be attached to: room for a Restricted Mount, and no other copy. */
const mountsFor = (g: Game, p: number, self: number) =>
	characters(g, p)
		.filter((c) => c.uid !== self && typeOf(g, c.uid) === 'Ally' && !R.forbidden(g, 'attach', c.uid) && !R.forbidden(g, 'attachRestricted', c.uid))
		.filter((c) => !attachments(g, c.uid).some((a) => card(a.id).name === 'Wild Stallion') && attachments(g, c.uid).reduce((t, a) => t + (a.mount ? 1 : slots(g, a.id, c.uid)), 0) < 2)
		.map((c) => c.uid)
/** Long Lake Trader: who can take this Item (none when it isn't an Item on one of that player's characters). */
function itemHosts(g: Game, p: number, uid: number): number[] {
	const i = g.inst[uid]
	const host = i?.zone === 'attached' && i.attachedTo != null ? g.inst[i.attachedTo] : undefined
	if (!host || host.ctl !== p || !isCharacter(g, host.uid) || typeOf(g, uid) !== 'Attachment' || !traitsOf(g, uid).includes('Item')) return []
	return Object.values(g.inst).filter((c) => c.zone === 'play' && c.uid !== host.uid && isCharacter(g, c.uid) && !attachTargetOk(g, i.id, c.uid, p)).map((c) => c.uid)
}
/** Moves progress from a card to a location (it isn't "placed" again). */
function shiftProgress(g: Game, from: number, to: number, k: number) {
	const n = Math.min(k, g.inst[from].progress)
	g.inst[from].progress -= n
	g.inst[to].progress += n
	log(g, `${n} progress moves from ${nameOf(g, from)} to ${nameOf(g, to)}.`)
}
/** Enemies in play with an engagement cost (Robin Smallburrow, Mablung). */
const foesOut = (g: Game, job: Job) => Object.values(g.inst).filter((i) => (i.zone === 'staging' || i.zone === 'engaged') && isEnemy(g, i.uid) && !immuneTo(g, i.uid, job)).map((i) => i.uid)
/** Woodland Sentry: enemies and locations in play with a copy in the victory display. */
const beatenCopies = (g: Game, job: Job) => {
	const won = new Set(g.victory.map((id) => bareName(sideOf(id).name)))
	return [...foesOut(g, job), ...locationsOut(g).filter((u) => !immuneTo(g, u, job))].filter((u) => won.has(bareName(nameOf(g, u))))
}
/** Athelas: characters with damage or a Condition attachment. */
const conditions = (g: Game, u: number) => attachments(g, u).filter((x) => traitsOf(g, x.uid).includes('Condition')).map((x) => x.uid)
const ailing = (g: Game) => Object.values(g.inst).filter((x) => isCharacter(g, x.uid) && (x.damage > 0 || conditions(g, x.uid).length)).map((x) => x.uid)
/** Characters a player can heal. */
const mendable = (g: Game, p: number) => characters(g, p).filter((c) => c.damage > 0 && !R.forbidden(g, 'heal', c.uid)).map((c) => c.uid)
function allyStep(g: Game, what: Extract<Step, { s: 'ally' }>['do'], job: Job, key: string): 'ok' | 'wait' {
	const p = job.player
	const P = g.players[p]
	const self = job.src != null && g.inst[job.src] ? job.src : null
	const a = (job.asked ??= {})
	const pickOne = (opts: number[], text: string) => chooseCards(g, job, key, opts, 1, p, text)
	switch (what) {
		case 'lindir':
			if (P.hand.length < 3) draw(g, p, 3 - P.hand.length)
			return 'ok'
		case 'scout':
			// this enemy skips only this player's engagement checks
			for (const u of job.that) if (g.inst[u]) (g.inst[u].unchecked ??= {})[p] = g.round
			return 'ok'
		case 'gildor':
		// (falls through: the 3 cards go back in any order)
		case 'gaze': {
			const who = what === 'gildor' ? p : (job.who ?? p)
			const deck = g.players[who].deck
			const n = Math.min(what === 'gildor' ? 3 : 5, deck.length)
			if (what === 'gildor' && n && P.hand.length && !a.swapped) {
				if (!job.picks[`${key}:take`]) {
					g.queue.push({ kind: 'search', player: p, title: job.title, cards: deck.slice(0, n), from: 'deck', pick: 1, to: 'name', key: `${key}:take`, rest: 'keep', must: 'switch with a card from your hand' })
					return 'wait'
				}
				a.at ??= g.picked![0]
				if (!job.picks[`${key}:give`]) {
					g.queue.push({ kind: 'search', player: p, title: job.title, cards: [...P.hand], from: 'hand', pick: 1, to: 'name', key: `${key}:give`, rest: 'keep', must: 'put on your deck' })
					return 'wait'
				}
				const h = g.picked![0]
				const at = Number(a.at)
				;[deck[at], P.hand[h]] = [P.hand[h], deck[at]]
				a.swapped = 1
				log(g, `${pname(g, p)} switches a card with one of the top ${n} of the deck.`)
			}
			for (a.pos ??= 0; n - Number(a.pos) > 1; a.pos = Number(a.pos) + 1) {
				const at = Number(a.pos)
				if (!job.picks[`${key}:back${at}`]) {
					g.queue.push({ kind: 'search', player: who, title: job.title, cards: deck.slice(at, n), from: 'deck', pick: 1, to: 'name', key: `${key}:back${at}`, rest: 'keep', must: at ? 'put back next' : 'put back on top' })
					return 'wait'
				}
				const [id] = deck.splice(at + g.picked![0], 1)
				deck.splice(at, 0, id)
			}
			return 'ok'
		}
		case 'settler': {
			const name = job.gone?.id ? card(job.gone.id).name : ''
			const can = staging(g).filter((i) => typeOf(g, i.uid) === 'Location' && nameOf(g, i.uid) === name && !immuneTo(g, i.uid, job)).map((i) => i.uid)
			const got = pickOne(can, `${job.title}: discard which ${name}?`)
			if (!got) return 'wait'
			if (got[0] != null) removeInst(g, got[0], 'discard', true)
			return 'ok'
		}
		case 'gaffer': {
			const got = pickOne(tooStrong(g, p), `${job.title}: which enemy can't attack you this round?`)
			if (!got) return 'wait'
			const u = got[0]
			if (u != null) {
				g.kept = [...(g.kept ?? []).filter((x) => x.round === g.round), { player: p, enemy: u, round: g.round }]
				log(g, `${nameOf(g, u)} can't attack ${pname(g, p)} this round.`)
			}
			return 'ok'
		}
		case 'firyal': {
			const top = g.encounter[0]
			if (!top) return 'ok'
			if (!job.picks[key]) {
				g.queue.push({ kind: 'search', player: p, title: job.title, cards: [top], from: 'encounter', pick: 1, to: 'name', key, rest: 'keep', note: 'Tap the card to discard it, or take nothing to leave it on top.' })
				return 'wait'
			}
			if (g.picked?.length) {
				g.encDiscard.push(g.encounter.shift()!)
				log(g, `${job.title}: ${card(top).name} is discarded from the top of the encounter deck.`)
			}
			return 'ok'
		}
		case 'lamedon': {
			const id = P.deck.shift()
			if (!id) return 'ok'
			const yes = card(id).traits?.includes('Outlands')
			;(yes ? P.hand : P.discard).push(id)
			log(g, `${job.title}: ${card(id).name} is revealed and ${yes ? 'goes to the hand' : 'is discarded'}.`)
			return 'ok'
		}
		case 'robin': {
			const x = job.that[0] != null && g.inst[job.that[0]] ? stat(g, job.that[0], 'qp') : 0
			for (const u of x > 0 ? foesOut(g, job) : []) g.inst[u].mods.push({ stat: 'eng', n: x, until: 'round' })
			log(g, `${job.title}: each enemy in play gets +${x} engagement cost until the end of the round.`)
			return 'ok'
		}
		case 'isengard':
			if (self == null || job.who == null || g.players[job.who].out || g.inst[self].ctl === job.who) return 'ok'
			g.inst[self].ctl = job.who
			log(g, `${pname(g, job.who)} takes control of ${nameOf(g, self)}.`)
			fire(g, { k: 'control', uid: self })
			return 'ok'
		case 'mablung': {
			const got = pickOne(foesOut(g, job), `${job.title}: which enemy gets +5 engagement cost?`)
			if (!got) return 'wait'
			const u = got[0]
			if (u == null || !g.inst[u]) return 'ok'
			const i = g.inst[u]
			const opts = [...(canEngage(g, u) && !(i.zone === 'engaged' && i.ctl === p) ? ['Engage it'] : []), ...(i.zone === 'engaged' ? ['Return it to the staging area'] : []), 'Leave it where it is']
			if (a.n === undefined) {
				i.mods.push({ stat: 'eng', n: 5, until: 'round' })
				log(g, `${nameOf(g, u)} gets +5 engagement cost until the end of the round.`)
				if (opts.length < 2) return 'ok'
				g.queue.push({ kind: 'ask', title: job.title, text: `What happens to ${nameOf(g, u)}?`, player: p, key: 'n', options: opts, cards: [i.id] })
				return 'wait'
			}
			const pick = opts[Number(a.n)]
			if (pick === 'Engage it') engage(g, u, p)
			else if (pick === 'Return it to the staging area') toStaging(g, u)
			return 'ok'
		}
		case 'athelas': {
			const who = pickOne(ailing(g), `${job.title}: heal whom?`)
			if (!who) return 'wait'
			if (who[0] == null) return 'ok'
			if (!a.healed) {
				heal(g, who[0], 'all')
				a.healed = 1
			}
			const got = chooseCards(g, job, `${key}:cond`, conditions(g, who[0]), 1, p, `${job.title}: discard a Condition too?`, true)
			if (!got) return 'wait'
			if (got[0] != null) {
				job.that = got
				job.steps.splice(job.i + 1, 0, { s: 'discard', to: { r: 'that' } })
			}
			return 'ok'
		}
		case 'pipeUnder': {
			if (!P.hand.length) return 'ok'
			if (!job.picks[key]) {
				g.queue.push({ kind: 'search', player: p, title: job.title, cards: [...P.hand], from: 'hand', pick: 1, to: 'name', key, rest: 'keep', must: 'put on the bottom of your deck' })
				return 'wait'
			}
			P.deck.push(...P.hand.splice(g.picked![0], 1))
			log(g, `${pname(g, p)} puts a card on the bottom of the deck.`)
			return 'ok'
		}
		case 'longbowPay':
			if (!job.picks[key]) {
				const k = Math.min(3, P.hand.length)
				if (!k) return 'ok'
				g.queue.push({ kind: 'search', player: p, title: job.title, cards: [...P.hand], from: 'hand', pick: k, upTo: true, to: 'discard', key, rest: 'keep', note: `Tap up to ${k} card${k === 1 ? '' : 's'} to discard: 1 damage to the enemy for each.` })
				return 'wait'
			}
			job.fallen = g.discarded?.length ?? 0
			return 'ok'
		case 'hunch': {
			const types = ['Ally', 'Attachment', 'Event', 'Side Quest', 'Player Objective']
			if (!P.deck.length) return 'ok'
			if (a.hunch === undefined) {
				g.queue.push({ kind: 'ask', title: job.title, text: 'Name a card type. If the top card of your deck has it, you take it into your hand.', player: p, key: 'hunch', options: types })
				return 'wait'
			}
			const [id] = fromDeck(g, p, 1)
			job.had = card(id).type === types[Number(a.hunch)] ? [{ id, owner: p }] : []
			if (job.had.length) job.steps.splice(job.i + 1, 0, { s: 'recover' })
			g.queue.push({ kind: 'peek', player: p, title: job.title, cards: [id], mayBottom: false, what: `${card(id).name}: ${job.had.length ? 'it is' : 'not'} the named type (${types[Number(a.hunch)]})${job.had.length ? ' and goes to your hand' : ', so it stays discarded'}.` })
			return 'ok'
		}
		// The Long Defeat: up to 5 damage, split as the player likes (one character after the other)
		case 'mend': {
			const left = job.picks.mend?.[0] ?? 5
			const done = job.picks.mended ?? []
			const hurt = mendable(g, p).filter((u) => !done.includes(u))
			if (!left || !hurt.length) return 'ok'
			if (hurt.reduce((t, u) => t + g.inst[u].damage, 0) <= left) {
				for (const u of hurt) heal(g, u, 'all')
				return 'ok'
			}
			const k2 = `mend${done.length}`
			const got = chooseCards(g, job, k2, hurt, 1, p, `${job.title}: choose a character to heal (${left} damage left to heal).`)
			if (!got) return 'wait'
			const u = got[0]
			const was = g.inst[u].damage
			const ks = Array.from({ length: Math.min(left, was) }, (_, k) => Math.min(left, was) - k)
			if (hurt.length > 1 && !chooseCards(g, job, `${k2}:n`, ks.map(() => u), 1, p, `${job.title}: tap how much damage to heal.`, false, ks.map((k) => `-${k} [damage]`))) return 'wait'
			heal(g, u, ks[Number(a[`${k2}:n:at`] ?? 0)] ?? ks[0])
			job.picks.mend = [left - (was - g.inst[u].damage)]
			job.picks.mended = [...done, u]
			job.steps.splice(job.i + 1, 0, { s: 'ally', do: 'mend' })
			return 'ok'
		}
		case 'almanac': {
			const left = job.picks.left[0]
			const got = chooseCards(g, job, key, job.that.filter((u) => g.inst[u]), job.that.length, p, `${left} progress is left for the quest. Tap ${job.that.length > 1 ? 'the locations that take' : 'the location to let it take'} progress first, or none.`, true)
			if (!got) return 'wait'
			g.almanac = got
			return 'ok'
		}
		case 'ambush': {
			if (job.picks[key]) return 'ok'
			const foe = self != null ? g.inst[self].attachedTo : null
			if (self == null || foe == null || !facing(g, foe, p)) return 'ok'
			job.picks[key] = [foe]
			removeInst(g, self, 'discard')
			g.queue.push({ kind: 'attack', player: p, options: [foe], charge: true, extra: true })
			return 'wait'
		}
		case 'longbow':
			if (job.fallen) job.steps.splice(job.i + 1, 0, { s: 'damage', to: { r: 'attacker' }, n: job.fallen })
			return 'ok'
		case 'woodSentry': {
			const got = pickOne(beatenCopies(g, job), `${job.title}: discard which card? (A copy of each is in the victory display.)`)
			if (!got) return 'wait'
			if (got[0] != null) {
				job.that = got
				job.steps.splice(job.i + 1, 0, { s: 'discard', to: { r: 'that' } })
			}
			return 'ok'
		}
		case 'tracker':
			g.tracked = { next: true, uids: g.tracked?.uids ?? [] }
			return 'ok'
		case 'messenger': {
			const worn = (u: number) => Object.values(g.inst).some((x) => x.zone === 'attached' && x.attachedTo === u && card(x.id).back === 'player')
			for (const c of characters(g, job.who ?? p)) if (c.damage > 0 && worn(c.uid)) heal(g, c.uid, 1)
			return 'ok'
		}
		case 'ghan': {
			const can = g.active == null ? staging(g).filter((i) => typeOf(g, i.uid) === 'Location' && !R.forbidden(g, 'travel', i.uid) && !R.forbidden(g, 'leaveStaging', i.uid)).map((i) => i.uid) : []
			const got = pickOne(can, `${job.title}: travel to which location?`)
			if (!got) return 'wait'
			const u = got[0]
			if (u != null) {
				g.inst[u].zone = 'active'
				g.active = u
				log(g, `🗺 The players travel to ${nameOf(g, u)} without resolving its Travel effect.`)
				fire(g, { k: 'travel', uid: u })
				fire(g, { k: 'active', uid: u })
			}
			return 'ok'
		}
		case 'faramir': {
			const can = staging(g).filter((i) => isEnemy(g, i.uid) && !card(i.id).unique && canEngage(g, i.uid) && !immuneTo(g, i.uid, job)).map((i) => i.uid)
			const got = pickOne(can, `${job.title}: engage which enemy?`)
			if (!got) return 'wait'
			const u = got[0]
			if (u != null) {
				engage(g, u, p)
				const k = Object.values(g.inst).some((x) => x.zone === 'attached' && x.attachedTo === u) ? 4 : 2
				if (g.inst[u]) dealDamage(g, u, k, job.title)
			}
			return 'ok'
		}
		case 'trader': {
			const items = Object.values(g.inst).filter((x) => itemHosts(g, p, x.uid).length).map((x) => x.uid)
			const it = chooseCards(g, job, `${key}:item`, items, 1, p, `${job.title}: tap the Item to move.`)
			if (!it) return 'wait'
			const u = it[0]
			if (u == null) return 'ok'
			const to = chooseCards(g, job, `${key}:to`, itemHosts(g, p, u), 1, p, `${job.title}: tap the character who gets ${nameOf(g, u)}.`)
			if (!to) return 'wait'
			if (to[0] == null) return 'ok'
			g.inst[u].attachedTo = to[0]
			g.inst[u].ctl = g.inst[to[0]].ctl
			log(g, `${nameOf(g, u)} moves to ${nameOf(g, to[0])}.`)
			fire(g, { k: 'attached', uid: u, host: to[0] })
			return 'ok'
		}
		case 'ravenhill':
		case 'explorer': {
			const open = locationsOut(g).filter((u) => !immuneTo(g, u, job))
			const takes = open.filter((u) => !R.forbidden(g, 'progress', u))
			const from = what === 'explorer' ? (self == null ? [] : [self]) : chooseCards(g, job, `${key}:from`, open.filter((u) => g.inst[u].progress > 0 && takes.some((t) => t !== u)), 1, p, `${job.title}: tap the location to take progress from.`)
			if (!from) return 'wait'
			const u = from[0]
			const most = u == null ? 0 : g.inst[u].progress
			if (!most) return 'ok'
			const to = chooseCards(g, job, `${key}:to`, takes.filter((t) => t !== u), 1, p, `${job.title}: tap the location that gets the progress.`)
			if (!to) return 'wait'
			if (to[0] == null) return 'ok'
			if (what === 'ravenhill' && most > 1 && a.less === undefined) {
				g.queue.push({ kind: 'ask', title: job.title, text: 'How much progress moves?', player: p, key: 'less', options: ['2', '1'] })
				return 'wait'
			}
			shiftProgress(g, u, to[0], what === 'explorer' ? most : 2 - Number(a.less ?? 0))
			return 'ok'
		}
		case 'master': {
			const types = ['Ally', 'Attachment', 'Event', 'Side Quest']
			if (a.type === undefined) {
				g.queue.push({ kind: 'ask', title: job.title, text: 'Name a card type. The next Lore card of that type you play this phase costs 1 less (at least 1).', player: p, key: 'type', options: types })
				return 'wait'
			}
			const t = types[Number(a.type)]
			const was = P.lore?.at === phaseKey(g) ? P.lore.n : {}
			P.lore = { at: phaseKey(g), n: { ...was, [t]: (was[t] ?? 0) + 1 } }
			log(g, `${job.title}: the next Lore ${t.toLowerCase()} ${P.name} plays this phase costs ${P.lore.n[t]} less (at least 1).`)
			return 'ok'
		}
		case 'weave': {
			const id = P.discard.pop()
			if (!id) return 'ok'
			P.deck = shuffle([...P.deck, id], g.rng)
			log(g, `${pname(g, p)} shuffles ${card(id).name} from the discard pile into the deck.`)
			return 'ok'
		}
		case 'trade': {
			const i = self == null ? undefined : g.inst[self]
			if (!i) return 'ok'
			if (a.to == null) {
				const ps = active(g).filter((q) => q !== p)
				if (!ps.length) return 'ok'
				if (!job.picks[`${key}:who`] && ps.length > 1) {
					g.queue.push({ kind: 'choosePlayer', title: job.title, text: `Who takes control of ${nameOf(g, i.uid)}?`, options: ps, player: p, key: `${key}:who` })
					return 'wait'
				}
				a.to = i.ctl = job.picks[`${key}:who`]?.[0] ?? ps[0]
				log(g, `${pname(g, i.ctl)} takes control of ${nameOf(g, i.uid)}.`)
			}
			const to = Number(a.to)
			const from = chooseCards(g, job, `${key}:from`, [...heroes(g, to).filter((h) => h.res > 0).map((h) => h.uid), i.uid], 1, to, `${job.title}: tap your hero who gives 1 resource, or ${nameOf(g, i.uid)} to discard it.`)
			if (!from) return 'wait'
			if (from[0] === i.uid) {
				job.steps.splice(job.i + 1, 0, { s: 'discard', to: { r: 'self' } })
				return 'ok'
			}
			const got = chooseCards(g, job, `${key}:get`, heroes(g, p).map((h) => h.uid), 1, to, `${job.title}: tap the hero who gets the resource.`)
			if (!got) return 'wait'
			if (got[0] == null) return 'ok'
			g.inst[from[0]].res--
			g.inst[got[0]].res++
			log(g, `1 resource moves from ${nameOf(g, from[0])} to ${nameOf(g, got[0])}.`)
			return 'ok'
		}
		case 'path': {
			const can = g.encounter.slice(0, 5).filter((id) => card(id).type === 'Location' && !card(id).unique)
			if (can.length && !job.picks[key]) {
				g.queue.push({ kind: 'search', player: p, title: job.title, cards: can, from: 'encounter', pick: 1, to: 'name', key, rest: 'keep', must: 'add to the staging area' })
				return 'wait'
			}
			const id = can.length ? can[g.picked?.[0] ?? 0] : undefined
			if (id) g.encounter.splice(g.encounter.indexOf(id), 1)
			g.encounter = shuffle(g.encounter, g.rng)
			if (id) comeIn(g, id, 'staging', p)
			else job.steps.splice(job.i + 1, 0, { s: 'discard', to: { r: 'self' } })
			return 'ok'
		}
		case 'tinker':
			P.tinker = { at: phaseKey(g), n: (P.tinker?.at === phaseKey(g) ? P.tinker.n : 0) + 2 }
			log(g, `The next attachment ${P.name} plays this phase costs ${P.tinker.n} less.`)
			return 'ok'
		case 'jubayr': {
			const got = chooseCards(g, job, `${key}:foe`, facedownShadows(g, job.attack), 1, p, `${job.title}: tap an enemy to discard 1 of its facedown shadow cards.`)
			if (!got) return 'wait'
			const u = got[0]
			const id = u == null ? undefined : g.inst[u].shadows.pop()
			if (!id) return 'ok'
			g.encDiscard.push(id)
			// the attack being defended has its shadow effects lined up already
			const at = u === job.attack ? g.jobs.findIndex((j) => j.fx === 'shadow' && j.attack === u && j.srcId === id) : -1
			if (at >= 0) g.jobs.splice(at, 1)
			log(g, `A shadow card is discarded from ${nameOf(g, u)}: ${card(id).name}.`)
			return 'ok'
		}
		case 'derufin': {
			const x = job.gone?.id ? Number(card(job.gone.id).threat) || 0 : 0
			if (x) job.steps.splice(job.i + 1, 0, { s: 'threat', who: 'that', n: -x })
			return 'ok'
		}
		case 'wiglafPay': {
			const can = self == null ? [] : attachments(g, self).filter((x) => !x.exhausted).map((x) => x.uid)
			const got = chooseCards(g, job, `${key}:pay`, can, 1, p, `${job.title}: tap the attachment to exhaust.`)
			if (!got) return 'wait'
			for (const u of got) g.inst[u].exhausted = true
			return 'ok'
		}
		case 'wiglaf': {
			if (self == null) return 'ok'
			const can = P.hand.filter((id, k) => card(id).type === 'Attachment' && /\bItem\b/.test(card(id).traits ?? '') && !attachTargetOk(g, id, self, p) && !cantPlay(g, p, k, true))
			if (!can.length) return 'ok'
			if (!job.picks[key]) {
				g.queue.push({ kind: 'search', player: p, title: job.title, cards: can, from: 'hand', pick: 1, to: 'name', key, rest: 'keep', note: `Tap an Item to attach to ${nameOf(g, self)} for free, or take nothing.` })
				return 'wait'
			}
			const id = (g.picked ?? []).map((x) => can[x])[0]
			const why = id ? play(g, { t: 'play', player: p, hand: P.hand.indexOf(id), target: self }, p) : null
			if (why) log(g, why)
			return 'ok'
		}
		case 'maggot': {
			const got = chooseCards(g, job, `${key}:foe`, engagedWith(g, p), 1, p, `${job.title}: tap an enemy engaged with you.`)
			if (!got) return 'wait'
			const u = got[0]
			if (u != null) job.steps.splice(job.i + 1, 0, { s: 'damage', to: { r: 'that' }, n: stat(g, u, 'eng') > P.threat ? 2 : 1 })
			job.that = got
			return 'ok'
		}
		case 'beechbone': {
			const n = self != null ? g.inst[self].damage : 0
			if (n) job.steps.splice(job.i + 1, 0, { s: 'damage', to: { r: 'attacker' }, n })
			return 'ok'
		}
		case 'azain': {
			const got = chooseCards(g, job, `${key}:foe`, sharingFoes(g, job.gone?.id), 1, p, `${job.title}: tap an enemy to deal 2 damage to.`)
			if (!got) return 'wait'
			job.that = got
			if (got.length) job.steps.splice(job.i + 1, 0, { s: 'damage', to: { r: 'that' }, n: 2 })
			return 'ok'
		}
		case 'guardian': {
			const got = chooseCards(g, job, `${key}:place`, locationsOut(g), 1, p, `${job.title}: tap a location.`)
			if (!got) return 'wait'
			job.that = got
			const n = job.gone?.id ? Number(card(job.gone.id).threat) || 0 : 0
			if (got.length && n) job.steps.splice(job.i + 1, 0, { s: 'progress', to: { r: 'that' }, n })
			return 'ok'
		}
		case 'emissary': {
			if (self == null) return 'ok'
			const can = purse(g, p, 'Tactics').filter((h) => h.res > 0).map((h) => h.uid)
			const got = chooseCards(g, job, `${key}:pay`, can, 1, p, `${job.title}: tap a [tactics] hero to pay 1 resource, or none to discard ${nameOf(g, self)}.`, true)
			if (!got) return 'wait'
			if (got.length) g.inst[got[0]].res -= 1
			else removeInst(g, self)
			return 'ok'
		}
		case 'hunter': {
			const can = g.encounter.slice(0, 5).filter((id) => card(id).type === 'Enemy' && !card(id).unique)
			if (can.length && !job.picks[key]) {
				g.queue.push({ kind: 'search', player: p, title: job.title, cards: can, from: 'encounter', pick: 1, to: 'name', key, rest: 'keep', must: 'put into play engaged with you' })
				return 'wait'
			}
			const id = can.length ? can[g.picked?.[0] ?? 0] : undefined
			if (id) g.encounter.splice(g.encounter.indexOf(id), 1)
			g.encounter = shuffle(g.encounter, g.rng)
			if (id) comeIn(g, id, 'engaged', p)
			else if (self != null) {
				log(g, `${job.title}: no enemy to find, so ${nameOf(g, self)} is discarded.`)
				removeInst(g, self)
			}
			return 'ok'
		}
		case 'windlord': {
			// (an empty discard pile leaves "that" as Gwaihir himself)
			const came = job.that.filter((u) => u !== job.src && g.inst[u])
			if (came.length) (g.delayed ??= []).push({ at: 'refresh', job: { title: job.title, steps: [{ s: 'toHand', to: { r: 'that' } }], i: 0, src: null, player: p, that: came, picks: {} } })
			return 'ok'
		}
		case 'knight': {
			const got = chooseCards(g, job, `${key}:foe`, staging(g).filter((i) => isEnemy(g, i.uid)).map((i) => i.uid), 1, p, `${job.title}: tap an enemy in the staging area.`)
			if (!got) return 'wait'
			if (self == null || got[0] == null) return 'ok'
			engage(g, got[0], p)
			job.attack = got[0]
			job.steps.splice(job.i + 1, 0, { s: 'quickStrike', self: true, back: true })
			return 'ok'
		}
		case 'nest': {
			const gone = job.gone
			if (self == null || !gone?.id) return 'ok'
			// "that card": from wherever it went that can still be reached
			const owner = g.players[gone.owner ?? p]
			const pile = [owner.discard, owner.hand].find((x) => x.includes(gone.id!))
			if (!pile) return 'ok'
			pile.splice(pile.lastIndexOf(gone.id), 1)
			;(g.inst[self].facedown ??= []).push(gone.id)
			log(g, `${card(gone.id).name} goes facedown under ${nameOf(g, self)}.`)
			return 'ok'
		}
		case 'honour':
		case 'hound':
		case 'honour5': {
			const u = job.hurt
			if (u == null || !g.inst[u]) return 'ok'
			const k = Math.min(what === 'honour' ? 1 : what === 'hound' ? 2 : 5, job.placed ?? 0, g.inst[u].damage)
			g.inst[u].damage -= k
			log(g, `${nameOf(g, u)}: ${k} damage cancelled.`)
			return 'ok'
		}
		case 'elfhelm': {
			const id = job.srcId!
			const can = rohanPurse(g, p)
			// (the hero tapped on the hand card pays; else ask)
			const got = can.includes(job.that[0]) ? job.that : chooseCards(g, job, `${key}:pay`, can, 1, p, `${job.title}: tap a Rohan hero to pay 1 resource.`)
			if (!got) return 'wait'
			const at = P.hand.indexOf(id)
			if (at < 0 || got[0] == null) return 'ok'
			g.inst[got[0]].res -= 1
			P.hand.splice(at, 1)
			const uid = enterFree(g, id, p)
			;(g.delayed ??= []).push({ at: g.phase === 'staging' ? 'quest' : g.phase, job: { title: job.title, steps: [{ s: 'discard', to: { r: 'that' } }], i: 0, src: null, player: p, that: [uid], picks: {} } })
			return 'ok'
		}
		case 'bofur': {
			const id = job.srcId!
			const can = handPayers(g, p, id)!
			const got = can.includes(job.that[0]) ? job.that : chooseCards(g, job, `${key}:pay`, can, 1, p, `${job.title}: tap a Spirit hero to pay 1 resource.`)
			if (!got) return 'wait'
			const at = P.hand.indexOf(id)
			if (at < 0 || got[0] == null) return 'ok'
			g.inst[got[0]].res -= 1
			g.inst[got[0]].paidRound = g.round
			P.hand.splice(at, 1)
			const uid = enterFree(g, id, p)
			g.inst[uid].exhausted = true
			g.inst[uid].committed = true
			// comes home only if this phase's quest succeeds (dropped otherwise)
			;(g.delayed ??= []).push({ at: 'questOk', job: { title: job.title, steps: [{ s: 'toHand', to: { r: 'that' } }], i: 0, src: null, player: p, that: [uid], picks: {} } })
			return 'ok'
		}
		case 'emery': {
			const at = P.hand.indexOf(job.srcId!)
			if (at < 0 || P.deck.length < 3) return 'ok'
			P.hand.splice(at, 1)
			const top = fromDeck(g, p, 3)
			const uid = enterFree(g, job.srcId!, p)
			const off = top.some((id) => /^(Tactics|Lore|Leadership)$/.test(card(id).sphere ?? ''))
			g.jobs.splice(1, 0, { title: job.title, steps: [{ s: 'ally', do: 'anyCtl' }, ...(off ? [{ s: 'discard', to: { r: 'that' } } as Step] : [])], i: 0, src: null, player: p, that: [uid], picks: {} })
			return 'ok'
		}
		case 'jeweler': {
			const at = P.hand.indexOf(job.srcId!)
			if (at < 0 || P.hand.length < 3) return 'ok'
			P.hand.splice(at, 1)
			g.jobs.splice(1, 0, { title: job.title, steps: [{ s: 'discardHand', who: 'you', n: 2 }, { s: 'ally', do: 'arrive' }], i: 0, src: null, srcId: job.srcId, player: p, that: [], picks: {} })
			return 'ok'
		}
		case 'arrive':
			enterFree(g, job.srcId!, p)
			return 'ok'
		case 'anyCtl': {
			const u = job.that[0]
			const all = active(g)
			if (u == null || g.inst[u]?.zone !== 'play' || all.length < 2) return 'ok'
			if (job.asked?.[key] == null) {
				g.queue.push({ kind: 'ask', title: job.title, text: `Who controls ${nameOf(g, u)}?`, player: p, key, options: all.map((q) => pname(g, q)) })
				return 'wait'
			}
			g.inst[u].ctl = all[Number(job.asked[key])]
			log(g, `${pname(g, g.inst[u].ctl!)} takes control of ${nameOf(g, u)}.`)
			return 'ok'
		}
		case 'bury1':
			if (job.src != null && g.inst[job.src]?.zone === 'play') removeInst(g, job.src, 'deckBottom')
			return 'ok'
		case 'sentry': {
			if (self == null) return 'ok'
			;(g.lasting ??= []).push({ src: self, uids: [self], rule: { cond: [], t: 'self', eff: [{ e: 'kw', kw: 'Sentinel' }] }, until: 'phase' })
			g.inst[self].mods.push({ stat: 'def', n: 1, until: 'phase' })
			log(g, `${nameOf(g, self)} gets sentinel and +1 [defense] until the end of the phase.`)
			return 'ok'
		}
		case 'nori': {
			const id = P.discard.pop()
			if (id) P.deck.push(id), log(g, `${card(id).name} goes to the bottom of ${P.name}'s deck.`)
			return 'ok'
		}
		case 'soldier': {
			P.soldier = { at: phaseKey(g), n: (P.soldier?.at === phaseKey(g) ? P.soldier.n : 0) + 1 }
			log(g, `The next Tactics card ${P.name} plays this phase costs ${P.soldier.n} less.`)
			return 'ok'
		}
		case 'landroval': {
			const { id, owner = p } = job.gone ?? {}
			const at = id ? g.players[owner].discard.lastIndexOf(id) : -1
			if (at < 0) return 'ok'
			g.players[owner].discard.splice(at, 1)
			const uid = enterFree(g, id!, owner)
			g.inst[uid].damage = 1
			return 'ok'
		}
		case 'fisher': {
			const a = (job.asked ??= {})
			const costs = [0, 1, 2, 3, 4, 5, 6]
			if (a.n === undefined) {
				g.queue.push({ kind: 'ask', title: job.title, text: 'Name a number: you may take a card with that cost from the top 5 cards of your deck.', player: p, key: 'n', options: costs.map(String) })
				return 'wait'
			}
			const top = P.deck.slice(0, 5)
			const can = top.filter((id) => String(card(id).cost) === String(costs[Number(a.n)]))
			if (can.length && !job.picks[key]) {
				g.queue.push({ kind: 'search', player: p, title: job.title, cards: can, from: 'deck', pick: 1, to: 'name', key, rest: 'keep', must: 'add to your hand' })
				return 'wait'
			}
			const id = can[g.picked?.[0] ?? 0]
			if (id) P.hand.push(...P.deck.splice(P.deck.indexOf(id), 1))
			log(g, id ? `${job.title}: ${card(id).name} goes to ${pname(g, p)}’s hand.` : `${job.title}: no card with that cost in the top 5.`)
			P.deck = shuffle(P.deck, g.rng)
			return 'ok'
		}
		case 'linhir': {
			const host = self == null ? undefined : g.inst[self].paidBy
			if (host == null || !g.inst[host]) return 'ok'
			for (const u of [self!, host]) g.inst[u].easy = g.round
			log(g, `${job.title}: ${nameOf(g, self!)} and ${nameOf(g, host)} don't exhaust to quest this round.`)
			return 'ok'
		}
		case 'lamp': {
			const a = (job.asked ??= {})
			const types = ['Enemy', 'Location', 'Treachery']
			if (a.n === undefined) {
				g.queue.push({ kind: 'ask', title: job.title, text: 'Name a card type. If the next encounter card revealed has it, it is discarded.', player: p, key: 'n', options: types })
				return 'wait'
			}
			g.lamp = types[Number(a.n)]
			log(g, `${job.title}: ${g.lamp} is named.`)
			return 'ok'
		}
		case 'mount': {
			if (self == null) return 'ok'
			const can = mountsFor(g, p, self)
			if (!can.length) return 'ok'
			const us = chooseCards(g, job, key, can, 1, p, `${job.title}: tap the ally that rides it.`)
			if (!us) return 'wait'
			if (!us.length) return 'ok'
			const i = g.inst[self]
			Object.assign(i, { zone: 'attached', attachedTo: us[0], mount: true, exhausted: false, damage: 0, mods: [] })
			delete i.committed
			log(g, `${nameOf(g, self)} is attached to ${nameOf(g, us[0])}.`)
			fire(g, { k: 'attached', uid: self, host: us[0] })
			return 'ok'
		}
		case 'smith': {
			const host = self == null ? undefined : g.inst[self].paidBy
			if (host == null || !g.inst[host]) return 'ok'
			const can = smithFor(g, p, host)
			if (!can.length) return 'ok'
			if (!job.picks[key]) {
				g.queue.push({ kind: 'search', player: p, title: job.title, cards: can, from: 'hand', pick: 1, to: 'name', key, rest: 'keep', note: `Tap a Weapon or Armor (hand or discard pile) to attach to ${nameOf(g, host)} for free, or take nothing.` })
				return 'wait'
			}
			const id = (g.picked ?? []).map((x) => can[x])[0]
			if (!id) return 'ok'
			if (!P.hand.includes(id)) P.hand.push(...P.discard.splice(P.discard.lastIndexOf(id), 1))
			const why = play(g, { t: 'play', player: p, hand: P.hand.lastIndexOf(id), target: host }, p)
			if (why) log(g, why)
			return 'ok'
		}
		case 'skin': {
			const can = bearsFor(g, p)
			if (!can.length) return 'ok'
			if (!job.picks[key]) {
				g.queue.push({ kind: 'search', player: p, title: job.title, cards: can, from: 'discard', pick: 1, to: 'name', key, rest: 'keep', must: 'put into play' })
				return 'wait'
			}
			const id = can[g.picked?.[0] ?? 0]
			const pile = P.discard.includes(id) ? P.discard : P.hand
			if (self == null || !pile.includes(id)) return 'ok'
			removeInst(g, self)
			pile.splice(pile.lastIndexOf(id), 1)
			enterFree(g, id, p)
			return 'ok'
		}
		case 'bear':
			if (self != null) (g.delayed ??= []).push({ at: g.phase === 'staging' ? 'quest' : g.phase, job: { title: job.title, steps: [{ s: 'rohan', do: 'home' }], i: 0, src: null, player: p, that: [self], picks: {} } })
			return 'ok'
		case 'rosie': {
			const can = Object.values(g.inst).filter((i) => i.zone === 'play' && !i.enc && card(i.id).type === 'Hero' && traitsOf(g, i.uid).includes('Hobbit')).map((i) => i.uid)
			const got = chooseCards(g, job, `${key}:hero`, can, 1, p, `${job.title}: tap a Hobbit hero.`)
			if (!got) return 'wait'
			if (self == null || !got.length) return 'ok'
			const stats = ['will', 'atk', 'def'] as const
			if (a[key] === undefined) {
				g.queue.push({ kind: 'ask', title: job.title, text: `Which of ${nameOf(g, got[0])}'s attributes?`, player: p, key, options: ['Willpower', 'Attack', 'Defense'], cards: [g.inst[got[0]].id] })
				return 'wait'
			}
			const k = stat(g, self, 'will')
			g.inst[got[0]].mods.push({ stat: stats[Number(a[key])], n: k, until: 'phase' })
			log(g, `${nameOf(g, got[0])} gets +${k} ${['willpower', 'attack', 'defense'][Number(a[key])]} until the end of the phase.`)
			return 'ok'
		}
		case 'raven': {
			const types = ['Ally', 'Attachment', 'Event', 'Side Quest', 'Player Objective']
			if (a[key] === undefined) {
				g.queue.push({ kind: 'ask', title: job.title, text: 'Name a card type.', player: p, key, options: types })
				return 'wait'
			}
			const can = active(g).filter((q) => g.players[q].deck.length)
			if (!can.length) return 'ok'
			if (!job.picks[`${key}:who`] && can.length > 1) {
				g.queue.push({ kind: 'choosePlayer', title: job.title, text: 'Whose top card?', options: can, player: p, key: `${key}:who` })
				return 'wait'
			}
			const q = job.picks[`${key}:who`]?.[0] ?? can[0]
			const id = g.players[q].deck[0]
			const named = types[Number(a[key])]
			const hit = card(id).type === named
			if (hit) g.players[q].hand.push(g.players[q].deck.shift()!)
			else fromDeck(g, q, 1)
			const what = `${card(id).name}: ${hit ? `it is the named type (${named}) and goes to ${pname(g, q)}'s hand` : `not the named type (${named}), so it is discarded`}.`
			log(g, what)
			g.queue.push({ kind: 'peek', player: p, title: job.title, cards: [id], mayBottom: false, what })
			return 'ok'
		}
	}
}
function rohan(g: Game, what: Extract<Step, { s: 'rohan' }>['do'], job: Job, key: string): 'ok' | 'wait' {
	const p = job.player
	const P = g.players[p]
	/** Cards picked from a list: null while waiting. */
	const pick = (cards: string[], from: 'deck' | 'hand' | 'encounter', k: number, note: string): string[] | null => {
		if (!job.picks[key]) {
			g.queue.push({ kind: 'search', player: p, title: job.title, cards, from, pick: k, to: 'name', key, rest: 'keep', note })
			return null
		}
		return (g.picked ?? []).map((x) => cards[x]).filter(Boolean)
	}
	switch (what) {
		case 'arrow': {
			const a = (job.asked ??= {})
			if (!a.gone) {
				a.gone = 1
				if (job.src != null && g.inst[job.src]) removeInst(g, job.src, 'victory')
			}
			const can = P.deck.slice(0, 5).filter((id) => canEnter(g, p, id))
			const got = can.length ? pick(can, 'deck', 1, 'Tap an ally to put into play, or take nothing.') : []
			if (!got) return 'wait'
			for (const id of got) enterFree(g, P.deck.splice(P.deck.indexOf(id), 1)[0], p)
			P.deck = shuffle(P.deck, g.rng)
			return 'ok'
		}
		case 'hirgon': {
			const price = (id: string) => {
				const c = costOf(g, p, id)
				return c === 'X' ? 0 : Math.max(Math.min(c, 1), c - 1)
			}
			const a = (job.asked ??= {})
			if (a.uid === undefined) {
				const can = P.hand.filter((id) => canEnter(g, p, id) && sphereOf(id) === 'Tactics' && payers(g, p, id).reduce((t, u) => t + g.inst[u].res, 0) >= price(id))
				const got = can.length ? pick(can, 'hand', 1, 'Tap a [tactics] ally to play for 1 less, or take nothing.') : []
				if (!got) return 'wait'
				const id = got[0]
				if (!id) return 'ok'
				const k = price(id)
				if (pay(g, p, id, k)) return 'ok'
				P.hand.splice(P.hand.indexOf(id), 1)
				P.played = [...(P.played ?? []), id]
				log(g, `${P.name} plays ${card(id).name} (${k}).`)
				grimaPaid(g, p, id)
				const uid = addInst(g, id, 'play', p, p)
				a.uid = uid
				startsWith(g, uid)
				fire(g, { k: 'enter', uid })
				fire(g, { k: 'played', uid, id, player: p })
			}
			const uid = Number(a.uid)
			if (!g.inst[uid]) return 'ok'
			if (a.up === undefined) {
				g.queue.push({ kind: 'ask', title: job.title, text: `Raise your threat by 1 to give ${nameOf(g, uid)} +1 [attack] and +1 [defense] this round?`, player: p, key: 'up', yes: 'Raise it', no: 'Not now' })
				return 'wait'
			}
			if (a.up) {
				raiseThreat(g, p, 1, job.title)
				g.inst[uid].mods.push({ stat: 'atk', n: 1, until: 'round' }, { stat: 'def', n: 1, until: 'round' })
			}
			return 'ok'
		}
		case 'wait': {
			const can = g.encounter.slice(0, 5).filter((id) => card(id).type === 'Enemy')
			if (can.length && !job.picks[key]) {
				g.queue.push({ kind: 'search', player: p, title: job.title, cards: can, from: 'encounter', pick: 1, to: 'name', key, rest: 'keep', must: 'put into play engaged with you' })
				return 'wait'
			}
			const id = can.length ? can[g.picked?.[0] ?? 0] : undefined
			if (id) {
				g.encounter.splice(g.encounter.indexOf(id), 1)
				g.fewer = { round: g.round, n: (g.fewer?.round === g.round ? g.fewer.n : 0) + 1 }
			} else log(g, `${job.title}: no enemy among the top 5 cards.`)
			g.encounter = shuffle(g.encounter, g.rng)
			if (id) comeIn(g, id, 'engaged', p)
			return 'ok'
		}
		case 'oath':
			g.oath = { round: g.round, players: [...(g.oath?.round === g.round ? g.oath.players : []), p] }
			log(g, `${P.name} attacks before the enemies do.`)
			return 'ok'
		case 'lothiriel': {
			if (job.src == null || !g.inst[job.src]) return 'ok'
			const mine = traitsOf(g, job.src)
			const can = P.hand.filter((id) => canEnter(g, p, id) && (card(id).traits ?? '').split('.').some((t) => mine.includes(t.trim())))
			const got = can.length ? pick(can, 'hand', 1, 'Tap an ally to put into play, questing, or take nothing.') : []
			if (!got) return 'wait'
			const id = got[0]
			if (!id) return 'ok'
			P.hand.splice(P.hand.indexOf(id), 1)
			const uid = addInst(g, id, 'play', p, p)
			startsWith(g, uid)
			Object.assign(g.inst[uid], { exhausted: true, committed: true })
			log(g, `${card(id).name} joins the quest.`)
			fire(g, { k: 'enter', uid })
			;(g.delayed ??= []).push({ at: 'quest', job: { title: job.title, steps: [{ s: 'rohan', do: 'home' }], i: 0, src: null, player: p, that: [uid], picks: {} } })
			return 'ok'
		}
		case 'home':
		case 'bury':
			for (const u of job.that) if (g.inst[u]?.zone === 'play') removeInst(g, u, what === 'bury' ? 'deckBottom' : 'deckShuffle')
			return 'ok'
		case 'muster': {
			const top = P.deck.slice(0, 10).filter((id) => canEnter(g, p, id) && /\bRohan\b/.test(card(id).traits ?? ''))
			const got = top.length ? pick(top, 'deck', 4, 'Tap up to 4 Rohan allies to put into play.') : []
			if (!got) return 'wait'
			const came: number[] = []
			for (const id of got)
				if (canEnter(g, p, id)) {
					came.push(g.next)
					enterFree(g, P.deck.splice(P.deck.indexOf(id), 1)[0], p)
				}
			P.deck = shuffle(P.deck, g.rng)
			// the refresh phase is the last of the round
			if (came.length) (g.delayed ??= []).push({ at: 'refresh', job: { title: job.title, steps: [{ s: 'rohan', do: 'leave' }], i: 0, src: null, player: p, that: came, picks: {} } })
			return 'ok'
		}
		case 'leave':
			for (const u of job.that) if (g.inst[u]?.zone === 'play') removeInst(g, u, 'discard')
			return 'ok'
		case 'swap': {
			const old = g.active
			if (old == null || !g.inst[old]) return 'ok'
			const got = chooseCards(g, job, key, staging(g).filter((i) => isLocation(g, i.uid) && !hasKw(g, i.uid, 'Immune to player card effects')).map((i) => i.uid), 1, p, `${job.title}: choose the location that becomes active.`)
			if (!got) return 'wait'
			const u = got[0]
			if (u == null) return 'ok'
			g.inst[u].zone = 'active'
			g.active = u
			toStaging(g, old)
			log(g, `${nameOf(g, u)} is the active location.`)
			fire(g, { k: 'active', uid: u })
			return 'ok'
		}
		case 'forth':
			g.forth = phaseKey(g)
			log(g, 'Rohan heroes can attack into the staging area this phase.')
			return 'ok'
		case 'outrider': {
			const got = chooseCards(g, job, key, awayFrom(g, p), 1, p, `${job.title}: choose the enemy to engage.`)
			if (!got) return 'wait'
			if (got[0] != null) engage(g, got[0], p)
			return 'ok'
		}
		case 'spill': {
			const got = chooseCards(g, job, key, spillTargets(g, p), 1, p, `${job.title}: choose the enemy that takes the excess damage.`)
			if (!got) return 'wait'
			const by = g.inst[job.src ?? -1]?.attachedTo
			if (got[0] != null && job.placed) {
				dealDamage(g, got[0], job.placed, job.title, by != null ? [by] : [])
				checkDeaths(g, by != null ? [by] : [])
			}
			return 'ok'
		}
		case 'spent':
			if (job.src != null && g.inst[job.src]) g.inst[job.src].spent = true
			return 'ok'
		case 'charge':
			for (const i of Object.values(g.inst)) {
				if (i.zone !== 'play' || !isCharacter(g, i.uid) || !traitsOf(g, i.uid).includes('Rohan') || !attachments(g, i.uid).some((a) => /\bMount\b/.test(card(a.id).traits ?? ''))) continue
				i.mods.push({ stat: 'atk', n: 3, until: 'phase' })
				log(g, `${nameOf(g, i.uid)} gets +3 [attack] until the end of the phase.`)
			}
			return 'ok'
	}
}
function lorien(g: Game, what: Extract<Step, { s: 'lorien' }>['do'], job: Job, key: string): 'ok' | 'wait' {
	const p = job.player
	const P = g.players[p]
	switch (what) {
		case 'thranduil': {
			const can = [...new Set(P.hand.filter((id) => anyMatchPlayable(g, p, id)))]
			if (!can.length) return 'ok'
			if (can.length > 1 && !job.picks[key]) {
				g.queue.push({ kind: 'search', player: p, title: job.title, cards: can, from: 'hand', pick: 1, to: 'name', key, rest: 'keep', must: 'play, with any hero\u2019s resources' })
				return 'wait'
			}
			const id = can.length > 1 ? can[g.picked![0]] : can[0]
			P.anyMatch = id
			play(g, { t: 'play', player: p, hand: P.hand.indexOf(id) }, undefined, 0)
			delete P.anyMatch
			return 'ok'
		}
		case 'cirdan': {
			const can = (P.resDrawn ?? []).filter((id, k, all) => P.hand.filter((x) => x === id).length > all.slice(0, k).filter((x) => x === id).length)
			delete P.resDrawn
			if (can.length) g.queue.push({ kind: 'search', player: p, title: `${job.title}: discard 1 of the cards just drawn`, cards: can, from: 'hand', pick: 1, to: 'discard', key, rest: 'keep' })
			return 'ok'
		}
		case 'host': {
			if (!job.left) {
				job.left = []
				for (const i of characters(g, p).filter((x) => silvanAlly(x.id))) {
					log(g, `${nameOf(g, i.uid)} returns to its owner's hand.`)
					if (i.owner === p) job.left.push(i.id)
					removeInst(g, i.uid, 'hand')
				}
			}
			const can = job.left.filter((id) => P.hand.includes(id) && freePlayable(g, p, id))
			if (!can.length) return 'ok'
			const k = `${key}:${job.left.length}`
			if (can.length > 1 && !job.picks[k]) {
				g.queue.push({ kind: 'search', player: p, title: job.title, cards: can, from: 'hand', pick: 1, to: 'name', key: k, rest: 'keep', must: 'play next, at no cost' })
				return 'wait'
			}
			const id = can.length > 1 ? can[g.picked![0]] : can[0]
			job.left.splice(job.left.indexOf(id), 1)
			play(g, { t: 'play', player: p, hand: P.hand.indexOf(id) }, p)
			// whatever that ally sets off happens before the next one
			job.i--
			return 'ok'
		}
		case 'tree': {
			const can = P.deck.slice(0, 5).filter((id) => silvanAlly(id) && freePlayable(g, p, id))
			if (can.length && !job.picks[key]) {
				g.queue.push({ kind: 'search', player: p, title: job.title, cards: can, from: 'deck', pick: 1, to: 'name', key, rest: 'shuffle', must: 'put into play' })
				return 'wait'
			}
			if (!can.length) {
				log(g, `${job.title}: no Silvan ally among the top 5 cards.`)
				P.deck = shuffle(P.deck, g.rng)
				return 'ok'
			}
			// the answer has already shuffled the deck
			const id = g.found![0]
			P.deck.splice(P.deck.indexOf(id), 1)
			const uid = addInst(g, id, 'play', p, p)
			startsWith(g, uid)
			log(g, `${P.name} puts ${card(id).name} into play.`)
			fire(g, { k: 'enter', uid })
			return 'ok'
		}
		case 'discount': {
			P.cheaper = { at: phaseKey(g), n: (P.cheaper?.at === phaseKey(g) ? P.cheaper.n : 0) + 1 }
			log(g, `The next Silvan ally ${P.name} plays this phase costs ${P.cheaper.n} less.`)
			return 'ok'
		}
		case 'wingfoot': {
			const w = job.src != null ? g.inst[job.src] : undefined
			if (!w) return 'ok'
			const types = ['Enemy', 'Location', 'Treachery']
			if (job.asked?.[key] === undefined) {
				g.queue.push({ kind: 'ask', title: job.title, text: 'Name a card type.', player: p, key, options: types })
				return 'wait'
			}
			w.named = { type: types[Number(job.asked[key])], round: g.round }
			log(g, `${nameOf(g, w.uid)}: ${P.name} names ${w.named.type.toLowerCase()}.`)
			return 'ok'
		}
		case 'nenya': {
			const her = Object.values(g.inst).find((i) => i.zone === 'play' && card(i.id).name === 'Galadriel')
			if (!her) return 'ok'
			const got = chooseCards(g, job, key, Object.values(g.inst).filter((i) => i.zone === 'play' && i.ctl != null && i.uid !== her.uid && isCharacter(g, i.uid)).map((i) => i.uid), 1, p, `${job.title}: choose the character that gets Galadriel's [willpower].`)
			if (!got) return 'wait'
			const k = stat(g, her.uid, 'will')
			for (const u of got) {
				g.inst[u].mods.push({ stat: 'will', n: k, until: 'phase' })
				log(g, `${nameOf(g, u)} gets +${k} [willpower] until the end of the phase.`)
			}
			return 'ok'
		}
		case 'vilya': {
			const a = (job.asked ??= {})
			const id = P.deck[0]
			if (!id) return 'ok'
			const bottom = () => {
				P.deck.push(P.deck.shift()!)
				log(g, `${card(id).name} goes to the bottom of the deck.`)
				return 'ok' as const
			}
			if (!a.use) {
				if (!job.picks[key]) log(g, `${job.title} reveals ${card(id).name}.`)
				if (!freePlayable(g, p, id)) return bottom()
				if (!job.picks[key]) {
					g.queue.push({ kind: 'search', player: p, title: job.title, cards: [id], from: 'deck', pick: 1, to: 'name', key, rest: 'keep', note: 'Tap the card to play it for free, or take nothing and it goes to the bottom of your deck.' })
					return 'wait'
				}
				if (!g.picked?.length) return bottom()
				a.use = 1
			}
			let target: number | undefined
			if (card(id).type === 'Attachment' && !unattached(id)) {
				const to = chooseCards(g, job, `${key}:to`, Object.keys(g.inst).map(Number).filter((u) => !attachTargetOk(g, id, u, p)), 1, p, `Attach ${card(id).name} to…`)
				if (!to) return 'wait'
				target = to[0]
			}
			P.deck.shift()
			P.hand.push(id)
			play(g, { t: 'play', player: p, hand: P.hand.length - 1, target }, p)
			return 'ok'
		}
		case 'archer': {
			const got = chooseCards(g, job, key, Object.keys(g.inst).map(Number).filter((u) => matches(g, u, { type: 'enemy' }, p) && (g.inst[u].zone === 'staging' || g.inst[u].zone === 'engaged') && !facing(g, u, p)), 1, p, `${job.title}: choose an enemy not engaged with you.`)
			if (!got) return 'wait'
			for (const u of got) dealDamage(g, u, 1, job.title, job.src != null ? [job.src] : [])
			checkDeaths(g)
			return 'ok'
		}
	}
}
/** Moves the top card into the hand to be played or offered from there; counts as this phase's one. */
function takeTop(g: Game, p: number): string {
	const P = g.players[p]
	const id = P.deck.shift()!
	P.top = { id, at: phaseKey(g), held: true }
	P.once = [...(P.once ?? []), `top:${phaseKey(g)}`]
	P.hand.push(id)
	return id
}
/** `freeFor`: played for 0 cost; the card belongs to this player. */
function play(g: Game, it: Extract<Intent, { t: 'play' }>, freeFor?: number, less?: number, payer?: number, pile = false): string | null {
	const why = cantPlay(g, it.player, it.hand, freeFor != null, pile)
	const own = freeFor ?? it.player
	if (why) return why
	const P = g.players[it.player]
	if (it.hand === TOP) {
		const top = takeTop(g, it.player)
		const err = play(g, { ...it, hand: P.hand.length - 1 }, freeFor, 0)
		if (P.top) P.top.held = false
		return err
			? (P.hand.splice(P.hand.lastIndexOf(top), 1), P.deck.unshift(top), P.once!.pop(), delete P.top, err)
			: null
	}
	if (it.hand < TOP) {
		const [id] = P.discard.splice(pileAt(it.hand), 1)
		P.hand.push(id)
		const err = play(g, { ...it, hand: P.hand.length - 1 }, freeFor, 0, undefined, true)
		if (err) {
			P.hand.pop()
			P.discard.splice(pileAt(it.hand), 0, id)
		}
		return err
	}
	if (!P.top?.held) delete P.top
	const id = P.hand[it.hand]
	const c = card(id)
	if (c.type === 'Attachment' && !unattached(id)) {
		if (it.target == null) return `Drag ${c.name} onto the card to attach it to.`
		const bad = attachTargetOk(g, id, it.target, it.player)
		if (bad) return bad
	}
	if (freeFor == null && less === undefined && !g.queue.length && discount(g, it.player, id)) {
		g.jobs.unshift({ title: c.name, steps: [{ s: 'offerLess', id }], i: 0, src: null, srcId: id, player: it.player, that: [], picks: {} })
		return null
	}
	const full = freeFor != null ? 0 : costOf(g, it.player, id, it.target ?? undefined)
	const k = full === 'X' ? full : Math.max(0, full - (less ?? 0))
	// Master Ironsmith: one hero's pool pays if it can; with more than one that can, the player taps who
	const solo = k !== 'X' && k > 0 ? payers(g, it.player, id).filter((u) => g.inst[u].res >= k).sort((a, b) => g.inst[b].res - g.inst[a].res) : []
	if (freeFor == null && payer == null && solo.length > 1 && !g.queue.length && /^(Master Ironsmith|Linhir Sea-captain)$/.test(c.name)) {
		g.jobs.unshift({ title: c.name, steps: [{ s: 'whoPays', id, less: less ?? 0, top: P.top?.id === id && !!P.top.held }], i: 0, src: null, srcId: id, player: it.player, that: [], picks: {} })
		return null
	}
	const single = payer ?? solo[0]
	const err = pay(g, it.player, id, k === 'X' ? 0 : k, payer)
	if (err) return err
	if (c.sphere === 'Tactics') delete P.soldier
	if (c.sphere === 'Lore') delete P.lore?.n[c.type]
	P.hand.splice(it.hand, 1)
	P.played = [...(P.played ?? []), id]
	if (silvanAlly(id)) delete P.cheaper
	delete P.smoke
	if (c.type === 'Attachment') delete P.tinker
	if (noldorAlly(c.id)) delete P.sea
	if (dunedainAlly(id)) delete P.heir
	if (daleAlly(id)) delete P.dale
	if (c.type === 'Ally') delete P.storm
	grimaPaid(g, it.player, id)
	// a player card's own "Doomed X" (The Wizard's Voice)
	const doomed = Number(keywordsIn(c.kw, c.text).join(' ').match(/Doomed (\d+)/i)?.[1] ?? 0)
	if (doomed) for (const q of active(g)) raiseThreat(g, q, doomed, `Doomed ${doomed}: ${c.name}`, true)
	if (oncePhase(id)) P.once = [...(P.once ?? []), `${c.name}:${phaseKey(g)}`]
	log(g, `${pname(g, it.player)} plays ${c.name}${k === 'X' ? (paysX(id) ? '' : ' (X cost: pay it by hand)') : k ? ` (${k})` : ''}.`)
	if (c.type === 'Ally') {
		const uid = addInst(g, id, 'play', it.player, own)
		if (single != null) g.inst[uid].paidBy = single
		startsWith(g, uid)
		// Man the Walls
		if (P.walls?.at === phaseKey(g)) {
			g.inst[uid].walled = g.round
			delete P.walls
		}
		fire(g, { k: 'enter', uid })
		fire(g, { k: 'played', uid, id, player: it.player })
	} else if (unattached(id)) {
		const mine = IN_PLAY_AREA.test(plain(c.text))
		const uid = addInst(g, id, mine ? 'play' : 'staging', it.player, own)
		log(g, `${c.name} waits in ${mine ? `${pname(g, it.player)}’s play area` : 'the staging area'}.`)
		fire(g, { k: 'played', uid, id, player: it.player })
	} else if (c.type === 'Attachment') {
		if (keywordsIn(c.kw, c.text).some((k) => /^Guarded/.test(k))) {
			// it waits in the staging area with its guard; its owner attaches it once it's free
			const u = addInst(g, id, 'staging', it.player, own)
			guard(g, u)
			return null
		}
		const uid = addInst(g, id, 'attached', it.player, own)
		g.inst[uid].attachedTo = it.target!
		log(g, `${c.name} is attached to ${nameOf(g, it.target!)}.`)
		trapped(g, uid, it.target!)
		fire(g, { k: 'enter', uid })
		fire(g, { k: 'attached', uid, host: it.target!, hand: it.player })
		const bare = isCharacter(g, it.target!) && attachments(g, it.target!).length === 1 ? traitsOf(g, it.target!) : undefined
		fire(g, { k: 'played', uid, id, player: it.player, ...(bare ? { bare } : {}) })
	} else {
		fire(g, { k: 'played', id, player: it.player })
		g.players[own].discard.push(id)
		const a = eventAbility(id)
		if (a) {
			const eff = effJob(g, c.name, a.body, null, it.player, { srcId: id, that: it.target != null ? [it.target] : [] })
			if (paysX(id)) eff.steps.unshift({ s: 'payX' })
			eff.steps.unshift(...costSteps(g, a.cost, null, it.player, c.name).steps)
			g.jobs.unshift(eff)
		} else g.jobs.unshift({ title: c.name, steps: [{ s: 'manual', text: plain(c.text) }], i: 0, src: null, srcId: id, player: it.player, that: [], picks: {} })
	}
	return null
}
/** Tome of Atanatar, Book of Eldacar: the events of that sphere in your discard pile that could be played right now. */
function tomeable(g: Game, p: number, sphere: string): string[] {
	const P = g.players[p]
	return [...new Set(P.discard)].filter((id) => {
		const c = card(id)
		if (c.type !== 'Event' || c.sphere !== sphere || !eventAbility(id) || abilities(c.text).some((a) => a.kind === 'response')) return false
		P.hand.push(id)
		const why = cantPlay(g, p, P.hand.length - 1)
		P.hand.pop()
		return !why
	})
}
/** Card abilities on cards in play (and their "line" index). */
export function cardAbilities(g: Game, uid: number): { line: number; a: Ability }[] {
	return R.abilitiesOf(g, uid)
		.map((a, line) => ({ line, a }))
		.filter((x) => x.a.kind === 'action' || x.a.kind === 'response')
}
const PAID_STRIKE = /While .+? is attacking or defending, pay 1 resource from .+? resource pool to give .+? \+2/i
export function cantUse(g: Game, p: number, uid: number, line: number): string | null {
	const i = g.inst[uid]
	if (!i) return 'Not in play.'
	const a = R.abilitiesOf(g, uid)[line]
	if (!a) return 'No such ability.'
	if (whilePlaying(a) || DECKED.test(a.timing ?? '') || PAID_STRIKE.test(a.body)) return 'It is offered when it happens.'
	if (g.noTrigger === g.round) return 'No Actions or Responses until the end of the round.'
	if (/^Attach Wild Stallion to an ally/i.test(a.body) && (i.mount || !mountsFor(g, i.ctl ?? p, uid).length)) return i.mount ? 'Already attached.' : 'No ally can take it.'
	if (handKind(i.id) && /into play from your hand/i.test(a.body)) return 'Use it while it is in your hand.'
	if (/^choose an enemy with engagement cost higher than your threat/i.test(a.body) && !tooStrong(g, i.ctl ?? p).length) return 'No enemy with a higher engagement cost.'
	if (/^move an Item attachment from a character you control/i.test(a.body) && !Object.values(g.inst).some((x) => itemHosts(g, i.ctl ?? p, x.uid).length)) return 'No Item to move to another character.'
	if (/^move up to 2 progress(?: tokens)? from 1 location/i.test(a.body) && (locationsOut(g).length < 2 || !locationsOut(g).some((u) => g.inst[u].progress > 0))) return 'No progress to move to another location.'
	if (/^move all progress from it to a location/i.test(a.body) && (!i.progress || !locationsOut(g).length)) return 'No progress to move to a location.'
	if (/^travel to a location without resolving/i.test(a.body) && (g.active != null || !staging(g).some((x) => typeOf(g, x.uid) === 'Location' && !R.forbidden(g, 'travel', x.uid)))) return 'No location to travel to.'
	if (/^Choose a Beorning ally with printed cost 3 or more/i.test(a.body) && !bearsFor(g, i.ctl ?? p).length) return 'No Beorning ally to bring in.'
	if (/^The engaged player discards .+ to declare an attack against the attached enemy/i.test(a.body)) {
		const foe = i.attachedTo
		if (foe == null || !facing(g, foe, p)) return 'Only the player engaged with the attached enemy can use it.'
		if (g.noAttacks === g.round || R.forbidden(g, 'beAttacked', foe) || !Object.values(g.inst).some((x) => x.zone === 'play' && isCharacter(g, x.uid) && !x.exhausted && (x.ctl === p || (hasKw(g, x.uid, 'Ranged') && !onlyEngaged(g, foe))) && !R.forbidden(g, 'attack', x.uid) && !shuns(g, foe, x.uid))) return 'Nobody can attack that enemy right now.'
	}
	if (/^heal all damage on a character\. You may discard a Condition/i.test(a.body) && !ailing(g).length) return 'Nobody is damaged or has a Condition.'
	if (R.forbidden(g, 'trigger', uid)) return `${nameOf(g, uid)} can't use its abilities.`
	if (isGuarded(g, uid)) return `${nameOf(g, uid)} is still guarded.`
	if (/Use this action only if you are playing campaign mode/i.test(a.body)) return 'Only in campaign mode.'
	if (a.phase && a.phase !== g.phase) return `Use it in the ${a.phase} phase.`
	const by = a.each || a.anyone ? p : i.ctl ?? p
	if (a.valour && !valiant(g, by)) return `Valour: your threat must be ${isDire(g) ? 80 : 40} or more.`
	const tome = /^play any \[(leadership|tactics|spirit|lore)\] event card in your discard pile/i.exec(a.body)?.[1]
	if (tome && !tomeable(g, by, tome[0].toUpperCase() + tome.slice(1).toLowerCase()).length) return 'No event in your discard pile can be played now.'
	const host = i.attachedTo != null ? g.inst[i.attachedTo] : undefined
	if (/discard X cards from your hand/i.test(a.cost ?? '') && !g.players[by].hand.length) return 'You have no card to discard.'
	if (/to commit attached character to the quest|^commit attached character to the quest/i.test(`${a.cost} ${a.body}`) && (!host || host.committed || R.forbidden(g, 'commit', host.uid))) return 'The attached character can’t commit.'
	if (/ranged attack against that enemy\. Declare attached hero as the attacker/i.test(a.body) && (!host || host.exhausted || i.exhausted || g.noAttacks === g.round || R.forbidden(g, 'attack', host.uid) || !farTargets(g, by, host.uid, 'staging').length)) return 'No ranged attack on the staging area right now.'
	if (/^Choose a Hobbit hero and an attribute/i.test(a.body) && !Object.values(g.inst).some((x) => x.zone === 'play' && !x.enc && card(x.id).type === 'Hero' && traitsOf(g, x.uid).includes('Hobbit'))) return 'There is no Hobbit hero.'
	if (/^Choose an enemy not engaged with you\. Engage/i.test(a.body) && !awayFrom(g, by).length) return 'There is no enemy to engage.'
	if (/^If you have not engaged an enemy this round, exhaust .+ to declare him as an attacker/i.test(a.body)) {
		if (g.players[by].engagedRound === g.round) return 'You have engaged an enemy this round.'
		if (i.exhausted || R.forbidden(g, 'attack', uid) || g.noAttacks === g.round || !farTargets(g, by, uid, 'away').length) return 'No enemy to attack right now.'
	}
	if (/^Put 1 \[spirit\] ally from your discard pile into play for each other hero/i.test(a.body) && (!caldaraCount(g, by, uid) || !inPiles(g, { s: 'fromPile', f: { type: 'ally', sphere: 'Spirit' }, to: 'play' }, by).length)) return 'No [spirit] ally to bring back.'
	if (a.limit && i.used?.[limitKey(i, line, a, by)]) return `Already used this ${a.limit}.`
	if (/^Play a Silvan ally from your hand\. You do not need a resource match/i.test(a.body) && !g.players[by].hand.some((id) => anyMatchPlayable(g, by, id))) return 'No Silvan ally in your hand that you can pay for.'
	if (/^Either discard a card from your hand or pay 1 resource from .+ to heal/i.test(a.body)) {
		if (!Object.values(g.inst).some((x) => x.damage && isCharacter(g, x.uid))) return 'Nobody is damaged.'
		if (!g.players[by].hand.length && !i.res) return 'You need a card in hand or a resource on this hero.'
	}
	if (/^If attached hero is not committed to the quest/i.test(a.body) && (i.exhausted || !host || host.committed || host.exhausted || R.forbidden(g, 'commit', host.uid))) return 'The attached hero can’t commit.'
	if (/^choose an Eagle ally\./i.test(a.body) && !eagles(g).length) return 'No Eagle ally in play.'
	if (/(?:^Give control of .+ to another player|^Choose another player\. That player gains control)/i.test(a.body) && active(g).length < 2) return 'There is no other player.'
	if (!costSteps(g, a.cost, uid, by, nameOf(g, uid)).ok) return `You can’t pay for that now: ${a.cost}.`
	return null
}
function useAbility(g: Game, it: Extract<Intent, { t: 'ability' }>): string | null {
	const why = cantUse(g, it.player, it.uid, it.line)
	if (why) return why
	const i = g.inst[it.uid]
	const a = R.abilitiesOf(g, it.uid)[it.line]
	const p = a.each || a.anyone ? it.player : i.ctl ?? it.player
	if (a.limit) i.used = { ...(i.used ?? {}), [limitKey(i, it.line, a, p)]: true }
	log(g, `${pname(g, p)} uses ${nameOf(g, it.uid)}.`)
	const eff = effJob(g, nameOf(g, it.uid), a.body, it.uid, p, {})
	const host = i.attachedTo
	if (host != null && eff.steps.some((s) => s.s === 'gear' && s.do === 'miruvor')) eff.picks.host = [host]
	if (!eff.steps.some((s) => s.s === 'gear' && s.do === 'hook')) eff.steps.unshift(...costSteps(g, a.cost, it.uid, p, nameOf(g, it.uid)).steps)
	g.jobs.unshift(eff)
	return null
}

// ───────────────────────────── intents ─────────────────────────────

export function migrate(g: Game) {
	g.piles ??= {}
	// games of Journey to the Cross-roads begun before the cards lay under it
	if (g.piles['Encounter deck 2'] && Object.values(g.inst).some((i) => nameOf(g, i.uid) === 'Ambush the Men of Harad')) {
		g.piles[CROSSROADS] = g.piles['Encounter deck 2']
		delete g.piles['Encounter deck 2']
	}
	g.notes ??= []
}

export function apply(state: Game, it: Intent): Game {
	return tryApply(state, it).g
}
export function tryApply(state: Game, it: Intent): { g: Game; err: string | null } {
	const g = clone(state)
	const err = step(g, it)
	if (err) return { g: state, err }
	runJobs(g)
	checkDeaths(g)
	settle(g)
	runJobs(g)
	if (g.split && !g.split.solo && g.phase === 'planning' && !g.queue.length) focus(g, g.turn)
	return { g, err: null }
}

const isWindow = (h?: Prompt) => h?.kind === 'ask' && !!h.window
/** The action happens now; the test asks again after it, with the new numbers. */
function reopen(g: Game, test: Job | undefined) {
	const rest = g.queue.splice(0).filter((q) => !isWindow(q))
	const at = test ? g.jobs.indexOf(test) : -1
	if (rest.length) g.jobs.splice(at < 0 ? g.jobs.length : at, 0, sys({ k: 'resume', queue: rest }))
}
function head(g: Game) {
	return g.queue[0]
}
function step(g: Game, it: Intent): string | null {
	const h = head(g)
	switch (it.t) {
		case 'keep': {
			if (h?.kind !== 'mulligan' || h.player !== it.player) return 'Not now.'
			const P = g.players[it.player]
			if (it.discard?.length) {
				const out = new Set(it.discard)
				if (it.mulligan || !canSiftHand(g, it.player) || [...out].some((k) => !(k in P.hand))) return 'Not now.'
				P.discard.push(...P.hand.filter((_, k) => out.has(k)))
				P.hand = P.hand.filter((_, k) => !out.has(k))
				for (let k = 0; k < out.size && P.deck.length; k++) P.hand.push(P.deck.shift()!)
				log(g, `${P.name} discards ${out.size} and draws as many (Galdor of the Havens).`)
			}
			if (it.mulligan) {
				P.deck = shuffle([...P.deck, ...P.hand], g.rng)
				P.hand = []
				for (let k = 0; k < 6 && P.deck.length; k++) P.hand.push(P.deck.shift()!)
				log(g, `${P.name} takes a mulligan.`)
			}
			P.kept = true
			g.queue.shift()
			if (!g.queue.some((q) => q.kind === 'mulligan')) afterMulligans(g)
			return null
		}
		case 'play':
			// a Fortitude test has an action window: events can be played there
			if (h && h.kind !== 'manual' && !(isWindow(h) && card(handCard(g, it.player, it.hand) ?? '').type === 'Event')) return 'Finish the open prompt first.'
			{
				const test = g.jobs[0]
				const err = play(g, it)
				if (!err && isWindow(h)) reopen(g, test)
				return err
			}
		case 'handAct': {
			// (Bofur is a Quest Action: he can also come in while characters are being committed)
			if (h && h.kind !== 'manual' && !isWindow(h) && !(h.kind === 'commit' && handKind(g.players[it.player].hand[it.hand] ?? '')?.[0] === 'bofur')) return 'Finish the open prompt first.'
			const why = cantHandAct(g, it.player, it.hand)
			if (why) return why
			const id = g.players[it.player].hand[it.hand]
			// it happens now; the open question comes back after it
			if (h && h.kind !== 'manual') g.jobs.unshift(sys({ k: 'resume', queue: g.queue.splice(0) }))
			g.jobs.unshift({ title: card(id).name, steps: [{ s: 'ally', do: handKind(id)![0] as 'elfhelm' }], i: 0, src: null, srcId: id, player: it.player, that: it.pay != null && handPayers(g, it.player, id)?.includes(it.pay) ? [it.pay] : [], picks: {} })
			return null
		}
		case 'ability':
			if (h && h.kind !== 'manual' && h.kind !== 'defend' && h.kind !== 'attack' && h.kind !== 'commit' && h.kind !== 'travel' && h.kind !== 'optEngage' && !isWindow(h)) return 'Finish the open prompt first.'
			{
				const test = g.jobs[0]
				const err = useAbility(g, it)
				if (!err && isWindow(h)) {
					reopen(g, test)
					return null
				}
				// it happens now; the open question comes back after it
				if (!err && h && h.kind !== 'manual') g.jobs.splice(1, 0, sys({ k: 'resume', queue: g.queue.splice(0) }))
				return err
			}
		case 'pass': {
			if (h) return 'Finish the open prompt first.'
			if (g.jobs.length) return 'Wait for the effects to finish.'
			if (g.phase === 'planning') {
				g.players[g.turn].passed = true
				const left = turnOrder(g).filter((q) => !g.players[q].passed)
				if (left.length) {
					g.turn = left[0]
					log(g, `${pname(g, g.turn)} plans.`)
				} else nextPhase(g, 'quest')
				return null
			}
			return 'Nothing to pass.'
		}
		case 'commit': {
			if (h?.kind !== 'commit' || h.player !== it.player) return 'Not now.'
			for (const u of it.uids) {
				const i = g.inst[u]
				if (!i || !isCharacter(g, u) || i.ctl !== it.player) return 'Commit your own characters.'
				if (!R.questReady(g, u)) return `${nameOf(g, u)} is exhausted.`
				if (R.forbidden(g, 'commit', u)) return `${nameOf(g, u)} can't commit to the quest.`
			}
			const most = R.commitMax(g)
			if (most != null && it.uids.length > most) return `Each player can commit no more than ${most} characters right now.`
			g.queue.shift()
			const tired = it.uids.filter((u) => g.inst[u].exhausted)
			for (const u of it.uids) {
				const i = g.inst[u]
				i.committed = true
				const fresh = i.came === g.round && heroes(g, it.player).some((h) => !R.isBlank(g, h) && /Allies you control do not exhaust to commit to the quest/i.test(plain(sideDef(g, h.uid).text)))
				if (!fresh && i.easy !== g.round && !(g.awake === phaseKey(g) && traitsOf(g, u).includes('Rohan')) && !R.forbidden(g, 'tireQuest', u)) i.exhausted = true
			}
			log(g, `${pname(g, it.player)} commits ${it.uids.length ? it.uids.map((u) => nameOf(g, u)).join(', ') : 'no one'} to the quest.`)
			const evs: Ev[] = it.uids.map((u) => ({ k: 'commit', uid: u }))
			for (const u of it.uids) if (g.inst[u].exhausted && !tired.includes(u)) evs.push({ k: 'exhaust', uid: u })
			if (it.uids.length) evs.push({ k: 'commitDone', player: it.player })
			g.jobs.unshift(...evs.flatMap((ev) => collect(g, ev)))
			if (!g.queue.some((q) => q.kind === 'commit')) g.jobs.push(sys({ k: 'phase', to: 'staging' }))
			return null
		}
		case 'choose': {
			if (h?.kind !== 'choose') return 'Not now.'
			if (it.uids.length < h.min || it.uids.length > h.max) return h.min === h.max ? `Choose ${h.min}.` : `Choose ${h.min}–${h.max}.`
			if (it.uids.some((u) => !h.options.includes(u))) return 'Choose one of the glowing cards.'
			g.queue.shift()
			const job = g.jobs[0]
			if (job) {
				job.picks[h.key] = it.uids
				if (h.notes) job.asked = { ...(job.asked ?? {}), [`${h.key}:at`]: h.options[it.at ?? -1] === it.uids[0] ? it.at! : h.options.indexOf(it.uids[0]) }
				job.that = it.uids
			}
			return null
		}
		case 'choosePlayer': {
			if (h?.kind !== 'choosePlayer') return 'Not now.'
			g.queue.shift()
			if (g.jobs[0]) g.jobs[0].picks[h.key] = [it.player]
			return null
		}
		case 'answer': {
			if (h?.kind !== 'ask') return 'Not now.'
			g.queue.shift()
			const job = g.jobs[0]
			if (job) job.asked = { ...(job.asked ?? {}), [h.key]: h.options ? it.pick ?? 0 : it.yes }
			return null
		}
		case 'offer': {
			if (h?.kind !== 'offer') return 'Not now.'
			const job = g.jobs[0]
			const step = job?.steps[job.i]
			if (it.id == null || !step || step.s !== 'offer') {
				g.queue.shift()
				if (job) job.picks[String(job.i)] = [1]
				return null
			}
			if (!h.cards.includes(it.id)) return 'Pick one of these events.'
			if (!g.players[h.player].hand.includes(it.id) && !topUsed(g, h.player) && topCard(g, h.player) === it.id) {
				takeTop(g, h.player)
			} else delete g.players[h.player].top
			if (step.pile) {
				const P = g.players[h.player]
				P.discard.splice(P.discard.lastIndexOf(it.id), 1)
				P.hand.push(it.id)
			}
			const hand = g.players[h.player].hand.indexOf(it.id)
			if (hand >= 0 && card(it.id).type === 'Ally') {
				g.queue.shift()
				job.picks[String(job.i)] = [1]
				g.players[h.player].hand.splice(hand, 1)
				const uid = addInst(g, it.id, 'play', h.player, h.player)
				startsWith(g, uid)
				log(g, `${pname(g, h.player)} puts ${card(it.id).name} into play.`)
				fire(g, { k: 'enter', uid })
				if (/into play from your hand, under any player['’]s control/i.test(plain(card(it.id).text ?? ''))) g.jobs.splice(1, 0, { title: card(it.id).name, steps: [{ s: 'ally', do: 'anyCtl' }], i: 0, src: null, player: h.player, that: [uid], picks: {} })
				return null
			}
			const k = costOf(g, h.player, it.id)
			const err = hand < 0 ? 'It’s no longer in your hand.' : pay(g, h.player, it.id, k === 'X' ? 0 : k)
			if (err) return err
			g.queue.shift()
			g.players[h.player].hand.splice(hand, 1)
			if (g.players[h.player].top) g.players[h.player].top!.held = false
			if (step.pile) g.players[h.player].deck.push(it.id)
			else {
				g.players[h.player].discard.push(it.id)
				tally(g, 'discard')
			}
			g.players[h.player].played = [...(g.players[h.player].played ?? []), it.id]
			grimaPaid(g, h.player, it.id)
			const c = card(it.id)
			log(g, `${pname(g, h.player)} plays ${c.name}${k === 'X' ? (paysX(it.id) ? '' : ' (X cost: pay it by hand)') : k ? ` (${k})` : ''}.`)
			const a = abilities(c.text).find((x) => x.kind === 'response') ?? eventAbility(it.id)!
			const eff = { ...effJob(g, c.name, a.body, null, h.player, { srcId: it.id, that: step.that }), attack: job.attack, who: job.who, fallen: job.fallen, runaway: job.runaway, by: job.by, gone: job.gone, placed: job.placed, ...(job.hurt != null ? { hurt: job.hurt } : {}) }
			// (paying exhausts a character, which replaces `that`)
			if (c.name === 'Expert Trackers') eff.asked = { foe: step.that[0] ?? -1 }
			if (paysX(it.id)) eff.steps.unshift({ s: 'payX' })
			eff.steps.unshift(...costSteps(g, a.cost, null, h.player, c.name).steps)
			g.jobs.splice(1, 0, eff)
			return null
		}
		case 'peek': {
			if (h?.kind !== 'peek') return 'Not now.'
			g.queue.shift()
			if (it.bottom && h.cards.length && g.encounter[0] === h.cards[0]) {
				g.encounter.push(g.encounter.shift()!)
				log(g, 'The top encounter card goes to the bottom of the deck.')
			}
			return null
		}
		case 'manualDone':
			if (h?.kind !== 'manual') return 'Not now.'
			g.queue.shift()
			return null
		case 'travel': {
			if (h?.kind !== 'travel') return 'Not now.'
			if (it.uid == null && R.mustTravel(g)) return 'The players must travel to a location.'
			if (it.uid == null && h.options.length === 1 && forcedTravel(g) === h.options[0]) return `The players must travel to ${nameOf(g, h.options[0])}.`
			g.queue.shift()
			if (it.uid != null) {
				if (!h.options.includes(it.uid)) return 'Travel to a location in the staging area.'
				const i = g.inst[it.uid]
				i.zone = 'active'
				if (g.active == null) g.active = it.uid
				else g.active2 = it.uid
				log(g, `🗺 The players travel to ${nameOf(g, it.uid)}.`)
				const tr = R.abilitiesOf(g, it.uid).find((a) => a.kind === 'travel')
				const jobs: Job[] = []
				if (tr) jobs.push(effJob(g, `Travel: ${nameOf(g, it.uid)}`, tr.body.replace(/\s*to travel here\.?$/i, '.'), it.uid, g.first, {}))
				g.jobs.unshift(...jobs, ...collect(g, { k: 'travel', uid: it.uid }), ...collect(g, { k: 'active', uid: it.uid }))
			} else log(g, 'The players don’t travel.')
			g.jobs.push(sys({ k: 'phase', to: 'encounter' }))
			return null
		}
		case 'engage': {
			if (h?.kind !== 'optEngage') return 'Not now.'
			g.queue.shift()
			if (it.uid != null) {
				if (!h.options.includes(it.uid) || g.inst[it.uid]?.zone !== 'staging') return 'Pick an enemy in the staging area.'
				log(g, `${pname(g, h.player)} chooses to engage.`)
				engage(g, it.uid, h.player, true)
			}
			// (passed: no second one either)
			else g.queue = g.queue.filter((q) => q.kind !== 'optEngage' || q.player !== h.player)
			// later optional-engagement prompts: drop enemies no longer in the staging area
			for (const q of g.queue) if (q.kind === 'optEngage') q.options = q.options.filter((u) => g.inst[u]?.zone === 'staging')
			g.queue = g.queue.filter((q) => q.kind !== 'optEngage' || q.options.length)
			return null
		}
		case 'defend': {
			if (h?.kind !== 'defend') return 'Not now.'
			if (it.uid != null && !h.options.includes(it.uid)) return 'That character can’t defend.'
			if (h.all && h.options.some((u) => u !== it.uid && !it.more?.includes(u))) return 'All of the chosen characters defend.'
			if (h.max && 1 + (it.more?.length ?? 0) > h.max) return `No more than ${h.max} defenders.`
			if (it.uid == null && mustDefend(g, h.enemy, h.player) != null) return `${nameOf(g, h.options[0])} must defend.`
			const more = it.uid == null ? [] : it.more ?? []
			if (more.length) {
				if (!h.many) return 'Only one character can defend.'
				const all = [it.uid!, ...more]
				if (new Set(all).size < all.length || all.some((u) => !h.options.includes(u))) return 'That character can’t defend.'
				if (!h.max && all.some((u) => g.inst[u].ctl !== h.player)) return 'Only your own characters can defend together.'
			}
			g.queue.shift()
			const e = g.inst[h.enemy]
			const tired: number[] = []
			if (it.uid != null) {
				for (const u of [it.uid, ...more]) {
					if (g.inst[u].exhausted) tired.push(u)
					else if (R.forbidden(g, 'tireDefend', u) || g.inst[u].tireless === phaseKey(g)) tired.push(u)
					else g.inst[u].exhausted = true
				}
				log(g, `${[it.uid, ...more].map((u) => nameOf(g, u)).join(' + ')} defend${more.length ? '' : 's'} against ${nameOf(g, h.enemy)}.`)
			} else log(g, `${nameOf(g, h.enemy)}'s attack is undefended!`)
			// shadow effects, then damage
			const jobs: Job[] = []
			for (const s of e?.shadows ?? []) {
				const sh = abilities(undefined, card(s).shadow).find((a) => a.kind === 'shadow')
				// (Tides of Fate: how strong was the attacker before this card?)
				if (sh) jobs.push(sys({ k: 'shadowWas', enemy: h.enemy }, h.player))
				log(g, `🂠 Shadow: ${card(s).name}${sh ? '' : ' (no shadow effect)'}.`)
				if (!sh) jobs.push(...collect(g, { k: 'shadowNone', uid: h.enemy }))
				if (wizardryOf(s)) jobs.push(...collect(g, { k: 'shadowWizard', uid: h.enemy, id: s, player: h.player }))
				if (sh) {
					const j = effJob(g, `Shadow: ${card(s).name}`, sh.body, null, h.player, { srcId: s, attack: h.enemy, undefended: it.uid == null, shadow: true })
					;(j as Job & { defender?: number | null }).defender = it.uid
					j.fx = 'shadow'
					jobs.push(...collect(g, { k: 'shadowFx', id: s, foe: h.enemy, player: h.player, defender: it.uid }), j, sys({ k: 'shadowRaised', enemy: h.enemy, player: h.player, defender: it.uid }, h.player))
				}
			}
			jobs.push(sys({ k: 'attackDamage', enemy: h.enemy, player: h.player, defender: it.uid, ...(more.length ? { more } : {}) }, h.player))
			const first = it.uid != null ? [it.uid, ...more].flatMap((u) => [...collect(g, { k: 'defender', uid: u, foe: h.enemy }), ...(tired.includes(u) ? [] : collect(g, { k: 'exhaust', uid: u }))]) : collect(g, { k: 'undefended', uid: h.enemy, player: h.player })
			g.jobs.unshift(...first, ...jobs)
			return null
		}
		case 'undefended': {
			if (h?.kind !== 'undefended') return 'Not now.'
			if (!h.options.includes(it.uid)) return h.among ? 'Pick one of the defenders.' : 'Pick one of the characters shown.'
			g.queue.shift()
			dealDamage(g, it.uid, h.dmg, h.among ? 'attack' : `undefended attack by ${nameOf(g, h.enemy)}`, [h.enemy], !h.among)
			trample(g, h.enemy, it.uid)
			// (one of several defenders took it)
			if (h.among) g.fight = { attackers: [h.enemy], defender: it.uid }
			checkDeaths(g, [h.enemy])
			if (h.among) g.fight = undefined
			return null
		}
		case 'attack': {
			if (h?.kind !== 'attack') return 'Not now.'
			if (it.enemy == null) {
				g.queue.shift()
				if (h.charge && g.jobs[0]) g.jobs[0].picks.chargeStop = [1]
				return null
			}
			if (!h.options.includes(it.enemy) || !isEnemy(g, it.enemy)) return 'Pick an engaged enemy.'
			if (!it.attackers.length) return 'Pick at least one attacker.'
			const p = h.player
			for (const u of it.attackers) {
				const i = g.inst[u]
				if (!i || !isCharacter(g, u) || i.exhausted) return `${i ? nameOf(g, u) : 'That card'} can’t attack.`
				if (R.forbidden(g, 'attack', u)) return `${nameOf(g, u)} can't attack.`
				if (it.enemy != null && shuns(g, it.enemy, u)) return `${nameOf(g, u)} can't attack ${nameOf(g, it.enemy)}.`
				if (i.ctl !== p && onlyEngaged(g, it.enemy)) return `Only ${pname(g, p)}'s characters can attack ${nameOf(g, it.enemy)}.`
				if (i.ctl !== p && !hasKw(g, u, 'Ranged')) return `${nameOf(g, u)} isn't yours.`
				if (aloof(g, it.enemy) && !(i.ctl === p && (rider(g, u) || (it.attackers.length === 1 && loner(g, u))))) return `${nameOf(g, it.enemy)} is in the staging area: only ${characters(g, p).filter((c) => loner(g, c.uid)).map((c) => nameOf(g, c.uid)).join(' or ')} can attack it, alone.`
				if (!aloof(g, it.enemy) && !facing(g, it.enemy, p) && !exposed(g, it.enemy) && !hasKw(g, u, 'Ranged')) return `Only Ranged characters can attack enemies engaged with another player.`
			}
			if (it.attackers.length > 1 && R.forbidden(g, 'gang', it.enemy)) return `${nameOf(g, it.enemy)} can only be attacked by one character at a time.`
			for (const u of it.attackers) if (!R.forbidden(g, 'tireAttack', u) && g.inst[u].tireless !== phaseKey(g)) g.inst[u].exhausted = true
			endAttack(g)
			if (!h.extra) g.inst[it.enemy].used = { ...(g.inst[it.enemy].used ?? {}), [hitKey(g, it.enemy, p)]: true }
			g.queue.shift()
			const enemy = it.enemy
			g.jobs.unshift(
				...it.attackers.flatMap((u) => [...collect(g, { k: 'attacker', uid: u, foe: enemy }), ...(g.inst[u].exhausted ? collect(g, { k: 'exhaust', uid: u }) : [])]),
				...collect(g, { k: 'attacked', uid: enemy, player: p }),
				sys({ k: 'playerHit', enemy, player: p, attackers: it.attackers }, p),
				// more attacks?
				...(h.charge ? [] : [sys({ k: 'playerAttacks', player: p }, p)]),
			)
			return null
		}
		case 'assign': {
			if (h?.kind !== 'assign') return 'Not now.'
			if (it.uids.length !== h.n) return `Assign all ${h.n} damage (${it.uids.length} so far).`
			const per = new Map<number, number>()
			for (const u of it.uids) per.set(u, (per.get(u) ?? 0) + 1)
			if (h.first && it.uids.some((u) => !h.first!.includes(u))) {
				const room = h.first.find((u) => g.inst[u] && (per.get(u) ?? 0) + g.inst[u].damage < stat(g, u, 'hp'))
				if (room != null) return `Archery damage goes to allies first: ${nameOf(g, room)} can take more.`
			}
			g.queue.shift()
			for (const [u, k] of per) dealDamage(g, u, k, /^Archery/.test(h.title) ? 'archery' : h.title.split(': ').slice(0, -1).join(': '))
			checkDeaths(g)
			return null
		}
		case 'search': {
			if (h?.kind !== 'search') return 'Not now.'
			if (it.picks.length > h.pick) return `Pick up to ${h.pick}.`
			if ((h.to === 'discard' || h.must) && !h.upTo && it.picks.length < h.pick) return `Pick ${h.pick}.`
			g.queue.shift()
			const job = g.jobs[0]
			if (job) job.picks[h.key] = [1]
			const ids = it.picks.map((k) => h.cards[k])
			if (h.to === 'name') {
				// only says which card: riddles, burgling
				if (h.from === 'hand' && ids.length && ids.length < h.pick) return `Pick ${h.pick}, or none.`
				g.found = ids
				g.picked = it.picks
				if (h.rest === 'shuffle') g.players[h.player].deck = shuffle(g.players[h.player].deck, g.rng)
				return null
			}
			if (h.from === 'hand' && h.to === 'play') {
				for (const id of ids) {
					const P = g.players[h.player]
					P.hand.splice(P.hand.indexOf(id), 1)
					const uid = addInst(g, id, 'play', h.player, h.player)
					startsWith(g, uid)
					log(g, `${P.name} puts ${card(id).name} into play.`)
					fire(g, { k: 'enter', uid })
					if (job) job.that = [uid]
				}
			} else if (h.from === 'hand') {
				const P = g.players[h.player]
				const gone: string[] = []
				for (const id of ids) {
					const k = P.hand.indexOf(id)
					if (k < 0) continue
					gone.push(id)
					P.hand.splice(k, 1)
					P.discard.push(id)
					tally(g, 'discard')
					log(g, `${P.name} discards ${card(id).name}.`)
				}
				handGone(g, h.player, gone)
				g.discarded = ids
			} else if (h.from === 'deck') {
				const P = g.players[h.player]
				for (const id of ids) {
					const k = P.deck.indexOf(id)
					if (k >= 0) P.deck.splice(k, 1)
					if (h.to === 'hand') P.hand.push(id)
					else {
						const uid = addInst(g, id, 'play', h.player, h.player)
						if (h.exhausted) g.inst[uid].exhausted = true
						if (g.jobs[0]) g.jobs[0].that = [uid]
						fire(g, { k: 'enter', uid })
					}
					log(g, `${P.name} takes ${card(id).name}.`)
				}
				if (h.rest !== 'keep') P.deck = shuffle(P.deck, g.rng)
			} else {
				for (const id of ids) {
					let k = g.encounter.indexOf(id)
					if (k >= 0) g.encounter.splice(k, 1)
					else if ((k = g.encDiscard.indexOf(id)) >= 0) g.encDiscard.splice(k, 1)
					else if ((k = g.victory.indexOf(id)) >= 0) g.victory.splice(k, 1)
					if (!h.reveal) comeIn(g, id, h.to === 'engaged' || h.to === 'active' ? h.to : 'staging', h.player)
				}
				// Orthanc: the others of the top cards are discarded, the deck isn't shuffled
				if (h.rest === 'discard') {
					const left = h.cards.filter((_, k) => !it.picks.includes(k))
					for (const id of left) milled(g, g.encounter.splice(g.encounter.indexOf(id), 1)[0])
					if (left.length) log(g, `Discarded: ${left.map((id) => card(id).name).join(', ')}.`)
				} else if (h.from !== 'encDiscard') g.encounter = shuffle(g.encounter, g.rng)
				// "reveal it": from the top of the deck, before anything else goes on
				if (h.reveal)
					for (const id of ids) {
						g.encounter.unshift(id)
						g.jobs.unshift(sys({ k: 'reveal', player: h.player, ...(h.to === 'engaged' ? { engage: true } : {}) }, h.player))
					}
				// "each player searches … for a different enemy"
				if (job) for (const j of g.jobs) if (j.title === job.title) for (const st of j.steps) if (st.s === 'fetchEnc' && st.differ) st.not = [...(st.not ?? []), ...ids.map((id) => card(id).name)]
			}
			return null
		}
		case 'gameOver':
			return null
		case 'manual':
			return manual(g, it.op)
	}
}

// ───────────────────────────── card tools ─────────────────────────────

function manual(g: Game, m: ManualOp): string | null {
	const I = 'uid' in m ? g.inst[m.uid] : null
	if ('uid' in m && !I) return 'That card is gone.'
	switch (m.op) {
		case 'tokens':
			I![m.what] = Math.max(0, I![m.what] + m.delta)
			log(g, `(${nameOf(g, m.uid)}: ${m.delta > 0 ? '+' : ''}${m.delta} ${m.what === 'res' ? 'resource' : m.what})`)
			if (m.what === 'damage') checkDeaths(g)
			if (m.what === 'progress') settle(g)
			return null
		case 'exhaust':
			I!.exhausted = !I!.exhausted
			log(g, `(${nameOf(g, m.uid)} ${I!.exhausted ? 'exhausted' : 'readied'})`)
			return null
		case 'mod':
			I!.mods.push({ stat: m.stat, n: m.delta, until: m.until })
			log(g, `(${nameOf(g, m.uid)}: ${m.delta > 0 ? '+' : ''}${m.delta} ${STAT_LABEL[m.stat]} until the end of the ${m.until})`)
			return null
		case 'discard':
			log(g, `(${nameOf(g, m.uid)} discarded)`)
			removeInst(g, m.uid, 'discard')
			return null
		case 'toHand':
			if (I!.enc) return 'Encounter cards don’t go to a hand.'
			log(g, `(${nameOf(g, m.uid)} returned to hand)`)
			removeInst(g, m.uid, 'hand')
			return null
		case 'toStaging':
			toStaging(g, m.uid)
			return null
		case 'engage':
			engage(g, m.uid, m.player)
			return null
		case 'activate':
			if (g.active != null && g.active !== m.uid) toStaging(g, g.active)
			I!.zone = 'active'
			g.active = m.uid
			log(g, `(${nameOf(g, m.uid)} is now the active location)`)
			return null
		case 'victory':
			log(g, `(${nameOf(g, m.uid)} to the victory display)`)
			removeInst(g, m.uid, 'victory')
			return null
		case 'shuffleIn':
			log(g, `(${nameOf(g, m.uid)} shuffled into its deck)`)
			removeInst(g, m.uid, 'deckShuffle')
			return null
		case 'attach':
			if (!g.inst[m.to] || m.to === m.uid) return 'Pick another card.'
			I!.zone = 'attached'
			I!.attachedTo = m.to
			if (g.active === m.uid) g.active = null
			log(g, `(${nameOf(g, m.uid)} attached to ${nameOf(g, m.to)})`)
			return null
		case 'control':
			I!.ctl = m.player
			if (I!.zone === 'staging') I!.zone = 'play'
			log(g, `(${pname(g, m.player)} takes control of ${nameOf(g, m.uid)})`)
			return null
		case 'threat':
			raiseThreat(g, m.player, m.delta, 'by hand')
			return null
		case 'draw':
			draw(g, m.player, m.n)
			return null
		case 'reveal':
			for (let k = 0; k < m.n; k++) g.jobs.push(sys({ k: 'reveal', player: g.first }, g.first))
			return null
		case 'discardHand': {
			const P = g.players[m.player]
			const [id] = P.hand.splice(m.index, 1)
			if (id) {
				P.discard.push(id)
				handGone(g, m.player, [id])
				log(g, `(${P.name} discards ${card(id).name})`)
			}
			return null
		}
		case 'fetch': {
			const P = g.players[m.player]
			const pile = m.from === 'deck' ? P.deck : m.from === 'discard' ? P.discard : m.from === 'encounter' ? g.encounter : m.from === 'encDiscard' ? g.encDiscard : m.from === 'victory' ? g.victory : g.piles[m.from]
			if (!pile) return 'No such pile.'
			const k = pile.indexOf(m.id)
			if (k < 0) return 'Not there.'
			if (m.from === 'discard' && /Hero/.test(card(m.id).type) && Object.values(g.inst).some((i) => /Each hero in each player's discard pile cannot leave the discard pile/i.test(plain(sideDef(g, i.uid).text)))) return 'Nightmare: heroes cannot leave the discard pile.'
			pile.splice(k, 1)
			const c = card(m.id)
			if (m.to === 'hand') P.hand.push(m.id)
			else if (m.to === 'encTop') g.encounter.unshift(m.id)
			else if (m.to === 'play') {
				if (c.back === 'player' || /Ally|Hero|Objective/.test(c.type)) addInst(g, m.id, 'play', m.player, m.player)
				else addInst(g, m.id, 'staging', null, null)
			} else if (m.to === 'engaged') {
				const u = addInst(g, m.id, 'staging', null, null)
				engage(g, u, m.player)
			} else addInst(g, m.id, 'staging', null, null)
			log(g, `(${c.name} taken from ${m.from} to ${m.to})`)
			return null
		}
		case 'advance':
			if (g.quest != null) {
				const q = g.inst[g.quest]
				q.progress = Math.max(q.progress, questPoints(g, q.uid) ?? 0)
				defeatStage(g)
			} else if (g.questDeck.length) startQuestDeck(g)
			return null
		case 'shadow':
			dealShadow(g, m.uid)
			return null
		case 'note':
			log(g, `📝 ${m.text}`)
			return null
		case 'shuffleEncDiscard':
			g.encounter = shuffle([...g.encounter, ...g.encDiscard], g.rng)
			g.encDiscard = []
			log(g, '(encounter discard shuffled into the encounter deck)')
			return null
		case 'end':
			endGame(g, m.win, m.win ? 'Declared by the players.' : 'The players concede.')
			return null
	}
}

/** Total [threat] in the staging area and [willpower] committed (for the quest meter). */
/** Battle: characters quest with their attack; Siege: with their defense. */
export const questStat = (g: Game): Stat => {
	const q = g.current ?? g.quest
	return q == null || !g.inst[q] ? 'will' : hasKw(g, q, 'Battle') ? 'atk' : hasKw(g, q, 'Siege') ? 'def' : g.battle ? 'atk' : 'will'
}
const questingWith = (g: Game, i: Inst): Stat => (i.hooked === g.round ? 'atk' : questStat(g))
export function questTotals(g: Game) {
	let will = 0
	for (const i of Object.values(g.inst)) if (i.committed && isCharacter(g, i.uid)) will += stat(g, i.uid, questingWith(g, i))
	let threat = (g.stagingBonus ?? 0) + (g.stagingDamage ?? 0) * actives(g).reduce((t, u) => t + g.inst[u].damage, 0)
	for (const i of staging(g)) {
		threat += stat(g, i.uid, 'threat')
		// The Defense of Helm's Deep
		if (i.res && /Add 1 to the total \[threat\] in the staging area for each resource token here/i.test(plain(sideDef(g, i.uid).text))) threat += i.res
	}
	// Beleaguered Hills: "reduce the total [threat] in the staging area by X, where X is the total [threat] of each engaged enemy"
	if (actives(g).some((u) => /is the active location, reduce the total \[threat\] in the staging area by X, where X is the total \[threat\] of each engaged enemy/i.test(plain(sideDef(g, u).text))))
		threat = Math.max(0, threat - inZone(g, 'engaged').reduce((t, i) => t + (isEnemy(g, i.uid) ? stat(g, i.uid, 'threat') : 0), 0))
	if (g.engagedThreat?.round === g.round) for (const i of inZone(g, 'engaged')) if (g.engagedThreat.players.includes(i.ctl!)) threat += stat(g, i.uid, 'threat')
	// Followed: its enemy's printed threat comes off while it is engaged with the card's owner
	for (const a of Object.values(g.inst)) {
		const e = a.attachedTo != null ? g.inst[a.attachedTo] : undefined
		if (e?.zone === 'engaged' && e.ctl === a.owner && /reduce the total \[threat\] in the staging area by X, where X is attached enemy's printed \[threat\]/i.test(plain(card(a.id).text))) threat = Math.max(0, threat - n(sideDef(g, e.uid).threat))
	}
	return { will, threat }
}
export type { Game }

/** The Battle of the Pelennor Fields. */
function pelennor(g: Game, what: Extract<Step, { s: 'pelennor' }>['do'], job: Job, key: string): 'ok' | 'wait' {
	switch (what) {
		case 'esquires': {
			// "The players may attach Esquire of Rohan and Esquire of Gondor to different heroes."
			const got: [string, number][] = []
			for (const name of ['Esquire of Rohan', 'Esquire of Gondor']) {
				if (!g.piles['Set aside']?.some((id) => card(id).name === name)) continue
				const opts = Object.values(g.inst).filter((i) => isCharacter(g, i.uid) && isHero(g, i.uid) && !got.some(([, u]) => u === i.uid)).map((i) => i.uid)
				const us = chooseCards(g, job, `${key}:${name}`, opts, 1, g.first, `Choose a hero for ${name}, or none.`, true)
				if (!us) return 'wait'
				if (us.length) got.push([name, us[0]])
			}
			for (const [name, to] of got) {
				const id = takeNamed(g, name)!
				const p = g.inst[to].ctl
				g.inst[addInst(g, id, 'attached', p, p)].attachedTo = to
				log(g, `${name} is attached to ${nameOf(g, to)}.`)
			}
			return 'ok'
		}
		case 'retreat':
			for (const p of turnOrder(g)) {
				const P = g.players[p]
				let k = 0
				for (; P.deck.length; ) {
					const id = P.deck.shift()!
					P.discard.push(id)
					k++
					if (card(id).type !== 'Ally' || (isUnique(id) && Object.values(g.inst).some((i) => nameOf(g, i.uid) === card(id).name))) continue
					P.discard.pop()
					addInst(g, id, 'staging', null, p)
					log(g, `${pname(g, p)} discards ${k} card${k === 1 ? '' : 's'}: ${card(id).name} is in the staging area.`)
					k = -1
					break
				}
				if (k >= 0) log(g, `${pname(g, p)} has no ally left in the deck.`)
			}
			return 'ok'
		case 'home':
			for (const i of Object.values(g.inst)) {
				if (!R.stray(g, i) || i.owner == null || g.players[i.owner].out) continue
				Object.assign(i, { zone: 'play', ctl: i.owner, exhausted: true })
				log(g, `${pname(g, i.owner)} takes control of ${nameOf(g, i.uid)}, exhausted.`)
			}
			return 'ok'
		case 'orc': {
			// Mordor Orc, dealt as a shadow card, joins the fight: it gets a shadow card and attacks after the others
			const foe = job.attack != null ? g.inst[job.attack] : undefined
			const at = foe?.shadows.indexOf(job.srcId ?? '') ?? -1
			if (at < 0) return 'ok'
			foe!.shadows.splice(at, 1)
			const p = g.combat?.player ?? job.player
			const uid = g.next
			comeIn(g, job.srcId!, 'engaged', p)
			if (g.inst[uid]?.zone !== 'engaged') return 'ok'
			dealShadow(g, uid)
			if (g.phase !== 'combat') return 'ok'
			const last = g.jobs.reduce((t, j, k) => ((j.sys?.k === 'attackDamage' || j.sys?.k === 'enemyAttack') && j.sys.player === p ? k : t), 0)
			g.jobs.splice(last + 1, 0, sys({ k: 'enemyAttack', enemy: uid, player: p }, p))
			return 'ok'
		}
		case 'fleet': {
			// campaign: Aragorn comes with the ships
			for (const pile of Object.values(g.piles)) {
				const k = pile.findIndex((id) => card(id).name === 'Aragorn' && card(id).type === 'Hero')
				if (k < 0) continue
				addInst(g, pile.splice(k, 1)[0], 'play', g.first, g.first)
				log(g, `${pname(g, g.first)} takes control of Aragorn.`)
				break
			}
			if (job.src != null) removeInst(g, job.src, 'victory')
			return 'ok'
		}
	}
}

/** The Tower of Cirith Ungol. */
function ungol(g: Game, what: Extract<Step, { s: 'ungol' }>['do'], job: Job, key: string): 'ok' | 'wait' {
	switch (what) {
		case 'chamber': {
			// "The first player loses control of the Ring-bearer, places it faceup under Topmost Chamber as a guarded objective. Then, the first player
			// attaches Last of the Company to a hero he controls and attaches The One Ring to that hero."
			const u = ringBearer(g)
			const named = (x: string) => Object.values(g.inst).find((i) => bareName(nameOf(g, i.uid)) === bareName(x))
			const us = chooseCards(g, job, key, heroes(g, g.first).filter((h) => h.uid !== u).map((h) => h.uid), 1, g.first, 'Choose the hero for Last of the Company: he carries The One Ring until the Ring-bearer is free.')
			if (!us) return 'wait'
			const by = named('Topmost Chamber')
			if (u != null && by) {
				g.taken = { by: by.uid, cards: [g.inst[u]], guarded: true }
				delete g.inst[u]
				log(g, `💍 ${card(g.taken.cards[0].id).name} is a prisoner under ${nameOf(g, by.uid)}.`)
			}
			for (const i of us.length ? [named('Last of the Company'), named('The One Ring')] : []) {
				if (!i) continue
				Object.assign(i, { zone: 'attached', attachedTo: us[0], ctl: g.first })
				log(g, `${nameOf(g, i.uid)} is attached to ${nameOf(g, us[0])}.`)
			}
			return 'ok'
		}
		case 'copy': {
			// "If there is a copy of that enemy in the staging area, discard that copy as well. If there is not, add the discarded enemy to the staging area."
			const id = g.found?.pop()
			g.found = []
			if (!id) return 'ok'
			const twin = staging(g).find((i) => isEnemy(g, i.uid) && nameOf(g, i.uid) === card(id).name)
			if (twin) {
				log(g, `There is a ${card(id).name} in the staging area: it is discarded as well.`)
				removeInst(g, twin.uid, 'discard')
				return 'ok'
			}
			const k = g.encDiscard.lastIndexOf(id)
			if (k < 0) return 'ok'
			g.encDiscard.splice(k, 1)
			comeIn(g, id, 'staging', g.first)
			return 'ok'
		}
		case 'flip': {
			const i = job.src != null ? g.inst[job.src] : undefined
			if (!i || i.side === 'B') return 'ok'
			Object.assign(i, { side: 'B', damage: 0, progress: 0, res: 0, mods: [], used: {} })
			log(g, `🔄 ${nameOf(g, i.uid)} awake: the enemy side is faceup.`)
			toStaging(g, i.uid)
			track(g, i.uid)
			fire(g, { k: 'staged', uid: i.uid })
			return 'ok'
		}
		case 'turn': {
			const p = g.combat?.player ?? job.player
			const hit = g.jobs.find((j) => j.sys?.k === 'attackDamage' && j.sys.enemy === job.attack)
			const foes = engaged(g, p).filter((i) => i.uid !== job.attack).map((i) => i.uid)
			if (!foes.length || hit?.sys?.k !== 'attackDamage') return 'ok'
			const us = chooseCards(g, job, key, foes, 1, p, 'Choose the enemy this attack is resolved against.')
			if (!us) return 'wait'
			hit.sys.defender = us[0]
			log(g, `The attack is resolved against ${nameOf(g, us[0])}.`)
			return 'ok'
		}
		case 'hand': {
			const P = g.players[job.player]
			log(g, `${pname(g, job.player)} discards ${P.hand.length} cards.`)
			tally(g, 'discard', P.hand.length)
			const gone = P.hand.splice(0)
			P.discard.push(...gone)
			handGone(g, job.player, gone)
			return 'ok'
		}
	}
}

/** Eyes added to every Fortitude test ("While Brake of Thorns is in the staging area, add (S) to each Fortitude test."). */
const moreEyes = (g: Game) => staging(g).reduce((t, i) => t + (R.isBlank(g, i) ? 0 : /\badd \((S+)\) to each Fortitude test/i.exec(plain(sideDef(g, i.uid).text))?.[1].length ?? 0), 0)
/**
 * Mount Doom: a Fortitude test. The player exhausts any number of his heroes, discards as many encounter cards as the tens digit of
 * his threat, may use actions, and passes if the heroes' [willpower] is higher than the number of Eyes.
 */
function fort(g: Game, s: Extract<Step, { s: 'fort' }>, job: Job, key: string): 'ok' | 'wait' {
	const p = job.player
	const P = g.players[p]
	if (P.out) return 'ok'
	const extra = moreEyes(g) + (s.ring && Object.values(g.inst).some((i) => nameOf(g, i.uid) === 'The One Ring' && i.exhausted) ? s.ring : 0)
	if (!job.fort) {
		const x = Math.floor(P.threat / 10) + (s.cards ?? 0)
		const can = heroes(g, p).filter((h) => !h.exhausted && !attachments(g, h.uid).some((a) => /Attached hero cannot commit to Fortitude tests/i.test(plain(card(a.id).text)))).map((h) => h.uid)
		const k = `${key}:who`
		if (!job.picks[k] && can.length) {
			g.queue.push({ kind: 'choose', player: p, title: `${job.title}: Fortitude test`, text: `Choose any number of heroes to exhaust: together they need more [willpower] than the Eyes on the top ${x} encounter card${x === 1 ? '' : 's'}${extra ? ` and ${extra} more Eye${extra === 1 ? '' : 's'}` : ''}.`, options: can, min: 0, max: can.length, key: k })
			return 'wait'
		}
		const who = (job.picks[k] ?? []).filter((u) => g.inst[u])
		for (const u of who) {
			g.inst[u].exhausted = true
			fire(g, { k: 'exhaust', uid: u })
		}
		const cards: string[] = []
		for (let c = 0; c < x; c++) {
			if (!g.encounter.length) {
				if (!g.encDiscard.length) break
				g.encounter = shuffle(g.encDiscard, g.rng)
				g.encDiscard = []
				log(g, 'The encounter discard pile is shuffled into the encounter deck.')
			}
			const id = g.encounter.shift()!
			cards.push(id)
			milled(g, id)
			tally(g, 'discard')
		}
		log(g, `Fortitude test, ${x} card${x === 1 ? '' : 's'}: ${cards.map((id) => `${card(id).name} (${card(id).eyes ?? 0})`).join(', ') || 'none'}.`)
		let eyes = cards.reduce((t, id) => t + (card(id).eyes ?? 0), 0)
		// "When Gollum is discarded during a Fortitude test, put him into play engaged with the first player. Then, choose an encounter card discarded for this test and ignore its (S) icons."
		for (const id of cards.filter((id) => /is discarded during a Fortitude test, put him into play engaged with the first player/i.test(plain(card(id).text)))) {
			const at = g.encDiscard.lastIndexOf(id)
			if (at < 0) continue
			g.encDiscard.splice(at, 1)
			comeIn(g, id, 'engaged', g.first)
			const best = cards.slice().sort((a, b) => (card(b).eyes ?? 0) - (card(a).eyes ?? 0))[0]
			eyes -= card(best).eyes ?? 0
			if (card(best).eyes) log(g, `${card(id).name}: the ${card(best).eyes === 1 ? 'Eye' : `${card(best).eyes} Eyes`} on ${card(best).name} ${card(best).eyes === 1 ? 'is' : 'are'} ignored.`)
		}
		job.fort = { who, cards, eyes }
	}
	const t = job.fort
	const will = t.who.reduce((k, u) => k + (g.inst[u] ? stat(g, u, 'will') : 0), 0)
	const eyes = t.eyes + extra
	const ok = will > eyes
	const go = `${key}:go`
	if (job.asked?.[go] == null) {
		g.queue.push({ kind: 'ask', player: p, title: `${job.title}: Fortitude test`, text: `${will} [willpower] against ${eyes} Eye${eyes === 1 ? '' : 's'}${extra ? ` (${extra} added)` : ''}: ${ok ? 'the test is passed' : 'the test fails'}. You can use actions and events now.`, key: go, options: [ok ? 'Pass the test' : 'Fail the test'], cards: t.cards, window: true })
		return 'wait'
	}
	job.fort = undefined
	tally(g, ok ? 'pass' : 'fail')
	if (!ok) P.fortFail = g.round
	log(g, `${ok ? '✔' : '✖'} Fortitude test: ${will} [willpower] against ${eyes} Eye${eyes === 1 ? '' : 's'}: ${pname(g, p)} ${ok ? 'passes' : 'fails'}.`)
	const then = ok ? s.pass : s.fail
	if (then) job.steps.splice(job.i + 1, 0, ...structuredClone(then))
	fire(g, { k: 'fort', player: p, ok })
	return 'ok'
}
/**
 * Embassy from The Dark Tower: 4 faceup player cards, highest cost first, each with the highest [threat] left among 4 encounter cards. For each pair
 * the first player discards both, or reveals the encounter card to play the player card for free (as with The Council of Elrond, he is the one who plays it).
 */
function embassy(g: Game, job: Job, key: string): 'ok' | 'wait' {
	const a = (job.asked ??= {})
	const p = g.first
	if (a.dealt == null) {
		const up: { id: string; owner: number }[] = []
		while (up.length < 4 && active(g).some((q) => g.players[q].deck.length)) for (const q of turnOrder(g)) if (up.length < 4 && g.players[q].deck.length) up.push({ id: g.players[q].deck.shift()!, owner: q })
		const threat = (id: string) => (card(id).threat === 'X' ? R.asIf(g, id, p, (u) => R.xOf(g, u)) : n(card(id).threat))
		up.sort((x, y) => n(card(y.id).cost) - n(card(x.id).cost))
		const enc = g.encounter.splice(0, up.length).sort((x, y) => threat(y) - threat(x))
		g.pairs = up.map((x, k) => ({ ...x, enc: enc[k] }))
		a.dealt = 1
		a.n = 0
		log(g, `Pairs: ${g.pairs.map((x) => `${card(x.id).name} and ${card(x.enc).name}`).join('; ')}.`)
	}
	const targets = (id: string) => Object.keys(g.inst).map(Number).filter((u) => !attachTargetOk(g, id, u, p))
	const playable = (id: string) => {
		if (card(id).type === 'Event' && eventAbility(id)?.kind !== 'action') return false
		if (card(id).type === 'Attachment' && !targets(id).length) return false
		const hand = g.players[p].hand
		hand.push(id)
		const why = cantPlay(g, p, hand.length - 1, true)
		hand.pop()
		return !why
	}
	while (g.pairs?.length) {
		const x = g.pairs[0]
		const k = `${key}:pair${a.n}`
		const drop = () => {
			g.pairs!.shift()
			a.n = Number(a.n) + 1
		}
		if (!a[`${k}:shown`]) {
			if (playable(x.id) && a[k] == null) {
				g.queue.push({ kind: 'ask', player: p, title: job.title, text: `${card(x.id).name} is paired with ${card(x.enc).name}.`, key: k, options: ['Discard both cards', `Reveal ${card(x.enc).name} to play ${card(x.id).name} for free`], cards: [x.id, x.enc] })
				return 'wait'
			}
			if (!a[k]) {
				log(g, `${card(x.id).name} and ${card(x.enc).name} are discarded.`)
				g.players[x.owner].discard.push(x.id)
				g.encDiscard.push(x.enc)
				drop()
				continue
			}
			// the encounter card first
			a[`${k}:shown`] = 1
			g.encounter.unshift(x.enc)
			job.i--
			g.jobs.unshift(sys({ k: 'reveal', player: p }, p))
			return 'ok'
		}
		if (!playable(x.id)) {
			log(g, `${card(x.id).name} can't be played any more.`)
			g.players[x.owner].discard.push(x.id)
			drop()
			continue
		}
		let target: number | undefined
		if (card(x.id).type === 'Attachment') {
			const to = chooseCards(g, job, `${k}:to`, targets(x.id), 1, p, `Attach ${card(x.id).name} to…`)
			if (!to) return 'wait'
			target = to[0]
		}
		drop()
		g.players[p].hand.push(x.id)
		play(g, { t: 'play', player: p, hand: g.players[p].hand.length - 1, target }, x.owner)
		// what it sets off comes before the next pair
		if (g.jobs[0] !== job) {
			job.i--
			return 'ok'
		}
	}
	g.pairs = undefined
	return 'ok'
}

const FEAR = 'Overcome by Fear'
/** The copy on this player's threat dial: a card in front of him. */
const fearOf = (g: Game, p: number) => Object.values(g.inst).find((i) => i.zone === 'play' && i.ctl === p && nameOf(g, i.uid) === FEAR)
/** "You" in an effect: during an attack, the defending player. */
const facingIt = (g: Game, job: Job) => (job.attack != null ? g.combat?.player ?? job.player : job.player)
/** The Passing of the Grey Company. */
function grey(g: Game, what: Extract<Step, { s: 'grey' }>['do'], job: Job) {
	const p = facingIt(g, job)
	if (what === 'setup') {
		// DragnCards lays all 4 in the staging area; those left over leave the game
		staging(g).filter((i) => nameOf(g, i.uid) === FEAR).forEach((i, k) => {
			if (k >= g.players.length) delete g.inst[i.uid]
			else Object.assign(i, { zone: 'play', ctl: k })
		})
		return log(g, `Each player has ${FEAR} on the threat dial.`)
	}
	if (what === 'fear') {
		const aside = g.piles['Set aside'] ?? []
		const at = aside.findIndex((id) => card(id).name === FEAR)
		if (at < 0 || fearOf(g, p)) return
		addInst(g, aside.splice(at, 1)[0], 'play', p, null)
		return log(g, `${pname(g, p)} attaches ${FEAR} to the threat dial.`)
	}
	if (what === 'calm') {
		const i = fearOf(g, job.player)
		if (!i) return
		delete g.inst[i.uid]
		;(g.piles['Set aside'] ??= []).push(i.id)
		return log(g, `${pname(g, job.player)} sets ${FEAR} aside.`)
	}
	if (what === 'hands')
		for (const q of active(g)) {
			const P = g.players[q]
			log(g, `${pname(g, q)} discards ${P.hand.length} card${P.hand.length === 1 ? '' : 's'}.`)
			const gone = P.hand.splice(0)
			P.discard.push(...gone)
			handGone(g, q, gone)
		}
	else if (what === 'noPlay') {
		g.players[p].noPlay = `${g.round}:${g.phase}`
		log(g, `${pname(g, p)} can't play cards this phase.`)
	} else if (job.attack != null && g.inst[job.attack]) g.inst[job.attack].solid = true
}

/** The Ring-bearer's cards leave the table (not "leaves play": The One Ring doesn't lose the game). */
/** The Wizardry effect printed on a card. */
const wizardryOf = (id: string) => abilities(card(id).text).find((a) => a.kind === 'wizardry')
/** It happens when the location is explored. `solo`: "as if he is the only player in the game" (Saruman). */
function wizardry(g: Game, id: string, p: number, solo = false): Job | null {
	const w = wizardryOf(id)
	if (!w) return null
	const job = effJob(g, `Wizardry: ${card(id).name}`, w.body, null, p, { srcId: id })
	const alone = (x: unknown): void => {
		if (!x || typeof x !== 'object') return
		const o = x as Record<string, unknown>
		if (o.who === 'each') o.who = 'you'
		if (o.by === 'each') o.by = 'you'
		if (o.s === 'assign') (o.f as Filter).ctl = 'you'
		if ((o.of as { o?: string } | undefined)?.o === 'players') {
			o.base = Number(o.base) + Number(o.mul ?? 1)
			delete o.of
		}
		Object.values(o).forEach(alone)
	}
	if (solo) {
		job.steps = structuredClone(job.steps)
		job.steps.forEach(alone)
	}
	return job
}
function roadToIsengard(g: Game, what: 'rouse' | 'staff' | 'orthanc' | 'handLimit', k: number, job: Job, key: string): 'ok' | 'wait' {
	switch (what) {
		case 'rouse': {
			// stage 2A first, then 1 encounter card for each resource there was here; the Ents still in the staging area are gone for good
			const n2 = g.inst[g.quest ?? -1]?.res ?? 0
			const was = g.jobs.length
			runStep(g, { s: 'advance', n: k }, job)
			g.jobs.splice(1 + g.jobs.length - was, 0, {
				title: 'Rouse the Ents',
				steps: [{ s: 'shuffleDiscardIn' }, { s: 'reveal', n: n2 }, { s: 'perPlayer', who: 'first', steps: [{ s: 'discard', to: { r: 'each', f: { type: 'objective', trait: 'Ent', zone: 'staging' } }, gone: true }] }],
				i: 0, src: null, player: g.first, that: [], picks: {},
			})
			return 'ok'
		}
		case 'staff': {
			const foe = Object.values(g.inst).find((i) => nameOf(g, i.uid) === 'Saruman' && isEnemy(g, i.uid))
			if (!foe) return 'ok'
			for (let c = 0; c < k; c++) dealShadow(g, foe.uid)
			g.jobs.splice(1, 0, sys({ k: 'enemyAttack', enemy: foe.uid, player: job.who ?? job.player }, job.who ?? job.player), { title: job.title, steps: [{ s: 'token', what: 'damage', to: { r: 'named', name: 'Saruman' }, n: -1 }], i: 0, src: job.src, srcId: job.srcId, player: job.player, that: [], picks: {}, sub: true })
			return 'ok'
		}
		case 'orthanc': {
			const cards = g.encounter.slice(0, k)
			if (job.picks[key] || !cards.length) return 'ok'
			g.queue.push({ kind: 'search', player: g.first, title: `${job.title}: reveal 1, the others are discarded`, cards, from: 'encounter', pick: 1, to: 'staging', key, rest: 'discard', must: 'to reveal', reveal: true })
			return 'wait'
		}
		case 'handLimit': {
			const over = g.players[job.player].hand.length - k
			if (over > 0) job.steps.splice(job.i + 1, 0, { s: 'discardHand', who: 'you', n: over })
			return 'ok'
		}
	}
}
function bearerOut(g: Game) {
	const h = ringBearer(g)
	if (h == null) return
	for (const x of [g.inst[h], ...attachments(g, h)]) hide(g, x, GONE)
	log(g, `${nameOf(g, h)} is removed from the game.`)
}
function fallenFree(g: Game, uid: number) {
	const i = g.inst[uid]
	delete i.evil
	i.zone = 'play'
	i.ctl = i.owner
}
/** Stage 2B ends: every player takes a stage 3A and his share of the staging area. */
function splitUp(g: Game, job: Job, key: string): 'ok' | 'wait' {
	const order = turnOrder(g)
	const stages = g.questDeck.filter((id) => card(id).cost === 3)
	job.asked ??= {}
	const taken: string[] = []
	for (const p of order) {
		const open = stages.filter((id) => !taken.includes(id))
		const k = `${key}:stage${p}`
		if (job.asked[k] == null) {
			if (open.length > 1) {
				g.queue.push({ kind: 'ask', title: job.title, text: `${pname(g, p)}: choose your stage 3.`, player: p, key: k, options: open.map((id) => card(id).name) })
				return 'wait'
			}
			job.asked[k] = 0
		}
		taken.push(open[Number(job.asked[k])])
	}
	// each player in turn takes one encounter card until none are left
	const pool = () => staging(g).filter((i) => i.enc && typeOf(g, i.uid) !== 'Nightmare' && job.asked![`share${i.uid}`] == null).map((i) => i.uid)
	for (let turn = 0; order.length > 1 && pool().length; turn++) {
		const k = `${key}:take${turn}`
		const p = order[turn % order.length]
		const us = chooseCards(g, job, k, pool(), 1, p, `${pname(g, p)}: move a card to your staging area.`)
		if (!us) return 'wait'
		job.asked[`share${us[0]}`] = p
	}
	const old = g.quest!
	g.questDiscard.push(g.inst[old].id)
	removeInst(g, old, 'gone')
	const cards = staging(g).filter((i) => i.enc && typeOf(g, i.uid) !== 'Nightmare').map((i) => i.uid)
	const final = g.questDeck.filter((id) => card(id).cost === 4)
	g.questDeck = final
	g.stage = 3
	const active_ = g.active
	const areas: NonNullable<Game['split']>['areas'] = {}
	order.forEach((p, k) => {
		const uid = addInst(g, taken[k], 'quest', null, null, 'B')
		areas[p] = { quest: uid, stage: 3, active: p === order[0] ? active_ : null, active2: null, current: null }
		g.inst[uid].was = 'quest'
		g.inst[uid].zone = 'away'
		g.inst[uid].area = p
		log(g, `${pname(g, p)} goes to ${card(taken[k]).name}.`)
	})
	const here = order[0]
	g.split = { here, solo: false, todo: [], areas }
	g.quest = areas[here].quest
	g.current = null
	show(g.inst[g.quest!])
	for (const uid of cards) moveToArea(g, uid, order.length > 1 ? Number(job.asked[`share${uid}`] ?? here) : here)
	// "Forced: After stage 2B is discarded, if the total [threat] in this staging area is less than 4, reveal 1 encounter card."
	for (const p of order) {
		const threat = Object.values(g.inst).filter((i) => (p === here ? i.zone === 'staging' : i.zone === 'away' && i.area === p && i.was === 'staging')).reduce((t, i) => t + stat(g, i.uid, 'threat'), 0)
		if (threat < 4) g.jobs.splice(1, 0, { title: card(taken[order.indexOf(p)]).name, steps: [{ s: 'breaking', do: 'areaThreat', n: p }], i: 0, src: null, player: p, that: [], picks: {} })
	}
	return 'ok'
}
/** Frodo's Choice is revealed: the Ring-bearer returns to this player, and his stage moves on to 4A. */
function takeFirst(g: Game, p: number, src: number | null) {
	g.first = p
	g.keepFirst = true
	for (const i of Object.values(g.inst)) {
		if (i.zone !== 'away' || i.area !== GONE) continue
		show(i)
		i.ctl = p
	}
	const h = ringBearer(g)
	if (h != null) log(g, `💍 ${nameOf(g, h)} returns under ${pname(g, p)}.`)
	if (src != null && h != null && g.inst[src]) {
		g.inst[src].zone = 'attached'
		g.inst[src].attachedTo = h
	}
	if (!questSays(g, /After Frodo's Choice is revealed at this stage, advance to stage 4A/i)) return
	const at = g.questDeck.findIndex((id) => card(id).cost === 4)
	if (at < 0) return
	g.questDeck = g.questDeck.slice(at)
	g.questDiscard.push(g.inst[g.quest!].id)
	removeInst(g, g.quest!, 'gone')
	const inQuest = g.phase === 'quest' || g.phase === 'staging'
	startQuestDeck(g)
	// "If it is your quest phase, end the phase (do not resolve the quest)."
	if (!inQuest) return
	g.jobs = g.jobs.filter((j) => !j.sys || !['reveal', 'questResolve', 'askCommit'].includes(j.sys.k))
	g.queue = g.queue.filter((q) => q.kind !== 'commit')
	for (const i of Object.values(g.inst)) i.committed = false
	g.jobs.push(sys({ k: 'phase', to: 'travel' }))
}
function breaking(g: Game, what: Breaking, k: number, job: Job, key: string): 'ok' | 'wait' {
	const p = job.player
	const here = g.split?.here ?? p
	const pickOne = (opts: number[], text: string, who = p, tag = '') => chooseCards(g, job, key + tag, opts, 1, who, text)
	const mine = () => engaged(g, p).map((i) => i.uid)
	switch (what) {
		case 'bearerOut':
			bearerOut(g)
			return 'ok'
		case 'freeEngage':
			g.freeEngage = true
			return 'ok'
		case 'noTravel':
			g.noTravel = g.round
			return 'ok'
		case 'frodoOut': {
			for (const pile of Object.values(g.piles))
				for (let i = pile.length - 1; i >= 0; i--) if (['Frodo\'s Choice', 'Seat of Seeing'].includes(card(pile[i]).name)) g.encDiscard.push(...pile.splice(i, 1))
			g.encounter.push(...shuffle(g.encDiscard, g.rng))
			g.encDiscard = []
			return 'ok'
		}
		case 'split':
			return splitUp(g, job, key)
		case 'areaThreat': {
			// (queued per area: look at that one while revealing)
			const back = g.split?.here
			focus(g, k)
			reveal(g, k)
			if (back != null) focus(g, back)
			return 'ok'
		}
		case 'discardLocation': {
			const locs = Object.values(g.inst).filter((i) => (i.zone === 'staging' || (i.zone === 'away' && i.was === 'staging')) && isLocation(g, i.uid) && !sideDef(g, i.uid).unique && !R.forbidden(g, 'leaveStaging', i.uid)).map((i) => i.uid)
			const us = pickOne(locs, 'Discard a non-unique location.')
			if (!us) return 'wait'
			if (us.length) removeInst(g, us[0], 'discard')
			return 'ok'
		}
		case 'readyPlayer': {
			const opts = active(g)
			job.asked ??= {}
			if (opts.length > 1 && job.asked[key] == null) {
				g.queue.push({ kind: 'ask', title: job.title, text: 'Ready whose heroes?', player: p, key, options: opts.map((q) => pname(g, q)) })
				return 'wait'
			}
			for (const h of heroes(g, opts[Number(job.asked[key] ?? 0)])) h.exhausted = false
			return 'ok'
		}
		case 'raiseToEngage': {
			const e = job.src != null ? g.inst[job.src] : null
			if (!e || e.zone !== 'staging') return 'ok'
			g.players[p].played = [...(g.players[p].played ?? []), 'ringBearerSetsOut']
			raiseThreat(g, p, stat(g, e.uid, 'threat'), job.title)
			engage(g, e.uid, p, true)
			return 'ok'
		}
		case 'hunter': {
			job.asked ??= {}
			if (job.asked[key] == null) {
				g.queue.push({ kind: 'ask', title: job.title, text: 'Choose one:', player: p, key, options: ['Reveal an encounter card', 'It attacks you now'] })
				return 'wait'
			}
			if (Number(job.asked[key]) === 0) g.jobs.splice(1, 0, sys({ k: 'reveal', player: p }, p))
			else if (job.src != null) g.jobs.splice(1, 0, sys({ k: 'enemyAttack', enemy: job.src, player: p }, p))
			return 'ok'
		}
		case 'mustEngage': {
			const us = pickOne(enemiesAnywhere(g).map((i) => i.uid), 'Engage an enemy to travel here.', g.first)
			if (!us) return 'wait'
			if (us.length) {
				moveToArea(g, us[0], here)
				engage(g, us[0], here)
			}
			return 'ok'
		}
		case 'smallBoost': {
			const e = job.attack != null ? g.inst[job.attack] : job.src != null ? g.inst[job.src] : null
			if (!e) return 'ok'
			const d = g.fight?.defender
			const small = d != null && !!g.inst[d] && n(sideDef(g, d).hp) < n(sideDef(g, e.uid).hp)
			e.mods.push({ stat: 'atk', n: small ? 2 : 1, until: 'phase' })
			return 'ok'
		}
		case 'growing': {
			const list = mine()
			job.asked ??= {}
			if (list.length && job.asked[key] == null) {
				g.queue.push({ kind: 'ask', title: job.title, text: 'Choose one:', player: p, key, options: ['Move an enemy to the first player', 'Doomed 2 and surge'] })
				return 'wait'
			}
			if (list.length && Number(job.asked[key]) === 0) {
				const us = pickOne(list, 'Move which enemy?')
				if (!us) return 'wait'
				moveToArea(g, us[0], g.first)
			} else {
				for (const q of active(g)) raiseThreat(g, q, 2, `Doomed: ${job.title}`)
				g.jobs.splice(1, 0, sys({ k: 'reveal', player: p }, p))
			}
			return 'ok'
		}
		case 'followFirst': {
			const u = job.attack ?? job.src
			if (u != null) (g.later ??= []).push({ enemy: u, job: { title: job.title, steps: [{ s: 'breaking', do: 'toFirst' }], i: 0, src: u, player: p, that: [], picks: {} } })
			return 'ok'
		}
		case 'toFirst':
			if (job.src != null && g.inst[job.src]) moveToArea(g, job.src, g.first)
			return 'ok'
		case 'left': {
			const to = leftOf(g, here)
			if (job.src != null && g.inst[job.src] && to !== here) moveToArea(g, job.src, to)
			return 'ok'
		}
		case 'arrows':
			g.archery = (g.archery ?? 0) + active(g).reduce((t, q) => t + characters(g, q).filter((c) => typeOf(g, c.uid) === 'Ally').length, 0)
			return 'ok'
		case 'arrowRain':
			g.archery = (g.archery ?? 0) + 6
			return 'ok'
		case 'arrowDiscard': {
			for (const q of active(g)) {
				const hand = g.players[q].hand
				const most = Math.min(hand.length, g.archery ?? 0)
				job.asked ??= {}
				const a = `${key}:${q}`
				if (most && job.asked[a] == null) {
					g.queue.push({ kind: 'ask', title: job.title, text: 'Discard cards (at random) to lower the archery total?', player: q, key: a, options: Array.from({ length: most + 1 }, (_, x) => `Discard ${x}`) })
					return 'wait'
				}
				// he picks which cards
				const x = Number(job.asked[a] ?? 0)
				if (x) {
					g.archery = Math.max(0, (g.archery ?? 0) - x)
					g.jobs.splice(1, 0, { title: job.title, steps: parseEffect(`Discard ${x} card${x === 1 ? '' : 's'} from your hand.`, { name: job.title, players: 1 }), i: 0, src: null, player: q, that: [], picks: {} })
				}
				job.asked[a] = 0
			}
			return 'ok'
		}
		case 'discord':
			g.noTrigger = g.round
			return 'ok'
		case 'fallen': {
			const us = pickOne(active(g).flatMap((q) => heroes(g, q)).filter((h) => h.uid !== ringBearer(g)).map((h) => h.uid), 'Which hero falls into evil?')
			if (!us) return 'wait'
			const h = us.length ? g.inst[us[0]] : null
			if (!h) return 'ok'
			h.evil = true
			h.committed = false
			for (let j = g.encDiscard.length - 1; j >= 0; j--)
				if (g.encDiscard[j] === job.srcId) {
					const c = addInst(g, g.encDiscard.splice(j, 1)[0], 'attached', null, null)
					g.inst[c].attachedTo = h.uid
					break
				}
			log(g, `${nameOf(g, h.uid)} has fallen into evil.`)
			moveToArea(g, h.uid, g.first)
			return 'ok'
		}
		case 'takeFirst':
			takeFirst(g, p, job.src)
			return 'ok'
		case 'areaDamage': {
			for (const q of active(g)) {
				const us = pickOne(characters(g, q).map((c) => c.uid), `Deal ${k} damage to one of your characters.`, q, `:${q}`)
				if (!us) return 'wait'
				if (us.length && !job.picks[`${key}:done${q}`]) {
					job.picks[`${key}:done${q}`] = [1]
					dealDamage(g, us[0], k, 'effect')
				}
			}
			return 'ok'
		}
		case 'toughest': {
			const en = staging(g).filter((i) => isEnemy(g, i.uid))
			const top = Math.max(0, ...en.map((i) => kwNum(g, i.uid, 'Toughness')))
			const us = pickOne(en.filter((i) => kwNum(g, i.uid, 'Toughness') === top).map((i) => i.uid), 'Engage the highest toughness enemy.', g.first)
			if (!us) return 'wait'
			if (us.length) engage(g, us[0], active(g)[0])
			return 'ok'
		}
	}
}
