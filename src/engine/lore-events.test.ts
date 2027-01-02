// Lore events A-K, first part.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, starterDeck } from '../data/data'
import { botMove } from './bot'
import { parseEffect } from './dsl'
import { cantPlay, costOf, eventAbility, newGame, stat, tryApply } from './engine'
import type { Game, Inst } from './types'
const find = (name: string, type: string) => Object.values(CARDS).find((c) => c.name.replace('’', "'") === name && c.type === type && !/^ALeP/.test(c.pack))!.id
function start(): Game {
	let g = newGame({ seed: 7, scenario: 'Q01.1', mode: 'normal', players: [{ name: 'P1', deck: starterDeck('coreLeadership') }] })
	while (g.queue[0]?.kind === 'mulligan' || g.phase === 'setup') g = tryApply(g, botMove(g)!).g
	g.queue = []
	g.jobs = []
	for (const i of Object.values(g.inst)) if (i.zone === 'play' || (i.enc && (i.zone === 'engaged' || i.zone === 'staging'))) i.zone = 'discard' as Inst['zone']
	g.players[0].discard = []
	g.active = null
	g.phase = 'quest'
	g.players[0].threat = 30
	return g
}
function put(g: Game, cid: string, more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id: cid, side: 'A', zone: 'play', ctl: 0, owner: 0, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: CARDS[cid].back !== 'player', ...more } as Inst
	return uid
}
const hero = (g: Game, name: string) => put(g, find(name, 'Hero'), { res: 9 })
/** Answers whatever is asked with the first choice (the last number for an amount). */
function settle(g: Game): Game {
	for (let k = 0; k < 20 && g.queue.length; k++) {
		const q = g.queue[0]
		const it = q.kind === 'choose' ? { t: 'choose', uids: q.options.slice(0, q.max) } : q.kind === 'search' ? { t: 'search', picks: [0] } : q.kind === 'ask' && q.options ? { t: 'answer', yes: true, pick: q.options.length - 1 } : null
		if (!it) break
		const r = tryApply(g, it as never)
		assert.equal(r.err, null)
		g = r.g
	}
	return g
}
function play(g: Game, name: string): Game {
	g.players[0].hand = [find(name, 'Event')]
	assert.equal(cantPlay(g, 0, 0), null, name)
	const r = tryApply(g, { t: 'play', player: 0, hand: 0 } as never)
	assert.equal(r.err, null)
	return settle(r.g)
}

const any = (ok: (c: (typeof CARDS)[string]) => boolean) => Object.values(CARDS).find((c) => !/^ALeP/.test(c.pack) && ok(c))!.id
const foe = (g: Game, name: string, more: Partial<Inst> = {}) => put(g, find(name, 'Enemy'), { zone: 'staging', ctl: null, owner: null, ...more })
const place = (g: Game, name: string, more: Partial<Inst> = {}) => put(g, find(name, 'Location'), { zone: 'staging', ctl: null, owner: null, ...more })
const why = (g: Game, name: string) => {
	g.players[0].hand = [find(name, 'Event')]
	return cantPlay(g, 0, 0)
}

test('Every printing is read', () => {
	for (const c of Object.values(CARDS))
		if (c.type === 'Event' && /^(Ancestral Knowledge|Advance Warning|Daeron.s Runes|Drinking Song|Entmoot|The Evening Star|Expert Trackers|Familiar Lands|Far-sighted|Forest Patrol|Infighting|In the Shadows)$/.test(c.name))
			assert.ok(!parseEffect(eventAbility(c.id)!.body, { name: c.name, players: 1, player: true }).some((s) => s.s === 'manual'), `${c.name} ${c.pack}`)
})

test('Ancestral Knowledge: 2 progress, 4 on a Mountain or Underground location', () => {
	for (const [name, want] of [['Banks of the Anduin', 2], ['The East Bight', 2], ['x', 4]] as const) {
		let g = start()
		hero(g, 'Gimli')
		hero(g, 'Elrond')
		assert.ok(why(g, 'Ancestral Knowledge'))
		const id = name === 'x' ? any((c) => c.type === 'Location' && /\bUnderground\b/.test(c.traits ?? '') && Number(c.qp) > 4 && !/progress|Immune/i.test(`${c.text} ${c.kw}`)) : find(name, 'Location')
		const l = put(g, id, { zone: 'active', ctl: null, owner: null })
		g.active = l
		g = play(g, 'Ancestral Knowledge')
		assert.equal(g.inst[l].progress, want, CARDS[id].name)
	}
})

