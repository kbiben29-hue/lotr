// The Passing of the Grey Company: Overcome by Fear on the threat dials, Phantom, the Paths of the Dead, the Stone of Erech.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { parseEffect } from './dsl'
import { canPayTravel, cantPlay, hasKw, heroes, keywords, nameOf, newGame, questPoints, raiseThreat, runJobs, stageBlocked, stat, tryApply } from './engine'
import { abilities } from './text'
import type { Game, Inst, Job } from './types'

const IDS = DECKS['Q0B.13'].cards.map(([id]) => id)
const id = (name: string) => IDS.find((x) => card(x).name === name && card(x).type !== 'Rules')!
const FEAR = 'Overcome by Fear'
function put(g: Game, cid: string, zone: Inst['zone'], more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id: cid, side: 'A', zone, ctl: null, owner: null, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: card(cid).back !== 'player', ...more }
	return uid
}
const move = (g: Game, it: Parameters<typeof tryApply>[1]) => {
	const r = tryApply(g, it)
	assert.equal(r.err, null)
	return r.g
}
const job = (more: Partial<Job>): Job => ({ title: 'x', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, ...more })
const run = (g: Game, s: Job['sys']) => {
	g.jobs.push(job({ sys: s }))
	runJobs(g)
}
const go = (g: Game) => {
	g.jobs.push(job({ steps: [{ s: 'note', text: '' }] }))
	runJobs(g)
}
function play(g: Game, until: (g: Game) => boolean, most = 300): Game {
	for (let k = 0; k < most && !until(g); k++) g = move(g, botMove(g)!)
	assert.ok(until(g))
	return g
}
const start = (n = 1) => play(newGame({ seed: 7, scenario: 'Q0B.13', mode: 'normal', players: ['coreLeadership', 'coreTactics', 'coreSpirit'].slice(0, n).map((d, k) => ({ name: `P${k + 1}`, deck: starterDeck(d) })) }), (x) => x.queue[0]?.kind !== 'mulligan')
/** A quiet table at this stage: no encounter cards but Overcome by Fear, harmless cards on the encounter deck. */
function at(k: 2 | 3, n = 1): Game {
	const g = start(n)
	g.queue = []
	g.jobs = []
	g.round = 1
	for (const i of Object.values(g.inst)) if (i.enc && ['staging', 'active', 'engaged', 'quest'].includes(i.zone)) delete g.inst[i.uid]
	g.active = null
	g.encDiscard = []
	g.encounter = Array(12).fill(id('Deadly Road'))
	for (const p of g.players) Object.assign(p, { hand: [], threat: 30, start: 28 })
	g.questDeck = g.questDeck.filter((x) => Number(card(x).cost) > k)
	g.quest = put(g, IDS.find((x) => card(x).type === 'Quest' && Number(card(x).cost) === k)!, 'quest', { side: 'B' })
	g.stage = k
	g.piles['Set aside'] = []
	return g
}
const fears = (g: Game) => Object.values(g.inst).filter((i) => nameOf(g, i.uid) === FEAR).map((i) => i.ctl)
const have = (g: Game, name: string) => Object.values(g.inst).find((i) => nameOf(g, i.uid) === name)
function calm(g: Game, p = 0) {
	delete g.inst[Object.values(g.inst).find((i) => nameOf(g, i.uid) === FEAR && i.ctl === p)!.uid]
	g.piles['Set aside'].push(id(FEAR))
}
function effect(g: Game, name: string, kind: 'whenRevealed' | 'shadow' | 'forced', more: Partial<Job> = {}) {
	const c = card(id(name))
	const st = parseEffect(abilities(c.text, c.shadow).find((a) => a.kind === kind)!.body, { name, players: g.players.length, shadow: kind === 'shadow' })
	assert.ok(!/"manual"/.test(JSON.stringify(st)), `${name}: ${JSON.stringify(st)}`)
	g.jobs.unshift(job({ title: name, steps: st, srcId: id(name), ...more }))
	runJobs(g)
}

