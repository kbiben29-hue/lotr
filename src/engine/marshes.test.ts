// The Passage of the Marshes: Mire, Gollum / Smeagol, what blocks the stages, Nightmare.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { parseEffect } from './dsl'
import { abilities } from './text'
import { canPayTravel, characters, engaged, hasKw, kwNum, nameOf, newGame, ringBearer, runJobs, stageBlocked, stat, tryApply } from './engine'
import type { Game, Inst, Job } from './types'

const IDS = [...DECKS['Q0B.10'].cards, ...DECKS['N0B.10'].cards].map(([id]) => id)
const id = (name: string) => IDS.find((x) => card(x).name === name && !/Nightmare|Rules/.test(card(x).type))!
const ALLY = Object.values(CARDS).find((c) => c.type === 'Ally' && c.back === 'player' && c.hp === 2 && !c.text)?.id ?? Object.values(CARDS).find((c) => c.type === 'Ally' && c.back === 'player' && c.hp === 2 && c.will === 1)!.id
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
const run = (g: Game, s: Job['sys']) => {
	g.jobs.push(job({ sys: s }))
	runJobs(g)
}
const all = (g: Game, name: string) => Object.values(g.inst).filter((i) => nameOf(g, i.uid) === name)
const inPlay = (g: Game, name: string) => all(g, name).length
function play(g: Game, until: (g: Game) => boolean, most = 300): Game {
	for (let k = 0; k < most && !until(g); k++) g = move(g, botMove(g)!)
	assert.ok(until(g))
	return g
}
const start = (n = 1, sc = 'Q0B.10') => play(newGame({ seed: 7, scenario: sc, mode: sc[0] === 'N' ? 'nightmare' : 'normal', players: ['coreLeadership', 'coreTactics'].slice(0, n).map((d, k) => ({ name: `P${k + 1}`, deck: starterDeck(d) })) }), (x) => x.phase === 'planning')
/** This stage, with no other encounter cards on the table than Gollum (`tame`: as Smeagol, ready). */
function at(stage: number, n = 1, tame = false, sc = 'Q0B.10'): Game {
	const g = start(n, sc)
	g.queue = []
	g.jobs = []
	for (const i of Object.values(g.inst)) if (i.enc && card(i.id).name !== 'Gollum' && card(i.id).type !== 'Nightmare') delete g.inst[i.uid]
	const deck = DECKS[sc].cards.filter(([, , to]) => to === 'sharedQuestDeck').map(([x]) => x)
	g.quest = put(g, deck[stage - 1], 'quest', { side: 'B' })
	g.questDeck = deck.slice(stage)
	g.stage = stage
	g.active = null
	g.phase = 'travel'
	for (const p of g.players) p.hand = [] // (Valiant Sacrifice would be offered)
	g.encDiscard = []
	g.encounter = Array(12).fill(id('Creeping Marshes'))
	const him = Object.values(g.inst).find((i) => card(i.id).name === 'Gollum')!
	Object.assign(him, tame ? { side: 'B', zone: 'play', ctl: g.first } : { side: 'A', zone: 'engaged', ctl: g.first }, { exhausted: false, damage: 0, shadows: [] })
	return g
}
const who = (g: Game) => Object.values(g.inst).find((i) => card(i.id).name === 'Gollum')!
function effect(g: Game, name: string, kind: 'whenRevealed' | 'shadow', more: Partial<Job> = {}) {
	const c = card(id(name))
	const st = parseEffect(abilities(c.text, c.shadow).find((a) => a.kind === kind)!.body, { name, players: g.players.length, shadow: kind === 'shadow' })
	assert.ok(!/"(manual|if)"/.test(JSON.stringify(st)), `${name}: ${JSON.stringify(st)}`)
	g.jobs.unshift(job({ title: name, steps: st, srcId: id(name), ...more }))
	runJobs(g)
}

test('Setup: Gollum is engaged with the first player, each player reveals a location', () => {
	const g = start(2)
	assert.deepEqual([who(g).zone, who(g).ctl, who(g).side], ['engaged', 0, 'A'])
	assert.ok(Object.values(g.inst).filter((i) => i.zone === 'staging' && card(i.id).type === 'Location').length >= 2)
	assert.ok(!g.log.some((l) => /by hand/i.test(l)))
})

