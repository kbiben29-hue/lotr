// The Uruk-hai: Captives, the pursuit value, Uglúk, Grishnákh, Unseen Barrier, Fighting Uruk-hai, Nightmare.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { parseEffect } from './dsl'
import { captives, characters, engaged, heroes, isCharacter, matches, newGame, questPoints, questTotals, runJobs, shuns, stageBlocked, stat, tryApply } from './engine'
import * as R from './rules'
import type { Game, Inst, Job } from './types'

const IDS = [...DECKS['Q0B.07'].cards, ...DECKS['N0B.07'].cards].map(([id]) => id)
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
/** After setup, at the start of round 1, with an empty table but for To Isengard! and Uglúk. */
function start(decks = ['coreLeadership'], sc = 'Q0B.07'): Game {
	let g = newGame({ seed: 5, scenario: sc, mode: sc[0] === 'N' ? 'nightmare' : 'normal', players: decks.map((d, k) => ({ name: `P${k + 1}`, deck: starterDeck(d) })) })
	for (let k = 0; k < 60 && !(g.round === 1 && g.phase === 'planning'); k++) g = move(g, botMove(g)!)
	assert.equal(g.pursuit, 10)
	g.queue = []
	g.jobs = []
	return g
}
const job = (more: Partial<Job>): Job => ({ title: 'x', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, ...more })
function steps(g: Game, text: string, name: string, more: Partial<Job> = {}, shadow = false) {
	const st = parseEffect(text, { name, players: g.players.length, shadow })
	assert.ok(!JSON.stringify(st).includes('"manual"'), `${name}: ${JSON.stringify(st)}`)
	g.jobs.unshift(job({ title: name, steps: st, srcId: IDS.find((x) => card(x).name === name), ...more }))
	runJobs(g)
}
const body = (name: string, kind: 'text' | 'shadow' = 'text') => card(id(name))[kind]!.replace(/<[^>]+>/g, '').replace(/^.*?(?:When Revealed|Shadow|Travel): /s, '')
const named = (g: Game, name: string) => Object.values(g.inst).find((i) => card(i.id).name === name)!
const stage2 = (g: Game) => {
	delete g.inst[g.quest!]
	g.quest = put(g, g.questDeck.shift()!, 'quest', { side: 'B' })
	g.stage = 2
}

test('Setup: each player hands over a hero that is not a Fellowship hero', () => {
	let g = newGame({ seed: 5, scenario: 'Q0B.07', mode: 'normal', players: ['coreLeadership', 'coreTactics'].map((d, k) => ({ name: `P${k}`, deck: starterDeck(d) })) })
	while (g.queue[0].kind === 'mulligan') g = move(g, botMove(g)!)
	for (const p of [0, 1]) {
		const q = g.queue[0]
		assert.ok(q.kind === 'choose' && q.player === p)
		assert.ok(q.options.every((u) => card(g.inst[u].id).sphere !== 'Fellowship' && g.inst[u].ctl === p))
		g = move(g, { t: 'choose', uids: [q.options[0]] })
	}
	assert.equal(captives(g).length, 2)
	const c = captives(g)[0]
	assert.equal(c.attachedTo, named(g, 'To Isengard!').uid)
	assert.equal(c.ctl, null)
	assert.ok(!isCharacter(g, c.uid) && !characters(g, 0).includes(c))
	assert.deepEqual(R.abilitiesOf(g, c.uid), [])
	assert.equal(questPoints(g, g.quest!), 10)
})

test('The pursuit value: enemies in the staging area raise it, 30 at the end of the refresh phase loses', () => {
	const g = start()
	put(g, id('Snaga'), 'staging')
	const foes = Object.values(g.inst).filter((i) => i.zone === 'staging' && card(i.id).type === 'Enemy').length
	g.phase = 'combat'
	g.jobs = [job({ sys: { k: 'phase', to: 'refresh' } })]
	runJobs(g)
	// the end of the combat phase, then To Isengard! at the end of the refresh phase
	assert.equal(g.pursuit, 10 + foes + 1)
	g.pursuit = 28
	g.queue = []
	const again = (h: Game) => {
		h.queue = []
		h.phase = 'refresh'
		h.jobs = [job({ sys: { k: 'phase', to: 'resource' } })]
		runJobs(h)
	}
	again(g)
	assert.equal(g.pursuit, 29)
	assert.equal(g.ended, undefined)
	again(g)
	assert.equal((g as Game).ended?.win, false)
})

