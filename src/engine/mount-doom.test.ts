// Mount Doom: Fortitude tests, the four stages, Gollum, The Tower of Barad-dur, the final test.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { parseEffect } from './dsl'
import { cantPlay, canPayTravel, heroes, nameOf, newGame, questTotals, ringBearer, runJobs, stageBlocked, stat, tryApply } from './engine'
import { abilities } from './text'
import type { Game, Inst, Job } from './types'

const IDS = DECKS['Q0B.18'].cards.map(([id]) => id)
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
const start = (n = 1) => play(newGame({ seed: 7, scenario: 'Q0B.18', mode: 'normal', players: ['coreLeadership', 'coreTactics', 'coreSpirit'].slice(0, n).map((d, k) => ({ name: `P${k + 1}`, deck: starterDeck(d) })) }), (x) => x.queue[0]?.kind !== 'mulligan')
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
	g.encounter = Array(12).fill(id('Plain of Gorgoroth'))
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

/** Plays on until nobody is asked anything any more. */
function settleAll(g: Game, most = 60): Game {
	for (let k = 0; k < most && g.queue.length && !g.ended; k++) {
		assert.ok(g.queue[0].kind !== 'manual', JSON.stringify(g.queue[0]))
		g = move(g, botMove(g)!)
	}
	return g
}

const fort = (g: Game, more: Partial<Job> = {}, step: object = {}) => {
	g.jobs.unshift(job({ title: 'Test', steps: [{ s: 'fort', ...step } as Job['steps'][number]], ...more }))
	runJobs(g)
}
/** Everybody commits these heroes and lets the result stand. */
const commit = (g: Game, uids: number[]) => move(g, { t: 'choose', uids })
const done = (g: Game) => move(g, { t: 'answer', yes: true, pick: 0 })

test('Setup: Frodo with the Ring, Mount Doom and the Tower, 1 chosen location for each player; Brake of Thorns does its damage', () => {
	let g = start(2)
	const first = g.queue[0]
	assert.ok(first.kind === 'assign' || first.kind === 'choose', JSON.stringify(first))
	for (let k = 0; k < 40 && g.phase !== 'planning'; k++) {
		assert.ok(g.queue[0]?.kind !== 'manual', JSON.stringify(g.queue[0]))
		g = move(g, botMove(g)!)
	}
	const f = g.inst[ringBearer(g)!]
	assert.equal(nameOf(g, f.uid), 'Frodo Baggins')
	assert.equal(f.ctl, 0)
	assert.equal(have(g, 'The One Ring').attachedTo, f.uid)
	assert.equal(names(g, 'staging').length, 4, g.log.join('\n'))
	assert.ok(names(g, 'staging').includes('Mount Doom') && names(g, 'staging').includes('The Tower of Barad-dur'))
	assert.equal(nameOf(g, g.active!), 'Brake of Thorns')
	const hurt = (p: number) => Object.values(g.inst).filter((i) => i.zone === 'play' && i.ctl === p).reduce((t, i) => t + i.damage, 0)
	assert.equal(hurt(0), Math.floor(g.players[0].threat / 10))
	assert.equal(hurt(1), Math.floor(g.players[1].threat / 10))
	assert.equal(g.stage, 1)
})

