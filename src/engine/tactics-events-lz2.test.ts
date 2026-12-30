// Raise the Shire, Last Stand, Sterner than Steel, To the Eyrie, Proud Hunters, Valour of the North, Swift and Strong.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, starterDeck } from '../data/data'
import { botMove } from './bot'
import { cantPlay, newGame, runJobs, stat, tryApply } from './engine'
import type { Game, Inst, Job } from './types'

const find = (name: string, type: string, sphere?: string) => Object.values(CARDS).find((c) => c.name.replace('’', "'") === name && c.type === type && !/^ALeP/.test(c.pack) && (!sphere || c.sphere === sphere))!.id
function start(): Game {
	let g = newGame({ seed: 7, scenario: 'Q01.1', mode: 'normal', players: [{ name: 'P1', deck: starterDeck('coreLeadership') }] })
	while (g.queue[0]?.kind === 'mulligan' || g.phase === 'setup') g = tryApply(g, botMove(g)!).g
	g.queue = []
	g.jobs = []
	for (const i of Object.values(g.inst)) if (i.zone === 'play' || (i.enc && (i.zone === 'engaged' || i.zone === 'staging'))) i.zone = 'discard' as Inst['zone']
	g.players[0].discard = []
	return g
}
function put(g: Game, cid: string, zone: Inst['zone'] = 'play', more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id: cid, side: 'A', zone, ctl: 0, owner: 0, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: CARDS[cid].back !== 'player', ...more } as Inst
	return uid
}
const hero = (g: Game, name = 'Legolas', more: Partial<Inst> = {}) => put(g, find(name, 'Hero'), 'play', { res: 5, ...more })
const troll = (g: Game, more: Partial<Inst> = {}) => put(g, find('Hill Troll', 'Enemy'), 'engaged', more)
/** Answers the offer with this event, then every choice with the bot. */
function take(g: Game, name: string): Game {
	while (g.queue[0]?.kind === 'ask') g = tryApply(g, { t: 'answer', player: 0, yes: false } as never).g
	const q = g.queue[0]
	assert.equal(q?.kind, 'offer', `${name} is offered`)
	const r = tryApply(g, { t: 'offer', player: 0, id: find(name, 'Event') } as never)
	assert.equal(r.err, null)
	let out = r.g
	for (let k = 0; k < 10 && (out.queue[0]?.kind === 'choose' || out.queue[0]?.kind === 'search'); k++) out = tryApply(out, botMove(out)!).g
	return out
}
const hand = (g: Game, name: string) => (g.players[0].hand = [find(name, 'Event')])
/** A player attack on the enemy, as far as the first prompt. */
function attack(g: Game, who: number[], enemy: number) {
	g.phase = 'combat'
	g.jobs = [{ title: 'attack', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, sys: { k: 'playerHit', enemy, player: 0, attackers: who } } as Job]
	runJobs(g)
}

test('responses are only taken from the offer', () => {
	const g = start()
	hero(g)
	g.phase = 'planning'
	hand(g, 'Raise the Shire')
	assert.match(cantPlay(g, 0, 0)!, /offered/)
})

test('Proud Hunters: needs a Noble and a Ranger; the hero gets the enemy’s threat', () => {
	for (const ranger of [false, true]) {
		const g = start()
		const h = hero(g, 'Aragorn')
		if (ranger) put(g, find('Faramir', 'Ally'))
		const e = troll(g, { damage: 30 - 1 })
		g.inst[e].damage = stat(g, e, 'hp') - 1
		const threat = stat(g, e, 'threat')
		g.inst[h].mods.push({ stat: 'atk', n: 20, until: 'phase' })
		hand(g, 'Proud Hunters')
		attack(g, [h], e)
		if (!ranger) assert.notEqual(g.queue[0]?.kind, 'offer')
		else assert.equal(take(g, 'Proud Hunters').inst[h].res, 5 + threat)
	}
})

test('Swift and Strong: a Weapon exhausts; the hero readies with +2 for the next attack only', () => {
	const g = start()
	const h = hero(g, 'Legolas', { exhausted: true })
	const w = put(g, find('Blade of Gondolin', 'Attachment'), 'attached', { attachedTo: h })
	const e = troll(g)
	g.inst[e].damage = stat(g, e, 'hp') - 1
	g.inst[h].mods.push({ stat: 'atk', n: 20, until: 'attack' })
	const base = stat(g, h, 'atk') - 20
	hand(g, 'Swift and Strong')
	attack(g, [h], e)
	const out = take(g, 'Swift and Strong')
	assert.equal(out.inst[w].exhausted, true)
	assert.equal(out.inst[h].exhausted, false)
	assert.equal(stat(out, h, 'atk'), base + 2)
	attack(out, [h], troll(out))
	assert.equal(stat(out, h, 'atk'), base)
})

