// The Ring Goes South: the Council's faceup cards, damage on locations, 2 active locations, Watcher in the Water.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { parseEffect } from './dsl'
import { actives, attackable, engaged, newGame, questTotals, ringBearer, runJobs, stat, tryApply } from './engine'
import { abilities } from './text'
import type { Game, Inst, Job } from './types'

const id = (name: string) => Object.values(CARDS).find((c) => c.name === name && /Ring Goes South|Road Darkens/.test(`${c.set} ${c.pack}`))!.id
function put(g: Game, cid: string, zone: Inst['zone'], more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id: cid, side: 'A', zone, ctl: null, owner: null, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: true, ...more }
	return uid
}
const fresh = (sc = 'Q0B.04', decks = ['coreLeadership'], seed = 5): Game => newGame({ seed, scenario: sc, mode: sc[0] === 'N' ? 'nightmare' : 'normal', players: decks.map((d, k) => ({ name: `P${k + 1}`, deck: starterDeck(d) })) })
/** A table with no quest rules, stage 0. */
const bare = (decks?: string[]): Game => {
	const g = fresh('Q0B.04', decks)
	g.queue = []
	g.jobs = []
	g.round = 1
	for (const i of Object.values(g.inst)) if (i.zone !== 'play' && i.zone !== 'attached') delete g.inst[i.uid]
	g.active = null
	return g
}
const move = (g: Game, it: Parameters<typeof tryApply>[1]) => {
	const r = tryApply(g, it)
	assert.equal(r.err, null)
	return r.g
}
function steps(g: Game, text: string, name: string, more: Partial<Job> = {}) {
	const st = parseEffect(text, { name, players: g.players.length, shadow: more.attack != null })
	assert.ok(!JSON.stringify(st).includes('"manual"'), text)
	g.jobs.unshift({ title: name, steps: st, i: 0, src: null, player: 0, that: [], picks: {}, ...more })
	runJobs(g)
}
const onBot = (g: Game, stop: (g: Game) => boolean, max = 400): Game => {
	for (let k = 0; k < max && !stop(g) && !g.ended; k++) {
		const it = botMove(g)
		assert.ok(it, `stuck in ${g.phase}`)
		g = move(g, it)
	}
	return g
}
const names = (g: Game, zone: Inst['zone']) => Object.values(g.inst).filter((i) => i.zone === zone).map((i) => card(i.id).name)

test('The Council of Elrond: set aside, 4 faceup cards, then stage 2 before the quest phase', () => {
	for (const decks of [['coreLeadership'], ['coreLeadership', 'coreTactics']]) {
		let g = onBot(fresh('Q0B.04', decks), (x) => x.phase === 'planning')
		assert.equal(g.stage, 1)
		assert.ok(!names(g, 'staging').includes('Lust for the Ring') && !names(g, 'active').length, 'set aside until they are needed')
		assert.equal(g.piles['Set aside'].length, 4)
		const total = g.players.map((p) => p.deck.length)
		g = onBot(g, (x) => x.queue[0]?.kind === 'search')
		assert.equal(g.faceup?.length, 4)
		assert.deepEqual(g.players.map((p, k) => total[k] - p.deck.length), decks.length === 1 ? [4] : [2, 2])
		const q = g.queue[0]
		assert.ok(q.kind === 'search')
		assert.notEqual(tryApply(g, { t: 'search', picks: [] }).err, null, 'one has to be picked')
		const res = Object.values(g.inst).filter((i) => i.zone === 'play').reduce((t, i) => t + i.res, 0)
		g = onBot(g, (x) => x.queue[0]?.kind === 'ask')
		assert.equal(Object.values(g.inst).filter((i) => i.zone === 'play').reduce((t, i) => t + i.res, 0), res, 'played for free')
		assert.equal(g.faceup, undefined)
		const enc = g.encounter.length
		g = move(g, { t: 'answer', yes: true, pick: 0 })
		// stage 2: Redhorn Pass is active, and at least 2 [threat] per player waits in the staging area
		g = onBot(g, (x) => x.queue[0]?.kind === 'commit')
		assert.equal(g.stage, 2)
		assert.deepEqual(names(g, 'active'), ['Redhorn Pass'])
		assert.ok(questTotals(g).threat >= 2 * decks.length, `threat ${questTotals(g).threat}`)
		assert.ok(g.encounter.length <= enc)
		assert.ok(!g.piles['Set aside'].some((x) => card(x).name === 'Lust for the Ring'))
	}
})

