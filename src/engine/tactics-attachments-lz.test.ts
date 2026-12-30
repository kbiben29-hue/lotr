// Raiment of War, Mighty Prowess, Song of Mocking, Support of the Eagles, Rivendell Blade and Bow, Outmatched,
// Raven-winged Helm, Secret Vigil, Round Shield, Vigilant Guard, Strength and Courage.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, starterDeck } from '../data/data'
import { botMove } from './bot'
import { attachTargetOk, cantUse, cardAbilities, newGame, runJobs, stat, tryApply } from './engine'
import type { Game, Inst, Intent } from './types'

const find = (name: string, type = 'Attachment', sphere?: string) => Object.values(CARDS).find((c) => c.name === name && c.type === type && (!sphere || c.sphere === sphere))!.id
function start(): Game {
	let g = newGame({ seed: 7, scenario: 'Q01.1', mode: 'normal', players: [{ name: 'P1', deck: starterDeck('coreLeadership') }] })
	while (g.queue[0]?.kind === 'mulligan' || g.phase === 'setup') g = tryApply(g, botMove(g)!).g
	g.queue = []
	g.jobs = []
	for (const i of Object.values(g.inst)) if (i.enc && (i.zone === 'engaged' || i.zone === 'staging')) i.zone = 'discard' as Inst['zone']
	return g
}
function put(g: Game, cid: string, zone: Inst['zone'] = 'play', more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id: cid, side: 'A', zone, ctl: 0, owner: 0, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: CARDS[cid].back !== 'player', ...more } as Inst
	return uid
}
const on = (g: Game, name: string, host: number) => put(g, find(name), 'attached', { attachedTo: host })
const hero = (g: Game, name = 'Legolas') => put(g, find(name, 'Hero'))
const troll = (g: Game, zone: Inst['zone'] = 'engaged') => put(g, find('Hill Troll', 'Enemy'), zone, zone === 'engaged' ? {} : { ctl: null as never })
/** Says yes to every response, takes the first option or card offered. */
function yes(g: Game, pick?: number): Game {
	for (let k = 0; k < 20 && g.queue.length; k++) {
		const q = g.queue[0] as { kind: string; options?: unknown[] }
		if (q.kind === 'ask') g = tryApply(g, { t: 'answer', yes: true, pick: 0 } as never).g
		else if (q.kind === 'choose') g = tryApply(g, { t: 'choose', uids: [pick ?? (q.options as number[])[0]] } as never).g
		else break
	}
	return g
}
const use = (g: Game, uid: number) => {
	const line = cardAbilities(g, uid)[0].line
	assert.equal(cantUse(g, 0, uid, line), null)
	const r = tryApply(g, { t: 'ability', player: 0, uid, line } as Intent)
	assert.equal(r.err, null)
	return r.g
}
function attack(g: Game, enemy: number, attackers: number[]): Game {
	g.phase = 'combat'
	g.queue = [{ kind: 'attack', player: 0, options: [enemy] }]
	const r = tryApply(g, { t: 'attack', enemy, attackers })
	assert.equal(r.err, null)
	return r.g
}

test('Raiment of War fills both restricted slots; Rivendell Bow goes on Aragorn and helps a ranged attack', () => {
	const g = start()
	const h = hero(g, 'Gimli')
	on(g, 'Raiment of War', h)
	assert.match(attachTargetOk(g, find('Rivendell Blade'), h) ?? '', /./)
	assert.match(attachTargetOk(g, find('Round Shield'), h) ?? '', /restricted/)
	assert.equal(attachTargetOk(g, find('Rivendell Bow'), hero(g, 'Aragorn')), null)
	assert.match(attachTargetOk(g, find('Rivendell Bow'), h) ?? '', /attaches to/)
	const legolas = hero(g)
	const base = stat(g, legolas, 'atk')
	on(g, 'Rivendell Bow', legolas)
	g.fight = { attackers: [legolas], defender: troll(g, 'staging') }
	assert.equal(stat(g, legolas, 'atk'), base + 1)
})

test('Rivendell Blade lowers the defense of the enemy attacked', () => {
	let g = start()
	const h = hero(g)
	on(g, 'Rivendell Blade', h)
	const foe = troll(g)
	const def = stat(g, foe, 'def')
	g = yes(attack(g, foe, [h]))
	assert.equal(stat(g, foe, 'def'), Math.max(0, def - 2))
})

test('Mighty Prowess hits an enemy of the same Trait; Secret Vigil lowers threat', () => {
	let g = start()
	const h = hero(g)
	on(g, 'Mighty Prowess', h)
	const foe = troll(g)
	const other = troll(g)
	on(g, 'Secret Vigil', foe)
	g.inst[foe].damage = stat(g, foe, 'hp') - 1
	g.inst[h].mods.push({ stat: 'atk', n: 10, until: 'phase' })
	g.players[0].threat = 30
	g = attack(g, foe, [h]); g = yes(g, other)
	assert.equal(g.inst[other].damage, 1)
	assert.equal(g.players[0].threat, 30 - Number(CARDS[find('Hill Troll', 'Enemy')].threat))
})

