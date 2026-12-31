// Spirit events A-K, first part.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, starterDeck } from '../data/data'
import { botMove } from './bot'
import { cantPlay, newGame, raiseThreat, runJobs, stat, tryApply } from './engine'
import type { Game, Inst, Job } from './types'

const find = (name: string, type: string) => Object.values(CARDS).find((c) => c.name.replace('’', "'") === name && c.type === type && !/^ALeP/.test(c.pack))!.id
function start(): Game {
	let g = newGame({ seed: 7, scenario: 'Q01.1', mode: 'normal', players: [{ name: 'P1', deck: starterDeck('coreLeadership') }] })
	while (g.queue[0]?.kind === 'mulligan' || g.phase === 'setup') g = tryApply(g, botMove(g)!).g
	g.queue = []
	g.jobs = []
	for (const i of Object.values(g.inst)) if (i.zone === 'play' || (i.enc && (i.zone === 'engaged' || i.zone === 'staging'))) i.zone = 'discard' as Inst['zone']
	g.players[0].discard = []
	g.phase = 'planning'
	g.players[0].threat = 30
	return g
}
function put(g: Game, cid: string, more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id: cid, side: 'A', zone: 'play', ctl: 0, owner: 0, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: CARDS[cid].back !== 'player', ...more } as Inst
	return uid
}
const hero = (g: Game, name: string) => put(g, find(name, 'Hero'), { res: 9 })
const settle = (g: Game) => {
	for (let k = 0; k < 10 && g.queue[0]?.kind === 'choose'; k++) g = tryApply(g, botMove(g)!).g
	return g
}
/** Plays the event from hand. */
function play(g: Game, name: string): Game {
	g.players[0].hand = [find(name, 'Event')]
	assert.equal(cantPlay(g, 0, 0), null, name)
	const r = tryApply(g, { t: 'play', player: 0, hand: 0 } as never)
	assert.equal(r.err, null)
	return settle(r.g)
}
/** Takes the offered event. */
function take(g: Game, name: string): Game {
	runJobs(g)
	while (g.queue[0]?.kind === 'ask') g = tryApply(g, { t: 'answer', player: 0, yes: false } as never).g
	assert.equal(g.queue[0]?.kind, 'offer', `${name} is offered`)
	const r = tryApply(g, { t: 'offer', player: 0, id: find(name, 'Event') } as never)
	assert.equal(r.err, null)
	return settle(r.g)
}

test('Against the Shadow: spirit characters defend with willpower, and needs spirit heroes', () => {
	let g = start()
	const e = hero(g, 'Éowyn')
	g = play(g, 'Against the Shadow')
	assert.equal(stat(g, e, 'def'), stat(g, e, 'will'))
	hero(g, 'Legolas')
	g.players[0].hand = [find('Against the Shadow', 'Event')]
	assert.ok(cantPlay(g, 0, 0))
})

test('Free to Choose: offered for an encounter raise only', () => {
	let g = start()
	hero(g, 'Éowyn')
	g.round = 1
	g.players[0].hand = [find('Free to Choose', 'Event')]
	raiseThreat(g, 0, 1, 'refresh')
	runJobs(g)
	assert.equal(g.queue.length, 0)
	raiseThreat(g, 0, 3, 'Doomed 3: a treachery')
	g = take(g, 'Free to Choose')
	assert.equal(g.players[0].threat, 31)
})

test('Island Amid Perils returns a Silvan ally and lowers threat by its cost', () => {
	let g = start()
	hero(g, 'Éowyn')
	const a = put(g, find('Silvan Tracker', 'Ally'))
	const cost = Number(CARDS[g.inst[a].id].cost)
	g = play(g, 'Island Amid Perils')
	assert.equal(g.players[0].threat, 30 - cost)
	assert.ok(g.players[0].hand.includes(find('Silvan Tracker', 'Ally')))
})

test('Elevenses readies questing Hobbits', () => {
	let g = start()
	hero(g, 'Éowyn')
	const h = hero(g, 'Frodo Baggins')
	g.phase = 'staging'
	g.inst[h].committed = true
	g.inst[h].exhausted = true
	g = play(g, 'Elevenses')
	assert.deepEqual([g.inst[h].committed, g.inst[h].exhausted, g.players[0].threat], [false, false, 29])
})

test('Flight to the Sea, Fair and Perilous, Courage Awakened, Children of the Sea', () => {
	let g = start()
	hero(g, 'Éowyn')
	const h = hero(g, 'Glorfindel')
	g = play(g, 'Flight to the Sea')
	assert.ok(g.encounter.includes(find('Wind from the Sea', 'Event')))
	assert.equal(g.players[0].discard.length, 0)
	const atk = stat(g, h, 'atk')
	g = play(g, 'Fair and Perilous')
	assert.equal(stat(g, h, 'atk'), atk + stat(g, h, 'will'))
	g.players[0].threat = 20
	g = play(g, 'Courage Awakened')
	assert.ok(Object.values(g.inst).some((i) => i.mods.some((m) => m.stat === 'will' && m.n === 2)))
	assert.ok(g.players[0].hand.includes(find('Courage Awakened', 'Event')))
	const a = put(g, find('Silvan Tracker', 'Ally'))
	const before = stat(g, a, 'will')
	g = play(g, 'Children of the Sea')
	assert.equal(stat(g, a, 'will'), before + 2)
	assert.equal(g.delayed?.length, 1)
	g.jobs = [structuredClone(g.delayed![0].job)]
	runJobs(g)
	assert.notEqual(g.inst[a]?.zone, 'play')
})

test('Inspiring Presence: cheaper heroes get defense, and attack when paid', () => {
	let g = start()
	hero(g, 'Éowyn')
	const big = hero(g, 'Aragorn')
	const small = hero(g, 'Théodred')
	const [atk, def] = [stat(g, small, 'atk'), stat(g, small, 'def')]
	g.players[0].hand = [find('Inspiring Presence', 'Event')]
	const r = tryApply(g, { t: 'play', player: 0, hand: 0 } as never)
	assert.equal(r.err, null)
	g = r.g
	for (const pick of [[big], [small]]) if (g.queue[0]?.kind === 'choose') g = tryApply(g, { t: 'choose', uids: pick } as never).g
	assert.deepEqual([stat(g, small, 'atk'), stat(g, small, 'def')], [atk + 2, def + 2])
})

test('A Elbereth! Gilthonial!: the attacker goes under the encounter deck', () => {
	let g = start()
	const h = hero(g, 'Glorfindel')
	hero(g, 'Éowyn')
	g.players[0].threat = 20
	const foe = put(g, find('Hill Troll', 'Enemy'), { zone: 'engaged' })
	const id = g.inst[foe].id
	g.phase = 'combat'
	g.players[0].hand = [find('A Elbereth! Gilthonial!', 'Event')]
	g.jobs = [{ title: 'attack', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, sys: { k: 'attackDamage', enemy: foe, player: 0, defender: h } } as unknown as Job]
	g.inst[foe].shadows = []
	runJobs(g)
	g = take(g, 'A Elbereth! Gilthonial!')
	assert.equal(g.encounter.at(-1), id)
	assert.equal(g.players[0].threat, Number(CARDS[id].eng))
})
