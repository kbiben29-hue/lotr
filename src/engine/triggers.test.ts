import { test } from 'node:test'
import assert from 'node:assert/strict'
import { card, CARDS, starterDeck } from '../data/data'
import { botMove } from './bot'
import { heroes, newGame, tryApply } from './engine'
import { readCost } from './costs'
import { abilities } from './text'
import { triggersOf } from './triggers'
import type { Game, Intent } from './types'

const find = (name: string, type: string, pack?: string) => {
	const c = Object.values(CARDS).find((c) => c.name === name && c.type === type && (!pack || c.pack === pack))
	assert.ok(c, name)
	return c.id
}
const ok = (g: Game, it: Intent) => {
	const r = tryApply(g, it)
	assert.equal(r.err, null)
	return r.g
}
/** A core game, planning phase of round 1. */
function table(deck = 'coreSpirit'): Game {
	let g = newGame({ seed: 5, scenario: 'Q01.1', mode: 'normal', players: [{ name: 'A', deck: starterDeck(deck) }] })
	while (g.phase !== 'planning' || g.queue.length) g = ok(g, botMove(g)!)
	return g
}
/** Plays on with the bot until `stop`. */
function until(g: Game, stop: (g: Game) => boolean, max = 400): Game {
	for (let k = 0; k < max && !g.ended; k++) {
		if (stop(g)) return g
		g = ok(g, botMove(g)!)
	}
	assert.ok(stop(g), 'never got there')
	return g
}
const put = (g: Game, id: string, zone: 'play' | 'staging', ctl: number | null = null) => {
	const uid = g.next++
	g.inst[uid] = { uid, id, side: 'A', zone, ctl, owner: ctl, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: ctl == null }
	return uid
}

test('trigger wordings', () => {
	const k = (timing: string, name = 'Bill') => triggersOf({ timing, body: '', kind: 'forced' }, name)?.map((t) => t.k).join()
	assert.equal(k('At the end of the quest phase'), 'time')
	assert.equal(k('After Bill commits to a quest'), 'commit')
	assert.equal(k('After an enemy engages you'), 'engaged')
	assert.equal(k('After a Silvan ally you control leaves play'), 'leaves')
	assert.equal(k('After Bill enters or leaves play'), 'enter,leaves')
	assert.equal(k('When Bill attacks and destroys a character'), 'destroyed')
	assert.equal(k('After the last time counter is removed from this stage'), 'timeUp')
	assert.equal(k('After the moon rises over Bree'), undefined)
	assert.deepEqual(triggersOf({ timing: 'When Uglúk attacks', body: '', kind: 'forced' }, 'Ugluk')![0].after, false)
})

test('“At the end of the round, discard Gandalf” happens by itself', () => {
	let g = table()
	const u = put(g, find('Gandalf', 'Ally', 'Core Set'), 'play', 0)
	g = until(g, (x) => x.round === 2 && x.phase === 'planning')
	assert.ok(!g.inst[u])
	assert.ok(g.players[0].discard.some((id) => card(id).name === 'Gandalf'))
})

test('A Test of Will is offered from hand and cancels a “When Revealed” effect', () => {
	for (const use of [true, false]) {
		let g = table()
		const tow = find('A Test of Will', 'Event', 'Core Set')
		g.players[0].hand = [tow]
		for (const h of heroes(g, 0)) h.res = 3
		const t = find("The Necromancer's Reach", 'Treachery') // each exhausted character takes 1 damage
		for (const h of heroes(g, 0)) h.exhausted = true
		g.encounter.unshift(t)
		g = ok(g, { t: 'manual', op: { op: 'reveal', n: 1 } })
		const q = g.queue[0]
		assert.equal(q.kind, 'offer')
		assert.deepEqual(q.kind === 'offer' && q.cards, [tow])
		g = ok(g, { t: 'offer', id: use ? tow : null })
		assert.equal(heroes(g, 0).reduce((s, h) => s + h.damage, 0), use ? 0 : 3)
		assert.equal(g.players[0].hand.length, use ? 0 : 1)
	}
})

test('time counters run out, and a side quest can be worked on and completed', () => {
	let g = table()
	const sq = Object.values(CARDS).find((c) => c.type === 'Side Quest' && c.back === 'encounter' && c.qp === 4 && !/cannot|unless/i.test(c.text ?? ''))!
	const u = put(g, sq.id, 'staging')
	g.active = null
	g = until(g, (x) => x.queue[0]?.kind === 'choose' && x.queue[0].title === 'Current quest')
	g = ok(g, { t: 'choose', uids: [u] })
	assert.equal(g.current, u)
	assert.equal(g.queue[0].kind, 'commit')
	for (const h of heroes(g, 0)) h.mods.push({ stat: 'will', n: 20, until: 'round' })
	g = until(g, (x) => x.round === 2)
	assert.ok(!g.inst[u], 'completed')
	assert.ok(g.victory.includes(sq.id))

	g = table()
	const timed = Object.values(CARDS).find((c) => c.type === 'Location' && c.back === 'encounter' && /Time 2/.test(`${c.kw} ${c.text}`))!
	const v = put(g, timed.id, 'staging')
	g.inst[v].res = 2
	g = until(g, (x) => x.round === 2 && x.phase === 'planning')
	assert.ok(!g.inst[v] || g.inst[v].res === 1)
})

test('costs: read, checked and paid', () => {
	const j = (t: string, name = 'Bob') => JSON.stringify(readCost(t, name))
	assert.equal(j('Exhaust Bob and raise your threat by 1'), JSON.stringify([{ s: 'exhaust', to: { r: 'self' } }, { s: 'threat', who: 'you', n: 1 }]))
	assert.match(j('Exhaust a Ranger or Scout character'), /"trait":"Ranger\|Scout","ctl":"you"/)
	assert.equal(readCost('Sing a song', 'Bob'), null)
	// Éowyn: discard 1 card from your hand → +1 willpower, once per round
	let g = table()
	const e = heroes(g, 0).find((h) => card(h.id).name === 'Éowyn')!
	const line = abilities(card(e.id).text).findIndex((a) => a.kind === 'action')
	const hand = g.players[0].hand.length
	g = ok(g, { t: 'ability', player: 0, uid: e.uid, line })
	assert.equal(g.queue[0].kind, 'search')
	g = ok(g, { t: 'search', picks: [0] })
	assert.equal(g.players[0].hand.length, hand - 1)
	assert.equal(g.players[0].discard.length >= 1, true)
	g = table()
	g.players[0].hand = []
	assert.match(tryApply(g, { t: 'ability', player: 0, uid: e.uid, line }).err!, /can’t pay/)
})