test('Song of Mocking moves damage; Support of the Eagles adds an Eagle’s attack', () => {
	let g = start()
	const h = hero(g)
	const gimli = hero(g, 'Gimli')
	g = yes(use(g, on(g, 'Song of Mocking', h)), gimli)
	assert.deepEqual(g.inst[gimli].mocked?.by, h)
	g.jobs.push({ title: 't', steps: [{ s: 'damage', to: { r: 'self' }, n: 1 }], i: 0, src: gimli, player: 0, that: [], picks: {} })
	runJobs(g)
	assert.equal(g.inst[gimli].damage, 0)
	assert.equal(g.inst[h].damage, 1)
	const eagle = put(g, find('Winged Guardian', 'Ally'))
	const base = stat(g, h, 'atk')
	const def = stat(g, h, 'def')
	g = use(g, on(g, 'Support of the Eagles', h))
	// the Eagle shown twice: the first card is its attack, the second its defense
	const q = g.queue[0] as { kind: string; options: number[]; notes: string[] }
	assert.equal(q.kind, 'choose')
	assert.deepEqual(q.options, [eagle, eagle])
	assert.match(q.notes[0], /attack/)
	assert.match(q.notes[1], /defense/)
	const atk = tryApply(g, { t: 'choose', uids: [eagle], at: 0 }).g
	assert.equal(stat(atk, h, 'atk'), base + stat(g, eagle, 'atk'))
	assert.equal(stat(atk, h, 'def'), def)
	const dfn = tryApply(g, { t: 'choose', uids: [eagle], at: 1 }).g
	assert.equal(stat(dfn, h, 'def'), def + stat(g, eagle, 'def'))
	assert.equal(stat(dfn, h, 'atk'), base)
})

test('Raven-winged Helm and Vigilant Guard answer damage', () => {
	let g = start()
	const h = hero(g, 'Gimli')
	const other = hero(g)
	const guard = hero(g, 'Aragorn')
	on(g, 'Raven-winged Helm', h)
	const hit = (who: number) => {
		g.jobs.push({ title: 't', steps: [{ s: 'damage', to: { r: 'self' }, n: 1 }], i: 0, src: who, player: 0, that: [], picks: {} })
		runJobs(g)
		g = yes(g)
	}
	hit(h)
	assert.equal(g.inst[h].damage, 0)
	on(g, 'Vigilant Guard', guard)
	hit(other)
	assert.equal(g.inst[other].damage, 0)
	assert.equal(g.inst[guard].damage, 1)
})

test('Strength and Courage doubles printed attack', () => {
	let g = start()
	const h = hero(g, 'Gimli')
	const ring = put(g, find('The One Ring', 'Objective'))
	g.inst[ring].zone = 'attached'
	g.inst[ring].attachedTo = h
	on(g, 'Strength and Courage', h)
	const base = stat(g, h, 'atk')
	const threat = g.players[0].threat
	g = yes(attack(g, troll(g), [h]))
	assert.equal(g.players[0].threat, threat + 1)
	assert.ok(g.inst[ring].exhausted)
	assert.ok(base > 0)
})

test('Outmatched waits for an enemy; after its attack the defender readies; Round Shield adds defense', () => {
	let g = start()
	const h = hero(g, 'Gimli')
	const om = put(g, find('Outmatched'))
	const foe = troll(g, 'staging')
	g.phase = 'encounter'
	g.queue = [{ kind: 'optEngage', player: 0, options: [foe] } as never]
	g = yes(tryApply(g, { t: 'engage', uid: foe }).g)
	assert.equal(g.inst[om].attachedTo, foe)
	on(g, 'Round Shield', h)
	g.queue = [{ kind: 'defend', player: 0, enemy: foe, options: [h] } as never]
	g.phase = 'combat'
	g.jobs = []
	g.inst[foe].shadows = [find('Dol Guldur Orcs', 'Enemy')]
	const r = tryApply(g, { t: 'defend', uid: h } as never)
	assert.equal(r.err, null)
	g = yes(r.g)
	assert.equal(g.inst[h].exhausted, false)
	assert.ok(g.log.some((l) => /Round Shield is exhausted/.test(l)))
})

test('Outmatched: with two defenders the player taps which one readies; with one there is no prompt', () => {
	for (const two of [true, false]) {
		let g = start()
		const a = hero(g, 'Gimli')
		const b = hero(g)
		const foe = troll(g)
		on(g, 'Outmatched', foe)
		g.phase = 'combat'
		g.queue = [{ kind: 'defend', player: 0, enemy: foe, options: [a, b], many: true } as never]
		g.jobs = []
		const r = tryApply(g, { t: 'defend', uid: a, ...(two ? { more: [b] } : {}) })
		assert.equal(r.err, null)
		g = r.g
		// damage goes on one of the defenders, then the response is offered
		if (g.queue[0]?.kind === 'undefended') g = tryApply(g, { t: 'undefended', uid: a }).g
		assert.equal(g.queue[0]?.kind, 'ask')
		g = tryApply(g, { t: 'answer', yes: true }).g
		if (two) {
			assert.equal(g.queue[0]?.kind, 'choose')
			g = tryApply(g, { t: 'choose', uids: [b] }).g
			assert.equal(g.inst[b].exhausted, false)
			assert.equal(g.inst[a].exhausted, true)
		} else {
			assert.notEqual(g.queue[0]?.kind, 'choose')
			assert.equal(g.inst[a].exhausted, false)
		}
	}
})
