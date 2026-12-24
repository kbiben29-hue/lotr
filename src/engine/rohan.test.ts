// The Riders of Rohan starter deck.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, STARTERS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { attackable, canAfford, cantUse, cardAbilities, nameOf, newGame, stat, tryApply } from './engine'
import type { Game, Inst } from './types'

const KEY = STARTERS.find((s) => /Riders of Rohan/.test(s.name))!.key
const ids = DECKS[KEY].cards.map(([x]) => x)
const move = (g: Game, it: Parameters<typeof tryApply>[1]) => {
	const r = tryApply(g, it)
	assert.equal(r.err, null)
	return r.g
}
const cid = (name: string) => ids.find((x) => card(x).name === name)!
function put(g: Game, id: string, zone: Inst['zone'] = 'play', more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id, side: 'A', zone, ctl: 0, owner: 0, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: false, ...more }
	return uid
}
function table(): Game {
	let g = newGame({ seed: 3, scenario: Object.keys(DECKS).find((k) => DECKS[k].label === 'Passage Through Mirkwood')!, mode: 'normal', players: [{ name: 'P1', deck: starterDeck(KEY) }] })
	for (let k = 0; k < 60 && g.phase !== 'planning'; k++) g = move(g, botMove(g)!)
	assert.equal(g.phase, 'planning')
	for (const i of Object.values(g.inst)) if (i.enc && i.zone !== 'quest') delete g.inst[i.uid]
	g.players[0].hand = []
	g.players[0].discard = []
	for (const i of Object.values(g.inst)) if (i.zone === 'play' && /Hero/.test(card(i.id).type)) i.res = 9
	return g
}
const all = (g: Game) => Object.values(g.inst)
const find = (g: Game, name: string) => all(g).find((i) => i.zone !== 'quest' && nameOf(g, i.uid) === name)
const ours = (g: Game, name: string, more: Partial<Inst> = {}) => put(g, cid(name), 'play', more)
const on = (g: Game, name: string, host: string) => put(g, cid(name), 'attached', { attachedTo: find(g, host)!.uid })
const encId = (name: string) => Object.values(CARDS).find((c) => c.name === name)!.id
const foe = (g: Game, name: string, more: Partial<Inst> = {}) => put(g, encId(name), 'staging', { ctl: null, owner: null, enc: true, ...more })
const engaged = (g: Game, name: string) => foe(g, name, { zone: 'engaged', ctl: 0 })
const use = (g: Game, uid: number) => move(g, { t: 'ability', player: 0, uid, line: cardAbilities(g, uid)[0].line })
const event = (g: Game, name: string) => {
	g.players[0].hand.unshift(cid(name))
	return move(g, { t: 'play', player: 0, hand: 0 })
}
/** Says yes to whatever is asked until the wanted prompt (or nothing) is left. */
function answer(g: Game, stop: (g: Game) => boolean = () => false): Game {
	for (let k = 0; k < 20 && g.queue.length && !stop(g); k++) {
		const q = g.queue[0]
		if (q.kind === 'search') g = move(g, { t: 'search', picks: q.pick === 4 ? q.cards.map((_, i) => i).slice(0, 4) : [0] })
		else if (q.kind === 'choose') g = move(g, { t: 'choose', uids: q.options.slice(0, q.max) })
		else if (q.kind === 'ask') g = move(g, { t: 'answer', yes: true, pick: 0 })
		else if (q.kind === 'offer') g = move(g, { t: 'offer', id: q.cards[0] })
		else break
	}
	return g
}

test('War Axe, Spear of the Mark and Escort from Edoras', () => {
	const g = table()
	const eomer = find(g, 'Éomer')!.uid
	const base = stat(g, eomer, 'atk')
	on(g, 'War Axe', 'Éomer')
	assert.equal(stat(g, eomer, 'atk'), base + 1)
	on(g, 'Spear of the Mark', 'Éomer')
	assert.equal(stat(g, eomer, 'atk'), base + 1 + 2)
	const orc = foe(g, 'Dol Guldur Orcs')
	g.fight = { attackers: [eomer], defender: orc }
	assert.equal(stat(g, eomer, 'atk'), base + 2 + 2)
	const escort = ours(g, 'Escort from Edoras')
	const will = stat(g, escort, 'will')
	g.inst[escort].committed = true
	assert.equal(stat(g, escort, 'will'), will + 2)
})

