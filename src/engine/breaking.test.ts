// Breaking of the Fellowship: separate staging areas, Frodo's Choice and the stage 3 and 4 rules.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { parseEffect } from './dsl'
import { active, engaged, heroes, newGame, ringBearer, runJobs, staging, stat, tryApply, defenders } from './engine'
import { focus } from './split'
import type { Game, Inst, Step } from './types'

const id = (name: string) => Object.values(CARDS).find((c) => c.name === name && /Breaking of the Fellowship/.test(c.set ?? ''))!.id
const move = (g: Game, it: Parameters<typeof tryApply>[1]) => {
	const r = tryApply(g, it)
	assert.equal(r.err, null)
	return r.g
}
function put(g: Game, cid: string, zone: Inst['zone']): number {
	const uid = g.next++
	g.inst[uid] = { uid, id: cid, side: 'A', zone, ctl: null, owner: null, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: true }
	return uid
}
const fresh = (decks: string[], seed = 5, mode: Game['mode'] = 'normal'): Game => newGame({ seed, scenario: mode === 'easy' ? 'E0B.06' : mode === 'nightmare' ? 'N0B.06' : 'Q0B.06', mode, players: decks.map((d, k) => ({ name: `P${k + 1}`, deck: starterDeck(d) })) })
const onBot = (g: Game, stop: (g: Game) => boolean, max = 600): Game => {
	for (let k = 0; k < max && !stop(g) && !g.ended; k++) {
		const it = botMove(g)
		assert.ok(it, `stuck in ${g.phase}: ${g.queue[0]?.kind}`)
		g = move(g, it)
	}
	return g
}
const named = (g: Game, name: string) => Object.values(g.inst).find((i) => card(i.id).name === name)
const effect = (g: Game, steps: Step[], p = 0, src: number | null = null, srcId?: string) => {
	g.jobs.unshift({ title: 'test', steps, i: 0, src, srcId, player: p, that: [], picks: {} })
	runJobs(g)
}
/** A game that has just ended stage 2B. */
function split(decks: string[]): Game {
	let g = onBot(fresh(decks), (x) => x.phase === 'planning')
	const at = g.questDeck.findIndex((x) => card(x).cost === 2)
	delete g.inst[g.quest!]
	g.quest = put(g, g.questDeck[at], 'quest')
	g.inst[g.quest].side = 'B'
	g.questDeck = g.questDeck.slice(at + 1)
	g.queue = []
	effect(g, [{ s: 'breaking', do: 'split' }])
	for (let k = 0; k < 60 && (g.queue[0]?.kind === 'ask' || g.queue[0]?.kind === 'choose'); k++) g = move(g, botMove(g)!)
	return g
}

test('with two players, each takes a different stage 3 and his own staging area', () => {
	const g = split(['coreLeadership', 'coreTactics'])
	const s = g.split!
	assert.ok(s)
	assert.notEqual(g.inst[s.areas[0].quest!].id, g.inst[s.areas[1].quest!].id)
	const here = staging(g).map((i) => i.uid)
	focus(g, s.here === 0 ? 1 : 0)
	assert.equal(staging(g).filter((i) => here.includes(i.uid)).length, 0)
	assert.equal(card(g.inst[g.quest!].id).cost, 3)
	assert.equal(g.questDeck.length, 1)
})

test('at stage 3 only that player takes part, and others cannot defend there', () => {
	let g = split(['coreLeadership', 'coreTactics'])
	g = onBot(g, (x) => x.phase === 'quest')
	assert.equal(active(g).length, 1)
	const p = active(g)[0]
	assert.ok(defenders(g, p).every((u) => g.inst[u].ctl === p))
	const round = g.round
	g = onBot(g, (x) => x.round > round + 2)
	assert.ok(g.round > round || g.ended)
})

test('Frodo leaves at stage 2 and returns with his choice, moving that player on to 4A', () => {
	const g = split(['coreLeadership'])
	const frodo = ringBearer(g)!
	effect(g, [{ s: 'breaking', do: 'bearerOut' }])
	assert.equal(g.inst[frodo].zone, 'away')
	const c = put(g, id("Frodo's Choice"), 'staging')
	effect(g, parseEffect('Take control of the first player token and the Ring-bearer (and each card attached to it).', { name: "Frodo's Choice", players: 1 }), 0, c, g.inst[c].id)
	assert.equal(g.inst[frodo].zone, 'play')
	assert.equal(g.inst[frodo].ctl, 0)
	assert.equal(card(g.inst[g.quest!].id).name, 'The Ring-bearer Sets Out')
	assert.ok(g.keepFirst)
})

test('Fallen into Evil: the hero becomes an enemy', () => {
	const g = split(['coreLeadership'])
	const before = heroes(g, 0).length
	const h = heroes(g, 0).find((x) => x.uid !== ringBearer(g))!
	g.encDiscard.push(id('Fallen into Evil'))
	effect(g, [{ s: 'breaking', do: 'fallen' }], 0, null, id('Fallen into Evil'))
	if (g.queue[0]?.kind === 'choose') Object.assign(g, move(g, { t: 'choose', uids: [h.uid] }))
	const fallen = Object.values(g.inst).find((i) => i.evil)!
	assert.ok(fallen)
	assert.equal(heroes(g, 0).length, before - 1)
	assert.equal(stat(g, fallen.uid, 'threat'), stat(g, fallen.uid, 'will'))
	const curse = Object.values(g.inst).find((i) => i.attachedTo === fallen.uid && card(i.id).name === 'Fallen into Evil')!
	const free = move(g, { t: 'manual', op: { op: 'discard', uid: curse.uid } })
	assert.equal(heroes(free, 0).length, before)
})

test('Arrows in the Night: the player picks which cards to discard', () => {
	let g = split(['coreLeadership'])
	g.archery = 6
	const hand = g.players[0].hand.length
	effect(g, [{ s: 'breaking', do: 'arrowDiscard' }])
	g = move(g, { t: 'answer', yes: true, pick: 1 })
	assert.equal(g.archery, 5)
	assert.ok(g.queue.length && g.players[0].hand.length === hand, 'he is asked which card')
	g = move(g, botMove(g)!)
	assert.equal(g.players[0].hand.length, hand - 1)
})

test('The Great River skips the encounter phase', () => {
	const g = onBot(fresh(['coreLeadership']), (x) => x.phase === 'quest')
	const out = onBot(g, (x) => x.round > 1 || x.phase === 'combat')
	assert.equal(engaged(out, 0).length, 0)
	assert.ok(out.log.some((l) => /encounter phase is skipped/.test(l)))
})

test('whole games play through without getting stuck', () => {
	for (const mode of ['easy', 'normal', 'nightmare'] as const)
		for (const decks of [['coreLeadership'], ['coreLeadership', 'coreTactics']])
			for (let seed = 1; seed <= 4; seed++) onBot(fresh(decks, seed, mode), () => false, 1500)
	for (let n = 2; n <= 4; n++)
		for (let seed = 1; seed <= 4; seed++) onBot(split(['coreLeadership', 'coreTactics', 'coreSpirit', 'coreLore'].slice(0, n)), (x) => x.round > 8, 1500)
})
