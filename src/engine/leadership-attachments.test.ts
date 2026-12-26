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


// ── L-Z ──
const phaseTo = (g: Game, to: 'travel') => {
	g.queue = []
	g.jobs.push({ title: 'x', sys: { k: 'phase', to }, steps: [], i: 0, src: null, player: 0, that: [], picks: {} } as Job)
	runJobs(g)
}
const staged = (g: Game, n: number) => Object.values(CARDS).filter((c) => c.type === 'Location').slice(0, n).map((c) => put(g, c.id, 'staging', { side: 'A', ctl: null, owner: null, enc: true }))

test('Ranger Provisions pays every hero of the first player', () => {
	let g = start()
	const [loc] = staged(g, 1)
	loc.zone = 'active'
	g.active = loc.uid
	on(g, 'Ranger Provisions', loc)
	const hs = Object.values(g.inst).filter((i) => i.zone === 'play' && card(i.id).type === 'Hero')
	const res = hs.map((h) => h.res)
	loc.progress = 99
	g.queue = [{ kind: 'manual' } as Game['queue'][number]]
	g = settle(act(g, { t: 'manualDone' }))
	assert.deepEqual(hs.map((h) => g.inst[h.uid].res), res.map((r) => r + 1))
})

test('Rune-master pays the hero who gets a Signal', () => {
	let g = start()
	const [a, b] = Object.values(g.inst).filter((i) => i.zone === 'play' && card(i.id).type === 'Hero')
	const rune = on(g, 'Rune-master', a)
	const signal = Object.values(CARDS).find((c) => c.type === 'Attachment' && /Signal/.test(c.traits ?? '') && /Attach to a hero/.test(c.text ?? ''))!
	b.res = 5
	g.phase = 'planning'
	g.players[0].anyMatch = signal.id
	g.players[0].hand = [signal.id]
	g = act(g, { t: 'play', player: 0, hand: 0, target: b.uid })
	const paid = g.inst[b.uid].res
	g = settle(g)
	assert.equal(g.inst[b.uid].res, paid + 1)
	assert.equal(g.inst[rune.uid].exhausted, true)
})

test('Roheryn: Aragorn gets tactics and strikes the enemy he engages', () => {
	let g = start()
	const a = put(g, id('Aragorn', 'Hero'))
	const s = on(g, 'Roheryn', a)
	const e = put(g, id('Hill Troll', 'Enemy'), 'staging', { enc: true, ctl: null, owner: null })
	g.phase = 'encounter'
	g.queue = [{ kind: 'optEngage', player: 0, options: [e.uid] }]
	g = settle(act(g, { t: 'engage', uid: e.uid }), (x) => x.queue[0]?.kind === 'action')
	assert.equal(g.inst[s.uid].exhausted, true)
	assert.equal(g.inst[a.uid].exhausted, true)
	assert.equal(g.inst[e.uid].damage, Math.max(0, stat(g, a.uid, 'atk') - stat(g, e.uid, 'def')))
})

test('Squire\'s Helm: one for each ally', () => {
	const g = start()
	const a = put(g, id('Gandalf', 'Ally'))
	assert.equal(attachTargetOk(g, id('Squire\'s Helm'), a.uid, 0), null)
	on(g, 'Squire\'s Helm', a)
	assert.match(attachTargetOk(g, id('Squire\'s Helm'), a.uid, 0)!, /Only 1/)
})

test('Sword of Númenor pays for a big enemy only', () => {
	for (const [name, more] of [['Hill Troll', 1], ['Dol Guldur Orcs', 0]] as const) {
		let g = start()
		const h = hero(g)
		on(g, 'Sword of Númenor', h)
		const e = put(g, id(name, 'Enemy'), 'engaged', { enc: true })
		e.damage = stat(g, e.uid, 'hp') - 1
		h.mods.push({ stat: 'atk', n: 20 } as Inst['mods'][number])
		const res = h.res
		g = attack(g, g.inst[h.uid], e)
		assert.equal(g.inst[h.uid].res, res + more, name)
	}
})

test('Staff of Lebethron takes the shadow card off a proud attacker', () => {
	let g = start()
	const h = hero(g)
	const s = on(g, 'Staff of Lebethron', h)
	g.players[0].threat = 20
	const e = foe(g, { shadows: [g.encounter[0]] })
	h.mods.push({ stat: 'hp', n: 20 } as Inst['mods'][number])
	g = enemyAttack(g, e, h)
	assert.equal(g.inst[s.uid].exhausted, true)
	assert.equal(g.inst[e.uid].shadows.length, 0)
})

test('Tome of Atanatar plays a Leadership event from the discard pile, then buries it', () => {
	let g = start()
	const h = hero(g)
	const t = on(g, 'Tome of Atanatar', h)
	const ev = id('Sneak Attack', 'Event')
	g.phase = 'planning'
	g.queue = []
	for (const x of Object.values(g.inst)) if (x.zone === 'play') x.res = 5
	g.players[0].hand = [id('Gandalf', 'Ally')]
	g.players[0].discard = [ev]
	const line = card(t.id).text!.includes('Response') ? 0 : 1
	g = act(g, { t: 'ability', player: 0, uid: t.uid, line })
	g = act(g, { t: 'search', picks: [0] })
	g = settle(act(g, { t: 'offer', id: ev }))
	assert.equal(g.players[0].deck.at(-1), ev)
	assert.deepEqual(g.players[0].discard, [])
})

test('Lord of Morthond draws only when every hero is Leadership', () => {
	for (const extra of [false, true]) {
		let g = start()
		const h = hero(g)
		on(g, 'Lord of Morthond', h)
		if (extra) put(g, id('Éowyn', 'Hero'))
		const ally = id('Gandalf', 'Ally')
		const spirit = Object.values(CARDS).find((c) => c.type === 'Ally' && c.sphere === 'Spirit' && !/Response/.test(c.text ?? ''))!
		for (const x of Object.values(g.inst)) if (x.zone === 'play') x.res = 9
		g.phase = 'planning'
		g.players[0].anyMatch = spirit.id
		g.players[0].hand = [spirit.id, ally]
		const deck = g.players[0].deck.length
		g = act(g, { t: 'play', player: 0, hand: 0 })
		g = settle(g)
		assert.equal(g.players[0].deck.length, extra ? deck : deck - 1, `extra ${extra} ${deck} ${g.log.slice(-6).join(' / ')}`)
	}
})

test('Mariner\'s Compass switches a location from the deck with one in staging', () => {
	let g = start()
	const h = hero(g)
	const s = on(g, 'Mariner\'s Compass', h)
	for (const i of Object.values(g.inst)) if (i.zone === 'staging') delete g.inst[i.uid]
	const [old] = staged(g, 1)
	const next = Object.values(CARDS).filter((c) => c.type === 'Location')[1].id
	g.encounter = [next, ...g.encounter]
	phaseTo(g, 'travel')
	g = settle(g, (x) => x.queue[0]?.kind === 'travel')
	assert.equal(g.inst[s.uid].exhausted, true)
	const now = Object.values(g.inst).filter((i) => i.zone === 'staging' && card(i.id).type === 'Location').map((i) => i.id)
	assert.ok(now.includes(next) && !now.includes(old.id))
	assert.ok(g.encounter.includes(old.id))
})
