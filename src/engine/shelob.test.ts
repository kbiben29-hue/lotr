// Shelob's Lair: The Stairs of Cirith Ungol, Shelob and her resources, Gollum's Betrayal, Nightmare.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { parseEffect } from './dsl'
import { canPayTravel, characters, heroes, nameOf, newGame, runJobs, stat, stageBlocked, tryApply } from './engine'
import { abilitiesOf, forbidden } from './rules'
import { abilities } from './text'
import type { Game, Inst, Job } from './types'

const IDS = [...DECKS['Q0B.12'].cards, ...DECKS['N0B.12'].cards].map(([id]) => id)
const id = (name: string) => IDS.find((x) => card(x).name === name && !/Nightmare|Rules/.test(card(x).type))!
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
const start = (n = 1, sc = 'Q0B.12') => play(newGame({ seed: 7, scenario: sc, mode: sc[0] === 'N' ? 'nightmare' : 'normal', players: ['coreLeadership', 'coreTactics', 'coreSpirit'].slice(0, n).map((d, k) => ({ name: `P${k + 1}`, deck: starterDeck(d) })) }), (x) => x.phase === 'planning')
/** The table with only the quest; harmless cards on top of the encounter deck. */
function at(n = 1, sc = 'Q0B.12'): Game {
	const g = start(n, sc)
	g.queue = []
	g.jobs = []
	for (const i of Object.values(g.inst)) if (i.enc && ['staging', 'active', 'engaged'].includes(i.zone) && card(i.id).type !== 'Nightmare') delete g.inst[i.uid]
	g.active = null
	g.encDiscard = []
	g.encounter = Array(12).fill(id('Den of Night'))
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
const have = (g: Game, name: string) => Object.values(g.inst).some((i) => nameOf(g, i.uid) === name)
const go = (g: Game) => {
	g.jobs.push(job({ steps: [{ s: 'note', text: '' }] }))
	runJobs(g)
}
/** Stage 2 or 3 of the quest, with Shelob in the staging area and Smeagol / Gollum with the first player. */
function stage(k: 2 | 3, n = 1, sc = 'Q0B.12'): { g: Game; shelob: number } {
	const g = at(n, sc)
	delete g.inst[g.quest!]
	g.questDeck = g.questDeck.filter((x) => Number(card(x).cost) > k)
	g.quest = put(g, IDS.find((x) => card(x).type === 'Quest' && Number(card(x).cost) === k)!, 'quest', { side: 'B' })
	g.stage = k
	const shelob = put(g, id('Shelob'), 'staging')
	g.piles['Set aside'] = k === 3 ? [] : [id('Cleft of Cirith Ungol')]
	return { g, shelob }
}

test('Setup: Morgul Vale active, the Secret Way in the staging area, Smeagol with the first player, the rest aside', () => {
	const g = start(2)
	assert.equal(nameOf(g, g.active!), 'Morgul Vale')
	assert.ok(inStaging(g).includes("Smeagol's Secret Way"))
	assert.deepEqual([the(g, 'Smeagol').zone, the(g, 'Smeagol').ctl], ['play', 0])
	assert.ok(!have(g, 'Shelob'))
	assert.equal(g.piles['The Great Spider'].length, 10)
	assert.ok(!g.log.some((l) => /by hand/i.test(l)))
})

test("Smeagol's Secret Way: Victory 2, its travel cost, and stage 2 at the end of the quest phase", () => {
	let g = at(2)
	the(g, 'Smeagol').exhausted = true
	const way = put(g, id("Smeagol's Secret Way"), 'staging')
	assert.equal(canPayTravel(g, way), false, 'Smeagol is exhausted and the hands are empty')
	the(g, 'Smeagol').exhausted = false
	assert.equal(canPayTravel(g, way), true)
	const tunnel = put(g, id('Den of Night'), 'staging')
	assert.ok(forbidden(g, 'progress', tunnel))
	assert.equal(canPayTravel(g, tunnel), false, 'no Shelob to put a resource on')
	g.phase = 'staging'
	g.inst[way].progress = 2
	g.encDiscard = [id('Morgul Orc')]
	go(g)
	assert.deepEqual(g.victory.map((x) => card(x).name), ["Smeagol's Secret Way"])
	g = play(g, (x) => !x.jobs.length)
	run(g, { k: 'phase', to: 'travel' })
	g = play(g, (x) => x.stage === 2 && !x.jobs.some((j) => /Spider's Pass/.test(j.title)))
	assert.equal(the(g, 'Shelob').zone, 'staging')
	assert.equal(g.piles['The Great Spider'], undefined)
	assert.ok(g.encounter.filter((x) => card(x).set === 'The Great Spider').length >= 9)
})

test("The Spider's Pass: 1 ally each round, Shelob stays, Smeagol doesn't fight, 4 progress each round", () => {
	let { g, shelob } = stage(2)
	assert.ok(forbidden(g, 'leaveStaging', shelob))
	for (const a of ['attack', 'defend'] as const) assert.ok(forbidden(g, a, the(g, 'Smeagol').uid))
	const ally = Object.values(CARDS).find((c) => c.type === 'Ally' && c.sphere === 'Leadership' && c.cost === 1 && !c.unique && c.back === 'player' && !/Play only/i.test(c.text ?? ''))!.id
	g.phase = 'planning'
	g.turn = 0
	for (const h of heroes(g, 0)) g.inst[h.uid].res = 5
	g.players[0].hand = [ally, ally]
	g = move(g, { t: 'play', player: 0, hand: 0 })
	assert.match(tryApply(g, { t: 'play', player: 0, hand: 0 }).err ?? '', /1 ally each round/)
	g.round++
	assert.equal(tryApply(g, { t: 'play', player: 0, hand: 0 }).err, null)
	g.jobs.push(job({ steps: [{ s: 'progress', to: { r: 'quest' }, n: 9 }] }))
	g.queue = []
	runJobs(g)
	assert.equal(g.inst[g.quest!].progress, 4)
})

test('Shelob: a resource or an attack; +1 threat for each; Lurking Malice hits the player who revealed it', () => {
	let { g, shelob } = stage(2, 2)
	const forced = abilitiesOf(g, shelob).find((a) => a.kind === 'forced')!
	const st = parseEffect(forced.body, { name: 'Shelob', players: 2 })
	g.jobs.push(job({ steps: st, src: shelob }))
	runJobs(g)
	g = move(g, { t: 'answer', yes: true, pick: 0 })
	assert.deepEqual([g.inst[shelob].res, stat(g, shelob, 'threat')], [1, 5])
	effect(g, 'Lurking Malice', 'whenRevealed', { player: 1 })
	g = move(g, { t: 'answer', yes: true, pick: 1 })
	assert.deepEqual([g.queue[0].kind, (g.queue[0] as { player: number }).player], ['defend', 1])
})

test('Rage and Hunger: she attacks each player in player order', () => {
	const { g, shelob } = stage(2, 3)
	g.first = 1
	effect(g, 'Rage and Hunger', 'whenRevealed')
	const left = g.jobs.filter((j) => j.sys?.k === 'enemyAttack').map((j) => (j.sys as { player: number }).player)
	assert.deepEqual([(g.queue[0] as { player: number }).player, ...left], [1, 2, 0])
	assert.equal(stat(g, shelob, 'atk'), 6)
})

test('Shadow effects that look at Shelob: Lurking Malice, Rage and Hunger, Poison; Many Openings', () => {
	const { g, shelob } = stage(2)
	g.inst[shelob].res = 2
	effect(g, 'Lurking Malice', 'shadow', { attack: shelob })
	assert.deepEqual([g.inst[shelob].res, stat(g, shelob, 'atk')], [3, 7])
	const orc = put(g, id('Morgul Orc'), 'engaged', { ctl: 0 })
	effect(g, 'Lurking Malice', 'shadow', { attack: orc })
	assert.deepEqual([g.inst[orc].res, stat(g, orc, 'atk')], [0, 3])
	g.active = put(g, id("The Spider's Lair"), 'active')
	effect(g, 'Many Openings', 'shadow', { attack: orc })
	assert.equal(stat(g, orc, 'atk'), 6)
	effect(g, 'Rage and Hunger', 'shadow', { attack: orc })
	assert.equal(g.queue.length, 0)
	effect(g, 'Rage and Hunger', 'shadow', { attack: shelob })
	assert.equal(g.queue[0].kind, 'defend')
})

test("Shelob's Poison: the hero is exhausted, can't ready, its text is blank; 1 per hero", () => {
	let { g, shelob } = stage(2)
	effect(g, "Shelob's Poison", 'shadow', { attack: shelob })
	const h = heroes(g, 0)[0].uid
	assert.equal(g.queue[0].kind, 'choose')
	g = move(g, { t: 'choose', uids: [h] })
	assert.ok(g.inst[h].exhausted)
	assert.equal(Object.values(g.inst).filter((i) => i.attachedTo === h).length >= 1, true)
	assert.ok(forbidden(g, 'ready', h))
	assert.deepEqual(abilitiesOf(g, h), [])
	effect(g, "Shelob's Poison", 'whenRevealed')
	// he can't be picked again
	const q = g.queue[0]
	assert.ok(q.kind === 'choose' && !q.options.includes(h))
	g = move(g, { t: 'choose', uids: [q.options[0]] })
	assert.equal(Object.values(g.inst).filter((i) => i.attachedTo === h && nameOf(g, i.uid) === "Shelob's Poison").length, 1)
})

test('Blocked Tunnel becomes the active location; a character with a Weapon clears it', () => {
	let { g } = stage(2)
	const den = put(g, id('Den of Night'), 'active')
	g.active = den
	const tunnel = put(g, id('Blocked Tunnel'), 'staging')
	effect(g, 'Blocked Tunnel', 'whenRevealed', { src: tunnel })
	assert.deepEqual([g.active, g.inst[den].zone], [tunnel, 'staging'])
	const h = heroes(g, 0)[0].uid
	g.queue = []
	g.phase = 'planning'
	const line = abilitiesOf(g, tunnel).findIndex((a) => a.kind === 'action')
	assert.ok(tryApply(g, { t: 'ability', player: 0, uid: tunnel, line }).err)
	const sword = Object.values(CARDS).find((c) => c.name === 'Blade of Gondolin')!.id
	put(g, sword, 'attached', { attachedTo: h, ctl: 0, owner: 0 })
	g = move(g, { t: 'ability', player: 0, uid: tunnel, line })
	if (g.queue[0]?.kind === 'choose') g = move(g, { t: 'choose', uids: [h] })
	assert.deepEqual([g.inst[h].exhausted, g.inst[tunnel].progress], [true, 3])
})

test('Deep Dark Passage: 1 progress less on locations in the staging area; Den of Night: a cancelled effect feeds Shelob', () => {
	let { g, shelob } = stage(2)
	put(g, id('Deep Dark Passage'), 'staging')
	const den = put(g, id('Den of Night'), 'staging')
	g.jobs.push(job({ steps: [{ s: 'token', what: 'progress', to: { r: 'named', name: 'Den of Night' }, n: 2 }] }))
	runJobs(g)
	assert.equal(g.inst[den].progress, 1)
	the(g, 'Frodo Baggins').res = 1
	the(g, 'The One Ring').exhausted = false
	effect(g, 'We Hates Them', 'whenRevealed', { fx: 'wr' })
	g = move(g, { t: 'answer', yes: true })
	assert.equal(g.inst[shelob].res, 1)
})

test('The Under-way: Orcs in play engage sooner and get a shadow card when they do', () => {
	const { g } = stage(2)
	put(g, id('The Under-way'), 'staging')
	const orc = put(g, id('Morgul Orc'), 'staging')
	assert.equal(stat(g, orc, 'eng'), 30)
	g.jobs.push(job({ src: orc, steps: [{ s: 'engage', to: { r: 'self' }, who: 'first' }] }))
	runJobs(g)
	assert.equal(g.inst[orc].shadows.length, 1)
})

test('Exhalation of Decay and Morgul Vale', () => {
	let { g } = stage(2, 2)
	for (const p of g.players) p.hand = [id('Den of Night'), id('Den of Night')]
	effect(g, 'Exhalation of Decay', 'whenRevealed')
	assert.deepEqual(g.players.map((p) => p.hand.length), [1, 1])
	const st = parseEffect("Then, the first player must either exhaust The One Ring, or discard 1 random card from each player's hand.", { name: 'Morgul Vale', players: 2 })
	the(g, 'The One Ring').exhausted = true
	g.jobs.push(job({ steps: st }))
	runJobs(g)
	assert.deepEqual(g.players.map((p) => p.hand.length), [0, 0], 'the Ring is exhausted already')
})

test("Gollum's Betrayal: damage costs Shelob her resources; the Cleft makes her mortal; both have to fall", () => {
	const { g, shelob } = stage(3, 2)
	g.jobs.push(job({ steps: [{ s: 'flip', to: 'Gollum' }] }))
	runJobs(g)
	const gollum = the(g, 'Gollum').uid
	g.inst[shelob].res = 1
	const hit = (u: string, n: number) => {
		g.jobs.push(job({ steps: [{ s: 'damage', to: { r: 'named', name: u }, n }] }))
		runJobs(g)
	}
	hit('Shelob', 5)
	assert.deepEqual([g.inst[shelob].res, g.inst[shelob].damage], [0, 0])
	hit('Shelob', 9)
	assert.equal(g.inst[shelob].damage, 9, 'indestructible')
	g.inst[g.quest!].progress = 8
	go(g)
	assert.match(stageBlocked(g) ?? '', /Shelob/)
	g.inst[shelob].damage = 2
	const cleft = put(g, id('Cleft of Cirith Ungol'), 'active', { progress: 4 })
	g.active = cleft
	go(g)
	go(g)
	assert.deepEqual([g.inst[shelob].zone, g.inst[shelob].ctl, stat(g, shelob, 'atk')], ['engaged', 0, 6])
	hit('Shelob', 6)
	assert.ok(!g.inst[shelob])
	assert.match(stageBlocked(g) ?? '', /Gollum/)
	hit('Gollum', 5)
	assert.ok(!g.inst[gollum])
	go(g)
	assert.equal(g.ended?.win, true)
})

test('Nightmare: only the Cleft can be travelled to while it is there; Shelob keeps her shadow cards; Growing Stench', () => {
	const { g, shelob } = stage(2, 1, 'N0B.12')
	const cave = put(g, id('Foul-smelling Cave'), 'staging')
	assert.equal(canPayTravel(g, cave), true)
	const cleft = put(g, id('Cleft of Cirith Ungol'), 'staging')
	assert.deepEqual([canPayTravel(g, cave), canPayTravel(g, cleft)], [false, true])
	g.encDiscard = [id('Growing Stench')]
	effect(g, 'Growing Stench', 'whenRevealed')
	assert.deepEqual(g.inst[shelob].shadows, [id('Growing Stench')])
	const orc = put(g, id('Orc of Minas Morgul'), 'staging', { shadows: [id('Den of Night')] })
	g.phase = 'combat'
	run(g, { k: 'phase', to: 'refresh' })
	assert.deepEqual([g.inst[shelob].shadows.length, g.inst[orc].shadows.length], [1, 0])
	const c = card(id('Growing Stench'))
	assert.ok(!/"(manual|if)"/.test(JSON.stringify(parseEffect(abilities(undefined, c.shadow)[0].body, { name: c.name, players: 1, shadow: true }))))
})
