// Typed access to src/data/game.json (built by scripts/build-game-data.mjs from the DragnCards
// LotR plugin's card database and RingsDB).
import raw from './game.json'

export type Sphere = 'Leadership' | 'Lore' | 'Spirit' | 'Tactics' | 'Neutral' | 'Baggins' | 'Fellowship'
export const SPHERES: Sphere[] = ['Leadership', 'Lore', 'Spirit', 'Tactics']
export type Stat = 'will' | 'atk' | 'def' | 'hp' | 'threat'

export interface Side {
	name: string
	type: string
	img: string
	sphere?: string
	/** Player cards: resource cost. Heroes: threat cost. Quests: stage number. */
	cost?: number | string
	/** Encounter cards: [threat] in the staging area. */
	threat?: number | string
	will?: number | string
	atk?: number | string
	def?: number | string
	hp?: number | string
	eng?: number | string
	qp?: number | string
	vp?: number | string
	traits?: string
	kw?: string
	text?: string
	shadow?: string
	unique?: boolean
}
export interface CardDef extends Side {
	id: string
	set?: string
	pack: string
	back: 'player' | 'encounter' | 'multi'
	n?: number
	/** RingsDB code (player cards). */
	code?: string
	limit?: number
	B?: Side
}
export type Where = string
export interface DeckList {
	label: string
	cards: [string, number, Where][]
}
export interface Box {
	name: string
	quests: { name: string; modes: Record<string, string> }[]
}

interface Raw {
	img: string
	backs: Record<string, string>
	boxes: Box[]
	decks: Record<string, DeckList>
	codes: Record<string, string>
	cards: Record<string, CardDef>
}
const data = raw as unknown as Raw

export const IMG_BASE = data.img
export const BACKS = data.backs
export const CARDS = data.cards
export const BOXES = data.boxes
export const DECKS = data.decks
export const CODES = data.codes

const missing = (id: string): CardDef => ({ id, name: 'Unknown card', type: 'Unknown', img: '', pack: '', back: 'player' })
export const card = (id: string): CardDef => CARDS[id] ?? missing(id)
export const sideOf = (id: string, side: 'A' | 'B' = 'A'): Side => (side === 'B' && card(id).B ? card(id).B! : card(id))
export const n = (v: number | string | undefined): number => (typeof v === 'number' ? v : 0)

/** Starter decks the plugin ships (core set single-sphere decks and the four starter decks). */
export const STARTERS: { key: string; name: string }[] = [
	{ key: 'coreLeadership', name: 'Core Set: Leadership' },
	{ key: 'coreLore', name: 'Core Set: Lore' },
	{ key: 'coreSpirit', name: 'Core Set: Spirit' },
	{ key: 'coreTactics', name: 'Core Set: Tactics' },
	{ key: 'starterDwarves', name: 'Starter deck: Dwarves of Durin' },
	{ key: 'starterElves', name: 'Starter deck: Elves of Lórien' },
	{ key: 'starterGondor', name: 'Starter deck: Defenders of Gondor' },
	{ key: 'starterRohan', name: 'Starter deck: Riders of Rohan' },
]
export const SPHERE_COLOR: Record<string, string> = { Leadership: '#9a4fc0', Lore: '#3f9a3a', Spirit: '#2aa9c9', Tactics: '#c33a32', Neutral: '#8a8a8a', Baggins: '#c9a23a', Fellowship: '#c9a23a' }

/** A player deck: heroes plus the cards that are shuffled into the deck. */
export interface PlayerDeck {
	name: string
	heroes: string[]
	cards: string[]
	/** Where it came from (starter key, ringsdb:<id>). */
	from?: string
}
export function starterDeck(key: string): PlayerDeck {
	const d = DECKS[key]
	const heroes: string[] = []
	const cards: string[] = []
	for (const [id, k, to] of d.cards) {
		if (to === 'playerNPlay1') for (let i = 0; i < k; i++) heroes.push(id)
		else if (to === 'playerNDeck') for (let i = 0; i < k; i++) cards.push(id)
	}
	return { name: STARTERS.find((s) => s.key === key)?.name ?? d.label, heroes, cards, from: key }
}

/** Reads a RingsDB deck: { heroes: {code: n}, slots: {code: n} } → a PlayerDeck (unknown codes skipped). */
export function ringsDeck(j: { name?: string; slots?: Record<string, number>; heroes?: Record<string, number> }, from?: string): { deck: PlayerDeck; skipped: string[] } {
	const heroes: string[] = []
	const cards: string[] = []
	const skipped: string[] = []
	for (const [code, k] of Object.entries(j.slots ?? {})) {
		const id = CODES[code]
		if (!id) {
			skipped.push(code)
			continue
		}
		const c = card(id)
		if (c.type === 'Hero') heroes.push(id)
		else if (c.type !== 'Contract' && c.type !== 'Treasure') for (let i = 0; i < k; i++) cards.push(id)
	}
	return { deck: { name: j.name || 'RingsDB deck', heroes, cards, from }, skipped }
}
