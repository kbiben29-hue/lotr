// Helm's Deep: the setup choice, Defense, The Defense of Helm's Deep, the walls, Devilry of Saruman, Nightmare.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { parseEffect } from './dsl'
import { draw, heroes, newGame, questTotals, runJobs, stat, tryApply } from './engine'
import * as R from './rules'
import type { Game, Inst, Job } from './types'

const IDS = [...DECKS['Q0B.08'].cards, ...DECKS['N0B.08'].cards].map(([id]) => id)
const id = (name: string) => IDS.find((x) => card(x).name === name)!
const ALLY = Object.values(CARDS).find((c) => c.type === 'Ally' && c.back === 'player' && c.hp === 2 && c.will === 1)!.id
function put(g: Game, cid: string, zone: Inst['zone'], more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id: cid, side: 'A', zone, ctl: null, owner: null, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: true, ...more }
	return uid
}
const move = (g: Game, it: Parameters<typeof tryApply>[1]) => {
	const r = tryApply(g, it)
	assert.equal(r.err, null)
	return r.g
}
const job = (more: Partial<Job>): Job => ({ title: 'x', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, ...more })
const all = (g: Game, name: string) => Object.values(g.inst).filter((i) => card(i.id).name === name)
/** To the choice at the end of the setup. */
function setup(decks = ['coreLeadership', 'coreTactics'], sc = 'Q0B.08'): Game {
	let g = newGame({ seed: 5, scenario: sc, mode: sc[0] === 'N' ? 'nightmare' : 'normal', players: decks.map((d, k) => ({ name: `P${k + 1}`, deck: starterDeck(d) })) })
	while (g.queue[0].kind === 'mulligan') g = move(g, botMove(g)!)
	return g
}
/** A cleared table at this stage (side B), nobody asked anything. */
function at(n: number, decks = ['coreLeadership'], sc = 'Q0B.08'): Game {
	const g = setup(decks, sc)
	g.queue = []
	g.jobs = []
	for (const i of Object.values(g.inst)) if (i.enc && i.zone !== 'play' && card(i.id).type !== 'Nightmare') delete g.inst[i.uid]
	const deck = DECKS[sc].cards.filter(([, , to]) => to === 'sharedQuestDeck').map(([x]) => x)
	g.quest = put(g, deck[n - 1], 'quest', { side: 'B' })
	g.questDeck = deck.slice(n)
	g.stage = n
	g.round = 1
	g.active = null
	g.phase = 'staging'
	return g
}
const run = (g: Game, sys: Job['sys']) => {
	g.jobs.push(job({ sys }))
	runJobs(g)
}
function steps(g: Game, text: string, name: string, more: Partial<Job> = {}, shadow = false) {
	const st = parseEffect(text, { name, players: g.players.length, shadow })
	assert.ok(!/"(manual|if)"/.test(JSON.stringify(st)), `${name}: ${JSON.stringify(st)}`)
	g.jobs.unshift(job({ title: name, steps: st, srcId: id(name), ...more }))
	runJobs(g)
}
const body = (name: string, kind: 'text' | 'shadow' = 'text') => card(id(name))[kind]!.replace(/<[^>]+>/g, '').replace(/^.*?(?:When Revealed|Shadow): /s, '')

test('Setup: Poisoned Counsels in each deck, one Soldier of Isengard per player set aside, stage 1B', () => {
	let g = setup()
	const q = g.queue[0]
	assert.equal(q.kind, 'ask')
	assert.equal(all(g, 'Soldier of Isengard').length, 0)
	assert.equal(g.piles['Set aside'].filter((x) => card(x).name === 'Soldier of Isengard').length, 2)
	g = move(g, { t: 'answer', yes: true, pick: 0 })
	assert.equal(all(g, 'Poisoned Counsels').length, 0)
	for (const p of g.players) assert.equal(p.deck.filter((x) => card(x).name === 'Poisoned Counsels').length, 1)
	assert.equal(g.stage, 1)
	// the round has no quest phase and no combat phase, then stage 2A
	const seen = new Set<string>()
	for (let k = 0; k < 200 && g.stage === 1; k++) {
		g = move(g, botMove(g)!)
		if (g.stage === 1) seen.add(g.phase)
		if (g.queue[0]) assert.ok(!['commit', 'attack'].includes(g.queue[0].kind) || g.stage === 2)
	}
	assert.equal(g.stage, 2)
	assert.ok(!seen.has('staging'))
	assert.equal(all(g, 'Soldier of Isengard').length, 2)
	assert.equal(all(g, "The Defense of Helm's Deep").length, 1)
})

