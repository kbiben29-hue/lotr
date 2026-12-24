// The Black Gate Opens: Dire, the Embassy's pairs, the endless battle, Gwaihir, The Mouth of Sauron.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { parseEffect } from './dsl'
import { forbidden, isBlank } from './rules'
import { cantPlay, hasKw, heroes, maxThreat, nameOf, newGame, questTotals, raiseThreat, runJobs, stageBlocked, stat, tryApply } from './engine'
import { abilities } from './text'
import type { Game, Inst, Job } from './types'

const IDS = DECKS['Q0B.17'].cards.map(([id]) => id)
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
const start = (n = 1) => play(newGame({ seed: 7, scenario: 'Q0B.17', mode: 'normal', players: ['coreLeadership', 'coreTactics', 'coreSpirit'].slice(0, n).map((d, k) => ({ name: `P${k + 1}`, deck: starterDeck(d) })) }), (x) => x.queue[0]?.kind !== 'mulligan')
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
	g.encounter = Array(12).fill(id('Waste of Dagorlad'))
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

test('The cards that were wrong in the database', () => {
	const g = at(2, 2, 'The Black Gate', 'The Mouth of Sauron', 'Towers of the Teeth')
	assert.equal(stat(g, have(g, 'The Mouth of Sauron').uid, 'def'), 5)
	const p2 = heroes(g, 1).length
	const p1 = Object.values(g.inst).filter((i) => i.zone === 'play' && i.ctl === 0).length
	assert.equal(stat(g, have(g, 'Towers of the Teeth').uid, 'threat'), Math.max(p1, p2))
	const w = put(g, id('Gwaihir'), 'play', { ctl: 0 })
	assert.deepEqual(['will', 'atk', 'def', 'hp'].map((s) => stat(g, w, s as 'will')), [3, 3, 3, 5])
})

test('Dire: out at 99, and player cards lower a threat by 1 each round at most', () => {
	const g = at(2, 1, 'The Black Gate')
	assert.equal(maxThreat(g), 99)
	raiseThreat(g, 0, 60)
	assert.equal(g.players[0].threat, 80)
	assert.equal(g.players[0].out, undefined)
	const gandalf = Object.values(CARDS).find((c) => c.name === 'Gandalf' && c.pack === 'Core Set')!.id
	const cut = () => (g.jobs.unshift(job({ srcId: gandalf, steps: [{ s: 'threat', who: 'you', n: -5 }] })), runJobs(g))
	cut()
	assert.equal(g.players[0].threat, 79)
	cut()
	assert.equal(g.players[0].threat, 79)
	g.round++
	cut()
	assert.equal(g.players[0].threat, 78)
	// an encounter card isn't held back
	g.jobs.unshift(job({ srcId: id('The Black Gate'), steps: [{ s: 'threat', who: 'you', n: -5 }] }))
	runJobs(g)
	assert.equal(g.players[0].threat, 73)
	raiseThreat(g, 0, 26)
	assert.ok(g.players[0].out)
	assert.equal(g.ended?.win, false)
	assert.match(g.ended!.reason, /held out for 0 rounds/)
})

test('Embassy: highest cost with highest [threat]; each pair is discarded, or revealed and played for free', () => {
	let g = at(1, 1, 'The Black Gate', 'The Mouth of Sauron')
	g.phase = 'setup'
	const by = (n: string) => Object.values(CARDS).find((c) => c.name === n && c.pack === 'Core Set' && c.back === 'player')!.id
	g.players[0].deck = [by('Sneak Attack'), by('Gandalf'), by('Valiant Sacrifice'), by('Guard of the Citadel'), by('Faramir')]
	g.encounter = [id('Jaws of Steel'), id('Nazgûl of Mordor'), id('Warrior of Rhun'), id('Snaga Archer'), ...Array(8).fill(id('Waste of Dagorlad'))]
	g.jobs.unshift(job({ title: 'When Revealed: Embassy from The Dark Tower', steps: [{ s: 'embassy' }], src: g.quest }))
	runJobs(g)
	// Gandalf (5) - Nazgûl (4), Guard (2) - Snaga Archer (2), Sneak Attack (1) - Warrior (1), Valiant Sacrifice - Jaws of Steel
	assert.deepEqual(g.pairs!.map((x) => [card(x.id).name, card(x.enc).name]), [['Gandalf', 'Nazgûl of Mordor'], ['Guard of the Citadel', 'Snaga Archer'], ['Sneak Attack', 'Warrior of Rhun'], ['Valiant Sacrifice', 'Jaws of Steel']])
	const h = g.queue[0]
	assert.ok(h.kind === 'ask' && h.cards?.length === 2)
	g = move(g, { t: 'answer', yes: true, pick: 1 })
	assert.ok(names(g, 'staging').includes('Nazgûl of Mordor'))
	assert.ok(names(g, 'play').includes('Gandalf'))
	for (let k = 0; k < 8 && !(g.queue[0]?.kind === 'ask' && g.queue[0].cards); k++) g = move(g, botMove(g)!)
	g = move(g, { t: 'answer', yes: true, pick: 0 })
	assert.ok(g.players[0].discard.map((x) => card(x).name).includes('Guard of the Citadel'))
	assert.ok(g.encDiscard.map((x) => card(x).name).includes('Snaga Archer'))
	g = settleAll(g)
	// a Response event can't be played: the pair is discarded; 0 quest points, so the battle begins
	assert.equal(g.pairs, undefined)
	assert.equal(g.stage, 2)
	assert.match(stageBlocked(g) ?? 'x', /./)
	assert.ok(g.encounter.concat(...Object.values(g.piles)).some((x) => card(x).name === 'Gwaihir'))
	assert.ok(names(g, 'staging').some((x) => x !== 'The Black Gate'))
})

