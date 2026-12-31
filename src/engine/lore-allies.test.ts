// Lore allies A-K, first part.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { newGame, runJobs, stat, tryApply } from './engine'
import { abilities } from './text'
import { parseEffect } from './dsl'
import { readCost } from './costs'
import { triggersOf } from './triggers'
import { readConstant } from './constants'
import type { Game } from './types'

const all = (name: string) => Object.values(CARDS).filter((c) => c.name === name && c.type === 'Ally' && c.sphere === 'Lore' && !/^ALeP/.test(c.pack))
function start(): Game {
	let g = newGame({ seed: 7, scenario: 'Q01.1', mode: 'normal', players: [{ name: 'P1', deck: starterDeck('coreSpirit') }] })
	for (let k = 0; k < 60 && g.phase !== 'planning'; k++) g = tryApply(g, botMove(g)!).g
	g.queue = []
	g.jobs = []
	return g
}
/** Runs one of allyStep()'s effects, always picking the first choice. */
function run(g: Game, name: string): Game {
	const a = abilities(all(name)[0].text).find((x) => x.cost || x.timing)!
	g.jobs = [{ title: name, src: null, steps: parseEffect(a.body, { name, players: 1 }), i: 0, player: 0, picks: {}, that: [] }]
	runJobs(g)
	for (let k = 0; k < 12 && g.queue.length; k++) {
		const h = g.queue[0]
		const r = tryApply(g, botMove(g)!)
		assert.equal(r.err, null, h.kind)
		g = r.g
	}
	return g
}

test('every Lore ally A-K in this part is read', () => {
	for (const name of ['Anborn', 'Dale Messenger', 'Dúnedain Lookout', 'Dunedain Lookout', 'Eryn Galen Settler', 'Faramir', 'Firyal', 'Gaffer Gamgee', 'Ghân-buri-Ghân', 'Gildor Inglorion', 'Hunter of Lamedon', 'Ithilien Tracker']) {
		for (const c of all(name)) {
			for (const a of abilities(c.text).filter((x) => x.cost || x.timing || x.kind === 'response')) {
				assert.ok(!parseEffect(a.body, { name, players: 1 }).some((s) => s.s === 'manual'), `${name}: ${a.body}`)
				if (a.cost) assert.ok(readCost(a.cost, name), `${name}: ${a.cost}`)
				if (a.kind === 'response') assert.ok(triggersOf(a, name), `${name} never triggers`)
			}
		}
	}
})

test('Hunter of Lamedon keeps only an Outlands card', () => {
	const hunter = all('Hunter of Lamedon')[0].id
	const g = start()
	const hand = g.players[0].hand.length
	g.players[0].deck.unshift(hunter)
	const yes = run(g, 'Hunter of Lamedon')
	assert.equal(yes.players[0].hand.length, hand + 1)
	const other = yes.players[0].deck[0]
	assert.ok(!card(other).traits?.includes('Outlands'))
	const no = run(yes, 'Hunter of Lamedon')
	assert.equal(no.players[0].hand.length, hand + 1)
	assert.equal(no.players[0].discard.at(-1), other)
})

test('Gildor switches a card and keeps the same number', () => {
	const g = start()
	const P = g.players[0]
	const before = [...P.hand, ...P.deck].sort()
	const [n, d] = [P.hand.length, P.deck.length]
	const r = run(g, 'Gildor Inglorion')
	assert.equal(r.players[0].hand.length, n)
	assert.equal(r.players[0].deck.length, d)
	assert.deepEqual([...r.players[0].hand, ...r.players[0].deck].sort(), before)
})

test('Ithilien Tracker waits for an enemy and Gaffer needs a stronger one', () => {
	const g = run(start(), 'Ithilien Tracker')
	assert.deepEqual(g.tracked, { next: true, uids: [] })
	const enemy = Object.values(g.inst).find((i) => card(i.id).type === 'Enemy' && i.zone === 'staging')
	if (enemy) {
		g.tracked = { next: false, uids: [enemy.uid] }
		assert.equal(stat(g, enemy.uid, 'threat'), 0)
		g.players[0].threat = 0
		const r = run(g, 'Gaffer Gamgee')
		assert.equal(r.kept?.[0].enemy, enemy.uid)
	}
})

test('Faramir engages and damages; the always-on text is read', () => {
	const g = start()
	const enemy = Object.values(g.inst).find((i) => card(i.id).type === 'Enemy' && !card(i.id).unique)!
	enemy.zone = 'staging'
	const r = run(g, 'Faramir')
	const after = r.inst[enemy.uid]
	assert.ok(!after || after.zone !== 'staging')
	for (const name of ['Forest Road Traveler', 'East Road Ranger', 'Erebor Record Keeper'])
		for (const c of all(name)) assert.ok(readConstant((c.text ?? '').replace(/<[^>]+>/g, '').split(/\n| Action:/)[0], name), name)
})
