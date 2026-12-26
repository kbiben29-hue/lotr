// Leadership events A-K that used to need doing by hand.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { eventAbility, newGame, runJobs, tryApply } from './engine'
import { parseEffect } from './dsl'
import { abilities } from './text'
import { forbidden } from './rules'
import type { Game, Inst, Job } from './types'

const id = (name: string, type = 'Event') => Object.values(CARDS).find((c) => c.name === name && c.type === type)!.id
function act(g: Game, it: Parameters<typeof tryApply>[1]): Game {
	const r = tryApply(g, it)
	assert.equal(r.err, null)
	return r.g
}
function start(): Game {
	let g = newGame({ seed: 7, scenario: 'Q01.1', mode: 'normal', players: [{ name: 'P1', deck: starterDeck('coreLeadership') }, { name: 'P2', deck: starterDeck('coreLeadership') }] })
	while (g.queue[0]?.kind === 'mulligan' || g.phase === 'setup') g = act(g, botMove(g)!)
	return g
}
function put(g: Game, cid: string, zone: Inst['zone'] = 'play', more: Partial<Inst> = {}): Inst {
	const uid = g.next++
	return (g.inst[uid] = { uid, id: cid, side: 'A', zone, ctl: 0, owner: 0, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: card(cid).back !== 'player', ...more })
}
const heroOf = (g: Game, p = 0) => Object.values(g.inst).find((i) => i.zone === 'play' && i.ctl === p && card(i.id).type === 'Hero')!
const foe = (g: Game) => put(g, id('Hill Troll', 'Enemy'), 'engaged', { enc: true })
/** Runs an event's effect, answering yes to everything. */
function play(g: Game, name: string, player = 0): Game {
	const c = card(id(name))
	const a = eventAbility(c.id)!
	const steps = parseEffect(a.body, { name, players: 2, player: true })
	assert.ok(steps.every((s) => s.s !== 'manual'), name)
	const job: Job = { title: name, steps, i: 0, src: null, srcId: c.id, player, that: [], picks: {} }
	g.queue = []
	g.jobs = [job]
	runJobs(g)
	for (let k = 0; k < 20 && g.queue.length && g.queue[0].kind !== 'manual'; k++) g = act(g, botMove(g)!)
	return g
}

test('Descendants of Kings readies Dúnedain, one for each enemy engaged', () => {
	let g = start()
	const ranger = Object.values(CARDS).find((c) => c.type === 'Ally' && /\bDúnedain\./.test(c.traits ?? ''))!
	const a = put(g, ranger.id, 'play', { exhausted: true })
	foe(g)
	g = play(g, 'Descendants of Kings')
	assert.equal(g.inst[a.uid].exhausted, false)
})

test('Knowledge of the Enemy: a resource for each enemy engaged', () => {
	let g = start()
	foe(g)
	foe(g)
	const sum = (x: Game) => Object.values(x.inst).filter((i) => i.zone === 'play' && i.ctl === 0).reduce((t, i) => t + i.res, 0)
	const before = sum(g)
	g = play(g, 'Knowledge of the Enemy')
	assert.equal(sum(g), before + 2)
})

test('Follow Me! takes the first player token and draws', () => {
	let g = start()
	const hand = g.players[1].hand.length
	g = play(g, 'Follow Me!', 1)
	assert.equal(g.first, 1)
	assert.equal(g.players[1].hand.length, hand + 1)
})

test('Horns! Horns! Horns!: the ally comes in, and goes back to the deck later', () => {
	let g = start()
	const ally = Object.values(CARDS).find((c) => c.type === 'Ally' && c.sphere === 'Leadership')!
	g.players[0].hand = [ally.id]
	g.players[1].hand = []
	g = play(g, 'Horns! Horns! Horns!')
	assert.ok(Object.values(g.inst).some((i) => i.id === ally.id && i.zone === 'play'))
	assert.equal(g.delayed?.filter((d) => d.at === 'phase').length, 1)
	assert.equal(g.delayed!.at(-1)!.job.that.length, 1)
})

test('Ever Onward spares one player the threat of a failed quest', () => {
	let g = start()
	g.players[0].hand = [id('Ever Onward')]
	g.players[1].hand = []
	heroOf(g).res = 3
	for (const i of Object.values(g.inst)) if (card(i.id).type === 'Hero' && i.ctl === 0) i.res = 3
	put(g, id('Hill Troll', 'Enemy'), 'staging', { enc: true })
	const before = g.players.map((p) => p.threat)
	g.phase = 'quest'
	g.queue = []
	g.jobs = [{ title: '', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, sys: { k: 'questResolve' } } as unknown as Job]
	runJobs(g)
	for (let k = 0; k < 10 && g.queue.length && g.players[1].threat === before[1]; k++) g = act(g, botMove(g)!)
	assert.equal(g.players[0].threat, before[0])
	assert.ok(g.players[1].threat > before[1])
})

test('Fresh Tracks: 1 damage, and no engagement check on that enemy', () => {
	let g = start()
	const troll = put(g, id('Hill Troll', 'Enemy'), 'staging', { enc: true })
	const a = abilities(card(id('Fresh Tracks')).text)[0]
	const job: Job = { title: 'Fresh Tracks', steps: parseEffect(a.body, { name: 'Fresh Tracks', players: 2, player: true }), i: 0, src: null, player: 0, that: [troll.uid], picks: {} }
	g.queue = []
	g.jobs = [job]
	runJobs(g)
	assert.equal(g.inst[troll.uid].damage, 1)
	assert.ok(forbidden(g, 'check', troll.uid))
})
