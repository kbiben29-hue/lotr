// The Dwarves of Durin starter deck.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, STARTERS, card, starterDeck } from '../data/data'
import { copyLimit } from '../data/builder'
import { icons } from './rules'
import { botMove } from './bot'
import { cantPlay, cantUse, cardAbilities, nameOf, newGame, payers, runJobs, stat, tryApply } from './engine'
import type { Game, Inst, Job, Step } from './types'

const KEY = STARTERS.find((s) => /Dwarves of Durin/.test(s.name))!.key
const ids = DECKS[KEY].cards.map(([x]) => x)
/** This deck's printing of a card, or any. */
const dwarf = (name: string, type: string) => ids.find((x) => card(x).name === name && card(x).type === type) ?? Object.values(CARDS).find((c) => c.name === name && c.type === type && c.back === 'player')!.id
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
const heroes = (g: Game) => Object.values(g.inst).filter((i) => i.zone === 'play' && card(i.id).type === 'Hero')
const inPlay = (g: Game, name: string) => Object.values(g.inst).find((i) => i.zone !== 'quest' && nameOf(g, i.uid) === name)
const use = (g: Game, uid: number) => move(g, { t: 'ability', player: 0, uid, line: cardAbilities(g, uid)[0].line })
const names = (l: string[]) => l.map((x) => card(x).name)
const run = (g: Game, steps: Step[], more: Partial<Job> = {}) => {
	g.jobs = [{ title: 'x', steps, i: 0, src: null, player: 0, that: [], picks: {}, ...more }]
	runJobs(g)
	return g
}
const top = (g: Game, ...l: [string, string][]) => g.players[0].deck.unshift(...l.map(([a, b]) => dwarf(a, b)))

test('discarded from your deck: Miner comes into play, Cache pays, Pipe puts one back', () => {
	let g = table()
	const host = heroes(g)[0]
	const pipe = put(g, dwarf('Dwarf Pipe', 'Attachment'), 'attached', { attachedTo: host.uid })
	top(g, ['Ered Luin Miner', 'Ally'], ['Hidden Cache', 'Event'])
	run(g, [{ s: 'discardTop', who: 'you', n: 2 }])
	g = yes(g) // Miner
	g = yes(g) // Cache
	if (g.queue[0]?.kind === 'choose') g = move(g, { t: 'choose', uids: [host.uid] })
	g = take(g, 0) // the Pipe
	assert.ok(inPlay(g, 'Ered Luin Miner'))
	assert.equal(g.inst[pipe].exhausted, true)
})

test('Dori takes a hero’s damage, even a killing blow', () => {
	let g = table()
	const dori = put(g, dwarf('Dori', 'Ally'))
	const h = heroes(g)[0].uid
	const hp = stat(g, h, 'hp')
	run(g, [{ s: 'damage', to: { r: 'named', name: nameOf(g, h) }, n: hp }])
	assert.ok(g.inst[h])
	g = yes(g)
	assert.equal(g.inst[h].damage, 0)
	assert.equal(g.inst[dori]?.damage ?? hp, hp)
})

test('King Under the Mountain: one to hand, the other discarded', () => {
	let g = table()
	const k = put(g, dwarf('King Under the Mountain', 'Attachment'), 'attached', { attachedTo: heroes(g)[0].uid })
	top(g, ['Fili', 'Ally'], ['Kili', 'Ally'])
	g = use(g, k)
	g = take(g, 1)
	assert.deepEqual(names(g.players[0].hand), ['Kili'])
	assert.deepEqual(names(g.players[0].discard), ['Fili'])
})

test('Narvi’s Belt gives an icon; Magic Ring is 1 to a deck', () => {
	let g = table()
	const h = heroes(g)[0].uid
	const b = put(g, dwarf(Object.values(CARDS).find((c) => /^Narvi.s Belt$/.test(c.name))!.name, 'Attachment'), 'attached', { attachedTo: h })
	const spirit = Object.values(CARDS).find((c) => c.sphere === 'Spirit' && c.type === 'Ally')!.id
	g.inst[h].icons = []
	g = use(g, b)
	g = pick(g, 3)
	assert.ok(payers(g, 0, spirit).includes(h))
	assert.equal(copyLimit(card(dwarf('Magic Ring', 'Attachment'))), 1)
})

test('Bombur quiets a location; Longbeard Elder looks ahead', () => {
	let g = table()
	const where = Object.values(CARDS).find((c) => c.type === 'Location' && Number(c.threat) > 1 && !/immune/i.test(`${c.text} ${c.kw}`) && !c.traits?.includes('Underground'))!.id
	const l = put(g, where, 'staging', { ctl: null, owner: null, enc: true })
	const before = stat(g, l, 'threat')
	g = use(g, put(g, dwarf('Bombur', 'Ally')))
	if (g.queue[0]?.kind === 'choose') g = move(g, { t: 'choose', uids: [l] })
	assert.equal(stat(g, l, 'threat'), before - 1)
	const e = put(g, dwarf('Longbeard Elder', 'Ally'))
	g.encounter.unshift(where)
	const progress = () => Object.values(g.inst).reduce((t, i) => t + i.progress, 0)
	const was = progress()
	run(g, [{ s: 'elder' }], { src: e })
	assert.equal(progress(), was + 1)
})

