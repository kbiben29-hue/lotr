// Builds decks for a quest: reads the quest's encounter cards, then scores heroes and cards against what it
// throws at you. No UI. Deterministic for a given seed (a different seed = different ideas).
import { BOXES, card, DECKS, n, type CardDef, type PlayerDeck } from './data'
import { cardPool, cardProblem, copyLimit, MIN_CARDS, spheresOf } from './builder'

const text = (c: CardDef) => (c.text ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ')
const name = (c: CardDef) => c.name.replace(/’/g, "'").trim()
const traits = (c: CardDef) => (c.traits ?? '').split('.').map((t) => t.trim()).filter(Boolean)

// ───────────────────────────── what a quest throws at you ─────────────────────────────

export interface QuestProfile {
	key: string
	name: string
	enemies: number
	locations: number
	treacheries: number
	/** How much of each answer the quest asks for, around 1 = normal. */
	need: Record<Need, number>
	/** What to expect, in words. */
	notes: string[]
	/** Heroes the quest itself deals to the first player. */
	dealt: string[]
}
export type Need = 'quest' | 'fight' | 'defend' | 'locations' | 'cancel' | 'heal' | 'threat' | 'shadow'
export const questName = (key: string) => {
	for (const b of BOXES) for (const q of b.quests) if (Object.values(q.modes).includes(key)) return q.name
	return DECKS[key]?.label ?? key
}
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x))
const measure = (key: string) => {
	const cs = (DECKS[key]?.cards ?? []).filter(([, , to]) => /Encounter|Staging|ActiveLocation/.test(to)).map(([id, k]) => [card(id), k] as const)
	const sum = (f: (c: CardDef) => number) => cs.reduce((s, [c, k]) => s + f(c) * k, 0)
	const is = (re: RegExp) => (c: CardDef) => Number(re.test(c.type))
	const total = Math.max(1, sum(is(/Enemy|Location|Treachery/)))
	const enemies = sum(is(/Enemy/))
	const locations = sum(is(/Location/))
	const has = (re: RegExp) => sum((c) => Number(re.test(`${c.kw ?? ''} ${text(c)} ${c.shadow ?? ''}`))) / total
	const avg = (re: RegExp, f: (c: CardDef) => number, k: number) => (k ? sum((c) => (re.test(c.type) ? f(c) : 0)) / k : 0)
	return {
		enemies,
		locations,
		treacheries: sum(is(/Treachery/)),
		total,
		stage: avg(/Enemy|Location/, (c) => n(c.threat), enemies + locations),
		attack: avg(/Enemy/, (c) => n(c.atk), enemies),
		hp: avg(/Enemy/, (c) => n(c.hp), enemies),
		damage: has(/deals? (\w+) damage|archery|damage to each/i),
		threat: has(/doomed|raises? (his|their|your|each player's) threat/i),
		shadow: sum((c) => Number(!!c.shadow)) / total,
		revealed: has(/when revealed/i),
	}
}
/** The average quest, so "a lot" means more than most quests. */
let normal: Record<string, number> | null = null
const average = () => {
	if (normal) return normal
	const ms = BOXES.flatMap((b) => b.quests.map((q) => measure(q.modes.normal ?? Object.values(q.modes)[0]))).filter((m) => m.total > 15)
	const avg = (f: (m: ReturnType<typeof measure>) => number) => ms.reduce((k, m) => k + f(m), 0) / ms.length
	return (normal = { enemy: avg((m) => m.enemies / m.total), location: avg((m) => m.locations / m.total), stage: avg((m) => m.stage), attack: avg((m) => m.attack), hp: avg((m) => m.hp), damage: avg((m) => m.damage), threat: avg((m) => m.threat), shadow: avg((m) => m.shadow), revealed: avg((m) => m.revealed) })
}
export function questProfile(key: string): QuestProfile {
	const m = measure(key)
	const NORMAL = average()
	const e = m.enemies / m.total / NORMAL.enemy
	const l = m.locations / m.total / NORMAL.location
	const need = {
		quest: clamp((m.stage / NORMAL.stage) * 0.7 + l * 0.3, 0.7, 1.5),
		fight: clamp(e * 0.6 + (m.hp / NORMAL.hp) * 0.4, 0.5, 1.6),
		defend: clamp(e * 0.5 + (m.attack / NORMAL.attack) * 0.5, 0.5, 1.6),
		locations: clamp(l, 0.4, 1.8),
		cancel: clamp(m.revealed / NORMAL.revealed, 0.6, 1.6),
		heal: clamp(m.damage / NORMAL.damage, 0.4, 1.9),
		threat: clamp(m.threat / NORMAL.threat, 0.6, 1.9),
		shadow: clamp(m.shadow / NORMAL.shadow, 0.5, 1.6),
	}
	const notes: string[] = [`${m.enemies} enemies, ${m.locations} locations and ${m.treacheries} treacheries.`]
	if (need.quest > 1.12) notes.push('A lot of threat in the staging area: bring willpower.')
	if (need.fight > 1.12) notes.push('Many or tough enemies: bring attack.')
	if (need.defend > 1.15) notes.push('They hit hard: bring good defenders.')
	if (need.locations > 1.15) notes.push('Locations pile up: bring ways to explore them.')
	if (need.heal > 1.2) notes.push('Plenty of direct damage: bring healing and hit points.')
	if (need.threat > 1.2) notes.push('It raises your threat: bring ways to lower it.')
	if (need.cancel > 1.15) notes.push('Nasty “When Revealed” effects: bring cancels.')
	if (need.shadow > 1.15) notes.push('Lots of shadow effects: bring shadow cancels.')
	if (notes.length === 1) notes.push('Nothing sticks out: an all-round deck fits.')
	const dealt = [...new Set((DECKS[key]?.cards ?? []).map(([id]) => card(id)).filter((c) => /^(Hero|Objective Hero)$/.test(c.type)).map(name))]
	return { key, name: questName(key), enemies: m.enemies, locations: m.locations, treacheries: m.treacheries, need, notes, dealt }
}

// ───────────────────────────── what a card does ─────────────────────────────

export type Role = Need | 'draw' | 'resources' | 'ready'
export const ROLE_NAME: Record<Role, string> = {
	quest: 'Questing',
	fight: 'Fighting',
	defend: 'Defending',
	draw: 'Card draw',
	resources: 'Resources',
	ready: 'Readying',
	locations: 'Locations',
	cancel: 'Cancels',
	heal: 'Healing',
	threat: 'Lowering threat',
	shadow: 'Shadow effects',
}
const rolesMemo = new Map<string, Partial<Record<Role, number>>>()
/** How strongly a card fills each role (0–3 or so). */
export function rolesOf(c: CardDef): Partial<Record<Role, number>> {
	const hit = rolesMemo.get(c.id)
	if (hit) return hit
	const t = text(c)
	const r: Partial<Record<Role, number>> = {}
	const add = (k: Role, v: number) => (r[k] = (r[k] ?? 0) + v)
	if (c.type === 'Ally' || c.type === 'Hero') {
		const leaves = /at the end of the (round|phase)[^.]*(discard|shuffle|return)/i.test(t) ? 0.4 : 1
		add('quest', n(c.will) * leaves)
		add('fight', n(c.atk) * 0.9 * leaves)
		add('defend', (n(c.def) * 0.8 + (n(c.hp) - 1) * 0.35) * leaves)
	}
	const boost = (s: string) => {
		const m = new RegExp(`\\+(\\d|X) \\[${s}\\]`, 'i').exec(t)
		if (!m) return 0
		const sure = /\bwhile\b|\bif\b|until the end/i.test(t.slice(0, m.index + 90).split('.').slice(-2).join('.')) ? 0.5 : 1
		return (m[1] === 'X' ? 2 : Number(m[1])) * (c.type === 'Event' ? 0.8 : 1.1) * sure
	}
	add('quest', boost('willpower'))
	add('fight', boost('attack'))
	add('defend', boost('defense') + (/\+\d hit point/i.test(t) && c.type === 'Attachment' ? 0.6 : 0))
	if (/deal (\w+) damage|\bcannot attack|return .*enemy .*staging/i.test(t)) add('fight', 1)
	if (/draws? (\w+) (additional )?cards?|search the top [^.]*deck|to your hand/i.test(t)) add('draw', c.type === 'Event' ? 1.6 : 1.8)
	if (/(add|gains?|move) (\w+) (additional )?resources?|resource icon|(reduce|lower)[^.]* cost/i.test(t)) add('resources', /add 2 resources/i.test(t) ? 2.6 : /resource icon/i.test(t) ? 0.5 : 1.4)
	if (/\bready (it|him|her|that|attached|a|an|another|each|all|up|target)/i.test(t)) add('ready', 1.5)
	if (/(progress[^.]* on (the|a|any|that|each|1|it|your)[^.]*location)|progress tokens?[^.]*location|explore|in the staging area[^.]*(threat|location)|location[^.]*\[threat\]/i.test(t)) add('locations', 1.6)
	if (/cancel/i.test(t) && /when revealed|encounter card|treachery/i.test(t)) add('cancel', 2.4)
	if (/shadow/i.test(t) && /cancel|discard|look at|without|no shadow/i.test(t)) add('shadow', 1.6)
	if (/\bheal/i.test(t)) add('heal', 1.8)
	if (/(reduce|lower)s? (your|his|each player's|that player's|their|the) threat/i.test(t)) add('threat', 1.7)
	// something you can do every round beats something you do once
	if (c.type !== 'Event' && /\bexhaust\b[^.]* to\b|once per (round|phase)/i.test(t)) for (const k of ['draw', 'resources', 'ready', 'heal', 'locations', 'threat', 'cancel', 'shadow'] as Role[]) if (r[k]) r[k]! *= 1.5
	for (const k of Object.keys(r) as Role[]) if (!r[k]) delete r[k]
	rolesMemo.set(c.id, r)
	return r
}

let traitList: string[] | null = null
/** Traits a card asks for ("Attach to a Dwarf hero", "each Silvan ally you control"). */
function wants(c: CardDef): string[] {
	traitList ??= [...new Set(cardPool().filter((x) => x.c.type === 'Hero' || x.c.type === 'Ally').flatMap((x) => traits(x.c)))].filter((t) => t.length > 2)
	const t = text(c).split(c.name).join('').replace(/gains? (the|a) [^.]*trait/gi, '')
	return traitList.filter((x) => new RegExp(`\\b${x}\\b(?! (enem|card|event))`).test(t))
}
const wantsMemo = new Map<string, string[]>()
const wanted = (c: CardDef) => wantsMemo.get(c.id) ?? (wantsMemo.set(c.id, wants(c)), wantsMemo.get(c.id)!)

// ───────────────────────────── plans ─────────────────────────────

export interface Plan {
	k: string
	name: string
	text: string
	w: Partial<Record<Role, number>>
	/** Builds around heroes sharing a trait. */
	tribe?: string
	/** Highest starting threat it likes. */
	threat?: number
	allies?: number
}
export const PLANS: Plan[] = [
	{ k: 'balanced', name: 'A bit of everything', text: 'Quests, fights and has answers. The safe choice when you play one deck.', w: {} },
	{ k: 'quest', name: 'Quest fast', text: 'Lots of willpower and location help, to finish before trouble builds up.', w: { quest: 1.8, locations: 1.3, fight: 0.45, defend: 0.7 } },
	{ k: 'fight', name: 'Fight everything', text: 'Strong attackers and defenders that clear the table.', w: { fight: 2.1, defend: 1.5, quest: 0.4, ready: 1.3, locations: 0.6 } },
	{ k: 'sneak', name: 'Stay hidden', text: 'A low starting threat, so enemies leave you alone while you get set up.', w: { threat: 1.7, quest: 1.2, draw: 1.2 }, threat: 24 },
	{ k: 'tricks', name: 'An answer for everything', text: 'Cancels, healing and card draw: few allies, many tricks.', w: { cancel: 1.7, heal: 1.4, shadow: 1.4, draw: 1.5, ready: 1.2 }, allies: 18 },
	{ k: 'dwarf', name: 'Dwarves together', text: 'Dwarf heroes and allies that make each other stronger.', w: {}, tribe: 'Dwarf', allies: 27 },
	{ k: 'rohan', name: 'Riders of Rohan', text: 'Cheap riders that come, strike and go.', w: { fight: 1.1 }, tribe: 'Rohan', allies: 26 },
	{ k: 'gondor', name: 'Gondor stands', text: 'Gondor’s soldiers, with plenty of resources behind them.', w: { resources: 1.3 }, tribe: 'Gondor', allies: 27 },
	{ k: 'silvan', name: 'Silvan ambush', text: 'Silvan elves that jump in and out of play.', w: { ready: 1.1 }, tribe: 'Silvan', allies: 24 },
	{ k: 'noldor', name: 'Noldor wisdom', text: 'High elves with strong willpower and card draw.', w: { draw: 1.4 }, tribe: 'Noldor' },
	{ k: 'hobbit', name: 'Small and unseen', text: 'Hobbit heroes: very low threat, good at slipping past enemies.', w: { threat: 1.3, quest: 1.1 }, tribe: 'Hobbit', threat: 24 },
	{ k: 'dunedain', name: 'Dúnedain watch', text: 'Rangers that get stronger by keeping enemies engaged.', w: { defend: 1.4, fight: 1.2 }, tribe: 'Dunedain' },
]
export const planOf = (k: string) => PLANS.find((p) => p.k === k)!

export interface AutoOpts {
	quest: string
	/** Boxes you own (null = every box). */
	owned: string[] | null
	/** Heroes you already chose (kept). */
	heroes?: string[]
	/** Titles another deck at the table uses: heroes never, unique allies not either. */
	taken?: string[]
	/** Heroes to rather not pick again (other ideas already have them). */
	avoid?: string[]
	seed?: number
}
interface Ctx {
	q: QuestProfile
	plan: Plan
	pool: CardDef[]
	w: Record<Role, number>
	taken: Set<string>
	avoid: Set<string>
	jitter: (id: string) => number
}
function context(o: AutoOpts, plan: Plan): Ctx {
	const q = questProfile(o.quest)
	const own = o.owned && new Set(o.owned)
	const pool = cardPool()
		.filter((x) => !own || x.packs.some((p) => own.has(p)))
		.map((x) => x.c)
		.filter((c) => !/^(Fellowship|Baggins)$/.test(c.sphere ?? ''))
	const base: Record<Role, number> = { quest: 1.15, fight: 0.85, defend: 0.85, draw: 1.1, resources: 1.05, ready: 0.8, locations: 0.7, cancel: 0.9, heal: 0.7, threat: 0.7, shadow: 0.5 }
	const w = Object.fromEntries((Object.keys(base) as Role[]).map((r) => [r, base[r] * (q.need[r as Need] ?? 1) * (plan.w[r] ?? 1)])) as Record<Role, number>
	const seed = o.seed ?? 1
	// small steady nudge per card, so another seed gives other ideas instead of the same favourites
	const jitter = (id: string) => {
		let h = 2166136261 ^ seed
		for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619)
		return (((h ^ (h >>> 15)) >>> 0) % 1000) / 1000
	}
	return { q, plan, pool, w, taken: new Set([...(o.taken ?? []), ...q.dealt]), avoid: new Set(o.avoid ?? []), jitter }
}

// ───────────────────────────── heroes ─────────────────────────────

/** What a card is best at counts in full, the rest for half: wordy cards aren't better cards. */
const blend = (vs: number[]) => {
	const o = vs.sort((a, b) => b - a)
	return o.reduce((k, v, i) => k + v * (i ? 0.45 : 1), 0)
}
function heroScore(x: Ctx, c: CardDef): number {
	const r = rolesOf(c)
	const body = (['quest', 'fight', 'defend'] as Role[]).reduce((k, q) => k + Math.min(4, r[q] ?? 0) * x.w[q], 0)
	const extra = blend((Object.keys(r) as Role[]).filter((k) => !/quest|fight|defend/.test(k)).map((k) => Math.min(3, r[k]!) * x.w[k]))
	let s = body * 1.2 + extra * 0.7 - (x.avoid.has(name(c)) ? 4 : 0)
	if (x.plan.tribe && traits(c).includes(x.plan.tribe)) s += 6
	return s - n(c.cost) * (x.plan.threat ? 0.75 : 0.45) + x.jitter(c.id) * 2.4
}
function pickHeroes(x: Ctx, fixed: string[]): string[] {
	const names = new Set([...fixed.map((h) => name(card(h))), ...x.taken])
	const all = x.pool
		.filter((c) => c.type === 'Hero' && c.sphere !== 'Neutral' && !names.has(name(c)))
		.map((c) => [c, heroScore(x, c)] as const)
		.sort((a, b) => b[1] - a[1])
	const top = all.slice(0, 34)
	const want = 3 - fixed.length
	if (want <= 0) return fixed.slice(0, 3)
	const cardsIn = new Map<string, number>()
	for (const c of x.pool) if (c.type !== 'Hero') cardsIn.set(c.sphere!, (cardsIn.get(c.sphere!) ?? 0) + 3)
	const F = fixed.map(card)
	let best: CardDef[] = []
	let bestS = -Infinity
	const judge = (add: CardDef[], s: number) => {
		const team = [...F, ...add]
		const sp = new Set(team.map((c) => c.sphere))
		const threat = team.reduce((k, c) => k + n(c.cost), 0)
		s -= sp.size === 3 ? 3.2 : 0
		s -= Math.max(0, threat - (x.plan.threat ?? 30)) * 0.8
		// someone has to quest, someone has to defend, someone has to fight
		for (const [stat, min] of [['will', 5], ['atk', 5], ['def', 5]] as const) s -= Math.max(0, min - team.reduce((k, c) => k + n(c[stat]), 0)) * 1.2
		// enough cards to build with (small collections)
		const have = [...sp].reduce((k, q) => k + (cardsIn.get(q!) ?? 0), cardsIn.get('Neutral') ?? 0)
		s -= Math.max(0, 70 - have) * 0.5
		for (let i = 0; i < team.length; i++) for (let j = i + 1; j < team.length; j++) if (traits(team[i]).some((t) => traits(team[j]).includes(t) && !/Noble|Warrior|Scout|Ranger/.test(t))) s += 0.9
		if (s > bestS) {
			bestS = s
			best = add
		}
	}
	const go = (from: number, add: CardDef[], s: number) => {
		if (add.length === want) return judge(add, s)
		for (let i = from; i < top.length; i++) {
			if (add.some((c) => name(c) === name(top[i][0]))) continue
			go(i + 1, [...add, top[i][0]], s + top[i][1])
		}
	}
	go(0, [], 0)
	if (!best.length) {
		// hardly any heroes to choose from
		for (const [c] of all) if (best.length < want && !best.some((b) => name(b) === name(c))) best.push(c)
	}
	return [...fixed, ...best.map((c) => c.id)]
}

// ───────────────────────────── cards ─────────────────────────────

const typeGoal = (p: Plan) => {
	const allies = p.allies ?? 23
	const rest = MIN_CARDS - allies
	return { Ally: allies, Attachment: Math.round(rest * 0.48), Event: rest - Math.round(rest * 0.48) } as Record<string, number>
}
/** Points a deck wants in each role before more of it is worth less. */
const GOAL: Record<Role, number> = { quest: 34, fight: 28, defend: 26, draw: 14, resources: 12, ready: 7, locations: 8, cancel: 7, heal: 6, threat: 6, shadow: 4 }
interface State {
	H: CardDef[]
	have: Partial<Record<Role, number>>
	/** Allies in the deck per trait. */
	allies: Map<string, number>
}
function stateOf(heroes: string[], cards: string[]): State {
	const have: State['have'] = {}
	const allies: State['allies'] = new Map()
	for (const id of cards) {
		const c = card(id)
		for (const [k, v] of Object.entries(rolesOf(c))) have[k as Role] = (have[k as Role] ?? 0) + v!
		if (c.type === 'Ally') for (const t of traits(c)) allies.set(t, (allies.get(t) ?? 0) + 1)
	}
	return { H: heroes.map(card), have, allies }
}
function score(x: Ctx, { H, have, allies }: State, c: CardDef): number {
	const r = rolesOf(c)
	const t = text(c)
	let s = blend((Object.keys(r) as Role[]).map((k) => Math.min(3.5, r[k]!) * x.w[k] * clamp(1.35 - (have[k] ?? 0) / (GOAL[k] * x.w[k] * 1.3), 0.15, 1.35))) * 1.25
	const cost = typeof c.cost === 'number' ? c.cost : 2
	const payers = c.sphere === 'Neutral' ? H.length : H.filter((h) => h.sphere === c.sphere).length
	s -= cost * 0.75 + Math.max(0, cost - payers * 1.5) * 0.6
	// traits: a card for Dwarves is only good with Dwarves
	const w = wanted(c)
	if (w.length) {
		const onHero = (tr: string) => H.some((h) => traits(h).includes(tr))
		const near = Math.max(...w.map((tr) => allies.get(tr) ?? 0))
		if (/play only if/i.test(t) && !w.every(onHero)) s -= 9
		else if (w.some(onHero)) s += 1.4
		else if (/(attach to|exhaust|if you control|choose|give|return) an? [^.]*(hero|character|ally)|hero(es)? you control|hero's resource pool/i.test(t)) s -= near >= 8 && !/hero/i.test(t) ? 0.5 : 8
		else s -= near >= 6 ? 0 : 2.5
	}
	if (/One Ring/.test(t) && !x.q.dealt.includes('Frodo Baggins')) s -= 9
	if (/search the top [^.]*encounter deck for[^.]*(enemy|location)|^ ?Guarded|\bDoomed \d/i.test(t)) s -= 3
	if (/control of (it|[^.]*) to another player|another player's? control/i.test(t)) s -= 3
	if (/discarded from your deck|no cards in your hand/i.test(t)) s -= 2.5
	// named cards ("Attach to Gandalf") need that character
	const nm = /Attach to ((?:[A-ZÉÓÍÁÚ][\wéóíáúûâêîô'-]+ ?)+)\b/.exec(t)
	if (nm && !/^(A|An)\b/.test(nm[1]) && !H.some((h) => nm[1].startsWith(name(h).split(' ')[0]))) s -= 7
	if (/secrecy \d/i.test(t) && H.reduce((k, h) => k + n(h.cost), 0) > 20) s -= 3
	if (x.plan.tribe && traits(c).includes(x.plan.tribe)) s += 2
	if (!Object.keys(r).length) s -= 1.5
	return s + x.jitter(c.id) * 1.5
}
function candidates(x: Ctx, heroes: string[]): CardDef[] {
	const sp = [...spheresOf(heroes), 'Neutral']
	const heroNames = new Set(heroes.map((h) => name(card(h))))
	return x.pool.filter((c) => c.type !== 'Hero' && sp.includes(c.sphere!) && !(c.unique && (heroNames.has(name(c)) || x.taken.has(name(c)))))
}
const copies = (c: CardDef) => Math.min(copyLimit(c), c.unique || (typeof c.cost === 'number' && c.cost >= 4) ? 2 : 3)

/** The best cards to add next, best first; with a role, the ones that fill it. */
export function suggest(o: AutoOpts, planKey: string, heroes: string[], cards: string[], role?: Role, count = 12): CardDef[] {
	const x = context(o, planOf(planKey))
	const st = stateOf(heroes, cards)
	const min = role && /quest|fight|defend/.test(role) ? 2 : 1
	return candidates(x, heroes)
		.filter((c) => !cards.includes(c.id) && !cardProblem(cards, c.id) && (!role || (rolesOf(c)[role] ?? 0) >= min))
		.map((c) => [c, score(x, st, c) + (role ? Math.min(3, rolesOf(c)[role]!) * 1.5 : 0)] as const)
		.sort((a, b) => b[1] - a[1])
		.slice(0, count)
		.map(([c]) => c)
}
/** Fills a deck up to 50 cards, keeping what's there. */
export function fillDeck(o: AutoOpts, planKey: string, heroes: string[], start: string[] = []): string[] {
	const x = context(o, planOf(planKey))
	const cards = start.slice()
	const goal = typeGoal(x.plan)
	const left = new Set(candidates(x, heroes).filter((c) => !cardProblem(cards, c.id)))
	const of = (t: string) => cards.filter((id) => card(id).type === t).length
	while (cards.length < MIN_CARDS && left.size) {
		let best: CardDef | null = null
		let bs = -Infinity
		const st = stateOf(heroes, cards)
		for (const c of left) {
			const room = goal[c.type] - of(c.type)
			const s = score(x, st, c) + (room > 0 ? Math.min(3, room * 0.3) : -5)
			if (s > bs) {
				bs = s
				best = c
			}
		}
		if (!best) break
		left.delete(best)
		for (let k = copies(best); k > 0 && cards.length < MIN_CARDS && !cardProblem(cards, best.id); k--) cards.push(best.id)
	}
	// a small collection: use the copies held back
	for (const id of [...new Set(cards)]) while (cards.length < MIN_CARDS && !cardProblem(cards, id)) cards.push(id)
	return cards
}

export interface Idea {
	plan: Plan
	deck: PlayerDeck
	/** Points per role, for the little summary. */
	strong: Role[]
}
export function buildDeck(o: AutoOpts, planKey: string): Idea {
	const plan = planOf(planKey)
	const x = context(o, plan)
	const heroes = pickHeroes(x, o.heroes ?? [])
	const cards = heroes.length ? fillDeck(o, planKey, heroes) : []
	const sum: Partial<Record<Role, number>> = {}
	for (const id of [...cards, ...heroes, ...heroes]) for (const [k, v] of Object.entries(rolesOf(card(id)))) sum[k as Role] = (sum[k as Role] ?? 0) + v!
	const strong = (Object.keys(sum) as Role[]).sort((a, b) => sum[b]! / GOAL[b] - sum[a]! / GOAL[a]).slice(0, 3)
	return { plan, strong, deck: { name: `${plan.name}: ${x.q.name.replace(/^ALeP /, '')}`, heroes, cards, from: 'mine' } }
}
/** How many heroes with the plan's trait there are to choose from. */
const tribeOk = (o: AutoOpts, p: Plan) => {
	if (!p.tribe) return true
	const own = o.owned && new Set(o.owned)
	const H = (o.heroes ?? []).map(card)
	if (H.length) return H.every((h) => traits(h).includes(p.tribe!))
	const xs = cardPool().filter((x) => (!own || x.packs.some((k) => own.has(k))) && traits(x.c).includes(p.tribe!))
	return new Set(xs.filter((x) => x.c.type === 'Hero').map((x) => name(x.c))).size >= 3 && xs.filter((x) => x.c.type === 'Ally').length >= 8
}
/** A few different decks for the quest: two all-round plans it calls for, then ideas off the beaten track. */
export function deckIdeas(o: AutoOpts, count = 4): Idea[] {
	const q = questProfile(o.quest)
	const seed = o.seed ?? 1
	const fit: Record<string, number> = {
		balanced: 1.15,
		quest: q.need.quest * 0.6 + q.need.locations * 0.5,
		fight: q.need.fight * 0.6 + q.need.defend * 0.5,
		sneak: 0.5 + q.need.fight * 0.5,
		tricks: (q.need.cancel + q.need.heal + q.need.shadow) / 3,
	}
	const main = PLANS.filter((p) => !p.tribe).sort((a, b) => fit[b.k] - fit[a.k])
	const tribes = PLANS.filter((p) => p.tribe && tribeOk(o, p))
	const turn = tribes.length ? (seed - 1) % tribes.length : 0
	const order = [...main.slice(0, 2), ...[...tribes.slice(turn), ...tribes.slice(0, turn)].slice(0, count - 2)]
	for (const p of main.slice(2)) if (order.length < count) order.push(p)
	const out: Idea[] = []
	const seen = new Set<string>()
	for (const p of order.slice(0, count)) {
		const i = buildDeck({ ...o, seed: seed * 31 + out.length, avoid: out.flatMap((i) => i.deck.heroes.map((h) => name(card(h)))) }, p.k)
		const k = i.deck.heroes.slice().sort().join() + i.deck.cards.slice().sort().join()
		if (!i.deck.heroes.length || seen.has(k)) continue
		seen.add(k)
		out.push(i)
	}
	return out
}
/** Two decks that work together: one quests, the other fights; no hero or unique ally in both. */
export function deckPair(o: AutoOpts): [Idea, Idea] {
	const a = buildDeck(o, 'quest')
	const taken = [...(o.taken ?? []), ...a.deck.heroes.map((h) => name(card(h))), ...a.deck.cards.map(card).filter((c) => c.unique).map(name)]
	const b = buildDeck({ ...o, heroes: [], taken, seed: (o.seed ?? 1) + 7 }, 'fight')
	return [a, b]
}

export const STEPS: { role?: Role; title: string; text: string; add: number }[] = [
	{ role: 'quest', title: 'Questing', text: 'Characters and cards with willpower, to make progress every round.', add: 12 },
	{ role: 'fight', title: 'Fighting', text: 'Attack strength, to clear enemies.', add: 9 },
	{ role: 'defend', title: 'Defending', text: 'Someone has to take the hits.', add: 7 },
	{ role: 'resources', title: 'Resources', text: 'More to spend, and cheaper cards.', add: 4 },
	{ role: 'draw', title: 'Card draw', text: 'Find your good cards sooner.', add: 6 },
	{ role: 'cancel', title: 'Cancels', text: 'Stop the worst encounter cards.', add: 3 },
	{ role: 'locations', title: 'Locations', text: 'Explore or ignore locations in the staging area.', add: 3 },
	{ role: 'threat', title: 'Lowering threat', text: 'Stay under 50, and under the enemies’ radar.', add: 2 },
	{ role: 'heal', title: 'Healing', text: 'Keep your heroes alive.', add: 2 },
	{ title: 'The rest', text: 'The best cards for what your deck still lacks.', add: 99 },
]
