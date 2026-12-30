// Blue Mountain Trader, Derufin, Dunedain Pathfinder, Erebor Toymaker, Galadhrim Weaver, Imladris Stargazer, Jubayr.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, starterDeck } from '../data/data'
import { botMove } from './bot'
import { readCost } from './costs'
import { abilities } from './text'
import { parseEffect } from './dsl'
import { costOf, newGame, tryApply } from './engine'
import { triggersOf } from './triggers'
import type { Game, Inst } from './types'

const all = (name: string) => Object.values(CARDS).filter((c) => c.name === name && c.type === 'Ally' && c.sphere === 'Spirit' && !/^ALeP/.test(c.pack))
function start(): Game {
	let g = newGame({ seed: 7, scenario: 'Q01.1', mode: 'normal', players: [{ name: 'P1', deck: starterDeck('coreSpirit') }] })
	while (g.queue[0]?.kind === 'mulligan' || g.phase === 'setup') g = tryApply(g, botMove(g)!).g
	g.queue = []
	g.jobs = []
	return g
}
/** Runs a card's ability as a job, answering every prompt. */
function run(g: Game, name: string): Game {
	const c = all(name)[0]
	const a = abilities(c.text).find((x) => x.kind !== 'passive')!
	const steps = parseEffect(a.body, { name, player: true } as never)
	assert.ok(!steps.some((s) => s.s === 'manual'), name)
	g.jobs = [{ title: name, steps, i: 0, src: null, srcId: c.id, player: 0, that: [], picks: {} }]
	g.queue = [{ kind: 'ask', title: name, text: '', player: 0, key: 'go', yes: 'y', no: 'n' }]
	let out = tryApply(g, botMove(g)!).g
	for (let k = 0; k < 12 && (out.queue[0]?.kind === 'choose' || out.queue[0]?.kind === 'search'); k++) out = tryApply(out, botMove(out)!).g
	return out
}

test('their text is carried out, not left to be done by hand', () => {
	for (const name of ['Blue Mountain Trader', 'Derufin', 'Dunedain Pathfinder', 'Erebor Toymaker', 'Galadhrim Weaver', 'Imladris Stargazer', 'Jubayr'])
		for (const c of all(name))
			for (const a of abilities(c.text))
				if (a.kind !== 'passive') assert.ok(!parseEffect(a.body, { name, player: true } as never).some((s) => s.s === 'manual'), name)
	const d = abilities(all('Derufin')[0].text).find((a) => a.kind === 'response')!
	assert.ok(triggersOf(d, 'Derufin'))
	assert.ok(readCost(d.cost!, 'Derufin'))
})

test('Galadhrim Weaver puts the top discard back into the deck', () => {
	let g = start()
	g.players[0].discard = [all('Jubayr')[0].id]
	const n = g.players[0].deck.length
	g = run(g, 'Galadhrim Weaver')
	assert.equal(g.players[0].discard.length, 0)
	assert.equal(g.players[0].deck.length, n + 1)
})

test('Erebor Toymaker makes the next attachment 2 cheaper', () => {
	let g = start()
	const att = Object.values(CARDS).find((c) => c.type === 'Attachment' && c.cost === 3)!.id
	const before = costOf(g, 0, att) as number
	g = run(g, 'Erebor Toymaker')
	assert.equal(costOf(g, 0, att), before - 2)
})

test('Dunedain Pathfinder brings a location out of the top 5', () => {
	let g = start()
	const loc = Object.values(CARDS).find((c) => c.type === 'Location' && !c.unique)!.id
	g.encounter = [loc, ...g.encounter]
	const n = Object.values(g.inst).filter((i) => i.zone === 'staging').length
	g = run(g, 'Dunedain Pathfinder')
	assert.equal(Object.values(g.inst).filter((i) => i.zone === 'staging').length, n + 1)
})

function add(g: Game, id: string, zone: Inst['zone'], ctl: number | null = 0): number {
	const uid = g.next++
	g.inst[uid] = { uid, id, side: 'A', mods: [], zone, ctl, owner: ctl, enc: CARDS[id].back !== 'player', damage: 0, progress: 0, res: 0, exhausted: false, attachedTo: null, shadows: [] } as unknown as Inst
	return uid
}
const enemy = () => Object.values(CARDS).find((c) => c.type === 'Enemy' && !c.unique && Number(c.threat) > 0)!

test('Jubayr discards a facedown shadow card', () => {
	let g = start()
	const foe = add(g, enemy().id, 'engaged')
	g.inst[foe].shadows = [enemy().id]
	g = run(g, 'Jubayr')
	assert.equal(g.inst[foe].shadows.length, 0)
})

test('Derufin lowers the threat of the player whose enemy was destroyed', () => {
	const g = start()
	const before = g.players[0].threat
	const c = all('Derufin')[0]
	g.jobs = [{ title: 'Derufin', steps: [{ s: 'ally', do: 'derufin' }], i: 0, src: null, srcId: c.id, player: 0, who: 0, that: [], picks: {}, gone: { mire: 0, over: 0, threat: 0, id: enemy().id, owner: 0 } }]
	g.queue = [{ kind: 'ask', title: 'x', text: '', player: 0, key: 'go', yes: 'y', no: 'n' }]
	const out = tryApply(g, botMove(g)!).g
	assert.equal(out.players[0].threat, before - Number(enemy().threat))
})

test('Blue Mountain Trader changes hands, and is discarded if nobody pays', () => {
	let g = newGame({ seed: 7, scenario: 'Q01.1', mode: 'normal', players: ['P1', 'P2'].map((name) => ({ name, deck: starterDeck('coreSpirit') })) })
	while (g.queue[0]?.kind === 'mulligan' || g.phase === 'setup') g = tryApply(g, botMove(g)!).g
	g.jobs = []
	for (const i of Object.values(g.inst)) if (i.zone === 'play' && !i.enc) i.res = 0
	const c = all('Blue Mountain Trader')[0]
	const uid = add(g, c.id, 'play')
	g.jobs = [{ title: c.name, steps: [{ s: 'ally', do: 'trade' }], i: 0, src: uid, srcId: c.id, player: 0, that: [], picks: {} }]
	g.queue = [{ kind: 'ask', title: 'x', text: '', player: 0, key: 'go', yes: 'y', no: 'n' }]
	g = tryApply(g, botMove(g)!).g
	assert.notEqual(g.inst[uid]?.zone, 'play')
	assert.ok(g.players[0].discard.includes(c.id))
})

test('Imladris Stargazer reorders the top of the deck', () => {
	let g = start()
	const top = g.players[0].deck.slice(0, 5)
	g = run(g, 'Imladris Stargazer')
	assert.deepEqual(g.players[0].deck.slice(0, 5).sort(), [...top].sort())
})
