// Close Call, Gondorian Discipline, Hail of Stones, Heavy Stroke, Goblin-cleaver, The Eagles Are Coming!,
// Flight of the Eagles, Gwaihir's Debt, Knife-work, Battle-Fury, Charge into Battle, Hour of Wrath, Bilbo's Plan.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, starterDeck } from '../data/data'
import { botMove } from './bot'
import { cantPlay, newGame, runJobs, stat, tryApply } from './engine'
import type { Game, Inst, Prompt } from './types'

const find = (name: string, type: string, sphere?: string) => Object.values(CARDS).find((c) => c.name === name && c.type === type && !/^ALeP/.test(c.pack) && (!sphere || c.sphere === sphere))!.id
const event = (name: string) => find(name, 'Event')
function start(): Game {
	let g = newGame({ seed: 7, scenario: 'Q01.1', mode: 'normal', players: [{ name: 'P1', deck: starterDeck('coreLeadership') }] })
	while (g.queue[0]?.kind === 'mulligan' || g.phase === 'setup') g = tryApply(g, botMove(g)!).g
	g.queue = []
	g.jobs = []
	for (const i of Object.values(g.inst)) if (i.enc && (i.zone === 'engaged' || i.zone === 'staging')) i.zone = 'discard' as Inst['zone']
	return g
}
function put(g: Game, cid: string, zone: Inst['zone'] = 'play', more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id: cid, side: 'A', zone, ctl: 0, owner: 0, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: CARDS[cid].back !== 'player', ...more } as Inst
	return uid
}
const hero = (g: Game, name = 'Legolas') => put(g, find(name, 'Hero', name === 'Boromir' ? undefined : 'Tactics'), 'play', { res: 5 })
const troll = (g: Game, zone: Inst['zone'] = 'engaged') => put(g, find('Hill Troll', 'Enemy'), zone, zone === 'engaged' ? {} : { ctl: null as never })
const top = (g: Game) => g.queue[0] as Extract<Prompt, { kind: 'choose' }>
const pick = (g: Game, uids: number[], at?: number) => {
	const r = tryApply(g, { t: 'choose', uids, at })
	assert.equal(r.err, null)
	return r.g
}
/** Plays an event from hand. */
function play(g: Game, name: string): Game {
	g.players[0].hand = [event(name)]
	assert.equal(cantPlay(g, 0, 0), null)
	const r = tryApply(g, { t: 'play', player: 0, hand: 0 })
	assert.equal(r.err, null)
	return r.g
}
/** Damage on a card, then the offer of `name` answered (null = passed). */
function hit(g: Game, uid: number, n: number, name: string | null): Game {
	g.jobs.push({ title: 't', steps: [{ s: 'damage', to: { r: 'self' }, n }], i: 0, src: uid, player: 0, that: [], picks: {} })
	runJobs(g)
	assert.equal(g.queue[0]?.kind, 'offer')
	const r = tryApply(g, { t: 'offer', id: name && event(name) })
	assert.equal(r.err, null)
	return r.g
}

test('Close Call: tap how much to cancel, threat rises by the same; a lethal hit waits for it', () => {
	let g = start()
	const h = hero(g, 'Gimli')
	g.players[0].hand = [event('Close Call')]
	const hp = stat(g, h, 'hp')
	const threat = g.players[0].threat
	g = hit(g, h, hp, 'Close Call')
	assert.equal(top(g).options.length, hp)
	g = pick(g, [h], 1)
	assert.equal(g.inst[h].damage, 1)
	assert.equal(g.players[0].threat, threat + hp - 1)
})

test('Gondorian Discipline cancels 2; passing lets a hero die', () => {
	let g = start()
	const h = hero(g, 'Boromir')
	g.players[0].hand = [event('Gondorian Discipline')]
	g = hit(g, h, 3, 'Gondorian Discipline')
	assert.equal(g.inst[h].damage, 1)
	g.players[0].hand = [event('Gondorian Discipline')]
	g = hit(g, h, 20, null)
	assert.ok(!g.inst[h] || g.inst[h].zone !== 'play')
})

test('Hail of Stones: exhaust characters, then tap the enemy', () => {
	let g = start()
	const a = hero(g)
	const b = hero(g, 'Gimli')
	const foe = troll(g, 'staging')
	g = play(g, 'Hail of Stones')
	g = pick(g, [a, b])
	assert.equal(g.inst[foe].damage, 2)
	assert.ok(g.inst[a].exhausted && g.inst[b].exhausted)
})

