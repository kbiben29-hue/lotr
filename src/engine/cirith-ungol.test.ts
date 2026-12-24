// The Tower of Cirith Ungol: the Ring-bearer under Topmost Chamber, The Two Watchers' two sides, Shagrat, Orcs that turn on each other.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { parseEffect } from './dsl'
import { forbidden } from './rules'
import { attackable, canPayTravel, cantUse, cardAbilities, defenders, facing, heroes, nameOf, newGame, payers, ringBearer, runJobs, shuns, stageBlocked, stat, traitsOf, tryApply } from './engine'
import { abilities } from './text'
import type { Game, Inst, Job } from './types'

const IDS = DECKS['Q0B.16'].cards.map(([id]) => id)
const id = (name: string) => IDS.find((x) => card(x).name === name && card(x).type !== 'Rules')!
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
const start = (n = 1) => play(newGame({ seed: 7, scenario: 'Q0B.16', mode: 'normal', players: ['coreLeadership', 'coreTactics', 'coreSpirit'].slice(0, n).map((d, k) => ({ name: `P${k + 1}`, deck: starterDeck(d) })) }), (x) => x.queue[0]?.kind !== 'mulligan')
/** That card, out of the set-aside pile if it lies there. */
function take(g: Game, name: string): string {
	const pile = g.piles['Set aside'] ?? []
	const k = pile.findIndex((x) => card(x).name === name)
	return k >= 0 ? pile.splice(k, 1)[0] : id(name)
}
/** A quiet table at this stage, without its “When Revealed” effect: no encounter cards but the ones named. */
function at(stage: number, n = 1, ...with_: string[]): Game {
	const g = start(n)
	g.queue = []
	g.jobs = []
	g.round = 1
	for (const i of Object.values(g.inst)) if (i.enc && ['staging', 'active', 'engaged'].includes(i.zone) ) delete g.inst[i.uid]
	g.active = null
	g.encDiscard = []
	g.encounter = Array(12).fill(id('Bloodied Courtyard'))
	for (const p of g.players) Object.assign(p, { hand: [], threat: 20 })
	const q = g.inst[g.quest!]
	const ids = IDS.filter((x) => card(x).type === 'Quest')
	Object.assign(q, { id: ids[stage - 1], side: 'B', progress: 0 })
	g.stage = stage
	g.questDeck = ids.slice(stage)
	for (const x of with_) put(g, take(g, x), 'staging')
	return g
}
const have = (g: Game, name: string) => Object.values(g.inst).find((i) => nameOf(g, i.uid) === name)!
const names = (g: Game, zone: string) => Object.values(g.inst).filter((i) => i.zone === zone).map((i) => nameOf(g, i.uid)).sort()
function effect(g: Game, name: string, kind: 'whenRevealed' | 'shadow' | 'forced', more: Partial<Job> = {}) {
	const c = card(id(name))
	const st = parseEffect(abilities(c.text, c.shadow).find((a) => a.kind === kind)!.body, { name, players: g.players.length, shadow: kind === 'shadow' })
	assert.ok(!/"manual"/.test(JSON.stringify(st)), `${name}: ${JSON.stringify(st)}`)
	g.jobs.unshift(job({ title: name, steps: st, srcId: id(name), ...more }))
	runJobs(g)
}

const staged = (g: Game, x: string) => names(g, 'staging').includes(x)
const count = (g: Game, x: string) => names(g, 'staging').filter((y) => y === x).length
/** After setup, at the start of round 1. */
const ready = (n = 1) => play(start(n), (x) => x.phase === 'planning')

