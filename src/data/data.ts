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
	/** Eye of Sauron icons, counted in a Fortitude test (Mount Doom). */
	eyes?: number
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

/**
 * The card database often prints the first sentences of the text in the keyword line ("Cannot have attachments.",
 * "Attach to a hero.", "X is the number of players in the game."): put them back in the text, where they are read.
 */
const RULE = /^(?:Attach |Cannot |Can only |Limit \d|(?:The )?[Pp]layers? |The (?:first|engaged|last) player |X (?:is|equals) |Play only |While |When |At the |Forced: |Setup: .|If |Each |Enters play |Encounter card effects |Enemies |Progress |Reduce |Lower |You must |You cannot |S?[Hh]e |Attached |No more than |Add \d|Only one |All )|\bcannot\b|\bare immune to /
const bareTitle = (s: string) => s.replace(/^The /, '')
function unmixed(s: Side) {
	if (!s.kw || s.type === 'Rules') return
	const parts = s.kw.split(/(?<=\.)\s+/).filter(Boolean)
	const moved = parts.filter((x) => RULE.test(x) || (/ /.test(bareTitle(x).slice(s.name.length)) && bareTitle(x).startsWith(bareTitle(s.name) + ' ')))
	if (!moved.length) return
	s.kw = parts.filter((x) => !moved.includes(x)).join(' ') || undefined
	// (the same line with bold or italic words in it is not a second one)
	const printed = (s.text ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ')
	const add = moved.map((x) => (/[.!"]$/.test(x) ? x : x + '.')).filter((x) => !printed.includes(x))
	s.text = [...add, ...(s.text ? [s.text] : [])].join(' ')
}
/** Cards the database has wrong, by what is printed on them (effects in our own words). */
const FIXES: Record<string, Partial<Side>> = {
	// Miner of the Iron Hills (Dwarves of Durin): a stray ~ in its own name
	'1c9ecab1-f648-4110-8207-00c4e3b3b362': { text: 'Response: After Miner of the Iron Hills enters play, choose and discard 1 Condition attachment from play.' },
	// Gates of Isengard: Victory 1 is missing
	'27299002-f9b0-4f9d-a87b-012a6a6993ca': { vp: 1 },
	// Smeagol's Secret Way: Victory 2 is missing (stage 1 of Shelob's Lair can't be left without it)
	'4a2696f1-65e1-41d5-8828-38ece23167df': { vp: 2 },
	'021affba-a51d-48f1-ac86-354f3e82d38d': { name: 'Orc of Cirith Ungol' },
	// The Passing of the Grey Company: X quest points / [threat]; the setup line of Overcome by Fear (`grey` step) hides the rule after it
	'820e2015-fc9c-4547-8e93-d4eb7cd79691': { B: { ...data.cards['820e2015-fc9c-4547-8e93-d4eb7cd79691']?.B, qp: 'X' } } as Partial<Side>,
	'a25b4139-f1d0-4466-83f2-f06fa3e0c30b': { threat: 'X' },
	// Ghân-buri-Ghân: [willpower] X printed as 0
	'76951dec-233c-41aa-83d2-36497e89e7be': { will: 'X' },
	// Wingfoot: a full stop where the comma belongs
	'17cb8a9a-6369-4ea9-a614-02908bd7b77f': { text: 'Attach to a Ranger hero. <b>Response:</b> After attached hero commits to a quest, name enemy, location, or treachery. If a card of the named type is revealed during this quest phase, exhaust Wingfoot to ready attached hero.' },
	'926d92fd-b7b8-4f13-8018-3f632c84a3d7': { text: 'Your threat cannot be reduced. Forced: At the end of the round, raise your threat by 1. Then you may spend 1 [fellowship] resource to detach Overcome by Fear and set it aside, out of play.' },
	// The Siege of Gondor: flavour text mixed in with the rules; [threat] X printed as 0, and a misspelt name
	'0140d146-771e-4f19-9de8-d7cf0b4d8268': { text: 'Forced: At the beginning of the staging step, place 1 resource on this objective. Then, each player must choose: either reveal an encounter card, or assign X damage among characters he controls. X is the number of resources on this objective.' },
	'83dd1a59-118c-468d-a47e-e472b066ff3e': { threat: 'X', text: data.cards['83dd1a59-118c-468d-a47e-e472b066ff3e']?.text?.replace('Corsiar', 'Corsair') },
	// The Battle of the Pelennor Fields: X / no quest points printed as 0, traits in the text, the Sorcerer's Victory 6, the setup line of Wraith on Wings that hides the rules after it
	'58616050-8a7f-4a9b-a8dc-e0d09e383741': { B: { ...data.cards['58616050-8a7f-4a9b-a8dc-e0d09e383741']?.B, qp: 'X' } } as Partial<Side>,
	'0507932f-0030-4763-8478-29bb407103d4': { B: { ...data.cards['0507932f-0030-4763-8478-29bb407103d4']?.B, qp: '-' } } as Partial<Side>,
	'15734584-04cf-41b7-8a86-d1a435d6f8dc': { B: { ...data.cards['15734584-04cf-41b7-8a86-d1a435d6f8dc']?.B, vp: 6, text: data.cards['15734584-04cf-41b7-8a86-d1a435d6f8dc']?.B?.text?.replace('envounter', 'encounter') } } as Partial<Side>,
	'09b27f8f-60ab-4764-8c78-52fb09597921': { threat: 'X' },
	'47360b1a-2428-4795-aec5-30f0a8805d76': { traits: 'Gondor. City.', text: data.cards['47360b1a-2428-4795-aec5-30f0a8805d76']?.text?.replace(/^Gondor\. City /, '') },
	'0c030b4b-1012-4b80-a942-0177e3923903': { text: 'Cannot have non-Morgul attachments. Wraith on Wings gets +1 [threat] and -1 engagement cost for each resource on it. Forced: At the beginning of the quest phase, place 1 resource on Wraith on Wings (Limit 5 resources.)\nSetup: Add Wraith on Wings to the staging area.' },
	'9f1f5ce8-2fa6-40e3-ba7c-34fb94db014b': { text: data.cards['9f1f5ce8-2fa6-40e3-ba7c-34fb94db014b']?.text?.replace('Black Dark', 'Black Dart') },
	// The Tower of Cirith Ungol: X [threat] and no quest points printed as 0, a missing word
	'78f780fd-fcc0-495e-b132-772ce71dbfa9': { threat: 'X', qp: '-' },
	'66489fc6-7074-4cbb-8a60-37acd641f7a6': { text: data.cards['66489fc6-7074-4cbb-8a60-37acd641f7a6']?.text?.replace('damage to each in the', 'damage to each enemy in the') },
	// Gwaihir (Tactics ally): the keyword line repeats the card's one rule, misspelled
	'2e7f22cc-218e-4dad-b4e4-00b2208713d9': { kw: undefined },
	// The Black Gate Opens: what the scans of the cards say (X printed as 0, a wrong [defense], Gwaihir's numbers, missing words)
	'e5b56e5a-3286-4ea6-bbdd-da7e47750125': { threat: 'X' },
	'c6b0a8d2-32fe-4750-9270-7270cd5f062b': { qp: '-' },
	'a3a28453-4292-49b3-9b78-fc958310a800': { def: 5 },
	'5c1973bf-c331-4b8f-8872-4ead564476d3': { will: 3, atk: 3, def: 3, hp: 5, text: 'When Revealed: The first player must choose: either take control of Gwaihir, or spend 1 [fellowship] resource and discard Gwaihir to discard a non-unique enemy in the staging area.' },
	'48c071bf-b00f-4677-b43f-aa119f736428': { name: 'The Battle of the Morannon', text: 'Dire. When Revealed: Each player searches the encounter deck and discard pile for a different Orc, Troll, or Nazgûl enemy and adds it to the staging area. Shuffle Gwaihir into the encounter deck.' },
	'd5286130-d03a-49f3-bd70-d40e9320c292': { text: data.cards['d5286130-d03a-49f3-bd70-d40e9320c292']?.text?.replace('Each players assigns', 'Each player assigns') },
	// Mount Doom: the same
	'2dc216a5-af92-44e5-b225-9cdc7bf47e73': { threat: 'X' },
	'cfe25792-3c08-4154-8770-821eee3c9e3f': { threat: 3 },
	// Dark Knowledge: one line printed twice, and its moment spelled out
	'51223bd0-ffd1-11df-a976-0801200c9071': { kw: undefined, text: 'Attach to a hero. Attached hero gets -1 [willpower]. Response: After an enemy engaged with you is dealt a shadow card, exhaust Dark Knowledge to look at that shadow card.' },
	// Cut Off (Journey in the Dark, Nightmare): its shadow effect stands where the text should be
	'7e9a0e02-59cd-46de-83a8-4b8fe49c7021': {
		text: 'When Revealed: Either deal 1 damage to each character you control, or progress cannot be placed on the current quest until the end of the round.',
		shadow: 'Shadow: If this attack destroys a character, remove all progress from the current quest.',
	},
}
for (const [id, fix] of Object.entries(FIXES)) if (data.cards[id]) Object.assign(data.cards[id], fix)
// Journey to the Cross-roads: names spelled three ways, a missing minus sign
for (const c of Object.values(data.cards))
	if (/^The Land of Shadow/.test(c.pack))
		for (const s of [c, c.B])
			if (s?.text) s.text = s.text.replace(/The Cross ?roads/g, 'The Cross-roads').replace(/WoodedGlade/g, 'Wooded Glade').replace(/\+1 \[attack\] and 10 engagement cost/, '+1 [attack] and -10 engagement cost')
/** Mount Doom: the Eye icons in the corner of the encounter cards (the database leaves them out; read from the cards). */
const EYES: Record<string, number> = { 'Orc-hold': 1, 'Mordor Road': 1, 'Brake of Thorns': 1, 'Ringwraith of Sauron': 2, 'Orc Captain': 2, 'Big Uruk': 1, 'Little Snuffler': 1, '“Wicked Master!”': 3, 'The Lidless Eye': 2, 'Foul Fumes': 2, 'Heavy and Tired': 1 }
for (const c of Object.values(data.cards)) if (c.set === 'Mount Doom' && c.back === 'encounter' && EYES[c.name]) c.eyes = EYES[c.name]
/** Keywords printed in the traits line ("Peril. Surge.", "Doomed 1."). */
function untraited(s: Side) {
	if (!s.traits || s.type === 'Rules') return
	const parts = s.traits.replace('Soomed', 'Doomed').split(/(?<=\.)\s+/)
	const kws = parts.filter((x) => /^(?:Surge|Peril|Doomed \d+)\.$/.test(x))
	if (!kws.length) return
	s.traits = parts.filter((x) => !kws.includes(x)).join(' ') || undefined
	s.kw = [...(s.kw ? [s.kw] : []), ...kws.filter((x) => !(s.kw ?? '').includes(x))].join(' ')
}
for (const c of Object.values(data.cards)) {
	untraited(c)
	if (c.B) untraited(c.B)
	if (c.name === 'Very Weary' && !c.shadow) c.shadow = 'Shadow: Deal 1 damage to the defending character.'
	unmixed(c)
	if (c.B) unmixed(c.B)
}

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
	/** Saved decks have one, so a deck can be renamed and edited. */
	id?: string
	name: string
	heroes: string[]
	cards: string[]
	/** Where it came from (starter key, ringsdb:<id>, 'mine' = made or changed in the deck builder). */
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

const norm = (s: string) =>
	s
		.toLowerCase()
		.normalize('NFD')
		.replace(/[̀-ͯ]/g, '')
		.replace(/[’'`]/g, "'")
		.replace(/\s+/g, ' ')
		.trim()
let byName: Map<string, CardDef[]> | null = null
function playerCardsNamed(name: string): CardDef[] {
	if (!byName) {
		byName = new Map()
		for (const c of Object.values(CARDS)) {
			if (c.back !== 'player') continue
			const k = norm(c.name)
			if (!byName.has(k)) byName.set(k, [])
			byName.get(k)!.push(c)
		}
	}
	return byName.get(norm(name)) ?? []
}

/** The card with this name, preferring the section's card type ("Ally", "Hero"…) and RingsDB cards. */
function bestNamed(name: string, section?: string): CardDef | undefined {
	const found = playerCardsNamed(name)
	const typed = section ? found.filter((c) => new RegExp(`^${c.type}`, 'i').test(section.trim()) || section.toLowerCase().startsWith(c.type.toLowerCase())) : []
	const pool = typed.length ? typed : found.filter((c) => c.type !== 'Hero').length && !/hero/i.test(section ?? '') ? found.filter((c) => c.type !== 'Hero') : found
	return pool.find((c) => c.code) ?? pool[0]
}

/**
 * Reads a deck file: RingsDB's .o8d (OCTGN) or .txt download, its JSON, or a plain list
 * ("3x Gandalf (Core Set)"). Unknown cards are skipped.
 */
export function parseDeckFile(text: string, fileName = 'Uploaded deck'): { deck: PlayerDeck; skipped: string[] } {
	const name = fileName.replace(/\.(o8d|txt|json)$/i, '').replace(/[-_]+/g, ' ').trim() || 'Uploaded deck'
	const t = text.trim()
	if (t.startsWith('{')) {
		try {
			return ringsDeck(JSON.parse(t), 'file')
		} catch {
			/* not JSON after all */
		}
	}
	const heroes: string[] = []
	const cards: string[] = []
	const skipped: string[] = []
	const add = (id: string, k: number, section?: string) => {
		const c = card(id)
		if (/sideboard|quest|encounter|special|setup/i.test(section ?? '')) return
		if (c.type === 'Hero') heroes.push(id)
		else if (c.type !== 'Contract' && c.type !== 'Treasure') for (let i = 0; i < k; i++) cards.push(id)
	}
	if (/<deck\b/i.test(t)) {
		// OCTGN: <section name="Hero"><card qty="1" id="uuid">Aragorn</card>…
		const secRe = /<section[^>]*name="([^"]*)"[^>]*>([\s\S]*?)<\/section>/gi
		let s: RegExpExecArray | null
		while ((s = secRe.exec(t))) {
			const cardRe = /<card[^>]*qty="(\d+)"[^>]*id="([^"]+)"[^>]*>([^<]*)<\/card>/gi
			let m: RegExpExecArray | null
			while ((m = cardRe.exec(s[2]))) {
				const id = Object.keys(CARDS).find((k) => k.toLowerCase() === m![2].toLowerCase()) ?? bestNamed(m[3], s[1])?.id
				if (id) add(id, Number(m[1]), s[1])
				else skipped.push(m[3])
			}
		}
		const dn = /<notes>([^<]*)<\/notes>/i.exec(t)
		void dn
		return { deck: { name, heroes, cards, from: 'file' }, skipped }
	}
	// text: section headers ("Hero (3)", "Ally (12)", "Sideboard") and "3x Name (Pack)" lines
	let section = ''
	for (const raw of t.split(/\r?\n/)) {
		const line = raw.trim()
		if (!line) continue
		const m = /^(?:(\d+)\s*x?\s+)?(.+?)(?:\s+\(([^)]*)\))?(?:\s+x(\d+))?$/i.exec(line)
		if (!m) continue
		const nm = m[2].replace(/^[-*•]\s*/, '')
		const found = playerCardsNamed(nm)
		if (!found.length) {
			if (!m[1] && !m[4]) section = nm
			else skipped.push(nm)
			continue
		}
		const pick = (m[3] && found.find((c) => norm(c.pack) === norm(m[3]!))) || bestNamed(nm, section)!
		add(pick.id, Number(m[1] ?? m[4] ?? 1), section)
	}
	return { deck: { name, heroes, cards, from: 'file' }, skipped }
}