test('Heavy Stroke doubles the damage a Dwarf deals', () => {
	let g = start()
	const h = hero(g, 'Gimli')
	const foe = troll(g)
	g.players[0].hand = [event('Heavy Stroke')]
	g.inst[h].mods.push({ stat: 'atk', n: stat(g, foe, 'def') + 2 - stat(g, h, 'atk'), until: 'phase' })
	g.phase = 'combat'
	g.queue = [{ kind: 'attack', player: 0, options: [foe] }]
	g = tryApply(g, { t: 'attack', enemy: foe, attackers: [h] }).g
	assert.equal(g.queue[0]?.kind, 'offer')
	g = tryApply(g, { t: 'offer', id: event('Heavy Stroke') }).g
	assert.equal(g.inst[foe].damage, 4)
})

test('Goblin-cleaver: tap the Weapon, then the enemy', () => {
	let g = start()
	const h = hero(g)
	const axe = put(g, find('Dwarrowdelf Axe', 'Attachment'), 'attached', { attachedTo: h })
	const foe = troll(g)
	g.phase = 'combat'
	g = play(g, 'Goblin-cleaver')
	if (g.queue[0]?.kind === 'choose') g = pick(g, [top(g).options[0]])
	assert.ok(g.inst[axe].exhausted)
	assert.equal(g.inst[foe].damage, 2)
})

test('The Eagles Are Coming! takes every Eagle in the top 5', () => {
	let g = start()
	const eagle = find('Winged Guardian', 'Ally')
	g.players[0].deck = [eagle, eagle, ...g.players[0].deck]
	g = play(g, 'The Eagles Are Coming!')
	assert.equal(g.queue[0]?.kind, 'search')
	g = tryApply(g, { t: 'search', picks: [0, 1] }).g
	assert.equal(g.players[0].hand.filter((id) => id === eagle).length, 2)
})

test('Flight of the Eagles trades an Eagle ally for a set-aside one in the encounter deck', () => {
	let g = start()
	const eagle = put(g, find('Winged Guardian', 'Ally'))
	const before = g.encounter.length
	g = play(g, 'Flight of the Eagles')
	assert.ok(!g.inst[eagle])
	assert.equal(g.encounter.length, before + 1)
	assert.ok(!g.players[0].discard.includes(event('Flight of the Eagles')))
})

test("Gwaihir's Debt puts an Eagle into play until the end of the round", () => {
	let g = start()
	put(g, find('Gandalf', 'Ally'))
	put(g, find('Gwaihir', 'Ally'))
	hero(g, 'Gimli')
	const eagle = find('Vassal of the Windlord', 'Ally')
	g.players[0].deck = [eagle, ...g.players[0].deck]
	g = play(g, "Gwaihir's Debt")
	g = tryApply(g, { t: 'search', picks: [0] }).g
	assert.ok(Object.values(g.inst).some((i) => i.id === eagle && i.zone === 'play'))
	assert.equal(g.delayed?.filter((d) => d.at === 'refresh').length, 1)
})

test('Knife-work lowers defense, costs 2 Lore resources and draws on a kill', () => {
	let g = start()
	const h = hero(g)
	const lore = put(g, find('Denethor', 'Hero', 'Lore'), 'play', { res: 2 })
	const foe = troll(g)
	const def = stat(g, foe, 'def')
	g = play(g, 'Knife-work')
	assert.ok(top(g).options.includes(lore))
	g = pick(g, [lore])
	assert.equal(g.inst[lore].res, 0)
	assert.equal(stat(g, foe, 'def'), def - 1)
	g.inst[foe].damage = stat(g, foe, 'hp') - 1
	g.inst[h].mods.push({ stat: 'atk', n: 20, until: 'phase' })
	const hand = g.players[0].hand.length
	g.phase = 'combat'
	g.players[0].knife = `${g.round}:combat`
	g.queue = [{ kind: 'attack', player: 0, options: [foe] }]
	g = tryApply(g, { t: 'attack', enemy: foe, attackers: [h] }).g
	while (g.queue[0]?.kind === 'ask') g = tryApply(g, { t: 'answer', yes: false }).g
	assert.equal(g.players[0].hand.length, hand + 1)
})

const loose = (g: Game, name: string, type: string, more: Partial<Inst> = {}) => put(g, find(name, type), 'staging', { ctl: null as never, ...more })
const names = (g: Game) => g.queue.map((q) => q.kind)

