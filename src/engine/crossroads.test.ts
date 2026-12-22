// Journey to the Cross-roads: the cards under The Cross-roads and The Black Gate, the Harad enemies, Nightmare.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { parseEffect } from './dsl'
import { canPayTravel, characters, heroes, nameOf, newGame, runJobs, stat, stageBlocked, tryApply } from './engine'
import { abilitiesOf, forbidden } from './rules'
import { abilities } from './text'
import type { Game, Inst, Job } from './types'

const IDS = [...DECKS['Q0B.11'].cards, ...DECKS['N0B.11'].cards].map(([id]) => id)
const id = (name: string) => IDS.find((x) => card(x).name === name && !/Nightmare|Rules/.test(card(x).type))!
const CROSS = 'Under The Cross-roads'
const GATE = 'Under The Black Gate'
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
function play(g: Game, until: (g: Game) => boolean, most = 300): Game {
	for (let k = 0; k < most && !until(g); k++) g = move(g, botMove(g)!)
	assert.ok(until(g))
	return g
}
const inStaging = (g: Game) => Object.values(g.inst).filter((i) => i.zone === 'staging').map((i) => nameOf(g, i.uid))
const the = (g: Game, name: string) => Object.values(g.inst).find((i) => nameOf(g, i.uid) === name)!
const start = (n = 1, sc = 'Q0B.11') => play(newGame({ seed: 7, scenario: sc, mode: sc[0] === 'N' ? 'nightmare' : 'normal', players: ['coreLeadership', 'coreTactics', 'coreSpirit'].slice(0, n).map((d, k) => ({ name: `P${k + 1}`, deck: starterDeck(d) })) }), (x) => x.phase === 'planning')
/** The table with only the quest, The Black Gate and The Cross-roads; harmless cards on top of the encounter deck. */
function at(n = 1, sc = 'Q0B.11'): Game {
	const g = start(n, sc)
	g.queue = []
	g.jobs = []
	for (const i of Object.values(g.inst)) if (i.enc && ['staging', 'active', 'engaged'].includes(i.zone) && !['The Black Gate', 'The Cross-roads'].includes(nameOf(g, i.uid)) && card(i.id).type !== 'Nightmare') delete g.inst[i.uid]
	g.active = null
	g.encDiscard = []
	g.encounter = Array(12).fill(id('Ithilien Woods'))
	for (const p of g.players) p.hand = []
	return g
}
function effect(g: Game, name: string, kind: 'whenRevealed' | 'shadow', more: Partial<Job> = {}) {
	const c = card(id(name))
	const st = parseEffect(abilities(c.text, c.shadow).find((a) => a.kind === kind)!.body, { name, players: g.players.length, shadow: kind === 'shadow' })
	assert.ok(!/"(manual|if)"/.test(JSON.stringify(st)), `${name}: ${JSON.stringify(st)}`)
	g.jobs.unshift(job({ title: name, steps: st, srcId: id(name), ...more }))
	runJobs(g)
}

test('Setup: 9 Men of Harad under The Cross-roads, each other player adds a different non-unique location', () => {
	const solo = start(1)
	assert.equal(solo.piles[CROSS].length, 9)
	assert.ok(!solo.piles['Encounter deck 2'])
	assert.deepEqual(inStaging(solo).sort(), ['The Black Gate', 'The Cross-roads'])
	assert.equal(stat(solo, the(solo, 'The Cross-roads').uid, 'threat'), 0)
	const three = start(3)
	const locs = inStaging(three).filter((x) => !/^The (Black|Cross)/.test(x))
	assert.equal(locs.length, 2)
	assert.equal(new Set(locs).size, 2)
	assert.ok(!locs.includes('Henneth Annun'))
	assert.ok(!three.log.some((l) => /by hand/i.test(l)))
})

test('Nightmare: a Southron Warrior per player is shuffled in too', () => {
	const g = start(2, 'N0B.11')
	assert.equal(g.piles[CROSS].length, 11)
	assert.equal(g.piles[CROSS].filter((x) => card(x).name === 'Southron Warrior').length, 2)
	assert.equal(g.piles['Set aside'].filter((x) => card(x).name === 'Southron Warrior').length, 2)
})

test('Stage 1B: the top card under The Cross-roads is revealed at the beginning of the quest phase', () => {
	const g = at(1)
	const top = g.piles[CROSS][0]
	run(g, { k: 'phase', to: 'quest', done: true })
	assert.equal(g.piles[CROSS].length, 8)
	assert.ok(Object.values(g.inst).some((i) => i.id === top && i.zone === 'staging'))
	assert.equal(stat(g, the(g, 'The Cross-roads').uid, 'threat'), 1)
	assert.equal(g.encounter.length, 12, 'not from the encounter deck')
})

