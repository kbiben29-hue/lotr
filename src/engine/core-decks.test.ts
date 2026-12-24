// The Core Set's four decks.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { attackTotal, attackable, cantPlay, cantUse, cardAbilities, heroes, nameOf, newGame, payers, questTotals, runJobs, stat, tryApply } from './engine'
import type { Game, Inst, Job } from './types'

const core = (name: string, type?: string) => Object.values(CARDS).find((c) => c.name === name && c.pack === 'Core Set' && c.back === 'player' && (!type || c.type === type))!.id
const foe = (name: string) => DECKS['Q0B.17'].cards.map(([x]) => x).find((x) => card(x).name === name)!
/** An encounter card of the Core Set. */
const mob = (name: string) => Object.values(CARDS).find((c) => c.name === name && c.pack === 'Core Set' && c.back !== 'player')!.id
const move = (g: Game, it: Parameters<typeof tryApply>[1]) => {
	const r = tryApply(g, it)
	assert.equal(r.err, null)
	return r.g
}
function put(g: Game, cid: string, zone: Inst['zone'], more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id: cid, side: 'A', zone, ctl: null, owner: null, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: card(cid).back !== 'player', ...more }
	return uid
}
const job = (more: Partial<Job>): Job => ({ title: 'x', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, ...more })
/** The planning phase with empty hands, 9 resources on every hero and nothing in the staging area. */
function table(...decks: string[]): Game {
	let g = newGame({ seed: 3, scenario: Object.keys(DECKS).find((k) => DECKS[k].label === 'Passage Through Mirkwood')!, mode: 'normal', players: decks.map((d, k) => ({ name: `P${k + 1}`, deck: starterDeck(d) })) })
	for (let k = 0; k < 60 && g.phase !== 'planning'; k++) g = move(g, botMove(g)!)
	assert.equal(g.phase, 'planning')
	for (const i of Object.values(g.inst)) if (i.enc && i.zone !== 'quest') delete g.inst[i.uid]
	for (const p of g.players) p.hand = []
	for (const i of Object.values(g.inst)) if (/Hero/.test(card(i.id).type)) i.res = 9
	return g
}
const have = (g: Game, name: string) => Object.values(g.inst).find((i) => nameOf(g, i.uid) === name)!
const hand = (g: Game, p = 0) => g.players[p].hand.map((x) => card(x).name)
const use = (g: Game, name: string) => move(g, { t: 'ability', player: have(g, name).ctl!, uid: have(g, name).uid, line: cardAbilities(g, have(g, name).uid)[0].line })
const playCard = (g: Game, name: string, p = 0) => {
	g.players[p].hand.unshift(core(name))
	return move(g, { t: 'play', player: p, hand: 0 })
}

test('Glóin: a resource for each point of damage', () => {
	let g = table('coreLeadership')
	const u = have(g, 'Glóin').uid
	g.jobs = [job({ steps: [{ s: 'damage', to: { r: 'named', name: 'Glóin' }, n: 3 }] })]
	runJobs(g)
	g = move(g, { t: 'answer', yes: true })
	assert.equal(g.inst[u].res, 12)
})

test('Brok Ironfist is offered from your hand when a Dwarf hero leaves play', () => {
	let g = table('coreLeadership')
	g.players[0].hand = [core('Brok Ironfist')]
	g.jobs = [job({ steps: [{ s: 'damage', to: { r: 'named', name: 'Glóin' }, n: 9 }] })]
	runJobs(g)
	for (let k = 0; k < 3 && g.queue[0]?.kind === 'ask'; k++) g = move(g, { t: 'answer', yes: false })
	const h = g.queue[0]
	assert.ok(h?.kind === 'offer' && card(h.cards[0]).name === 'Brok Ironfist', JSON.stringify(h))
	g = move(g, { t: 'offer', id: h.cards[0] })
	assert.equal(have(g, 'Brok Ironfist').ctl, 0)
	assert.deepEqual(hand(g), [])
	// another hero is no reason
	g = table('coreLeadership')
	g.players[0].hand = [core('Brok Ironfist')]
	g.jobs = [job({ steps: [{ s: 'damage', to: { r: 'named', name: 'Théodred' }, n: 9 }] })]
	runJobs(g)
	assert.ok(!g.queue.some((q) => q.kind === 'offer'))
})

