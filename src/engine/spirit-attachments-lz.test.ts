// Light of Valinor, Livery of the Tower, Mirror of Galadriel, Miruvor, Mithril Shirt, Snowmane, Star Brooch.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, starterDeck } from '../data/data'
import { botMove } from './bot'
import { attachTargetOk, cardAbilities, newGame, runJobs, stat, tryApply } from './engine'
import { readAttach } from './constants'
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
/** Tap the choice at this place in a choose prompt. */
const tap = (g: Game, at: number) => {
	const q = g.queue[0]
	assert.equal(q?.kind, 'choose')
	const r = tryApply(g, { t: 'choose', uids: [(q as unknown as { options: number[] }).options[at]], at } as never)
	assert.equal(r.err, null)
	return r.g
}

test('Light of Valinor attaches with the misprinted trait too', () => {
	assert.deepEqual(readAttach('Attach to a Nolder or Silvan hero.'), readAttach('Attach to a Noldor or Silvan hero.'))
})

test('Star Brooch: +1 willpower that cannot be reduced while engaged', () => {
	const g = start()
	const h = hero(g, 'Frodo Baggins')
	on(g, 'Star Brooch', h)
	for (const i of Object.values(g.inst)) if (i.zone === 'engaged') i.zone = 'discard' as Inst['zone']
	const base = stat(g, h, 'will')
	g.inst[h].mods.push({ stat: 'will', n: -1, until: 'phase' })
	assert.equal(stat(g, h, 'will'), base - 1)
	put(g, find('Hill Troll', 'Enemy'), 'engaged')
	assert.equal(stat(g, h, 'will'), base + 1)
})

test('Snowmane takes no restricted slot on Théoden', () => {
	const g = start()
	const th = hero(g, 'Théoden')
	const other = hero(g, 'Éomer')
	const two = Object.values(CARDS).filter((c) => c.type === 'Attachment' && /^Restricted\./.test(c.text ?? '')).slice(0, 2)
	for (const h of [th, other]) for (const c of two) put(g, c.id, 'attached', { attachedTo: h })
	assert.equal(attachTargetOk(g, find('Snowmane'), th, 0), null)
	assert.match(attachTargetOk(g, find('Snowmane'), other, 0)!, /restricted/)
})

test('Livery of the Tower pays a resource for each damage cancelled', () => {
	let g = start()
	const h = hero(g, 'Frodo Baggins')
	const coat = on(g, 'Livery of the Tower', h)
	g.inst[h].damage = 2
	g.inst[h].res = 1
	g.jobs = [{ title: 'Livery', steps: [{ s: 'gear', do: 'livery' }], i: 0, src: coat, player: 0, that: [], picks: {}, hurt: h, placed: 2 }]
	runJobs(g)
	assert.equal(g.inst[h].damage, 1)
	assert.equal(g.inst[h].res, 0)
	const c = CARDS[find('Livery of the Tower')]
	const a = abilities(c.text).find((x) => x.kind === 'response')!
	assert.deepEqual(readCost(a.cost!, c.name), [])
	assert.deepEqual(triggersOf(a, c.name)!.map((t) => t.k), ['damaged'])
})

test('Miruvor gives two different things, one of them itself back on the deck', () => {
	let g = start()
	const h = hero(g, 'Frodo Baggins')
	const drink = on(g, 'Miruvor', h)
	g.inst[h].exhausted = true
	const line = cardAbilities(g, drink)[0].line
	const r = tryApply(g, { t: 'ability', player: 0, uid: drink, line } as Intent)
	assert.equal(r.err, null)
	g = tap(r.g, 0)
	g = tap(g, 2)
	assert.equal(g.inst[h].exhausted, false)
	assert.equal(g.players[0].deck[0], find('Miruvor'))
})

test('Mithril Shirt and Mirror of Galadriel read whole', () => {
	for (const c of Object.values(CARDS).filter((c) => c.type === 'Attachment' && (c.name === 'Mithril Shirt' || c.name === 'Mirror of Galadriel')))
		for (const a of abilities(c.text).filter((a) => a.kind === 'response' || a.kind === 'action'))
			assert.ok(!parseEffect(a.body, { name: c.name, players: 1 }).some((s) => s.s === 'manual'), c.name)
})

test('Mithril Shirt and Livery are offered when damage lands', () => {
	const hit = (name: string, res: number) => {
		let g = start()
		const h = hero(g, 'Frodo Baggins')
		put(g, Object.values(CARDS).find((c) => c.name === name && /dealt any amount|Spend X/.test(c.text ?? ''))!.id, 'attached', { attachedTo: h })
		g.inst[h].res = res
		g.jobs = [{ title: 'hit', steps: [{ s: 'damage', to: { r: 'named', name: 'Frodo Baggins' }, n: 1 }], i: 0, src: null, player: 0, that: [], picks: {} }]
		runJobs(g)
		while (g.queue[0]?.kind === 'ask') g = tryApply(g, { t: 'answer', yes: true } as never).g
		return g.inst[h]
	}
	assert.equal(hit('Mithril Shirt', 0).damage, 0)
	const coat = hit('Livery of the Tower', 1)
	assert.deepEqual([coat.damage, coat.res], [0, 0])
})