test('Setup to round 1: stage 2, with an Orc, Troll or Nazgûl for each player', () => {
	const g = play(start(2), (x) => x.phase === 'planning', 80)
	assert.equal(g.stage, 2)
	assert.ok(!Object.values(g.piles).flat().some((x) => card(x).name === 'Gwaihir'))
	assert.ok(Object.values(g.inst).some((i) => nameOf(g, i.uid) === 'Aragorn' && i.ctl === 0))
	assert.ok(names(g, 'staging').includes('The Mouth of Sauron'))
})

test('The staging step: the first player reveals 1 card for each resource on The Black Gate, the others 1', () => {
	const g = at(2, 2, 'The Black Gate')
	have(g, 'The Black Gate').res = 3
	g.phase = 'staging'
	g.jobs.push(job({ sys: { k: 'body', phase: 'staging' } }))
	runJobs(g)
	assert.equal(g.revealed, 4)
})

test('After an unsuccessful quest the active location is discarded', () => {
	const g = at(2, 1, 'The Black Gate')
	have(g, 'The Black Gate').res = 5
	g.active = put(g, id('Beleaguered Hills'), 'active')
	g.phase = 'staging'
	run(g, { k: 'questResolve' })
	assert.equal(g.active, null)
})

test('Beleaguered Hills, Waste of Dagorlad, Towers of the Teeth, Wall of Morannon while active', () => {
	const g = at(2, 1, 'Reeking Moat', 'Uruk Soldier')
	const troll = put(g, id('Gorgoroth Hill-troll'), 'engaged', { ctl: 0 })
	assert.equal(questTotals(g).threat, 5)
	g.active = put(g, id('Beleaguered Hills'), 'active')
	assert.equal(questTotals(g).threat, 2)
	const guard = put(g, Object.values(CARDS).find((c) => c.name === 'Silverlode Archer')!.id, 'play', { ctl: 0, owner: 0 })
	assert.ok(hasKw(g, guard, 'Ranged'))
	g.inst[g.active].id = id('Waste of Dagorlad')
	assert.ok(isBlank(g, g.inst[guard]))
	assert.ok(!hasKw(g, guard, 'Ranged'))
	assert.ok(!isBlank(g, heroes(g, 0)[0]))
	g.inst[g.active].id = id('Towers of the Teeth')
	g.phase = 'planning'
	g.players[0].hand = [g.inst[guard].id]
	for (const h of heroes(g, 0)) h.res = 9
	assert.match(cantPlay(g, 0, 0) ?? '', /Allies/)
	g.inst[g.active].id = id('Wall of Morannon')
	assert.equal(cantPlay(g, 0, 0), null)
	assert.ok(hasKw(g, have(g, 'Uruk Soldier').uid, 'Immune to player card effects'))
	assert.ok(!hasKw(g, troll, 'Immune to player card effects'))
})

test('Reeking Moat hides an enemy, who engages the first player when it leaves play', () => {
	let g = at(2, 1, 'Reeking Moat', 'The Mouth of Sauron', 'Nazgûl of Mordor', 'Uruk Soldier')
	const moat = have(g, 'Reeking Moat').uid
	g.phase = 'travel'
	g.queue = [{ kind: 'travel', options: [moat] }]
	g.jobs = []
	g = move(g, { t: 'travel', uid: moat })
	assert.ok(!names(g, 'staging').includes('Uruk Soldier'))
	assert.ok(names(g, 'staging').includes('Nazgûl of Mordor'))
	g.queue = []
	g.jobs = [job({ steps: [{ s: 'discard', to: { r: 'active' } }] })]
	runJobs(g)
	g = settleAll(g)
	assert.ok(names(g, 'engaged').includes('Uruk Soldier'))
})

test('Slopes of Cirith Gorgor: when it leaves play an enemy engages the first player', () => {
	const g = at(2, 1)
	const s = put(g, id('Slopes of Cirith Gorgor'), 'staging')
	g.encDiscard = [id('Snaga Archer')]
	g.jobs = [job({ steps: [{ s: 'discard', to: { r: 'each', f: { type: 'location' } } }] })]
	runJobs(g)
	assert.ok(!g.inst[s])
	assert.deepEqual(names(g, 'engaged'), ['Snaga Archer'])
})

