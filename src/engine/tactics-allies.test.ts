// Tactics allies A-K: Bofur, Farmer Maggot, Beechbone, Azain, Beorning Guardian, Eagle Emissary, Dúnedain Hunter, Gwaihir, Giant Bear, Elfhelm,
// Knight of Minas Tirith, Eagles of the Misty Mountains, Honour Guard, Beorning Skin-changer.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, starterDeck } from '../data/data'
import { botMove } from './bot'
import { parseEffect } from './dsl'
import { abilities } from './text'
import { cantHandAct, newGame, runJobs, stat, tryApply } from './engine'
import { abilitiesOf } from './rules'
import type { Game, Inst, Job } from './types'

/** Runs one `ally` step. */
function act2(g: Game, uid: number, what: 'knight' | 'nest' | 'honour' | 'skin', more: Partial<Job> = {}) {
	g.jobs.unshift({ title: what, steps: [{ s: 'ally', do: what }], i: 0, src: uid, srcId: g.inst[uid].id, player: 0, that: [], picks: {}, ...more })
	runJobs(g)
}

test('every effect is read', () => {
	for (const name of ['Bofur', 'Farmer Maggot', 'Beechbone', 'Azain Silverbeard', 'Beorning Guardian', 'Eagle Emissary', 'Dúnedain Hunter', 'Gwaihir', 'Giant Bear']) {
		const all = Object.values(CARDS).filter((c) => c.name === name && c.type === 'Ally')
		assert.ok(all.length, name)
		for (const c of all)
			for (const a of abilities(c.text)) {
				if (a.kind === 'passive' || /from your hand/i.test(a.body)) continue
				const steps = parseEffect(a.body, { name, x: false, players: 1, player: true })
				assert.ok(steps.length && !steps.some((s) => s.s === 'manual'), `${name}: ${a.body}`)
			}
	}
})

function start(): Game {
	let g = newGame({ seed: 7, scenario: 'Q01.1', mode: 'normal', players: [{ name: 'P1', deck: starterDeck('coreLeadership') }] })
	while (g.queue[0]?.kind === 'mulligan' || g.phase === 'setup') {
		const r = tryApply(g, botMove(g)!)
		assert.equal(r.err, null)
		g = r.g
	}
	return g
}
const find = (name: string, type: string) => Object.values(CARDS).find((c) => c.name === name && c.type === type)!.id
function put(g: Game, cid: string, zone: Inst['zone'] = 'play', more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id: cid, side: 'A', zone, ctl: 0, owner: 0, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: CARDS[cid].back !== 'player', ...more } as Inst
	return uid
}
/** Runs an ally's effect as its job would. */
function act(g: Game, uid: number, more: Partial<Job> = {}) {
	const c = CARDS[g.inst[uid].id]
	const body = abilities(c.text).find((a) => a.kind !== 'passive')!.body
	g.jobs.unshift({ title: c.name, steps: parseEffect(body, { name: c.name, x: false, players: 1, player: true }), i: 0, src: uid, srcId: c.id, player: 0, that: [], picks: {}, ...more })
	runJobs(g)
}

test('Farmer Maggot and Beechbone damage the enemy', () => {
	const g = start()
	g.queue = []
	g.jobs = []
	for (const i of Object.values(g.inst)) if (i.enc && i.zone === 'engaged') i.zone = 'staging'
	const troll = put(g, find('Hill Troll', 'Enemy'), 'engaged', { ctl: 0 })
	g.players[0].threat = 1
	act(g, put(g, find('Farmer Maggot', 'Ally')))
	assert.equal(g.inst[troll].damage, 2)
	act(g, put(g, find('Beechbone', 'Ally'), 'play', { damage: 3 }), { attack: troll })
	assert.equal(g.inst[troll].damage, 5)
})

test('Giant Bear leaves for the deck at the end of the phase', () => {
	const g = start()
	g.queue = []
	g.jobs = []
	const bear = put(g, find('Giant Bear', 'Ally'), 'play', { exhausted: true })
	act(g, bear)
	assert.equal(g.inst[bear].exhausted, false)
	assert.ok(g.delayed?.some((d) => d.job.that.includes(bear)))
})

test('Azain, Beorning Guardian, Eagle Emissary, Dúnedain Hunter and Bofur do their work', () => {
	const g = start()
	g.queue = []
	g.jobs = []
	for (const i of Object.values(g.inst)) if (i.enc && (i.zone === 'engaged' || i.zone === 'staging' || i.zone === 'active')) i.zone = 'discard' as Inst['zone']
	const troll = find('Hill Troll', 'Enemy')
	const foe = put(g, troll, 'staging')
	act(g, put(g, find('Azain Silverbeard', 'Ally')), { gone: { mire: 0, over: 0, threat: 1, id: troll, owner: 0 } })
	assert.equal(g.inst[foe].damage, 2)
	const place = put(g, find('Old Forest Road', 'Location'), 'staging')
	act(g, put(g, find('Beorning Guardian', 'Ally')), { gone: { mire: 0, over: 0, threat: 1, id: troll, owner: 0 } })
	assert.equal(g.inst[place].progress, Number(CARDS[troll].threat))
	for (const i of Object.values(g.inst)) if (!i.enc) i.res = 0
	const bird = put(g, find('Eagle Emissary', 'Ally'))
	act(g, bird)
	assert.ok(!g.inst[bird] || g.inst[bird].zone !== 'play')
	g.encounter = [find('Forest Spider', 'Enemy'), ...g.encounter]
	const hunter = put(g, find('Dúnedain Hunter', 'Ally'))
	act(g, hunter)
	assert.equal(g.queue[0]?.kind, 'search')
	g.queue = []
	g.jobs = []
	g.players[0].deck = [find('Dwarrowdelf Axe', 'Attachment'), ...g.players[0].deck]
	act(g, put(g, find('Bofur', 'Ally')))
	assert.equal(g.queue[0]?.kind, 'search')
})