test('A Fortitude test: heroes only, X cards, more [willpower] than Eyes', () => {
	let g = at(1)
	g.players[0].threat = 34
	put(g, Object.values(CARDS).find((c) => c.name === 'Faramir' && c.type === 'Ally')!.id, 'play', { ctl: 0, owner: 0 })
	g.encounter = ['Big Uruk', 'The Lidless Eye', 'Plain of Gorgoroth', 'Orc-hold'].map(id)
	fort(g, {}, { fail: [{ s: 'threat', who: 'you', n: 10 }] })
	const q = g.queue[0]
	assert.ok(q.kind === 'choose' && q.min === 0)
	assert.deepEqual(q.options.slice().sort(), heroes(g, 0).map((h) => h.uid).sort())
	const two = heroes(g, 0).find((h) => stat(g, h.uid, 'will') === 2)!
	g = commit(g, [two.uid])
	assert.ok(g.inst[two.uid].exhausted)
	assert.equal(g.encounter.length, 1)
	const w = g.queue[0]
	// 1 + 2 + 0 Eyes against 2
	assert.ok(w.kind === 'ask' && w.window && w.cards!.length === 3 && /2 \[willpower\] against 3 Eyes/.test(w.text))
	const lost = done(structuredClone(g))
	assert.equal(lost.players[0].threat, 44)
	assert.equal(lost.players[0].fortFail, lost.round)
	// equal isn't enough
	g.inst[two.uid].mods.push({ stat: 'will', n: 1, until: 'phase' })
	assert.equal(done(structuredClone(g)).players[0].threat, 44)
	g.inst[two.uid].mods.push({ stat: 'will', n: 1, until: 'phase' })
	const won = done(g)
	assert.equal(won.players[0].threat, 34)
	assert.equal(won.players[0].fortFail, undefined)
})

test('Actions during the test: abilities and events count, and the numbers are worked out again', () => {
	let g = at(1)
	g.phase = 'planning'
	g.encounter = ['Big Uruk', 'Orc-hold', 'Orc-hold'].map(id)
	const faramir = put(g, Object.values(CARDS).find((c) => c.name === 'Faramir' && c.type === 'Ally' && c.pack === 'Core Set')!.id, 'play', { ctl: 0, owner: 0 })
	fort(g)
	const two = heroes(g, 0).find((h) => stat(g, h.uid, 'will') === 2)!
	g = commit(g, [two.uid])
	assert.match((g.queue[0] as { text: string }).text, /2 \[willpower\] against 2 Eyes.*fails/)
	g = move(g, { t: 'ability', player: 0, uid: faramir, line: 0 })
	assert.equal(g.queue.length, 1)
	assert.match((g.queue[0] as { text: string }).text, /3 \[willpower\] against 2 Eyes.*passed/)
	// an event too
	g.players[0].hand = [Object.values(CARDS).find((c) => c.name === 'For Gondor!' && c.pack === 'Core Set')!.id]
	for (const h of heroes(g, 0)) h.res = 3
	g = move(g, { t: 'play', player: 0, hand: 0 })
	assert.equal(g.players[0].hand.length, 0)
	assert.equal((g.queue[0] as { window?: boolean }).window, true)
	g = done(g)
	assert.equal(g.players[0].fortFail, undefined)
})

test('Brake of Thorns, the exhausted Ring and an empty encounter deck', () => {
	let g = at(1, 1, 'Brake of Thorns')
	assert.equal(stat(g, have(g, 'Brake of Thorns').uid, 'threat'), 3)
	have(g, 'The One Ring').exhausted = true
	g.encounter = [id('Drawn to the Ring')]
	g.encDiscard = [id('Drawn to the Ring')]
	for (const h of heroes(g, 0)) h.exhausted = true
	fort(g, {}, { ring: 2 })
	assert.match((g.queue[0] as { text: string }).text, /0 \[willpower\] against 3 Eyes \(3 added\)/)
	assert.equal(g.encDiscard.length + g.encounter.length, 2)
	g = done(g)
	assert.equal(g.players[0].fortFail, 1)
})

test('Gollum discarded for a test: he engages the first player and the card with the most Eyes is ignored', () => {
	const g = at(1)
	g.players[0].threat = 30
	g.encounter = ['Gollum', 'The Lidless Eye', 'Big Uruk', 'Orc-hold'].map(id)
	for (const h of heroes(g, 0)) h.exhausted = true
	fort(g)
	assert.deepEqual(names(g, 'engaged'), ['Gollum'])
	assert.match((g.queue[0] as { text: string }).text, /against 1 Eye/)
	assert.ok(!g.encDiscard.some((x) => card(x).name === 'Gollum'))
})