test('damage on an explored location still counts', () => {
	const g = bare()
	const u = put(g, id('Hills of Hollin'), 'active', { damage: 3 })
	g.active = u
	const was = g.players[0].threat
	g.inst[u].progress = 4
	steps(g, 'Draw 1 card.', 'x')
	runJobs(g)
	assert.ok(!g.inst[u])
	assert.equal(g.players[0].threat, was + 3)
	// Tree-crowned Hill: that many characters exhaust
	const t = put(g, id('Tree-crowned Hill'), 'active', { damage: 2, progress: 6 })
	g.active = t
	steps(g, 'Draw 1 card.', 'x')
	runJobs(g)
	const q = g.queue[0]
	assert.ok(q?.kind === 'choose')
	assert.equal(q.max, 2)
	// Eregion: that many allies are discarded
	g.queue = []
	g.jobs = []
	const ally = Object.values(CARDS).find((c) => c.type === 'Ally' && c.back === 'player')!.id
	const a = put(g, ally, 'play', { ctl: 0, owner: 0, enc: false })
	g.active = put(g, id('Eregion'), 'active', { damage: 2, progress: 4 })
	steps(g, 'Draw 1 card.', 'x')
	runJobs(g)
	assert.ok(!g.inst[a])
})

test('two active locations: travel, damage on each, Doors of Durin last, 9 damage loses', () => {
	const g = bare()
	const gates = Object.values(CARDS).find((c) => c.name === 'The Gates of Moria')!.id
	g.quest = put(g, gates, 'quest', { side: 'B' })
	g.stage = 4
	const doors = put(g, id('Doors of Durin'), 'active')
	g.active = doors
	const hill = put(g, id('Hills of Hollin'), 'staging')
	g.phase = 'staging'
	g.jobs = [{ title: '', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, sys: { k: 'phase', to: 'travel' } }]
	runJobs(g)
	assert.equal(g.queue[0]?.kind, 'travel')
	assert.notEqual(tryApply(g, { t: 'travel', uid: null }).err, null, 'must travel')
	let h = move(g, { t: 'travel', uid: hill })
	assert.deepEqual(actives(h), [doors, hill])
	h.queue = []
	h.jobs = []
	// an enemy engages: 1 damage on each
	const warg = put(h, id('Howling Warg'), 'staging')
	steps(h, 'Engage this enemy.', 'Howling Warg', { src: warg })
	assert.deepEqual([h.inst[doors].damage, h.inst[hill].damage], [1, 1])
	// progress: the Hills first, then the Doors, while the first player has the Ring-bearer
	const none = structuredClone(h)
	steps(none, 'Place 2 progress on Doors of Durin.', 'x')
	assert.equal(none.inst[doors].progress, 0)
	const both = structuredClone(h)
	both.inst[hill].progress = 3
	both.phase = 'staging'
	for (const i of Object.values(both.inst)) if (i.zone === 'play' && i.ctl === 0) Object.assign(i, { committed: true })
	const left = questTotals(both).will - questTotals(both).threat
	both.jobs = [{ title: '', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, sys: { k: 'questResolve' } }]
	assert.ok(left > 1)
	runJobs(both)
	assert.ok(!both.inst[hill], 'the Hills are explored first')
	assert.equal(both.inst[doors].progress, left - 1)
	// exploring the Doors wins
	both.queue = []
	both.jobs = []
	both.inst[doors].progress = 9
	steps(both, 'Draw 1 card.', 'x')
	runJobs(both)
	assert.equal(both.ended?.win, true)
	// "an active location" is a choice; 9 damage on the Doors loses
	steps(h, 'Place 1 damage on an active location.', 'Howling Warg')
	assert.equal(h.queue[0]?.kind, 'choose')
	h = move(h, { t: 'choose', uids: [doors] })
	assert.equal(h.inst[doors].damage, 2)
	h.inst[doors].damage = 6
	steps(h, 'Place 3 damage on each active location.', 'Regiments of Crows')
	assert.equal(h.ended?.win, false)
})

