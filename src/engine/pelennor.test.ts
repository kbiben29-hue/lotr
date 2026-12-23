// The Battle of the Pelennor Fields: the allies at Osgiliath, Minas Tirith under Assault, Grond, the two sides of The Witch-king.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { parseEffect } from './dsl'
import { forbidden, isBlank } from './rules'
import { attackable, canPayTravel, hasKw, heroes, nameOf, newGame, questPoints, runJobs, stageBlocked, stat, tryApply } from './engine'
import { abilities } from './text'
import type { Game, Inst, Job } from './types'

const IDS = DECKS['Q0B.15'].cards.map(([id]) => id)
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
const start = (n = 1) => play(newGame({ seed: 7, scenario: 'Q0B.15', mode: 'normal', players: ['coreLeadership', 'coreTactics', 'coreSpirit'].slice(0, n).map((d, k) => ({ name: `P${k + 1}`, deck: starterDeck(d) })) }), (x) => x.queue[0]?.kind !== 'mulligan')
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
	g.encounter = Array(12).fill(id('Fire-filled Trench'))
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



const dmg = (g: Game, name = 'Minas Tirith') => have(g, name)?.damage ?? 0
const staged = (g: Game, x: string) => names(g, 'staging').includes(x)

test('Setup: Pelennor Field is active, the big cards are aside, the Esquires go to different heroes', () => {
	let g = start(1)
	const asked: string[] = []
	for (let k = 0; k < 20 && g.phase === 'setup'; k++) {
		const q = g.queue[0]
		if (q?.kind === 'choose') asked.push(q.text)
		assert.ok(q?.kind !== 'manual')
		g = move(g, botMove(g)!)
	}
	assert.equal(asked.length, 2)
	const [a, b] = [have(g, 'Esquire of Rohan'), have(g, 'Esquire of Gondor')]
	assert.ok(a.attachedTo && b.attachedTo && a.attachedTo !== b.attachedTo)
	assert.equal(nameOf(g, g.active!), 'Pelennor Field')
	assert.deepEqual(names(g, 'staging'), [])
	for (const x of ['Minas Tirith', 'Grond', 'The Witch-king', 'Wraith on Wings']) assert.ok(g.piles['Set aside'].some((i) => card(i).name === x), x)
})

test('The Esquires: +1 beside another character with the trait', () => {
	const g = at(1)
	const [x, y] = heroes(g, 0)
	const e = put(g, take(g, 'Esquire of Gondor'), 'attached', { attachedTo: x.uid, ctl: 0 })
	const w = stat(g, x.uid, 'will')
	x.committed = true
	for (const h of heroes(g, 0)) if (h !== x) h.committed = false
	assert.equal(stat(g, x.uid, 'will'), w)
	put(g, take(g, 'Esquire of Gondor'), 'attached', { attachedTo: y.uid, ctl: 0 })
	y.committed = true
	assert.equal(stat(g, x.uid, 'will'), w + 1)
	g.inst[e].id = take(g, 'Esquire of Rohan')
	const a = stat(g, x.uid, 'atk')
	g.fight = { attackers: [x.uid, y.uid], defender: null }
	assert.equal(stat(g, x.uid, 'atk'), a)
	put(g, take(g, 'Esquire of Rohan'), 'attached', { attachedTo: y.uid, ctl: 0 })
	assert.equal(stat(g, x.uid, 'atk'), a + 1)
})

test('Stage 1: 2 planning phases without questing or fighting, then the retreat', () => {
	let g = start(2)
	g = play(g, (x) => x.stage === 2)
	assert.equal(g.round, 2)
	g = play(g, (x) => !x.queue.length && !x.jobs.length || x.phase === 'quest' && x.queue[0]?.kind === 'commit')
	assert.equal(names(g, 'staging').filter((x) => x === 'Wraith on Wings').length, 2)
	const allies = Object.values(g.inst).filter((i) => i.zone === 'staging' && card(i.id).type === 'Ally')
	assert.deepEqual(allies.map((i) => i.owner).sort(), [0, 1])
	assert.equal(questPoints(g, g.quest!), allies.reduce((t, i) => t + Number(card(i.id).cost), 0))
	assert.equal(card(g.inst[g.quest!].id).name, 'Retreat from Osgiliath')
})