test('Drinking Song, Entmoot and Daeron’s Runes', () => {
	let g = start()
	hero(g, 'Pippin')
	const song = find('Drinking Song', 'Event')
	g.players[0].hand = [song, ...g.players[0].deck.splice(0, 3)]
	const all = g.players[0].deck.length + 3
	g = tryApply(g, { t: 'play', player: 0, hand: 0 } as never).g
	assert.deepEqual([g.players[0].hand.length, g.players[0].deck.length], [4, all - 4])
	hero(g, 'Treebeard')
	const ent = any((c) => c.type === 'Ally' && /\bEnt\./.test(c.traits ?? '') && c.back === 'player')
	g.players[0].deck.unshift(ent)
	g = play(g, 'Entmoot')
	assert.deepEqual(g.players[0].hand, [ent])
	g.players[0].deck = g.players[0].deck.filter((id) => id !== ent)
	g = play(g, 'Entmoot')
	assert.deepEqual(g.players[0].hand, [])
	g = play(g, "Daeron's Runes")
	assert.equal(g.players[0].hand.length, 1)
})

test('The Evening Star goes again for each copy in the discard pile', () => {
	let g = start()
	hero(g, 'Elrond')
	assert.ok(why(g, 'The Evening Star'))
	const a = place(g, 'The East Bight')
	const b = place(g, 'The East Bight')
	g.players[0].discard = [find('The Evening Star', 'Event')]
	g = play(g, 'The Evening Star')
	assert.equal(g.inst[a].progress + g.inst[b].progress, 4)
})

test('Familiar Lands lowers only locations with an attachment', () => {
	let g = start()
	hero(g, 'Elrond')
	const a = place(g, 'The East Bight')
	const b = place(g, 'The East Bight')
	assert.ok(why(g, 'Familiar Lands'))
	put(g, any((c) => c.type === 'Attachment' && c.back === 'player'), { zone: 'attached', attachedTo: a })
	const was = stat(g, b, 'threat')
	g = play(g, 'Familiar Lands')
	assert.deepEqual([stat(g, a, 'threat'), stat(g, b, 'threat')], [Math.max(0, was - 2), was])
})

test('Forest Patrol and Infighting', () => {
	let g = start()
	hero(g, 'Aragorn')
	const a = foe(g, 'Hill Troll')
	const b = foe(g, 'Hill Troll')
	assert.ok(why(g, 'Forest Patrol') && why(g, 'Infighting'))
	put(g, any((c) => c.type === 'Attachment' && /\bTrap\b/.test(c.traits ?? '') && c.back === 'player'), { zone: 'attached', attachedTo: a })
	put(g, find('Aragorn', 'Hero'), { res: 9 })
	g.inst[put(g, find('Faramir', 'Hero'), { res: 9 })].res = 9
	g = play(g, 'Forest Patrol')
	assert.equal(g.inst[a].damage, 3)
	g = play(g, 'Infighting')
	assert.deepEqual([g.inst[a].damage, g.inst[b].damage], [0, 3])
})

test('In the Shadows weakens enemies with an engagement cost above your threat', () => {
	let g = start()
	hero(g, 'Elrond')
	g.phase = 'combat'
	const a = foe(g, 'King Spider', { zone: 'engaged', ctl: 0 })
	const b = foe(g, 'Hill Troll', { zone: 'engaged', ctl: 0 })
	g.players[0].threat = 25
	const was = [a, b].map((u) => stat(g, u, 'atk'))
	const id = find('In the Shadows', 'Event')
	assert.equal(costOf(g, 0, id), 3)
	hero(g, 'Pippin')
	assert.equal(costOf(g, 0, id), 2)
	g = play(g, 'In the Shadows')
	assert.deepEqual([a, b].map((u) => stat(g, u, 'atk')), [was[0], was[1] - 1])
})

