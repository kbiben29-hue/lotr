// Leadership events A-K that used to need doing by hand.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { cantPlay, eventAbility, newGame, runJobs, stat, tryApply } from './engine'
import { parseEffect } from './dsl'
import { abilities } from './text'
import { forbidden } from './rules'
import type { Game, Inst, Job } from './types'

const id = (name: string, type = 'Event') => Object.values(CARDS).find((c) => c.name === name && c.type === type)!.id
function act(g: Game, it: Parameters<typeof tryApply>[1]): Game {
	const r = tryApply(g, it)
	assert.equal(r.err, null)
	return r.g
}
function start(): Game {
	let g = newGame({ seed: 7, scenario: 'Q01.1', mode: 'normal', players: [{ name: 'P1', deck: starterDeck('coreLeadership') }, { name: 'P2', deck: starterDeck('coreLeadership') }] })
	while (g.queue[0]?.kind === 'mulligan' || g.phase === 'setup') g = act(g, botMove(g)!)
	return g
}
function put(g: Game, cid: string, zone: Inst['zone'] = 'play', more: Partial<Inst> = {}): Inst {
	const uid = g.next++
	return (g.inst[uid] = { uid, id: cid, side: 'A', zone, ctl: 0, owner: 0, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: card(cid).back !== 'player', ...more })
}
const heroOf = (g: Game, p = 0) => Object.values(g.inst).find((i) => i.zone === 'play' && i.ctl === p && card(i.id).type === 'Hero')!
const foe = (g: Game) => put(g, id('Hill Troll', 'Enemy'), 'engaged', { enc: true })
/** Runs an event's effect, answering yes to everything. */
function play(g: Game, name: string, player = 0): Game {
	const c = card(id(name))
	const a = eventAbility(c.id)!
	const steps = parseEffect(a.body, { name, players: 2, player: true })
	assert.ok(steps.every((s) => s.s !== 'manual'), name)
	const job: Job = { title: name, steps, i: 0, src: null, srcId: c.id, player, that: [], picks: {} }
	g.queue = []
	g.jobs = [job]
	runJobs(g)
	for (let k = 0; k < 20 && g.queue.length && g.queue[0].kind !== 'manual'; k++) g = act(g, botMove(g)!)
	return g
}

test('Descendants of Kings readies Dúnedain, one for each enemy engaged', () => {
	let g = start()
	const ranger = Object.values(CARDS).find((c) => c.type === 'Ally' && /\bDúnedain\./.test(c.traits ?? ''))!
	const a = put(g, ranger.id, 'play', { exhausted: true })
	foe(g)
	g = play(g, 'Descendants of Kings')
	assert.equal(g.inst[a.uid].exhausted, false)
})

test('Knowledge of the Enemy: a resource for each enemy engaged', () => {
	let g = start()
	foe(g)
	foe(g)
	const sum = (x: Game) => Object.values(x.inst).filter((i) => i.zone === 'play' && i.ctl === 0).reduce((t, i) => t + i.res, 0)
	const before = sum(g)
	g = play(g, 'Knowledge of the Enemy')
	assert.equal(sum(g), before + 2)
})

test('Follow Me! takes the first player token and draws', () => {
	let g = start()
	const hand = g.players[1].hand.length
	g = play(g, 'Follow Me!', 1)
	assert.equal(g.first, 1)
	assert.equal(g.players[1].hand.length, hand + 1)
})

test('Horns! Horns! Horns!: the ally comes in, and goes back to the deck later', () => {
	let g = start()
	const ally = Object.values(CARDS).find((c) => c.type === 'Ally' && c.sphere === 'Leadership')!
	g.players[0].hand = [ally.id]
	g.players[1].hand = []
	g = play(g, 'Horns! Horns! Horns!')
	assert.ok(Object.values(g.inst).some((i) => i.id === ally.id && i.zone === 'play'))
	assert.equal(g.delayed?.filter((d) => d.at === 'phase').length, 1)
	assert.equal(g.delayed!.at(-1)!.job.that.length, 1)
})