test('Stage 2: the allies take damage at the end of the round; without any the players move on, those left come home exhausted', () => {
	const mk = () => {
		const g = at(2, 1, 'Mordor Orc', 'Mordor Orc')
		const ally = Object.values(CARDS).find((c) => c.name === 'Guard of the Citadel')!.id
		return { g, u: put(g, ally, 'staging', { owner: 0 }) }
	}
	let { g, u } = mk()
	assert.equal(questPoints(g, g.quest!), 2)
	assert.ok(isBlank(g, g.inst[u]))
	g.phase = 'refresh'
	run(g, { k: 'phase', to: 'resource' })
	const q = g.queue[0]
	assert.ok(q?.kind === 'assign' && q.n === 2)
	assert.deepEqual((q as { options: number[] }).options, [u])
	g = move(g, { t: 'assign', uids: [u, u] })
	assert.ok(g.players[0].discard.some((x) => card(x).name === 'Guard of the Citadel'))
	assert.equal(g.stage, 3)
	;({ g, u } = mk())
	g.phase = 'quest'
	g.inst[g.quest!].progress = 2
	go(g)
	assert.equal(g.stage, 3)
	assert.deepEqual([g.inst[u].zone, g.inst[u].ctl, g.inst[u].exhausted], ['play', 0, true])
	for (const x of ['Minas Tirith', 'Grond', 'The Witch-king']) assert.ok(staged(g, x), x)
	assert.equal(have(g, 'The Witch-king').side, 'A')
})

test('Stage 3: Assault', () => {
	let g = at(3, 1, 'Minas Tirith', 'Orc of the Eye', 'Siege Tower')
	const q = g.quest!
	assert.equal(stat(g, have(g, 'Minas Tirith').uid, 'hp'), 40)
	assert.equal(questPoints(g, q), 8)
	g.phase = 'staging'
	run(g, { k: 'questResolve', done: true })
	assert.equal(dmg(g), 5)
	assert.equal(g.players[0].threat, 20)
	// questing well: only the active location
	g = at(3, 1, 'Minas Tirith')
	g.active = put(g, id('Siege Tower'), 'active')
	g.phase = 'staging'
	const hs = heroes(g, 0)
	for (const h of hs) h.committed = true
	run(g, { k: 'questResolve', done: true })
	assert.equal(g.inst[g.quest!].progress, 0)
	assert.ok(!g.active)
	// a player card can't either
	g = at(3)
	g.jobs.push(job({ steps: [{ s: 'progress', to: { r: 'quest' }, n: 3 }], srcId: g.players[0].deck[0] }))
	runJobs(g)
	assert.equal(g.inst[g.quest!].progress, 0)
	// a destroyed enemy does: its [threat], on the active location first
	g.active = put(g, id('Fire-filled Trench'), 'active')
	const m = put(g, id('Southron Champion'), 'engaged', { ctl: 0, damage: 4 })
	put(g, id('Fell Beast'), 'attached', { attachedTo: m })
	go(g)
	// 2 printed + 1 from Fell Beast: the Trench (3 quest points) is explored
	assert.ok(!g.inst[m] && !g.active)
	assert.equal(g.inst[g.quest!].progress, 0)
})

test('Stage 3: a destroyed enemy puts its [threat] on the active location, then on the stage; no travel to Pelennor', () => {
	const g = at(3, 1, 'Pelennor Field', 'Siege Tower')
	assert.ok(forbidden(g, 'travel', have(g, 'Pelennor Field').uid))
	assert.ok(!forbidden(g, 'travel', have(g, 'Siege Tower').uid))
	g.active = put(g, id('Siege Tower'), 'active', { progress: 2 })
	put(g, id('War Mumak'), 'engaged', { ctl: 0, damage: 9 })
	go(g)
	assert.ok(!g.active)
	assert.equal(g.inst[g.quest!].progress, 3)
	assert.equal(g.players[0].threat, 16)
})