test('Watcher in the Water: takes the Ring-bearer, faces every player, gives him back at the 6th damage', () => {
	const g = bare(['coreLeadership', 'coreTactics'])
	const frodo = ringBearer(g)!
	Object.assign(g.inst[frodo], { res: 3, damage: 1 })
	const w = put(g, id('Watcher in the Water'), 'staging')
	const doors = put(g, id('Doors of Durin'), 'active')
	g.active = doors
	const ring = Object.values(g.inst).find((i) => card(i.id).name === 'The One Ring')!
	assert.equal(ring.attachedTo, frodo)
	steps(g, 'Discard all tokens from the Ring-bearer and place it (and each card attached to it) facedown under Watcher in the Water.', 'The Gates of Moria')
	assert.equal(ringBearer(g), null)
	assert.equal(g.ended, undefined, 'The One Ring did not leave play')
	steps(g, 'Place 2 progress on Doors of Durin.', 'x')
	assert.equal(g.inst[doors].progress, 0)
	for (const p of [0, 1]) {
		assert.ok(engaged(g, p).some((i) => i.uid === w))
		assert.ok(attackable(g, p).includes(w))
	}
	// it attacks each player; each may attack it once
	g.phase = 'encounter'
	g.jobs = [{ title: '', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, sys: { k: 'phase', to: 'combat' } }]
	runJobs(g)
	let h = g
	const hit = new Set<number>()
	for (let k = 0; k < 60 && h.phase === 'combat' && !h.ended; k++) {
		const q = h.queue[0]
		if (q?.kind === 'defend' && q.enemy === w) hit.add(q.player)
		h = move(h, botMove(h)!)
	}
	assert.deepEqual([...hit].sort(), [0, 1])
	h.queue = []
	h.jobs = []
	h.inst[w].damage = 5
	steps(h, 'Deal 1 damage to Watcher in the Water.', 'x')
	runJobs(h)
	assert.equal(h.taken, undefined)
	assert.deepEqual([h.inst[frodo].ctl, h.inst[frodo].exhausted, h.inst[frodo].damage, h.inst[frodo].res], [h.first, true, 1, 0])
	assert.equal(h.inst[ring.uid].attachedTo, frodo)
	steps(h, 'Place 2 progress on Doors of Durin.', 'x')
	assert.equal(h.inst[doors].progress, 2)
	// destroyed in one blow: he comes back too
	const o = structuredClone(g)
	o.queue = []
	o.jobs = []
	steps(o, 'Deal 12 damage to Watcher in the Water.', 'x')
	runJobs(o)
	assert.ok(!o.inst[w] && ringBearer(o) != null)
})

test('The Hunt is Up!, Snowdrifts, Shelterless Land, Crows, shadows and the misprinted cards', () => {
	// the first player has to take Great Warg Chief
	let g = bare(['coreLeadership', 'coreTactics'])
	steps(g, 'Each player searches the encounter deck and discard pile for an enemy and adds it to the staging area. One of those enemies must be Great Warg Chief, if able.', 'The Hunt is Up!')
	const q = g.queue[0]
	assert.ok(q?.kind === 'search')
	assert.deepEqual(q.cards.map((x) => card(x).name), ['Great Warg Chief'])
	g = move(g, { t: 'search', picks: [0] })
	const q2 = g.queue[0]
	assert.ok(q2?.kind === 'search' && q2.cards.length > 1)

	// Snowdrifts: surge with no active location, or with one there already; at most 3 progress a round
	g = bare()
	const snow = id('Snowdrifts')
	const wr = abilities(card(snow).text).find((a) => a.kind === 'whenRevealed')!.body
	const drift = () => {
		const n = g.log.length
		g.encDiscard.push(snow)
		steps(g, wr, 'Snowdrifts', { srcId: snow })
		const said = g.log.slice(n).some((x) => /surge|Revealed:/i.test(x))
		g.queue = []
		g.jobs = []
		return said
	}
	assert.equal(drift(), true)
	const pass = put(g, id('Redhorn Pass'), 'active')
	g.active = pass
	assert.equal(drift(), false)
	g.active2 = null
	for (const i of Object.values(g.inst)) if (i.zone === 'staging') delete g.inst[i.uid]
	assert.equal(Object.values(g.inst).filter((i) => i.attachedTo === pass).length, 1)
	steps(g, 'Place 5 progress on the active location.', 'x')
	assert.equal(g.inst[pass].progress, 3)
	assert.equal(drift(), true)

	// Shelterless Land: goes along with the damage
	g = bare()
	const hill = put(g, id('Eregion'), 'active', { damage: 2 })
	g.active = hill
	steps(g, 'Until the end of the phase, add 1 to the total [threat] in the staging area for each damage on each active location.', 'Shelterless Land')
	assert.equal(questTotals(g).threat, 2)
	g.inst[hill].damage = 5
	assert.equal(questTotals(g).threat, 5)
	// its shadow, and Hound of Sauron's
	const foe = put(g, id('Howling Warg'), 'engaged', { ctl: 0 })
	const atk = stat(g, foe, 'atk')
	steps(g, 'Attacking enemy gets +1 [attack] for each damage on each active location.', 'Shelterless Land', { attack: foe })
	assert.equal(stat(g, foe, 'atk'), atk + 5)
	const hound = put(g, id('Hound of Sauron'), 'engaged', { ctl: 0, engagedAt: 1 })
	steps(g, 'Attacking enemy gets +1 [attack] (+2 [attack] instead if it was engaged this round).', 'Hound of Sauron', { attack: hound })
	assert.equal(stat(g, hound, 'atk'), 6)
	g.inst[hound].engagedAt = 0
	steps(g, 'Attacking enemy gets +1 [attack] (+2 [attack] instead if it was engaged this round).', 'Hound of Sauron', { attack: hound })
	assert.equal(stat(g, hound, 'atk'), 7)
	// Regiments of Crows: undefended damage goes on the active location
	steps(g, 'Undefended damage from this attack must be assigned to the active location.', 'Regiments of Crows', { attack: hound })
	const before = g.inst[hill].damage
	g.jobs = [{ title: '', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, sys: { k: 'attackDamage', enemy: hound, player: 0, defender: null } }]
	runJobs(g)
	assert.equal(g.queue.length, 0)
	assert.equal(g.inst[hill].damage, before + 7)

	// misprints
	const hawk = abilities(card(id('Hunting Hawk')).text)
	assert.deepEqual(hawk.map((a) => a.kind), ['passive'])
	const slopes = abilities(card(id('Slopes of Hithaeglir')).text)
	assert.deepEqual(slopes.map((a) => a.kind), ['forced', 'forced'])
	const howl = abilities(undefined, card(id('Howling Warg')).shadow)[0].body
	assert.deepEqual(parseEffect(howl, { name: 'Howling Warg', players: 1, shadow: true }).map((x) => x.s), ['mod', 'after'])
})

