// Saruman, Brand son of Bain, Bard son of Brand, Grimbeorn, Bard the Bowman, Radagast.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, STARTERS, starterDeck } from '../data/data'
import { botMove } from './bot'
import { parseEffect } from './dsl'
import { newGame, payers, raiseThreat, runJobs, tryApply } from './engine'
import { abilitiesOf } from './rules'
import { triggersOf } from './triggers'
import type { Game, Inst } from './types'

const move = (g: Game, it: Parameters<typeof tryApply>[1]) => {
	const r = tryApply(g, it)
	assert.equal(r.err, null)
	return r.g
}
const id = (name: string, pack: string) => Object.values(CARDS).find((c) => c.name === name && c.pack === pack)!.id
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
	g.players[0].hand = []
	return g
}

test('“While playing …” heroes pay only for that kind of card', () => {
	const g = table()
	const rada = put(g, id('Radagast', 'The Fate of Wilderland'))
	const eagle = Object.values(CARDS).find((c) => c.type === 'Ally' && c.sphere === 'Tactics' && /Creature/.test(c.traits ?? ''))!.id
	const man = Object.values(CARDS).find((c) => c.type === 'Ally' && c.sphere === 'Tactics' && !/Creature/.test(c.traits ?? ''))!.id
	assert.ok(payers(g, 0, eagle).includes(rada))
	assert.ok(!payers(g, 0, man).includes(rada))
	const bard = put(g, id('Bard son of Brand', 'The Wilds of Rhovanion'))
	const item = Object.values(CARDS).find((c) => c.type === 'Attachment' && c.sphere === 'Tactics' && /\bItem\b/.test(c.traits ?? ''))!.id
	assert.ok(payers(g, 0, item).includes(bard))
	assert.ok(!payers(g, 0, man).includes(bard))
})

test('Saruman: player cards lower threat by 1; the new triggers are understood', () => {
	const g = table()
	const saruman = put(g, id('Saruman', 'Challenge of the Wainriders'))
	const gandalf = Object.values(CARDS).find((c) => c.name === 'Gandalf' && c.type === 'Ally')!.id
	const was = g.players[0].threat
	g.jobs = [{ title: 'test', steps: [{ s: 'threat', who: 'you', n: -5 }], i: 0, src: null, srcId: gandalf, player: 0, that: [], picks: {} }]
	runJobs(g)
	assert.equal(g.players[0].threat, was - 1)
	raiseThreat(g, 0, -3) // not a card's doing
	assert.equal(g.players[0].threat, was - 4)
	const heard = (uid: number) => abilitiesOf(g, uid).filter((a) => a.kind === 'response').map((a) => triggersOf(a, CARDS[g.inst[uid].id].name)?.[0])
	assert.equal(heard(saruman)[0]?.doomed, true)
	assert.equal(heard(put(g, id('Brand son of Bain', 'The Wilds of Rhovanion')))[0]?.bare, 'dale')
	assert.equal(heard(put(g, id('Brand son of Bain', 'The Hills of Emyn Muil')))[0]?.away, true)
	assert.equal(heard(put(g, id('Grimbeorn the Old', 'The Withered Heath')))[0]?.k, 'stood')
})

test('Bard son of Brand, Brand and Grimbeorn do their part', () => {
	let g = table()
	const bard = put(g, id('Bard son of Brand', 'The Wilds of Rhovanion'))
	const run = (uid: number, more: Partial<Game['jobs'][number]>) => {
		const a = abilitiesOf(g, uid).find((x) => x.kind === 'response')!
		g.jobs = [{ title: 'test', steps: parseEffect(a.body, { name: CARDS[g.inst[uid].id].name, players: 1, player: true }), i: 0, src: uid, srcId: g.inst[uid].id, player: 0, that: [], picks: {}, ...more }]
		runJobs(g)
	}
	const axe = Object.values(CARDS).find((c) => c.type === 'Attachment')!.id
	g.players[0].discard = [axe]
	run(bard, { had: [{ id: axe, owner: 0 }] })
	assert.deepEqual([g.players[0].hand, g.players[0].discard], [[axe], []])
	const brand = put(g, id('Brand son of Bain', 'The Hills of Emyn Muil'))
	g.inst[bard].exhausted = true
	for (const i of Object.values(g.inst)) if (i.uid !== bard && i.zone === 'play') i.exhausted = false
	run(brand, { who: 0 })
	while (g.queue.length) g = move(g, botMove(g)!)
	assert.equal(g.inst[bard].exhausted, false)
	const beorn = put(g, id('Grimbeorn the Old', 'The Withered Heath'), 'play', { res: 1 })
	const foe = put(g, Object.values(CARDS).find((c) => c.name === 'Hill Troll' && c.def === 3)!.id, 'engaged', { enc: true, owner: null })
	run(beorn, { attack: foe })
	// Hill Troll has 3 defense; 3 attack against 3 - 2
	assert.equal(g.inst[foe].damage, 2)
})
