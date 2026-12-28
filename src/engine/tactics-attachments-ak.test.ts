// Grappling Hook, Dagger, Dwarrowdelf Axe, Great Yew Bow, Golden Belt and Shield, Black Arrow, Followed, Durin's Axe, Keeping Count, Book of Eldacar.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, starterDeck } from '../data/data'
import { botMove } from './bot'
import { attachTargetOk, cantUse, cardAbilities, newGame, questTotals, runJobs, stat, tryApply } from './engine'
import type { Game, Inst, Intent } from './types'

const find = (name: string, type = 'Attachment', sphere?: string) => Object.values(CARDS).find((c) => c.name === name && c.type === type && (!sphere || c.sphere === sphere))!.id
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
const on = (g: Game, name: string, host: number, more: Partial<Inst> = {}) => put(g, find(name), 'attached', { attachedTo: host, ...more })
const hero = (g: Game) => put(g, find('Legolas', 'Hero', 'Tactics'))
const troll = (g: Game, zone: Inst['zone'] = 'engaged') => put(g, find('Hill Troll', 'Enemy'), zone, zone === 'engaged' ? {} : { ctl: null as never })
const use = (g: Game, uid: number) => {
	const line = cardAbilities(g, uid)[0].line
	assert.equal(cantUse(g, 0, uid, line), null)
	const r = tryApply(g, { t: 'ability', player: 0, uid, line } as Intent)
	assert.equal(r.err, null)
	return r.g
}
/** Says yes to every response offered. */
function yes(g: Game): Game {
	while (g.queue[0]?.kind === 'ask') g = tryApply(g, { t: 'answer', yes: true } as never).g
	return g
}
function attack(g: Game, enemy: number, attackers: number[]): Game {
	g.phase = 'combat'
	g.queue = [{ kind: 'attack', player: 0, options: [enemy] }]
	const r = tryApply(g, { t: 'attack', enemy, attackers })
	assert.equal(r.err, null)
	return r.g
}

test('Dagger and Keeping Count add attack, Golden Belt a third restricted slot', () => {
	const g = start()
	const h = hero(g)
	const base = stat(g, h, 'atk')
	const foe = troll(g)
	on(g, 'Dagger of Westernesse', h)
	assert.equal(stat(g, h, 'atk'), base + 1)
	g.players[0].threat = 20
	g.fight = { attackers: [h], defender: foe }
	assert.equal(stat(g, h, 'atk'), base + 2)
	g.fight = undefined
	on(g, 'Keeping Count', h)
	on(g, 'Keeping Count', put(g, find('Gimli', 'Hero', 'Tactics')), { res: 2 })
	assert.equal(stat(g, h, 'atk'), base + 3)
	on(g, 'Dwarrowdelf Axe', h)
	const bow = find('Bow of Yew')
	assert.match(attachTargetOk(g, bow, h) ?? '', /restricted|attaches to/)
	const gim = put(g, find('Gimli', 'Hero', 'Tactics'))
	on(g, 'Dagger of Westernesse', gim)
	on(g, 'Dwarrowdelf Axe', gim)
	assert.match(attachTargetOk(g, find('Dagger of Westernesse'), gim)!, /2 restricted/)
	on(g, 'Golden Belt', gim)
	assert.equal(attachTargetOk(g, find('Dagger of Westernesse'), gim), null)
})

test('Black Arrow gives +5 for one attack and goes to the victory display; Dwarrowdelf Axe hurts the defender', () => {
	let g = start()
	const h = hero(g)
	const foe = troll(g)
	const arrow = on(g, 'Black Arrow', h)
	const atk = stat(g, h, 'atk')
	const def = stat(g, foe, 'def')
	g = yes(attack(g, foe, [h]))
	assert.equal(g.inst[foe].damage, Math.max(0, atk + 5 - def))
	assert.ok(!g.inst[arrow])
	assert.ok(g.victory.includes(find('Black Arrow')))
	assert.equal(stat(g, h, 'atk'), atk)

	g = start()
	const d = hero(g)
	const e = troll(g)
	on(g, 'Dwarrowdelf Axe', d)
	const hit = Math.max(0, stat(g, d, 'atk') - stat(g, e, 'def'))
	g = yes(attack(g, e, [d]))
	assert.equal(g.inst[e].damage, hit + 1)
})

