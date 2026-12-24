// Théoden (both), Éomer, Thengel, Gríma.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, STARTERS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { cardAbilities, costOf, newGame, stat, tryApply } from './engine'
import type { Game, Inst } from './types'

const move = (g: Game, it: Parameters<typeof tryApply>[1]) => {
	const r = tryApply(g, it)
	assert.equal(r.err, null)
	return r.g
}
const find = (name: string, sphere: string) => Object.values(CARDS).find((c) => c.name.trim() === name && c.sphere === sphere)!.id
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
const rohan = Object.values(CARDS).filter((c) => c.type === 'Ally' && /Rohan/.test(c.traits ?? '') && Number(c.cost) === 2 && !/cost/i.test(c.text ?? '')).map((c) => c.id)

test('Théoden: the first Rohan ally each round is cheaper, and Tactics heroes quest better', () => {
	const g = table()
	const full = Number(card(rohan[0]).cost)
	put(g, find('Théoden', 'Spirit'))
	assert.equal(costOf(g, 0, rohan[0]), full - 1)
	g.players[0].played = [rohan[0]]
	assert.equal(costOf(g, 0, rohan[0]), full)
	const king = put(g, find('Théoden', 'Tactics'))
	assert.equal(stat(g, king, 'will'), 3)
})

test('Gríma: the next card from hand costs 1 less and is Doomed 1', () => {
	let g = table()
	const grima = put(g, find('Gríma', 'Lore'))
	g = move(g, { t: 'ability', player: 0, uid: grima, line: cardAbilities(g, grima)[0].line })
	const full = Number(card(rohan[0]).cost)
	assert.equal(costOf(g, 0, rohan[0]), full - 1)
	for (const i of Object.values(g.inst)) if (i.zone === 'play' && card(i.id).type === 'Hero') i.res = 9
	g.players[0].hand = [rohan[0]]
	g.players[0].anyMatch = rohan[0]
	const threat = g.players[0].threat
	g = move(g, { t: 'play', player: 0, hand: 0 })
	assert.equal(g.players[0].threat, threat + 1)
	assert.equal(costOf(g, 0, rohan[0]), full)
})

test('Éomer may attack the staging area after committing', () => {
	let g = table()
	const eomer = put(g, find('Éomer', 'Leadership'), 'play', { res: 1 })
	const spider = put(g, Object.values(CARDS).find((c) => c.name === 'Forest Spider')!.id, 'staging', { enc: true })
	for (let k = 0; k < 20 && g.phase === 'planning'; k++) g = move(g, botMove(g)!)
	g = move(g, { t: 'commit', player: 0, uids: [eomer] })
	for (let k = 0; k < 12 && g.inst[eomer].res === 1; k++) g = move(g, botMove(g)!)
	assert.equal(g.inst[eomer].res, 0)
	for (let k = 0; k < 6 && g.inst[spider]?.damage === 0; k++) g = move(g, botMove(g)!)
	assert.ok(!g.inst[spider] || g.inst[spider].damage > 0)
})

test('Thengel: a discarded ally is replaced, exhausted, by one sharing a trait', () => {
	let g = table()
	put(g, find('Thengel', 'Spirit'))
	const ally = put(g, rohan[0], 'play', { damage: 99 })
	g.players[0].deck.unshift(rohan[1])
	for (let k = 0; k < 40 && g.queue[0]?.kind !== 'search'; k++) g = move(g, botMove(g)!)
	assert.equal(g.inst[ally], undefined)
	const q = g.queue[0]
	assert.ok(q.kind === 'search' && q.exhausted && q.cards.includes(rohan[1]))
	g = move(g, { t: 'search', picks: [q.kind === 'search' ? q.cards.indexOf(rohan[1]) : 0] })
	assert.ok(Object.values(g.inst).some((i) => i.id === rohan[1] && i.zone === 'play' && i.exhausted))
})