test('Gandalf: one of three, and Sneak Attack takes him back at the end of the phase', () => {
	let g = table('coreLeadership')
	g.players[0].hand = [core('Gandalf')]
	g = playCard(g, 'Sneak Attack')
	assert.equal(g.queue[0].kind, 'search')
	g = move(g, { t: 'search', picks: [0] })
	g = move(g, { t: 'answer', yes: true })
	const q = g.queue[0]
	assert.ok(q.kind === 'ask' && q.options?.length === 3)
	const t = g.players[0].threat
	g = move(g, { t: 'answer', yes: true, pick: 2 })
	assert.equal(g.players[0].threat, t - 5)
	assert.equal(have(g, 'Gandalf').zone, 'play')
	g = move(g, { t: 'pass' })
	assert.ok(!have(g, 'Gandalf'))
	assert.deepEqual(hand(g), ['Gandalf'])
})

test('Son of Arnor: an enemy in the staging area or engaged with somebody else', () => {
	let g = table('coreLeadership', 'coreLore')
	const mine = put(g, foe('Uruk Soldier'), 'engaged', { ctl: 0 })
	const far = put(g, foe('Snaga Archer'), 'staging')
	const his = put(g, foe('Orc of Mordor'), 'engaged', { ctl: 1 })
	g = playCard(g, 'Son of Arnor')
	g = move(g, { t: 'answer', yes: true })
	const q = g.queue[0]
	assert.ok(q.kind === 'choose')
	assert.deepEqual(q.options.slice().sort(), [far, his].sort())
	assert.ok(!q.options.includes(mine))
	g = move(g, { t: 'choose', uids: [his] })
	assert.equal(g.inst[his].ctl, 0)
})

test('Valiant Sacrifice: the ally\'s controller draws, whoever plays it', () => {
	let g = table('coreLeadership', 'coreLore')
	const a = put(g, core('Gléowine'), 'play', { ctl: 1, owner: 1 })
	g.players[0].hand = [core('Valiant Sacrifice')]
	g.jobs = [job({ steps: [{ s: 'damage', to: { r: 'named', name: 'Gléowine' }, n: 5 }] })]
	runJobs(g)
	const h = g.queue[0]
	assert.ok(h?.kind === 'offer' && h.player === 0)
	g = move(g, { t: 'offer', id: h.cards[0] })
	assert.ok(!g.inst[a])
	assert.deepEqual([g.players[0].hand.length, g.players[1].hand.length], [0, 2])
})

test('For Gondor!, Grim Resolve, Ever Vigilant', () => {
	let g = table('coreLeadership', 'coreLore')
	const guard = put(g, core('Guard of the Citadel'), 'play', { ctl: 0, owner: 0, exhausted: true })
	const glo = have(g, 'Glorfindel').uid
	const [d1, d2, a1] = [stat(g, guard, 'def'), stat(g, glo, 'def'), stat(g, glo, 'atk')]
	g = playCard(g, 'For Gondor!')
	assert.deepEqual([stat(g, guard, 'def'), stat(g, glo, 'def'), stat(g, glo, 'atk')], [d1 + 1, d2, a1 + 1])
	const v = playCard(structuredClone(g), 'Ever Vigilant')
	assert.equal(v.inst[guard].exhausted, false)
	for (const i of Object.values(g.inst)) if (i.zone === 'play') i.exhausted = true
	g = playCard(g, 'Grim Resolve')
	assert.ok(Object.values(g.inst).filter((i) => i.zone === 'play').every((i) => !i.exhausted))
})

test('Faramir: every character of the chosen player', () => {
	let g = table('coreLeadership', 'coreLore')
	put(g, core('Faramir'), 'play', { ctl: 0, owner: 0 })
	const w = (x: Game, p: number) => heroes(x, p).map((h) => stat(x, h.uid, 'will'))
	const was = [w(g, 0), w(g, 1)]
	g = use(g, 'Faramir')
	g = move(g, { t: 'choosePlayer', player: 1 })
	assert.deepEqual([w(g, 0), w(g, 1)], [was[0], was[1].map((x) => x + 1)])
})