test('Minas Tirith: 1 damage for each enemy in the staging area, and it can fall; City Wall takes damage first', () => {
	let g = at(3, 1, 'Minas Tirith', 'Orc of the Eye', 'Orc of the Eye')
	have(g, 'Minas Tirith').damage = 37
	g.phase = 'refresh'
	run(g, { k: 'phase', to: 'resource' })
	assert.equal(dmg(g), 39)
	assert.ok(!g.ended)
	g = at(3, 1, 'Minas Tirith', 'Orc of the Eye')
	have(g, 'Minas Tirith').damage = 39
	g.phase = 'refresh'
	run(g, { k: 'phase', to: 'resource' })
	assert.equal(g.ended?.win, false)
	g = at(3, 1, 'Minas Tirith')
	g.active = put(g, id('City Wall'), 'active')
	const hit = (n: number) => {
		g.jobs.push(job({ steps: [{ s: 'damage', to: { r: 'named', name: 'Minas Tirith' }, n }] }))
		runJobs(g)
	}
	hit(3)
	assert.deepEqual([dmg(g), dmg(g, 'City Wall')], [0, 3])
	hit(3)
	assert.equal(dmg(g), 2)
	assert.ok(!g.active)
	assert.equal(g.players[0].threat, 23)
})

test('Grond: a resource each quest phase, that much damage; travelling there costs an attack on everyone', () => {
	let g = at(3, 2, 'Minas Tirith', 'Grond')
	const u = have(g, 'Grond').uid
	g.inst[u].res = 1
	assert.equal(stat(g, u, 'threat'), 1)
	assert.ok(!canPayTravel(g, u))
	const w = put(g, take(g, 'The Witch-king'), 'staging')
	assert.ok(canPayTravel(g, u))
	assert.ok(forbidden(g, 'optEngage', w) && forbidden(g, 'damage', w))
	g.encounter = [id('City Wall'), id('Morgul Captain'), ...g.encounter]
	run(g, { k: 'phase', to: 'quest' })
	assert.equal(g.inst[u].res, 2)
	assert.equal(dmg(g), 2)
	assert.ok(staged(g, 'Morgul Captain'))
	g.queue = [{ kind: 'travel', options: [u] }]
	g.jobs = []
	g = move(g, { t: 'travel', uid: u })
	const q = g.queue[0]
	assert.ok(q.kind === 'defend' && q.enemy === w && q.player === 0)
	assert.ok(g.jobs.some((j) => j.sys?.k === 'enemyAttack' && j.sys.enemy === w && j.sys.player === 1))
})

test('Wraith on Wings: +1 [threat] and -1 engagement cost for each resource, 5 at most', () => {
	const g = at(3, 1, 'Wraith on Wings')
	const w = have(g, 'Wraith on Wings')
	w.res = 4
	assert.deepEqual([stat(g, w.uid, 'threat'), stat(g, w.uid, 'eng')], [4, 41])
	run(g, { k: 'phase', to: 'quest' })
	assert.equal(w.res, 5)
	run(g, { k: 'phase', to: 'quest' })
	assert.equal(w.res, 5)
})