test('Mire: a token on each location in the staging area at the end of the refresh phase; at X it is discarded', () => {
	const g = at(1)
	const fens = put(g, id('Evil-smelling Fens'), 'staging', { res: 1 })
	const pools = put(g, id('Stagnant Pools'), 'staging', { res: 3 })
	const here = put(g, id('Haunted Mere'), 'active', { res: 1 })
	g.active = here
	assert.equal(kwNum(g, pools, 'Mire'), 5)
	assert.equal(stat(g, pools, 'threat'), 6)
	run(g, { k: 'mire' })
	assert.deepEqual([g.inst[fens].res, g.inst[pools].res, g.inst[here].res], [2, 4, 1])
	assert.equal(stat(g, pools, 'threat'), 7)
	const t = g.players[0].threat
	g.jobs = [job({ sys: { k: 'mire' } })]
	runJobs(g)
	assert.ok(!g.inst[fens] && !g.inst[pools] && g.inst[here])
	const after = play(g, (x) => !x.jobs.length) // (Glóin may answer first)
	assert.equal(after.players[0].threat, t + 5)
	for (const c of characters(g, 0)) assert.equal(c.damage, 1)
	assert.deepEqual(g.victory, [], 'to the discard pile')
	assert.ok(g.encDiscard.includes(id('Stagnant Pools')))
})

test('Mire only counts when the keyword does it; Soft Mires reveals a card that gets no token itself', () => {
	const g = at(1)
	const pools = put(g, id('Stagnant Pools'), 'staging', { progress: 7 })
	const t = g.players[0].threat
	runJobs(g)
	g.jobs.push(job({ steps: [{ s: 'note', text: '' }] }))
	runJobs(g)
	assert.ok(!g.inst[pools])
	assert.deepEqual([g.players[0].threat, g.victory.length], [t, 1])
	put(g, id('Soft Mires'), 'staging')
	g.encounter.unshift(id('Evil-smelling Fens'))
	run(g, { k: 'mire' })
	assert.equal(inPlay(g, 'Soft Mires'), 0)
	assert.equal(all(g, 'Evil-smelling Fens')[0].res, 0)
})

test('Mire tokens come during a real round, and Creeping Marshes adds one more', () => {
	let g = at(1)
	const pools = put(g, id('Stagnant Pools'), 'staging')
	effect(g, 'Creeping Marshes', 'whenRevealed')
	assert.equal(inPlay(g, 'Creeping Marshes'), 1)
	g.jobs = [job({ sys: { k: 'refresh' } })]
	g.phase = 'refresh'
	runJobs(g)
	g = play(g, (x) => x.phase === 'planning')
	assert.equal(g.inst[pools].res, 2)
	assert.equal(inPlay(g, 'Creeping Marshes'), 0)
})

test('Gollum defeated: he flips to Smeagol, exhausted and healed, with the first player; then back to Gollum, ready', () => {
	const g = at(1)
	who(g).damage = 5
	who(g).shadows = [id('Bitter Reek')]
	g.jobs.push(job({ steps: [{ s: 'note', text: '' }] }))
	runJobs(g)
	assert.deepEqual([who(g).side, who(g).zone, who(g).ctl, who(g).exhausted, who(g).damage, who(g).shadows.length], ['B', 'play', 0, true, 0, 0])
	assert.ok(!g.ended)
	assert.ok(characters(g, 0).some((i) => i.uid === who(g).uid))
	who(g).damage = 2
	effect(g, 'We Hates Them', 'whenRevealed')
	if (g.queue[0]?.kind === 'ask') Object.assign(g, move(g, { t: 'answer', yes: false }))
	assert.deepEqual([who(g).side, who(g).zone, who(g).ctl, who(g).exhausted, who(g).damage], ['A', 'engaged', 0, false, 0])
	assert.equal(engaged(g, 0).length, 1)
})

