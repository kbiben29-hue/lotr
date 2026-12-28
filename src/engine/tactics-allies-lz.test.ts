// Tactics allies L-Z: Veteran Sword-elf, Winged Guardian, Landroval, Vassal of the Windlord, Longbeard Sentry, Nori, Pippin,
// Soldier of Dol Amroth, Northern Bowmaster, Skinbark, Master Ironsmith.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, starterDeck } from '../data/data'
import { botMove } from './bot'
import { parseEffect } from './dsl'
import { abilities } from './text'
import { alonePast, cantPlay, hasKw, newGame, runJobs, stat, tryApply } from './engine'

import { readConstant } from './constants'
import { triggersOf } from './triggers'
import type { Game, Inst, Job } from './types'

const ally = (name: string) => Object.values(CARDS).find((c) => c.name === name && c.type === 'Ally' && c.sphere === 'Tactics')!
const find = (name: string, type: string) => Object.values(CARDS).find((c) => c.name === name && c.type === type)!.id
function start(): Game {
	let g = newGame({ seed: 7, scenario: 'Q01.1', mode: 'normal', players: [{ name: 'P1', deck: starterDeck('coreLeadership') }] })
	while (g.queue[0]?.kind === 'mulligan' || g.phase === 'setup') g = tryApply(g, botMove(g)!).g
	g.queue = []
	g.jobs = []
	for (const i of Object.values(g.inst)) if (i.enc && (i.zone === 'engaged' || i.zone === 'staging')) i.zone = 'discard' as Inst['zone']
	return g
}
function put(g: Game, cid: string, zone: Inst['zone'] = 'play', more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id: cid, side: 'A', zone, ctl: 0, owner: 0, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: CARDS[cid].back !== 'player', ...more } as Inst
	return uid
}
/** Runs an ally's triggered or action effect. */
function act(g: Game, uid: number, more: Partial<Job> = {}) {
	const c = CARDS[g.inst[uid].id]
	const body = abilities(c.text).find((a) => a.kind !== 'passive')!.body
	g.jobs.unshift({ title: c.name, steps: parseEffect(body, { name: c.name, x: false, players: 1, player: true }), i: 0, src: uid, srcId: c.id, player: 0, that: [], picks: {}, ...more })
	runJobs(g)
}

test('every effect and trigger is read', () => {
	for (const name of ['Longbeard Sentry', 'Landroval', 'Winged Guardian', 'Vassal of the Windlord', 'Nori', 'Soldier of Dol Amroth', 'Master Ironsmith']) {
		const c = ally(name)
		for (const a of abilities(c.text).filter((a) => a.kind !== 'passive')) {
			assert.ok(!parseEffect(a.body, { name, x: false, players: 1, player: true }).some((s) => s.s === 'manual'), name)
			if (a.timing) assert.ok(triggersOf(a, name)?.length, `${name}: ${a.timing}`)
		}
	}
})

test('Sentry, Nori, Soldier and Landroval do their effects', () => {
	const g = start()
	const sentry = put(g, ally('Longbeard Sentry').id)
	const def = stat(g, sentry, 'def')
	act(g, sentry)
	assert.equal(stat(g, sentry, 'def'), def + 1)
	assert.ok(hasKw(g, sentry, 'Sentinel'))

	const P = g.players[0]
	const top = P.deck[0]
	P.discard = [top]
	act(g, put(g, ally('Nori').id))
	assert.equal(P.deck.at(-1), top)

	act(g, put(g, ally('Soldier of Dol Amroth').id))
	assert.equal(P.soldier?.n, 1)

	const hero = find('Legolas', 'Hero')
	P.discard = [hero]
	act(g, put(g, ally('Landroval').id), { gone: { id: hero, owner: 0, mire: 0, over: 0, threat: 0 } })
	assert.ok(Object.values(g.inst).some((i) => i.id === hero && i.zone === 'play' && i.damage === 1))
	assert.equal(P.discard.length, 0)
})