test('The Black Gate takes the Harad enemies in the staging area; players + 3 cards there lose the game', () => {
	const g = at(1)
	const far = put(g, id('Man of Harad'), 'staging')
	const near = put(g, id('Man of Harad'), 'engaged', { ctl: 0 })
	run(g, { k: 'phase', to: 'quest' })
	assert.ok(!g.inst[far] && g.inst[near])
	assert.equal(g.piles[GATE].length, 1)
	assert.ok(!g.ended)
	const h = at(1)
	h.piles[GATE] = Array(2).fill(id('Man of Harad'))
	put(h, id('Man of Harad'), 'staging')
	put(h, id('Captain of Harad'), 'staging')
	run(h, { k: 'phase', to: 'quest' })
	assert.equal((h as Game).ended?.win, false)
	const two = at(2)
	two.piles[GATE] = Array(4).fill(id('Man of Harad'))
	run(two, { k: 'mire' })
	assert.ok(!two.ended)
})

test('The Cross-roads: closed until nothing is under it and 20 progress is on 1B; exploring it wins', () => {
	const g = at(1)
	const u = the(g, 'The Cross-roads').uid
	const q = g.inst[g.quest!]
	q.progress = 25
	assert.ok(forbidden(g, 'travel', u), '9 cards under it')
	runJobs(g)
	run(g, { k: 'mire' })
	assert.ok(stageBlocked(g) && !g.ended && g.quest === q.uid, 'the stage itself is never defeated')
	g.piles[CROSS] = []
	assert.ok(!forbidden(g, 'travel', u))
	assert.equal(stat(g, u, 'threat'), 9)
	q.progress = 19
	assert.ok(forbidden(g, 'travel', u))
	Object.assign(g.inst[u], { zone: 'active', progress: 9 })
	g.active = u
	run(g, { k: 'mire' })
	assert.equal((g as Game).ended?.win, true)
	assert.ok(g.victory.includes(id('The Cross-roads')))
})

test('Henneth Annun: no encounter or combat phase, and the Forced effects of 1B and The Black Gate are ignored', () => {
	const g = at(1)
	g.active = put(g, id('Henneth Annun'), 'active')
	const foe = put(g, id('Man of Harad'), 'staging')
	run(g, { k: 'phase', to: 'quest' })
	assert.ok(g.inst[foe])
	assert.equal(g.piles[CROSS].length, 9)
	const h = at(1)
	h.active = put(h, id('Henneth Annun'), 'active')
	h.players[0].threat = 45
	const f2 = put(h, id('Man of Harad'), 'staging')
	h.phase = 'travel'
	h.queue = []
	run(h, { k: 'phase', to: 'encounter', done: true })
	assert.equal(h.inst[f2].zone, 'staging')
	assert.ok(h.log.some((l) => /encounter phase is skipped/.test(l)) && h.log.some((l) => /combat phase is skipped/.test(l)))
})

test('Travel costs: a card under The Cross-roads, an enemy to engage', () => {
	const g = at(1)
	const road = put(g, id('Southward Road'), 'staging')
	const hills = put(g, id('Foothills of Ephel Duath'), 'staging')
	assert.ok(canPayTravel(g, road))
	assert.ok(!canPayTravel(g, hills))
	put(g, id('Man of Harad'), 'staging')
	assert.ok(canPayTravel(g, hills))
	g.phase = 'travel'
	g.queue = [{ kind: 'travel', options: [road] }]
	const after = move(g, { t: 'travel', uid: road })
	assert.equal(after.piles[CROSS].length, 8)
	g.piles[CROSS] = []
	assert.ok(!canPayTravel(g, road))
})

test('Southward Road: a second optional engagement, unless the first is passed', () => {
	const g = at(1)
	g.active = put(g, id('Southward Road'), 'active')
	g.players[0].threat = 20
	const foes = [1, 2, 3].map(() => put(g, id('Haradrim Archer'), 'staging'))
	run(g, { k: 'phase', to: 'encounter', done: true })
	assert.equal(g.queue.filter((q) => q.kind === 'optEngage').length, 2)
	assert.equal(tryApply(g, { t: 'engage', uid: null }).g.queue.filter((q) => q.kind === 'optEngage').length, 0)
	const one = move(g, { t: 'engage', uid: foes[0] })
	const again = play(one, (x) => x.queue[0]?.kind === 'optEngage')
	assert.deepEqual((again.queue[0] as { options: number[] }).options, foes.slice(1))
})

