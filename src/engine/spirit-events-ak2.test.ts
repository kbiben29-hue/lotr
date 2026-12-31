// Spirit events A-K, second part.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, starterDeck } from '../data/data'
import { botMove } from './bot'
import { cantPlay, newGame, pileCards, runJobs, stat, tryApply } from './engine'
import type { Game, Inst, Job } from './types'

const find = (name: string, type: string) => Object.values(CARDS).find((c) => c.name.replace('’', "'") === name && c.type === type && !/^ALeP/.test(c.pack))!.id
function start(n = 1): Game {
	let g = newGame({ seed: 7, scenario: 'Q01.1', mode: 'normal', players: ['coreLeadership', 'coreTactics'].slice(0, n).map((d, k) => ({ name: `P${k + 1}`, deck: starterDeck(d) })) })
	while (g.queue[0]?.kind === 'mulligan' || g.phase === 'setup') g = tryApply(g, botMove(g)!).g
	g.queue = []
	g.jobs = []
	for (const i of Object.values(g.inst)) if (i.zone === 'play' || (i.enc && (i.zone === 'engaged' || i.zone === 'staging'))) i.zone = 'discard' as Inst['zone']
	for (const p of g.players) p.discard = []
	g.active = null
	g.phase = 'planning'
	g.players[0].threat = 30
	return g
}
function put(g: Game, cid: string, more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id: cid, side: 'A', zone: 'play', ctl: 0, owner: 0, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: CARDS[cid].back !== 'player', ...more } as Inst
	return uid
}
const hero = (g: Game, name: string, more: Partial<Inst> = {}) => put(g, find(name, 'Hero'), { res: 9, ...more })
const enc = (g: Game, name: string, type: string, zone: Inst['zone'] = 'staging') => put(g, find(name, type), { zone, ctl: zone === 'engaged' ? 0 : null, owner: null })
/** Answers whatever is asked with the first choice (the last number for an amount). */
function settle(g: Game): Game {
	for (let k = 0; k < 20 && g.queue.length; k++) {
		const q = g.queue[0]
		const it = q.kind === 'choose' ? { t: 'choose', uids: q.options.slice(0, q.max) } : q.kind === 'ask' && q.options ? { t: 'answer', yes: true, pick: q.options.length - 1 } : null
		if (!it) break
		const r = tryApply(g, it as never)
		assert.equal(r.err, null)
		g = r.g
	}
	return g
}
function play(g: Game, name: string, at = 0): Game {
	if (at === 0) g.players[0].hand = [find(name, 'Event')]
	assert.equal(cantPlay(g, 0, at), null, name)
	const r = tryApply(g, { t: 'play', player: 0, hand: at } as never)
	assert.equal(r.err, null)
	return settle(r.g)
}

test('Backtrack moves quest progress to a location; Heirs of Eärendil discards one for threat', () => {
	let g = start()
	hero(g, 'Éowyn')
	const loc = enc(g, 'Mountains of Mirkwood', 'Location')
	g.players[0].hand = [find('Backtrack', 'Event')]
	assert.match(cantPlay(g, 0, 0) ?? '', /progress/)
	g.inst[g.quest!].progress = 2
	g = play(g, 'Backtrack')
	assert.deepEqual([g.inst[g.quest!].progress, g.inst[loc].progress], [0, 2])
	hero(g, 'Glorfindel')
	hero(g, 'Aragorn')
	g = play(g, 'Heirs of Earendil')
	assert.equal(g.inst[loc], undefined)
	assert.equal(g.players[0].threat, 34)
})

test('Elven-light: only from the discard pile', () => {
	let g = start()
	hero(g, 'Éowyn')
	const id = find('Elven-light', 'Event')
	g.players[0].hand = [id]
	assert.match(cantPlay(g, 0, 0) ?? '', /discard pile/)
	g.players[0].hand = []
	g.players[0].discard = [id]
	g = play(g, 'Elven-light', pileCards(g, 0)[0])
	assert.equal(g.players[0].hand.length, 2)
	assert.ok(g.players[0].hand.includes(id))
	assert.deepEqual(g.players[0].discard, [])
})

test('Desperate Alliance lends a hero and resources until the end of the phase', () => {
	let g = start(2)
	const h = hero(g, 'Éowyn')
	g = play(g, 'Desperate Alliance')
	assert.deepEqual([g.inst[h].ctl, g.inst[h].res], [1, 9])
	g.jobs = [structuredClone(g.delayed![0].job)]
	runJobs(g)
	assert.equal(g.inst[h].ctl, 0)
})

test("Elwing's Flight repeats for copies in the discard pile", () => {
	let g = start()
	const h = hero(g, 'Éowyn', { committed: true, exhausted: true })
	g.phase = 'staging'
	g.players[0].discard = [find("Elwing's Flight", 'Event')]
	const will = stat(g, h, 'will')
	g = play(g, "Elwing's Flight")
	assert.equal(g.inst[h].exhausted, false)
	assert.equal(stat(g, h, 'will'), will + 2)
})

test('A Desperate Path discards to a treachery and readies the questers', () => {
	let g = start()
	const h = hero(g, 'Éowyn', { committed: true, exhausted: true })
	const will = stat(g, h, 'will')
	g.phase = 'staging'
	g.encounter = [find('Forest Spider', 'Enemy'), find('The Necromancer\'s Reach', 'Treachery')]
	g.players[0].hand = [find('A Desperate Path', 'Event')]
	g.jobs.push({ title: 'x', steps: [{ s: 'spe', do: 'path' }], i: 0, src: null, player: 0, that: [], picks: {} } as Job)
	runJobs(g)
	g = settle(g)
	assert.equal(g.encounter.length, 0)
	assert.equal(g.inst[h].damage, 1)
	assert.equal(g.inst[h].exhausted, false)
	assert.equal(stat(g, h, 'will'), will + 1)
})

test('Helm! Helm!: after the enemy attacks, a Rohan ally for an engaged enemy', () => {
	let g = start()
	hero(g, 'Éowyn')
	const ally = put(g, find('Snowbourn Scout', 'Ally'))
	const foe = enc(g, 'Forest Spider', 'Enemy', 'engaged')
	g.phase = 'combat'
	g.players[0].hand = [find('Helm! Helm!', 'Event')]
	assert.match(cantPlay(g, 0, 0) ?? '', /after the enemy attacks/)
	g.jobs.push({ title: 'x', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, sys: { k: 'attacksOver' } } as Job)
	runJobs(g)
	assert.equal(g.queue[0]?.kind, 'offer')
	const r = tryApply(g, { t: 'offer', player: 0, id: find('Helm! Helm!', 'Event') } as never)
	assert.equal(r.err, null)
	g = settle(r.g)
	assert.equal(g.inst[ally], undefined)
	assert.equal(g.inst[foe], undefined)
})