test('Setup: Frodo is a prisoner under Topmost Chamber, another hero carries the Ring', () => {
	let g = start(2)
	for (let k = 0; k < 20 && g.phase === 'setup'; k++) {
		assert.ok(g.queue[0]?.kind !== 'manual', JSON.stringify(g.queue[0]))
		g = move(g, botMove(g)!)
	}
	assert.equal(g.taken?.by, have(g, 'Topmost Chamber').uid)
	assert.deepEqual(g.taken!.cards.map((i) => card(i.id).name), ['Frodo Baggins'])
	const sam = g.inst[have(g, 'Last of the Company').attachedTo!]
	assert.equal(have(g, 'The One Ring').attachedTo, sam.uid)
	assert.equal(sam.ctl, 0)
	assert.equal(ringBearer(g), sam.uid)
	assert.ok(traitsOf(g, sam.uid).includes('Ring-bearer'))
	const fellowship = Object.values(CARDS).find((c) => c.sphere === 'Fellowship' && c.type === 'Event')!.id
	assert.deepEqual(payers(g, 0, fellowship), [sam.uid])
	assert.deepEqual(names(g, 'staging'), ['The Two Watchers', 'Topmost Chamber'])
	assert.ok(g.piles['Set aside'].some((i) => card(i).name === 'Shagrat'))
	assert.equal(g.stage, 1)
	assert.match(stageBlocked(g) ?? '', /Two Watchers/)
	// twice the stage number; non-unique locations get -1
	assert.equal(stat(g, have(g, 'The Two Watchers').uid, 'threat'), 2)
	assert.equal(stat(g, have(g, 'Topmost Chamber').uid, 'threat'), 0)
})

test('The first player token stays with Last of the Company', () => {
	const g = ready(2)
	run(g, { k: 'refresh' })
	assert.equal(g.first, 0)
	g.inst[have(g, 'Last of the Company').uid].zone = 'away'
	run(g, { k: 'refresh' })
	assert.equal(g.first, 1)
})

test('Last of the Company: exhaust the Ring and raise your threat: an Orc loses the hero\'s [willpower] in [threat]', () => {
	let g = ready()
	const l = have(g, 'Last of the Company')
	const e = put(g, id('Uruk Soldier'), 'staging')
	g.inst[l.attachedTo!].mods.push({ stat: 'will', n: 0, set: 2, until: 'round' })
	const { line } = cardAbilities(g, l.uid)[0]
	const t = g.players[0].threat
	assert.equal(cantUse(g, 0, l.uid, line), null)
	g = move(g, { t: 'ability', player: 0, uid: l.uid, line })
	if (g.queue[0]?.kind === 'choose') g = move(g, { t: 'choose', uids: [e] })
	assert.ok(have(g, 'The One Ring').exhausted)
	assert.equal(g.players[0].threat, t + 1)
	assert.equal(stat(g, e, 'threat'), 1)
	assert.ok(cantUse(g, 0, l.uid, line))
})

test('Stage 1: travelling to the Watchers wakes them; every player fights them; beaten, stage 2 begins', () => {
	let g = ready(2)
	const w = have(g, 'The Two Watchers').uid
	const c = put(g, id('Torch-lit Hall'), 'staging')
	assert.ok(forbidden(g, 'leaveStaging', c))
	assert.ok(!forbidden(g, 'leaveStaging', w) && canPayTravel(g, w))
	assert.ok(!canPayTravel(g, have(g, 'Topmost Chamber').uid))
	g.queue = []
	g.jobs = []
	run(g, { k: 'phase', to: 'travel' })
	const q = g.queue[0]
	assert.ok(q?.kind === 'travel')
	assert.deepEqual(q.options, [w])
	g = move(g, { t: 'travel', uid: w })
	assert.equal(g.active, null)
	assert.deepEqual([g.inst[w].zone, g.inst[w].side], ['staging', 'B'])
	assert.equal(g.stage, 1)
	assert.ok(facing(g, w, 0) && facing(g, w, 1))
	assert.ok(attackable(g, 0).includes(w) && attackable(g, 1).includes(w))
	assert.ok(forbidden(g, 'optEngage', w))
	assert.deepEqual([stat(g, w, 'threat'), stat(g, w, 'def')], [2, 2])
	g.queue = []
	g.jobs = []
	g.encDiscard = []
	g.encounter = [id('Drawn to the Ring'), id('Wounded Uruk'), id('Winding Stairs'), id('Uruk Soldier'), id('Orc of Mordor')]
	g.inst[w].damage = 4
	go(g)
	assert.equal(g.stage, 2)
	assert.ok(g.victory.some((x) => card(x).name === 'The Two Watchers'))
	// as many enemies as players
	assert.equal(names(g, 'staging').filter((x) => ['Wounded Uruk', 'Uruk Soldier', 'Orc of Mordor'].includes(x)).length, 2)
})

