// Applies the always-on rules (constants.ts) to the table: what a card's numbers, keywords, traits and text are right
// now, and what can't be done. engine.ts asks; nothing here changes the game.
import { card, n, sideOf, type Side } from '../data/data'
import { attachments, hasKw, isEnemyType, kwNum, matches, sideDef, stat } from './engine'
import { readConstant, type Act, type Amount, type Count, type Eff, type Rule, type StatKey } from './constants'
import type { Filter } from './dsl'
import { abilities, plain, sentences, type Ability } from './text'
import type { Game } from './types'

const memo = new WeakMap<Side, Rule[]>()
const textMemo = new WeakMap<Side, Ability[]>()
const printedAbilities = (s: Side) => textMemo.get(s) ?? (textMemo.set(s, abilities(s.text)), textMemo.get(s)!)
/** The always-on rules printed on a side, with the plain text of "it gains: …" unfolded. */
export function rulesOf(s: Side): Rule[] {
	const hit = memo.get(s)
	if (hit) return hit
	const out: Rule[] = []
	const add = (text0: string, cond: Rule['cond'], t?: Rule['t']) => {
		// 'Shelob … gains: "Shelob engages the first player."': her own name in the text she gets
		const nm = typeof t === 'object' ? t.name : undefined
		const text = nm ? text0.replace(new RegExp(nm.replace(/[^\w\s]/g, '.'), 'gi'), '~') : text0
		for (const a of abilities(text))
			if (a.kind === 'passive')
				for (const x of sentences(a.body))
					for (const r of readConstant(x, s.name) ?? []) {
						const rule = { ...r, cond: [...cond, ...r.cond], t: t && r.t === 'self' ? t : r.t }
						out.push(rule)
						for (const e of r.eff) if (e.e === 'text') add(e.text, rule.cond, rule.t)
					}
	}
	if (s.text && s.type !== 'Rules') {
		add(s.text, [])
		// '(Counts as a Condition attachment with the text: "Attached hero …")'
		for (const m of plain(s.text).replace(/(text:?,?) '((?:[^']|'(?=[a-z]))+)'/gi, '$1 "$2"').matchAll(/(?:counts|as)(?: as)? an? [\w ,]+ attachment with the text:?,? "([^"]+)"/gi)) {
			const cond: Rule['cond'] = [{ x: { c: 'zone', t: 'self', z: 'attached' } }]
			out.push({ cond, t: 'self', eff: [{ e: 'text', text: m[1] }] })
			add(m[1], cond)
		}
	}
	memo.set(s, out)
	return out
}
const ON = new Set(['play', 'attached', 'staging', 'active', 'engaged', 'quest'])
let depth = 0
/** Every rule in force, with its source. */
function* inForce(g: Game): Generator<{ src: number; r: Rule; uids?: number[] }> {
	for (const l of g.lasting ?? []) yield { src: l.src, r: l.rule, uids: l.uids }
	for (const i of Object.values(g.inst)) {
		if (!ON.has(i.zone) || (i.zone === 'quest' && i.side === 'A') || i.captive || isBlank(g, i)) continue
		const rs = rulesOf(sideDef(g, i.uid))
		for (const r of rs) if (r.eff.length) yield { src: i.uid, r }
	}
	yield* fromVictory(g)
}
/** "While X is in the victory display, …" on X itself: these go on when the card is there (Cleft of Cirith Ungol). */
function* fromVictory(g: Game): Generator<{ src: number; r: Rule }> {
	const here = (c: Rule['cond'][number]) => c.x.c === 'zone' && c.x.z === 'victory' && c.x.t === 'self' && !c.not
	for (const id of g.victory) for (const r of rulesOf(sideOf(id))) if (r.eff.length && r.cond.some(here)) yield { src: -1, r: { ...r, cond: r.cond.filter((c) => !here(c)) } }
}
/** Patch of Midnight: "treat the text box of each poisoned character as if it were blank (except for Traits)". */
const midnight = (g: Game) => g.active != null && /treat the text box of each poisoned character as if it were blank/i.test(sideDef(g, g.active)?.text ?? '')
/** "Treat its text box as if it were blank." */
/** Wooded Glade: "treat each non-objective attachment's text box as if it were blank". */
const inGlade = (g: Game, i: Game['inst'][number]) => i.zone === 'attached' && !i.captive && g.active != null && !/Objective/.test(sideDef(g, i.uid)?.type ?? '') && /treat each non-objective attachment's text box as if it were blank/i.test(sideDef(g, g.active)?.text ?? '')
/** Shelob's Poison: "Treat attached hero's text box as blank, except for Traits." */
const stung = (g: Game, i: Game['inst'][number]) => i.zone === 'play' && Object.values(g.inst).some((a) => a.attachedTo === i.uid && a.zone === 'attached' && /Treat attached hero's text box as blank/i.test(plain(card(a.id).text)))
/** Thrór's Key: "Treat attached location's printed text box as blank". */
const keyed = (g: Game, i: Game['inst'][number]) => (i.zone === 'staging' || i.zone === 'active') && sideDef(g, i.uid)?.type === 'Location' && Object.values(g.inst).some((a) => a.attachedTo === i.uid && a.zone === 'attached' && /Treat attached location.s printed text box as blank/i.test(sideDef(g, a.uid)?.text ?? ''))
/** Retreat from Osgiliath: a player's ally in the staging area: nobody controls it, its text is blank, it is immune to player card effects. */
export const stray = (g: Game, i: Game['inst'][number]) => i.zone === 'staging' && !i.enc && sideDef(g, i.uid).type === 'Ally'
/** Waste of Dagorlad: "While … is the active location, treat the text box of each ally as if it were blank (except for Traits)." */
const wasted = (g: Game, i: Game['inst'][number]) => i.zone === 'play' && g.active != null && !!g.inst[g.active] && /Ally/.test(sideDef(g, i.uid)?.type ?? '') && /is the active location, treat the (?:printed )?text box of each ally as if it were blank/i.test(sideDef(g, g.active)?.text ?? '')
export const isBlank = (g: Game, i: Game['inst'][number]) => stray(g, i) || wasted(g, i) || inGlade(g, i) || stung(g, i) || keyed(g, i) || i.blank === g.round || !!i.blankTill || (!!i.poison && midnight(g))
const youOf = (g: Game, src: number) => (about.at?.src === src ? about.at.p : undefined) ?? g.inst[src]?.ctl ?? g.inst[src]?.owner ?? g.first

function targetUid(g: Game, src: number, t: Rule['t'], uid: number): boolean {
	if (t === 'self') return uid === src
	if (t === 'attached') return g.inst[src]?.attachedTo === uid
	if (t === 'active') return g.active === uid || g.active2 === uid
	if (t === 'quest') return uid === (g.current ?? g.quest)
	if (typeof t === 'string') return false
	return fit(g, src, t, uid)
}
const fit = (g: Game, src: number, f: Filter, uid: number) => !(f.other && uid === src) && matches(g, uid, f, youOf(g, src))

/** What the effect being carried out just touched (set by engine.ts while it works out a number). */
export const about: { /** "Each player …": the player this card's effect is being carried out for. */ at?: { src: number; p: number }; /** Paid for X. */ x?: number; that: number[]; found: string[]; /** Progress just placed. */ placed?: number; attacker?: number; /** Cards discarded as this effect's cost. */ lost?: string[]; /** The card that has just left play (see `Job.gone`). */ gone?: { mire: number; over: number; threat?: number } } = { that: [], found: [] }
export function countOf(g: Game, src: number, c: Count, on = src): number {
	const i = g.inst[src]
	const first = g.players[g.first]
	switch (c.o) {
		case 'players':
			return g.players.filter((p) => !p.out).length
		case 'stage':
			return g.stage
		case 'onActive':
			return Object.values(g.inst).filter((i) => i.zone === 'attached' && i.attachedTo != null && (i.attachedTo === g.active || i.attachedTo === g.active2)).length
		case 'activeThreat':
			return g.active != null && g.active !== src ? stat(g, g.active, 'threat') : 0
		case 'activeDamage':
			return [g.active, g.active2].reduce<number>((t, u) => t + (u != null ? g.inst[u]?.damage ?? 0 : 0), 0)
		case 'activeProgress':
			return [g.active, g.active2].reduce<number>((t, u) => t + (u != null ? g.inst[u]?.progress ?? 0 : 0), 0)
		case 'res':
			return (g.inst[on] ?? i)?.res ?? 0
		case 'activeMire':
			return g.active != null && g.inst[g.active] ? kwNum(g, g.active, 'Mire') : 0
		case 'goneMire':
			return about.gone?.mire ?? 0
		case 'strayCost':
			return Object.values(g.inst).reduce((t, x) => t + (stray(g, x) ? n(sideDef(g, x.uid).cost) : 0), 0)
		case 'discardCopies':
			return (g.players[youOf(g, src)]?.discard ?? []).filter((id) => i && sideOf(id).name === sideOf(i.id).name).length
		case 'discardAllies':
			return (g.players[youOf(g, src)]?.discard ?? []).filter((id) => sideOf(id).type === 'Ally').length
		case 'hpLeft':
			return i ? stat(g, src, 'hp') - i.damage : 0
		case 'goneThreat':
			return about.gone?.threat ?? 0
		case 'placed':
			return about.placed ?? 0
		case 'hostStat':
			return i?.attachedTo != null ? stat(g, i.attachedTo, c.stat) : 0
		case 'attacking':
			return (g.fight?.attackers ?? []).filter((u) => matches(g, u, { type: 'character', trait: c.trait }, youOf(g, src))).length
		case 'kinds':
			return Math.min(3, new Set(attachments(g, on).filter((a) => card(a.id).back === 'player').map((a) => card(a.id).name)).size)
		case 'spheres':
			return new Set(Object.values(g.inst).filter((x) => ON.has(x.zone) && fit(g, src, c.f, x.uid)).map((x) => card(x.id).sphere)).size
		case 'under':
			return (g.piles[`Under ${c.name ?? sideDef(g, src).name}`] ?? []).length
		case 'excess':
			return about.gone?.over ?? 0
		case 'resOn': {
			const want = c.name.toLowerCase().replace(/^the /, '')
			return Object.values(g.inst).reduce((t, x) => t + (ON.has(x.zone) && sideDef(g, x.uid).name.toLowerCase().replace(/^the /, '') === want ? x.res : 0), 0)
		}
		case 'hostRes':
			return i?.attachedTo != null ? g.inst[i.attachedTo]?.res ?? 0 : 0
		case 'damage':
			return (g.inst[on] ?? i)?.damage ?? 0
		case 'progress':
			return i?.progress ?? 0
		case 'questProgress':
			return g.quest != null ? g.inst[g.quest]?.progress ?? 0 : 0
		case 'questRes':
			return g.quest != null ? g.inst[g.quest]?.res ?? 0 : 0
		case 'mostOf':
			return Math.max(0, ...g.players.map((_, p) => Object.values(g.inst).filter((x) => x.ctl === p && x.zone === 'play' && matches(g, x.uid, c.f, p)).length))
		case 'x':
			return about.x != null && src < 0 ? about.x : xOf(g, src)
		case 'that': {
			const u = c.of === 'attacker' ? (about.attacker != null && g.inst[about.attacker] ? about.attacker : undefined) : about.that.find((u) => g.inst[u])
			return u == null ? 0 : c.stat === 'cost' ? n(sideDef(g, u).cost) : c.printed ? n((sideDef(g, u) as unknown as Record<string, number | string | undefined>)[c.stat]) : stat(g, u, c.stat)
		}
		case 'found': {
			const id = about.found[about.found.length - 1]
			const s = id ? sideOf(id) : undefined
			// a printed X ("X is the number of players")
			if (s && c.stat !== 'cost' && (s as unknown as Record<string, unknown>)[c.stat] === 'X') return asIf(g, id, g.first, (u) => xOf(g, u))
			return s ? n(c.stat === 'cost' ? s.cost : (s as unknown as Record<string, number | string | undefined>)[c.stat]) : 0
		}
		case 'lost':
			return (about.lost ?? []).reduce((t, id) => t + n(sideOf(id).cost), 0)
		case 'binnedCost': {
			const id = g.binned ? g.binned[g.binned.length - 1] : about.found[about.found.length - 1]
			return id ? n(sideOf(id).cost) : 0
		}
		case 'poison':
			return (g.inst[on] ?? i)?.poison ?? 0
		case 'binnedEvents':
			return (g.binned ?? []).filter((id) => sideOf(id).type === 'Event').length
		case 'poisonAll':
			return Object.values(g.inst).reduce((t, x) => t + (x.poison ?? 0), 0)
		case 'discardCost':
			return (g.discarded ?? []).reduce((t, id) => t + n(sideOf(id).cost), 0)
		case 'hand':
			return g.players[youOf(g, src)]?.hand.length ?? 0
		case 'firstHand':
			return first?.hand.length ?? 0
		case 'vp':
			return g.victory.reduce((k, id) => k + n(sideOf(id).vp), 0)
		case 'yourTens':
			return Math.floor((g.players[youOf(g, src)]?.threat ?? 0) / 10)
		case 'firstTens':
			return Math.floor((first?.threat ?? 0) / 10)
		case 'topThreat':
			return Math.max(0, ...g.players.filter((p) => !p.out).map((p) => p.threat))
		case 'highThreat':
			return g.players.filter((p) => !p.out && p.threat >= c.n).length
		case 'pursuit':
			return g.pursuit ?? 0
		case 'pursuitTens':
			return Math.floor((g.pursuit ?? 0) / 10)
		case 'attached': {
			const at = c.host ? i?.attachedTo ?? on : on
			return attachments(g, at).filter((a) => fit(g, src, { ...c.f, other: undefined }, a.uid)).length
		}
		case 'victory':
			return g.victory.filter((id) => printed(sideOf(id), c.f) || (card(id).B && printed(card(id).B!, c.f))).length
		case 'cards':
			return Object.values(g.inst).reduce((t, x) => (ON.has(x.zone) && fit(g, src, c.f, x.uid) ? t + (c.f.ctl === 'you' && c.f.trait && countsTwice(g, x.uid, c.f.trait) ? 2 : 1) : t), 0)
	}
}
const countsTwice = (g: Game, uid: number, trait: string) => [...on(g, uid, 'twice', true)].some(({ e }) => e.e === 'twice' && e.trait === trait)
/** Does a card that isn't in play fit, going by what's printed? */
export function printed(c: Side, f: Filter): boolean {
	if (f.name && c.name.toLowerCase().replace(/^the /, '') !== f.name.toLowerCase().replace(/^the /, '')) return false
	if (f.trait && !f.trait.split('|').some((x) => (c.traits ?? '').split('.').some((y) => y.trim() === x))) return false
	if (f.unique && !c.unique) return false
	if (f.common && c.unique) return false
	const t = c.type
	if (f.type === 'character') return /Ally|Hero/.test(t)
	if (f.type === 'enemy') return isEnemyType(t)
	if (f.type && f.type !== 'card') return t.toLowerCase().includes(f.type)
	return true
}
export const amountOf = (g: Game, src: number, a: Amount, on = src): number => Math.min(a.max ?? Infinity, a.base + (a.per ?? 0) * g.players.filter((p) => !p.out).length + (a.of ? (a.mul ?? 1) * countOf(g, src, a.of, on) : 0) + (a.plus ? amountOf(g, src, a.plus, on) : 0))

/** Are a rule's conditions met? */
export function holds(g: Game, src: number, r: Pick<Rule, 'cond'>): boolean {
	return r.cond.every(({ x, not }) => {
		const some = (test: (uid: number) => boolean, t: Rule['t']) => {
			if (t === 'self') return !!g.inst[src] && test(src)
			if (t === 'attached') {
				const a = g.inst[src]?.attachedTo
				return a != null && !!g.inst[a] && test(a)
			}
			return Object.values(g.inst).some((i) => targetUid(g, src, t, i.uid) && test(i.uid))
		}
		const ok = (() => {
			switch (x.c) {
				case 'sideNow':
					return !!g.inst[src]?.committed && g.current != null && !!g.inst[g.current] && card(g.inst[g.current].id).type === 'Side Quest'
				case 'noActive':
					return g.active == null
				case 'activeAtt':
					return Object.values(g.inst).some((i) => i.zone === 'attached' && i.attachedTo === g.active && g.active != null)
				case 'idle':
					return g.players.some((p, k) => !p.out && !Object.values(g.inst).some((i) => i.zone === 'engaged' && i.ctl === k))
				case 'sieged':
					return (g.lastQuest?.enemy ?? 0) > 0
				case 'undefended':
				case 'did':
				case 'found':
				case 'fighter':
				case 'cmp':
					// about the effect being carried out: engine.ts `jobCond()`
					return false
				case 'phase':
					return g.phase === x.phase
				case 'hands': {
					const hs = g.players.filter((p) => !p.out).map((p) => (x.op === '>=' ? p.hand.length >= x.n : p.hand.length <= x.n))
					return x.who === 'any' ? hs.some(Boolean) : hs.every(Boolean)
				}
				case 'stage':
					return n(sideDef(g, g.current ?? g.quest ?? -1)?.cost) === x.n
				case 'holds':
					return some((u) => attachments(g, u).some((a) => sideDef(g, a.uid).name.toLowerCase().replace(/^the /, '') === x.name.toLowerCase().replace(/^the /, '')), x.t)
				case 'decksEmpty':
					return !g.encounter.length && (!x.both || !g.encDiscard.length)
				case 'free':
					return !Object.values(g.inst).some((i) => i.guards === src)
				case 'threat': {
					const ts = x.who === 'any' ? g.players.filter((p) => !p.out).map((p) => p.threat) : [g.players[x.who === 'first' ? g.first : x.who === 'defending' ? g.combat?.player ?? youOf(g, src) : youOf(g, src)]?.threat ?? 0]
					return ts.some((t) => (x.op === '>=' ? t >= x.n : t <= x.n))
				}
				case 'count': {
					const k = countOf(g, src, x.of) - (x.per ?? 0) * g.players.filter((p) => !p.out).length
					return x.op === '>=' ? k >= x.n : x.op === '<=' ? k <= x.n : k === x.n
				}
				case 'fort': {
					const failed = (p: number) => g.players[p]?.fortFail === g.round
					return x.who === 'any' ? g.players.some((_, p) => failed(p)) : failed(x.who === 'defending' ? g.combat?.player ?? youOf(g, src) : youOf(g, src))
				}
				case 'hidFail': {
					const p = x.who === 'defending' ? g.combat?.player ?? youOf(g, src) : youOf(g, src)
					const f = g.players[p]?.hidFail
					return !!f && f.round === g.round && (x.when === 'round' || f.phase === g.phase || (f.phase === 'staging' && g.phase === 'quest') || (f.phase === 'quest' && g.phase === 'staging'))
				}
				case 'zone': {
					if (x.z === 'victory') return typeof x.t === 'object' ? g.victory.some((id) => printed(sideOf(id), x.t as Filter)) : false
					if (x.z === 'quest') return some((u) => u === (g.current ?? g.quest), x.t)
					return some((u) => (x.z === 'play' ? ON.has(g.inst[u].zone) : g.inst[u].zone === x.z), x.t)
				}
				case 'is':
					return some((u) => matches(g, u, { ...x.f, ctl: undefined }, youOf(g, src)), x.t)
				case 'topDiscard': {
					const top = g.players[youOf(g, src)]?.discard.at(-1)
					return !!top && card(top).type.toLowerCase() === x.type
				}
				case 'kw':
					return some((u) => hasKw(g, u, x.kw), x.t)
				case 'foe':
					return g.fight?.defender != null && !!g.inst[g.fight.defender] && matches(g, g.fight.defender, x.f, youOf(g, src))
				case 'attackerAbove': {
				const a = g.fight?.attackers[0]
				return a != null && !!g.inst[a] && stat(g, a, 'eng') > (g.players[youOf(g, src)]?.threat ?? 0)
			}
			case 'engagedAbove': {
					const p = youOf(g, src)
					return Object.values(g.inst).some((i) => i.zone === 'engaged' && i.ctl === p && stat(g, i.uid, 'eng') > (g.players[p]?.threat ?? 0))
				}
			case 'foeAbove': {
					const d = g.fight?.defender
					return d != null && !!g.inst[d] && stat(g, d, 'eng') > (g.players[youOf(g, src)]?.threat ?? 0)
				}
				case 'state':
					return some((u) => {
						const i = g.inst[u]
						switch (x.s) {
							case 'exhausted':
								return i.exhausted
							case 'ready':
								return !i.exhausted
							case 'damaged':
								return i.damage > 0
							case 'questing':
								return !!i.committed
							case 'attacking':
								return g.fight?.attackers.includes(u) ?? false
							case 'defending':
								return g.fight?.defender === u
						}
					}, x.t)
			}
		})()
		return not ? !ok : ok
	})
}
/** Effects on one card right now. `own`: only rules aimed at the card itself or what it's attached to (avoids going round in circles). */
function* on(g: Game, uid: number, want: Eff['e'], own = false): Generator<{ src: number; e: Eff }> {
	if (depth > 3) return
	depth++
	try {
		for (const { src, r, uids } of inForce(g)) {
			if (!r.eff.some((e) => e.e === want)) continue
			if (uids ? !uids.includes(uid) : own && typeof r.t === 'object') continue
			if (!uids && (!targetUid(g, src, r.t, uid) || !holds(g, src, r))) continue
			for (const e of r.eff) if (e.e === want) yield { src, e }
		}
	} finally {
		depth--
	}
}
export function statBonus(g: Game, uid: number, s: StatKey): number {
	let v = 0
	// Star Brooch: nothing takes willpower away
	const held = s === 'will' && forbidden(g, 'lowerWill', uid)
	for (const { src, e } of on(g, uid, 'stat'))
		if (e.e === 'stat' && e.stat === s) {
			const k = amountOf(g, src, e.n, uid)
			v += held ? Math.max(0, k) : k
		}
	return v
}
/** How much progress a card can get each round, if there's a limit. */
export function cap(g: Game, uid: number): number | null {
	for (const { src, e } of on(g, uid, 'cap', true)) if (e.e === 'cap') return amountOf(g, src, e.n)
	return null
}
/** "Cannot take more than 3 damage each round." */
export function hurtCap(g: Game, uid: number): number | null {
	for (const { e } of on(g, uid, 'hurtCap', true)) if (e.e === 'hurtCap') return e.n
	return null
}
/** "No more than 1 damage can be healed from each character each round." */
export function healCap(g: Game, uid: number): number | null {
	for (const { e } of on(g, uid, 'healCap')) if (e.e === 'healCap') return e.n
	return null
}
/** "Any time players would place progress here, discard that many encounter cards instead." */
export function mills(g: Game, uid: number): boolean {
	for (const { e } of on(g, uid, 'mill', true)) return e.e === 'mill'
	return false
}
export const definesX = (s?: Side | null) => !!s && rulesOf(s).some((r) => r.x)
/** The value of X printed on a card ("X is the number of players"). */
export function xOf(g: Game, uid: number): number {
	if (depth > 3) return 0
	depth++
	try {
		const rs = rulesOf(sideDef(g, uid)).filter((r) => r.x)
		const r = rs.find((r) => r.cond.length && holds(g, uid, r)) ?? rs.find((r) => !r.cond.length)
		return r ? Math.max(0, amountOf(g, uid, r.x!)) : 0
	} finally {
		depth--
	}
}
export function kwGains(g: Game, uid: number): { gain: string[]; lose: string[] } {
	const gain: string[] = []
	const lose: string[] = []
	for (const { e } of on(g, uid, 'kw')) if (e.e === 'kw') (e.lose ? lose : gain).push(e.kw)
	return { gain, lose }
}
export const traitGains = (g: Game, uid: number): string[] => [...on(g, uid, 'trait', true)].map(({ e }) => (e.e === 'trait' ? e.trait : ''))
export const icons = (g: Game, uid: number): string[] => [...on(g, uid, 'icon')].map(({ e }) => (e.e === 'icon' ? e.sphere : ''))
/** A card's abilities: printed, then gained ("While in the staging area, it gains: …"). */
export function abilitiesOf(g: Game, uid: number): Ability[] {
	if (g.inst[uid].captive) return []
	const own = isBlank(g, g.inst[uid]) ? [] : printedAbilities(sideDef(g, uid))
	let more: Ability[] | null = null
	for (const { e } of on(g, uid, 'text')) if (e.e === 'text') more = [...(more ?? []), ...abilities(e.text.replace(/~/g, sideDef(g, uid).name)).filter((a) => a.kind !== 'passive')]
	// Knight of Minas Tirith: 'If each of your heroes has a printed [tactics] hero resource icon, … gains: "…"'
	const gift = own.length ? /^If each of your heroes has a printed \[(\w+)\] hero resource icon, .+? gains: "(.+)"$/i.exec(plain(sideDef(g, uid).text)) : null
	if (gift && Object.values(g.inst).every((h) => h.zone !== 'play' || h.enc || h.ctl !== g.inst[uid].ctl || !/Hero/.test(card(h.id).type) || card(h.id).sphere?.toLowerCase() === gift[1].toLowerCase())) more = [...(more ?? []), ...giftOf(gift[2])]
	return more ? [...own, ...more] : own
}
const gifts = new Map<string, Ability[]>()
const giftOf = (t: string) => gifts.get(t) ?? gifts.set(t, abilities(t).filter((a) => a.kind !== 'passive')).get(t)!
/** Is this forbidden for a card right now? */
export function forbidden(g: Game, act: Act, uid: number): boolean {
	// Man the Walls
	if (act === 'commit' && g.inst[uid]?.walled === g.round) return true
	for (const { e } of on(g, uid, 'no')) if (e.e === 'no' && e.act === act) return true
	return false
}
/** Ready to commit to the quest (Lindon Navigator may while exhausted). */
export const questReady = (g: Game, uid: number) => !g.inst[uid].exhausted || forbidden(g, 'readyToQuest', uid)
/** …and for a player. */
export function barred(g: Game, act: Act, p: number): boolean {
	for (const { src, r } of inForce(g)) if (forPlayer(g, src, r, p) && r.eff.some((e) => e.e === 'no' && e.act === act) && holds(g, src, r)) return true
	return false
}
const forPlayer = (g: Game, src: number, r: Rule, p: number) => r.t === 'players' || (r.t === 'you' && youOf(g, src) === p) || (r.t === 'first' && p === g.first)
export function extra(g: Game, what: 'draw' | 'reveal', p: number): number {
	let k = 0
	for (const { src, r } of inForce(g)) for (const e of r.eff) if (e.e === 'extra' && e.what === what && forPlayer(g, src, r, p) && holds(g, src, r)) k += e.n * (e.per ? g.players.filter((q) => !q.out).length : 1)
	return k
}
export function extraRes(g: Game, uid: number): number {
	let k = 0
	for (const { e } of on(g, uid, 'extra')) if (e.e === 'extra' && e.what === 'resource') k += e.n
	return k
}
/** "Each player cannot commit more than 3 characters to the quest." */
export function commitMax(g: Game): number | null {
	let k: number | null = null
	for (const { src, r } of inForce(g)) for (const e of r.eff) if (e.e === 'commitMax' && holds(g, src, r)) k = Math.min(k ?? e.n, e.n)
	return k
}
export const mustTravel = (g: Game) => [...inForce(g)].some(({ src, r }) => r.eff.some((e) => e.e === 'mustTravel') && holds(g, src, r))
export const selfEff = (g: Game, uid: number, want: 'control' | 'engageFirst' | 'start' | 'phaseReady' | 'discardAt' | 'soak'): Eff | null => {
	for (const r of rulesOf(sideDef(g, uid))) if (r.t === 'self' && holds(g, uid, r)) for (const e of r.eff) if (e.e === want) return e
	if (want === 'engageFirst') for (const { src, r } of fromVictory(g)) for (const e of r.eff) if (e.e === want && targetUid(g, src, r.t, uid) && holds(g, src, r)) return e
	return null
}
/** Runs a check as if a card that isn't on the table (a treachery, an event) lay in front of a player. */
export function asIf<T>(g: Game, id: string, p: number, f: (uid: number) => T, last?: { damage: number; progress: number; res: number }): T {
	const u = -1
	g.inst[u] = { uid: u, id, side: 'A', zone: 'attached', ctl: p, owner: p, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: card(id).back !== 'player', ...last }
	try {
		return f(u)
	} finally {
		delete g.inst[u]
	}
}
/** "If there are no enemies in play, the players win": what always-on text says about the end of the game or stage. */
export function verdict(g: Game, want: 'end' | 'block' | 'advance'): { src: number; win: boolean } | null {
	for (const { src, r } of inForce(g)) for (const e of r.eff) if (e.e === want && holds(g, src, r)) return { src, win: e.e === 'end' && e.win }
	return null
}
/** What a card costs a player more (or less) right now. `played`: ids this player played this round. */
export function costChange(g: Game, p: number, id: string): number {
	let k = 0
	const c = card(id)
	for (const r of rulesOf(c)) {
		// "Reduce the cost to play X by 1 for each …": the card is still in hand
		for (const e of r.eff)
			if (e.e === 'cost' && r.t === 'self') {
				const u = -1
				g.inst[u] = { uid: u, id, side: 'A', zone: 'attached', ctl: p, owner: p, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: false }
				try {
					if (holds(g, u, r)) k += amountOf(g, u, e.n)
				} finally {
					delete g.inst[u]
				}
			}
	}
	for (const { src, r } of inForce(g)) {
		if (typeof r.t !== 'object' || !r.eff.some((e) => e.e === 'cost')) continue
		// "you play" on your own cards; encounter cards mean everyone
		if (!g.inst[src].enc && youOf(g, src) !== p) continue
		if (!printed(c, r.t) || (r.t.common && c.unique) || !holds(g, src, r)) continue
		for (const e of r.eff) if (e.e === 'cost' && !(e.first && (g.players[p].played ?? []).some((x) => printed(card(x), r.t as Filter)))) k += amountOf(g, src, e.n)
	}
	const sec = /\bSecrecy (\d+)/.exec(`${c.kw ?? ''} ${c.text ?? ''}`)
	if (sec && g.players[p].threat <= 20) k -= Number(sec[1])
	return k
}