test('Elfhelm comes in from the hand for a Rohan resource and leaves with the phase', () => {
	const g = start()
	g.queue = []
	g.jobs = []
	const id = find('Elfhelm', 'Ally')
	g.players[0].hand = [id]
	for (const i of Object.values(g.inst)) i.res = 0
	assert.ok(cantHandAct(g, 0, 0))
	const hero = put(g, find('Éowyn', 'Hero'), 'play', { res: 2 })
	const r = tryApply(g, { t: 'handAct', player: 0, hand: 0 })
	assert.equal(r.err, null)
	assert.equal(r.g.inst[hero].res, 1)
	assert.ok(Object.values(r.g.inst).some((i) => i.id === id && i.zone === 'play'))
	assert.ok(r.g.delayed?.length)

	// the hero tapped on the card pays, with no second question
	const other = put(g, find('Éomer', 'Hero'), 'play', { res: 1 })
	const t = tryApply(g, { t: 'handAct', player: 0, hand: 0, pay: other })
	assert.equal(t.g.inst[other].res, 0)
	assert.equal(t.g.inst[hero].res, 2)
	assert.equal(t.g.queue.length, 0)
})

test('Knight of Minas Tirith, Eagles, Honour Guard and Beorning Skin-changer', () => {
	const g = start()
	g.queue = []
	g.jobs = []
	for (const i of Object.values(g.inst)) if (i.enc && (i.zone === 'engaged' || i.zone === 'staging')) i.zone = 'discard' as Inst['zone']
	const knight = put(g, find('Knight of Minas Tirith', 'Ally'))
	assert.equal(abilitiesOf(g, knight).some((a) => a.kind === 'response'), false)
	for (const i of Object.values(g.inst)) if (CARDS[i.id].type === 'Hero') i.id = find('Legolas', 'Hero')
	assert.equal(abilitiesOf(g, knight).some((a) => a.kind === 'response'), true)
	const foe = put(g, find('Hill Troll', 'Enemy'), 'staging')
	act2(g, knight, 'knight')
	assert.equal(g.inst[foe].zone, 'engaged')
	assert.equal(g.inst[knight].exhausted, true)

	g.queue = []
	g.jobs = []
	const eagles = put(g, find('Eagles of the Misty Mountains', 'Ally'))
	const other = find('Winged Guardian', 'Ally')
	g.players[0].discard.push(other)
	const was = stat(g, eagles, 'atk')
	act2(g, eagles, 'nest', { gone: { mire: 0, over: 0, threat: 0, id: other, owner: 0 } })
	assert.equal(stat(g, eagles, 'atk'), was + 1)
	assert.ok(!g.players[0].discard.includes(other))

	const guard = put(g, find('Honour Guard', 'Ally'))
	g.inst[knight].damage = 1
	act2(g, guard, 'honour', { hurt: knight, placed: 1 })
	assert.equal(g.inst[knight].damage, 0)

	const bear = find('Beorn', 'Ally')
	g.players[0].discard.push(bear)
	const skin = put(g, find('Beorning Skin-changer', 'Ally'))
	act2(g, skin, 'skin')
	assert.equal(g.queue[0]?.kind, 'search')
	const r = tryApply(g, { t: 'search', picks: [0] })
	assert.equal(r.err, null)
	assert.ok(Object.values(r.g.inst).some((i) => i.id === bear && i.zone === 'play'))
})

test('Honour Guard is offered when damage is dealt and saves a character', () => {
	const g = start()
	g.queue = []
	g.jobs = []
	const guard = put(g, find('Honour Guard', 'Ally'))
	const hurt = put(g, find('Winged Guardian', 'Ally'), 'play', { damage: 0 })
	g.inst[hurt].damage = Number(CARDS[g.inst[hurt].id].hp) - 1
	g.jobs.unshift({ title: 't', steps: [{ s: 'damage', to: { r: 'that' }, n: 1 }], i: 0, src: null, player: 0, that: [hurt], picks: {} })
	runJobs(g)
	assert.equal(g.queue[0]?.kind, 'ask')
	const r = tryApply(g, botMove(g)!)
	assert.equal(r.err, null)
	assert.equal(r.g.inst[guard].exhausted, true)
	assert.equal(r.g.inst[hurt].damage, Number(CARDS[r.g.inst[hurt].id].hp) - 1)
})