test('Théodred gives the resource to the chosen hero; Celebrían\'s Stone gives Spirit only to Aragorn', () => {
	let g = table('coreLeadership')
	const [a, t] = [have(g, 'Aragorn'), have(g, 'Théodred')]
	a.committed = t.committed = true
	g.jobs = [job({ srcId: t.id, src: t.uid, steps: [{ s: 'pick', to: { r: 'choose', f: { type: 'hero', committed: true }, n: 1 } }, { s: 'resource', to: { r: 'that' }, n: 1 }] })]
	runJobs(g)
	g = move(g, { t: 'choose', uids: [a.uid] })
	assert.equal(g.inst[a.uid].res, 10)
	const spirit = core('A Test of Will')
	const s = put(g, core('Celebrían\'s Stone'), 'attached', { ctl: 0, owner: 0, attachedTo: t.uid })
	assert.deepEqual(payers(g, 0, spirit), [])
	g.inst[s].attachedTo = a.uid
	assert.deepEqual(payers(g, 0, spirit), [a.uid])
})

test('Denethor may put the card on the bottom; Beravor once per round', () => {
	let g = table('coreLore')
	const top = foe('Uruk Soldier')
	g.encounter.unshift(top)
	g = use(g, 'Denethor')
	assert.ok(g.queue[0].kind === 'peek' && g.queue[0].mayBottom)
	g = move(g, { t: 'peek', bottom: true })
	assert.equal(g.encounter[g.encounter.length - 1], top)
	g = use(g, 'Beravor')
	assert.equal(g.players[0].hand.length, 2)
	have(g, 'Beravor').exhausted = false
	assert.match(cantUse(g, 0, have(g, 'Beravor').uid, cardAbilities(g, have(g, 'Beravor').uid)[0].line) ?? '', /Already used this round/)
})

test('Daughter of the Nimrodel, Erebor Hammersmith', () => {
	let g = table('coreLore', 'coreLeadership')
	put(g, core('Daughter of the Nimrodel'), 'play', { ctl: 0, owner: 0 })
	const h = have(g, 'Beravor')
	h.damage = 3
	g = use(g, 'Daughter of the Nimrodel')
	g = move(g, { t: 'choose', uids: [h.uid] })
	assert.equal(g.inst[h.uid].damage, 1)
	g.players[1].discard = [core('Celebrían\'s Stone'), core('Steward of Gondor'), core('Gandalf')]
	g = playCard(g, 'Erebor Hammersmith')
	g = move(g, { t: 'answer', yes: true })
	assert.deepEqual(hand(g, 1), ['Steward of Gondor'])
})

test('Radagast\'s Cunning, Secret Paths: no [threat] this phase', () => {
	let g = table('coreLore')
	put(g, foe('Uruk Soldier'), 'staging')
	put(g, foe('Waste of Dagorlad'), 'staging')
	g.phase = 'quest'
	assert.equal(questTotals(g).threat, 6)
	g = playCard(g, 'Radagast\'s Cunning')
	assert.equal(questTotals(g).threat, 3)
	g = playCard(g, 'Secret Paths')
	assert.equal(questTotals(g).threat, 0)
})

test('Gandalf\'s Search: X is paid, 1 card to hand, the rest in any order', () => {
	let g = table('coreLore')
	const names = ['Gléowine', 'Forest Snare', 'Self Preservation', 'Lórien\'s Wealth']
	g.players[0].deck = names.map((x) => core(x))
	const res = () => heroes(g, 0).reduce((t, h) => t + h.res, 0)
	const was = res()
	g = playCard(g, 'Gandalf\'s Search')
	g = move(g, { t: 'answer', yes: true, pick: 3 })
	assert.equal(res(), was - 3)
	assert.ok(g.queue[0].kind === 'search' && g.queue[0].cards.length === 3)
	g = move(g, { t: 'search', picks: [1] })
	assert.deepEqual(hand(g), ['Forest Snare'])
	g = move(g, { t: 'search', picks: [1] })
	assert.equal(g.queue.length, 0)
	assert.deepEqual(g.players[0].deck.map((x) => card(x).name), ['Self Preservation', 'Gléowine', 'Lórien\'s Wealth'])
})

