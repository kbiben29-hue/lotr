// The Elves of Lórien starter deck.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, STARTERS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { cantPlay, cantUse, cardAbilities, costOf, nameOf, newGame, payers, stat, tryApply } from './engine'
import type { Game, Inst } from './types'

const KEY = STARTERS.find((s) => /Elves of L/.test(s.name))!.key
const ids = DECKS[KEY].cards.map(([x]) => x)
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
const all = (g: Game) => Object.values(g.inst).filter((i) => i.zone !== 'quest')
const find = (g: Game, name: string) => all(g).find((i) => nameOf(g, i.uid) === name)!
const elfId = (name: string) => ids.find((x) => card(x).name === name)!
const elf = (g: Game, name: string, more: Partial<Inst> = {}) => put(g, elfId(name), 'play', more)
const foe = (g: Game, more: Partial<Inst> = {}) => put(g, Object.values(CARDS).find((c) => c.name === 'Hill Troll')!.id, 'staging', { ctl: null, owner: null, enc: true, ...more })
const use = (g: Game, uid: number) => move(g, { t: 'ability', player: 0, uid, line: cardAbilities(g, uid)[0].line })
const play = (g: Game, name: string, target?: number) => {
	g.players[0].hand.unshift(elfId(name))
	return move(g, { t: 'play', player: 0, hand: 0, target })
}
/** Answers whatever is asked: yes to responses, the first card offered otherwise. */
function settle(g: Game): Game {
	for (let k = 0; k < 20 && g.queue.length; k++) {
		const q = g.queue[0]
		if (q.kind === 'search') g = move(g, { t: 'search', picks: [0] })
		else if (q.kind === 'choose') g = move(g, { t: 'choose', uids: q.options.slice(0, q.max) })
		else if (q.kind === 'ask' && !q.window) g = move(g, { t: 'answer', yes: true, pick: 0 })
		else break
	}
	return g
}
const rich = (g: Game) => {
	for (const i of all(g)) if (card(i.id).type === 'Hero') i.res = 20
	return g
}

test('Host of Galadhrim replays the Silvan allies for free, and Celeborn boosts them', () => {
	let g = rich(table())
	elf(g, 'Galadhon Archer')
	elf(g, 'Mirkwood Runner')
	const troll = foe(g)
	g = settle(play(g, 'Host of Galadhrim'))
	const archer = find(g, 'Galadhon Archer')
	assert.ok(archer && find(g, 'Mirkwood Runner'))
	assert.equal(stat(g, archer.uid, 'will'), 1)
	assert.equal(g.inst[troll].damage, 1)
})

test('The Tree People: once a phase, a Silvan ally from the top 5', () => {
	let g = rich(table())
	elf(g, 'Mirkwood Runner')
	g.players[0].deck.unshift(elfId('Galadhon Archer'))
	g = settle(play(g, 'The Tree People'))
	assert.ok(find(g, 'Galadhon Archer'))
	assert.ok(g.players[0].hand.includes(elfId('Mirkwood Runner')))
	g.players[0].hand.unshift(elfId('The Tree People'))
	assert.match(cantPlay(g, 0, 0)!, /each phase/)
})

test('O Lórien!, Elrond’s purse, Orophin', () => {
	let g = rich(table())
	const host = elf(g, 'Elrond')
	const song = put(g, elfId('O Lórien!'), 'attached', { attachedTo: host })
	g.players[0].discard = [elfId('Galadhon Archer')]
	assert.ok(payers(g, 0, elfId('Orophin')).includes(host))
	const full = costOf(g, 0, elfId('Orophin')) as number
	g = use(g, song)
	assert.equal(costOf(g, 0, elfId('Orophin')), full - 1)
	g = settle(play(g, 'Orophin'))
	assert.ok(g.players[0].hand.includes(elfId('Galadhon Archer')))
	assert.equal(costOf(g, 0, elfId('Orophin')), full)
})

