// Bofur, Curious Brandybuck, Elven Jeweler, Emery, Háma, Knight of Belfalas.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, starterDeck } from '../data/data'
import { botMove } from './bot'
import { parseEffect } from './dsl'
import { cantHandAct, newGame, tryApply } from './engine'
import type { Game, Inst } from './types'

const find = (name: string, type: string) => Object.values(CARDS).find((c) => c.name === name && c.type === type && !/^ALeP/.test(c.pack) && (type !== 'Ally' || c.sphere === 'Spirit'))!.id
function start(): Game {
	let g = newGame({ seed: 7, scenario: 'Q01.1', mode: 'normal', players: [{ name: 'P1', deck: starterDeck('coreSpirit') }] })
	while (g.queue[0]?.kind === 'mulligan' || g.phase === 'setup') g = tryApply(g, botMove(g)!).g
	g.queue = []
	g.jobs = []
	for (const i of Object.values(g.inst)) if (i.zone === 'play' && !i.enc && CARDS[i.id].type === 'Hero') i.res = 3
	return g
}
const act = (g: Game, name: string) => {
	g.players[0].hand = [find(name, 'Ally'), ...g.players[0].hand.slice(0, 3)]
	assert.equal(cantHandAct(g, 0, 0), null)
	const r = tryApply(g, { t: 'handAct', player: 0, hand: 0 })
	assert.equal(r.err, null)
	let out = r.g
	for (let k = 0; k < 5 && (out.queue[0]?.kind === 'choose' || out.queue[0]?.kind === 'search'); k++) out = tryApply(out, botMove(out)!).g
	return out
}
const inPlay = (g: Game, name: string): Inst | undefined => Object.values(g.inst).find((i) => i.zone === 'play' && i.id === find(name, 'Ally'))

test('Bofur is put into play committed for 1 spirit resource', () => {
	let g = start()
	g.phase = 'quest'
	g.queue = [{ kind: 'commit', player: 0 }]
	g = act(g, 'Bofur')
	assert.equal(g.queue[0]?.kind, 'commit', 'the commit prompt comes back')
	const b = inPlay(g, 'Bofur')!
	assert.ok(b.committed && b.exhausted)
	assert.ok(g.delayed?.some((d) => d.at === 'questOk' && d.job.that[0] === b.uid))
})

test('Emery discards 3 cards and leaves again if one is Leadership', () => {
	let g = start()
	g.phase = 'planning'
	const spirit = g.players[0].deck.find((id) => CARDS[id].sphere === 'Spirit')!
	g.players[0].deck = [spirit, spirit, spirit, spirit]
	g = act(g, 'Emery')
	assert.ok(inPlay(g, 'Emery'))
	assert.equal(g.players[0].deck.length, 1)
	let h = start()
	h.phase = 'planning'
	const lead = Object.values(CARDS).find((c) => c.sphere === 'Leadership' && c.type === 'Ally')!.id
	h.players[0].deck = [lead, lead, lead]
	h = act(h, 'Emery')
	assert.equal(inPlay(h, 'Emery'), undefined)
})

test('Elven Jeweler costs 2 other cards', () => {
	let g = start()
	g.phase = 'planning'
	g = act(g, 'Elven Jeweler')
	assert.ok(inPlay(g, 'Elven Jeweler'))
	assert.equal(g.players[0].hand.length, 1)
})

test('the new sentences are read', () => {
	for (const [name, body, step] of [
		['Háma', 'At the end of the phase, discard Háma.', 'delay'],
		['Curious Brandybuck', "place Curious Brandybuck on the bottom of its owner's deck.", 'ally'],
		['Curious Brandybuck', "put Curious Brandybuck into play from your hand, under any player's control.", 'putSelf'],
		['Knight of Belfalas', 'return a Gondor ally from your discard pile to your hand.', 'fromPile'],
	])
		assert.equal(parseEffect(body, { name, players: 1, player: true })[0]?.s, step, body)
})
