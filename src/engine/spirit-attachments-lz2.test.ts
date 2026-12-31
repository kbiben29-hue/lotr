// Map of Earnil, Silver Harp, Silver Lamp, Thrór's Key, To the Sea, Warden of Arnor, Windfola; and Mirror of Galadriel in play.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, starterDeck } from '../data/data'
import { botMove } from './bot'
import { apply, cardAbilities, costOf, newGame, runJobs, tryApply } from './engine'
import { isBlank } from './rules'
import type { Game, Inst, Intent, Job } from './types'

const all = Object.values(CARDS)
const find = (name: string, type = 'Attachment') => all.find((c) => c.name === name && c.type === type)!.id
function start(): Game {
	let g = newGame({ seed: 7, scenario: 'Q01.1', mode: 'normal', players: [{ name: 'P1', deck: starterDeck('coreLeadership') }] })
	while (g.queue[0]?.kind === 'mulligan' || g.phase === 'setup') g = tryApply(g, botMove(g)!).g
	g.queue = []
	g.jobs = []
	return g
}
function put(g: Game, cid: string, zone: Inst['zone'] = 'play', more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id: cid, side: 'A', zone, ctl: 0, owner: 0, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: CARDS[cid].back !== 'player', ...more } as Inst
	return uid
}
const on = (g: Game, name: string, host: number) => put(g, find(name), 'attached', { attachedTo: host })
const hero = (g: Game, name: string, more: Partial<Inst> = {}) => put(g, find(name, 'Hero'), 'play', more)
const run = (g: Game, steps: Job['steps'], more: Partial<Job> = {}) => {
	g.jobs = [{ title: 't', steps, i: 0, src: null, player: 0, that: [], picks: {}, ...more }]
	runJobs(g)
}
/** Answer whatever is asked: yes, or the choice at `at` (the first `pick` cards of a search). */
function answer(g: Game, at = 0): Game {
	const q = g.queue[0] as any
	const it = q.kind === 'ask' ? { t: 'answer', yes: true } : q.kind === 'choose' ? { t: 'choose', uids: [q.options[at]], at } : q.kind === 'search' ? { t: 'search', picks: Array.from({ length: q.pick }, (_, k) => at + k) } : null
	assert.ok(it, q.kind)
	const r = tryApply(g, it as Intent)
	assert.equal(r.err, null)
	return r.g
}
const drain = (g: Game) => {
	for (let k = 0; k < 10 && g.queue.length; k++) g = answer(g)
	return g
}
const use = (g: Game, uid: number) => {
	const r = tryApply(g, { t: 'ability', player: 0, uid, line: cardAbilities(g, uid)[0].line } as Intent)
	assert.equal(r.err, null)
	return r.g
}

test('Silver Harp takes a discarded card back', () => {
	let g = start()
	const harp = on(g, 'Silver Harp', hero(g, 'Frodo Baggins'))
	const had = [...g.players[0].hand]
	run(g, [{ s: 'discardRandom', who: 'you', n: 1 }])
	g = drain(g)
	assert.deepEqual([...g.players[0].hand].sort(), had.sort())
	assert.equal(g.inst[harp].exhausted, true)
})

test('Windfola puts its hero back on the quest', () => {
	let g = start()
	const h = hero(g, 'Frodo Baggins', { committed: true, exhausted: true })
	on(g, 'Windfola', h)
	g.phase = 'quest'
	run(g, [{ s: 'removeFromQuest', to: { r: 'named', name: 'Frodo Baggins' } }])
	g = drain(g)
	assert.equal(g.inst[h].committed, true)
})

