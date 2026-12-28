// Leadership allies with always-on text: Ingold, Hobbit Archer, Guardian of Esgaroth, Denethor, Forlong, Knight of the White Tower.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { readCost } from './costs'
import { parseEffect } from './dsl'
import { forbidden } from './rules'
import { abilities } from './text'
import { attachTargetOk, canAfford, costOf, hasKw, newGame, runJobs, stat, tryApply } from './engine'
import type { Game, Inst } from './types'

const id = (name: string, type = 'Ally') => Object.values(CARDS).find((c) => c.name === name && c.type === type)!.id
function start(): Game {
	let g = newGame({ seed: 7, scenario: 'Q01.1', mode: 'normal', players: [{ name: 'P1', deck: starterDeck('coreLeadership') }] })
	while (g.queue[0]?.kind === 'mulligan' || g.phase === 'setup') {
		const r = tryApply(g, botMove(g)!)
		assert.equal(r.err, null)
		g = r.g
	}
	return g
}
function put(g: Game, cid: string, zone: Inst['zone'] = 'play', more: Partial<Inst> = {}): Inst {
	const uid = g.next++
	return (g.inst[uid] = { uid, id: cid, side: 'A', zone, ctl: 0, owner: 0, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: card(cid).back !== 'player', ...more })
}
const heroesOf = (g: Game) => Object.values(g.inst).filter((i) => i.zone === 'play' && card(i.id).type === 'Hero')
const settleNow = (g: Game) => {
	g.jobs.push({ title: 'x', steps: [{ s: 'note', text: '' }], i: 0, src: null, player: 0, that: [], picks: {} })
	runJobs(g)
}

test('Ingold counts heroes with resources', () => {
	const g = start()
	const a = put(g, id('Ingold'))
	const hs = heroesOf(g)
	hs.forEach((h) => (h.res = 0))
	const base = stat(g, a.uid, 'will')
	hs[0].res = 2
	hs[1].res = 1
	assert.equal(stat(g, a.uid, 'will'), base + 2)
})

test('Guardian of Esgaroth grows with different attachments, to +3', () => {
	const g = start()
	const a = put(g, id('Guardian of Esgaroth'))
	const will = stat(g, a.uid, 'will')
	const hp = stat(g, a.uid, 'hp')
	const names = ['Steward of Gondor', 'Celebrían\'s Stone', 'Dúnedain Mark', 'Dúnedain Warning']
	const on = (n: string) => put(g, id(n, 'Attachment'), 'attached', { attachedTo: a.uid })
	const none = { will: stat(g, a.uid, 'will'), hp: stat(g, a.uid, 'hp') }
	assert.deepEqual(none, { will, hp })
	on('Dúnedain Warning')
	on('Dúnedain Warning')
	assert.equal(stat(g, a.uid, 'hp'), hp + 1)
	names.forEach(on)
	assert.equal(stat(g, a.uid, 'hp'), hp + 3)
})

test('Hobbit Archer hits harder against an enemy above your threat', () => {
	const g = start()
	const a = put(g, id('Hobbit Archer'))
	const e = put(g, id('Hill Troll', 'Enemy'), 'engaged', { enc: true })
	const base = stat(g, a.uid, 'atk')
	g.fight = { defender: e.uid, attackers: [a.uid] } as Game['fight']
	g.players[0].threat = 20
	assert.equal(stat(g, a.uid, 'atk'), base + 1)
	g.players[0].threat = 40
	assert.equal(stat(g, a.uid, 'atk'), base)
})

test('Denethor is discarded at 0 willpower', () => {
	const g = start()
	const a = put(g, id('Denethor'))
	heroesOf(g).forEach((h) => (h.damage = 0))
	settleNow(g)
	assert.ok(g.inst[a.uid])
	heroesOf(g).forEach((h) => (h.damage = 1))
	a.mods.push({ stat: 'will', n: 3 - stat(g, a.uid, 'will') - 3 } as Inst['mods'][number])
	settleNow(g)
	assert.ok(!g.inst[a.uid] || g.inst[a.uid].zone !== 'play')
})

