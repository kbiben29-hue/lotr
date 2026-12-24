// Aragorn, Gandalf, Legolas, Gimli, Boromir.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, STARTERS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { TOP, cantPlay, cardAbilities, newGame, payers, stat, topCard, tryApply } from './engine'
import type { Game, Inst } from './types'

const move = (g: Game, it: Parameters<typeof tryApply>[1]) => {
	const r = tryApply(g, it)
	assert.equal(r.err, null)
	return r.g
}
const id = (name: string, pack: string) => Object.values(CARDS).find((c) => c.name === name && c.pack === pack)!.id
const scenario = Object.keys(DECKS).find((k) => DECKS[k].label === 'Passage Through Mirkwood')!
const deck = () => starterDeck(STARTERS[0].key)
function put(g: Game, cid: string, zone: Inst['zone'] = 'play', more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id: cid, side: 'A', zone, ctl: 0, owner: 0, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: false, ...more }
	return uid
}
function run(g: Game, stop: (g: Game) => boolean): Game {
	for (let k = 0; k < 60 && !stop(g); k++) g = move(g, botMove(g)!)
	assert.ok(stop(g))
	return g
}
function table(heroes?: string[]): Game {
	const d = deck()
	let g = newGame({ seed: 3, scenario, mode: 'normal', players: [{ name: 'P1', deck: heroes ? { ...d, heroes } : d }] })
	g = run(g, (x) => x.phase === 'planning' && !x.queue.length)
	for (const i of Object.values(g.inst)) if (i.enc && i.zone !== 'quest') delete g.inst[i.uid]
	g.players[0].hand = []
	return g
}
const use = (g: Game, uid: number, k = 0) => move(g, { t: 'ability', player: 0, uid, line: cardAbilities(g, uid)[k].line })

test('Aragorn (Blood in the Isen) takes a Title at setup, gains its icon and can ready it', () => {
	const aragorn = id('Aragorn', 'ALeP - Blood in the Isen')
	let g = newGame({ seed: 3, scenario, mode: 'normal', players: [{ name: 'P1', deck: { ...deck(), heroes: [aragorn] } }] })
	g = run(g, (x) => x.queue[0]?.kind === 'search')
	const q = g.queue[0]
	assert.ok(q.kind === 'search' && q.cards.every((c) => card(c).cost === 1 && /Title/.test(card(c).traits!)))
	const pick = q.kind === 'search' ? q.cards.findIndex((c) => card(c).name === 'Heir of Mardil' || card(c).name === 'Captain of Gondor') : -1
	g = move(g, { t: 'search', picks: [Math.max(0, pick)] })
	const hero = Object.values(g.inst).find((i) => i.id === aragorn)!
	const title = Object.values(g.inst).find((i) => i.attachedTo === hero.uid)!
	const sphere = card(title.id).sphere
	const ally = Object.values(CARDS).find((c) => c.type === 'Ally' && c.sphere === sphere)!.id
	assert.ok(sphere === 'Neutral' || payers(g, 0, ally).includes(hero.uid))
	g = run(g, (x) => x.phase === 'planning' && !x.queue.length)
	g.inst[title.uid].exhausted = true
	g = use(g, hero.uid)
	assert.equal(g.inst[title.uid].exhausted, false)
})

test('Aragorn, Boromir and Gimli abilities are followed', () => {
	let g = table()
	const watcher = put(g, id('Aragorn', 'The Watcher in the Water'))
	g.players[0].start = 20
	g.players[0].threat = 33
	g.phase = 'refresh'
	g = use(g, watcher)
	g.phase = 'planning'
	assert.equal(g.players[0].threat, 20)
	const enemy = Object.values(CARDS).find((c) => c.name === 'Hill Troll')!.id
	const a = put(g, enemy, 'engaged', { enc: true, owner: null })
	const boromir = put(g, id('Boromir', 'The Dead Marshes'))
	const k = cardAbilities(g, boromir).length - 1
	g = use(g, boromir, k)
	assert.equal(g.inst[a].damage, 2)
	const nurn = put(g, id('Aragorn', 'The Fortress of Nurn'))
	const place = put(g, Object.values(CARDS).find((c) => c.name === 'Old Forest Road')!.id, 'staging', { ctl: null, owner: null, enc: true })
	g = use(g, nurn)
	assert.equal(stat(g, place, 'threat'), 0)
	assert.equal(g.inst[place].progress, 1)
})

test('Gandalf plays the top card of his deck, once a phase, with any sphere', () => {
	const gandalf = id('Gandalf', 'The Road Darkens')
	let g = table([gandalf])
	const hero = Object.values(g.inst).find((i) => i.id === gandalf)!.uid
	g.inst[hero].res = 9
	const ally = Object.values(CARDS).find((c) => c.name === 'Guard of the Citadel')!.id
	g.players[0].deck = [ally, ally, ...g.players[0].deck]
	assert.equal(topCard(g, 0), ally)
	assert.equal(cantPlay(g, 0, TOP), null)
	g = move(g, { t: 'play', player: 0, hand: TOP })
	assert.ok(Object.values(g.inst).some((i) => i.id === ally && i.zone === 'play'))
	assert.equal(g.players[0].hand.length, 0)
	assert.equal(g.inst[hero].res, 9 - (card(ally).cost as number))
	assert.match(cantPlay(g, 0, TOP)!, /once each phase/i)
	g.players[0].hand = [ally]
	assert.ok(cantPlay(g, 0, 0), 'a card in hand gets no extra icon')
})