test('Golden Shield adds willpower to defense', () => {
	let g = start()
	const h = hero(g)
	const foe = troll(g)
	on(g, 'Golden Shield', h)
	const will = stat(g, h, 'will')
	const def = stat(g, h, 'def')
	g.phase = 'combat'
	g.queue = [{ kind: 'defend', player: 0, enemy: foe, options: [h] }]
	g = tryApply(g, { t: 'defend', uid: h } as Intent).g
	const hp = stat(g, h, 'hp')
	g = yes(g)
	assert.ok(will > 0)
	assert.equal(g.inst[h]?.damage ?? hp, Math.min(hp, Math.max(0, stat(g, foe, 'atk') - def - will)))
})

test('Grappling Hook commits with attack', () => {
	let g = start()
	const h = hero(g)
	const hook = on(g, 'Grappling Hook', h)
	g.phase = 'quest'
	g = use(g, hook)
	assert.ok(!g.inst[hook])
	assert.ok(g.inst[h].committed && g.inst[h].exhausted)
	assert.equal(questTotals(g).will, stat(g, h, 'atk'))
})

test('Great Yew Bow shoots into the staging area', () => {
	let g = start()
	const h = hero(g)
	assert.equal(attachTargetOk(g, find('Great Yew Bow'), h), null)
	const bow = on(g, 'Great Yew Bow', h)
	const foe = troll(g, 'staging')
	g.phase = 'combat'
	g = use(g, bow)
	if (g.queue[0]?.kind === 'choose') g = tryApply(g, { t: 'choose', uids: [foe] } as Intent).g
	assert.ok(g.inst[h].exhausted && g.inst[bow].exhausted)
	assert.equal(g.inst[foe].damage, Math.max(0, stat(g, h, 'atk') - stat(g, foe, 'def')))
})

test('Followed waits in your play area, then takes its enemy’s threat off the staging area', () => {
	let g = start()
	hero(g)
	g.phase = 'planning'
	for (const i of Object.values(g.inst)) if (CARDS[i.id].type === 'Hero') i.res = 5
	g.players[0].hand = [find('Followed')]
	const r = tryApply(g, { t: 'play', player: 0, hand: 0 })
	assert.equal(r.err, null)
	g = r.g
	const f = Object.values(g.inst).find((i) => i.id === find('Followed'))!.uid
	assert.equal(g.inst[f].zone, 'play')
	const foe = troll(g, 'staging')
	const other = troll(g, 'staging')
	g.queue = [{ kind: 'optEngage', player: 0, options: [foe] } as never]
	g = tryApply(g, { t: 'engage', uid: foe } as never).g
	assert.equal(g.inst[f].attachedTo, foe)
	assert.equal(g.inst[other].zone, 'staging')
	assert.equal(questTotals(g).threat, Math.max(0, stat(g, other, 'threat') - Number(CARDS[g.inst[foe].id].threat)))
})

test('Durin’s Axe answers a kill', () => {
	let g = start()
	const h = hero(g)
	on(g, "Durin's Axe", h)
	const axe = Object.values(g.inst).find((i) => CARDS[i.id].name === "Durin's Axe")!
	axe.id = Object.values(CARDS).find((c) => c.name === "Durin's Axe" && c.type === 'Attachment')!.id
	const foe = troll(g)
	const next = troll(g)
	g.inst[foe].damage = stat(g, foe, 'hp') - 1
	g.inst[h].mods.push({ stat: 'atk', n: 20, until: 'round' })
	g = yes(attack(g, foe, [h]))
	runJobs(g)
	assert.equal(g.inst[next].damage, 1)
})

test('Book of Eldacar plays a Tactics event from the discard pile', () => {
	let g = start()
	const h = hero(g)
	const book = on(g, 'Book of Eldacar', h)
	g.players[0].discard = [find('Feint', 'Event')]
	g.phase = 'combat'
	troll(g)
	for (const i of Object.values(g.inst)) if (CARDS[i.id].type === 'Hero') i.res = 5
	g = use(g, book)
	assert.equal(g.queue[0]?.kind, 'search')
	assert.ok(!g.inst[book])
})