test('The Muster of Rohan is paid by Rohan heroes, and its allies leave at the end of the round', () => {
	let g = table()
	for (const i of all(g)) if (i.zone === 'play') i.res = nameOf(g, i.uid) === 'Éomer' ? 4 : 0
	assert.ok(canAfford(g, 0, cid('The Muster of Rohan')))
	g.players[0].deck = [cid('Éomund'), cid('Westfold Outrider'), ...g.players[0].deck.filter((x) => card(x).type !== 'Ally')]
	g = answer(event(g, 'The Muster of Rohan'))
	assert.ok(find(g, 'Éomund') && find(g, 'Westfold Outrider'))
	assert.equal(g.delayed?.[0].at, 'refresh')
})

test('Charge of the Rohirrim, Westfold Outrider and West Road Traveller', () => {
	let g = table()
	const eomer = find(g, 'Éomer')!.uid
	const base = stat(g, eomer, 'atk')
	on(g, 'Rohan Warhorse', 'Éomer')
	g = event(g, 'Charge of the Rohirrim')
	assert.equal(stat(g, eomer, 'atk'), base + 3)
	const rider = ours(g, 'Westfold Outrider')
	assert.match(cantUse(g, 0, rider, cardAbilities(g, rider)[0].line)!, /no enemy/)
	const orc = foe(g, 'Dol Guldur Orcs')
	g = answer(use(g, rider))
	assert.equal(g.inst[orc].zone, 'engaged')
	assert.ok(!g.inst[rider])
	const old = put(g, encId('Old Forest Road'), 'active', { ctl: null, owner: null, enc: true, progress: 1 })
	g.active = old
	const next = foe(g, 'Forest Gate')
	g.players[0].hand = [cid('West Road Traveller')]
	g = answer(move(g, { t: 'play', player: 0, hand: 0 }))
	assert.equal(g.active, next)
	assert.equal(g.inst[old].zone, 'staging')
	assert.equal(g.inst[old].progress, 1)
})

test('Forth Eorlingas! lets Rohan heroes attack the staging area', () => {
	let g = table()
	const orc = foe(g, 'Dol Guldur Orcs')
	g.phase = 'combat'
	assert.ok(!attackable(g, 0).includes(orc))
	g = event(g, 'Forth Eorlingas!')
	assert.ok(attackable(g, 0).includes(orc))
})

test('Firefoot passes the excess damage of a lone attack to another enemy', () => {
	let g = table()
	const eomer = find(g, 'Éomer')!.uid
	on(g, 'Firefoot', 'Éomer')
	g.inst[eomer].mods.push({ stat: 'atk', n: 2, until: 'phase' })
	const first = engaged(g, 'Dol Guldur Orcs')
	const second = engaged(g, 'Hill Troll')
	g.phase = 'combat'
	g.queue = [{ kind: 'attack', player: 0, options: [first, second] }]
	g = answer(move(g, { t: 'attack', enemy: first, attackers: [eomer] }), (s) => s.queue[0]?.kind === 'attack')
	assert.ok(!g.inst[first])
	assert.ok(g.inst[second].damage > 0)
})

test('Riddermark Knight goes after its attack; The Red Arrow needs Valour', () => {
	let g = table()
	const knight = ours(g, 'Riddermark Knight')
	const orc = engaged(g, 'Hill Troll')
	g.phase = 'combat'
	g.queue = [{ kind: 'attack', player: 0, options: [orc] }]
	g = answer(move(g, { t: 'attack', enemy: orc, attackers: [knight] }), (s) => s.queue[0]?.kind === 'attack')
	assert.ok(!g.inst[knight])
	assert.ok(g.players[0].discard.includes(cid('Riddermark Knight')))
})

test('Hirgon plays a tactics ally for 1 less and can boost it', () => {
	let g = table()
	const id = cid('Riddermark Knight')
	const hirgon = find(g, 'Hirgon') ?? g.inst[ours(g, 'Hirgon', { res: 9 })]
	g.players[0].hand = [id]
	g.jobs.push({ title: 'Hirgon', steps: [{ s: 'rohan', do: 'hirgon' }], i: 0, src: hirgon.uid, player: 0, that: [], picks: {} })
	const before = all(g).filter((i) => i.zone === 'play').reduce((t, i) => t + i.res, 0)
	const threat = g.players[0].threat
	g = answer(move(g, { t: 'manual', op: { op: 'res', uid: hirgon.uid, n: 0 } } as never))
	const ally = find(g, 'Riddermark Knight')!
	assert.equal(all(g).filter((i) => i.zone === 'play').reduce((t, i) => t + i.res, 0), before - 1)
	assert.equal(g.players[0].threat, threat + 1)
	assert.equal(stat(g, ally.uid, 'def'), Number(card(id).def) + 1)
})

