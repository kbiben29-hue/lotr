// The Lord of the Rings saga quests: the wordings and rules their cards needed.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, starterDeck } from '../data/data'
import { parseEffect } from './dsl'
import { defenders, newGame, runJobs, tryApply } from './engine'
import type { Game, Inst, Job } from './types'

const read = (t: string, name = 'Test Card') => parseEffect(t, { name, players: 1 })
const byText = (name: string, bit: RegExp) => Object.values(CARDS).find((c) => c.name === name && bit.test(`${c.text ?? ''} ${c.B?.text ?? ''}`))!.id
function put(g: Game, id: string, zone: Inst['zone'], more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id, side: 'A', zone, ctl: null, owner: null, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: true, ...more }
	return uid
}
const game = (sc: string, seed = 2): Game => {
	const g = newGame({ seed, scenario: sc, mode: 'normal', players: [{ name: 'P1', deck: starterDeck('coreLeadership') }] })
	g.queue = []
	g.jobs = []
	return g
}
function run(g: Game, text: string, more: Partial<Job> = {}): Game {
	const steps = read(text)
	assert.ok(!JSON.stringify(steps).includes('"manual"'), text)
	g.jobs.unshift({ title: 'Test', steps, i: 0, src: null, player: 0, that: [], picks: {}, ...more })
	runJobs(g)
	return g
}
const answer = (g: Game, it: Parameters<typeof tryApply>[1]) => {
	const r = tryApply(g, it)
	assert.equal(r.err, null)
	return r.g
}

test('A Shadow of the Past: Hide tests, their modifiers, and failing one', () => {
	let g = game('Q0B.01')
	for (const i of Object.values(g.inst)) if (i.zone === 'quest') delete g.inst[i.uid]
	g.quest = put(g, byText('Three is Company', /fails a Hide test/), 'quest', { side: 'B' })
	// an empty commit: [threat] of the top 2 cards decides; a Nazgûl in the staging area engages on a failure
	const rider = put(g, byText('Black Rider', /Hide 2|engaged player fails/), 'staging')
	g.encounter = [byText('Black Rider', /engaged player fails/), byText('Black Rider', /engaged player fails/), ...g.encounter]
	g = run(g, 'The first player makes a Hide 2 test.')
	assert.equal(g.queue[0]?.kind, 'choose')
	g = answer(g, { t: 'choose', uids: [] })
	for (let k = 0; k < 10 && g.queue.length; k++) {
		const q = g.queue[0]
		g = answer(g, q.kind === 'ask' ? { t: 'answer', yes: true, pick: 0 } : q.kind === 'defend' ? { t: 'defend', uid: null } : q.kind === 'undefended' ? { t: 'undefended', uid: q.options[0] } : { t: 'manualDone' })
	}
	assert.equal(g.players[0].hidFail?.round, g.round)
	assert.equal(g.inst[rider].zone, 'engaged', 'the Black Rider engaged the player who failed')
	// wordings
	assert.deepEqual(read('Starting with the first player, each player makes a Hide 2 test. Each player who fails this Hide test raises his threat by 5.'), [{ s: 'perPlayer', who: 'each', steps: [{ s: 'hide', n: 2, fail: [{ s: 'threat', who: 'you', n: 5 }] }] }])
	assert.deepEqual(read('If you have failed a Hide test this phase, remove each character you control form the quest.').map((s) => s.s), ['when'])
	assert.deepEqual(read('Starting with the first player, each player much either return a Nazgûl enemy engaged with him to the staging area or make a Hide 2 test.').map((s) => s.s), ['perPlayer'])
	assert.deepEqual(read('After this attack, the attacking enemy engages the next player then makes an immediate attack.'), [{ s: 'after', then: [{ s: 'engageNext' }] }])
	assert.deepEqual(read('Return each engaged Nazgûl enemy to the staging area.'), [{ s: 'toStaging', to: { r: 'each', f: { zone: 'engaged', type: 'enemy', trait: 'Nazgûl' } } }])
	assert.equal(read('Attacking enemy gets +1 [attack] (+2 [attack] instead if the defending player failed a Hide test this round).')[0].s, 'when')
})

test('Hide tests: Stock Woods caps the commit, Woody End lowers the value', () => {
	let g = game('Q0B.01')
	put(g, byText('Stock Woods', /cannot commit more than 2/), 'staging')
	const woody = put(g, byText('Woody End', /reduce each Hide X value/), 'active')
	g.active = woody
	g = run(g, 'The first player makes a Hide 2 test.')
	const q = g.queue[0]
	assert.ok(q?.kind === 'choose')
	assert.equal(q.max, Math.min(2, q.options.length))
	assert.match(q.title, /Hide 1/)
})

test('A Knife in the Dark: out of play Ringwraiths, Weather Hills, weak defenders, wordings', () => {
	let g = game('Q0B.02')
	const wraiths = () => Object.values(g.piles).flat().filter((id) => CARDS[id].name === 'Ringwraith').length
	const before = wraiths()
	assert.ok(before > 0, 'Ringwraiths are set aside')
	const n = g.encounter.length
	g = run(g, 'Shuffle 1 out of play Ringwraith into the encounter deck.')
	assert.equal(wraiths(), before - 1)
	assert.equal(g.encounter.length, n + 1)
	// the Witch-king: characters with 1 [willpower] or less can't defend him
	const wk = put(g, byText('The Witch-king', /1 \[willpower\] or less cannot defend/), 'engaged', { ctl: 0 })
	const mine = Object.values(g.inst).filter((i) => i.ctl === 0 && /Hero|Ally/.test(CARDS[i.id].type))
	for (const c of mine) c.exhausted = false
	const weak = mine.find((c) => Number(CARDS[c.id].will) <= 1)
	if (weak) assert.ok(!defenders(g, 0, wk).includes(weak.uid))
	// Weather Hills: an enemy goes under it and comes back when it leaves
	const wh = put(g, byText('Weather Hills', /facedown under this location/), 'active')
	const foe = put(g, byText('Squint-Eyed Southerner', /./), 'staging')
	g.jobs.unshift({ title: 'Weather Hills', steps: read('place 1 non-unique enemy in play facedown under this location.'), i: 0, src: wh, player: 0, that: [], picks: {} })
	runJobs(g)
	if (g.queue[0]?.kind === 'choose') g = answer(g, { t: 'choose', uids: [foe] })
	assert.ok(!g.inst[foe])
	g.jobs.unshift({ title: 'Weather Hills', steps: read('return each enemy under it to the staging area face-up.'), i: 0, src: wh, player: 0, that: [], picks: {} })
	runJobs(g)
	assert.ok(Object.values(g.inst).some((i) => CARDS[i.id].name === 'Squint-Eyed Southerner' && i.zone === 'staging'))
	assert.deepEqual((read('Deal 2 damage to each ally with 0 [willpower].')[0] as { to: unknown }).to, { r: 'each', f: { statIs: { stat: 'will', n: 0, op: '=' }, type: 'ally' } })
	assert.equal(read('Either shuffle an out of play Ringwraith into the encounter deck, or Southern Spy makes an immediate attack against you.')[0].s, 'options')
})
