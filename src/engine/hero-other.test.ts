// Gildor, Folco, Mirlonde, Halbarad, Galdor, Argalad, Kahliel, Haldan.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, STARTERS, starterDeck } from '../data/data'
import { botMove } from './bot'
import { readConstant } from './constants'
import { parseEffect } from './dsl'
import { newGame, payers, tryApply } from './engine'
import { forbidden } from './rules'
import type { Game, Inst } from './types'

const move = (g: Game, it: Parameters<typeof tryApply>[1]) => {
	const r = tryApply(g, it)
	assert.equal(r.err, null)
	return r.g
}
const find = (name: string) => Object.values(CARDS).find((c) => c.name === name && c.type === 'Hero')!.id
const scenario = Object.keys(DECKS).find((k) => DECKS[k].label === 'Passage Through Mirkwood')!
const start = (heroes?: string[]) => {
	const deck = starterDeck(STARTERS[0].key)
	return newGame({ seed: 3, scenario, mode: 'normal', players: [{ name: 'P1', deck: heroes ? { ...deck, heroes } : deck }] })
}
function put(g: Game, cid: string, more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id: cid, side: 'A', zone: 'play', ctl: 0, owner: 0, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: false, ...more }
	return uid
}

test('Folco and Mirlonde lower the starting threat', () => {
	const threat = (ids: string[]) => start(ids).players[0].threat
	assert.equal(threat([find('Folco Boffin')]), 6) // 7, himself a Hobbit
	assert.equal(threat([find('Mirlonde')]), 7) // 8, herself Lore
})

test('Galdor discards chosen setup cards and draws as many', () => {
	const g = start([find('Galdor of the Havens')])
	const before = g.players[0].hand.slice()
	const next = move(g, { t: 'keep', player: 0, mulligan: false, discard: [0, 2] })
	assert.deepEqual(next.players[0].discard.slice(0, 2), [before[0], before[2]])
	assert.ok(next.players[0].hand.length >= before.length)
	assert.ok(tryApply(start(), { t: 'keep', player: 0, mulligan: false, discard: [0] }).err)
})

test('Kahliel pays for Harad allies of any sphere', () => {
	let g = start()
	for (let k = 0; k < 60 && !(g.phase === 'planning' && !g.queue.length); k++) g = move(g, botMove(g)!)
	const k = put(g, find('Kahliel'))
	const ally = Object.values(CARDS).find((c) => c.type === 'Ally' && c.sphere !== 'Leadership' && c.sphere !== 'Neutral' && /\bHarad\b/.test(c.traits ?? ''))!.id
	assert.ok(payers(g, 0, ally).includes(k))
})

test('Gildor, Argalad and Haldan are read', () => {
	const ctx = { name: 'Argalad', players: 1, player: true }
	assert.deepEqual(parseEffect('choose a player to draw 1 card', ctx), [{ s: 'draw', who: 'choose', n: 1 }])
	assert.deepEqual(parseEffect("choose an enemy in the staging area. Until the end of the phase, that enemy gets -X [threat], where X is Argalad's [attack]. If this effect reduces the enemy's [threat] to 0, deal 1 damage to it.", ctx), [{ s: 'hero', do: 'nurn', stat: 'atk' }])
	assert.ok(readConstant('While the active location has an attachment on it, Haldan does not exhaust to quest.', 'Haldan'))
})

test('Haldan stays ready while the active location has an attachment; Halbarad engages one more', () => {
	let g = start()
	for (let k = 0; k < 60 && !(g.phase === 'planning' && !g.queue.length); k++) g = move(g, botMove(g)!)
	const haldan = put(g, find('Haldan'))
	const loc = Object.values(CARDS).find((c) => c.type === 'Location' && c.name === 'Old Forest Road')!.id
	g.active = put(g, loc, { zone: 'active', ctl: null, enc: true })
	assert.ok(!forbidden(g, 'tireQuest', haldan))
	put(g, Object.values(CARDS).find((c) => c.type === 'Attachment')!.id, { zone: 'attached', attachedTo: g.active })
	assert.ok(forbidden(g, 'tireQuest', haldan))

	put(g, find('Halbarad'))
	const orc = Object.values(CARDS).find((c) => c.name === 'Dol Guldur Orcs')!.id
	for (let k = 0; k < 3; k++) put(g, orc, { zone: 'staging', ctl: null, enc: true })
	for (let k = 0; k < 80 && !g.queue.some((q) => q.kind === 'optEngage'); k++) g = move(g, botMove(g)!)
	assert.equal(g.queue.filter((q) => q.kind === 'optEngage').length, 2)
})
