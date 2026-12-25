// Leadership allies with always-on text: Ingold, Hobbit Archer, Guardian of Esgaroth, Denethor, Forlong, Knight of the White Tower.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { readCost } from './costs'
import { parseEffect } from './dsl'
import { forbidden } from './rules'
import { abilities } from './text'
import { canAfford, newGame, runJobs, stat, tryApply } from './engine'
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