test('Protector of Lórien: 3 times per phase', () => {
	let g = table('coreLore')
	const h = have(g, 'Beravor').uid
	const u = put(g, core('Protector of Lórien'), 'attached', { ctl: 0, owner: 0, attachedTo: h })
	g.players[0].hand = Array(5).fill(core('Gandalf'))
	const line = cardAbilities(g, u)[0].line
	const will = stat(g, h, 'will')
	for (let k = 0; k < 3; k++) {
		assert.equal(cantUse(g, 0, u, line), null)
		g = move(g, { t: 'ability', player: 0, uid: u, line })
		g = move(g, { t: 'search', picks: [0] })
		g = move(g, { t: 'answer', yes: true, pick: 1 })
	}
	assert.equal(stat(g, h, 'will'), will + 3)
	assert.match(cantUse(g, 0, u, line) ?? '', /Already used/)
})

test('Dark Knowledge: -1 [willpower] once, and a look at a shadow card just dealt', () => {
	let g = table('coreLore')
	const h = have(g, 'Beravor').uid
	const will = stat(g, h, 'will')
	const dk = put(g, core('Dark Knowledge'), 'attached', { ctl: 0, owner: 0, attachedTo: h })
	assert.equal(stat(g, h, 'will'), will - 1)
	put(g, foe('Uruk Soldier'), 'engaged', { ctl: 0 })
	const top = g.encounter[0]
	g.phase = 'combat'
	g.jobs = [job({ sys: { k: 'combat' } })]
	runJobs(g)
	assert.equal(g.queue[0].kind, 'ask')
	g = move(g, { t: 'answer', yes: true })
	const q = g.queue[0]
	assert.ok(q.kind === 'peek' && q.cards[0] === top && !q.mayBottom && /Uruk Soldier/.test(q.what ?? ''), JSON.stringify([q, top]))
	assert.ok(g.inst[dk].exhausted)
})

// ── Spirit ──
const line = (g: Game, name: string) => cardAbilities(g, have(g, name).uid)[0].line
/** On to the combat phase with these enemies engaged with a player (no shadow cards that do anything). */
function combat(g: Game): Game {
	g.phase = 'combat'
	g.encounter = Array(20).fill(mob('Forest Spider'))
	g.jobs = [job({ sys: { k: 'combat' } })]
	runJobs(g)
	return g
}
/** The top of the encounter deck is revealed while questing. */
function turnUp(g: Game, ...names: string[]): Game {
	g.phase = 'staging'
	g.encounter.unshift(...names.map(mob))
	g.jobs = [job({ sys: { k: 'reveal', player: 0 } })]
	runJobs(g)
	return g
}

test('Éowyn: each player once per round, with a card of his own', () => {
	let g = table('coreSpirit', 'coreLore')
	const e = have(g, 'Éowyn').uid
	const l = line(g, 'Éowyn')
	const will = stat(g, e, 'will')
	g.players[1].hand = [core('Gandalf'), core('Gandalf')]
	assert.match(cantUse(g, 0, e, l) ?? '', /can’t pay/)
	g = move(g, { t: 'ability', player: 1, uid: e, line: l })
	assert.ok(g.queue[0].kind === 'search' && g.queue[0].player === 1)
	g = move(g, { t: 'search', picks: [0] })
	assert.equal(stat(g, e, 'will'), will + 1)
	assert.equal(g.players[1].hand.length, 1)
	assert.match(cantUse(g, 1, e, l) ?? '', /Already used this round/)
	g.players[0].hand = [core('Gandalf'), core('Gandalf')]
	assert.equal(cantUse(g, 0, e, l), null)
	g = move(g, { t: 'ability', player: 0, uid: e, line: l })
	g = move(g, { t: 'search', picks: [0] })
	assert.equal(stat(g, e, 'will'), will + 2)
})

test('Dúnhere attacks an enemy in the staging area alone, with +1 [attack]', () => {
	let g = table('coreSpirit')
	const d = have(g, 'Dunhere').uid
	const e = have(g, 'Éowyn').uid
	const u = put(g, mob('Hummerhorns'), 'staging')
	g = combat(g)
	const q = g.queue[0]
	assert.ok(q.kind === 'attack' && q.options.includes(u))
	assert.match(tryApply(g, { t: 'attack', enemy: u, attackers: [d, e] }).err ?? '', /alone/)
	assert.match(tryApply(g, { t: 'attack', enemy: u, attackers: [e] }).err ?? '', /staging area/)
	assert.equal(attackTotal(g, [d], u), stat(g, d, 'atk') + 1)
	const left = stat(g, u, 'hp')
	g = move(g, { t: 'attack', enemy: u, attackers: [d] })
	assert.equal(g.inst[u]?.damage ?? left, Math.min(left, 3 - stat(structuredClone(g), u, 'def')))
	// exhausted: nobody can reach the staging area any more
	const v = table('coreSpirit')
	put(v, mob('Hummerhorns'), 'staging')
	have(v, 'Dunhere').exhausted = true
	assert.deepEqual(attackable(v, 0), [])
})