test('Last Stand: a defending Warrior’s attack is dealt to the attacker', () => {
	const g = start()
	hero(g)
	const a = put(g, find('Veteran Axehand', 'Ally'))
	g.inst[a].damage = stat(g, a, 'hp') - 1
	const e = troll(g)
	hand(g, 'Last Stand')
	g.phase = 'combat'
	g.jobs = [{ title: 'attack', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, sys: { k: 'attackDamage', enemy: e, player: 0, defender: a } } as Job]
	runJobs(g)
	const out = take(g, 'Last Stand')
	assert.equal(out.inst[e].damage, CARDS[find('Veteran Axehand', 'Ally')].atk)
})

test('To the Eyrie: an Eagle exhausts to bring the destroyed ally back', () => {
	const g = start()
	hero(g)
	const eagle = put(g, find('Winged Guardian', 'Ally'))
	const a = put(g, find('Veteran Axehand', 'Ally'))
	g.inst[a].damage = stat(g, a, 'hp') - 1
	const e = troll(g)
	hand(g, 'To the Eyrie')
	g.players[0].hand.length = 1
	g.phase = 'combat'
	g.jobs = [{ title: 'attack', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, sys: { k: 'attackDamage', enemy: e, player: 0, defender: a } } as Job]
	runJobs(g)
	const out = take(g, 'To the Eyrie')
	assert.equal(out.inst[eagle].exhausted, true)
	assert.ok(out.players[0].hand.includes(find('Veteran Axehand', 'Ally')))
})

test('Valour of the North: +3/+3 against an enemy with an attachment', () => {
	const g = start()
	const h = hero(g)
	const e = troll(g)
	put(g, find('Forest Snare', 'Attachment'), 'attached', { attachedTo: e })
	hand(g, 'Valour of the North')
	g.phase = 'combat'
	g.queue = [{ kind: 'attack', player: 0, options: [e] }]
	const r = tryApply(g, { t: 'attack', player: 0, enemy: e, attackers: [h] } as never)
	assert.equal(r.err, null)
	assert.equal(r.g.queue[0]?.kind, 'offer')
	const before = r.g.inst[e].damage
	const out = take(r.g, 'Valour of the North')
	assert.ok(out.inst[e].damage >= before)
	assert.ok(out.log.some((l) => JSON.stringify(l).includes('attack Hill Troll: ' + (stat(g, h, 'atk') + 3))))
})

test('Raise the Shire: a Hobbit ally from the deck, back at the end of the round', () => {
	const g = start()
	hero(g, 'Sam Gamgee')
	hero(g)
	const bill = find('Bill the Pony', 'Ally')
	g.players[0].deck.unshift(bill)
	const e = troll(g)
	hand(g, 'Raise the Shire')
	g.phase = 'encounter'
	g.jobs = [{ title: 'engage', steps: [{ s: 'engage', to: { r: 'that' }, who: 'you' }], i: 0, src: null, player: 0, that: [e], picks: {} } as Job]
	g.inst[e].zone = 'staging'
	g.inst[e].ctl = null as never
	runJobs(g)
	const out = take(g, 'Raise the Shire')
	assert.ok(Object.values(out.inst).some((i) => i.id === bill && i.zone === 'play'))
	assert.equal(out.delayed?.length, 1)
})

test('Sterner than Steel: a Weapon on the defender cancels the shadow', () => {
	const g = start()
	const h = hero(g)
	const w = put(g, find('Blade of Gondolin', 'Attachment'), 'attached', { attachedTo: h })
	const e = troll(g, { shadows: [find('Dol Guldur Orcs', 'Enemy')] })
	g.inst[h].mods.push({ stat: 'def', n: 20, until: 'phase' })
	hand(g, 'Sterner than Steel')
	g.phase = 'combat'
	g.queue = [{ kind: 'defend', player: 0, enemy: e, options: [h] }]
	const r = tryApply(g, { t: 'defend', player: 0, uid: h } as never)
	assert.equal(r.err, null)
	assert.equal(take(r.g, 'Sterner than Steel').inst[w].exhausted, true)
})