test('Forlong readies as a phase begins, with four spheres of Outlands allies', () => {
	const next = (spheres: number) => {
		let g = start()
		const a = put(g, id('Forlong'), 'play', { exhausted: true })
		for (const n of ['Ethir Swordsman', 'Anfalas Herdsman', 'Knights of the Swan'].slice(0, spheres - 1)) put(g, id(n))
		const was = g.phase
		for (let k = 0; k < 40 && g.phase === was; k++) g = tryApply(g, botMove(g)!).g
		assert.notEqual(g.phase, was)
		return g.inst[a.uid].exhausted
	}
	assert.equal(next(4), false)
	assert.equal(next(3), true)
})

test('Knight of the White Tower is paid by one hero', () => {
	const g = start()
	const k = id('Knight of the White Tower')
	const hs = heroesOf(g)
	hs.forEach((h) => (h.res = 2))
	assert.equal(canAfford(g, 0, k), false)
	hs[0].res = 4
	assert.equal(canAfford(g, 0, k), true)
})

// abilities that used to ask by hand

test('Erestor, Dúnedain Watcher and Andrath Guardsman read without prompts', () => {
	for (const n of ['Erestor', 'Dúnedain Watcher', 'Andrath Guardsman']) {
		const c = card(id(n))
		for (const a of abilities(c.text).filter((a) => a.kind === 'action' || a.kind === 'response')) {
			if (a.cost) assert.ok(readCost(a.cost, n), `${n}: ${a.cost}`)
			assert.ok(parseEffect(a.body, { name: n, players: 1 }).every((s) => s.s !== 'manual'), `${n}: ${a.body}`)
		}
	}
})

test('Éothain readies when a card effect discards a Rohan ally, not when one is destroyed', () => {
	const run = (byEffect: boolean) => {
		const g = start()
		const e = put(g, id('Éothain'), 'play', { exhausted: true })
		const a = put(g, id('Snowbourn Scout'))
		if (byEffect) g.jobs.push({ title: 'x', steps: [{ s: 'discard', to: { r: 'named', name: 'Snowbourn Scout' } }], i: 0, src: null, player: 0, that: [], picks: {} })
		else {
			a.damage = 99
			g.jobs.push({ title: 'x', steps: [{ s: 'note', text: '' }], i: 0, src: null, player: 0, that: [], picks: {} })
		}
		runJobs(g)
		assert.ok(!g.inst[a.uid] || g.inst[a.uid].zone !== 'play')
		return { g, e }
	}
	const yes = run(true)
	assert.ok(JSON.stringify(yes.g.queue).includes('Éothain') || !yes.g.inst[yes.e.uid].exhausted)
	const no = run(false)
	assert.ok(!JSON.stringify(no.g.queue).includes('Éothain') && no.g.inst[no.e.uid].exhausted)
})

test('Andrath Guardsman stops the chosen enemy attacking this round', () => {
	let g = start()
	const e = put(g, id('Hill Troll', 'Enemy'), 'engaged', { enc: true })
	const body = abilities(card(id('Andrath Guardsman')).text)[0].body
	g.jobs.push({ title: 'x', steps: parseEffect(body, { name: 'Andrath Guardsman', players: 1 }), i: 0, src: null, player: 0, that: [], picks: {} })
	runJobs(g)
	for (let k = 0; g.queue.length && k < 3; k++) g = tryApply(g, botMove(g)!).g
	assert.ok(forbidden(g, 'attack', e.uid))
})

const answer = (g: Game, it: Parameters<typeof tryApply>[1]) => {
	const r = tryApply(g, it)
	assert.equal(r.err, null)
	return r.g
}
const run = (g: Game, body: string, src: Inst, name: string) => {
	g.jobs.push({ title: name, steps: parseEffect(body, { name, players: 1 }), i: 0, src: src.uid, player: 0, that: [], picks: {} })
	runJobs(g)
}

test('Galadriel attaches what she finds and the rest go back in the order chosen', () => {
	let g = start()
	const gal = put(g, id('Galadriel'))
	const att = id('Steward of Gondor', 'Attachment')
	const rest = g.players[0].deck.filter((c) => card(c).type !== 'Attachment')
	g.players[0].deck = [rest[0], att, rest[1], rest[2], rest[3], ...rest.slice(4)]
	const size = g.players[0].deck.length
	run(g, 'Search the top 5 cards of your deck for an attachment of cost 3 or less and put it into play. Put the remaining cards back in any order.', gal, 'Galadriel')
	assert.equal(g.queue[0].kind, 'search')
	g = answer(g, { t: 'search', picks: [0] })
	if (g.queue[0]?.kind === 'choose') g = answer(g, { t: 'choose', uids: [g.queue[0].options[0]] })
	const got = Object.values(g.inst).find((i) => i.id === att)!
	assert.ok(got.attachedTo != null)
	while (g.queue[0]?.kind === 'search') g = answer(g, { t: 'search', picks: [g.queue[0].cards.length - 1] })
	assert.equal(g.players[0].deck.length, size - 1)
	assert.deepEqual(g.players[0].deck.slice(0, 4), [rest[3], rest[2], rest[1], rest[0]])
})