test('Wandering Took goes to another player, with 3 threat', () => {
	let g = table('coreSpirit', 'coreLore')
	const w = put(g, core('Wandering Took'), 'play', { ctl: 0, owner: 0 })
	const t = g.players.map((p) => p.threat)
	g = use(g, 'Wandering Took')
	assert.equal(g.inst[w].ctl, 1)
	assert.deepEqual(g.players.map((p) => p.threat), [t[0] - 3, t[1] + 3])
	assert.match(cantUse(g, 1, w, line(g, 'Wandering Took')) ?? '', /Already used/)
	const solo = table('coreSpirit')
	const x = put(solo, core('Wandering Took'), 'play', { ctl: 0, owner: 0 })
	assert.match(cantUse(solo, 0, x, line(solo, 'Wandering Took')) ?? '', /no other player/)
})

test('Eleanor cancels a treachery and the next card takes its place', () => {
	let g = table('coreSpirit')
	const t = Object.values(CARDS).find((c) => c.type === 'Treachery' && c.pack === 'Core Set' && /When Revealed/.test(c.text ?? '') && !/Surge|Doomed/i.test(`${c.kw} ${c.text}`))!
	g.phase = 'staging'
	g.encounter.unshift(t.id, mob('Forest Spider'))
	g.jobs = [job({ sys: { k: 'reveal', player: 0 } })]
	runJobs(g)
	assert.equal(g.queue[0].kind, 'ask')
	g = move(g, { t: 'answer', yes: true })
	assert.ok(have(g, 'Eleanor').exhausted)
	assert.equal(have(g, 'Forest Spider').zone, 'staging')
	assert.equal(g.encDiscard[g.encDiscard.length - 1], t.id)
	// an enemy's effect is no reason
	g = turnUp(table('coreSpirit'), 'Dol Guldur Orcs')
	assert.ok(!(g.queue[0]?.kind === 'ask' && /Eleanor/.test(g.queue[0].title)))
})

test('The Galadhrim\'s Greeting: 6 for one player or 2 for each', () => {
	const g = table('coreSpirit', 'coreLore')
	const t = g.players.map((p) => p.threat)
	const a = playCard(structuredClone(g), 'The Galadhrim\'s Greeting')
	const one = move(move(a, { t: 'answer', yes: true, pick: 0 }), { t: 'choosePlayer', player: 1 })
	assert.deepEqual(one.players.map((p) => p.threat), [t[0], t[1] - 6])
	const all = move(a, { t: 'answer', yes: true, pick: 1 })
	assert.deepEqual(all.players.map((p) => p.threat), [t[0] - 2, t[1] - 2])
})

test('Will of the West: the discard pile goes into the deck, the event out of the game', () => {
	let g = table('coreSpirit')
	g.players[0].discard = [core('Gandalf'), core('Dwarven Tomb')]
	const k = g.players[0].deck.length
	const west = g.players[0].deck.filter((x) => x === core('Will of the West')).length
	g = playCard(g, 'Will of the West')
	assert.equal(g.players[0].deck.length, k + 2)
	assert.deepEqual(g.players[0].discard, [])
	assert.equal(g.players[0].deck.filter((x) => x === core('Will of the West')).length, west)
})

test('Stand and Fight: X is what an ally in any discard pile costs', () => {
	let g = table('coreSpirit', 'coreLore')
	g.players[0].hand = [core('Stand and Fight')]
	assert.match(cantPlay(g, 0, 0) ?? '', /No ally/)
	g.players[0].hand = []
	g.players[0].discard = [core('Wandering Took'), core('Gandalf')]
	g.players[1].discard = [core('Gléowine')]
	const res = () => heroes(g, 0).reduce((t, h) => t + h.res, 0)
	const was = res()
	g = playCard(g, 'Stand and Fight')
	assert.ok(g.queue[0].kind === 'ask')
	assert.deepEqual(g.queue[0].options, ['X = 2', 'X = 5'])
	g = move(g, { t: 'answer', yes: true, pick: 0 })
	assert.equal(res(), was - 2)
	const q = g.queue[0]
	assert.ok(q.kind === 'search' && q.cards.length === 2)
	g = move(g, { t: 'search', picks: [q.cards.indexOf(core('Gléowine'))] })
	assert.deepEqual([have(g, 'Gléowine').ctl, have(g, 'Gléowine').owner], [0, 1])
	assert.deepEqual(g.players[1].discard, [])
})

