// Over the Misty Mountains Grim: the wordings and rules its cards needed.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, starterDeck } from '../data/data'
import { parseEffect, type Step } from './dsl'
import { newGame, runJobs, tryApply } from './engine'
import { amount, readConstant } from './constants'
import * as R from './rules'
import type { Game, Inst, Job } from './types'

const read = (t: string, name = 'Test Card') => parseEffect(t, { name, players: 2 })
const idOf = (name: string, type?: string) => Object.values(CARDS).find((c) => c.name === name && (!type || c.type === type))!.id
const setup = (seed = 3): Game => newGame({ seed, scenario: 'Q0A.2', mode: 'normal', players: ['coreLeadership', 'coreTactics'].map((d, i) => ({ name: `P${i + 1}`, deck: starterDeck(d) })) })
function put(g: Game, id: string, zone: Inst['zone'], more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id, side: 'A', zone, ctl: null, owner: null, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: true, ...more }
	return uid
}
function run(g: Game, text: string, more: Partial<Job> = {}, name = 'Test Card'): Game {
	const steps = read(text, name)
	assert.ok(!JSON.stringify(steps).includes('"manual"'), text)
	g.jobs.unshift({ title: 'Test', steps, i: 0, src: null, player: 0, that: [], picks: {}, ...more })
	runJobs(g)
	return g
}
const answer = (g: Game, it: Parameters<typeof tryApply>[1]) => {
	const r = tryApply(g, it)
	assert.equal(r.err, null)
	return r.g
}

test('Misty Mountains wordings are read', () => {
	assert.deepEqual(read('That character takes 3 damage and is removed from the quest.').map((s) => s.s), ['damage', 'removeFromQuest'])
	const d = read('The first player chooses 1 Stone-giant in the staging area. At the end of the quest phase, that Stone-giant engages the player with the highest threat.')
	assert.deepEqual(d.map((s) => s.s), ['pick', 'delay'])
	assert.deepEqual((d[1] as Extract<Step, { s: 'delay' }>).steps, [{ s: 'engage', to: { r: 'that' }, who: 'highest' }])
	const r = read('Reveal 3 encounter cards per player. Bilbo Baggins may spend X resources to reduce the total number of encounter cards revealed by X. (To a minimum of 1.)')
	assert.deepEqual(r, [{ s: 'reveal', n: 3, perPlayer: true, bilbo: true }])
	assert.equal(read('Each player may search his deck for 1 treasure card and add it to his hand, then shuffle his deck.').some((s) => JSON.stringify(s).includes('searchDeck')), true)
	const gg = read('Discard the top card of the encounter deck. If it is a Goblin enemy, put it into play engaged with the defending player and deal it a shadow card.')
	assert.deepEqual(gg.map((s) => s.s), ['discardEnc', 'found', 'extraShadow'])
	assert.equal(read("The first player may spend 2 [baggins] resources to treat Front Porch's printed text box as if it were blank until the end of the round.", 'Front Porch').some((s) => JSON.stringify(s).includes('"blank"')), true)
	// amounts
	const sw = amount('the total number of Goblin enemies engaged with him and in the staging area')
	assert.ok(sw?.plus)
	assert.deepEqual(amount('the combined printed cost of the cards he discarded'), { base: 0, mul: 1, of: { o: 'discardCost' } })
	// always-on text
	assert.deepEqual(readConstant('While Narrow Ledge is the active location, each player cannot commit more than 3 characters to the quest.', 'Narrow Ledge')?.[0].eff, [{ e: 'commitMax', n: 3 }])
	assert.deepEqual(readConstant('While at least one Stone-Giant is in the staging area, the Galloping Boulders card gains surge.', 'Stone-Giant')?.[0].eff, [{ e: 'kw', kw: 'Surge' }])
})

test('Swish, smack!: damage for Goblins engaged with you and in the staging area', () => {
	let g = setup()
	const gob = idOf('Goblin Sniper', 'Enemy')
	put(g, gob, 'staging')
	put(g, gob, 'engaged', { ctl: 0 })
	put(g, gob, 'engaged', { ctl: 1 })
	g.queue = []
	g.jobs = []
	g = run(g, 'Each player must assign damage among characters he controls equal to the total number of Goblin enemies engaged with him and in the staging area.')
	const a = g.queue.find((q) => q.kind === 'assign')
	assert.ok(a && a.kind === 'assign')
	assert.equal(a.n, 2)
})