test('Ever Onward spares one player the threat of a failed quest', () => {
	let g = start()
	g.players[0].hand = [id('Ever Onward')]
	g.players[1].hand = []
	heroOf(g).res = 3
	for (const i of Object.values(g.inst)) if (card(i.id).type === 'Hero' && i.ctl === 0) i.res = 3
	put(g, id('Hill Troll', 'Enemy'), 'staging', { enc: true })
	const before = g.players.map((p) => p.threat)
	g.phase = 'quest'
	g.queue = []
	g.jobs = [{ title: '', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, sys: { k: 'questResolve' } } as unknown as Job]
	runJobs(g)
	for (let k = 0; k < 10 && g.queue.length && g.players[1].threat === before[1]; k++) g = act(g, botMove(g)!)
	assert.equal(g.players[0].threat, before[0])
	assert.ok(g.players[1].threat > before[1])
})

test('Fresh Tracks: 1 damage, and no engagement check on that enemy', () => {
	let g = start()
	const troll = put(g, id('Hill Troll', 'Enemy'), 'staging', { enc: true })
	const a = abilities(card(id('Fresh Tracks')).text)[0]
	const job: Job = { title: 'Fresh Tracks', steps: parseEffect(a.body, { name: 'Fresh Tracks', players: 2, player: true }), i: 0, src: null, player: 0, that: [troll.uid], picks: {} }
	g.queue = []
	g.jobs = [job]
	runJobs(g)
	assert.equal(g.inst[troll.uid].damage, 1)
	assert.ok(forbidden(g, 'check', troll.uid))
})

/** A combat phase with one Hill Troll attacking P1: stops at the event offer or the defend prompt. */
function attacked(g: Game): { g: Game; troll: number } {
	const troll = foe(g)
	g.phase = 'combat'
	g.queue = []
	g.jobs = [{ title: '', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, sys: { k: 'enemyAttack', enemy: troll.uid, player: 0 } } as unknown as Job]
	runJobs(g)
	return { g, troll: troll.uid }
}
function holding(g: Game, name: string) {
	g.players[0].hand = [id(name)]
	g.players[1].hand = []
	for (const i of Object.values(g.inst)) if (card(i.id).type === 'Hero') i.res = 9
}

test('Anchor Watch sends exhausted characters to defend, one more for each copy in the discard pile', () => {
	const s = start()
	holding(s, 'Anchor Watch')
	s.players[0].discard = [id('Anchor Watch')]
	const mine = Object.values(s.inst).filter((i) => i.zone === 'play' && i.ctl === 0 && card(i.id).type === 'Hero')
	for (const h of mine) h.exhausted = true
	let { g } = attacked(s)
	assert.equal(g.queue[0].kind, 'offer')
	g = act(g, { t: 'offer', id: id('Anchor Watch') })
	g = act(g, { t: 'choose', uids: [mine[0].uid, mine[1].uid] })
	const h = g.queue[0]
	assert.ok(h.kind === 'defend' && h.all)
	assert.equal(h.options.length, 2)
	assert.ok(tryApply(g, { t: 'defend', uid: null }).err)
	g = act(g, botMove(g)!)
	assert.equal(g.queue.some((q) => q.kind === 'defend'), false)
})

test('Hold the Line: three defenders, and tactics resources ready the unhurt ones', () => {
	const s = start()
	holding(s, 'Hold the Line')
	const tac = put(s, Object.values(CARDS).find((c) => c.type === 'Hero' && c.sphere === 'Tactics')!.id, 'play', { res: 2, ctl: 1, owner: 1 })
	const extra = put(s, card(heroOf(s).id).id, 'play')
	let { g } = attacked(s)
	g = act(g, { t: 'offer', id: id('Hold the Line') })
	const h = g.queue[0]
	assert.ok(h.kind === 'defend' && h.max === 3 && h.options.includes(extra.uid))
	const three = h.options.filter((u) => g.inst[u].ctl === 0).slice(0, 3)
	g = act(g, { t: 'defend', uid: three[0], more: three.slice(1) })
	for (let k = 0; k < 8 && g.queue.length; k++) {
		const q = g.queue[0]
		g = act(g, q.kind === 'choose' ? { t: 'choose', uids: [q.options[0]] } : botMove(g)!)
		if (g.inst[tac.uid].res === 0) break
	}
	assert.equal(g.inst[tac.uid].res, 0)
	assert.ok(three.some((u) => g.inst[u] && !g.inst[u].exhausted))
})