test('Uglúk: safe at stage 1, no allies against him, and stage 2 needs him gone', () => {
	const g = start()
	const u = named(g, 'Uglúk').uid
	assert.ok(R.forbidden(g, 'damage', u) && R.forbidden(g, 'leaveStaging', u))
	const a = put(g, ALLY, 'play', { ctl: 0, owner: 0, enc: false })
	assert.ok(shuns(g, u, a))
	assert.ok(!shuns(g, u, heroes(g, 0)[0].uid))
	stage2(g)
	assert.ok(!R.forbidden(g, 'damage', u))
	assert.match(stageBlocked(g)!, /Ugluk/)
	g.inst[g.quest!].progress = 10
	runJobs(g)
	assert.equal(g.ended, undefined)
	// he is defeated: the pursuit value drops if you like, and the Captives are free
	g.inst[u].damage = 6
	steps(g, 'Draw 1 card.', 'x')
	let h = g
	while (h.queue.length && !h.ended) h = move(h, botMove(h)!)
	assert.equal(h.ended?.win, true)
})

test('Stage 2A: each player reveals an Uruk-hai enemy, with its When Revealed effect', () => {
	let g = start()
	g.encounter = [id('The Wold'), id("Uglúk's Uruk-hai"), id('The Wold')]
	g.encDiscard = []
	steps(g, body('Rescue the Captives'), 'Rescue the Captives')
	const q = g.queue[0]
	assert.ok(q.kind === 'search' && q.cards.length === 1)
	assert.ok(tryApply(g, { t: 'search', picks: [] }).err, 'one has to be picked')
	g = move(g, { t: 'search', picks: [0] })
	assert.equal(named(g, "Uglúk's Uruk-hai").zone, 'staging')
	assert.equal(g.queue[0].kind, 'ask')
	g = move(g, { t: 'answer', yes: true, pick: 0 })
	assert.equal(g.pursuit, 13)
})

test('Grishnákh takes a Captive, hurts him, and gives him back when defeated', () => {
	const g = start(['coreLeadership', 'coreTactics'])
	const gr = put(g, id('Grishnákh'), 'staging')
	steps(g, 'the first player attaches 1 of the Captives to him.', 'Grishnákh', { src: gr })
	const h = move(g, { t: 'choose', uids: [(g.queue[0] as { options: number[] }).options[0]] })
	const c = captives(h).find((x) => x.attachedTo === gr)!
	steps(h, 'deal 1 damage to the attached Captive.', 'Grishnákh', { src: gr })
	assert.equal(h.inst[c.uid].damage, 1)
	h.inst[gr].zone = 'engaged'
	h.inst[gr].ctl = 0
	assert.ok(!matches(h, c.uid, { type: 'hero', ctl: 'you' }, 0, job({})), 'still nobody’s hero')
	h.inst[gr].damage = 5
	steps(h, 'Draw 1 card.', 'x')
	assert.equal(h.inst[c.uid].attachedTo, named(h, 'To Isengard!').uid)
})

test('No Captive left: the players lose', () => {
	const g = start()
	const c = captives(g)[0]
	c.damage = stat(g, c.uid, 'hp')
	steps(g, 'Draw 1 card.', 'x')
	assert.equal(g.ended?.win, false)
	assert.ok(g.players[0].discard.includes(c.id))
})