test('Dwarven Tomb: a Spirit card, not the event itself', () => {
	let g = table('coreSpirit')
	g.players[0].discard = [core('Gandalf')]
	g.players[0].hand = [core('Dwarven Tomb')]
	assert.match(cantPlay(g, 0, 0) ?? '', /No such card/)
	g.players[0].hand = []
	g.players[0].discard = [core('Gandalf'), core('A Test of Will')]
	g = playCard(g, 'Dwarven Tomb')
	const q = g.queue[0]
	assert.ok(q.kind === 'search')
	assert.deepEqual(q.cards, [core('A Test of Will')])
	g = move(g, { t: 'search', picks: [0] })
	assert.deepEqual(hand(g), ['A Test of Will'])
	assert.deepEqual(g.players[0].discard, [core('Gandalf'), core('Dwarven Tomb')])
})

test('Fortune or Fate: a hero comes back to its owner', () => {
	let g = table('coreSpirit', 'coreLore')
	const b = have(g, 'Beravor')
	const id = b.id
	delete g.inst[b.uid]
	g.players[1].discard = [id]
	g = playCard(g, 'Fortune or Fate')
	g = move(g, { t: 'search', picks: [0] })
	assert.deepEqual([have(g, 'Beravor').ctl, have(g, 'Beravor').zone, have(g, 'Beravor').damage], [1, 'play', 0])
	assert.equal(heroes(g, 1).length, 3)
})

// ── Tactics ──
test('Thalin: 1 damage to each enemy as it is revealed, while he quests', () => {
	let g = table('coreTactics')
	g = turnUp(g, 'Forest Spider')
	assert.equal(have(g, 'Forest Spider').damage, 0)
	g = table('coreTactics')
	have(g, 'Thalin').committed = true
	g = turnUp(g, 'Forest Spider')
	assert.equal(have(g, 'Forest Spider').damage, 1)
	// Eastern Crows are gone before they do anything, but they still surge
	g = table('coreTactics')
	have(g, 'Thalin').committed = true
	g.phase = 'staging'
	g.encounter.unshift(mob('Eastern Crows'), mob('Forest Spider'))
	g.jobs = [job({ sys: { k: 'reveal', player: 0 } })]
	runJobs(g)
	assert.ok(!have(g, 'Eastern Crows'))
	assert.equal(have(g, 'Forest Spider').damage, 1)
})

test('Beorn: +5 [attack], and back into the deck at the end of the phase', () => {
	let g = table('coreTactics')
	const b = put(g, core('Beorn', 'Ally'), 'play', { ctl: 0, owner: 0 })
	const [atk, k, enc] = [stat(g, b, 'atk'), g.players[0].deck.length, g.encounter.length]
	g = use(g, 'Beorn')
	assert.equal(stat(g, b, 'atk'), atk + 5)
	g = move(g, { t: 'pass' })
	assert.ok(!g.inst[b])
	assert.equal(g.players[0].deck.length, k + 1)
	assert.ok(g.players[0].deck.includes(core('Beorn', 'Ally')))
	assert.equal(g.encounter.length, enc)
})

test('Quick Strike: an attack in any phase', () => {
	let g = table('coreTactics')
	g.players[0].hand = [core('Quick Strike')]
	assert.match(cantPlay(g, 0, 0) ?? '', /no.* enemy|has an enemy/i)
	g.players[0].hand = []
	const u = put(g, mob('Forest Spider'), 'engaged', { ctl: 0 })
	put(g, mob('Hummerhorns'), 'staging')
	g = playCard(g, 'Quick Strike')
	const t = have(g, 'Gimli').uid
	assert.ok(g.queue[0].kind === 'choose' && g.queue[0].options.includes(t))
	const hit = Math.max(0, attackTotal(g, [t], u) - stat(g, u, 'def'))
	g = move(g, { t: 'choose', uids: [t] })
	assert.ok(g.inst[t].exhausted)
	assert.ok(hit > 0)
	assert.equal(g.inst[u].damage, hit)
	assert.ok(attackable(g, 0).includes(u))
})