test('The Two Watchers: their damage is threat', () => {
	for (const def of [true, false]) {
		const g = ready()
		const w = have(g, 'The Two Watchers')
		w.side = 'B'
		const h = heroes(g, 0)[0]
		const t = g.players[0].threat
		g.phase = 'combat'
		g.queue = []
		g.jobs = []
		run(g, { k: 'attackDamage', enemy: w.uid, player: 0, defender: def ? h.uid : null })
		assert.equal(g.inst[h.uid].damage, 0)
		assert.equal(g.queue.length, 0)
		assert.equal(g.players[0].threat, t + 5 - (def ? stat(g, h.uid, 'def') : 0))
	}
})

/** Stage 2 or 3 with the prisoner still (or no longer) in the tower. */
function tower(stage: number, n = 1): Game {
	const g = ready(n)
	g.queue = []
	g.jobs = []
	const w = have(g, 'The Two Watchers')
	delete g.inst[w.uid]
	g.victory.push(w.id)
	const ids = IDS.filter((x) => card(x).type === 'Quest')
	Object.assign(g.inst[g.quest!], { id: ids[stage - 1], side: 'B', progress: 0 })
	g.stage = stage
	g.questDeck = ids.slice(stage)
	g.encDiscard = []
	g.encounter = Array(12).fill(id('Winding Stairs'))
	for (const p of g.players) Object.assign(p, { hand: [], threat: 20 })
	return g
}

test('Stage 2: an enemy each quest phase, or it takes its copy along; Torch-lit Hall does the same', () => {
	const g = tower(2)
	g.encounter = [id('Winding Stairs'), id('Uruk Soldier'), id('Uruk Soldier'), id('Orc of Mordor')]
	run(g, { k: 'phase', to: 'quest' })
	assert.equal(count(g, 'Uruk Soldier'), 1)
	g.queue = []
	g.jobs = []
	g.phase = 'planning'
	run(g, { k: 'phase', to: 'quest' })
	assert.equal(count(g, 'Uruk Soldier'), 0)
	assert.equal(g.encDiscard.filter((x) => card(x).name === 'Uruk Soldier').length, 2)
	assert.ok(!g.queue.some((q) => q.kind === 'manual'))
	const t = put(g, id('Torch-lit Hall'), 'staging')
	g.queue = [{ kind: 'travel', options: [t] }]
	g.jobs = []
	const g2 = move(g, { t: 'travel', uid: t })
	assert.equal(count(g2, 'Orc of Mordor'), 1)
})

test('Topmost Chamber: 18 progress first, Shagrat comes, Frodo is free, then stage 3 with the Watchers back', () => {
	let g = tower(2, 2)
	const c = have(g, 'Topmost Chamber').uid
	const q = g.inst[g.quest!]
	q.progress = 17
	assert.ok(!canPayTravel(g, c))
	q.progress = 20
	go(g)
	assert.equal(g.stage, 2)
	assert.match(stageBlocked(g) ?? '', /Topmost Chamber/)
	assert.ok(canPayTravel(g, c))
	g.queue = [{ kind: 'travel', options: [c] }]
	g = move(g, { t: 'travel', uid: c })
	assert.ok(staged(g, 'Shagrat'))
	g.queue = []
	g.jobs = []
	const sam = have(g, 'Last of the Company').attachedTo!
	g.phase = 'quest'
	g.inst[c].progress = 1
	g.encounter = Array(4).fill(id('Winding Stairs'))
	go(g)
	assert.equal(g.stage, 3)
	assert.equal(g.taken, undefined)
	const f = have(g, 'Frodo Baggins')
	assert.deepEqual([f.zone, f.ctl, f.exhausted, f.damage], ['play', 0, true, 0])
	assert.equal(have(g, 'The One Ring').attachedTo, f.uid)
	assert.ok(!traitsOf(g, sam).includes('Ring-bearer'))
	assert.ok(['Last of the Company', 'Topmost Chamber'].every((x) => g.victory.some((i) => card(i).name === x)))
	assert.ok(!g.victory.some((x) => card(x).name === 'The Two Watchers'))
	const w = have(g, 'The Two Watchers')
	assert.deepEqual([w.zone, w.side, stat(g, w.uid, 'threat')], ['staging', 'A', 6])
	assert.equal(count(g, 'Winding Stairs'), 1)
	assert.equal(g.ended, undefined)
})

