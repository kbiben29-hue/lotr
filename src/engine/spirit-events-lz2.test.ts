// Spirit events L-Z, second part.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, starterDeck } from '../data/data'
import { botMove } from './bot'
import { parseEffect } from './dsl'
import { abilities } from './text'
import { triggersOf } from './triggers'
import { cantPlay, newGame, stat, tryApply } from './engine'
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

const loc = () => Object.values(CARDS).find((c) => c.type === 'Location' && !c.vp && !/^ALeP/.test(c.pack))!.id
/** Offers the response to `ev` by running it through the game, then plays the offered event. */
function respond(g: Game, name: string): Game {
	const q = g.queue[0]
	assert.equal(q?.kind, 'offer', name)
	const r = tryApply(g, { t: 'offer', id: find(name, 'Event') } as never)
	assert.equal(r.err, null)
	return settle(r.g)
}

test('Untroubled by Darkness and We Do Not Sleep', () => {
	let g = start()
	const d = hero(g, 'Gimli')
	const r = hero(g, 'Éowyn')
	const will = stat(g, d, 'will')
	g = play(g, 'Untroubled by Darkness')
	assert.equal(stat(g, d, 'will'), will + 1)
	g = play(g, 'We Do Not Sleep')
	g.queue = [{ kind: 'commit', player: 0 } as never]
	const res = tryApply(g, { t: 'commit', player: 0, uids: [r, d] } as never)
	assert.equal(res.err, null)
	assert.deepEqual([res.g.inst[r].exhausted, res.g.inst[d].exhausted], [false, true])
})

test('South Away! moves the location and lowers threat; Tale of Tinúviel', () => {
	let g = start()
	const noldor = hero(g, 'Glorfindel')
	const dunedain = hero(g, 'Aragorn')
	hero(g, 'Éowyn')
	g.phase = 'travel'
	const l = put(g, loc(), { zone: 'staging', ctl: null, owner: null })
	const att = Object.values(CARDS).find((c) => c.type === 'Attachment' && c.back === 'player')!.id
	put(g, att, { zone: 'attached', attachedTo: l })
	g = play(g, 'South Away!')
	assert.deepEqual([g.active, g.players[0].threat], [l, 29])
	g.inst[dunedain].exhausted = true
	const atk = stat(g, dunedain, 'atk')
	const will = stat(g, noldor, 'will')
	g = play(g, 'Tale of Tinúviel')
	assert.deepEqual([g.inst[noldor].exhausted, g.inst[dunedain].exhausted, stat(g, dunedain, 'atk')], [true, false, atk + will])
})

test('The Muster of Rohan puts Rohan allies into play until the round ends', () => {
	let g = start()
	hero(g, 'Éowyn')
	g.phase = 'planning'
	const rider = Object.values(CARDS).find((c) => c.type === 'Ally' && /\bRohan\./.test(c.traits ?? '') && c.back === 'player')!.id
	g.players[0].deck = [rider, ...g.players[0].deck]
	g = play(g, 'The Muster of Rohan')
	while (g.queue[0]?.kind === 'ask') g = tryApply(g, { t: 'answer', yes: false } as never).g
	assert.ok(Object.values(g.inst).some((i) => i.id === rider && i.zone === 'play'))
	assert.equal(g.delayed?.filter((x) => x.at === 'refresh').length, 1)
})

test('the responses are read', () => {
	for (const n of ['Renewed Friendship', 'Small Target', 'Tides of Fate', 'Well Warned', 'A Watchful Peace']) {
		const c = CARDS[find(n, 'Event')]
		const a = abilities(c.text).find((x) => x.kind === 'response')!
		assert.ok(triggersOf(a, c.name)?.length, n)
		assert.ok(parseEffect(a.body, { name: c.name, players: 1, player: true }).every((s) => s.s === 'spe'), n)
	}
})

test('A Watchful Peace returns the explored location; Well Warned lowers threat', () => {
	let g = start()
	hero(g, 'Éowyn')
	const l = loc()
	g.players[0].hand = [find('A Watchful Peace', 'Event')]
	const u = put(g, l, { zone: 'active', ctl: null, owner: null, progress: 99 })
	g.active = u
	g.players[0].hand.push(find('Smoke and Think', 'Event'))
	g.jobs = [{ title: 't', steps: [{ s: 'progress', to: 'quest', n: 1 }], i: 0, src: null, player: 0, that: [], picks: {} } as never]
	g.queue = [{ kind: 'manual', player: 0, title: 't', text: '' } as never]
	const r = tryApply(g, { t: 'manualDone' } as never)
	assert.equal(r.err, null)
	g = r.g
	g = respond(g, 'A Watchful Peace')
	assert.equal(g.encounter[0], l)
})

