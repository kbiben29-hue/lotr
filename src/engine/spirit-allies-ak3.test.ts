// Glorfindel and Greyflood Wanderer: how they are played.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { TOP, cantPlay, newGame, pileCards, runJobs, tryApply } from './engine'
import { abilities } from './text'
import { parseEffect } from './dsl'
import type { Game } from './types'

const id = (name: string) => Object.values(CARDS).find((c) => c.name === name && c.type === 'Ally' && c.sphere === 'Spirit' && !/^ALeP/.test(c.pack))!.id
function start(): Game {
	let g = newGame({ seed: 7, scenario: 'Q01.1', mode: 'normal', players: [{ name: 'P1', deck: starterDeck('coreSpirit') }] })
	for (let k = 0; k < 60 && g.phase !== 'planning'; k++) g = tryApply(g, botMove(g)!).g
	g.queue = []
	g.jobs = []
	for (const i of Object.values(g.inst)) if (/Hero/.test(card(i.id).type)) i.res = 9
	return g
}

test('Glorfindel is played from the discard pile', () => {
	let g = start()
	const glo = id('Glorfindel')
	const other = id('Greyflood Wanderer')
	g.players[0].hand = []
	g.players[0].discard = [other, glo, glo]
	assert.deepEqual(pileCards(g, 0), [TOP - 2])
	assert.equal(cantPlay(g, 0, TOP - 2), null)
	assert.ok(cantPlay(g, 0, TOP - 1))
	const poor = structuredClone(g)
	for (const i of Object.values(poor.inst)) i.res = 0
	const no = tryApply(poor, { t: 'play', player: 0, hand: TOP - 2 })
	assert.ok(no.err)
	assert.deepEqual(no.g.players[0].discard, [other, glo, glo])
	const r = tryApply(g, { t: 'play', player: 0, hand: TOP - 2 })
	assert.equal(r.err, null)
	g = r.g
	assert.ok(Object.values(g.inst).some((i) => i.id === glo && i.zone === 'play'))
	assert.deepEqual(g.players[0].discard, [other, glo])
	assert.deepEqual(g.players[0].hand, [])
})

test('Greyflood Wanderer takes doomed 2 only with its response', () => {
	const g = start()
	const a = abilities(card(id('Greyflood Wanderer')).text)[0]
	assert.deepEqual([a.kind, a.timing], ['response', 'After you play Greyflood Wanderer from your hand'])
	const steps = parseEffect(a.body, { name: 'Greyflood Wanderer', players: 1 })
	assert.ok(!steps.some((s) => s.s === 'manual'))
	const locs = Object.values(g.inst).filter((i) => card(i.id).type === 'Location' && (i.zone === 'staging' || i.zone === 'active'))
	const before = locs.map((i) => i.progress)
	const threat = g.players[0].threat
	g.jobs = [{ title: 'x', steps, i: 0, src: null, srcId: id('Greyflood Wanderer'), player: 0, that: [], picks: {} }]
	runJobs(g)
	assert.equal(g.players[0].threat, threat + 2)
	locs.forEach((l, k) => assert.ok(!g.inst[l.uid] || g.inst[l.uid].progress === before[k] + 1))
})