test('The first treachery in a quest phase gains surge and can\'t be cancelled', () => {
	const g = at(1)
	g.phase = 'staging'
	const will = Object.values(CARDS).find((c) => c.name === 'A Test of Will')!.id
	g.players[0].hand = [will]
	const eowyn = put(g, Object.values(CARDS).find((c) => c.name === 'Éowyn' && c.type === 'Hero')!.id, 'play', { ctl: 0, owner: 0, res: 5 })
	void eowyn
	g.encounter = ['Foul Fumes', 'Plain of Gorgoroth', 'Foul Fumes', 'Plain of Gorgoroth', 'Plain of Gorgoroth', 'Plain of Gorgoroth', 'Plain of Gorgoroth'].map(id)
	g.jobs = [job({ sys: { k: 'reveal', player: 0 } })]
	runJobs(g)
	assert.notEqual(g.queue[0].kind, 'offer')
	assert.ok(g.jobs.some((j) => j.sys?.k === 'reveal'))
	const h = structuredClone(g)
	h.queue = []
	h.jobs = [job({ sys: { k: 'reveal', player: 0 } })]
	h.encounter = ['Foul Fumes', 'Plain of Gorgoroth', 'Plain of Gorgoroth', 'Plain of Gorgoroth'].map(id)
	runJobs(h)
	assert.equal(h.queue[0].kind, 'offer')
	assert.ok(!h.jobs.some((j) => j.sys?.k === 'reveal'))
})

test('Stage 2: travel to Mordor Road; a passed test is a resource, a failed one an enemy; on to stage 3', () => {
	let g = at(1)
	g.encounter = [...['Mordor Road'].map(id), ...Array(12).fill(id('Plain of Gorgoroth'))]
	g.inst[g.quest!].progress = 8
	go(g)
	g = settleAll(g)
	assert.equal(g.stage, 2)
	assert.equal(nameOf(g, g.active!), 'Mordor Road')
	delete g.inst[g.active!]
	g.active = null
	g.phase = 'staging'
	const q = g.inst[g.quest!]
	const frodo = g.inst[ringBearer(g)!]
	const quest = (x: Game) => {
		for (const h of heroes(x, 0)) Object.assign(h, { committed: true, exhausted: false })
		run(x, { k: 'questResolve' })
	}
	const bad = structuredClone(g)
	bad.encounter = ['Orc Captain', 'Orc Captain', 'Little Snuffler', 'Big Uruk'].map(id)
	quest(bad)
	let b = move(bad, { t: 'choose', uids: [] })
	b = move(b, { t: 'answer', yes: true, pick: 0 })
	assert.ok(names(b, 'engaged').includes('Little Snuffler'))
	assert.equal(b.inst[q.uid].res, 0)
	quest(g)
	assert.equal(g.queue[0].kind, 'choose')
	g = move(g, { t: 'choose', uids: [frodo.uid] })
	g = move(g, { t: 'answer', yes: true, pick: 0 })
	for (let k = 0; k < 12 && g.stage === 2; k++) g = move(g, botMove(g)!)
	assert.equal(g.stage, 3)
})