test('Unseen Barrier: 3 progress on the quest this round, however it comes', () => {
	const g = start()
	// (an active location would take progress first)
	if (g.active != null) delete g.inst[g.active]
	g.active = null
	steps(g, body('Unseen Barrier'), 'Unseen Barrier')
	steps(g, 'Place 2 progress on the current quest.', 'x')
	steps(g, 'Place 2 progress on the current quest.', 'x')
	assert.equal(g.inst[g.quest!].progress, 3)
	g.round++
	steps(g, 'Place 2 progress on the current quest.', 'x')
	assert.equal(g.inst[g.quest!].progress, 5)
})

test('Fighting Uruk-hai: the enemy comes engaged, and engaged enemies add their threat', () => {
	let g = start()
	g.encounter = [id('Uruk-hai Fighter'), id('The Wold')]
	g.encDiscard = []
	const was = questTotals(g).threat
	steps(g, body('Fighting Uruk-hai'), 'Fighting Uruk-hai')
	g = move(g, { t: 'search', picks: [0] })
	assert.equal(engaged(g, 0).length, 1)
	assert.equal(questTotals(g).threat, was + 3)
	g.round++
	assert.equal(questTotals(g).threat, was)
})

test('Snaga keeps the threat of the card discarded for it', () => {
	const g = start()
	const s = put(g, id('Snaga'), 'staging')
	const dear = Object.values(CARDS).find((c) => c.type === 'Ally' && c.back === 'player' && c.cost === 4)!.id
	g.players[0].hand = [dear]
	steps(g, body('Snaga'), 'Snaga', { src: s })
	assert.equal(stat(g, s, 'threat'), 5)
	g.binned = undefined
	assert.equal(stat(g, s, 'threat'), 5)
})

test('Rest by Night? ends the quest phase; a choice that can’t be made is not offered', () => {
	let g = start()
	g.phase = 'staging'
	for (const h of heroes(g, 0)) h.committed = true
	steps(g, body('Rest by Night?').replace(/ This effect cannot be canceled\./, ''), 'Rest by Night?')
	g = move(g, { t: 'answer', yes: true, pick: 0 })
	assert.ok(g.pursuit! >= 13)
	assert.ok(!Object.values(g.inst).some((i) => i.committed))
	const h = start()
	steps(h, body('Orc-draught'), 'Orc-draught')
	assert.equal(h.pursuit, 11, 'no ally to discard')
})

test('Nightmare: Mauhúr at stage 2, Captives immune, canceled effects, the tens digit', () => {
	const g = start(['coreLeadership'], 'N0B.07')
	const c = captives(g)[0].uid
	const easy = start()
	const heal = job({ srcId: ALLY })
	assert.ok(!matches(g, c, { type: 'hero' }, 0, heal))
	assert.ok(matches(easy, captives(easy)[0].uid, { type: 'hero' }, 0, heal))
	g.encounter = [id('Snaga')]
	g.inst[g.quest!].progress = 10
	runJobs(g)
	steps(g, 'Draw 1 card.', 'x')
	let h = g
	for (let k = 0; k < 20 && !named(h, 'Mauhúr'); k++) h = move(h, botMove(h)!)
	assert.equal(h.stage, 2)
	assert.equal(named(h, 'Mauhúr').zone, 'staging')
	// Enchanted Land: a canceled shadow effect counts too
	const e = start()
	put(e, id('Enchanted Land'), 'staging')
	e.jobs = [job({ steps: [{ s: 'cancel', what: 'shadow' }] }), job({ srcId: id('Orc-draught'), fx: 'shadow' })]
	runJobs(e)
	assert.equal(e.pursuit, 11)
	// Ugluk's Command
	const f = put(e, id('Snaga'), 'engaged', { ctl: 0 })
	e.pursuit = 23
	const atk = stat(e, f, 'atk')
	steps(e, body("Ugluk's Command", 'shadow'), "Ugluk's Command", { attack: f }, true)
	assert.equal(stat(e, f, 'atk'), atk + 2)
	// Wold of Rohan
	const w = put(e, id('Wold of Rohan'), 'active')
	e.active = w
	steps(e, 'Increase the pursuit value by 1 to place 1 progress on Wold of Rohan.', 'Wold of Rohan', { src: w })
	assert.deepEqual([e.pursuit, e.inst[w].progress], [24, 1])
})
