// Journey in the Dark: Doom, Doom, Doom and The Balrog, the Bridge, Mazarbul, the Cave-troll, Nightmare weapons.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { parseEffect } from './dsl'
import { attachTargetOk, attackable, defenders, engaged, hasKw, kwNum, newGame, questTotals, runJobs, stageBlocked, stat, tryApply } from './engine'
import type { Game, Inst, Job } from './types'

const id = (name: string) => Object.values(CARDS).find((c) => c.name === name && /Journey in the Dark/.test(c.set ?? ''))!.id
const ALLY = Object.values(CARDS).find((c) => c.type === 'Ally' && c.back === 'player' && c.hp === 2 && c.will === 1)!.id
function put(g: Game, cid: string, zone: Inst['zone'], more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id: cid, side: 'A', zone, ctl: null, owner: null, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: true, ...more }
	return uid
}
const fresh = (decks = ['coreLeadership'], sc = 'Q0B.05', seed = 5): Game => newGame({ seed, scenario: sc, mode: sc[0] === 'N' ? 'nightmare' : 'normal', players: decks.map((d, k) => ({ name: `P${k + 1}`, deck: starterDeck(d) })) })
const move = (g: Game, it: Parameters<typeof tryApply>[1]) => {
	const r = tryApply(g, it)
	assert.equal(r.err, null)
	return r.g
}
const onBot = (g: Game, stop: (g: Game) => boolean, max = 400): Game => {
	for (let k = 0; k < max && !stop(g) && !g.ended; k++) {
		const it = botMove(g)
		assert.ok(it, `stuck in ${g.phase}`)
		g = move(g, it)
	}
	return g
}
/** An empty table at a stage of the quest. */
function at(stage: number, decks?: string[], sc?: string): Game {
	const g = fresh(decks, sc)
	g.queue = []
	g.jobs = []
	g.round = 1
	g.phase = 'planning'
	for (const i of Object.values(g.inst)) if (i.zone === 'staging' && card(i.id).type !== 'Nightmare') delete g.inst[i.uid]
	const at = g.questDeck.findIndex((x) => card(x).cost === stage)
	g.quest = put(g, g.questDeck[at], 'quest', { side: 'B' })
	g.questDeck = g.questDeck.slice(at + 1)
	g.stage = stage
	return g
}
function run(g: Game, name: string, kind: 'text' | 'shadow', more: Partial<Job> = {}) {
	const c = CARDS[id(name)]
	const body = (kind === 'text' ? c.text! : c.shadow!).replace(/<[^>]+>/g, '').replace(/^.*?(?:When Revealed|Shadow|Travel): /s, '')
	const st = parseEffect(body, { name, players: g.players.length, x: true, shadow: kind === 'shadow' })
	assert.ok(!JSON.stringify(st).includes('"manual"'), `${name}: ${JSON.stringify(st)}`)
	g.jobs.unshift({ title: name, steps: st, i: 0, src: null, srcId: c.id, player: 0, that: [], picks: {}, ...more })
	runJobs(g)
}
const take = (g: Game, name: string) => {
	const p = g.piles['Set aside']
	return p.splice(p.indexOf(id(name)), 1)[0]
}
const named = (g: Game, name: string) => Object.values(g.inst).find((i) => card(i.id).name === name)
const heroOf = (g: Game, p = 0) => Object.values(g.inst).filter((i) => i.zone === 'play' && i.ctl === p && card(i.id).type === 'Hero')
const to = (g: Game, phase: 'quest' | 'travel') => {
	g.jobs.push({ title: '', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, sys: { k: 'phase', to: phase } })
	runJobs(g)
}

test('setup: 10 damage tokens on Doom, one location for each player', () => {
	for (const [sc, all] of [['Q0B.05', 4], ['E0B.05', 4], ['N0B.05', 5]] as const)
		for (const decks of [['coreLeadership'], ['coreLeadership', 'coreTactics']]) {
			const g0 = fresh(decks, sc)
			const g = onBot(g0, (x) => x.phase === 'planning')
			const locs = Object.values(g.inst).filter((i) => i.zone === 'staging' && card(i.id).type === 'Location')
			assert.equal(locs.length, decks.length)
			assert.equal(new Set(locs.map((i) => i.id)).size, decks.length)
			assert.equal(named(g, 'Doom, Doom, Doom')!.damage, 10)
			assert.equal(g.encounter.length, g0.encounter.length + all - decks.length)
		}
})