test('Stage 3: a failed test keeps the round to 5 progress; it ends at Mount Doom, after the Travel tests', () => {
	let g = at(3, 1, 'Mount Doom')
	const md = have(g, 'Mount Doom').uid
	g.players[0].threat = 41
	assert.equal(stat(g, md, 'threat'), 4)
	g.phase = 'planning'
	g.encounter = Array(20).fill(id('Foul Fumes'))
	g.jobs = [job({ sys: { k: 'phase', to: 'quest', done: true } })]
	runJobs(g)
	g = move(g, { t: 'choose', uids: [] })
	g = move(g, { t: 'answer', yes: true, pick: 0 })
	const q = g.inst[g.quest!]
	g.queue = []
	g.jobs = [job({ steps: [{ s: 'progress', to: { r: 'quest' }, n: 9 }] })]
	runJobs(g)
	assert.equal(q.progress, 5)
	assert.equal(canPayTravel(g, md), false)
	q.progress = 20
	go(g)
	assert.equal(g.stage, 3)
	assert.match(stageBlocked(g) ?? '', /Mount Doom has to be the active location/)
	assert.equal(canPayTravel(g, md), true)
	g.phase = 'travel'
	g.queue = [{ kind: 'travel', options: [md] }]
	const enemies = ['Big Uruk', ...Array(12).fill('Plain of Gorgoroth')]
	g.encounter = enemies.map(id)
	g = move(g, { t: 'travel', uid: md })
	assert.equal(g.stage, 3)
	g = move(g, { t: 'choose', uids: [] })
	g = move(g, { t: 'answer', yes: true, pick: 0 })
	// 1 Eye against nobody: +9 threat, then stage 4 with an enemy for each player
	assert.equal(g.players[0].threat, 50)
	assert.equal(g.players[0].out, undefined)
	assert.equal(g.stage, 4)
	assert.ok(names(g, 'staging').includes('Big Uruk'))
})

test('Stage 4: no allies, nothing cancelled; Mount Doom explored is the last test', () => {
	const g = at(4, 2)
	const md = put(g, id('Mount Doom'), 'active')
	g.active = md
	g.phase = 'planning'
	const ally = Object.values(CARDS).find((c) => c.name === 'Guard of the Citadel')!.id
	g.players[0].hand = [ally]
	for (const h of heroes(g, 0)) h.res = 5
	assert.match(cantPlay(g, 0, 0) ?? '', /can’t enter play/)
	g.jobs = [job({ steps: [{ s: 'cancel', what: 'wr' }] }), job({ fx: 'wr', steps: [{ s: 'threat', who: 'you', n: 3 }], srcId: id('Foul Fumes') })]
	runJobs(g)
	assert.equal(g.players[0].threat, 23)
	g.inst[md].progress = 9
	g.encounter = Array(12).fill(id('Plain of Gorgoroth'))
	go(g)
	assert.equal(g.queue[0].kind, 'choose')
	const lose = move(move(structuredClone(g), { t: 'choose', uids: [] }), { t: 'answer', yes: true, pick: 0 })
	assert.equal(lose.ended?.win, false)
	const c = move(g, { t: 'choose', uids: [ringBearer(g)!] })
	// 2 for the threat, 1 more for each player
	assert.equal((c.queue[0] as { cards: string[] }).cards.length, 4)
	const win = move(c, { t: 'answer', yes: true, pick: 0 })
	assert.equal(win.ended?.win, true)
})

test('Mordor Road and Plain of Gorgoroth: [threat]; the Plain\'s Travel test', () => {
	let g = at(1, 2, 'Mordor Road', 'Big Uruk')
	const pl = put(g, id('Plain of Gorgoroth'), 'staging')
	const ally = Object.values(CARDS).find((c) => c.name === 'Guard of the Citadel')!.id
	for (let k = 0; k < 3; k++) put(g, ally, 'play', { ctl: 1, owner: 1 })
	put(g, ally, 'play', { ctl: 0, owner: 0 })
	assert.equal(stat(g, have(g, 'Mordor Road').uid, 'threat'), 4)
	assert.equal(stat(g, pl, 'threat'), 2)
	g.phase = 'travel'
	g.queue = [{ kind: 'travel', options: [pl] }]
	g.encounter = Array(9).fill(id('Foul Fumes'))
	g = move(g, { t: 'travel', uid: pl })
	g = move(g, { t: 'choose', uids: [] })
	g = move(g, { t: 'answer', yes: true, pick: 0 })
	assert.deepEqual(g.players.map((p) => p.threat), [24, 24])
	assert.equal(stat(g, pl, 'threat'), 4)
	assert.ok(questTotals(g).threat >= 4)
})