test('Setup: a copy of Overcome by Fear for each player, the rest out of the game, the Stone and the Army aside', () => {
	const g = start(2)
	assert.deepEqual(fears(g), [0, 1])
	assert.deepEqual(g.piles['Set aside'].map((x) => card(x).name).filter((x) => /Stone|Army|Fear/.test(x)).sort(), ['Army of the Dead', 'The Stone of Erech'])
	assert.equal(g.players[0].start! > 0, true)
})

test('The Forbidden Door: resources for 3 threat; after planning every hand goes and stage 2 begins with a different location each', () => {
	let g = start(2)
	assert.equal(g.queue[0].kind, 'ask')
	const [a, b] = g.players.map((p) => p.threat)
	const res = (p: number) => heroes(g, p).map((h) => h.res)
	const before = res(0)
	g = move(g, { t: 'answer', yes: true })
	assert.deepEqual([g.players[0].threat, res(0)], [a + 3, before.map((x) => x + 1)])
	g = move(g, { t: 'answer', yes: false })
	assert.equal(g.players[1].threat, b)
	g = play(g, (x) => x.phase === 'planning' && x.queue.length === 0 || x.stage === 2)
	run(g, { k: 'phase', to: 'quest' })
	assert.equal(g.stage, 2)
	assert.deepEqual(g.players.map((p) => p.hand.length), [0, 0])
	g = play(g, (x) => x.queue[0]?.kind === 'commit')
	const locs = Object.values(g.inst).filter((i) => i.zone === 'staging' && card(i.id).type === 'Location').map((i) => card(i.id).name)
	assert.equal(locs.length, 2)
	assert.notEqual(locs[0], locs[1])
})

test('Overcome by Fear: no threat reduction, 1 threat at the end of the round, 1 Fellowship resource sets it aside', () => {
	let g = at(2)
	raiseThreat(g, 0, -1)
	assert.equal(g.players[0].threat, 30)
	for (const h of heroes(g, 0)) h.res = nameOf(g, h.uid) === 'Aragorn' && card(h.id).sphere === 'Fellowship' ? 1 : 0
	g.phase = 'refresh'
	run(g, { k: 'phase', to: 'resource' })
	assert.equal(g.players[0].threat, 31)
	assert.equal(g.queue[0].kind, 'ask')
	g = move(g, { t: 'answer', yes: true })
	assert.deepEqual(fears(g), [])
	assert.ok(g.piles['Set aside'].includes(id(FEAR)))
})

test('The Paths of the Dead: X is the highest threat; not below the initial threat; 1 threat or no cards', () => {
	let g = at(2, 2)
	g.players[1].threat = 37
	assert.equal(questPoints(g, g.quest!), 37)
	calm(g)
	raiseThreat(g, 0, -10)
	assert.equal(g.players[0].threat, 28)
	const ally = Object.values(CARDS).find((c) => c.type === 'Ally' && c.sphere === 'Neutral' && Number(c.cost) <= 3)!.id
	g.players[0].hand = [ally]
	for (const h of heroes(g, 0)) h.res = 5
	g.phase = 'resource'
	run(g, { k: 'phase', to: 'planning' })
	assert.equal(g.queue[0].kind, 'ask')
	g = move(g, { t: 'answer', yes: false, pick: 1 })
	g = move(g, { t: 'answer', yes: true, pick: 0 })
	assert.deepEqual(g.players.map((p) => p.threat), [28, 38])
	assert.match(cantPlay(g, 0, 0) ?? '', /this phase/)
	g.round++
	assert.equal(cantPlay(g, 0, 0), null)
})