test('Hunting Hawk: whoever plays an ally exhausts it or damages an active location', () => {
	let g = bare(['coreLeadership', 'coreTactics'])
	g.phase = 'planning'
	g.turn = 1
	const ally = g.players[1].deck.concat(g.players[1].hand).find((x) => card(x).type === 'Ally' && !card(x).unique)!
	g.players[1].hand = [ally]
	for (const i of Object.values(g.inst)) i.res = 9
	put(g, id('Hunting Hawk'), 'staging')
	g.active = put(g, id('Eregion'), 'active')
	g = move(g, { t: 'play', player: 1, hand: 0 })
	const q = g.queue[0]
	assert.ok(q?.kind === 'ask', JSON.stringify(q))
	assert.equal(q.player, 1)
	const x = move(g, { t: 'answer', yes: true, pick: 0 })
	assert.ok(Object.values(x.inst).find((i) => i.id === ally && i.zone === 'play')!.exhausted)
	const y = move(g, { t: 'answer', yes: true, pick: 1 })
	assert.equal(y.inst[y.active!].damage, 1)
})

test('nightmare: a Pale-green Tentacle for each player at stage 4, the rest shuffled in', () => {
	const g = onBot(fresh('N0B.04', ['coreLeadership', 'coreTactics']), (x) => x.phase === 'planning')
	g.questDeck = g.questDeck.filter((x) => card(x).cost === 4)
	g.queue = []
	g.jobs = []
	steps(g, 'Advance to stage 4.', 'x')
	const h = onBot(g, (x) => !x.jobs.length)
	const mine = Object.values(h.inst).filter((i) => /tentacle/i.test(card(i.id).name))
	assert.deepEqual(mine.map((i) => i.ctl).sort(), [0, 1])
	assert.equal(h.encounter.filter((x) => /tentacle/i.test(card(x).name)).length, 2)
	assert.ok(h.taken, 'the Ring-bearer is under the Watcher')
	assert.equal(h.inst[h.active!].damage, 2, 'both engagements damaged the Doors, which were active by then')
})

test('the bot plays the whole quest, also with 2 decks, easy and nightmare', () => {
	for (const sc of ['Q0B.04', 'E0B.04', 'N0B.04'])
		for (const seed of [1, 2, 3, 4]) {
			const g = onBot(fresh(sc, seed % 2 ? ['coreLeadership'] : ['coreSpirit', 'coreTactics'], seed), () => false, 3000)
			assert.ok(g.ended || g.round > 20, `${sc} ${seed}: round ${g.round}`)
			assert.ok(!g.log.some((l) => /not found/.test(l)), g.log.find((l) => /not found/.test(l)))
		}
})