test('Feint stops one enemy, Thicket of Spears all of them, for this phase', () => {
	let g = table('coreTactics')
	const a = put(g, mob('Forest Spider'), 'engaged', { ctl: 0 })
	const b = put(g, mob('Ungoliant\'s Spawn'), 'engaged', { ctl: 0 })
	g.phase = 'combat'
	g = playCard(g, 'Feint')
	g = move(g, { t: 'choose', uids: [b] })
	g = combat(g)
	assert.ok(g.queue[0].kind === 'defend' && g.queue[0].enemy === a)
	g = move(g, { t: 'defend', uid: have(g, 'Gimli').uid })
	assert.ok(!g.queue.some((q) => q.kind === 'defend'))

	g = table('coreTactics', 'coreLore')
	put(g, mob('Forest Spider'), 'engaged', { ctl: 0 })
	const his = put(g, mob('Forest Spider'), 'engaged', { ctl: 1 })
	g.phase = 'combat'
	const pools = heroes(g, 0).map((h) => h.res)
	g = playCard(g, 'Thicket of Spears')
	assert.deepEqual(heroes(g, 0).map((h) => h.res), pools.map((x) => x - 1))
	g = move(g, { t: 'choosePlayer', player: 0 })
	g = combat(g)
	assert.ok(g.queue[0].kind === 'defend' && g.queue[0].enemy === his)
})

test('Stand Together: the defense adds up and one of them takes the damage', () => {
	let g = table('coreTactics')
	const [x, y, z] = heroes(g, 0).map((h) => h.uid)
	const u = put(g, mob('Ungoliant\'s Spawn'), 'engaged', { ctl: 0 })
	const plainly = combat(structuredClone(g))
	assert.match(tryApply(plainly, { t: 'defend', uid: x, more: [y] }).err ?? '', /Only one/)
	g.phase = 'combat'
	g = playCard(g, 'Stand Together')
	g = combat(g)
	assert.ok(g.queue[0].kind === 'defend' && g.queue[0].many)
	g.inst[u].shadows = []
	g.inst[u].mods.push({ stat: 'atk', n: 5, until: 'round' })
	const dmg = stat(g, u, 'atk') - stat(g, x, 'def') - stat(g, y, 'def')
	assert.ok(dmg > 0)
	g = move(g, { t: 'defend', uid: x, more: [y] })
	assert.deepEqual([x, y, z].map((h) => g.inst[h].exhausted), [true, true, false])
	const q = g.queue[0]
	assert.ok(q.kind === 'undefended' && q.among && q.dmg === dmg)
	assert.deepEqual(q.options, [x, y])
	g = move(g, { t: 'undefended', uid: y })
	assert.equal(g.inst[x].damage, 0)
	assert.equal(g.inst[y]?.damage ?? dmg, dmg)
})

test('Blade of Gondolin: +1 [attack] against an Orc only', () => {
	const g = table('coreTactics')
	const h = have(g, 'Gimli').uid
	const orc = put(g, mob('Dol Guldur Orcs'), 'engaged', { ctl: 0 })
	const spider = put(g, mob('Forest Spider'), 'engaged', { ctl: 0 })
	const atk = stat(g, h, 'atk')
	put(g, core('Blade of Gondolin'), 'attached', { ctl: 0, owner: 0, attachedTo: h })
	assert.deepEqual([stat(g, h, 'atk'), attackTotal(g, [h], orc), attackTotal(g, [h], spider)], [atk, atk + 1, atk])
})

test('Goblin Follower follows once, not for ever', () => {
	let g = table('coreTactics')
	const id = Object.values(CARDS).find((c) => c.name === 'Goblin Follower' && /After an enemy engages a player/.test(c.text ?? ''))!.id
	const f = put(g, id, 'staging')
	const u = put(g, mob('Forest Spider'), 'staging')
	g.phase = 'encounter'
	g.jobs = [job({ that: [u], steps: [{ s: 'engage', to: { r: 'that' }, who: 'you' }] })]
	runJobs(g)
	assert.equal(g.inst[f].ctl, 0)
	assert.equal(g.jobs.length, 0)
})
