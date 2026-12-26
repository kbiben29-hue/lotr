// Leadership attachments A-K that used to need doing by hand.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { attachTargetOk, costOf, newGame, runJobs, stat, tryApply } from './engine'
import type { Game, Inst, Job } from './types'

const id = (name: string, type = 'Attachment') => Object.values(CARDS).find((c) => c.name === name && c.type === type)!.id
function start(): Game {
	let g = newGame({ seed: 7, scenario: 'Q01.1', mode: 'normal', players: [{ name: 'P1', deck: starterDeck('coreLeadership') }] })
	while (g.queue[0]?.kind === 'mulligan' || g.phase === 'setup') g = act(g, botMove(g)!)
	return g
}
function act(g: Game, it: Parameters<typeof tryApply>[1]): Game {
	const r = tryApply(g, it)
	assert.equal(r.err, null)
	return r.g
}
function put(g: Game, cid: string, zone: Inst['zone'] = 'play', more: Partial<Inst> = {}): Inst {
	const uid = g.next++
	return (g.inst[uid] = { uid, id: cid, side: 'A', zone, ctl: 0, owner: 0, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: card(cid).back !== 'player', ...more })
}
const hero = (g: Game) => Object.values(g.inst).find((i) => i.zone === 'play' && card(i.id).type === 'Hero')!
const on = (g: Game, name: string, host: Inst) => put(g, id(name), 'attached', { attachedTo: host.uid })
const foe = (g: Game, more: Partial<Inst> = {}) => put(g, id('Hill Troll', 'Enemy'), 'engaged', { enc: true, ...more })
/** Say yes to everything until `stop`. */
function settle(g: Game, stop: (g: Game) => boolean = () => false): Game {
	for (let k = 0; k < 20 && g.queue.length && !stop(g); k++) g = act(g, botMove(g) ?? { t: 'search', picks: [0] })
	return g
}
function attack(g: Game, who: Inst, e: Inst): Game {
	g.phase = 'combat'
	g.combat = { player: 0, enemies: [], stage: 'player' }
	g.queue = [{ kind: 'attack', player: 0, options: [e.uid] }]
	return settle(act(g, { t: 'attack', enemy: e.uid, attackers: [who.uid] }), (x) => x.queue[0]?.kind === 'attack')
}

test('Hauberk of Mail: +1 defense, and a hit point with sentinel', () => {
	const g = start()
	for (const [name, more] of [['Gandalf', 0], ['Beregond', 1]] as const) {
		const a = put(g, id(name, name === 'Gandalf' ? 'Ally' : 'Hero'))
		const def = stat(g, a.uid, 'def')
		const hp = stat(g, a.uid, 'hp')
		on(g, 'Hauberk of Mail', a)
		assert.equal(stat(g, a.uid, 'def'), def + 1)
		assert.equal(stat(g, a.uid, 'hp'), hp + more)
	}
})

test('Hobbit Cloak helps only against an enemy above your threat', () => {
	const g = start()
	const h = hero(g)
	const e = foe(g)
	const def = stat(g, h.uid, 'def')
	on(g, 'Hobbit Cloak', h)
	g.fight = { attackers: [e.uid], defender: h.uid }
	g.players[0].threat = 20
	assert.equal(stat(g, h.uid, 'def'), def + 2)
	g.players[0].threat = 40
	assert.equal(stat(g, h.uid, 'def'), def)
})

test('Armored Destrier and Haradrim Spear know where they may go', () => {
	const g = start()
	assert.equal(attachTargetOk(g, id('Armored Destrier'), hero(g).uid, 0), null)
	assert.equal(attachTargetOk(g, id('Armored Destrier'), put(g, id('Beregond', 'Hero')).uid, 0), null)
	assert.notEqual(attachTargetOk(g, id('Haradrim Spear'), hero(g).uid, 0), null)
})

test('Heir of Valandil makes the next Dúnedain ally cheaper', () => {
	let g = start()
	const a = on(g, 'Heir of Valandil', hero(g))
	foe(g)
	const ally = Object.values(CARDS).find((c) => c.type === 'Ally' && /Dúnedain\./.test(c.traits ?? '') && typeof c.cost === 'number' && c.cost > 1)!
	const full = costOf(g, 0, ally.id) as number
	g = settle(act(g, { t: 'ability', player: 0, uid: a.uid, line: 1 }))
	assert.equal(costOf(g, 0, ally.id), full - 1)
})

