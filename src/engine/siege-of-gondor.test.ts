// The Siege of Gondor: The Corsair Fleet, the Ships, the Corsairs, healing at the Port of Pelargir.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { parseEffect } from './dsl'
import { forbidden } from './rules'
import { hasKw, heroes, nameOf, newGame, runJobs, stageBlocked, stat, tryApply } from './engine'
import { abilities } from './text'
import type { Game, Inst, Job } from './types'

const IDS = DECKS['Q0B.14'].cards.map(([id]) => id)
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
const start = (n = 1) => play(newGame({ seed: 7, scenario: 'Q0B.14', mode: 'normal', players: ['coreLeadership', 'coreTactics', 'coreSpirit'].slice(0, n).map((d, k) => ({ name: `P${k + 1}`, deck: starterDeck(d) })) }), (x) => x.queue[0]?.kind !== 'mulligan')
/** A quiet table: the Fleet and the Great Ship, no other encounter cards. */
function at(n = 1): Game {
	const g = start(n)
	g.queue = []
	g.jobs = []
	g.round = 1
	for (const i of Object.values(g.inst)) if (i.enc && ['staging', 'active', 'engaged'].includes(i.zone) && !/Fleet|Great/.test(nameOf(g, i.uid))) delete g.inst[i.uid]
	g.active = null
	g.encDiscard = []
	g.encounter = Array(12).fill(id('Port of Pelargir'))
	for (const p of g.players) Object.assign(p, { hand: [], threat: 20 })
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


test('Setup: the Fleet, the Great Corsair Ship and a Ship for each player', () => {
	const g = play(start(2), (x) => x.phase === 'planning')
	const s = names(g, 'staging')
	assert.equal(s.length, 4)
	assert.ok(s.includes('The Corsair Fleet') && s.includes('Great Corsair Ship'))
	assert.equal(s.filter((x) => /Galley|Dromon/.test(x)).length, 2)
	assert.ok(!g.queue.some((q) => q.kind === 'ask' && /by hand/i.test(q.title)))
})

test('The Corsair Fleet: 1 resource each staging step, then a card or that much damage; the Ship has that [threat]', () => {
	let g = at(2)
	const fleet = have(g, 'The Corsair Fleet')
	const ship = have(g, 'Great Corsair Ship').uid
	fleet.res = 1
	assert.equal(stat(g, ship, 'threat'), 1)
	g.phase = 'quest'
	g.encounter = Array(12).fill(id('Pelargir Quays'))
	run(g, { k: 'phase', to: 'staging' })
	assert.equal(g.inst[fleet.uid].res, 2)
	assert.equal(stat(g, ship, 'threat'), 2)
	assert.ok(g.queue[0].kind === 'ask' && g.queue[0].player === 0)
	g = move(g, { t: 'answer', yes: true, pick: 1 })
	const q = g.queue[0]
	assert.ok(q.kind === 'assign' && q.n === 2 && q.player === 0)
	const h = heroes(g, 0)[0].uid
	g = move(g, { t: 'assign', uids: [h, h] })
	assert.equal(g.inst[h].damage, 2)
	assert.ok(g.queue[0].kind === 'ask' && g.queue[0].player === 1)
	g = move(g, { t: 'answer', yes: true, pick: 0 })
	// 1 for the choice, 2 for the staging step
	assert.equal(names(g, 'staging').filter((x) => x === 'Pelargir Quays').length, 3)
})

test('Driven to the Brink: the quest phase ends without resolving, or damage among questing characters', () => {
	const g = at()
	put(g, id('Port of Pelargir'), 'staging')
	const fleet = have(g, 'The Corsair Fleet')
	fleet.res = 3
	const [a, b] = heroes(g, 0).map((h) => h.uid)
	g.phase = 'staging'
	g.inst[a].committed = true
	g.jobs = [job({ sys: { k: 'body', phase: 'staging' } })]
	effect(g, 'Driven to the Brink', 'whenRevealed')
	assert.equal(g.queue[0].kind, 'ask')
	const threat = g.players[0].threat
	const end = move(g, { t: 'answer', yes: true, pick: 0 })
	assert.equal(end.phase, 'travel')
	assert.deepEqual([end.players[0].threat, end.encounter.length, end.inst[end.quest!].progress], [threat, 12, 0])
	const hurt = move(g, { t: 'answer', yes: true, pick: 1 })
	const q = hurt.queue[0]
	assert.ok(q.kind === 'assign' && q.n === 3)
	assert.deepEqual(q.kind === 'assign' && q.options, [a])
	assert.ok(!(q.kind === 'assign' && q.options.includes(b)))
	// nobody is questing: the phase ends
	const h = at()
	h.phase = 'staging'
	effect(h, 'Driven to the Brink', 'whenRevealed')
	assert.notEqual(h.phase, 'staging')
})

test('Raiding the Coasts: 3 [threat], or the attachment that costs the most; without one no choice', () => {
	let g = at(2)
	g.phase = 'staging'
	const att = (cost: number) => Object.values(CARDS).find((c) => c.type === 'Attachment' && c.back === 'player' && Number(c.cost) === cost)!.id
	const host = heroes(g, 0)[0].uid
	const cheap = put(g, att(1), 'attached', { attachedTo: host, ctl: 0, owner: 0 })
	const dear = put(g, att(3), 'attached', { attachedTo: host, ctl: 0, owner: 0 })
	effect(g, 'Raiding the Coasts', 'whenRevealed')
	assert.ok(g.queue[0].kind === 'ask' && g.queue[0].player === 0)
	g = move(g, { t: 'answer', yes: true, pick: 1 })
	assert.deepEqual([!!g.inst[cheap], !!g.inst[dear]], [true, false])
	// the second player has none
	assert.deepEqual([g.stagingBonus, g.queue.length], [3, 0])
})

test('Pelargir Quays: with the 4th damage it is discarded and 4 damage is dealt out', () => {
	const g = at()
	const quays = put(g, id('Pelargir Quays'), 'staging', { damage: 2 })
	effect(g, 'Pelargir Quays', 'forced', { src: quays })
	assert.deepEqual([g.inst[quays].damage, g.queue.length], [3, 0])
	effect(g, 'Pelargir Quays', 'forced', { src: quays })
	assert.equal(g.inst[quays], undefined)
	assert.ok(g.queue[0].kind === 'assign' && g.queue[0].n === 4)
})

test('Port of Pelargir: 1 damage healed from each character each round, while in the staging area', () => {
	const g = at()
	const port = put(g, id('Port of Pelargir'), 'staging')
	const [a, b] = heroes(g, 0)
	a.damage = b.damage = 3
	const heal = (uid: number, n: number) => {
		g.jobs.push(job({ steps: [{ s: 'heal', to: { r: 'that' }, n }], that: [uid] }))
		runJobs(g)
	}
	heal(a.uid, 2)
	heal(a.uid, 1)
	heal(b.uid, 1)
	assert.deepEqual([a.damage, b.damage], [2, 2])
	g.round++
	heal(a.uid, 2)
	assert.equal(a.damage, 1)
	g.inst[port].zone = 'active'
	heal(b.uid, 2)
	assert.equal(b.damage, 0)
})

test('Great Corsair Ship: 3 Ships in the victory display to travel, one Corsair Captain; exploring it wins', () => {
	let g = at(2)
	const ship = have(g, 'Great Corsair Ship').uid
	assert.ok(forbidden(g, 'travel', ship))
	g.inst[g.quest!].progress = 20
	go(g)
	assert.equal(g.ended, undefined)
	assert.ok(stageBlocked(g))
	g.victory = [id('Umbar War Galley'), id('Corsair Dromon'), id('Corsair Dromon')]
	assert.ok(!forbidden(g, 'travel', ship))
	g.encounter = ['Corsair Captain', 'Corsair Captain', 'Haradrim Pirate', 'Port of Pelargir'].map(id)
	g.phase = 'travel'
	g.queue = [{ kind: 'travel', options: [ship] }]
	g = move(g, { t: 'travel', uid: ship })
	const q = g.queue[0]
	assert.deepEqual(q.kind === 'search' && q.cards.map((x) => card(x).name), ['Corsair Captain', 'Corsair Captain'])
	assert.notEqual(tryApply(g, { t: 'search', picks: [] }).err, null)
	g = move(g, { t: 'search', picks: [0] })
	const q2 = g.queue[0]
	assert.ok(q2.kind === 'search' && q2.player === 1)
	assert.deepEqual(q2.kind === 'search' && q2.cards.map((x) => card(x).name).sort(), ['Corsair Captain', 'Haradrim Pirate'])
	g = move(g, { t: 'search', picks: [q2.kind === 'search' ? q2.cards.indexOf(id('Haradrim Pirate')) : 0] })
	assert.ok(names(g, 'staging').includes('Corsair Captain') && names(g, 'staging').includes('Haradrim Pirate'))
	// a Ship is active: the Captain comes at 19 and attacks
	assert.equal(stat(g, have(g, 'Corsair Captain').uid, 'eng'), 19)
	g.queue = []
	g.jobs = []
	g.inst[ship].progress = 5
	go(g)
	assert.equal(g.ended?.win, true)
})

test('Corsair Captain attacks when engaging you, only while a Ship is active', () => {
	for (const loc of ['Corsair Dromon', 'Port of Pelargir']) {
		let g = at()
		g.active = put(g, id(loc), 'active')
		const foe = put(g, id('Corsair Captain'), 'staging')
		g.phase = 'encounter'
		g.jobs.push(job({ steps: [{ s: 'engage', to: { r: 'that' }, who: 'you' }], that: [foe] }))
		runJobs(g)
		assert.equal(g.inst[foe].zone, 'engaged')
		assert.equal(g.queue[0]?.kind === 'defend', loc === 'Corsair Dromon')
		assert.equal(hasKw(g, foe, 'Archery'), loc === 'Corsair Dromon')
	}
})

test('Aragorn: sentinel and no exhausting to quest with an Artifact attached', () => {
	const g = at()
	const a = heroes(g, 0).find((h) => card(h.id).sphere === 'Fellowship')!.uid
	assert.deepEqual([hasKw(g, a, 'Sentinel'), forbidden(g, 'tireQuest', a)], [false, false])
	put(g, Object.values(CARDS).find((c) => c.type === 'Attachment' && /Artifact\./.test(c.traits ?? '') && !/hero/i.test(c.kw ?? ''))!.id, 'attached', { attachedTo: a, ctl: 0, owner: 0 })
	assert.deepEqual([hasKw(g, a, 'Sentinel'), forbidden(g, 'tireQuest', a)], [true, true])
})