test('Lightning Splinters: damage equal to the cost of what you discarded', () => {
	let g = setup()
	g.queue = []
	g.jobs = []
	g.players.length = 1
	const hand = g.players[0].hand.slice(0, 3)
	const cost = hand.reduce((t, id) => t + (Number(CARDS[id].cost) || 0), 0)
	g = run(g, 'Each player must choose and discard 3 cards from his hand. Each player assigns X damage among characters he controls, where X is the combined printed cost of the cards he discarded.')
	const q = g.queue[0]
	assert.equal(q.kind, 'search')
	g = answer(g, { t: 'search', picks: q.kind === 'search' ? hand.map((id) => q.cards.indexOf(id)) : [] })
	const a = g.queue[0]
	if (cost) assert.ok(a?.kind === 'assign' && a.n === cost)
	else assert.equal(a, undefined)
})

test('Dark Passages: two active locations, progress on both, the second moves up', () => {
	let g = setup()
	g.queue = []
	g.jobs = []
	const loc = Object.values(CARDS).filter((c) => c.type === 'Location' && typeof c.qp === 'number' && c.qp > 0)
	const a = put(g, loc[0].id, 'active')
	g.active = a
	const b = put(g, loc[1].id, 'staging')
	g = run(g, 'Choose a location in the staging area with a title other than Dark Passages and make it the active location. (If there was already an active location, there are now 2 active locations.)')
	if (g.queue[0]?.kind === 'choose') g = answer(g, { t: 'choose', uids: [b] })
	assert.equal(g.active, a)
	assert.equal(g.active2, b)
	assert.equal(g.inst[b].zone, 'active')
	// the first one goes: the second is the active location
	g.inst[a].progress = 99
	g = run(g, 'Deal 0 damage to each enemy.')
	assert.ok(!g.inst[a])
	assert.equal(g.active, b)
	assert.equal(g.active2, null)
})

test('Guffawing of Giants: the chosen Stone-giant engages at the end of the quest phase', () => {
	let g = setup()
	g.queue = []
	g.jobs = []
	const sg = put(g, idOf('Stone-Giant'), 'staging')
	g = run(g, 'The first player chooses 1 Stone-giant in the staging area. At the end of the quest phase, that Stone-giant engages the player with the highest threat.')
	if (g.queue[0]?.kind === 'choose') g = answer(g, { t: 'choose', uids: [sg] })
	assert.equal(g.delayed?.length, 1)
	assert.equal(g.inst[sg].zone, 'staging')
	g.jobs.unshift(g.delayed![0].job)
	g.delayed = []
	runJobs(g)
	assert.equal(g.inst[sg].zone, 'engaged')
})

test('Stone-Giant gives Galloping Boulders surge; Narrow Ledge caps commits', () => {
	const g = setup()
	for (const i of Object.values(g.inst)) if (CARDS[i.id].name === 'Stone-Giant') delete g.inst[i.uid]
	const gb = idOf('Galloping Boulders')
	assert.equal(R.asIf(g, gb, 0, (u) => R.kwGains(g, u).gain.includes('Surge')), false)
	put(g, idOf('Stone-Giant'), 'staging')
	assert.equal(R.asIf(g, gb, 0, (u) => R.kwGains(g, u).gain.includes('Surge')), true)
	assert.equal(R.commitMax(g), null)
	const nl = put(g, idOf('Narrow Ledge'), 'active')
	g.active = nl
	assert.equal(R.commitMax(g), 3)
})

test('Bilbo Baggins spends resources to reveal fewer cards', () => {
	let g = setup()
	g.queue = []
	g.jobs = []
	const bilbo = Object.values(g.inst).find((i) => CARDS[i.id].name === 'Bilbo Baggins')
	assert.ok(bilbo, 'Bilbo is dealt in this quest')
	bilbo.res = 3
	const before = g.encounter.length
	g = run(g, 'Reveal 2 encounter cards per player. Bilbo Baggins may spend X resources to reduce the total number of encounter cards revealed by X.')
	const q = g.queue[0]
	assert.ok(q?.kind === 'ask' && q.options?.length === 4)
	g = answer(g, { t: 'answer', yes: true, pick: 3 })
	assert.equal(g.inst[bilbo.uid].res, 0)
	assert.equal(before - g.encounter.length >= 1, true)
})

test('Front Porch: a blank text box stops its rules for the round', () => {
	const g = setup()
	const fp = put(g, idOf('Front Porch'), 'active')
	g.active = fp
	const gob = put(g, idOf('Goblin Sniper', 'Enemy'), 'engaged', { ctl: 0 })
	assert.equal(R.forbidden(g, 'beAttacked', gob), true)
	g.inst[fp].blank = g.round
	assert.equal(R.forbidden(g, 'beAttacked', gob), false)
})