test('Stage 4: questing is damage to the enemies, then stage 5 with the Sorcerer and his Fell Beast', () => {
	let g = at(4, 1, 'Minas Tirith', 'Mordor Orc', 'Southron Champion')
	assert.equal(questPoints(g, g.quest!), null)
	g.encounter.push(id('Fell Beast'))
	g.phase = 'staging'
	heroes(g, 0)[0].committed = true
	heroes(g, 0)[0].mods.push({ stat: 'will', n: 0, set: 6, until: 'round' })
	run(g, { k: 'questResolve', done: true })
	const q = g.queue[0]
	assert.ok(q?.kind === 'assign' && q.n === 3, JSON.stringify(q))
	const o = have(g, 'Mordor Orc').uid
	const c = have(g, 'Southron Champion').uid
	g = move(g, { t: 'assign', uids: [o, o, c] })
	assert.ok(!g.inst[o])
	assert.equal(g.inst[c].damage, 1)
	assert.equal(g.stage, 5)
	const w = have(g, 'The Witch-king')
	assert.equal(w.side, 'B')
	assert.equal(have(g, 'Fell Beast').attachedTo, w.uid)
	assert.equal(stat(g, w.uid, 'atk'), 7)
	assert.ok(hasKw(g, w.uid, 'Immune to player card effects'))
})

test('Rohan has Come!: only allies of your spheres, straight into play', () => {
	const g = at(4, 1)
	const of = (n: string) => Object.values(CARDS).find((c) => c.name === n && c.type === 'Ally')!.id
	g.players[0].deck = [of('Guard of the Citadel'), of('Gandalf'), of('Veteran Axehand'), g.players[0].deck.find((x) => card(x).type === 'Event')!]
	const c = card(IDS.filter((x) => card(x).type === 'Quest')[3])
	g.jobs.push(job({ steps: parseEffect(abilities(c.text).find((a) => a.kind === 'whenRevealed')!.body, { name: c.name, players: 1 }) }))
	runJobs(g)
	const q = g.queue[0]
	assert.ok(q?.kind === 'search')
	assert.deepEqual(q.cards.map((x) => card(x).name), ['Guard of the Citadel'])
})

test('Stage 5: The Witch-king has to die and Aragorn to live; only the engaged player attacks him', () => {
	let g: Game = at(5, 2, 'Minas Tirith')
	const w = put(g, take(g, 'The Witch-king'), 'staging', { side: 'B' })
	run(g, { k: 'phase', to: 'encounter' })
	assert.deepEqual([g.inst[w].zone, g.inst[w].ctl], ['engaged', 0])
	assert.ok(g.queue[0]?.kind === 'defend')
	const r = heroes(g, 1)[0]
	r.gains = ['Ranged']
	assert.ok(attackable(g, 0).includes(w) && !attackable(g, 1).includes(w))
	g.queue = [{ kind: 'attack', player: 0, options: [w] }]
	g.jobs = []
	assert.ok(tryApply(g, { t: 'attack', enemy: w, attackers: [r.uid] }).err)
	g.queue = []
	g.inst[g.quest!].progress = 20
	go(g)
	assert.equal(g.ended, undefined)
	assert.ok(stageBlocked(g))
	g.inst[w].damage = 14
	go(g)
	assert.ok(g.victory.some((x) => card(x).name === 'The Witch-king'))
	assert.equal((g as Game).ended?.win, true)
	g = at(5)
	g.victory.push(id('The Witch-king'))
	assert.equal(stageBlocked(g), null)
	for (const i of Object.values(g.inst)) if (nameOf(g, i.uid) === 'Aragorn') delete g.inst[i.uid] // (the Leadership deck has one too)
	assert.match(stageBlocked(g) ?? '', /Aragorn/)
})

test('Stage 5: a character destroyed by an attack is 1 damage to Minas Tirith', () => {
	let g = at(5, 1, 'Minas Tirith')
	const e = put(g, id('Orc of the Eye'), 'engaged', { ctl: 0 })
	const h = heroes(g, 0).find((x) => nameOf(g, x.uid) !== 'Aragorn')!
	h.damage = stat(g, h.uid, 'hp') - 1
	g.queue = [{ kind: 'undefended', player: 0, enemy: e, dmg: 3, options: [h.uid] }]
	g = move(g, { t: 'undefended', uid: h.uid })
	assert.equal(dmg(g), 1)
})

