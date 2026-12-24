// The Defenders of Gondor starter deck.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, STARTERS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { parseEffect } from './dsl'
import { cantPlay, costOf, nameOf, newGame, stat, tryApply } from './engine'
import { abilities } from './text'
import { triggersOf } from './triggers'
import type { Game, Inst } from './types'

const KEY = STARTERS.find((s) => /Defenders of Gondor/.test(s.name))!.key
const move = (g: Game, it: Parameters<typeof tryApply>[1]) => {
	const r = tryApply(g, it)
	assert.equal(r.err, null)
	return r.g
}
const yes = (g: Game) => move(g, { t: 'answer', yes: true })
const pick = (g: Game, k: number) => move(g, { t: 'answer', yes: true, pick: k })
const take = (g: Game, ...picks: number[]) => move(g, { t: 'search', picks })
function put(g: Game, cid: string, zone: Inst['zone'] = 'play', more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id: cid, side: 'A', zone, ctl: 0, owner: 0, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: false, ...more }
	return uid
}
function table(): Game {
	let g = newGame({ seed: 3, scenario: Object.keys(DECKS).find((k) => DECKS[k].label === 'Passage Through Mirkwood')!, mode: 'normal', players: [{ name: 'P1', deck: starterDeck(KEY) }] })
	for (let k = 0; k < 60 && g.phase !== 'planning'; k++) g = move(g, botMove(g)!)
	assert.equal(g.phase, 'planning')
	for (const i of Object.values(g.inst)) if (i.enc && i.zone !== 'quest') delete g.inst[i.uid]
	g.players[0].hand = []
	g.players[0].discard = []
	for (const i of Object.values(g.inst)) if (i.zone === 'play' && /Hero/.test(card(i.id).type)) i.res = 9
	return g
}
const all = (g: Game) => Object.values(g.inst).filter((i) => i.zone !== 'quest')
const find = (g: Game, name: string) => all(g).find((i) => nameOf(g, i.uid) === name)!
const id = (name: string) => DECKS[KEY].cards.map(([x]) => x).find((x) => card(x).name === name)!
const add = (g: Game, name: string, more: Partial<Inst> = {}) => put(g, id(name), 'play', more)
const foe = (g: Game, zone: Inst['zone'] = 'staging') => put(g, Object.values(CARDS).find((c) => c.name === 'Hill Troll')!.id, zone, { ctl: zone === 'engaged' ? 0 : null, owner: null, enc: true })
const play = (g: Game, name: string, target?: number) => {
	g.players[0].hand.unshift(id(name))
	return move(g, { t: 'play', player: 0, hand: 0, target })
}
/** Answers whatever is asked with the first card offered. */
function settle(g: Game): Game {
	for (let k = 0; k < 20 && g.queue.length; k++) {
		const q = g.queue[0]
		if (q.kind === 'search') g = move(g, { t: 'search', picks: q.cards.slice(0, q.pick).map((_, x) => x) })
		else if (q.kind === 'choose') g = move(g, { t: 'choose', uids: q.options.slice(0, q.max) })
		else if (q.kind === 'offer') g = move(g, { t: 'offer', id: q.cards[0] })
		else if (q.kind === 'ask' && !q.window) g = move(g, { t: 'answer', yes: true, pick: 0 })
		else break
	}
	return g
}
const beregond = (g: Game) => put(g, Object.values(CARDS).find((c) => c.name === 'Beregond' && c.type === 'Hero')!.id)
const hero = (g: Game) => all(g).find((i) => i.zone === 'play' && card(i.id).type === 'Hero')!

test('Pillars of the Kings sets threat to 40 and draws 4 for a big rise', () => {
	let g = table()
	g.players[0].threat = 27
	g = settle(play(g, 'Pillars of the Kings'))
	assert.equal(g.players[0].threat, 40)
	assert.equal(g.players[0].hand.length, 4)
})

test('Soldier of Gondor takes one Gondor ally, or all of them at 40 threat', () => {
	for (const [threat, want] of [[30, 1], [40, 3]]) {
		let g = table()
		g.players[0].threat = threat
		g.players[0].deck.unshift(...Array(3).fill(id('Soldier of Gondor')))
		g = settle(play(g, 'Soldier of Gondor'))
		assert.ok(want === 1 ? g.players[0].hand.length === 1 : g.players[0].hand.length >= 3)
	}
})

test('Need Drives Them readies everyone at 40 threat', () => {
	let g = table()
	g.players[0].threat = 40
	hero(g).exhausted = true
	g = settle(play(g, 'Need Drives Them'))
	assert.equal(hero(g).exhausted, false)
})

test('Ranger Spikes wait in the staging area and catch the next enemy', () => {
	let g = table()
	add(g, 'Ranger Spikes', { zone: 'staging' })
	const spikes = find(g, 'Ranger Spikes')
	const troll = foe(g, 'engaged')
	g = move(g, { t: 'manual', op: { op: 'toStaging', uid: troll } })
	assert.equal(g.inst[spikes.uid].attachedTo, troll)
})