test('Phantom: damage becomes threat, defended or not; Faithless Dead takes it away for one attack', () => {
	const g = at(2)
	const foe = put(g, id('Ghosts of Men'), 'engaged', { ctl: 0 })
	assert.ok(hasKw(g, foe, 'Phantom') && hasKw(g, foe, 'Peril'))
	const h = heroes(g, 0)[0].uid
	run(g, { k: 'attackDamage', enemy: foe, player: 0, defender: null })
	assert.deepEqual([g.players[0].threat, g.queue.length, g.inst[h].damage], [33, 0, 0])
	g.inst[foe].mods.push({ stat: 'atk', n: 2, until: 'phase' })
	run(g, { k: 'attackDamage', enemy: foe, player: 0, defender: h })
	assert.deepEqual([g.players[0].threat, g.inst[h].damage], [33 + 5 - stat(g, h, 'def'), 0])
	g.inst[foe].mods = []
	const t = g.players[0].threat
	g.combat = { player: 0, enemies: [], stage: 'enemy' }
	effect(g, 'Faithless Dead', 'shadow', { attack: foe })
	run(g, { k: 'attackDamage', enemy: foe, player: 0, defender: h })
	assert.deepEqual([g.players[0].threat, g.inst[h]?.damage], [t, 4 - stat(g, h, 'def')])
	run(g, { k: 'attackDamage', enemy: foe, player: 0, defender: null })
	assert.ok(g.players[0].threat > t)
})

test('"Either attach a set aside Overcome by Fear…": only if there is one and your dial is free', () => {
	let g = at(2, 2)
	effect(g, 'The Way is Shut', 'whenRevealed')
	assert.equal(g.queue.length, 0)
	run(g, { k: 'questResolve' })
	assert.equal(g.inst[g.quest!].progress, 0)
	g.queue = []
	g.jobs = []
	calm(g, 0)
	// the second player has his already: he discards an ally (he has none)
	effect(g, 'No Turning Back', 'whenRevealed', { player: 1 })
	assert.deepEqual(fears(g).sort(), [0, 1])
	g = at(2)
	calm(g)
	effect(g, 'Whispers in the Dark', 'whenRevealed')
	assert.equal(g.queue[0].kind, 'ask')
	const h = heroes(g, 0)[0].uid
	const w = stat(g, h, 'will')
	const m = move(g, { t: 'answer', yes: true, pick: 1 })
	assert.equal(stat(m, h, 'will'), Math.max(0, w - 1))
	assert.deepEqual(fears(m), [])
	assert.deepEqual(fears(move(g, { t: 'answer', yes: true, pick: 0 })), [0])
})

test('Engaging: Dead Man of Dunharrow raises threat, Shadow Host attacks; Ghosts of Men attack from the staging area', () => {
	for (const name of ['Dead Man of Dunharrow', 'Shadow Host']) {
		let g = at(2)
		const foe = put(g, id(name), 'staging')
		g.phase = 'encounter'
		g.queue = [{ kind: 'optEngage', player: 0, options: [foe] }]
		g = move(g, { t: 'engage', uid: foe })
		if (name === 'Shadow Host') assert.ok(g.queue[0].kind === 'defend' && g.queue[0].enemy === foe)
		else assert.equal(g.players[0].threat, 32)
	}
	const g = at(2, 2)
	const ghosts = put(g, id('Ghosts of Men'), 'staging')
	effect(g, 'Ghosts of Men', 'whenRevealed', { src: ghosts, player: 1 })
	assert.ok(g.queue[0].kind === 'defend' && g.queue[0].enemy === ghosts && g.queue[0].player === 1)
})

test('Threat 35: Haunted Path, Blood Runs Chill; keywords printed as traits count', () => {
	const g = at(2, 2)
	const path = put(g, id('Haunted Path'), 'staging')
	assert.equal(stat(g, path, 'threat'), 1)
	g.players[1].threat = 35
	assert.equal(stat(g, path, 'threat'), 2)
	for (const p of [0, 1]) heroes(g, p)[0].exhausted = true
	effect(g, 'Blood Runs Chill', 'whenRevealed')
	assert.deepEqual([0, 1].map((p) => heroes(g, p).map((h) => h.damage).reduce((a, b) => a + b, 0)), [0, 1])
	assert.deepEqual(['Blood Runs Chill', 'The Way is Shut'].map((x) => card(id(x)).kw), ['Doomed 1.', 'Peril. Surge.'])
})