test('Oliphaunt: no more than 3 damage each round', () => {
	const g = at(1)
	g.round = 5
	const o = put(g, id('Oliphaunt'), 'engaged', { ctl: 0 })
	const hit = (n: number) => {
		g.jobs.push(job({ steps: [{ s: 'damage', to: { r: 'each', f: { type: 'enemy' } }, n }] }))
		runJobs(g)
	}
	hit(2)
	hit(5)
	assert.equal(g.inst[o].damage, 3)
	g.round = 6
	hit(5)
	assert.equal(g.inst[o].damage, 6)
	assert.ok(forbidden(g, 'attach', o))
})

test('Captain of Harad: +1 attack and -10 engagement cost for every Harad enemy', () => {
	const g = at(1)
	const c = put(g, id('Captain of Harad'), 'staging')
	const m = put(g, id('Man of Harad'), 'staging')
	g.jobs.push(job({ steps: [{ s: 'engage', to: { r: 'named', name: 'Captain of Harad' }, who: 'you' }] }))
	runJobs(g)
	assert.equal(g.inst[c].zone, 'engaged')
	assert.deepEqual([stat(g, m, 'atk'), stat(g, m, 'eng')], [4, 26])
})

test("The Dark Lord's Summons: the lowest Harad enemy to the gate, or the top card engages you; only what can be done", () => {
	const g = at(1)
	const top = g.piles[CROSS][0]
	effect(g, "The Dark Lord's Summons", 'whenRevealed')
	assert.equal(g.piles[CROSS].length, 8, 'nothing engaged: no choice')
	assert.ok(Object.values(g.inst).some((i) => i.id === top && i.zone === 'engaged' && i.ctl === 0))
	let h = at(1)
	const weak = put(h, id('Man of Harad'), 'engaged', { ctl: 0 })
	const strong = put(h, id('Captain of Harad'), 'engaged', { ctl: 0 })
	effect(h, "The Dark Lord's Summons", 'whenRevealed')
	assert.equal(h.queue[0]?.kind, 'ask')
	h = move(h, { t: 'answer', yes: true, pick: 0 })
	assert.ok(!h.inst[weak] && h.inst[strong])
	assert.equal(h.piles[GATE].length, 1)
	const none = at(1)
	none.piles[CROSS] = []
	effect(none, "The Dark Lord's Summons", 'whenRevealed')
	assert.equal(none.queue.length, 0)
})

test('Fierce Southrons: one enemy to the gate and another card, or they all attack', () => {
	const make = () => {
		const g = at(1)
		const a = put(g, id('Man of Harad'), 'staging')
		const b = put(g, id('Captain of Harad'), 'staging')
		effect(g, 'Fierce Southrons', 'whenRevealed')
		return { g, a, b }
	}
	const one = make()
	const g = move(one.g, { t: 'answer', yes: true, pick: 0 })
	assert.ok(!g.inst[one.a] && g.inst[one.b])
	assert.equal(g.encounter.length, 11)
	const two = make()
	const h = move(two.g, { t: 'answer', yes: true, pick: 1 })
	assert.ok(h.queue.some((q) => q.kind === 'defend'))
	assert.equal(h.jobs.filter((j) => j.sys?.k === 'enemyAttack').length, 1, 'the other one attacks next')
})

test('Shadows: Marching Up the Road, Arrows Thick in the Air, Hills of Ithilien', () => {
	const g = at(1)
	const foe = put(g, id('Man of Harad'), 'engaged', { ctl: 0 })
	const st = (name: string) => parseEffect(abilities('', card(id(name)).shadow).find((a) => a.kind === 'shadow')!.body, { name, players: 1, shadow: true })
	assert.deepEqual(st('Marching Up the Road')[1], { s: 'after', kill: 'character', then: [{ s: 'gate', to: { r: 'attacker' } }] })
	const arrows = st('Arrows Thick in the Air')[0]
	assert.ok(arrows.s === 'options' && arrows.opts[1][0].s === 'extraAttack')
	effect(g, 'Arrows Thick in the Air', 'shadow', { attack: foe })
	const h = move(g, { t: 'answer', yes: true, pick: 0 })
	assert.ok(h.inst[foe], 'only after this attack')
	run(h, { k: 'afterAttack', enemy: foe, base: {} })
	assert.ok(!h.inst[foe])
	assert.equal(h.piles[GATE].length, 1)
	const hills = st('Hills of Ithilien')[0]
	assert.ok(hills.s === 'discard' && hills.to.r === 'choose' && hills.to.f.nonObjective)
})