test('Lothíriel puts an ally into the quest and takes it back after', () => {
	let g = table()
	const loth = find(g, 'Lothíriel')!.uid
	foe(g, 'Old Forest Road')
	g.players[0].hand = [cid('Guthlaf')]
	g.phase = 'quest'
	g.queue = [{ kind: 'commit', player: 0 }]
	g = move(g, { t: 'commit', player: 0, uids: [loth] })
	for (let k = 0; k < 5 && g.queue[0]?.kind !== 'search'; k++) g = move(g, { t: 'answer', yes: true })
	g = move(g, { t: 'search', picks: [0] })
	// the quest has resolved by now: she questioned with it, and it has gone back into the deck
	assert.ok(g.lastQuest!.will >= stat(g, loth, 'will') + Number(card(cid('Guthlaf')).will))
	assert.ok(!find(g, 'Guthlaf'))
	assert.ok([...g.players[0].deck, ...g.players[0].hand].includes(cid('Guthlaf')))
})

const phaseTo = (g: Game, from: Game['phase']) => {
	g.phase = from
	g.queue = []
	g.jobs = []
	return g
}

test('Wait no Longer engages an enemy and reveals one card fewer', () => {
	let g = table()
	g.players[0].hand = [cid('Wait no Longer')]
	g.encounter = [encId('Dol Guldur Orcs'), encId('Forest Spider'), encId('Forest Spider')]
	g = move(g, { t: 'pass' })
	for (let k = 0; k < 8 && g.queue[0]?.kind !== 'commit'; k++) g = answer(g, (s) => s.queue[0]?.kind === 'commit')
	assert.ok(all(g).some((i) => i.zone === 'engaged'))
	assert.equal(g.fewer?.n, 1)
	g = answer(move(g, { t: 'commit', player: 0, uids: [] }), (s) => s.phase !== 'staging' && s.phase !== 'quest')
	assert.equal(g.revealed, 0)
})

test('Oath of Eorl: you attack before the enemies do', () => {
	let g = table()
	g.players[0].hand = [cid('Oath of Eorl')]
	engaged(g, 'Hill Troll')
	// Gondor and Rohan heroes are both at the table
	g = phaseTo(g, 'encounter')
	g.phase = 'planning'
	for (let k = 0; k < 20 && g.phase !== 'combat'; k++) g = move(g, botMove(g)!)
	g = answer(g, (s) => s.queue[0]?.kind === 'attack' || s.queue[0]?.kind === 'defend')
	assert.ok(g.oath)
	assert.equal(g.queue[0]?.kind, 'attack')
})

test('Fastred sends the enemy back after the attack; Horn of the Mark draws', () => {
	let g = table()
	const fastred = ours(g, 'Fastred')
	const orc = engaged(g, 'East Bight Patrol')
	g.phase = 'combat'
	g.queue = [{ kind: 'defend', player: 0, enemy: orc, options: [fastred] }]
	const threat = g.players[0].threat
	g = answer(move(g, { t: 'defend', uid: fastred }), (s) => s.queue[0]?.kind === 'attack')
	assert.equal(g.inst[orc].zone, 'staging')
	assert.equal(g.players[0].threat, threat - 2)
	assert.ok(g.inst[fastred].exhausted)

	on(g, 'Horn of the Mark', 'Éomer')
	const eomund = ours(g, 'Éomund', { damage: 99 })
	g.queue = []
	const hand = g.players[0].hand.length
	g = answer(move(g, { t: 'manual', op: { op: 'res', uid: eomund, n: 0 } } as never), (s) => s.queue[0]?.kind === 'attack')
	assert.ok(!g.inst[eomund])
	assert.equal(g.players[0].hand.length, hand + 1)
})

test('The Red Arrow: only with threat 40 or more', () => {
	let g = table()
	const arrow = on(g, 'The Red Arrow', 'Hirgon')
	const hirgon = find(g, 'Hirgon')!.uid
	assert.ok(cardAbilities(g, arrow)[0].a.valour)
	g.players[0].threat = 30
	assert.match(cantUse(g, 0, arrow, cardAbilities(g, arrow)[0].line)!, /Valour/)
	g.players[0].threat = 40
	g.players[0].deck.unshift(cid('Éomund'))
	g.jobs.push({ title: 'The Red Arrow', steps: [{ s: 'rohan', do: 'arrow' }], i: 0, src: arrow, player: 0, that: [], picks: {} })
	g = answer(move(g, { t: 'manual', op: { op: 'res', uid: hirgon, n: 0 } } as never))
	assert.ok(!g.inst[arrow] && find(g, 'Éomund'))
})