test('Dawn Take You All: only before attacks resolve, one shadow card each', () => {
	let g = start()
	const troll = foe(g)
	g.phase = 'combat'
	g.queue = []
	holding(g, 'Dawn Take You All')
	assert.ok(tryApply(g, { t: 'play', player: 0, hand: 0 }).err)
	g.inst[troll.uid].shadows = [g.encounter[0]]
	g = play(g, 'Dawn Take You All')
	assert.equal(g.inst[troll.uid].shadows.length, 0)
})

test('The Gathering Storm adds an enemy and discounts the next ally', () => {
	let g = start()
	g.encounter.unshift(id('Hill Troll', 'Enemy'))
	g.phase = 'planning'
	g = play(g, 'The Gathering Storm')
	assert.ok(g.players[0].storm!.n > 0)
	assert.ok(Object.values(g.inst).some((i) => i.zone === 'staging' && card(i.id).type === 'Enemy'))
})

test('Doom Hangs Still: no threat from a failed quest, or skip the quest', () => {
	let g = start()
	g.players[0].threat = 20
	g = play(g, 'Doom Hangs Still')
	assert.equal(g.calm, g.round)
	g.players[0].threat = 40
	const before = g.players[0].threat
	const a = abilities(card(id('Doom Hangs Still')).text).find((x) => x.valour)!
	g.queue = []
	g.jobs = [{ title: 'Doom Hangs Still', steps: parseEffect(a.body, { name: 'Doom Hangs Still', players: 2, player: true }), i: 0, src: null, player: 0, that: [], picks: {} }]
	runJobs(g)
	assert.equal(g.skipQuest, g.round)
	assert.equal(g.players[0].threat, before + 2)
})

test('Grave Cairn: the fallen character’s attack goes to another', () => {
	let g = start()
	const to = heroOf(g)
	const gone = heroOf(g, 1)
	const c = card(id('Grave Cairn'))
	g.queue = []
	g.jobs = [{ title: c.name, steps: parseEffect(eventAbility(c.id)!.body, { name: c.name, players: 2, player: true }), i: 0, src: null, player: 0, that: [gone.uid], picks: {}, fallen: 3 }]
	runJobs(g)
	g = act(g, { t: 'choose', uids: [to.uid] })
	assert.deepEqual(g.inst[to.uid].mods.map((m) => [m.stat, m.n]), [['atk', 3]])
})

const ally = (trait: string) => Object.values(CARDS).find((c) => c.type === 'Ally' && !c.unique && new RegExp(`\\b${trait}\\b`).test(c.traits ?? ''))!.id
/** Player 1 plays it from hand, with every hero able to pay, and answers every choice. */
function cast(g: Game, name: string): Game {
	for (const i of Object.values(g.inst)) if (i.zone === 'play' && i.ctl === 0 && card(i.id).type === 'Hero') i.res = 5
	g.players[0].hand = [id(name)]
	g = act(g, { t: 'play', player: 0, hand: 0 })
	for (let k = 0; k < 20 && g.queue.length && g.queue[0].kind !== 'action' && g.queue[0].kind !== 'manual'; k++) {
		const h = g.queue[0]
		// the most it can for X
		g = act(g, h.kind === 'ask' && h.options ? { t: 'answer', yes: true, pick: h.options.length - 1 } : botMove(g)!)
	}
	assert.notEqual(g.queue[0]?.kind, 'manual')
	return g
}
function planning(): Game {
	let g = start()
	for (let k = 0; k < 20 && g.phase !== 'planning'; k++) g = act(g, botMove(g)!)
	return g
}

test('Second Breakfast: each player takes back the topmost attachment', () => {
	const att = id('Steward of Gondor', 'Attachment')
	let g = planning()
	for (const P of g.players) P.discard = [att, ally('Gondor')]
	g = cast(g, 'Second Breakfast')
	assert.ok(g.players[1].hand.includes(att))
	assert.ok(g.players[0].hand.includes(att))
})