test('Haldir attacks an enemy he is not engaged with; Mirkwood Runner and the Bow count', () => {
	let g = table()
	g.phase = 'combat'
	g.players[0].engagedRound = 0
	const haldir = elf(g, 'Haldir of Lórien')
	const troll = foe(g)
	g = settle(use(g, haldir))
	assert.equal(g.inst[haldir].exhausted, true)
	assert.equal(g.inst[troll].damage, Math.max(0, stat(g, haldir, 'atk') - stat(g, troll, 'def')))

	g = table()
	g.phase = 'combat'
	g.players[0].engagedRound = g.round
	assert.match(cantUse(g, 0, elf(g, 'Haldir of Lórien'), 0) ?? cantUse(g, 0, find(g, 'Haldir of Lórien').uid, cardAbilities(g, find(g, 'Haldir of Lórien').uid)[0].line)!, /engaged/)
	const runner = elf(g, 'Mirkwood Runner')
	const t2 = foe(g, { zone: 'engaged', ctl: 0 })
	g.queue = [{ kind: 'attack', player: 0, options: [t2] } as Game['queue'][number]]
	g = move(g, { t: 'attack', enemy: t2, attackers: [runner] })
	assert.equal(g.inst[t2].damage, stat(g, runner, 'atk'))
})

test('Hands Upon the Bow with the Bow of the Galadhrim', () => {
	let g = rich(table())
	const archer = elf(g, 'Galadhon Archer')
	put(g, elfId('Bow of the Galadhrim'), 'attached', { attachedTo: archer })
	for (const h of all(g)) if (card(h.id).type === 'Hero') Object.assign(h, { icons: ['Tactics'], exhausted: true })
	const troll = foe(g)
	g = settle(play(g, 'Hands Upon the Bow'))
	// 2 printed, +2 from the bow (not engaged), +1 from the event
	assert.equal(g.inst[troll].damage, Math.max(0, 5 - stat(g, troll, 'def')))
})

test('Galadriel: new allies commit without exhausting', () => {
	let g = table()
	elf(g, 'Galadriel')
	const fresh = elf(g, 'Mirkwood Runner', { came: g.round })
	const old = elf(g, 'Galadhon Archer')
	g.phase = 'quest'
	g.queue = [{ kind: 'commit', player: 0 } as Game['queue'][number]]
	g = move(g, { t: 'commit', player: 0, uids: [fresh, old] })
	assert.equal(g.inst[fresh].exhausted, false)
	assert.equal(g.inst[old].exhausted, true)
})

test('Nenya, Vilya and Wingfoot', () => {
	let g = rich(table())
	const her = elf(g, 'Galadriel')
	const ring = put(g, elfId('Nenya'), 'attached', { attachedTo: her })
	const runner = elf(g, 'Mirkwood Runner')
	g.phase = 'quest'
	g = use(g, ring)
	g = move(g, { t: 'choose', uids: [runner] })
	assert.equal(stat(g, runner, 'will'), 1 + stat(g, her, 'will'))

	const lord = elf(g, 'Elrond')
	const vilya = put(g, elfId('Vilya'), 'attached', { attachedTo: lord })
	g.players[0].deck.unshift(elfId('Galadhon Archer'))
	g = settle(use(g, vilya))
	assert.ok(find(g, 'Galadhon Archer'))

})

test('Wingfoot readies its hero when the named card type is revealed', () => {
	let g = table()
	const ranger = find(g, 'Haldir of Lórien').uid
	put(g, elfId('Wingfoot'), 'attached', { attachedTo: ranger })
	g.phase = 'quest'
	g.encounter = [Object.values(CARDS).find((c) => c.name === 'Old Forest Road')!.id]
	g.queue = [{ kind: 'commit', player: 0 } as Game['queue'][number]]
	g = move(g, { t: 'commit', player: 0, uids: [ranger] })
	assert.equal(g.queue[0].kind, 'ask')
	g = yes(g)
	g = pick(g, 1)
	for (let k = 0; k < 10 && !find(g, 'Old Forest Road'); k++) g = move(g, botMove(g)!)
	assert.equal(g.inst[ranger].exhausted, false)
})
