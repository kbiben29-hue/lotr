// Deck building: which cards can go in a player deck, and the rules check (no UI).
import { card, CARDS, type CardDef, type PlayerDeck } from './data'

export const DECK_TYPES = ['Ally', 'Attachment', 'Event'] as const
export const MIN_CARDS = 50
export const MAX_HEROES = 3

export interface PoolCard {
	c: CardDef
	/** Every box it was printed in. */
	packs: string[]
}

/** Draft, backup and replaced versions of fan-made cards: not for deck building. */
const NOT_OUT = /Placeholder|FTCL Pack|ALeP - Backup|ALeP - Errata/i
const words = (c: CardDef) =>
	new Set(
		(c.text ?? '')
			.replace(/<[^>]+>/g, '')
			.toLowerCase()
			.split(/[^a-z0-9+]+/)
			.filter(Boolean),
	)
const alike = (a: Set<string>, b: Set<string>) => {
	if (!a.size && !b.size) return true
	let k = 0
	for (const w of a) if (b.has(w)) k++
	return k / Math.max(1, a.size + b.size - k) > 0.6
}
const kind = (c: CardDef) => [c.name.replace(/’/g, "'").trim(), c.type, c.sphere].join('|')
/** RingsDB code as release order ("01073" → 1073); cards RingsDB doesn't have come last. */
const order = (c: CardDef) => (c.code ? Number(c.code) : Infinity)

let pool: PoolCard[] | null = null
/** Every hero, ally, attachment and event for player decks. The starter decks' reprints are folded into the original. */
export function cardPool(): PoolCard[] {
	if (pool) return pool
	const groups = new Map<string, { p: PoolCard; w: Set<string> }[]>()
	const out: PoolCard[] = []
	const all = Object.values(CARDS)
		.filter((c) => c.back === 'player' && (c.type === 'Hero' || (DECK_TYPES as readonly string[]).includes(c.type)))
		.filter((c) => c.sphere && !/Boon|Burden/.test(c.sphere) && !NOT_OUT.test(c.pack + c.name))
		.sort((a, b) => order(a) - order(b) || a.pack.localeCompare(b.pack))
	for (const c of all) {
		const k = kind(c)
		const g = groups.get(k) ?? groups.set(k, []).get(k)!
		const w = words(c)
		// the starter decks and the two-player box only hold reprints; fan-made cards can be new ones
		const same = c.code ? undefined : /^ALeP/.test(c.pack) ? g.find((x) => alike(x.w, w)) : g[0]
		if (same) {
			if (!same.p.packs.includes(c.pack)) same.p.packs.push(c.pack)
			continue
		}
		const p = { c, packs: [c.pack] }
		g.push({ p, w })
		out.push(p)
	}
	return (pool = out)
}

/** The boxes in release order (official first, then the fan-made ALeP ones). */
export function poolPacks(): string[] {
	const first = new Map<string, number>()
	for (const { c, packs } of cardPool()) for (const p of packs) first.set(p, Math.min(first.get(p) ?? Infinity, p === c.pack ? order(c) : Infinity))
	const fan = (p: string) => Number(/^ALeP/.test(p))
	return [...first].sort((a, b) => fan(a[0]) - fan(b[0]) || (a[1] === b[1] ? 0 : a[1] - b[1]) || a[0].localeCompare(b[0])).map(([p]) => p)
}
export const HOBBIT_PACKS = ['The Hobbit - Over Hill and Under Hill', 'The Hobbit - On the Doorstep']
export const SAGA_PACKS = ['The Black Riders', 'The Road Darkens', 'The Treason of Saruman', 'The Land of Shadow', 'The Flame of the West', 'The Mountain of Fire']

/** Copies of a card (by title) a deck may hold. */
export function copyLimit(c: CardDef): number {
	const m = /limit (\d+)(?: cop(?:y|ies))?(?: of [^.]*?)? per deck|\band (\d+) per deck/i.exec((c.text ?? '').replace(/<[^>]+>/g, ''))
	return m ? Number(m[1] ?? m[2]) : c.limit ?? 3
}
const title = (id: string) => card(id).name.replace(/’/g, "'").trim()
/** Copies in the deck with this card's title (different versions of Gandalf count together). */
export const copiesOf = (cards: string[], id: string) => cards.filter((x) => title(x) === title(id)).length
export const isSagaHero = (c: CardDef) => c.type === 'Hero' && /^(Fellowship|Baggins)$/.test(c.sphere ?? '')

/** Can this hero join? null = yes. */
export function heroProblem(heroes: string[], id: string): string | null {
	if (heroes.some((h) => title(h) === title(id))) return `${title(id)} is already one of your heroes.`
	if (heroes.length >= MAX_HEROES) return `A deck has at most ${MAX_HEROES} heroes. Tap one of yours to take it out first.`
	return null
}
export function cardProblem(cards: string[], id: string): string | null {
	const lim = copyLimit(card(id))
	return copiesOf(cards, id) >= lim ? `${lim === 1 ? 'Only 1 copy' : `At most ${lim} copies`} of ${title(id)} in a deck.` : null
}

export interface DeckCheck {
	ok: boolean
	/** Broken deck-building rules. */
	errors: string[]
	/** Legal, but worth knowing. */
	warnings: string[]
	threat: number
	/** Cards no hero's sphere can pay for. */
	unpayable: string[]
}
export const spheresOf = (heroes: string[]) => [...new Set(heroes.map((h) => card(h).sphere ?? ''))].filter(Boolean)
export function checkDeck(d: Pick<PlayerDeck, 'heroes' | 'cards'>): DeckCheck {
	const errors: string[] = []
	const warnings: string[] = []
	if (!d.heroes.length) errors.push('Pick 1 to 3 heroes.')
	if (d.heroes.length > MAX_HEROES) errors.push(`${d.heroes.length} heroes: the most is ${MAX_HEROES}.`)
	const names = d.heroes.map(title)
	for (const n of new Set(names.filter((n, k) => names.indexOf(n) !== k))) errors.push(`${n} is in there twice: your heroes must all be different.`)
	if (d.cards.length < MIN_CARDS) errors.push(`${d.cards.length} cards: a deck needs at least ${MIN_CARDS}.`)
	const seen = new Set<string>()
	for (const id of d.cards) {
		const t = title(id)
		if (seen.has(t)) continue
		seen.add(t)
		const lim = Math.min(...d.cards.filter((x) => title(x) === t).map((x) => copyLimit(card(x))))
		const k = copiesOf(d.cards, id)
		if (k > lim) errors.push(`${k} copies of ${t}: the most is ${lim}.`)
	}
	const sp = spheresOf(d.heroes)
	const unpayable = d.heroes.length ? [...new Set(d.cards)].filter((id) => card(id).sphere && card(id).sphere !== 'Neutral' && !sp.includes(card(id).sphere!)) : []
	if (unpayable.length) warnings.push(`None of your heroes can pay for ${unpayable.map(title).join(', ')} unless a card gives them that sphere’s resource icon.`)
	for (const h of d.heroes) if (isSagaHero(card(h))) warnings.push(`${title(h)} (${card(h).sphere}) is for the Saga and Hobbit quests. Those already give this hero to the first player, on top of your own heroes.`)
	return { ok: !errors.length, errors, warnings, threat: d.heroes.reduce((s, h) => s + (Number(card(h).cost) || 0), 0), unpayable }
}
