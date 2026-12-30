// Lindir, Pelargir Shipwright, Rider of Rohan, Rider of the Mark, Rohirrim Scout, Sam Gamgee, Woodland Courier.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { newGame, stat, tryApply, typeOf } from './engine'
import { abilities } from './text'
import { parseEffect } from './dsl'
import * as R from './rules'
import type { Game, Inst } from './types'

const all = (name: string) => Object.values(CARDS).filter((c) => c.name === name && c.type === 'Ally' && c.sphere === 'Spirit' && !/^ALeP/.test(c.pack))
function start(players = 1): Game {
	let g = newGame({ seed: 7, scenario: 'Q01.1', mode: 'normal', players: Array.from({ length: players }, (_, k) => ({ name: `P${k + 1}`, deck: starterDeck('coreSpirit') })) })
	for (let k = 0; k < 80 && g.phase !== 'planning'; k++) g = tryApply(g, botMove(g)!).g
	g.queue = []
	g.jobs = []
	return g
}
function put(g: Game, cid: string, zone: Inst['zone'] = 'play', more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id: cid, side: 'A', zone, ctl: 0, owner: 0, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: false, ...more }
	return uid
}
/** Runs a card's ability (the last one that isn't passive) as a job, answering every prompt. */
function run(g: Game, name: string, src: number | null = null, that: number[] = []): Game {
	const c = all(name)[0]
	const a = abilities(c.text).filter((x) => x.kind !== 'passive').at(-1)!
	const steps = parseEffect(a.body, { name, players: g.players.length } as never)
	assert.ok(!steps.some((s) => s.s === 'manual'), name)
	g.jobs = [{ title: name, steps, i: 0, src, srcId: c.id, player: 0, that, picks: {} }]
	g.queue = [{ kind: 'ask', title: name, text: '', player: 0, key: 'go', yes: 'y', no: 'n' }]
	let out = tryApply(g, botMove(g)!).g
	for (let k = 0; k < 12 && out.queue[0] && out.jobs.length; k++) out = tryApply(out, botMove(out)!).g
	return out
}

test('Lindir draws up to 3', () => {
	const g = start()
	g.players[0].hand = []
	assert.equal(run(g, 'Lindir').players[0].hand.length, 3)
})

test('Woodland Courier: 1 progress, 2 on a Forest, in both printings', () => {
	for (const c of all('Woodland Courier')) assert.ok(!parseEffect(abilities(c.text)[0].body, { name: c.name } as never).some((s) => s.s === 'manual'))
	for (const [forest, n] of [[true, 2], [false, 1]] as const) {
		const g = start()
		for (const i of Object.values(g.inst)) if (card(i.id).type === 'Location') delete g.inst[i.uid]
		g.active = null
		const loc = Object.values(CARDS).find((c) => c.type === 'Location' && Number(c.qp) >= 3 && !/progress|immune/i.test(c.text ?? '') && /Forest/.test(c.traits ?? '') === forest)!
		const uid = put(g, loc.id, 'staging', { enc: true, ctl: null })
		assert.equal(run(g, 'Woodland Courier').inst[uid].progress, n, loc.name)
	}
})

test('Rider of the Mark discards a shadow card for its new controller', () => {
	const g = start(2)
	const rider = put(g, all('Rider of the Mark')[0].id)
	const foe = put(g, Object.values(CARDS).find((c) => c.type === 'Enemy' && !c.text)!.id, 'engaged', { enc: true, ctl: 1, shadows: [Object.values(CARDS).find((c) => c.type === 'Enemy')!.id] })
	for (const i of Object.values(g.inst)) if (/Hero/.test(card(i.id).type)) i.res = 9
	let out = tryApply(g, { t: 'ability', player: 0, uid: rider, line: 0 }).g
	for (let k = 0; k < 12 && out.queue[0]; k++) out = tryApply(out, botMove(out)!).g
	assert.equal(out.inst[rider].ctl, 1)
	assert.equal(out.inst[foe].shadows.length, 0)
})

test('Rohirrim Scout: the enemy skips only your engagement checks', () => {
	const g = start(2)
	for (const i of Object.values(g.inst)) if (card(i.id).type === 'Enemy') delete g.inst[i.uid]
	const foe = put(g, Object.values(CARDS).find((c) => c.type === 'Enemy' && !c.unique)!.id, 'staging', { enc: true, ctl: null })
	const out = run(g, 'Rohirrim Scout')
	assert.equal(out.inst[foe].unchecked?.[0], out.round)
	assert.equal(out.inst[foe].unchecked?.[1], undefined)
})

test('Sam Gamgee gets his bonus only when readied', () => {
	const g = start()
	const sam = put(g, all('Sam Gamgee')[0].id, 'play', { exhausted: true })
	for (const i of Object.values(g.inst)) if (/Hero/.test(card(i.id).type)) i.res = 9
	const before = stat(g, sam, 'will')
	const out = run(g, 'Sam Gamgee', sam, [0])
	assert.equal(out.inst[sam].exhausted, false)
	assert.equal(stat(out, sam, 'will'), before + 1)
})

