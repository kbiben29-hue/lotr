// Spirit events L-Z, first part.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, starterDeck } from '../data/data'
import { botMove } from './bot'
import { cantPlay, newGame, stat, tryApply } from './engine'
import type { Game, Inst } from './types'

const find = (name: string, type: string) => Object.values(CARDS).find((c) => c.name.replace('’', "'") === name && c.type === type && !/^ALeP/.test(c.pack))!.id
function start(): Game {
	let g = newGame({ seed: 7, scenario: 'Q01.1', mode: 'normal', players: [{ name: 'P1', deck: starterDeck('coreLeadership') }] })
	while (g.queue[0]?.kind === 'mulligan' || g.phase === 'setup') g = tryApply(g, botMove(g)!).g
	g.queue = []
	g.jobs = []
	for (const i of Object.values(g.inst)) if (i.zone === 'play' || (i.enc && (i.zone === 'engaged' || i.zone === 'staging'))) i.zone = 'discard' as Inst['zone']
	g.players[0].discard = []
	g.active = null
	g.phase = 'quest'
	g.players[0].threat = 30
	return g
}
function put(g: Game, cid: string, more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id: cid, side: 'A', zone: 'play', ctl: 0, owner: 0, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: CARDS[cid].back !== 'player', ...more } as Inst
	return uid
}
const hero = (g: Game, name: string) => put(g, find(name, 'Hero'), { res: 9 })
/** Answers whatever is asked with the first choice (the last number for an amount). */
function settle(g: Game): Game {
	for (let k = 0; k < 20 && g.queue.length; k++) {
		const q = g.queue[0]
		const it = q.kind === 'choose' ? { t: 'choose', uids: q.options.slice(0, q.max) } : q.kind === 'search' ? { t: 'search', picks: [0] } : q.kind === 'ask' && q.options ? { t: 'answer', yes: true, pick: q.options.length - 1 } : null
		if (!it) break
		const r = tryApply(g, it as never)
		assert.equal(r.err, null)
		g = r.g
	}
	return g
}
function play(g: Game, name: string): Game {
	g.players[0].hand = [find(name, 'Event')]
	assert.equal(cantPlay(g, 0, 0), null, name)
	const r = tryApply(g, { t: 'play', player: 0, hand: 0 } as never)
	assert.equal(r.err, null)
	return settle(r.g)
}

test('Late Adventurer commits a ready character', () => {
	let g = start()
	const u = hero(g, 'Éowyn')
	g = play(g, 'Late Adventurer')
	assert.deepEqual([g.inst[u].committed, g.inst[u].exhausted], [true, true])
})

test('Pipes: Smoke Rings lowers threat and Smoke and Think the next cost', () => {
	let g = start()
	const u = hero(g, 'Éowyn')
	g.players[0].hand = [find('Smoke Rings', 'Event')]
	assert.match(cantPlay(g, 0, 0) ?? '', /Pipe/)
	const pipe = Object.values(CARDS).find((c) => c.type === 'Attachment' && /\bPipe\./.test(c.traits ?? '') && c.back === 'player')!.id
	put(g, pipe, { zone: 'attached', attachedTo: u })
	const will = stat(g, u, 'will')
	g = play(g, 'Smoke Rings')
	assert.deepEqual([g.players[0].threat, stat(g, u, 'will')], [29, will + 1])
	g = play(g, 'Smoke and Think')
	assert.equal(g.players[0].smoke, 1)
})

test('Ride Them Down, Shadows Give Way, Out of Sight', () => {
	let g = start()
	for (const h of ['Éowyn', 'Dunhere', 'Eleanor']) hero(g, h)
	const foe = put(g, find('Forest Spider', 'Enemy'), { zone: 'staging', ctl: null, owner: null })
	g.inst[foe].shadows.push(g.encounter[0])
	g = play(g, 'Ride Them Down')
	assert.equal(g.ride?.uid, foe)
	g = play(g, 'Shadows Give Way')
	assert.equal(g.inst[foe].shadows.length, 0)
	g = play(g, 'Out of Sight')
	assert.equal(g.truce?.[0].player, 0)
})

test('Lords of the Eldar from the discard pile; Mustering searches; Reforged attaches from a discard pile', () => {
	let g = start()
	hero(g, 'Éowyn')
	const u = hero(g, 'Glorfindel')
	const was = stat(g, u, 'atk')
	const lords = find('Lords of the Eldar', 'Event')
	g.players[0].discard = [lords]
	g.players[0].hand = []
	const r = tryApply(g, { t: 'play', player: 0, hand: -2 } as never)
	assert.equal(r.err, null)
	g = settle(r.g)
	assert.equal(stat(g, u, 'atk'), was + 1)
	assert.equal(g.players[0].deck.at(-1), lords)
	g.players[0].deck.unshift(find('Snowbourn Scout', 'Ally'), find('Snowbourn Scout', 'Ally'))
	g = play(g, 'Mustering the Rohirrim')
	assert.equal(g.players[0].hand.length, 1)
	g.players[0].discard = [find('Dagger of Westernesse', 'Attachment')]
	g = play(g, 'Reforged')
	const q = g.queue[0]
	assert.equal(q, undefined)
	assert.ok(Object.values(g.inst).some((i) => i.attachedTo != null && i.zone === 'attached'), 'attached')
})