test('the last token brings The Balrog, and he attacks at once and every quest phase', () => {
	let g = at(1)
	put(g, id('Doom, Doom, Doom'), 'staging', { damage: 1 })
	g.phase = 'staging'
	to(g, 'travel')
	const b = named(g, 'The Balrog')!
	assert.equal(b.zone, 'staging')
	assert.ok(g.queue[0]?.kind === 'defend' && g.queue[0].enemy === b.uid)
	assert.ok(hasKw(g, b.uid, 'Immune to player card effects') && hasKw(g, b.uid, 'Indestructible'))
	g = onBot(g, (x) => x.phase !== 'staging')
	g.queue = []
	g.jobs = []
	g.phase = 'staging'
	g.combat = undefined
	to(g, 'travel')
	assert.ok(g.queue[0]?.kind === 'defend')
	assert.equal(Object.values(g.inst).filter((i) => card(i.id).name === 'The Balrog').length, 1)
	// Fool of a Took!
	const f = at(1)
	const doom = put(f, id('Doom, Doom, Doom'), 'staging', { damage: 4 })
	run(f, 'Fool of a Took!', 'text')
	assert.equal(f.inst[doom].damage, 3)
	put(f, take(f, 'The Balrog'), 'staging')
	run(f, 'Fool of a Took!', 'text')
	assert.ok(f.queue[0]?.kind === 'defend')
	assert.equal(f.inst[doom].damage, 3)
})

test('The Balrog counts as engaged with the first player, who alone attacks him', () => {
	const g = at(1, ['coreLeadership', 'coreTactics'])
	const b = put(g, take(g, 'The Balrog'), 'staging')
	assert.ok(engaged(g, 0).some((i) => i.uid === b))
	assert.ok(attackable(g, 0).includes(b))
	for (const h of heroOf(g, 1)) h.gains = ['Ranged']
	assert.ok(!attackable(g, 1).includes(b))
	assert.equal(questTotals(g).threat, 5)
	g.phase = 'travel'
	g.jobs.push({ title: '', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, sys: { k: 'phase', to: 'encounter' } })
	runJobs(g)
	assert.ok(!g.queue.some((q) => q.kind === 'optEngage'), 'cannot be optionally engaged')
})

test('The Great Bridge: a hero for X damage, and The Balrog can be destroyed', () => {
	const setup = () => {
		const g = at(3, ['coreLeadership', 'coreTactics'])
		const b = put(g, take(g, 'The Balrog'), 'staging', { damage: 24 })
		const br = put(g, take(g, 'The Great Bridge'), 'active')
		g.active = br
		assert.ok(stageBlocked(g))
		g.inst[br].progress = 5
		runJobs(Object.assign(g, { jobs: [{ title: '', steps: [{ s: 'note', text: 'x' }], i: 0, src: null, player: 0, that: [], picks: {} }] }))
		return { g, b }
	}
	// the first player passes, the second does it
	const { g: g0, b } = setup()
	let g = g0
	assert.ok(!named(g, 'The Great Bridge'))
	assert.ok(g.queue[0]?.kind === 'ask' && g.queue[0].player === 0)
	g = move(g, { t: 'answer', yes: false })
	assert.ok(g.queue[0]?.kind === 'ask' && g.queue[0].player === 1)
	g = move(g, { t: 'answer', yes: true })
	const q = g.queue[0]
	assert.ok(q?.kind === 'choose' && q.options.every((u) => g.inst[u].ctl === 1))
	g = move(g, { t: 'choose', uids: [q.options[0]] })
	assert.ok(!g.inst[b], 'no longer indestructible')
	assert.ok(g.victory.some((x) => card(x).name === 'The Balrog'))
	assert.equal(stageBlocked(g), null)
	// once somebody has, nobody else is asked; the damage is the threat cost
	const two = setup()
	two.g.inst[two.b].damage = 0
	let h = move(two.g, { t: 'answer', yes: true })
	const c = h.queue[0]
	assert.ok(c?.kind === 'choose')
	const pick = c.options.find((u) => Number(card(h.inst[u].id).cost) > 0)!
	const cost = Number(card(h.inst[pick].id).cost)
	h = move(h, { t: 'choose', uids: [pick] })
	assert.equal(h.inst[two.b].damage, cost)
	assert.ok(h.inst[two.b].noKw && !hasKw(h, two.b, 'Indestructible') && !hasKw(h, two.b, 'Immune to player card effects'))
	assert.ok(!h.queue.some((x) => x.kind === 'ask'))
})

