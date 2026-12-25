// Gildor, Folco, Mirlonde, Halbarad, Galdor, Argalad, Kahliel, Haldan.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, STARTERS, starterDeck } from '../data/data'
import { botMove } from './bot'
import { readConstant } from './constants'
import { parseEffect } from './dsl'
import { cantUse, newGame, payers, stat, tryApply } from './engine'
import { abilitiesOf, forbidden } from './rules'
import { abilities } from './text'
import { triggersOf } from './triggers'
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

const planned = (heroes?: string[]) => {
	let g = start(heroes)
	for (let k = 0; k < 60 && !(g.phase === 'planning' && !g.queue.length); k++) g = move(g, botMove(g)!)
	return g
}
const any = (type: string, ok: (c: (typeof CARDS)[string]) => boolean) => Object.values(CARDS).find((c) => c.type === type && ok(c))!

test('Rossiel gains from Traits in the victory display', () => {
	const g = planned()
	const r = put(g, '18fea279-cd38-4a5e-b271-b94d4f64eda1')
	const loc = any('Location', (c) => !!c.traits)
	const foe = any('Enemy', (c) => !!c.traits)
	const [will, def] = [stat(g, r, 'will'), stat(g, r, 'def')]
	g.active = put(g, loc.id, { zone: 'active', ctl: null, enc: true })
	const e = put(g, foe.id, { zone: 'engaged', enc: true })
	g.fight = { attackers: [e], defender: r }
	assert.equal(stat(g, r, 'will'), will)
	g.victory.push(loc.id, foe.id)
	assert.equal(stat(g, r, 'will'), will + 2)
	assert.equal(stat(g, r, 'def'), def + 2)
})

test("Na'asiyah's resources don't pay for allies", () => {
	const g = planned()
	const n = put(g, find("Na'asiyah"))
	assert.ok(!payers(g, 0, any('Ally', (c) => c.sphere === 'Neutral').id).includes(n))
	assert.ok(payers(g, 0, any('Event', (c) => c.sphere === 'Neutral').id).includes(n))
})

test('Tom Cotton drops the resource match for the first Hobbit ally', () => {
	const g = planned()
	const tom = put(g, find('Tom Cotton'))
	const heroes = Object.values(g.inst).filter((i) => i.zone === 'play' && CARDS[i.id].type === 'Hero')
	const ally = any('Ally', (c) => /\bHobbit\b/.test(c.traits ?? '') && c.sphere !== 'Neutral' && !heroes.some((h) => CARDS[h.id].sphere === c.sphere)).id
	assert.equal(payers(g, 0, ally).length, 0)
	put(g, any('Enemy', (c) => Number(c.eng) >= 40).id, { zone: 'engaged', enc: true })
	assert.ok(payers(g, 0, ally).includes(tom))
	g.players[0].played = [ally]
	assert.equal(payers(g, 0, ally).length, 0)
})

test("Lanwyn's Response is read, and Na'asiyah's Action is not used from the card", () => {
	const lanwyn = abilities(CARDS[find('Lanwyn')].text!).find((a) => a.kind === 'response')!
	assert.deepEqual(triggersOf(lanwyn, 'Lanwyn'), [{ k: 'surged' }])
	const eff = parseEffect(lanwyn.body, { name: 'Lanwyn', players: 1, player: true })
	assert.ok(eff[0].s === 'options' && eff[0].opts[1][0].s === 'mod')
	const g = planned()
	const n = put(g, find("Na'asiyah"), { res: 2 })
	const line = abilitiesOf(g, n).findIndex((a) => a.kind === 'action')
	assert.equal(cantUse(g, 0, n, line), 'It is offered when it happens.')
})

test("Na'asiyah is offered +2 [attack] for each resource when she attacks", () => {
	let g = planned()
	const n = put(g, find("Na'asiyah"), { res: 3 })
	const e = put(g, any('Enemy', (c) => c.name === 'Hill Troll').id, { zone: 'engaged', enc: true })
	g.queue = [{ kind: 'attack', player: 0, options: [e] }]
	g = move(g, { t: 'attack', enemy: e, attackers: [n] })
	assert.equal(g.queue[0]?.kind, 'ask')
	g = move(g, { t: 'answer', yes: true, pick: 2 })
	assert.equal(g.inst[n].res, 1)
	assert.ok(g.log.some((l) => JSON.stringify(l).includes('gets +4 [attack] for this attack')))
})
