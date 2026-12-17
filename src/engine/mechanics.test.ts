import assert from 'node:assert/strict'
import { test } from 'node:test'
import { card, starterDeck } from '../data/data'
import { parseEffect, type Step } from './dsl'
import { isExtraStage, newGame, runJobs, stageBlocked, tryApply } from './engine'
import { botMove } from './bot'
import type { Game, Job } from './types'

const ctx = { name: 'Test Card', players: 2 }
const read = (t: string, more = {}) => parseEffect(t, { ...ctx, ...more })
function setup(sc: string, decks = ['coreLeadership'], seed = 5): Game {
	return newGame({ seed, scenario: sc, mode: 'normal', players: decks.map((d, i) => ({ name: `P${i + 1}`, deck: starterDeck(d) })) })
}
/** Answers prompts until `done` (or it is planning time again). */
function play(g: Game, done: (g: Game) => boolean, max = 400): Game {
	for (let k = 0; k < max && !done(g) && !g.ended; k++) {
		const it = botMove(g)
		if (!it) break
		const r = tryApply(g, it)
		assert.equal(r.err, null)
		g = r.g
	}
	return g
}
/** Runs an effect text on the table: as the next job. */
function run(g0: Game, text: string, more: Partial<Job> = {}): Game {
	const g = structuredClone(g0)
	const steps = read(text, { players: g.players.length })
	assert.ok(!JSON.stringify(steps).includes('"manual"'), text)
	g.jobs.unshift({ title: 'Test', steps, i: 0, src: null, player: 0, that: [], picks: {}, ...more })
	runJobs(g)
	return g
}

test('general sentences: who does it, how much, until when', () => {
	assert.deepEqual(read('That player must choose and discard 1 ally he controls.'), [{ s: 'perPlayer', who: 'that', steps: [{ s: 'discard', to: { r: 'choose', f: { ctl: 'you', type: 'ally' }, n: 1 } }] }])
	assert.equal(read('Raise each player’s threat by X, where X is the number of enemies in play.'.replace('’', "'"))[0].s, 'threat')
	const l = read('Until the end of the round, that character cannot ready.')[0] as Extract<Step, { s: 'lasting' }>
	assert.equal(l.s, 'lasting')
	assert.equal(l.until, 'round')
	// an adjective that isn't a trait is never guessed at
	assert.equal(read('Discard each topmost enemy.')[0].s, 'manual')
	const k = read('If this attack destroys a character, raise your threat by 2.', { shadow: true })[0] as Extract<Step, { s: 'after' }>
	assert.deepEqual([k.s, k.kill], ['after', 'character'])
	const i = read('Attacking enemy gets +1 [attack]. (+3 [attack] instead if attacking enemy is a Troll.)', { shadow: true })[0] as Extract<Step, { s: 'when' }>
	assert.equal(i.s, 'when')
	assert.ok(i.else)
	const b = read('Deal 4 damage to a character you control. (The first player may spend 2 [baggins] resources to cancel this effect.)')
	assert.equal(b[0].s, 'buyOff')
})

test('“discard until an enemy is discarded, add it to the staging area” and “no … this way”', () => {
	let g = play(setup('Q01.1'), (g) => g.phase === 'planning' && !g.queue.length)
	const before = Object.values(g.inst).filter((i) => i.zone === 'staging').length
	g = run(g, 'Discard cards from the encounter deck until an enemy is discarded. Add that enemy to the staging area.')
	g = play(g, (g) => !g.jobs.length && Object.values(g.inst).filter((i) => i.zone === 'staging').length > before, 3)
	assert.equal(Object.values(g.inst).filter((i) => i.zone === 'staging').length, before + 1)
})

test('Dungeons Deep and Caverns Dim: the riddle stage stands beside stage 1 and only riddles fill it', () => {
	let g = play(setup('Q0A.3'), (g) => g.phase === 'planning' && !g.queue.length)
	const area = Object.values(g.inst).find((i) => isExtraStage(g, i.uid))!
	assert.ok(area, 'stage 2 is in play')
	assert.equal(card(area.id).name, 'Riddles in the Dark')
	const bilbo = Object.values(g.inst).find((i) => card(i.id).name === 'Bilbo Baggins')!
	assert.equal(bilbo.attachedTo, area.uid)
	assert.match(stageBlocked(g) ?? '', /Riddles in the Dark/)
	const deck = g.players[0].deck.length
	g = run(g, 'Riddle: The first player names a card type, shuffles his deck, and discards the top 2 cards. For each of those cards that matches, place 1 progress token on stage 2.')
	g = play(g, (g) => g.players[0].deck.length === deck - 2, 4)
	assert.equal(g.players[0].deck.length, deck - 2)
})

test('The Battle of Five Armies: three stages at once; the first player picks the current one', () => {
	let g = play(setup('Q0A.6'), (g) => Object.keys(g.inst).some((u) => isExtraStage(g, Number(u))))
	assert.equal(Object.keys(g.inst).filter((u) => isExtraStage(g, Number(u))).length, 2)
	assert.equal(card(g.inst[g.quest!].id).cost, 2)
	g = play(g, (g) => g.round >= 3)
	assert.ok(g.round >= 3 || g.ended)
})

test('We Must Away: a Sack goes on somebody and keeps him down', () => {
	let g = play(setup('Q0A.1'), (g) => g.phase === 'planning' && !g.queue.length)
	g = run(g, 'Sack 1.')
	g = play(g, (g) => Object.values(g.inst).some((i) => /Sack/.test(card(i.id).traits ?? '') && i.zone === 'attached'), 4)
	assert.ok(Object.values(g.inst).some((i) => /Sack/.test(card(i.id).traits ?? '') && i.attachedTo != null))
})