test('Battle-Fury: only before staging; a hero attacks, then 1 Spirit commits them', () => {
	let g = start()
	const h = hero(g)
	const spirit = put(g, find('Éowyn', 'Hero', 'Spirit'), 'play', { res: 1 })
	const foe = troll(g)
	g.players[0].hand = [event('Battle-Fury')]
	g.phase = 'staging'
	assert.ok(cantPlay(g, 0, 0))
	g.phase = 'quest'
	g.jobs = [{ title: '', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, sys: { k: 'askCommit' } }]
	runJobs(g)
	assert.equal(g.queue[0]?.kind, 'offer')
	g = tryApply(g, { t: 'offer', id: event('Battle-Fury') }).g
	for (let k = 0; k < 6 && g.queue[0]?.kind === 'choose'; k++) g = pick(g, [top(g).options.includes(h) ? h : top(g).options.includes(foe) ? foe : top(g).options[0]])
	assert.ok(g.inst[h].exhausted && g.inst[h].committed)
	assert.equal(g.inst[spirit].res, 0)
	assert.deepEqual(names(g), ['commit'])
})

test('Charge into Battle: attacks each non-unique enemy in the staging area, which then stays there', () => {
	let g = start()
	const a = hero(g)
	const b = hero(g, 'Gimli')
	const one = troll(g, 'staging')
	const two = troll(g, 'staging')
	g.phase = 'staging'
	g = play(g, 'Charge into Battle')
	const attack = () => g.queue[0] as Extract<Prompt, { kind: 'attack' }>
	assert.deepEqual(attack().options, [one, two])
	g = tryApply(g, { t: 'attack', enemy: one, attackers: [a] }).g
	assert.deepEqual(attack().options, [two])
	g = tryApply(g, { t: 'attack', enemy: two, attackers: [b] }).g
	assert.equal(g.queue.length, 0)
	assert.equal(g.inst[one].zone, 'staging')
	assert.equal(g.inst[two].zone, 'staging')
	assert.ok(g.inst[a].exhausted && g.inst[b].exhausted)
})

test('Charge into Battle is offered after staging, before the quest resolves; passing resolves it', () => {
	let g = start()
	hero(g)
	const foe = troll(g, 'staging')
	g.players[0].hand = [event('Charge into Battle')]
	g.phase = 'staging'
	g.jobs = [{ title: '', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, sys: { k: 'questResolve' } }]
	runJobs(g)
	assert.equal(g.queue[0]?.kind, 'offer')
	const no = tryApply(g, { t: 'offer', id: null }).g
	assert.ok(no.lastQuest)
	const yes = tryApply(g, { t: 'offer', id: event('Charge into Battle') }).g
	assert.equal(yes.queue[0]?.kind, 'attack')
	const done = tryApply(yes, { t: 'attack', enemy: null, attackers: [] }).g
	assert.equal(done.inst[foe].zone, 'staging')
	assert.ok(done.lastQuest)
})

test('Hour of Wrath: the chosen hero attacks without exhausting', () => {
	let g = start()
	const h = hero(g)
	const foe = troll(g)
	g.players[0].threat = 20
	g.phase = 'combat'
	g = play(g, 'Hour of Wrath')
	if (g.queue[0]?.kind === 'choose') g = pick(g, [h])
	g.queue = [{ kind: 'attack', player: 0, options: [foe] }]
	const mine = Object.values(g.inst).filter((i) => i.tireless).map((i) => i.uid)
	assert.equal(mine.length, 1)
	g = tryApply(g, { t: 'attack', enemy: foe, attackers: [mine[0]] }).g
	assert.ok(!g.inst[mine[0]].exhausted)
})

test("Bilbo's Plan: offered after a kill; discards a location and adds the enemy", () => {
	let g = start()
	const h = hero(g)
	const foe = troll(g)
	const loc = loose(g, 'Old Forest Road', 'Location')
	g.encounter = []
	g.encDiscard = [find('Hill Troll', 'Enemy')]
	g.players[0].hand = [event("Bilbo's Plan")]
	g.inst[h].mods.push({ stat: 'atk', n: 30, until: 'phase' })
	g.phase = 'combat'
	g.queue = [{ kind: 'attack', player: 0, options: [foe] }]
	g = tryApply(g, { t: 'attack', enemy: foe, attackers: [h] }).g
	while (g.queue[0]?.kind === 'ask') g = tryApply(g, { t: 'answer', yes: false }).g
	assert.equal(g.queue[0]?.kind, 'offer')
	g = tryApply(g, { t: 'offer', id: event("Bilbo's Plan") }).g
	if (g.queue[0]?.kind === 'choose') g = pick(g, [loc])
	assert.ok(!g.inst[loc] || g.inst[loc].zone !== 'staging')
	assert.ok(Object.values(g.inst).some((i) => i.zone === 'staging' && i.uid !== foe && CARDS[i.id].type === 'Enemy'))
})