test('Setup: or straight to stage 2, skipping stage 1B', () => {
	let g = setup()
	g = move(g, { t: 'answer', yes: true, pick: 1 })
	assert.equal(g.stage, 2)
	assert.equal(all(g, 'Poisoned Counsels').length, 0)
	assert.ok(g.players.every((p) => !p.deck.some((x) => card(x).name === 'Poisoned Counsels')))
	assert.equal(all(g, 'Soldier of Isengard').length, 2)
	assert.ok(!g.log.some((l) => /ally|puts .+ into play/i.test(JSON.stringify(l)) && /Golden Hall/.test(JSON.stringify(l))))
	assert.equal(card(g.inst[g.active!].id).name, 'Deeping Wall')
})

test('Poisoned Counsels: drawing it empties the rest of the hand', () => {
	const g = at(2)
	const P = g.players[0]
	const had = P.hand.length
	assert.ok(had > 1)
	P.deck.unshift(id('Poisoned Counsels'), ALLY)
	const binned = P.discard.length
	draw(g, 0, 2)
	assert.deepEqual(P.hand, [id('Poisoned Counsels'), ALLY])
	assert.equal(P.discard.length, binned + had)
})

test('Defense: the encounter deck makes the progress, the active location first, and threat stays', () => {
	const g = at(2)
	const wall = put(g, id('The Hornburg'), 'active')
	g.active = wall
	put(g, id('Wild Hillman'), 'staging')
	put(g, id('Warrior of Dunland'), 'staging') // 3 + 4 threat against nothing
	const threat = g.players[0].threat
	run(g, { k: 'questResolve', done: true })
	assert.equal(g.players[0].threat, threat)
	assert.ok(!g.inst[wall], 'The Hornburg is explored with 3')
	assert.equal(g.inst[g.quest!].progress, 4)
	// a good quest puts nothing there
	const h = at(2)
	for (const c of heroes(h, 0)) c.committed = true
	run(h, { k: 'questResolve', done: true })
	assert.equal(h.inst[h.quest!].progress, 0)
	assert.ok(h.lastQuest!.result > 0)
})

test('Stage 3: a card more when the enemy made no progress on the stage', () => {
	const g = at(3)
	g.encounter = [id('Scaling Ladders'), id('The Hornburg'), id('The Hornburg')]
	run(g, { k: 'questResolve', done: true })
	assert.ok(g.encounter.length < 3)
	const h = at(3)
	put(h, id('Wild Hillman'), 'staging')
	h.encounter = [id('The Hornburg'), id('The Hornburg')]
	run(h, { k: 'questResolve', done: true })
	assert.equal(h.inst[h.quest!].progress, 3)
	assert.equal(h.encounter.length, 2)
})

test('Stage 2B at the end of the round, stage 3A fetches Helm’s Gate, stage 4 is lost', () => {
	const g = at(2)
	const old = put(g, id('The Hornburg'), 'active')
	g.active = old
	for (let k = 0; k < 2; k++) put(g, id('Wild Hillman'), 'staging')
	g.phase = 'refresh'
	run(g, { k: 'phase', to: 'resource' })
	assert.equal(g.inst[g.quest!].progress, 2, 'past the active location')
	g.queue = []
	g.jobs = []
	g.encounter = []
	g.encDiscard = []
	// (a second copy in the deck stays there)
	g.victory = [id("Helm's Gate")]
	g.inst[g.quest!].progress = 8
	steps(g, 'Place 1 resource token here.', 'Wild Hillman')
	assert.equal(g.stage, 3)
	assert.equal(card(g.inst[g.active!].id).name, "Helm's Gate")
	assert.equal(g.inst[old].zone, 'staging')
	assert.deepEqual(g.victory, [])

	const h = at(4)
	const loc = put(h, id('The Hornburg'), 'active')
	h.active = loc
	h.inst[h.quest!].progress = 7
	const a = put(h, ALLY, 'play', { ctl: 0, owner: 0, enc: false, damage: 1 })
	steps(h, 'Deal 1 damage to each ally in play.', 'Wild Hillman')
	assert.ok(!h.inst[a])
	assert.equal(h.ended?.win, false)
})