test('We Hates Them: Gollum attacks when he is out already; a [fellowship] resource and The One Ring cancel it', () => {
	const g = at(1)
	const bearer = ringBearer(g)!
	g.inst[bearer].res = 0
	effect(g, 'We Hates Them', 'whenRevealed')
	assert.equal(g.queue[0].kind, 'defend')
	const h = at(1, 1, true)
	h.inst[ringBearer(h)!].res = 1
	effect(h, 'We Hates Them', 'whenRevealed')
	assert.equal(h.queue[0].kind, 'ask')
	const k = move(h, { t: 'answer', yes: true })
	assert.equal(who(k).side, 'B')
	assert.ok(all(k, 'The One Ring')[0].exhausted)
	assert.equal(k.inst[ringBearer(k)!].res, 0)
})

test('Smeagol: an unsuccessful quest turns him; destroyed, the game is lost', () => {
	let g = at(1, 1, true)
	who(g).committed = true
	put(g, id('Evil-smelling Fens'), 'staging', { mods: [{ stat: 'threat', n: 20, until: 'game' }] })
	g.players[0].threat = 10
	g.phase = 'staging'
	run(g, { k: 'questResolve' })
	g = play(g, (x) => x.phase !== 'staging')
	assert.deepEqual([who(g).side, who(g).zone], ['A', 'engaged'])
	const h = at(1, 1, true)
	who(h).damage = 5
	h.jobs.push(job({ steps: [{ s: 'note', text: '' }] }))
	runJobs(h)
	assert.equal(h.ended?.win, false)
})

test('Two players: Gollum follows the first player token and attacks; Smeagol just changes hands', () => {
	const g = at(1, 2)
	g.phase = 'refresh'
	run(g, { k: 'refresh' })
	assert.equal(g.first, 1)
	assert.equal(who(g).ctl, 1)
	const q = g.queue[0]
	assert.ok(q.kind === 'defend' && q.player === 1 && q.enemy === who(g).uid)
	const h = at(1, 2, true)
	h.phase = 'refresh'
	run(h, { k: 'refresh' })
	assert.equal(who(h).ctl, 1)
	assert.notEqual(h.queue[0]?.kind, 'defend')
})

test('The first player is eliminated: Smeagol and Frodo go to the next one', () => {
	const g = at(1, 2, true)
	const frodo = ringBearer(g)!
	g.jobs.push(job({ steps: [{ s: 'threat', who: 'you', n: 60 }] }))
	runJobs(g)
	assert.ok(g.players[0].out && !g.ended)
	assert.deepEqual([who(g).ctl, g.inst[frodo].ctl], [1, 1])
})

test('Stage 1: attacking Gollum discards a card, its [threat] is his extra [defense], once for the attack', () => {
	let g = at(1)
	g.encounter.unshift(id('Haunted Mere')) // 4 threat
	const n = g.encounter.length
	for (const c of characters(g, 0)) c.exhausted = false
	g.phase = 'combat'
	run(g, { k: 'playerAttacks', player: 0 })
	const two = characters(g, 0).slice(0, 2).map((c) => c.uid)
	const atk = two.reduce((s, u) => s + stat(g, u, 'atk'), 0)
	g = move(g, { t: 'attack', enemy: who(g).uid, attackers: two })
	assert.equal(g.encounter.length, n - 1)
	assert.ok(g.log.some((l) => l.includes(`${atk} [attack] vs 6 [defense]`)), g.log.slice(-6).join('\n'))
})