test('Map of Earnil plays a Spirit event from the discard pile, then puts it under the deck', () => {
	for (const c of all.filter((c) => c.name === 'Map of Earnil')) {
		let g = start()
		const h = hero(g, 'Éowyn', { res: 9 })
		const map = put(g, c.id, 'attached', { attachedTo: h })
		const test = all.find((c) => c.name === "The Galadhrim's Greeting")!
		g.players[0].discard = [test.id]
		g.players[0].threat = 30
		g.phase = 'planning'
		g = use(g, map)
		g = answer(g)
		assert.equal(g.queue[0]?.kind, 'offer')
		let r = tryApply(g, { t: 'offer', id: test.id } as never)
		assert.equal(r.err, null)
		g = drain(r.g)
		assert.ok(g.players[0].threat < 30)
		assert.equal(g.players[0].deck.at(-1), test.id)
		assert.equal(g.players[0].discard.includes(test.id), false)
	}
})

test('To the Sea makes the next Noldor ally cheaper', () => {
	let g = start()
	const sea = on(g, 'To the Sea, to the Sea!', hero(g, 'Frodo Baggins'))
	const ally = all.find((c) => c.type === 'Ally' && /\bNoldor\b/.test(c.traits ?? '') && Number(c.cost) >= 3)!
	g.phase = 'planning'
	const hand = g.players[0].hand.length
	g = use(g, sea)
	g = answer(g, 1) // discard 2
	g = answer(g)
	assert.equal(g.players[0].hand.length, hand - 2)
	assert.equal(costOf(g, 0, ally.id), Number(ally.cost) - 2)
})

test('Thrór’s Key blanks the location it moves to', () => {
	for (const c of all.filter((c) => /^Thr.r's Key$|^Thr.r’s Key$/.test(c.name))) {
		let g = start()
		const key = put(g, c.id, 'attached', { attachedTo: hero(g, 'Frodo Baggins') })
		const loc = put(g, all.find((c) => c.type === 'Location')!.id, 'staging', { ctl: null as never })
		assert.equal(isBlank(g, g.inst[loc]), false)
		run(g, [{ s: 'attachNamed', name: c.name, to: { r: 'that' } }], { that: [loc] })
		assert.equal(g.inst[key].attachedTo, loc)
		assert.equal(isBlank(g, g.inst[loc]), true, `${c.id} ${g.inst[key].zone} ${CARDS[c.id].type}`)
	}
})

test('Warden of Arnor: progress on the first location revealed each round', () => {
	const g = start()
	on(g, 'Warden of Arnor', hero(g, 'Frodo Baggins', { committed: true }))
	const loc = all.find((c) => c.type === 'Location' && c.back !== 'player' && Number(c.qp) > 1 && !c.text)!.id
	g.phase = 'staging'
	g.encounter = [loc, loc]
	const sys = { title: 'r', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, sys: { k: 'reveal', player: 0 } } as unknown as Job
	g.jobs = [sys, structuredClone(sys)]
	runJobs(g)
	const got = Object.values(g.inst).filter((i) => i.id === loc && i.zone === 'staging').map((i) => i.progress)
	assert.deepEqual(got, [1, 0])
})

test('Silver Lamp: shadows are dealt face up while its hero is ready', () => {
	for (const ready of [true, false]) {
		let g = start()
		on(g, 'Silver Lamp', hero(g, 'Frodo Baggins', { exhausted: !ready }))
		const orc = put(g, find('Hill Troll', 'Enemy'), 'engaged')
		g.encounter = [find('Hill Troll', 'Enemy')]
		const r = tryApply(g, { t: 'manual', op: { op: 'shadow', uid: orc } } as Intent)
		assert.equal(r.err, null)
		g = r.g
		assert.equal(g.inst[orc].shadows.length, 1, 'dealt')
		assert.equal(g.inst[orc].lit?.length ?? 0, ready ? 1 : 0)
	}
})

test('Mirror of Galadriel: search, keep one, shuffle, discard one at random', () => {
	let g = start()
	const mirror = on(g, 'Mirror of Galadriel', hero(g, 'Galadriel'))
	g.phase = 'planning'
	const { hand, deck, discard } = structuredClone(g.players[0])
	g = use(g, mirror)
	g = answer(g)
	assert.equal(g.players[0].hand.length, hand.length)
	assert.equal(g.players[0].deck.length, deck.length - 1)
	assert.equal(g.players[0].discard.length, discard.length + 1)
	assert.equal(g.inst[mirror].exhausted, true)
})