test("The Defense of Helm's Deep: a token each quest phase, threat for each, stage 5 at 8, then the win", () => {
	const g = at(4)
	const d = put(g, id("The Defense of Helm's Deep"), 'staging', { res: 6 })
	assert.equal(questTotals(g).threat, 6)
	g.encounter = [id('Wild Hillman'), id('Wild Hillman')]
	run(g, { k: 'phase', to: 'travel' })
	assert.equal(g.inst[d].res, 7)
	assert.equal(g.stage, 4)
	g.queue = []
	g.jobs = []
	g.phase = 'staging'
	run(g, { k: 'phase', to: 'travel' })
	assert.equal(g.stage, 5)
	assert.ok(!g.inst[d])
	assert.ok(g.victory.includes(id("The Defense of Helm's Deep")))
	const foes = Object.values(g.inst).filter((i) => card(i.id).type === 'Enemy')
	assert.equal(foes.length, 1)
	assert.equal(g.ended, undefined)
	delete g.inst[foes[0].uid]
	g.queue = []
	g.jobs = []
	run(g, { k: 'time' })
	assert.equal((g as Game).ended?.win, true)
})

test('Helm’s Gate, The Hornburg and Postern Door', () => {
	const g = at(2)
	g.active = put(g, id("Helm's Gate"), 'active')
	g.encounter = Array(6).fill(id('The Hornburg'))
	run(g, { k: 'questResolve' })
	assert.equal(g.encounter.length, 5)
	const h = at(4)
	h.active = put(h, id("Helm's Gate"), 'active')
	put(h, id('Wild Hillman'), 'engaged', { ctl: 0 })
	h.encounter = Array(6).fill(id('The Hornburg'))
	run(h, { k: 'questResolve' })
	assert.ok(!Object.values(h.inst).some((i) => i.zone === 'staging' && card(i.id).name === 'The Hornburg'))

	const arch = (loc?: string) => {
		const x = at(2)
		x.phase = 'combat'
		if (loc) x.active = put(x, id(loc), 'active')
		put(x, id('Isengard Uruk'), 'staging')
		run(x, { k: 'combat' })
		const q = x.queue[0]
		return q?.kind === 'assign' ? q.n : 0
	}
	assert.deepEqual([arch(), arch('The Hornburg')], [2, 1])

	const p = at(2)
	p.phase = 'combat'
	put(p, id('Wild Hillman'), 'engaged', { ctl: 0 })
	steps(p, 'until the end of the round, players cannot declare attacks.', 'Postern Door')
	run(p, { k: 'playerAttacks', player: 0 })
	assert.equal(p.queue.length, 0)
	p.round++
	run(p, { k: 'playerAttacks', player: 0 })
	assert.equal(p.queue[0].kind, 'attack')
})

test('Devilry of Saruman, Wild Hillman, and progress that meets the active location first', () => {
	const g = at(2)
	const wall = put(g, id('Deeping Wall'), 'active', { progress: 1 })
	g.active = wall
	steps(g, body('Devilry of Saruman'), 'Devilry of Saruman')
	assert.deepEqual([g.inst[wall].progress, g.inst[g.quest!].progress], [1, 3])
	for (const h of heroes(g, 0)) assert.equal(h.blank, g.round)
	const foe = put(g, id('Wild Hillman'), 'engaged', { ctl: 0 })
	steps(g, body('Wild Hillman', 'shadow'), 'Wild Hillman', { attack: foe }, true)
	assert.equal(g.inst[wall].progress, 2)
	assert.equal(stat(g, foe, 'atk'), 5)
	steps(g, 'Place 1 progress on the current quest.', 'Soldier of Isengard')
	assert.deepEqual([g.inst[wall].progress, g.inst[g.quest!].progress], [3, 3])
})

test('Nightmare: Glittering Caves only at stage 4, no combat there; Blooded Berserker', () => {
	const g = at(3, ['coreLeadership'], 'N0B.08')
	const c = put(g, id('Glittering Caves'), 'staging')
	assert.ok(R.forbidden(g, 'travel', c))
	const h = at(4, ['coreLeadership'], 'N0B.08')
	const d = put(h, id('Glittering Caves'), 'staging')
	assert.ok(!R.forbidden(h, 'travel', d))
	h.inst[d].zone = 'active'
	h.active = d
	put(h, id('Wild Hillman'), 'engaged', { ctl: 0 })
	h.phase = 'encounter'
	run(h, { k: 'phase', to: 'combat' })
	assert.ok(h.log.some((l) => /combat phase is skipped/.test(JSON.stringify(l))))
	assert.ok(h.victory.includes(id('Glittering Caves')))
	assert.ok(!h.inst[d])
})