test('Shadows: more attack when undefended; Haunted Path sends the attacker back after its attack; No Turning Back', () => {
	for (const und of [false, true]) {
		const g = at(2)
		const foe = put(g, id('Dead Man of Dunharrow'), 'engaged', { ctl: 0 })
		g.combat = { player: 0, enemies: [], stage: 'enemy' }
		effect(g, 'Whispers in the Dark', 'shadow', { attack: foe, undefended: und })
		assert.equal(stat(g, foe, 'atk'), und ? 4 : 3)
	}
	let g = at(2)
	const foe = put(g, id('Dead Man of Dunharrow'), 'engaged', { ctl: 0 })
	g.combat = { player: 0, enemies: [], stage: 'enemy' }
	g.jobs = [job({ sys: { k: 'attackDamage', enemy: foe, player: 0, defender: null } })]
	effect(g, 'Haunted Path', 'shadow', { attack: foe })
	g = move(g, { t: 'answer', yes: true, pick: 1 })
	assert.deepEqual([g.inst[foe].zone, g.players[0].threat], ['staging', 32])
	const h = at(2)
	const foe2 = put(h, id('Dead Man of Dunharrow'), 'engaged', { ctl: 0 })
	h.combat = { player: 0, enemies: [], stage: 'enemy' }
	h.jobs = [job({ sys: { k: 'attackDamage', enemy: foe2, player: 0, defender: null } })]
	effect(h, 'No Turning Back', 'shadow', { attack: foe2 })
	assert.ok(h.queue[0].kind === 'defend' && h.queue[0].enemy === foe2)
})

test('The Dead are Following: 3 threat to be calm, the Stone and the Army arrive', () => {
	let g = at(2)
	g.piles['Set aside'] = [id('The Stone of Erech'), id('Army of the Dead')]
	g.inst[g.quest!].progress = 30
	go(g)
	assert.equal(g.stage, 3)
	assert.equal(g.queue[0].kind, 'ask')
	g = move(g, { t: 'answer', yes: true })
	assert.deepEqual([g.players[0].threat, fears(g)], [33, []])
	assert.deepEqual([have(g, 'The Stone of Erech')?.zone, have(g, 'Army of the Dead')?.zone], ['staging', 'staging'])
	assert.equal(stat(g, have(g, 'Army of the Dead')!.uid, 'threat'), 2)
})

test('The Stone of Erech: 5 progress from the stage to travel; no Phantom while active; exploring it wins', () => {
	let g = at(3)
	const stone = put(g, id('The Stone of Erech'), 'staging')
	const army = put(g, id('Army of the Dead'), 'staging')
	g.encounter = [id('Shadow Host'), id('Deadly Road')]
	assert.equal(canPayTravel(g, stone), false)
	g.inst[g.quest!].progress = 6
	go(g)
	assert.equal(g.ended, undefined)
	assert.match(stageBlocked(g) ?? '', /Stone of Erech/)
	assert.equal(canPayTravel(g, stone), true)
	g.phase = 'travel'
	g.queue = [{ kind: 'travel', options: [stone] }]
	g = move(g, { t: 'travel', uid: stone })
	assert.deepEqual([g.active, g.inst[g.quest!].progress], [stone, 1])
	assert.equal(g.queue[0].kind, 'search')
	g = move(g, { t: 'search', picks: [0] })
	const host = have(g, 'Shadow Host')!.uid
	assert.equal(g.inst[host].zone, 'staging')
	assert.deepEqual([keywords(g, army).includes('Phantom'), hasKw(g, host, 'Phantom'), stat(g, host, 'eng')], [false, false, 25])
	g.queue = []
	g.jobs = []
	g.inst[stone].progress = 5
	go(g)
	assert.equal(g.ended?.win, true)
})

test('Army of the Dead attacks: Overcome by Fear or an ally', () => {
	const g = at(3)
	const army = put(g, id('Army of the Dead'), 'engaged', { ctl: 0 })
	const ally = put(g, Object.values(CARDS).find((c) => c.type === 'Ally' && c.sphere === 'Leadership')!.id, 'play', { ctl: 0, owner: 0 })
	run(g, { k: 'enemyAttack', enemy: army, player: 0 })
	const h = g.inst[ally] ? move(g, { t: 'choose', uids: [ally] }) : g
	assert.equal(h.inst[ally], undefined)
	assert.equal(h.queue[0].kind, 'defend')
})