test('Sword-elf counts copies, Bowmaster needs an enemy, Ironsmith attaches to the hero who paid', () => {
	const g = start()
	const P = g.players[0]
	const elf = put(g, ally('Veteran Sword-elf').id)
	const atk = stat(g, elf, 'atk')
	P.discard = [ally('Veteran Sword-elf').id, ally('Veteran Sword-elf').id]
	assert.equal(stat(g, elf, 'atk'), atk + 2)

	for (const i of Object.values(g.inst)) if (CARDS[i.id].type === 'Hero') i.res = 0
	const hero = put(g, find('Legolas', 'Hero'), 'play', { res: 9 })
	g.phase = 'planning'
	P.hand = [ally('Northern Bowmaster').id]
	assert.match(cantPlay(g, 0, 0)!, /engaged/)
	put(g, find('Hill Troll', 'Enemy'), 'engaged')
	assert.equal(cantPlay(g, 0, 0), null)

	const axe = find('Dwarrowdelf Axe', 'Attachment')
	const blade = find('Blade of Gondolin', 'Attachment')
	P.hand = [ally('Master Ironsmith').id]
	P.discard = [blade, axe]
	let r = tryApply(g, { t: 'play', player: 0, hand: 0 })
	assert.equal(r.err, null)
	const smith = Object.values(r.g.inst).find((i) => i.id === ally('Master Ironsmith').id)!
	assert.equal(smith.paidBy, hero)
	if (r.g.queue[0]?.kind === 'ask') r = tryApply(r.g, { t: 'answer', yes: true } as never)
	assert.equal(r.g.queue[0]?.kind, 'search')
	r = tryApply(r.g, { t: 'search', picks: [0] })
	assert.ok(Object.values(r.g.inst).some((i) => i.attachedTo === hero))
})

test('Skinbark goes past an Orc’s defense, Pippin’s bonus is read', () => {
	const g = start()
	const bark = put(g, ally('Skinbark').id)
	assert.ok(alonePast(g, bark, put(g, find('Dol Guldur Orcs', 'Enemy'), 'engaged')))
	assert.ok(!alonePast(g, bark, put(g, find('Hill Troll', 'Enemy'), 'engaged')))
	assert.ok(readConstant('~ gets +2 [attack] while attacking an enemy with an engagement cost higher than your threat.', 'Pippin'))
})

test('Landroval flies home and brings a destroyed hero back', () => {
	const g = start()
	const bird = put(g, ally('Landroval').id)
	const hero = put(g, find('Legolas', 'Hero'))
	g.jobs.unshift({ title: 'hit', steps: [{ s: 'damage', to: { r: 'that' }, n: 20 }], i: 0, src: null, player: 0, that: [hero], picks: {} })
	runJobs(g)
	assert.equal(g.queue[0]?.kind, 'ask')
	const r = tryApply(g, botMove(g)!)
	assert.equal(r.err, null)
	assert.ok(!r.g.inst[bird] || r.g.inst[bird].zone !== 'play')
	assert.ok(r.g.players[0].hand.includes(ally('Landroval').id))
	assert.ok(Object.values(r.g.inst).some((i) => i.id === find('Legolas', 'Hero') && i.zone === 'play' && i.damage === 1))
})

test('Master Ironsmith: with two heroes able to pay, the player picks which', () => {
	const g = start()
	for (const i of Object.values(g.inst)) if (CARDS[i.id].type === 'Hero') i.res = 0
	const a = put(g, find('Legolas', 'Hero'), 'play', { res: 5 })
	const b = put(g, '51223bd0-ffd1-11df-a976-0801200c9004', 'play', { res: 3 })
	g.phase = 'planning'
	g.players[0].hand = [ally('Master Ironsmith').id]
	g.players[0].discard = [find('Dwarrowdelf Axe', 'Attachment')]
	let r = tryApply(g, { t: 'play', player: 0, hand: 0 })
	assert.equal(r.err, null)
	const h = r.g.queue[0]
	assert.equal(h.kind, 'choose')
	assert.ok(h.kind === 'choose' && h.options.includes(a) && h.options.includes(b))
	r = tryApply(r.g, { t: 'choose', uids: [b] } as never)
	assert.equal(r.err, null)
	assert.equal(r.g.inst[b].res, 0)
	assert.equal(r.g.inst[a].res, 5)
	assert.equal(Object.values(r.g.inst).find((i) => i.id === ally('Master Ironsmith').id)!.paidBy, b)
	assert.deepEqual(r.g.players[0].hand, [])
})