test('Mordor Orc: undefended damage hits Minas Tirith; as a shadow card it joins the fight', () => {
	let g = at(3, 1, 'Minas Tirith')
	const e = put(g, id('Mordor Orc'), 'engaged', { ctl: 0 })
	g.phase = 'combat'
	run(g, { k: 'attackDamage', enemy: e, player: 0, defender: null })
	assert.equal(dmg(g), 2)
	assert.equal(g.queue.length, 0)
	g = at(3, 1, 'Minas Tirith')
	const m = put(g, id('Morgul Captain'), 'engaged', { ctl: 0, shadows: [id('Mordor Orc')] })
	g.phase = 'combat'
	run(g, { k: 'enemyAttack', enemy: m, player: 0 })
	g = move(g, { t: 'defend', uid: heroes(g, 0)[0].uid })
	const o = have(g, 'Mordor Orc')
	assert.equal(o.zone, 'engaged')
	const q = g.queue[0]
	assert.ok(q?.kind === 'defend' && q.enemy === o.uid)
	assert.equal(o.shadows.length, 1)
	assert.ok(!g.encDiscard.some((x) => card(x).name === 'Mordor Orc'))
})

test('Shadows: the attacker’s trait counts; Black Dart goes to the hero who was hit', () => {
	for (const [sh, foe, more] of [['Orc of the Eye', 'Mordor Orc', 2], ['Orc of the Eye', 'Southron Champion', 1], ['Pelennor Field', 'Southron Champion', 2], ['Pelennor Field', 'Mordor Orc', 1]] as const) {
		const g = at(3)
		const e = put(g, id(foe), 'engaged', { ctl: 0 })
		const a = stat(g, e, 'atk')
		effect(g, sh, 'shadow', { attack: e, fx: 'shadow' })
		assert.equal(stat(g, e, 'atk'), a + more, `${sh} on ${foe}`)
	}
	let g = at(3)
	const e = put(g, id('The Black Serpent'), 'engaged', { ctl: 0, shadows: [id('Black Dart')] })
	assert.ok(forbidden(g, 'gang', e) && forbidden(g, 'attach', e))
	g.phase = 'combat'
	run(g, { k: 'enemyAttack', enemy: e, player: 0 })
	const h = heroes(g, 0)[1]
	h.mods.push({ stat: 'hp', n: 5, until: 'round' })
	g = move(g, { t: 'defend', uid: h.uid })
	const d = have(g, 'Black Dart')
	assert.equal(d?.attachedTo, h.uid)
	const was = g.inst[h.uid].damage
	g.queue = []
	g.jobs = []
	g.phase = 'refresh'
	g.inst[h.uid].mods.push({ stat: 'hp', n: 5, until: 'game' })
	run(g, { k: 'phase', to: 'resource' })
	assert.equal(g.inst[h.uid].damage, was + 1)
})

test('Black Dart, revealed: a questing hero leaves the quest with it, 1 per hero', () => {
	let g = at(3)
	const h = heroes(g, 0)[1]
	h.committed = true
	g.encDiscard = [id('Black Dart')]
	effect(g, 'Black Dart', 'whenRevealed')
	assert.equal(have(g, 'Black Dart').attachedTo, h.uid)
	assert.ok(!h.committed)
	h.committed = true
	effect(g, 'Black Dart', 'whenRevealed')
	assert.equal(Object.values(g.inst).filter((i) => nameOf(g, i.uid) === 'Black Dart').length, 1)
	assert.ok(h.committed)
})

test('Southron Champion: no shadow effect is 3 damage to Minas Tirith, or another attack after this one', () => {
	for (const pick of [0, 1]) {
		let g = at(3, 1, 'Minas Tirith')
		const e = put(g, id('Southron Champion'), 'engaged', { ctl: 0, shadows: [id('City Wall')] })
		g.phase = 'combat'
		run(g, { k: 'enemyAttack', enemy: e, player: 0 })
		const h = heroes(g, 0)[0]
		h.mods.push({ stat: 'hp', n: 9, until: 'round' })
		g = move(g, { t: 'defend', uid: h.uid })
		assert.ok(g.queue[0]?.kind === 'ask')
		g = move(g, { t: 'answer', yes: true, pick })
		assert.equal(dmg(g), pick ? 0 : 3)
		// the first attack has done its damage before the next one
		assert.ok(g.inst[h.uid].damage > 0)
		assert.equal(g.queue[0]?.kind === 'defend', !!pick)
	}
})