/** Runs what is queued as jobs. */
function run(g: Game, jobs: unknown[]): Game {
	g.jobs = jobs as never
	g.queue = [{ kind: 'manual', player: 0, title: 't', text: '' } as never]
	const r = tryApply(g, { t: 'manualDone' } as never)
	assert.equal(r.err, null)
	return r.g
}
const job = (sys: object, player = 0) => ({ title: 't', steps: [], i: 0, src: null, player, that: [], picks: {}, sys })
const foe = (g: Game, name: string) => put(g, find(name, 'Enemy'), { zone: 'engaged', ctl: 0, owner: null })

test('Well Warned lowers the threat of whoever engaged', () => {
	let g = start()
	hero(g, 'Faramir')
	hero(g, 'Hirgon')
	hero(g, 'Faramir')
	g.players[0].hand = [find('Well Warned', 'Event')]
	const u = put(g, find('Forest Spider', 'Enemy'), { zone: 'staging', ctl: null, owner: null })
	g.queue = [{ kind: 'optEngage', player: 0, options: [u] } as never]
	const r = tryApply(g, { t: 'engage', uid: u } as never)
	assert.equal(r.err, null)
	const was = r.g.players[0].threat
	g = respond(r.g, 'Well Warned')
	assert.equal(g.players[0].threat, was - 2)
})

test('Small Target turns an attack on another enemy', () => {
	let g = start()
	const h = hero(g, 'Sam Gamgee')
	hero(g, 'Éowyn')
	const a = foe(g, 'Forest Spider')
	const b = foe(g, 'King Spider')
	g.phase = 'combat'
	g.players[0].hand = [find('Small Target', 'Event')]
	const plainCard = Object.values(CARDS).find((c) => c.back === 'encounter' && c.type === 'Location' && !c.shadow)!.id
	g.inst[a].shadows = [plainCard]
	g.inst[a].used = {}
	g = run(g, [job({ k: 'enemyAttack', enemy: a, player: 0, noShadow: true })])
	g = tryApply(g, { t: 'defend', uid: h } as never).g
	g = respond(g, 'Small Target')
	assert.equal(g.inst[h].damage, 0)
	assert.equal(g.inst[b].damage, Math.max(0, stat(g, a, 'atk') - stat(g, b, 'def')))
})

test('Tides of Fate answers a shadow card that raises [attack]', () => {
	let g = start()
	const h = hero(g, 'Éowyn')
	const t = hero(g, 'Legolas')
	const a = foe(g, 'Forest Spider')
	g.phase = 'combat'
	g.players[0].hand = [find('Tides of Fate', 'Event')]
	const boost = Object.values(CARDS).find((c) => /^(<[^>]+>)*Shadow:(<[^>]+>)* Attacking enemy gets \+1 \[attack\]\.$/.test(c.shadow ?? ''))!.id
	g.inst[a].shadows = [boost]
	g = run(g, [job({ k: 'enemyAttack', enemy: a, player: 0, noShadow: true })])
	g = tryApply(g, { t: 'defend', uid: h } as never).g
	g = respond(g, 'Tides of Fate')
	assert.equal(g.inst[h].exhausted, false)
	assert.equal(g.players[0].discard.length, 1)
	assert.equal(g.inst[t].res, 7)
})

test('Renewed Friendship after another player plays an attachment on your hero', () => {
	let g = start()
	const h = hero(g, 'Éowyn')
	g.players.push({ ...g.players[0], name: 'P2', hand: [], discard: [], threat: 30 })
	put(g, find('Théodred', 'Hero'), { ctl: 1, owner: 1, res: 9 })
	g.players[0].hand = [find('Renewed Friendship', 'Event')]
	g.players[1].hand = [find('Celebrían\'s Stone', 'Attachment')]
	g.players[1].deck = [...g.players[0].deck]
	g.phase = 'planning'
	const g2 = put(g, find('Glorfindel', 'Hero'), { res: 9 })
	assert.ok(g2)
	g.turn = 1
	const r = tryApply(g, { t: 'play', player: 1, hand: 0, target: h } as never)
	assert.equal(r.err, null)
	g = respond(r.g, 'Renewed Friendship')
	assert.equal(g.players[1].threat, 28)
})
