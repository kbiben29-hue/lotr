// Noldor and Silvan heroes: Arwen, Thranduil, Círdan and two Glorfindels.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, STARTERS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { attackTotal, cantUse, cardAbilities, newGame, tryApply } from './engine'
import type { Game, Inst } from './types'

const move = (g: Game, it: Parameters<typeof tryApply>[1]) => {
	const r = tryApply(g, it)
	assert.equal(r.err, null)
	return r.g
}
const hero = (name: string, sphere: string) => Object.values(CARDS).find((c) => c.name === name && c.type === 'Hero' && c.sphere === sphere && /Either discard|while attacking|Play a .*Silvan|Discard a card|additional card/.test(c.text ?? ''))!.id
const ally = (re: (c: (typeof CARDS)[string]) => boolean) => Object.values(CARDS).find((c) => c.type === 'Ally' && c.back === 'player' && re(c))!.id
function put(g: Game, cid: string, zone: Inst['zone'] = 'play', more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id: cid, side: 'A', zone, ctl: 0, owner: 0, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: false, ...more }
	return uid
}
function table(): Game {
	let g = newGame({ seed: 3, scenario: Object.keys(DECKS).find((k) => DECKS[k].label === 'Passage Through Mirkwood')!, mode: 'normal', players: [{ name: 'P1', deck: starterDeck(STARTERS[0].key) }] })
	for (let k = 0; k < 60 && g.phase !== 'planning'; k++) g = move(g, botMove(g)!)
	for (const i of Object.values(g.inst)) if (i.enc && i.zone !== 'quest') delete g.inst[i.uid]
	g.players[0].hand = []
	g.players[0].discard = []
	return g
}
const use = (g: Game, uid: number) => move(g, { t: 'ability', player: 0, uid, line: cardAbilities(g, uid)[0].line })
const spare = Object.values(CARDS).find((c) => c.type === 'Event' && c.back === 'player')!.id

test('Arwen: discard a card for a resource on a Noldor or Aragorn', () => {
	let g = table()
	const arwen = put(g, hero('Arwen Undómiel', 'Spirit'))
	g.players[0].hand = [spare]
	g = use(g, arwen)
	if (g.queue[0]?.kind === 'search') g = move(g, { t: 'search', picks: [0] })
	while (g.queue[0]?.kind === 'choose') g = move(g, botMove(g)!)
	assert.equal(g.players[0].hand.length, 0)
	assert.equal(g.inst[arwen].res, 1)
})

test('Thranduil: a Silvan ally in any phase, paid by any hero', () => {
	let g = table()
	const th = put(g, hero('Thranduil', 'Leadership'))
	const elf = ally((c) => /\bSilvan\b/.test(c.traits ?? '') && c.sphere === 'Lore' && typeof c.cost === 'number' && !c.unique && !/only/i.test(c.text ?? ''))
	for (const i of Object.values(g.inst)) if (i.zone === 'play' && card(i.id).type === 'Hero') i.res = 0
	g.inst[th].res = 9
	g.phase = 'combat'
	assert.match(cantUse(g, 0, th, cardAbilities(g, th)[0].line)!, /No Silvan ally/)
	g.players[0].hand = [elf]
	g = use(g, th)
	assert.ok(Object.values(g.inst).some((i) => i.id === elf && i.zone === 'play'))
	assert.equal(g.inst[th].res, 9 - (card(elf).cost as number))
	assert.equal(g.players[0].anyMatch, undefined)
})

test('Círdan draws an extra card in the resource phase and discards one of those drawn', () => {
	let g = table()
	put(g, hero('Círdan the Shipwright', 'Spirit'))
	g.players[0].hand = [spare]
	for (let k = 0; k < 200 && !(g.round === 2 && g.queue[0]?.kind === 'search'); k++) g = move(g, botMove(g)!)
	const q = g.queue[0]
	assert.ok(q?.kind === 'search' && q.cards.length === 2, 'asked about the 2 cards drawn')
	const before = g.players[0].hand.length
	g = move(g, { t: 'search', picks: [0] })
	assert.equal(g.players[0].hand.length, before - 1)
})

test('Glorfindel (Lore): pay or discard to heal 2', () => {
	let g = table()
	const gl = put(g, hero('Glorfindel', 'Lore'), 'play', { res: 1, damage: 3 })
	g = use(g, gl)
	while (g.queue[0]?.kind === 'choose') g = move(g, botMove(g)!)
	assert.equal(g.inst[gl].damage, 1)
	assert.equal(g.inst[gl].res, 0)
})

test('Glorfindel (Tactics): stronger alone and against a unique enemy', () => {
	const g = table()
	const gl = put(g, hero('Glorfindel', 'Tactics'))
	const friend = put(g, ally((c) => !c.unique))
	const foe = (unique: boolean) => put(g, Object.values(CARDS).find((c) => c.type === 'Enemy' && !!c.unique === unique)!.id, 'engaged', { ctl: 0, owner: null, enc: true })
	const plain = foe(false), named = foe(true)
	const pair = attackTotal(g, [gl, friend], plain) - attackTotal(g, [friend], plain)
	assert.equal(attackTotal(g, [gl], plain), pair + 2)
	assert.equal(attackTotal(g, [gl], named), pair + 4)
})
