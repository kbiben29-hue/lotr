// Tactics allies A-K: Bofur, Farmer Maggot, Beechbone, Azain, Beorning Guardian, Eagle Emissary, Dúnedain Hunter, Gwaihir, Giant Bear.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, starterDeck } from '../data/data'
import { botMove } from './bot'
import { parseEffect } from './dsl'
import { abilities } from './text'
import { newGame, runJobs, tryApply } from './engine'
import type { Game, Inst, Job } from './types'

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