test('Prospector shuffles a card back; Fili fetches Kili', () => {
	let g = table()
	g.players[0].discard = [dwarf('Fili', 'Ally')]
	run(g, [{ s: 'shuffleBack' }])
	g = take(g, 0)
	assert.equal(g.players[0].discard.length, 0)
	top(g, ['Kili', 'Ally'])
	run(g, [{ s: 'fetchPlay', name: 'Kili' }])
	assert.ok(inPlay(g, 'Kili'))
})

test('Zigil Miner: a resource for each card of the named cost', () => {
	let g = table()
	const z = put(g, dwarf('Zigil Miner', 'Ally'))
	top(g, ['Fili', 'Ally'], ['Kili', 'Ally'])
	g = use(g, z)
	const res = () => heroes(g).reduce((t, i) => t + i.res, 0)
	const was = res()
	g = pick(g, 3)
	if (g.queue[0]?.kind === 'choose') g = move(g, { t: 'choose', uids: [heroes(g)[0].uid] })
	assert.equal(res(), was + 2)
	assert.equal(g.inst[z].exhausted, true)
})

test('A Very Good Tale puts discarded allies into play, up to the cost exhausted', () => {
	let g = table()
	const paid = [put(g, dwarf('Fili', 'Ally')), put(g, dwarf('Kili', 'Ally'))]
	g.players[0].deck = ['Erebor Guard', 'Bombur', 'Longbeard Elder', 'Zigil Miner', 'Dori'].map((x) => dwarf(x, 'Ally'))
	run(g, [{ s: 'tale' }], { that: paid })
	const first = g.queue[0]
	assert.equal(first.kind, 'search')
	if (first.kind !== 'search') return
	g = take(g, first.cards.findIndex((x) => card(x).name === 'Bombur'))
	const second = g.queue[0]
	assert.equal(second.kind, 'search')
	if (second.kind !== 'search') return
	assert.ok(second.cards.every((x) => Number(card(x).cost) <= 3))
	g = take(g, 0)
	assert.equal(g.players[0].discard.length, 3)
	assert.ok(inPlay(g, 'Bombur'))
})

test('Erebor Guard: 2 cards off the deck for 2 less; Hidden Cache is played for its Action', () => {
	let g = table()
	g.players[0].hand = [dwarf('Erebor Guard', 'Ally')]
	for (const h of heroes(g)) h.res = 0
	const payer = heroes(g)[0]
	payer.icons = ['Spirit']
	payer.res = 2
	assert.equal(cantPlay(g, 0, 0), null)
	const deck = g.players[0].deck.length
	g = move(g, { t: 'play', player: 0, hand: 0 })
	g = pick(g, 0)
	const guard = inPlay(g, 'Erebor Guard')!
	assert.equal(g.players[0].deck.length, deck - 2)
	assert.equal(g.inst[payer.uid].res, 0)
	assert.ok(cantUse(g, 0, guard.uid, cardAbilities(g, guard.uid)[0].line))
	g.players[0].hand = [dwarf('Hidden Cache', 'Event')]
	g.inst[payer.uid].res = 1
	for (const h of heroes(g)) h.res = 1
	g = move(g, { t: 'play', player: 0, hand: 0 })
	assert.equal(g.players[0].hand.length, 1)
})

test('5 Dwarves: Óin is stronger and readies for combat, Thorin collects 2; Bombur counts as two', () => {
	let g = table()
	const printing = (name: string, re: RegExp) => Object.values(CARDS).find((c) => c.name === name && c.type === 'Hero' && re.test(c.text ?? ''))!.id
	const oin = put(g, printing('Óin', /readies/))
	const thorin = put(g, printing('Thorin Oakenshield', /collect resources/))
	const bombur = put(g, printing('Bombur', /^X is/))
	for (const i of heroes(g)) if (![oin, thorin, bombur].includes(i.uid)) delete g.inst[i.uid]
	// Óin, Thorin and Bombur (two) are 4 Dwarves
	assert.equal(stat(g, oin, 'atk'), 1)
	assert.equal(stat(g, bombur, 'hp'), 4)
	const ally = put(g, dwarf('Longbeard Orc Slayer', 'Ally'))
	assert.equal(stat(g, oin, 'atk'), 2)
	assert.equal(stat(g, bombur, 'hp'), 5)
	assert.ok(icons(g, oin).includes('Tactics'))
	for (let k = 0; k < 8; k++) put(g, g.inst[ally].id)
	assert.equal(stat(g, bombur, 'hp'), 13)
	// on to the next round's planning
	g.inst[oin].exhausted = true
	const res = g.inst[thorin].res
	for (let k = 0; k < 80 && !(g.round > 1 && g.phase === 'planning'); k++) {
		g = move(g, botMove(g)!)
	}
	assert.ok(g.log.includes('Óin is readied.'))
	assert.equal(g.inst[thorin].res, res + 2)
})