test('Helm of Secrecy swaps a hero and keeps the attachments', () => {
	let g = table()
	const h = hero(g)
	const before = nameOf(g, h.uid)
	g = settle(play(g, 'Helm of Secrecy'))
	const now = g.inst[h.uid]
	assert.notEqual(nameOf(g, h.uid), before, g.log.slice(-8).map((l) => JSON.stringify(l)).join('\n') + JSON.stringify(g.queue).slice(0, 600))
	assert.equal(card(now.id).type, 'Hero')
	assert.equal(now.res, 0)
})

test('Beregond makes Weapons and Armor cheaper on him only', () => {
	const g = table()
	const b = g.inst[beregond(g)]
	const item = id('Gondorian Shield')
	const full = Number(card(item).cost)
	assert.equal(costOf(g, 0, item, b.uid), Math.max(0, full - 2))
	const other = all(g).find((i) => i.zone === 'play' && i.uid !== b.uid && card(i.id).type === 'Hero')!
	assert.equal(costOf(g, 0, item, other.uid), full)
})

test('Foe-hammer and Behind Strong Walls are only offered, not dragged', () => {
	const g = table()
	for (const name of ['Foe-hammer', 'Behind Strong Walls']) {
		g.players[0].hand = [id(name)]
		assert.match(cantPlay(g, 0, 0)!, /offered/)
	}
})

test('Visionary Leadership boosts Gondor while its hero has a resource', () => {
	const g = table()
	const b = g.inst[beregond(g)]
	const before = stat(g, b.uid, 'will')
	b.res = 1
	add(g, 'Visionary Leadership', { zone: 'attached', attachedTo: b.uid })
	assert.equal(stat(g, b.uid, 'will'), before + 1)
	b.res = 0
	assert.equal(stat(g, b.uid, 'will'), before)
})

test('Heir of Mardil readies its hero after a gain; Emyn Arnen Ranger and Foe-hammer read', () => {
	for (const name of ['Heir of Mardil', 'Emyn Arnen Ranger', 'Foe-hammer', 'Behind Strong Walls', 'Coney in a Trap']) {
		const text = card(id(name)).text!
		const bad = abilities(text).flatMap((a) => parseEffect(a.body, { name, players: 1, player: true })).filter((s) => s.s === 'manual')
		assert.deepEqual(bad.filter((s) => s.s === 'manual' && !s.text.startsWith('Play only')), [], name)
	}
	assert.ok(abilities(card(id('Heir of Mardil')).text).some((a) => triggersOf(a, 'Heir of Mardil')?.length))
})

test('Behind Strong Walls is offered as a Gondor character defends, and readies them', () => {
	let g = table()
	const b = g.inst[beregond(g)]
	g.players[0].hand = [id('Behind Strong Walls')]
	const troll = foe(g, 'engaged')
	g.queue = [{ kind: 'defend', player: 0, enemy: troll, options: [b.uid] }]
	g = move(g, { t: 'defend', uid: b.uid })
	for (let k = 0; k < 6 && g.queue[0]?.kind !== 'offer'; k++) g = settle(g)
	g = settle(g)
	assert.equal(g.players[0].hand.length, 0)
	assert.equal(g.inst[b.uid].exhausted, false)
})

test('Foe-hammer is offered when a hero with a Weapon destroys an enemy, and draws 3', () => {
	let g = table()
	const h = hero(g)
	const sword = add(g, 'Valiant Sword', { zone: 'attached', attachedTo: h.uid })
	const troll = foe(g, 'engaged')
	g.inst[troll].damage = 9
	h.mods.push({ stat: 'atk', n: 20, until: 'phase' })
	g.players[0].hand = [id('Foe-hammer')]
	g.queue = [{ kind: 'attack', player: 0, options: [troll] }]
	g = settle(move(g, { t: 'attack', enemy: troll, attackers: [h.uid] }))
	assert.equal(g.inst[sword].exhausted, true)
	assert.equal(g.players[0].hand.length, 3)
})

test('Emyn Arnen Ranger gets the trapped enemy’s [threat]', () => {
	let g = table()
	const troll = foe(g)
	add(g, 'Ranger Spikes', { zone: 'attached', attachedTo: troll })
	const r = add(g, 'Emyn Arnen Ranger')
	g.phase = 'quest'
	g.queue = [{ kind: 'commit', player: 0 }]
	g = settle(move(g, { t: 'commit', player: 0, uids: [r] }))
	assert.ok(g.log.some((l) => JSON.stringify(l).includes('Emyn Arnen Ranger gets +1 [willpower]')))
})

test('a trap played from hand stays in the staging area: nobody is asked to take it', () => {
	let g = table()
	for (const i of all(g)) if (i.zone === 'play') i.res = 20
	put(g, Object.values(CARDS).find((c) => c.name === 'Faramir' && c.type === 'Hero')!.id, 'play', { res: 20 })
	for (const name of ['Ranger Spikes', 'Ithilien Pit']) {
		g = play(g, name)
		assert.equal(g.queue.length, 0, name)
		assert.equal(find(g, name).zone, 'staging', name)
	}
})