test('Nightmare: Southron Rearguard, Shadowy Thicket, Ware! Ware!', () => {
	const g = at(1, 'N0B.11')
	const r = put(g, id('Southron Rearguard'), 'staging')
	const t = put(g, id('Shadowy Thicket'), 'staging')
	g.inst[g.quest!].progress = 7
	assert.equal(stat(g, r, 'eng'), 31)
	put(g, id('Southron Warrior'), 'staging')
	run(g, { k: 'phase', to: 'quest' })
	assert.ok(g.inst[r], 'never under The Black Gate')
	assert.equal(stat(g, t, 'threat'), 4)
	const h = at(1, 'N0B.11')
	h.encDiscard = [id('Ware! Ware!')]
	effect(h, 'Ware! Ware!', 'whenRevealed')
	const a = move(h, { t: 'answer', yes: true, pick: 0 })
	assert.deepEqual([a.piles[GATE], a.encDiscard], [[id('Ware! Ware!')], []])
	const b = move(h, { t: 'answer', yes: true, pick: 1 })
	assert.ok(Object.values(b.inst).some((i) => i.zone === 'engaged' && i.ctl === 0))
	// a Rearguard can't go under it: it attacks again
	const c = at(1, 'N0B.11')
	const foe = put(c, id('Southron Rearguard'), 'engaged', { ctl: 0 })
	effect(c, 'Arrows Thick in the Air', 'shadow', { attack: foe })
	assert.ok(c.queue[0]?.kind !== 'ask')
})

test('Wooded Glade: attachments have no text while it is the active location, objectives keep theirs', () => {
	const g = at(1, 'N0B.11')
	const hero = heroes(g, 0)[0]
	const plate = Object.values(CARDS).find((c) => c.name === 'Citadel Plate')!.id
	const before = stat(g, hero.uid, 'hp')
	const a = put(g, plate, 'attached', { attachedTo: hero.uid, ctl: 0, owner: 0 })
	assert.equal(stat(g, hero.uid, 'hp'), before + 4)
	g.active = put(g, id('Wooded Glade'), 'active')
	assert.equal(stat(g, hero.uid, 'hp'), before)
	assert.equal(abilitiesOf(g, a).length, 0)
	const ring = Object.values(g.inst).find((i) => nameOf(g, i.uid) === 'The One Ring')!
	assert.ok(abilitiesOf(g, ring.uid).length > 0)
	assert.ok(characters(g, 0).length)
})

test('Ithilien Woods: whoever engages a Harad enemy readies one of his own characters', () => {
	const g = at(2)
	g.active = put(g, id('Ithilien Woods'), 'active')
	for (const p of [0, 1]) for (const c of characters(g, p)) c.exhausted = true
	put(g, id('Haradrim Archer'), 'staging')
	g.jobs.push(job({ player: 1, steps: [{ s: 'engage', to: { r: 'named', name: 'Haradrim Archer' }, who: 'you' }] }))
	runJobs(g)
	const h = play(g, (x) => !x.jobs.length && !x.queue.some((q) => q.kind === 'choose' || q.kind === 'assign'))
	assert.equal(characters(h, 1).filter((c) => !c.exhausted).length, 1)
	assert.equal(characters(h, 0).filter((c) => !c.exhausted).length, 0)
})

test('Whole games, 1-3 players, normal and Nightmare: nothing is left to do by hand', () => {
	for (const sc of ['E0B.11', 'Q0B.11', 'N0B.11'])
		for (let n = 1; n <= 3; n++)
			for (let seed = 1; seed <= 3; seed++) {
				let g = newGame({ seed, scenario: sc, mode: sc[0] === 'N' ? 'nightmare' : 'normal', players: ['coreLeadership', 'coreTactics', 'coreSpirit'].slice(0, n).map((d, k) => ({ name: `P${k + 1}`, deck: starterDeck(d) })) })
				for (let k = 0; k < 1500 && !g.ended; k++) {
					const top = g.queue[0]
					if (top?.kind === 'manual' && top.src && IDS.includes(top.src)) assert.fail(`${card(top.src).name}: ${top.text}`)
					g = move(g, botMove(g)!)
				}
				assert.ok(g.ended, `${sc} ${n} ${seed}`)
			}
})