test('Dread and Despair, Shadow of Mordor, Pelennor Field, Fell Beast', () => {
	const g = at(3, 1, 'Pelennor Field')
	const ally = Object.values(CARDS).find((c) => c.name === 'Guard of the Citadel')!.id
	g.players[0].discard = [ally, ally]
	effect(g, 'Dread and Despair', 'whenRevealed')
	assert.equal(g.stagingBonus, 2)
	const [a, b] = heroes(g, 0)
	b.damage = 1
	effect(g, 'Shadow of Mordor', 'whenRevealed')
	const q = g.queue[0]
	assert.ok(q?.kind === 'choose')
	const g2 = move(g, { t: 'choose', uids: [a.uid] })
	assert.ok(isBlank(g2, g2.inst[a.uid]) && isBlank(g2, g2.inst[b.uid]))
	assert.ok(!isBlank(g2, heroes(g2, 0)[2]))
	const f = have(g, 'Pelennor Field').uid
	assert.ok(!forbidden(g, 'progress', f))
	const w = put(g, take(g, 'Wraith on Wings'), 'staging')
	assert.ok(forbidden(g, 'progress', f))
	g.queue = []
	g.jobs = []
	effect(g, 'Fell Beast', 'whenRevealed')
	assert.equal(have(g, 'Fell Beast').attachedTo, w)
	assert.deepEqual([stat(g, w, 'threat'), stat(g, w, 'atk'), stat(g, w, 'def'), stat(g, w, 'eng')], [1, 7, 5, 35])
	Object.assign(g.inst[w], { zone: 'engaged', ctl: 0 })
	g.phase = 'refresh'
	run(g, { k: 'phase', to: 'resource' })
	assert.equal(g.inst[w].zone, 'staging')
})

test('Fire-filled Trench: an event that cancels a treachery is cancelled, and the Trench goes', () => {
	const g = at(3, 1, 'Fire-filled Trench')
	const ev = Object.values(CARDS).find((c) => c.name === 'A Test of Will')!.id
	const dread = job({ title: 'When Revealed', steps: [{ s: 'threat', who: 'you', n: 4 }], srcId: id('Spells of Ruin'), fx: 'wr' })
	g.jobs = [job({ steps: [{ s: 'cancel', what: 'wr' }], srcId: ev }), dread]
	runJobs(g)
	assert.equal(g.players[0].threat, 24)
	assert.ok(!staged(g, 'Fire-filled Trench'))
	g.jobs = [job({ steps: [{ s: 'cancel', what: 'wr' }], srcId: ev }), { ...dread, i: 0 }]
	runJobs(g)
	assert.equal(g.players[0].threat, 24)
})

test('Whole games, 1-3 players: nothing is left to do by hand', () => {
	for (const n of [1, 2, 3])
		for (const mode of ['Q0B.15', 'E0B.15']) {
			let g = newGame({ seed: 40 + n, scenario: mode, mode: 'normal', players: ['coreLeadership', 'coreTactics', 'coreSpirit'].slice(0, n).map((d, k) => ({ name: `P${k + 1}`, deck: starterDeck(d) })) })
			for (let k = 0; k < 500 && !g.ended; k++) {
				const q = g.queue[0]
				if (q?.kind === 'manual') assert.ok(card(q.src ?? '').back === 'player' || IDS.every((x) => !q.title.includes(card(x).name)), `${q.title}: ${q.text}`)
				const m = botMove(g)
				assert.ok(m, `stuck: ${g.phase}`)
				g = move(g, m!)
			}
			assert.ok(g.stage >= 2, `${mode} ${n}: stage ${g.stage}`)
		}
})