test('Keen-eyed Took shows the top of the deck', () => {
	const g = start()
	run(g, "reveal the top card of each player's deck.", put(g, id('Keen-eyed Took')), 'Keen-eyed Took')
	const h = g.queue[0]
	assert.ok(h?.kind === 'peek')
	assert.deepEqual(h.cards, [g.players[0].deck[0]])
})

test('Eldahir looks at a shadow card and Ceorl has an action', () => {
	let g = start()
	const e = put(g, id('Eldahir'))
	const foe = put(g, id('Dol Guldur Orcs', 'Enemy'), 'engaged', { ctl: 0 })
	const shadow = Object.values(CARDS).find((c) => c.name === 'Dol Guldur Orcs')!.id
	foe.shadows = [shadow]
	const def = stat(g, e.uid, 'def')
	const a = abilities(card(e.id).text)[0]
	assert.ok(a.anyone)
	run(g, a.body, e, 'Eldahir')
	assert.equal(g.queue[0]?.kind, 'peek')
	g = answer(g, { t: 'peek', bottom: false })
	assert.equal(stat(g, e.uid, 'def'), def + 2)
	const ceorl = abilities(card(id('Ceorl')).text)[0]
	assert.deepEqual([ceorl.kind, ceorl.anyone, !!readCost(ceorl.cost!, 'Ceorl'), ceorl.limit], ['action', true, true, 'phase'])
	assert.ok(!parseEffect(ceorl.body, { name: 'Ceorl', players: 2 }).some((s) => s.s === 'manual'))
})

test('Dwarven Sellsword stays only if a Leadership resource is spent', () => {
	for (const pays of [true, false]) {
		let g = start()
		const d = put(g, id('Dwarven Sellsword'))
		heroesOf(g).forEach((h) => (h.res = 1))
		run(g, abilities(card(d.id).text)[0].body, d, 'Dwarven Sellsword')
		const h = g.queue[0]
		assert.ok(h?.kind === 'choose')
		g = answer(g, { t: 'choose', uids: pays ? [h.options[0]] : [] })
		assert.equal(g.inst[d.uid]?.zone === 'play', pays)
	}
})

test('Herald of Anórien takes doomed 2 only with its response', () => {
	let g = start()
	const h = put(g, id('Herald of Anórien'))
	const a = abilities(card(h.id).text)[0]
	assert.deepEqual([a.kind, a.timing], ['response', 'After you play Herald of Anórien from your hand'])
	const cheap = Object.values(CARDS).find((c) => c.name === 'Snowbourn Scout')!.id
	g.players[0].hand = [cheap]
	const threat = g.players[0].threat
	run(g, a.body, h, 'Herald of Anórien')
	assert.equal(g.players[0].threat, threat + 2)
	assert.equal(g.queue[0]?.kind, 'search')
	g = answer(g, { t: 'search', picks: [0] })
	assert.ok(Object.values(g.inst).some((i) => i.id === cheap && i.zone === 'play'))
})

const use = (g: Game, src: Inst, line = 0) => {
	const a = abilities(card(src.id).text).filter((x) => x.kind !== 'passive')[line]
	const cost = a.cost ? readCost(a.cost, card(src.id).name)! : []
	g.jobs.push({ title: 'x', steps: [...cost, ...parseEffect(a.body, { name: card(src.id).name, players: 1 })], i: 0, src: src.uid, player: 0, that: [], picks: {} })
	runJobs(g)
}

test('Rosie Cotton lends her willpower to a Hobbit hero', () => {
	let g = start()
	const r = put(g, id('Rosie Cotton'))
	const h = put(g, id('Frodo Baggins', 'Hero'))
	const atk = stat(g, h.uid, 'atk')
	const k = stat(g, r.uid, 'will')
	use(g, r)
	assert.equal(g.queue[0]?.kind, 'ask')
	g = answer(g, { t: 'answer', yes: true, pick: 1 })
	assert.equal(stat(g, h.uid, 'atk'), atk + k)
	assert.ok(g.inst[r.uid].exhausted)
})