test('Guthwinë brings a Rohan ally back only if the attack destroys the enemy', () => {
	for (const kills of [true, false]) {
		let g = start()
		const h = hero(g)
		on(g, 'Guthwinë', h)
		const e = foe(g)
		e.damage = kills ? stat(g, e.uid, 'hp') - 1 : 0
		h.mods.push({ stat: 'atk', n: kills ? 20 : -20 } as Inst['mods'][number])
		const ally = Object.values(CARDS).find((c) => c.type === 'Ally' && /Rohan\./.test(c.traits ?? ''))!.id
		g.players[0].discard.push(ally)
		g = attack(g, g.inst[h.uid], e)
		assert.equal(g.players[0].hand.includes(ally), kills)
	}
})

test('Haradrim Spear counts for the attack, then is discarded', () => {
	let g = start()
	const h = hero(g)
	const s = on(g, 'Haradrim Spear', h)
	const e = foe(g)
	const atk = stat(g, h.uid, 'atk')
	g = attack(g, g.inst[h.uid], e)
	const hurt = Math.max(0, atk + 3 - stat(g, e.uid, 'def'))
	assert.equal(g.inst[e.uid].damage, hurt)
	assert.notEqual(g.inst[s.uid]?.zone, 'attached')
})

function enemyAttack(g: Game, e: Inst, who: Inst): Game {
	g.phase = 'combat'
	g.queue = []
	g.jobs.push({ title: 'x', sys: { k: 'enemyAttack', enemy: e.uid, player: 0 }, steps: [], i: 0, src: null, player: 0, that: [], picks: {} } as Job)
	runJobs(g)
	g = settle(g, (x) => x.queue[0]?.kind === 'defend')
	return settle(act(g, { t: 'defend', uid: who.uid }))
}

test('The Day\'s Rising pays after an attack that does no damage', () => {
	let g = start()
	const h = hero(g)
	on(g, 'The Day\'s Rising', h)
	h.mods.push({ stat: 'def', n: 20 } as Inst['mods'][number])
	const res = h.res
	g = enemyAttack(g, foe(g), h)
	assert.equal(g.inst[h.uid].res, res + 1)
})

test('Dwarven Shield pays when the hero takes damage from an attack', () => {
	let g = start()
	const h = hero(g)
	const s = on(g, 'Dwarven Shield', h)
	const res = h.res
	h.mods.push({ stat: 'hp', n: 20 } as Inst['mods'][number])
	g = enemyAttack(g, foe(g), h)
	assert.ok(g.inst[h.uid].damage > 0)
	assert.equal(g.inst[h.uid].res, res + 1)
	assert.equal(g.inst[s.uid].exhausted, true)
})

test('Armored Destrier readies and takes a shadow card off another enemy', () => {
	let g = start()
	const h = hero(g)
	on(g, 'Armored Destrier', h)
	const e = foe(g)
	const other = foe(g, { shadows: [g.encounter[0]] })
	h.mods.push({ stat: 'hp', n: 20 } as Inst['mods'][number])
	g = enemyAttack(g, e, h)
	assert.equal(g.inst[h.uid].exhausted, false)
	assert.equal(g.inst[other.uid].shadows.length, 0)
})

test('Dúnedain Remedy heals when played and again when moved', () => {
	let g = start()
	const [a, b] = Object.values(g.inst).filter((i) => i.zone === 'play' && card(i.id).type === 'Hero')
	a.damage = 2
	b.damage = 2
	a.res = 5
	g.phase = 'planning'
	g.players[0].hand = [id('Dúnedain Remedy')]
	g = settle(act(g, { t: 'play', player: 0, hand: 0, target: a.uid }))
	assert.equal(g.inst[a.uid].damage, 1)
	const r = Object.values(g.inst).find((i) => i.id === id('Dúnedain Remedy') && i.zone === 'attached')!
	g = act(g, { t: 'ability', player: 0, uid: r.uid, line: 2 })
	g = settle(act(g, { t: 'choose', uids: [b.uid] }))
	assert.equal(g.inst[r.uid].attachedTo, b.uid)
	assert.equal(g.inst[b.uid].damage, 1)
})