test('Drums in the Deep: an extra card without enemies, tokens to advance', () => {
	const more = (enemy: boolean) => {
		const g = at(2)
		if (enemy) put(g, id('Moria Orc'), 'staging')
		to(g, 'quest')
		return g.moreReveals
	}
	assert.equal(more(false), 1)
	assert.equal(more(true), 0)
	const g = at(2, ['coreLeadership', 'coreTactics'])
	g.inst[g.quest!].res = 5
	assert.ok(stageBlocked(g))
	g.inst[g.quest!].res = 6
	assert.equal(stageBlocked(g), null)
	const m = put(g, take(g, 'Chamber of Mazarbul'), 'staging')
	assert.ok(stageBlocked(g))
	delete g.inst[m]
	// a defeated enemy adds one
	const o = put(g, id('Moria Orc'), 'staging', { damage: 3 })
	g.jobs.push({ title: '', steps: [{ s: 'note', text: 'x' }], i: 0, src: null, player: 0, that: [], picks: {} })
	runJobs(g)
	assert.ok(!g.inst[o])
	assert.equal(g.inst[g.quest!].res, 7)
})

test('Chamber of Mazarbul: Orc-chieftan and a different enemy', () => {
	let g = at(2, ['coreLeadership', 'coreTactics'])
	run(g, 'Chamber of Mazarbul', 'text')
	let q = g.queue[0]
	assert.ok(q?.kind === 'search' && q.cards.every((x) => card(x).name === 'Orc-chieftan'))
	assert.notEqual(tryApply(g, { t: 'search', picks: [] }).err, null)
	g = move(g, { t: 'search', picks: [0] })
	q = g.queue[0]
	assert.ok(q?.kind === 'search' && q.player === 1 && q.cards.length > 3 && !q.cards.some((x) => card(x).name === 'Orc-chieftan'))
	g = move(g, { t: 'search', picks: [0] })
	assert.equal(Object.values(g.inst).filter((i) => i.zone === 'staging' && card(i.id).type === 'Enemy').length, 2)
	// allies can't defend against him, and nothing attaches to him
	const boss = named(g, 'Orc-chieftan')!
	const a = put(g, ALLY, 'play', { ctl: 0, owner: 0, enc: false })
	assert.ok(!defenders(g, 0, boss.uid).includes(a) && defenders(g, 0).includes(a))
	Object.assign(boss, { zone: 'engaged', ctl: 0 })
	assert.match(attachTargetOk(g, Object.values(CARDS).find((c) => c.name === 'Forest Snare')!.id, boss.uid, 0) ?? '', /can't have attachments/)
})

test('Mines of Moria takes the progress first; the Cave-troll takes it away', () => {
	const g = at(1)
	const mine = put(g, id('Mines of Moria'), 'staging', { progress: 1 })
	g.jobs.push({ title: '', steps: [{ s: 'progress', to: { r: 'quest' }, n: 5 }], i: 0, src: null, player: 0, that: [], picks: {} })
	runJobs(g)
	assert.ok(!g.inst[mine], 'explored with 3')
	assert.equal(g.inst[g.quest!].progress, 2)
	const troll = put(g, id('Great Cave-troll'), 'engaged', { ctl: 0 })
	const a = put(g, ALLY, 'play', { ctl: 0, owner: 0, enc: false })
	const def = stat(g, a, 'def')
	g.inst[g.quest!].progress = 10
	g.jobs.push({ title: '', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, sys: { k: 'attackDamage', enemy: troll, player: 0, defender: a } })
	runJobs(g)
	assert.equal(g.inst[g.quest!].progress, 10 - (6 - def - 2))
})

test('35 threat: worse shadows; Many-pillard Hall; Moria Archer', () => {
	for (const [threat, plus] of [[34, 1], [35, 2]]) {
		const g = at(1)
		const o = put(g, id('Moria Orc'), 'engaged', { ctl: 0 })
		g.combat = { player: 0, enemies: [], stage: 'enemy' }
		g.players[0].threat = threat
		run(g, 'Many-pillard Hall', 'shadow', { attack: o })
		assert.equal(stat(g, o, 'atk'), 3 + plus)
		const hero = heroOf(g)[0].uid
		const steward = Object.values(CARDS).find((c) => c.name === 'Steward of Gondor')!.id
		const at2 = [0, 1, 2].map(() => put(g, steward, 'attached', { ctl: 0, owner: 0, enc: false, attachedTo: hero }))
		run(g, 'Mines of Moria', 'shadow', { attack: o })
		const q = g.queue[0]
		assert.ok(q?.kind === 'choose')
		assert.equal(q.max, plus)
		assert.deepEqual(q.options, at2, 'not The One Ring')
	}
	const g = at(1, ['coreLeadership', 'coreTactics'])
	const h = put(g, id('Many-pillard Hall'), 'staging')
	put(g, id('Many-pillard Hall'), 'staging')
	assert.equal(stat(g, h, 'threat'), 3)
	run(g, 'Moria Archer', 'text')
	assert.ok(g.queue[0]?.kind === 'assign' && g.queue[0].n === 2)
})

test('Deep Fissure compares by itself', () => {
	for (const [top, dies] of [['Ancient Guardroom', true], ['Many-pillard Hall', false], ['Deep Fissure', false]] as const) {
		const g = at(1)
		const a = put(g, ALLY, 'play', { ctl: 0, owner: 0, enc: false, committed: true })
		g.encounter.unshift(id(top))
		run(g, 'Deep Fissure', 'text')
		assert.equal(!g.inst[a], dies, top)
		assert.equal(g.queue.length, 0)
	}
})

test('Nightmare: weapons wait for The Balrog, 3B needs him beaten, heroes stay dead', () => {
	const g = at(1, undefined, 'N0B.05')
	g.encDiscard.push(id('Fiery Whip'))
	run(g, 'Fiery Whip', 'text')
	assert.ok(!g.encDiscard.includes(id('Fiery Whip')))
	assert.equal(g.waiting?.length, 1)
	g.jobs.push({ title: '', steps: [{ s: 'addNamed', name: 'Balrog', to: 'staging' }], i: 0, src: null, player: 0, that: [], picks: {} })
	runJobs(g)
	const b = named(g, 'The Balrog')!.uid
	assert.equal(stat(g, b, 'def'), 10)
	assert.equal(kwNum(g, b, 'Archery'), 4)
	// Flaming Sword as his shadow card
	g.inst[b].shadows = [id('Flaming Sword')]
	run(g, 'Flaming Sword', 'shadow', { attack: b, fx: 'shadow' })
	assert.equal(stat(g, b, 'atk'), 9)
	assert.equal(kwNum(g, b, 'Regenerate'), 4)
	assert.deepEqual(g.inst[b].shadows, [], 'one copy only')
	const g3 = at(3, undefined, 'N0B.05')
	assert.ok(stageBlocked(g3))
	g3.victory.push(take(g3, 'The Balrog'))
	assert.equal(stageBlocked(g3), null)
	const hero = heroOf(g3)[0].id
	g3.players[0].discard.push(hero)
	assert.match(tryApply(g3, { t: 'manual', op: { op: 'fetch', from: 'discard', id: hero, player: 0, to: 'play' } }).err ?? '', /cannot leave/)
})

test('Nightmare: Zirakzigil Archer, Glowing Fissure, Cut Off', () => {
	const g = at(1, ['coreLeadership', 'coreTactics'], 'N0B.05')
	const three = Object.values(CARDS).find((c) => c.back === 'player' && c.type === 'Event' && c.cost === 3)!.id
	g.players[0].hand = [three]
	run(g, 'Zirakzigil Archer', 'text')
	assert.ok(g.queue[0]?.kind === 'assign' && g.queue[0].n === 3)
	g.queue = []
	g.players[0].hand = []
	run(g, 'Zirakzigil Archer', 'text')
	assert.equal(g.queue.length, 0)
	let f = at(1, ['coreLeadership', 'coreTactics'], 'N0B.05')
	const loc = put(f, id('Glowing Fissure'), 'staging')
	assert.equal(stat(f, loc, 'threat'), 1)
	f.phase = 'quest'
	f.queue = [{ kind: 'commit', player: 1 }]
	f = move(f, { t: 'commit', player: 1, uids: [heroOf(f, 1)[0].uid] })
	const q = f.queue[0]
	assert.ok(q?.kind === 'choose' && q.options.every((u) => f.inst[u].ctl === 1))
	f = move(f, { t: 'choose', uids: [q.options[0]] })
	assert.equal(stat(f, loc, 'threat'), 2)
	let c = at(1, undefined, 'N0B.05')
	run(c, 'Cut Off', 'text')
	c = move(c, { t: 'answer', yes: true, pick: 1 })
	c.jobs.push({ title: '', steps: [{ s: 'progress', to: { r: 'quest' }, n: 5 }], i: 0, src: null, player: 0, that: [], picks: {} })
	runJobs(c)
	assert.equal(c.inst[c.quest!].progress, 0)
})

test('whole games end, without anything to do by hand but what your own cards ask', () => {
	for (const sc of ['E0B.05', 'Q0B.05', 'N0B.05'])
		for (let seed = 1; seed <= 4; seed++) {
			let g = fresh(['coreLeadership', 'coreSpirit'], sc, seed)
			for (let k = 0; k < 4000 && !g.ended; k++) {
				const q = g.queue[0]
				if (q?.kind === 'manual' && q.src) assert.equal(card(q.src).back === 'encounter' && card(q.src).type !== 'Hero', false, `${card(q.src).name}: ${q.text}`)
				g = move(g, botMove(g)!)
			}
			assert.ok(g.ended, `${sc} ${seed}`)
		}
})
