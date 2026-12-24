// Frodo, Sam, Merry, Pippin, Bilbo.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, STARTERS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { parseEffect } from './dsl'
import { newGame, runJobs, stat, tryApply } from './engine'
import { abilitiesOf, forbidden } from './rules'
import { abilities } from './text'
import { triggersOf } from './triggers'
import type { Game, Inst } from './types'

const move = (g: Game, it: Parameters<typeof tryApply>[1]) => {
	const r = tryApply(g, it)
	assert.equal(r.err, null)
	return r.g
}
const id = (name: string, pack: string) => Object.values(CARDS).find((c) => c.name === name && c.pack === pack)!.id
const named = (name: string) => Object.values(CARDS).find((c) => c.name === name)!.id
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
const enemy = { enc: true, owner: null, ctl: null } as const
/** Runs the steps of one card's ability as an effect, saying yes / picking the first where asked. */
function run(g: Game, uid: number, more: Partial<Game['jobs'][number]> = {}, k = 0): Game {
	const a = abilitiesOf(g, uid)[k]
	g.jobs = [{ title: 'test', steps: parseEffect(a.body, { name: card(g.inst[uid].id).name, players: 1, player: true }), i: 0, src: uid, srcId: g.inst[uid].id, player: 0, that: [], picks: {}, ...more }]
	runJobs(g)
	return g
}

test('Merry (The Wastes of Eriador) waits for a revealed enemy; Merry (Tactics) readies a fellow attacker', () => {
	let g = table()
	const merry = put(g, id('Merry', 'The Black Riders'))
	const friend = put(g, named('Guard of the Citadel'), 'play', { exhausted: true })
	g = run(g, merry, { by: [merry, friend] }, abilitiesOf(g, merry).findIndex((a) => a.kind === 'response'))
	assert.equal(g.queue.length, 0)
	assert.equal(g.inst[friend].exhausted, false)
	assert.ok(triggersOf(abilities(card(id('Merry', 'The Wastes of Eriador')).text)[0], 'Merry'))
})

test('Frodo (Spirit) takes damage as threat instead, even damage that would destroy him', () => {
	let g = table()
	const frodo = put(g, id('Frodo Baggins', 'Conflict at the Carrock'), 'play', { damage: 2 })
	const threat = g.players[0].threat
	g = run(g, frodo, { placed: 2 })
	assert.equal(g.inst[frodo].damage, 0)
	assert.equal(g.players[0].threat, threat + 2)
})

test('Frodo (The Black Riders) shuffles a revealed card back and reveals another', () => {
	let g = table()
	const frodo = put(g, id('Frodo Baggins', 'The Black Riders'))
	const troll = named('Hill Troll')
	const uid = put(g, troll, 'staging', enemy)
	const other = named('Old Forest Road')
	g.encounter = [other]
	g.encDiscard = []
	g = run(g, frodo, { wizard: troll, that: [uid] })
	assert.equal(g.inst[uid], undefined)
	const out = Object.values(g.inst).filter((i) => i.enc && i.zone === 'staging')
	assert.equal(out.length, 1)
	assert.equal(g.encounter.length, 1)
})

test('Pippin keeps the enemy he sent back from engaging; Bilbo hits his enemy after a successful quest', () => {
	let g = table()
	const troll = put(g, named('Hill Troll'), 'staging', enemy)
	const pippin = put(g, id('Pippin', 'ALeP - FTCL Pack 2'))
	g = run(g, pippin, { that: [troll] })
	assert.ok(forbidden(g, 'check', troll))
	const bilbo = put(g, id('Bilbo Baggins', 'Mount Gundabad'))
	g.jobs = [{ title: 'Bilbo', steps: [{ s: 'hero', do: 'bilbo' }], i: 0, src: bilbo, player: 0, that: [troll], picks: {} }]
	runJobs(g)
	assert.equal(g.delayed?.[0].at, 'questOk')
	g.jobs = [structuredClone(g.delayed![0].job)]
	runJobs(g)
	assert.equal(g.inst[troll].damage, 1)
})

test('Sam only finds allies that share a Trait, and Bilbo gains no resources from cards', () => {
	let g = table()
	const sam = put(g, id('Sam Gamgee', 'ALeP - Backup'))
	g.players[0].deck = [named('Guard of the Citadel'), ...g.players[0].deck.filter((c) => !/Hobbit/.test(card(c).traits ?? ''))]
	g = run(g, sam, { that: [sam] }, abilitiesOf(g, sam).findIndex((a) => a.kind === 'response'))
	assert.equal(g.queue.length, 0)
	assert.ok(stat(g, sam, 'will') > 0 && g.inst[sam].zone === 'play')
	const bilbo = put(g, id('Bilbo Baggins', 'The Hobbit - Over Hill and Under Hill'))
	g.jobs = [{ title: 'gift', steps: [{ s: 'resource', to: { r: 'self' }, n: 1 }], i: 0, src: bilbo, player: 0, that: [], picks: {} }]
	runJobs(g)
	assert.equal(g.inst[bilbo].res, 0)
})

test('in a real reveal, Frodo is asked before the card does anything', () => {
	let g = table()
	const frodo = put(g, id('Frodo Baggins', 'The Black Riders'), 'play', { res: 1 })
	put(g, named('The One Ring'), 'attached', { attachedTo: frodo })
	const bad = named('Driven by Shadow')
	g.encounter = [bad, named('Old Forest Road')]
	g.jobs = [{ title: 'reveal', steps: [{ s: 'reveal', n: 1 }], i: 0, src: null, player: 0, that: [], picks: {} }]
	runJobs(g)
	const q = g.queue[0]
	assert.ok(q?.kind === 'ask' && /encounter card just revealed/.test(q.text), JSON.stringify(q))
	g = move(g, { t: 'answer', yes: true })
	assert.ok(Object.values(g.inst).some((i) => card(i.id).name === 'Old Forest Road' && i.zone === 'staging'))
	assert.equal(g.encounter.filter((c) => c === bad).length, 1)
})

test("Sam's ally shares a Trait, comes into play and goes back to hand at the end of the round", () => {
	let g = table()
	const sam = put(g, id('Sam Gamgee', 'ALeP - Backup'))
	const hobbit = Object.values(CARDS).find((c) => c.type === 'Ally' && !c.unique && /Hobbit/.test(c.traits ?? ''))!.id
	g.players[0].deck = [hobbit, ...g.players[0].deck]
	g = run(g, sam, { that: [sam] }, abilitiesOf(g, sam).findIndex((a) => a.kind === 'response'))
	assert.equal(g.queue[0]?.kind, 'search')
	g = move(g, { t: 'search', picks: [0] })
	const ally = Object.values(g.inst).find((i) => i.id === hobbit && i.zone === 'play')!
	assert.ok(ally)
	assert.equal(g.delayed?.[0].at, 'refresh')
	assert.deepEqual(g.delayed![0].job.that, [ally.uid])
})