test('Stage 3: 12 progress, then the Watchers (+3 [threat], +3 [defense]), then out', () => {
	const g = tower(3)
	const w = put(g, id('The Two Watchers'), 'staging')
	assert.ok(forbidden(g, 'travel', w))
	g.inst[g.quest!].progress = 12
	go(g)
	assert.equal(g.ended, undefined)
	assert.ok(!forbidden(g, 'travel', w))
	g.inst[w].side = 'B'
	assert.deepEqual([stat(g, w, 'threat'), stat(g, w, 'def'), stat(g, w, 'atk')], [5, 5, 5])
	assert.ok(facing(g, w, 0))
	g.inst[w].damage = 4
	go(g)
	assert.equal((g as Game).ended?.win, true)
})

test('Shagrat: only combat damage, no allies against him, closer with every progress on the quest', () => {
	const g = tower(2)
	const s = put(g, take(g, 'Shagrat'), 'staging')
	g.jobs.push(job({ steps: [{ s: 'damage', to: { r: 'named', name: 'Shagrat' }, n: 3 }], srcId: id('Orcish Howls') }))
	runJobs(g)
	assert.equal(g.inst[s].damage, 0)
	const a = put(g, Object.values(CARDS).find((c) => c.name === 'Guard of the Citadel')!.id, 'play', { ctl: 0, owner: 0 })
	assert.ok(shuns(g, s, a) && !defenders(g, 0, s).includes(a))
	assert.ok(!shuns(g, s, heroes(g, 0)[0].uid))
	g.jobs.push(job({ steps: [{ s: 'progress', to: { r: 'quest' }, n: 5 }] }))
	runJobs(g)
	assert.equal(stat(g, s, 'eng'), 41)
	g.jobs.push(job({ steps: [{ s: 'progress', to: { r: 'quest' }, n: 2 }] }))
	runJobs(g)
	assert.equal(stat(g, s, 'eng'), 39)
	Object.assign(g.inst[s], { zone: 'engaged', ctl: 0 })
	const h = heroes(g, 0)[0]
	h.mods.push({ stat: 'atk', n: 0, set: 7, until: 'phase' })
	run(g, { k: 'playerHit', enemy: s, player: 0, attackers: [h.uid] })
	assert.equal(g.inst[s].damage, 3)
	run(g, { k: 'refresh' })
	assert.equal(stat(g, s, 'eng'), 46)
})

test('Orcish Howls: 1 damage to each enemy in the staging area; as a shadow, the Orcs fight each other', () => {
	const g = tower(2)
	const u = put(g, id('Uruk Soldier'), 'staging')
	effect(g, 'Orcish Howls', 'whenRevealed')
	assert.deepEqual([g.inst[u].damage, stat(g, u, 'threat')], [1, 4])
	for (const alone of [true, false]) {
		let t = tower(2)
		const e = put(t, id('Uruk Soldier'), 'engaged', { ctl: 0, shadows: [id('Orcish Howls')] })
		const o = alone ? 0 : put(t, id('Snaga Archer'), 'engaged', { ctl: 0 })
		const h = heroes(t, 0)[0]
		h.mods.push({ stat: 'hp', n: 9, until: 'round' })
		t.phase = 'combat'
		run(t, { k: 'enemyAttack', enemy: e, player: 0 })
		t = move(t, { t: 'defend', uid: h.uid })
		assert.equal(t.inst[h.uid].damage, alone ? 5 - stat(t, h.uid, 'def') : 0)
		// 5 against 2 [defense]: the Archer's 3 hit points
		if (!alone) assert.ok(!t.inst[o])
	}
})