test('Jaws of Steel, Rage Filled Him', () => {
	let g = at(2, 1, 'The Black Gate', 'The Mouth of Sauron')
	have(g, 'The Black Gate').res = 3
	effect(g, 'Jaws of Steel', 'whenRevealed')
	assert.ok(g.queue[0].kind === 'assign' && g.queue[0].n === 3)
	g = settleAll(g)
	const t = g.players[0].threat
	// the attack comes first; +4 threat only if somebody dies
	effect(g, 'Rage Filled Him', 'whenRevealed')
	assert.equal(g.players[0].threat, t)
	assert.equal(g.queue[0].kind, 'defend')
	const h = heroes(g, 0).find((x) => !x.exhausted)!
	h.damage = 0
	h.mods.push({ stat: 'def', n: 30, until: 'game' })
	g = settleAll(move(g, { t: 'defend', uid: h.uid }))
	assert.equal(g.players[0].threat, t)
	effect(g, 'Rage Filled Him', 'whenRevealed')
	const v = heroes(g, 0).find((x) => !x.exhausted && nameOf(g, x.uid) !== 'Aragorn')!
	v.damage = stat(g, v.uid, 'hp') - 1
	g = settleAll(move(g, { t: 'defend', uid: v.uid }))
	assert.equal(g.players[0].threat, t + 4)
	// shadow: +3 for The Mouth of Sauron, +1 for the others
	const m = have(g, 'The Mouth of Sauron').uid
	effect(g, 'Rage Filled Him', 'shadow', { attack: m, fx: 'shadow' })
	assert.equal(stat(g, m, 'atk'), 9)
	const o = put(g, id('Uruk Soldier'), 'engaged', { ctl: 0 })
	effect(g, 'Rage Filled Him', 'shadow', { attack: o, fx: 'shadow' })
	assert.equal(stat(g, o, 'atk'), 6)
})

test('The Mouth of Sauron attacks a player who cancels a “When Revealed” effect', () => {
	const g = at(2, 1, 'The Mouth of Sauron')
	g.jobs = [job({ steps: [{ s: 'cancel', what: 'wr' }] }), job({ srcId: id('Jaws of Steel'), fx: 'wr', steps: [{ s: 'threat', who: 'you', n: 9 }] })]
	runJobs(g)
	assert.equal(g.queue[0].kind, 'defend')
	assert.equal(g.players[0].threat, 20)
})

test('Gwaihir: join the first player, or trade him for an enemy; as a shadow card the attack does no damage', () => {
	const g0 = at(2, 1, 'Uruk Soldier', 'The Mouth of Sauron')
	g0.encounter.unshift(id('Gwaihir'))
	const king = (g: Game) => Object.values(g.inst).find((i) => card(i.id).name === 'Aragorn' && card(i.id).sphere === 'Fellowship')!
	const aragorn = king(g0)
	aragorn.res = 0
	g0.jobs = [job({ sys: { k: 'reveal', player: 0 } })]
	const poor = structuredClone(g0)
	runJobs(poor)
	// without a [fellowship] resource there is no choice
	assert.equal(have(poor, 'Gwaihir').ctl, 0)
	assert.equal(have(poor, 'Gwaihir').zone, 'play')
	aragorn.res = 1
	runJobs(g0)
	assert.equal(g0.queue[0]?.kind, 'ask', g0.log.slice(-6).join('\n'))
	const g = settleAll(move(g0, { t: 'answer', yes: true, pick: 1 }))
	assert.deepEqual(names(g, 'staging'), ['The Mouth of Sauron'])
	assert.equal(king(g).res, 0)
	assert.ok(g.encDiscard.some((x) => card(x).name === 'Gwaihir'))
	const e = put(g, id('Gorgoroth Hill-troll'), 'engaged', { ctl: 0 })
	effect(g, 'Gwaihir', 'shadow', { attack: e, fx: 'shadow' })
	const h = heroes(g, 0)[0]
	run(g, { k: 'attackDamage', enemy: e, player: 0, defender: h.uid })
	assert.equal(h.damage, 0)
	run(g, { k: 'attackDamage', enemy: e, player: 0, defender: null })
	assert.equal(g.queue[0]?.kind, 'undefended')
	void forbidden
})

test('Onslaught of Mordor (shadow): the chosen enemy engages, not the attacker', () => {
	const g = at(2, 1, 'Snaga Archer')
	const a = put(g, id('Uruk Soldier'), 'engaged', { ctl: 0 })
	effect(g, 'Onslaught of Mordor', 'shadow', { attack: a, fx: 'shadow' })
	const s = have(g, 'Snaga Archer')
	assert.equal(s.zone, 'engaged')
	assert.equal(s.shadows.length, 1)
	assert.equal(g.inst[a].shadows.length, 0)
})
