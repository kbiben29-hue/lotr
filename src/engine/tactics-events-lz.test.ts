// Trained for War, Revealed in Wrath, Unseen Strike, The Wizard's Voice, Tireless Hunters, Skyward Volley.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, starterDeck } from '../data/data'
import { botMove } from './bot'
import { attackTotal, cantPlay, newGame, questStat, runJobs, stat, tryApply } from './engine'
import { isBlank } from './rules'
import type { Game, Inst } from './types'

const find = (name: string, type: string, sphere?: string) => Object.values(CARDS).find((c) => c.name.replace('’', "'") === name && c.type === type && !/^ALeP/.test(c.pack) && (!sphere || c.sphere === sphere))!.id
function start(): Game {
	let g = newGame({ seed: 7, scenario: 'Q01.1', mode: 'normal', players: [{ name: 'P1', deck: starterDeck('coreLeadership') }] })
	while (g.queue[0]?.kind === 'mulligan' || g.phase === 'setup') g = tryApply(g, botMove(g)!).g
	g.queue = []
	g.jobs = []
	for (const i of Object.values(g.inst)) if (i.zone === 'play' || (i.enc && (i.zone === 'engaged' || i.zone === 'staging'))) i.zone = 'discard' as Inst['zone']
	return g
}
function put(g: Game, cid: string, zone: Inst['zone'] = 'play', more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id: cid, side: 'A', zone, ctl: 0, owner: 0, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: CARDS[cid].back !== 'player', ...more } as Inst
	return uid
}
const hero = (g: Game, name = 'Legolas') => put(g, find(name, 'Hero', 'Tactics'), 'play', { res: 5 })
const troll = (g: Game, zone: Inst['zone'] = 'engaged') => put(g, find('Hill Troll', 'Enemy'), zone, zone === 'engaged' ? {} : { ctl: null as never })
/** Plays an event from hand and answers every choice with the bot. */
function play(g: Game, name: string): Game {
	g.players[0].hand = [find(name, 'Event')]
	assert.equal(cantPlay(g, 0, 0), null)
	const r = tryApply(g, { t: 'play', player: 0, hand: 0 })
	assert.equal(r.err, null)
	let out = r.g
	for (let k = 0; k < 10 && out.queue[0]?.kind === 'choose'; k++) out = tryApply(out, botMove(out)!).g
	return out
}

test('Trained for War: the quest gains Battle until the end of the phase', () => {
	const g = start()
	hero(g)
	g.phase = 'quest'
	const out = play(g, 'Trained for War')
	assert.equal(questStat(out), 'atk')
})

test('Revealed in Wrath: a non-unique enemy is blank', () => {
	const g = start()
	put(g, Object.values(CARDS).find((c) => c.type === 'Hero' && c.traits?.includes('Noldor') && c.sphere === 'Tactics')?.id ?? find('Glorfindel', 'Hero'), 'play', { res: 5 })
	g.phase = 'planning'
	const e = troll(g)
	const out = play(g, 'Revealed in Wrath')
	assert.ok(isBlank(out, out.inst[e]))
})

test('Unseen Strike: +3 attack only against an enemy costing more than your threat', () => {
	const g = start()
	const h = hero(g)
	g.phase = 'combat'
	const e = troll(g)
	const out = play(g, 'Unseen Strike')
	const base = stat(out, h, 'atk')
	out.players[0].threat = 20
	assert.equal(attackTotal(out, [h], e), base + 3)
	out.players[0].threat = 45
	assert.equal(attackTotal(out, [h], e), base)
})

test("The Wizard's Voice: the chosen enemy can't attack", () => {
	const g = start()
	hero(g)
	g.phase = 'planning'
	const e = troll(g)
	const t = g.players[0].threat
	const out = play(g, "The Wizard's Voice")
	assert.equal(out.players[0].threat, t + 3)
	assert.deepEqual(out.truce?.map((x) => [x.player, x.enemy]), [[0, e]])
})

test('Tireless Hunters: engage an enemy and discard a shadow card from it', () => {
	const g = start()
	hero(g)
	g.phase = 'combat'
	const e = troll(g, 'staging')
	g.inst[e].shadows = [g.encounter[0]]
	const out = play(g, 'Tireless Hunters')
	assert.equal(out.inst[e].zone, 'engaged')
	assert.equal(out.inst[e].shadows.length, 0)
})

test('Skyward Volley: a ranged character exhausts; once more for each copy in the discard pile', () => {
	const g = start()
	const h = hero(g)
	g.phase = 'combat'
	const e = troll(g)
	g.players[0].discard = [find('Skyward Volley', 'Event')]
	const out = play(g, 'Skyward Volley')
	runJobs(out)
	assert.ok(out.inst[h].exhausted)
	assert.equal(out.inst[e].damage, 4)
})