test('Advance Warning: no engagement checks this phase, only this phase', () => {
	for (const warned of [true, false]) {
		let g = start()
		hero(g, 'Elrond')
		g.phase = 'encounter'
		const a = foe(g, 'King Spider')
		g.queue = [{ kind: 'optEngage', player: 0, options: [a] } as never]
		g.jobs = [{ title: '', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, sys: { k: 'engageChecks' } }]
		g.players[0].hand = [find('Advance Warning', 'Event')]
		g = tryApply(g, { t: 'engage', uid: null } as never).g
		assert.equal(g.queue[0]?.kind, 'offer')
		const r = tryApply(g, { t: 'offer', id: warned ? g.players[0].hand[0] : null } as never)
		assert.equal(r.err, null)
		assert.equal(r.g.inst[a].zone, warned ? 'staging' : 'engaged')
	}
})

test('Expert Trackers: offered on engaging, progress equal to the enemy’s threat', () => {
	let g = start()
	const scout = hero(g, 'Aragorn')
	g.phase = 'encounter'
	const l = place(g, 'The East Bight')
	const a = foe(g, 'King Spider')
	g.players[0].hand = [find('Expert Trackers', 'Event')]
	g.queue = [{ kind: 'optEngage', player: 0, options: [a] } as never]
	const r = tryApply(g, { t: 'engage', uid: a } as never)
	assert.equal(r.err, null)
	g = r.g
	assert.equal(g.queue[0]?.kind, 'offer')
	g = settle(tryApply(g, { t: 'offer', id: find('Expert Trackers', 'Event') } as never).g)
	assert.deepEqual([g.inst[scout].exhausted, g.inst[l].progress], [true, Number(CARDS[g.inst[a].id].threat)])
})

test('Far-sighted shows 5 cards and leaves the deck as it was', () => {
	let g = start()
	hero(g, 'Elrond')
	const deck = [...g.encounter]
	g = play(g, 'Far-sighted')
	assert.equal(g.queue[0]?.kind === 'peek' && g.queue[0].cards.length, Math.min(5, deck.length))
	g = tryApply(g, { t: 'peek', bottom: false } as never).g
	assert.deepEqual([g.encounter, g.players[0].threat], [deck, 31])
})

// ── second part ──
const active1 = (g: Game, name: string) => (g.active = place(g, name, { zone: 'active' }))
/** From the quest phase to the end of staging; the quest cards turned up. */
function stage(g: Game): { g: Game; seen: number } {
	g.queue = [{ kind: 'commit', player: 0 }]
	let r = tryApply(g, { t: 'commit', player: 0, uids: [] } as never)
	assert.equal(r.err, null)
	for (let k = 0; k < 30 && r.g.queue.length && ['quest', 'staging'].includes(r.g.phase); k++) r = tryApply(r.g, botMove(r.g)!)
	return { g: r.g, seen: r.g.revealed ?? 0 }
}
const dull = (c: (typeof CARDS)[string]) => c.back !== 'player' && !c.unique && !c.kw && !/When Revealed|Forced|While|Surge|Doomed|Immune|Travel/i.test(c.text ?? '')
const calm = () => any((c) => c.type === 'Location' && dull(c))

test('Second part: every printing is read', () => {
	let k = 0
	for (const c of Object.values(CARDS))
		if (c.type === 'Event' && /^(Distant Stars|Expecting Mischief|Gildor.s Counsel|The Hidden Way|Interrogation)$/.test(c.name)) {
			k++
			assert.ok(!parseEffect(eventAbility(c.id)!.body, { name: c.name, players: 1, player: true }).some((s) => s.s === 'manual'), `${c.name} ${c.pack}`)
		}
	assert.ok(k >= 6)
})

test("Gildor's Counsel: one card less, never the last, before committing", () => {
	let g = start()
	const e = hero(g, 'Elrond')
	assert.match(why(g, "Gildor's Counsel")!, /1 card/)
	g.moreReveals = 2
	g.inst[e].committed = true
	assert.match(why(g, "Gildor's Counsel")!, /before characters commit/)
	g.inst[e].committed = false
	g.encounter = Array(12).fill(calm())
	const plain = stage(structuredClone(g)).seen
	assert.equal(plain, 3)
	g = play(g, "Gildor's Counsel")
	assert.equal(stage(structuredClone(g)).seen, 2)
	g.counsel!.n = 9
	assert.equal(stage(g).seen, 1)
})

