// Dwarf Pipe, Grey Cloak, The Fall of Gil-Galad, Hobbit Pipe, Herugrim, King of Dale, Inner Strength, Hobbit Pony.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, starterDeck } from '../data/data'
import { botMove } from './bot'
import { attachTargetOk, cantUse, cardAbilities, costOf, newGame, runJobs, stat, tryApply } from './engine'
import { readCost } from './costs'
import { parseEffect } from './dsl'
import { abilities } from './text'
import { triggersOf } from './triggers'
import type { Game, Inst, Intent } from './types'

const find = (name: string, type = 'Attachment') => Object.values(CARDS).find((c) => c.name === name && c.type === type)!.id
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
const hero = (g: Game, name: string) => put(g, find(name, 'Hero'))
const use = (g: Game, uid: number) => {
	const line = cardAbilities(g, uid)[0].line
	assert.equal(cantUse(g, 0, uid, line), null)
	const r = tryApply(g, { t: 'ability', player: 0, uid, line } as Intent)
	assert.equal(r.err, null)
	return r.g
}

test('Hobbit Pony commits its hero, once', () => {
	let g = start()
	const h = hero(g, 'Frodo Baggins')
	const pony = on(g, 'Hobbit Pony', h)
	g.phase = 'quest'
	g = use(g, pony)
	assert.equal(g.inst[h].committed, true)
	assert.equal(g.inst[pony].exhausted, true)
	assert.ok(cantUse(g, 0, pony, cardAbilities(g, pony)[0].line))
})

test('King of Dale makes the next Dale ally cheaper', () => {
	let g = start()
	const h = hero(g, 'Brand son of Bain')
	const king = on(g, 'King of Dale', h)
	const ally = Object.values(CARDS).find((c) => c.type === 'Ally' && /\bDale\./.test(c.traits ?? '') && Number(c.cost) >= 2)!
	g.phase = 'planning'
	g = use(g, king)
	assert.equal(costOf(g, 0, ally.id), Number(ally.cost) - 1)
})

test('Herugrim is cheaper on Théoden and adds willpower to attack', () => {
	const g = start()
	const id = find('Herugrim')
	const full = Number(CARDS[id].cost)
	const th = hero(g, 'Théoden')
	assert.equal(attachTargetOk(g, id, th, 0), null)
	assert.equal(costOf(g, 0, id, th), full - 1)
	const sword = on(g, 'Herugrim', th)
	const was = stat(g, th, 'atk')
	g.jobs = [{ title: 'Herugrim', steps: [{ s: 'gear', do: 'blade' }], i: 0, src: sword, player: 0, that: [], picks: {} }]
	runJobs(g)
	assert.equal(stat(g, th, 'atk'), was + stat(g, th, 'will'))
})

test('Hobbit Pipe attaches to a Hobbit and The Fall of Gil-Galad lowers threat', () => {
	let g = start()
	const h = hero(g, 'Frodo Baggins')
	assert.equal(attachTargetOk(g, find('Hobbit Pipe'), h, 0), null)
	const fall = on(g, 'The Fall of Gil-Galad', h)
	g.round = 1
	const threat = g.players[0].threat
	g.jobs = [{ title: 'kill', steps: [{ s: 'damage', to: { r: 'named', name: 'Frodo Baggins' }, n: 9 }], i: 0, src: null, player: 0, that: [], picks: {} }]
	runJobs(g)
	while (g.queue[0]?.kind === 'ask') g = tryApply(g, { t: 'answer', yes: true } as never).g
	assert.ok(g.victory.includes(find('The Fall of Gil-Galad')), `${g.inst[fall]?.zone}`)
	assert.equal(g.players[0].threat, threat - Number(CARDS[find('Frodo Baggins', 'Hero')].cost))
})

test('Hobbit Pipe draws when an event lowers threat, Dwarf Pipe and Inner Strength read', () => {
	const pipe = CARDS[find('Hobbit Pipe')]
	const lines = (c: typeof pipe) => abilities(c.text).filter((a) => a.kind === 'response')
	assert.deepEqual(triggersOf(lines(pipe)[0], pipe.name), [{ k: 'threatDown', p: 'you', event: true }])
	for (const c of Object.values(CARDS).filter((c) => c.name === 'Dwarf Pipe')) assert.ok(readCost(lines(c)[0].cost!, c.name), c.id)
	const inner = CARDS[find('Inner Strength')]
	const a = lines(inner)[0]
	assert.deepEqual(parseEffect(a.body, { name: inner.name, players: 1 }), [{ s: 'cancel', what: 'shadow' }])
	assert.deepEqual(triggersOf(a, inner.name), [{ k: 'shadowFx' }])
})

test('Grey Cloak keeps the chosen enemy from engaging', () => {
	let g = start()
	const h = hero(g, 'Frodo Baggins')
	const cloak = on(g, 'Grey Cloak', h)
	const orc = put(g, find('Hill Troll', 'Enemy'), 'staging', { ctl: null as never })
	for (const i of Object.values(g.inst)) if (i.enc && i.uid !== orc && i.zone === 'staging') i.zone = 'discard' as Inst['zone']
	g.phase = 'encounter'
	g = use(g, cloak)
	if (g.queue[0]?.kind === 'choose') g = tryApply(g, { t: 'choose', uids: [orc] } as never).g
	assert.equal(g.inst[orc].unchecked?.[0], g.round)
})