test('No stage can be left without Smeagol; stage 2 also needs 4 locations, stage 3 no Undead', () => {
	let g = at(1)
	assert.match(stageBlocked(g)!, /Smeagol/)
	assert.equal(stageBlocked(at(1, 1, true)), null)
	g = at(2, 1, true)
	g.victory = Array(3).fill(id('Soft Mires'))
	assert.match(stageBlocked(g)!, /4 locations/)
	g.victory.push(id('Haunted Mere'))
	assert.equal(stageBlocked(g), null)
	// stage 3: the victory display's locations are shuffled in, each player gets an Undead enemy
	g.inst[g.quest!].progress = 12
	g.encounter.push(id('Dead Things'))
	g.jobs.push(job({ steps: [{ s: 'note', text: '' }] }))
	runJobs(g)
	g = play(g, (x) => !x.jobs.length || x.queue[0]?.kind === 'gameOver')
	assert.equal(g.stage, 3)
	assert.equal(g.victory.length, 0)
	assert.equal(g.encounter.filter((x) => card(x).type === 'Location').length, 4)
	const foe = all(g, 'Dead Things')[0]
	assert.equal(foe.zone, 'engaged')
	const add = () => {
		g.jobs = [job({ steps: [{ s: 'progress', to: { r: 'quest' }, n: 24 }] })]
		g.queue = []
		runJobs(g)
	}
	add()
	assert.equal(g.inst[g.quest!].progress, 0)
	delete g.inst[foe.uid]
	add()
	assert.equal(g.ended?.win, true)
})

test('Travel: Smeagol has to be there and ready; [fellowship] resources are Frodo’s', () => {
	const g = at(1)
	const mere = put(g, id('Haunted Mere'), 'staging')
	const quag = put(g, id('Shifting Quagmire'), 'staging')
	const pool = put(g, id('Candle-lit Pool'), 'staging')
	assert.equal(canPayTravel(g, mere), false)
	const h = structuredClone(g)
	Object.assign(who(h), { side: 'B', zone: 'play' })
	assert.equal(canPayTravel(h, mere), true)
	who(h).exhausted = true
	assert.equal(canPayTravel(h, mere), false)
	g.inst[ringBearer(g)!].res = 1
	assert.deepEqual([canPayTravel(g, quag), canPayTravel(g, pool)], [true, false])
	for (const c of characters(g, 0)) if (c.uid !== ringBearer(g)) c.res = 9
	assert.equal(canPayTravel(g, pool), false)
})

test('Shifting Quagmire: a random location comes back, or threat for each; with none there is no choice', () => {
	const g = at(1)
	g.victory = [id('Soft Mires'), id('Haunted Mere')]
	put(g, id('Shifting Quagmire'), 'staging')
	run(g, { k: 'mire' })
	const t = g.players[0].threat
	assert.equal(g.queue[0].kind, 'ask')
	const a = move(g, { t: 'answer', yes: true, pick: 0 })
	assert.equal(a.victory.length, 1)
	assert.equal(Object.values(a.inst).filter((i) => i.zone === 'staging' && card(i.id).type === 'Location').length, 1)
	const b = move(g, { t: 'answer', yes: true, pick: 1 })
	assert.equal(b.players[0].threat, t + 2)
})

test('Undead: a character destroyed puts a mire token on the active location (Rotting Thing: one per extra damage)', () => {
	const kill = (name: string, dmg: number) => {
		const g = at(1)
		const foe = put(g, id(name), 'engaged', { ctl: 0 })
		g.active = put(g, id('Stagnant Pools'), 'active')
		const a = put(g, ALLY, 'play', { ctl: 0, owner: 0, enc: false })
		g.jobs.push(job({ src: foe, srcId: id(name), that: [a], steps: [{ s: 'damage', to: { r: 'that' }, n: dmg }] }))
		g.inst[a].damage = 0
		g.phase = 'combat'
		g.jobs = [job({ sys: { k: 'attackDamage', enemy: foe, player: 0, defender: a } })]
		g.inst[foe].mods = [{ stat: 'atk', n: dmg + stat(g, a, 'def') - stat(g, foe, 'atk'), until: 'game' }]
		runJobs(g)
		assert.ok(!g.inst[a])
		return g.inst[g.active!].res
	}
	assert.equal(kill('Groping Dead', 5), 1)
	assert.equal(kill('Rotting Thing', 5), 3)
	assert.equal(kill('Rotting Thing', 2), 0)
})

