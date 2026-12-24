// Damrod, Caldara, Imrahil, Faramir, Hirluin, Beregond.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, STARTERS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { cantUse, cardAbilities, newGame, payers, stat, tryApply } from './engine'
import type { Game, Inst } from './types'

const move = (g: Game, it: Parameters<typeof tryApply>[1]) => {
	const r = tryApply(g, it)
	assert.equal(r.err, null)
	return r.g
}
const all = Object.values(CARDS)
const find = (name: string, sphere: string, type = 'Hero') => all.find((c) => c.name === name && c.sphere === sphere && c.type === type)!.id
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
const settle = (g: Game) => {
	for (let k = 0; k < 20 && g.queue.length; k++) g = move(g, botMove(g)!)
	return g
}
const use = (g: Game, uid: number) => move(g, { t: 'ability', player: 0, uid, line: cardAbilities(g, uid)[0].line })
const enemy = () => all.find((c) => c.type === 'Enemy' && c.name === 'Dol Guldur Orcs')!.id

test('Faramir: +1 attack per trapped enemy, and sends one back to ready', () => {
	let g = table()
	const faramir = put(g, all.find((c) => c.name === 'Faramir' && /Trap/.test(c.text ?? ''))!.id, 'play', { exhausted: true })
	const orc = put(g, enemy(), 'engaged', { enc: true })
	const base = stat(g, faramir, 'atk')
	const trap = put(g, all.find((c) => /\bTrap\b/.test(c.traits ?? '') && c.type === 'Attachment')!.id, 'attached', { attachedTo: orc })
	assert.equal(stat(g, faramir, 'atk'), base + 1)
	delete g.inst[trap]
	g.phase = 'travel'
	g = settle(use(g, faramir))
	assert.equal(g.inst[orc].zone, 'staging')
	assert.equal(g.inst[faramir].exhausted, false)
})

test('Damrod draws when a waiting Trap catches an enemy', () => {
	let g = table()
	put(g, find('Damrod', 'Lore'))
	const trap = put(g, all.find((c) => c.name === 'Ranger Spikes')!.id, 'staging')
	const orc = put(g, enemy(), 'engaged', { enc: true })
	const hand = g.players[0].hand.length
	g = move(g, { t: 'manual', op: { op: 'toStaging', uid: orc } } as never)
	g = settle(g)
	assert.equal(g.inst[trap].attachedTo, orc)
	assert.equal(g.players[0].hand.length, hand + 1)
})

test('Caldara: an ally comes back for each other spirit hero', () => {
	let g = table()
	const caldara = put(g, find('Caldara', 'Spirit'))
	put(g, find('Éowyn', 'Spirit'))
	const ally = all.find((c) => c.type === 'Ally' && c.sphere === 'Spirit' && !c.unique)!.id
	g.players[0].discard = [ally, ally]
	g = settle(use(g, caldara))
	assert.equal(g.inst[caldara], undefined)
	assert.equal(Object.values(g.inst).filter((i) => i.id === ally && i.zone === 'play').length, 1)
})

test('Imrahil: the ally he finds goes back at the end of the phase', () => {
	let g = table()
	const him = put(g, all.find((c) => c.name === 'Prince Imrahil' && c.sphere === 'Tactics')!.id, 'play', { res: 1 })
	const ally = all.find((c) => c.type === 'Ally' && /Gondor/.test(c.traits ?? '') && !c.unique)!.id
	g.players[0].deck = [ally, ...g.players[0].deck]
	g.phase = 'combat'
	g = settle(use(g, him))
	assert.ok(Object.values(g.inst).some((i) => i.id === ally && i.zone === 'play'))
	assert.equal(g.delayed?.at(-1)?.at, 'phase')
})

test('Hirluin pays for Outlands allies of another sphere', () => {
	const g = table()
	const him = put(g, find('Hirluin the Fair', 'Leadership'))
	const ally = all.find((c) => c.type === 'Ally' && /Outlands/.test(c.traits ?? '') && c.sphere !== 'Leadership')!
	assert.ok(payers(g, 0, ally.id).includes(him), card(ally.id).name)
})

test('Beregond: an attack that does him no damage lowers threat', () => {
	let g = table()
	for (const i of Object.values(g.inst)) if (card(i.id).type === 'Hero') delete g.inst[i.uid]
	const him = put(g, find('Beregond', 'Spirit'))
	put(g, enemy(), 'engaged', { enc: true })
	g.encounter = []
	for (let k = 0; k < 40 && g.queue[0]?.kind !== 'defend'; k++) g = move(g, botMove(g)!)
	g = move(g, { t: 'defend', uid: him })
	g = move(g, { t: 'answer', yes: true })
	assert.equal(g.inst[him].damage, 0)
	assert.ok(g.log.some((l) => /threat drops by 1 .*Beregond/.test(l)))
})

test('Caldara is not offered with nothing to bring back', () => {
	const g = table()
	const caldara = put(g, find('Caldara', 'Spirit'))
	assert.match(cantUse(g, 0, caldara, cardAbilities(g, caldara)[0].line) ?? '', /No \[spirit\] ally/)
})