test('Deep Shadows: the hand can only be discarded with 3 cards in it', () => {
	const any = Object.values(CARDS).find((c) => c.name === 'Guard of the Citadel')!.id
	for (const k of [2, 3]) {
		let g = tower(2)
		g.players[0].hand = Array(k).fill(any)
		effect(g, 'Deep Shadows', 'whenRevealed')
		assert.equal(g.queue[0]?.kind === 'ask', k === 3)
		if (k === 3) g = move(g, { t: 'answer', yes: true, pick: 0 })
		assert.equal(g.players[0].hand.length, k === 3 ? 0 : 2)
		assert.equal(count(g, 'Winding Stairs'), k === 3 ? 0 : 1)
	}
})

test('Locations: Echoing Passage, Bloodied Courtyard, Winding Stairs', () => {
	const g = tower(2)
	const u = put(g, id('Uruk Soldier'), 'staging')
	const p = put(g, id('Echoing Passage'), 'staging')
	assert.equal(stat(g, p, 'threat'), 2)
	Object.assign(g.inst[p], { zone: 'active' })
	g.active = p
	assert.equal(stat(g, u, 'def'), 4)
	g.inst[p].id = id('Winding Stairs')
	assert.deepEqual([stat(g, u, 'def'), stat(g, u, 'eng')], [2, 48])
	g.inst[p].id = id('Bloodied Courtyard')
	g.jobs.push(job({ steps: [{ s: 'addNamed', name: 'Shagrat', to: 'staging' }, { s: 'addNamed', name: 'Wounded Uruk', to: 'staging' }] }))
	g.encounter = [id('Wounded Uruk')]
	runJobs(g)
	assert.equal(have(g, 'Shagrat').damage, 0)
	assert.equal(have(g, 'Wounded Uruk').damage, 3)
	const s = put(g, id('Winding Stairs'), 'staging')
	assert.ok(canPayTravel(g, s))
	for (const h of heroes(g, 0)) h.exhausted = true
	assert.ok(!canPayTravel(g, s))
})

test('Gorbag attacks whoever he engages', () => {
	const g = tower(2, 2)
	const u = put(g, id('Gorbag'), 'staging')
	g.jobs.push(job({ steps: [{ s: 'engage', to: { r: 'named', name: 'Gorbag' }, who: 'you' }], player: 1 }))
	runJobs(g)
	const q = g.queue[0]
	assert.ok(q?.kind === 'defend' && q.enemy === u && q.player === 1)
})

test('Whole games, 1-3 players: nothing is left to do by hand', () => {
	const far: number[] = []
	for (const n of [1, 2, 3])
		for (const mode of ['Q0B.16', 'E0B.16'])
			for (const seed of [50, 60, 100]) {
				let g = newGame({ seed: seed + n, scenario: mode, mode: 'normal', players: ['coreLeadership', 'coreTactics', 'coreSpirit'].slice(0, n).map((d, k) => ({ name: `P${k + 1}`, deck: starterDeck(d) })) })
				for (let k = 0; k < 600 && !g.ended; k++) {
					const q = g.queue[0]
					if (q?.kind === 'manual') assert.ok(card(q.src ?? '').back === 'player' || IDS.every((x) => !q.title.includes(card(x).name)), `${q.title}: ${q.text}`)
					const m = botMove(g)
					assert.ok(m, `stuck: ${g.phase}`)
					g = move(g, m!)
				}
				far.push(g.stage)
			}
	assert.ok(far.some((x) => x >= 2), far.join())
})