test('Morgul Wraith while The One Ring is exhausted; Call of the Ring', () => {
	const g = at(1)
	const w = put(g, id('Morgul Wraith'), 'staging')
	const ring = all(g, 'The One Ring')[0]
	assert.equal(stat(g, w, 'eng'), 45)
	ring.exhausted = true
	assert.equal(stat(g, w, 'eng'), 15)
	assert.ok(hasKw(g, w, 'Immune to player card effects'))
	ring.exhausted = false
	assert.ok(!hasKw(g, w, 'Immune to player card effects'))
	ring.exhausted = true
	delete g.inst[w]
	g.victory = [id('Morgul Wraith')]
	effect(g, 'Call of the Ring', 'whenRevealed')
	// the Ring is exhausted already: only the search is left
	assert.equal(g.queue[0].kind, 'search')
	const s = move(g, { t: 'search', picks: [0] })
	assert.equal(all(s, 'Morgul Wraith')[0].zone, 'staging')
	assert.equal(s.victory.length, 0)
	const h = at(1)
	h.encounter.push(id('Morgul Wraith'))
	effect(h, 'Call of the Ring', 'whenRevealed')
	assert.equal(h.queue[0].kind, 'ask')
	const n = h.encounter.length
	const r = move(h, { t: 'answer', yes: true, pick: 1 })
	assert.ok(all(r, 'The One Ring')[0].exhausted)
	assert.ok(r.encounter.length < n)
})

test('Bitter Reek: threat for each of your questing characters, or 1 damage to each questing character', () => {
	const g = at(1)
	const cs = characters(g, 0)
	cs[0].committed = cs[1].committed = true
	const t = g.players[0].threat
	effect(g, 'Bitter Reek', 'whenRevealed')
	assert.equal(move(g, { t: 'answer', yes: true, pick: 0 }).players[0].threat, t + 2)
	const b = move(g, { t: 'answer', yes: true, pick: 1 })
	assert.deepEqual(characters(b, 0).map((c) => c.damage).filter(Boolean).length, 2)
})

test('Only [fellowship] player cards touch Gollum', () => {
	const g = at(1)
	const c = (sp: string) => Object.values(CARDS).find((x) => x.type === 'Event' && x.sphere === sp && x.back === 'player')!.id
	const hit = (src: string) => {
		const h = structuredClone(g)
		h.jobs = [job({ srcId: src, steps: [{ s: 'damage', to: { r: 'each', f: { type: 'enemy' } }, n: 1 }] })]
		runJobs(h)
		return who(h).damage
	}
	assert.equal(hit(c('Tactics')), 0)
	assert.equal(hit(c('Fellowship')), 1)
})

test('Nightmare: Mire values as threat and [attack], Gollum’s Rage, Great Reed Thicket', () => {
	const g = at(1, 1, false, 'N0B.10')
	const t = g.players[0].threat
	const foe = put(g, id('Pale Faces'), 'engaged', { ctl: 0 })
	const pool = put(g, id('Candle-lit Pool'), 'staging', { progress: 5 })
	g.jobs.push(job({ steps: [{ s: 'note', text: '' }] }))
	runJobs(g)
	assert.ok(!g.inst[pool])
	assert.equal(g.players[0].threat, t + 3)
	g.active = put(g, id('Festering Mire'), 'active')
	const was = stat(g, foe, 'atk')
	effect(g, 'Pale Faces', 'shadow', { attack: foe })
	assert.equal(stat(g, foe, 'atk'), was + 2)
	// dealt to Gollum, on top of the usual card for his attack
	g.encDiscard.push(id("Gollum's Rage"))
	effect(g, "Gollum's Rage", 'whenRevealed')
	assert.deepEqual(who(g).shadows, [id("Gollum's Rage")])
	assert.ok(!g.encDiscard.includes(id("Gollum's Rage")))
	run(g, { k: 'enemyAttack', enemy: who(g).uid, player: 0 })
	assert.equal(who(g).shadows.length, 2)
	const h = at(1, 1, false, 'N0B.10')
	const a = stat(h, who(h).uid, 'atk')
	effect(h, "Gollum's Rage", 'shadow', { attack: who(h).uid })
	assert.equal(stat(h, who(h).uid, 'atk'), a + 1)
	assert.equal(h.queue[0].kind, 'defend')
	const k = at(1, 1, true, 'N0B.10')
	put(k, id('Great Reed Thicket'), 'staging', { res: 1 })
	run(k, { k: 'mire' })
	assert.equal(who(k).side, 'A')
})
