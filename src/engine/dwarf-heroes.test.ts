// Dwarf heroes: Glóin (ALeP), Balin, Dori.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, STARTERS, starterDeck } from '../data/data'
import { botMove } from './bot'
import { newGame, runJobs, stat, tryApply } from './engine'
import type { Game, Inst } from './types'

const move = (g: Game, it: Parameters<typeof tryApply>[1]) => {
	const r = tryApply(g, it)
	assert.equal(r.err, null)
	return r.g
}
const hero = (name: string, text: RegExp) => Object.values(CARDS).find((c) => c.name === name && c.type === 'Hero' && text.test(c.text ?? ''))!.id
const scenario = Object.keys(DECKS).find((k) => DECKS[k].label === 'Passage Through Mirkwood')!
function put(g: Game, cid: string, zone: Inst['zone'] = 'play', more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id: cid, side: 'A', zone, ctl: 0, owner: 0, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: false, ...more }
	return uid
}
function table(): Game {
	let g = newGame({ seed: 3, scenario, mode: 'normal', players: [{ name: 'P1', deck: starterDeck(STARTERS[0].key) }] })
	for (let k = 0; k < 60 && !(g.phase === 'planning' && !g.queue.length); k++) g = move(g, botMove(g)!)
	for (const i of Object.values(g.inst)) if (i.enc && i.zone !== 'quest') delete g.inst[i.uid]
	return g
}

test('Glóin (A Long-extended Party): no more than 3 resources each round', () => {
	let g = table()
	const u = put(g, hero('Glóin', /maximum of 3/))
	const hurt = () => {
		g.inst[u].damage = 0
		g.jobs = [{ title: 'x', steps: [{ s: 'damage', to: { r: 'that' }, n: 2 }], i: 0, src: null, player: 0, that: [u], picks: {} }]
		runJobs(g)
		assert.equal(g.queue[0]?.kind, 'ask', JSON.stringify([g.queue, g.jobs, g.log.slice(-4)]))
		if (g.queue[0]?.kind === 'ask') g = move(g, { t: 'answer', yes: true })
	}
	hurt()
	assert.equal(g.inst[u].res, 2)
	hurt()
	assert.equal(g.inst[u].res, 3)
	g.round++
	hurt()
	assert.equal(g.inst[u].res, 5)
})

test('Balin: once per attack, and again at the next attack', () => {
	const g = table()
	const u = put(g, hero('Balin', /shadow effect/), 'play', { used: { '0:attack': true } })
	const enemy = Object.values(CARDS).find((c) => c.name === 'Forest Spider')!.id
	const e = put(g, enemy, 'engaged', { enc: true })
	g.jobs = [{ title: 'x', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, sys: { k: 'enemyAttack', enemy: e, player: 0 } } as never]
	runJobs(g)
	assert.equal(g.inst[u].used?.['0:attack'], undefined)
})

test('Dori: his defense is added to another defending hero for that attack', () => {
	let g = table()
	const dori = put(g, hero('Dori', /defending hero/))
	const other = Object.values(g.inst).find((i) => i.zone === 'play' && i.uid !== dori && CARDS[i.id].type === 'Hero')!.uid
	const def = stat(g, other, 'def')
	const e = put(g, Object.values(CARDS).find((c) => c.name === 'Forest Spider')!.id, 'engaged', { enc: true })
	g.queue = [{ kind: 'defend', player: 0, enemy: e, options: [other, dori] }]
	g = move(g, { t: 'defend', uid: other })
	assert.equal(g.queue[0]?.kind, 'ask')
	const before = g.inst[other].damage
	g = move(g, { t: 'answer', yes: true })
	assert.equal(g.inst[dori].exhausted, true)
	assert.equal(g.inst[other].damage, before) // Forest Spider's 2 attack against the boosted defense
	assert.equal(stat(g, other, 'def'), def) // over with the attack
})