test('Warden of the Havens reads the top of the discard pile', () => {
	const g = start()
	const w = put(g, id('Warden of the Havens'))
	g.players[0].discard = [id('Snowbourn Scout')]
	const def = stat(g, w.uid, 'def')
	g.players[0].discard.push(id('Steward of Gondor', 'Attachment'))
	assert.equal(stat(g, w.uid, 'def'), def + 2)
	assert.ok(hasKw(g, w.uid, 'Sentinel'))
})

test('Messenger Raven fetches the named type and otherwise discards', () => {
	for (const pick of [0, 2]) {
		let g = start()
		const r = put(g, id('Messenger Raven'))
		for (const act of ['attack', 'defend', 'attach'] as const) assert.ok(forbidden(g, act, r.uid), act)
		const top = id('Snowbourn Scout')
		g.players[0].deck.unshift(top)
		g.players[0].hand = []
		use(g, r)
		assert.ok(!g.inst[r.uid])
		g = answer(g, { t: 'answer', yes: true, pick })
		assert.equal(g.queue[0]?.kind, 'peek')
		assert.equal(g.players[0].hand.includes(top), pick === 0)
		assert.equal(g.players[0].discard.includes(top), pick !== 0)
	}
})

test('Redwater Sentry: cheaper Armor, and tougher once it wears one', () => {
	const g = start()
	const s = put(g, id('Redwater Sentry'))
	const armor = Object.values(CARDS).find((c) => c.type === 'Attachment' && /\bArmor\b/.test(c.traits ?? '') && c.cost === 1 && !attachTargetOk(g, c.id, s.uid, 0))!.id
	const def = stat(g, s.uid, 'def')
	assert.equal(costOf(g, 0, armor, s.uid), 0)
	put(g, armor, 'attached', { attachedTo: s.uid })
	assert.ok(stat(g, s.uid, 'def') >= def + 1)
	assert.ok(hasKw(g, s.uid, 'Sentinel'))
})

test('Wiglaf takes a free Item and exhausts it to ready', () => {
	let g = start()
	const w = put(g, id('Wiglaf'))
	const item = Object.values(CARDS).find((c) => c.type === 'Attachment' && /\bItem\b/.test(c.traits ?? '') && !attachTargetOk(g, c.id, w.uid, 0))!.id
	g.players[0].hand = [item]
	g.players[0].threat = 20
	heroesOf(g).forEach((h) => (h.res = 0))
	run(g, abilities(card(w.id).text)[0].body, w, 'Wiglaf')
	assert.equal(g.queue[0]?.kind, 'search')
	g = answer(g, { t: 'search', picks: [0] })
	const got = Object.values(g.inst).find((i) => i.id === item)!
	assert.equal(got.attachedTo, w.uid)
	g.inst[w.uid].exhausted = true
	use(g, g.inst[w.uid], 1)
	assert.ok(g.inst[got.uid].exhausted && !g.inst[w.uid].exhausted)
})

test('Boromir and Bywater Shirriff grow against an enemy above your threat', () => {
	const g = start()
	const b = put(g, id('Boromir'))
	const s = put(g, id('Bywater Shirriff'))
	const e = put(g, id('Hill Troll', 'Enemy'), 'engaged', { enc: true })
	const stats = () => (['will', 'atk', 'def'] as const).map((k) => stat(g, s.uid, k))
	g.players[0].threat = 40
	const def = stat(g, b.uid, 'def')
	const own = stats()
	g.players[0].threat = 20
	assert.deepEqual(stats(), own.map((n) => n + 1))
	assert.equal(stat(g, b.uid, 'def'), def) // not defending
	g.fight = { defender: b.uid, attackers: [e.uid] } as Game['fight']
	assert.equal(stat(g, b.uid, 'def'), def + 2)
	g.players[0].threat = 40
	assert.equal(stat(g, b.uid, 'def'), def)
})

test('Gwaihir the ally takes no restricted attachments, and says so once', () => {
	const c = card(id('Gwaihir'))
	assert.equal(c.kw, undefined)
	assert.doesNotMatch(c.text!, /attachment\.s/)
	const g = start()
	assert.ok(forbidden(g, 'attachRestricted', put(g, c.id).uid))
})