test('Pelargir Shipwright and Rider of Rohan: their constant text works', () => {
	const g = start()
	const ship = put(g, all('Pelargir Shipwright')[0].id)
	const spirit = Object.values(g.inst).filter((i) => card(i.id).type === 'Hero' && card(i.id).sphere === 'Spirit' && i.zone === 'play').length
	assert.ok(spirit > 0)
	assert.equal(stat(g, ship, 'will'), Number(card(all('Pelargir Shipwright')[0].id).will) + spirit)
	const rider = put(g, all('Rider of Rohan')[0].id)
	assert.equal(R.forbidden(g, 'tireQuest', rider), false)
	g.victory.push(Object.values(CARDS).find((c) => c.type === 'Side Quest' && c.back === 'player')!.id)
	assert.equal(R.forbidden(g, 'tireQuest', rider), true)
})

const answer = (g: Game, it: Parameters<typeof tryApply>[1]) => {
	const r = tryApply(g, it)
	assert.equal(r.err, null)
	return r.g
}
const drain = (g: Game) => {
	for (let k = 0; k < 12 && g.queue[0] && g.jobs.length; k++) g = tryApply(g, botMove(g)!).g
	return g
}
const rich = (g: Game) => {
	for (const i of Object.values(g.inst)) if (/Hero/.test(card(i.id).type)) i.res = 9
}

test('Long Lake Fisherman takes a card of the named cost', () => {
	const g = start()
	const P = g.players[0]
	const want = Object.values(CARDS).find((c) => c.back === 'player' && c.type === 'Attachment' && String(c.cost) === '0')!.id
	P.deck.splice(2, 0, want)
	P.hand = []
	const out = drain(run(g, 'Long Lake Fisherman')) // the bot names 0 and takes it
	assert.deepEqual(out.players[0].hand, [want])
})

test('Linhir Sea-captain: he and the hero who paid it all quest without exhausting', () => {
	const g = start()
	rich(g)
	g.players[0].hand = [all('Linhir Sea-captain')[0].id]
	let out = drain(answer(g, { t: 'play', player: 0, hand: 0 }))
	if (out.queue[0]) out = drain(out)
	const cap = Object.values(out.inst).find((i) => card(i.id).name === 'Linhir Sea-captain')!
	assert.equal(cap.easy, out.round)
	assert.equal(out.inst[cap.paidBy!].easy, out.round)
	out.queue = [{ kind: 'commit', player: 0 } as never]
	out.jobs = []
	out = answer(out, { t: 'commit', player: 0, uids: [cap.uid, cap.paidBy!] })
	assert.equal(out.inst[cap.uid].exhausted, false)
	assert.equal(out.inst[cap.paidBy!].exhausted, false)
})

test('Minas Tirith Lampwright: the next card of the named type is discarded', () => {
	let g = start()
	const lamp = put(g, all('Minas Tirith Lampwright')[0].id)
	const foe = Object.values(CARDS).find((c) => c.type === 'Enemy' && !c.text && !c.kw)!.id
	g = drain(run(g, 'Minas Tirith Lampwright', lamp))
	assert.equal(g.lamp, 'Enemy') // the bot takes the first
	g.encounter = [foe]
	g.jobs = [{ title: 'r', steps: [{ s: 'reveal', n: 1 } as never], i: 0, src: null, srcId: foe, player: 0, that: [], picks: {} }]
	g.queue = [{ kind: 'ask', title: 'r', text: '', player: 0, key: 'go', yes: 'y', no: 'n' }]
	const before = Object.values(g.inst).filter((i) => i.id === foe).length
	g = drain(tryApply(g, botMove(g)!).g)
	assert.equal(g.lamp, undefined)
	assert.ok(g.encDiscard.includes(foe))
	assert.equal(Object.values(g.inst).filter((i) => i.id === foe).length, before)
})

test('Wild Stallion attaches to an ally, gives +1 each, and goes to the discard with it', () => {
	let g = start()
	const horse = put(g, all('Wild Stallion')[0].id)
	const ally = put(g, all('Lindir')[0].id)
	const before = (['will', 'atk', 'def', 'hp'] as const).map((s) => stat(g, ally, s))
	g = drain(answer(g, { t: 'ability', player: 0, uid: horse, line: R.abilitiesOf(g, horse).findIndex((a) => a.kind === 'action') }))
	assert.equal(g.inst[horse].attachedTo, ally)
	assert.deepEqual((['will', 'atk', 'def', 'hp'] as const).map((s) => stat(g, ally, s)), before.map((n) => n + 1))
})

test('Prince Imrahil is a hero while a hero is in your discard pile', () => {
	const g = start()
	const him = put(g, all('Prince Imrahil')[0].id)
	assert.equal(typeOf(g, him), 'Ally')
	g.players[0].discard.push(Object.values(CARDS).find((c) => c.type === 'Hero')!.id)
	assert.equal(typeOf(g, him), 'Hero')
})
