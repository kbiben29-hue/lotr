// The Core Set's Leadership and Lore decks.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { cantPlay, cantUse, cardAbilities, heroes, nameOf, newGame, payers, questTotals, runJobs, stat, tryApply } from './engine'
import type { Game, Inst, Job } from './types'

const core = (name: string, type?: string) => Object.values(CARDS).find((c) => c.name === name && c.pack === 'Core Set' && c.back === 'player' && (!type || c.type === type))!.id
const foe = (name: string) => DECKS['Q0B.17'].cards.map(([x]) => x).find((x) => card(x).name === name)!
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
	void cantPlay
})