test('Ringwraith of Sauron, Heavy and Tired, Foul Fumes, Orc Captain', () => {
	let g = at(1, 2, 'Ringwraith of Sauron')
	const [a, b] = [heroes(g, 0), heroes(g, 1)]
	effect(g, 'Heavy and Tired', 'whenRevealed')
	const ht = have(g, 'Heavy and Tired')
	// the Ring-bearer has the only attachment
	assert.equal(ht.attachedTo, ringBearer(g))
	assert.ok(g.inst[ht.attachedTo!].exhausted)
	g.inst[ht.attachedTo!].exhausted = false
	g.encounter = Array(20).fill(id('Foul Fumes'))
	fort(g, { player: 0 })
	assert.ok(!(g.queue[0] as { options: number[] }).options.includes(ht.attachedTo!))
	g = move(g, { t: 'choose', uids: [] })
	g = move(g, { t: 'answer', yes: true, pick: 0 })
	const w = have(g, 'Ringwraith of Sauron')
	assert.equal(w.zone, 'engaged')
	assert.equal(w.ctl, 0)
	assert.ok(g.queue.some((q) => q.kind === 'defend'))
	g = settleAll(g)
	assert.ok(!Object.values(g.inst).some((i) => nameOf(g, i.uid) === 'Heavy and Tired'))
	assert.ok(have(g, 'The One Ring').attachedTo != null)
	// Foul Fumes: only the player who fails takes the damage
	g = at(1, 2)
	g.encounter = ['Plain of Gorgoroth', 'Plain of Gorgoroth', 'Big Uruk', 'Big Uruk', ...Array(5).fill('Orc-hold')].map(id)
	effect(g, 'Foul Fumes', 'whenRevealed')
	g = move(g, { t: 'choose', uids: [ringBearer(g)!] })
	g = move(g, { t: 'answer', yes: true, pick: 0 })
	g = move(g, { t: 'choose', uids: [] })
	g = move(g, { t: 'answer', yes: true, pick: 0 })
	assert.ok(heroes(g, 0).every((h) => h.damage === 0 && h.blank == null))
	assert.ok(heroes(g, 1).every((h) => h.damage === 1 && h.blank === g.round))
	void a
	void b
})

test('The Tower of Barad-dur: no +1 in the refresh phase, but 1 for each non-[fellowship] character', () => {
	const g = at(1, 2, 'The Tower of Barad-dur')
	put(g, Object.values(CARDS).find((c) => c.name === 'Guard of the Citadel')!.id, 'play', { ctl: 1, owner: 1 })
	g.phase = 'refresh'
	run(g, { k: 'refresh' })
	const own = (p: number) => Object.values(g.inst).filter((i) => i.zone === 'play' && i.ctl === p && card(i.id).sphere !== 'Fellowship').length
	assert.ok(own(1) > 0)
	assert.deepEqual(g.players.map((p) => p.threat), [20 + own(0), 20 + own(1)])
})

test('Shadow effects: The Lidless Eye and “Wicked Master!”', () => {
	const g = at(1)
	const e = put(g, id('Big Uruk'), 'engaged', { ctl: 0 })
	g.combat = { player: 0, enemies: [], stage: 'enemy' }
	effect(g, 'The Lidless Eye', 'shadow', { attack: e, fx: 'shadow' })
	assert.equal(stat(g, e, 'atk'), 5)
	g.players[0].fortFail = g.round
	effect(g, 'The Lidless Eye', 'shadow', { attack: e, fx: 'shadow' })
	assert.equal(stat(g, e, 'atk'), 7)
	g.encounter = [id('Gollum'), ...g.encounter]
	effect(g, '“Wicked Master!”', 'whenRevealed')
	const s = settleAll(g)
	assert.ok(names(s, 'engaged').includes('Gollum'))
})