test('To me! O my kinsfolk!: the Dwarf goes under the deck when the phase ends', () => {
	let g = planning()
	g.players[0].discard = [ally('Dwarf')]
	g.players[0].hand = [id('To me! O my kinsfolk!')]
	for (const i of Object.values(g.inst)) if (i.zone === 'play' && i.ctl === 0 && card(i.id).name === 'Glóin') i.id = id('Éowyn', 'Hero')
	assert.match(cantPlay(g, 0, 0) ?? '', /Dwarf hero/)
	heroOf(g).id = id('Dáin Ironfoot', 'Hero')
	g = cast(g, 'To me! O my kinsfolk!')
	assert.ok(Object.values(g.inst).some((i) => i.id === ally('Dwarf') && i.zone === 'play'))
	assert.equal(g.delayed?.length, 1)
})

test('Men of the West: X Outlands allies come back', () => {
	let g = planning()
	g.players[0].discard = [ally('Outlands'), ally('Outlands')]
	g = cast(g, 'Men of the West')
	assert.equal(g.players[0].discard.filter((x) => x === ally('Outlands')).length, 0)
})

test('Parting Gifts moves resources; Strength of Arms needs three leadership heroes', () => {
	let g = planning()
	const each = (x: Game) => Object.values(x.inst).filter((i) => i.zone === 'play' && card(i.id).type === 'Hero').map((i) => i.res)
	const total = (x: number[]) => x.reduce((t, n) => t + n, 0)
	g = cast(g, 'Parting Gifts')
	// player 1's heroes were given 5 each; nothing is made or lost, only moved
	assert.equal(total(each(g)), 15 + total(each(planning()).slice(3)))
	assert.ok(each(g).some((n) => n > 5))
	g.players[0].hand = [id('Strength of Arms')]
	heroOf(g).res = 9
	assert.equal(cantPlay(g, 0, 0), null)
	heroOf(g).id = id('Éowyn', 'Hero')
	assert.match(cantPlay(g, 0, 0) ?? '', /printed/)
})

test('Swift and Silent comes back the first time only', () => {
	let g = planning()
	g.players[0].threat = 20
	heroOf(g).exhausted = true
	g = cast(g, 'Swift and Silent')
	assert.ok(g.players[0].hand.includes(id('Swift and Silent')))
	assert.equal(heroOf(g).exhausted, false)
	g = act(g, { t: 'play', player: 0, hand: g.players[0].hand.indexOf(id('Swift and Silent')) })
	for (let k = 0; k < 10 && g.queue.length && g.queue[0].kind !== 'action'; k++) g = act(g, botMove(g)!)
	assert.ok(g.players[0].discard.includes(id('Swift and Silent')))
})

test('Unlikely Friendship, Rear Guard and Traffic from Dale', () => {
	let g = planning()
	const res = (x: Game) => Object.values(x.inst).filter((i) => i.ctl === 0 && card(i.id).type === 'Hero').reduce((t, i) => t + i.res, 0)
	const cards = g.players[0].deck.length
	g = play(g, 'Unlikely Friendship')
	assert.equal(g.players[0].deck.length, cards - 1)
	const hero = heroOf(g)
	hero.committed = true
	const will = stat(g, hero.uid, 'will')
	g = play(g, 'Rear Guard')
	assert.equal(stat(g, hero.uid, 'will'), will + 1)
	// still there once the staging step begins: that is the same phase
	let q = start()
	for (let k = 0; k < 40 && q.phase !== 'quest'; k++) q = act(q, botMove(q)!)
	heroOf(q).mods.push({ stat: 'will', n: 1, until: 'phase' })
	const u = heroOf(q).uid
	for (let k = 0; k < 40 && q.phase === 'quest'; k++) q = act(q, botMove(q)!)
	assert.equal(q.phase, 'staging')
	assert.equal(q.inst[u].mods.length, 1)
	g.inst[hero.uid].id = id('Brand son of Bain', 'Hero')
	put(g, id('Steward of Gondor', 'Attachment'), 'attached', { attachedTo: hero.uid })
	const before = res(g)
	g = play(g, 'Traffic from Dale')
	assert.equal(res(g), before + 1)
})