test('The Hidden Way: a location from the top 5 becomes active, one card less', () => {
	let g = start()
	hero(g, 'Elrond')
	const old = active1(g, 'Banks of the Anduin')
	const foeId = find('Dol Guldur Orcs', 'Enemy')
	g.encounter = [foeId, calm(), ...Array(8).fill(foeId)]
	const c = find('The Hidden Way', 'Event')
	g.players[0].hand = [c]
	g.jobs = [{ title: 'The Hidden Way', steps: parseEffect(eventAbility(c)!.body, { name: 'The Hidden Way', players: 1, player: true }), i: 0, src: null, srcId: c, player: 0, that: [], picks: {} }]
	g.queue = [{ kind: 'ask', title: '', text: '', player: 0, key: 'x', yes: '', no: '' } as never]
	g = tryApply(g, { t: 'answer', yes: true } as never).g
	assert.equal(g.queue[0]?.kind, 'search')
	g = settle(g)
	assert.equal(g.inst[old].zone, 'staging')
	assert.equal(g.inst[g.active!].id, calm())
	assert.equal(g.encounter.length, 9)
	assert.equal(stage(g).seen, 0)
})

test('The Hidden Way is offered at the beginning of the quest phase', () => {
	let g = start()
	hero(g, 'Elrond')
	g.phase = 'planning'
	g.players[0].hand = [find('The Hidden Way', 'Event')]
	g.queue = [{ kind: 'action', why: '', next: '' }]
	g.jobs = [{ title: '', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, sys: { k: 'phase', to: 'quest' } } as never]
	g.queue = [{ kind: 'ask', title: '', text: '', player: 0, key: 'x', yes: '', no: '' } as never]
	g = tryApply(g, { t: 'answer', yes: true } as never).g
	assert.equal(g.queue[0]?.kind, 'offer')
})

test('Expecting Mischief: 2 damage to the first enemy revealed, not the second', () => {
	let g = start()
	hero(g, 'Elrond')
	const tough = any((c) => c.type === 'Enemy' && dull(c) && Number(c.hp) > 3)
	g.encounter = [calm(), tough, tough, ...Array(5).fill(calm())]
	g.moreReveals = 2
	g = play(g, 'Expecting Mischief')
	g = stage(g).g
	const out = Object.values(g.inst).filter((i) => i.id === tough)
	assert.deepEqual(out.map((i) => i.damage).sort(), [0, 2])
	g.phase = 'staging'
	assert.ok(why(g, 'Expecting Mischief'))
})

test('Distant Stars swaps the active location', () => {
	let g = start()
	const r = hero(g, 'Aragorn')
	hero(g, 'Elrond')
	assert.match(why(g, 'Distant Stars')!, /active location/)
	const old = active1(g, 'Banks of the Anduin')
	g.encounter = [find('Dol Guldur Orcs', 'Enemy'), calm()]
	g = play(g, 'Distant Stars')
	assert.ok(g.inst[r].exhausted)
	assert.ok(!g.inst[old] || g.inst[old].zone !== 'active')
	assert.equal(g.inst[g.active!].id, calm())
})

test('Interrogation: see X cards, discard one, the rest stay in order', () => {
	let g = start()
	hero(g, 'Elrond')
	const f = foe(g, 'Dol Guldur Orcs')
	assert.match(why(g, 'Interrogation')!, /Trap/)
	put(g, any((c) => c.type === 'Attachment' && /\bTrap\b/.test(c.traits ?? '')), { zone: 'attached', attachedTo: f })
	const x = Number(CARDS[g.inst[f].id].threat)
	const ids = Object.values(CARDS).filter((c) => c.type === 'Location' && dull(c)).slice(0, x + 2).map((c) => c.id)
	g.encounter = [...ids]
	g = play(g, 'Interrogation')
	assert.deepEqual(g.encounter, ids.slice(1))
	assert.equal(g.encDiscard.at(-1), ids[0])
})
