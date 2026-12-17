import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BOXES, card, DECKS, starterDeck } from '../data/data'
import { botMove } from './bot'
import { abilities } from './text'
import { parseEffect } from './dsl'
import { newGame, stat, tryApply, questTotals, heroes, staging, nameOf } from './engine'
import type { Game } from './types'

const setup = (scenario = 'Q01.1', decks = ['coreLeadership'], seed = 7) =>
	newGame({ seed, scenario, mode: 'normal', players: decks.map((d, k) => ({ name: `P${k + 1}`, deck: starterDeck(d) })) })

function playOut(g: Game, max = 3000): { g: Game; moves: number; stuck?: string } {
	let moves = 0
	while (!g.ended && moves < max) {
		const it = botMove(g)
		if (!it) return { g, moves, stuck: `no move: phase ${g.phase}, queue ${g.queue[0]?.kind}, jobs ${g.jobs.length}` }
		const r = tryApply(g, it)
		if (r.err) return { g, moves, stuck: `${it.t}: ${r.err} (phase ${g.phase}, prompt ${g.queue[0]?.kind})` }
		g = r.g
		moves++
		if (g.round > 40) return { g, moves, stuck: 'over 40 rounds' }
	}
	return { g, moves }
}

test('setup: heroes, threat, hands, Passage Through Mirkwood staging', () => {
	const g = setup()
	assert.equal(g.players[0].hand.length, 6)
	assert.equal(heroes(g, 0).length, 3)
	assert.equal(g.players[0].threat, 29) // Aragorn 12 + Théodred 8 + Glóin 9
	assert.deepEqual(staging(g).map((i) => nameOf(g, i.uid)).sort(), ['Forest Spider', 'Old Forest Road'])
	assert.equal(g.queue[0].kind, 'mulligan')
})

test('round structure: resources, quest resolution, refresh threat', () => {
	let g = setup()
	g = tryApply(g, { t: 'keep', player: 0, mulligan: false }).g
	// quest setup text prompt
	while (g.queue[0]?.kind === 'manual') g = tryApply(g, { t: 'manualDone' }).g
	assert.equal(g.phase, 'planning')
	assert.equal(g.round, 1)
	for (const h of heroes(g, 0)) assert.equal(h.res, 1)
	assert.equal(g.players[0].hand.length, 7)
	g = tryApply(g, { t: 'pass' }).g
	assert.equal(g.phase, 'quest')
	const hs = heroes(g, 0).map((h) => h.uid)
	const will = hs.reduce((s, u) => s + stat(g, u, 'will'), 0)
	g = tryApply(g, { t: 'commit', player: 0, uids: hs }).g
	// Aragorn's response, staging choices…
	for (let k = 0; k < 30 && !g.lastQuest; k++) g = tryApply(g, g.queue[0]?.kind === 'ask' ? { t: 'answer', yes: false } : botMove(g)!).g
	assert.ok(g.lastQuest, 'quest resolved')
	assert.equal(g.lastQuest!.will, will)
})

test('text parsing: common effects run by themselves', () => {
	const steps = parseEffect('Deal 1 damage to each exhausted character.', { name: "The Necromancer's Reach", players: 1 })
	assert.deepEqual(steps, [{ s: 'damage', to: { r: 'each', f: { type: 'character', exhausted: true } }, n: 1, alt: undefined }])
	const sh = parseEffect('attacking enemy gets +1 [attack]. (+3 [attack] instead if this attack is undefended.)', { name: 'Dol Guldur Orcs', shadow: true, players: 1 })
	assert.equal(sh.length, 1)
	assert.equal(sh[0].s, 'mod')
	assert.equal((sh[0] as { alt?: number }).alt, 3)
	const a = abilities('<b>Action:</b> Exhaust Denethor to look at the top card of the encounter deck.')
	assert.equal(a[0].kind, 'action')
	assert.equal(a[0].cost, 'Exhaust Denethor')
	const r = abilities('Sentinel.\n<b>Response:</b> After Aragorn commits to a quest, spend 1 resource from his resource pool to ready him.')
	assert.equal(r[0].kind, 'response')
	assert.equal(r[0].timing, 'After Aragorn commits to a quest')
	assert.equal(r[0].cost, 'spend 1 resource from his resource pool')
})

test('a bot can play the core scenarios to the end without getting stuck', () => {
	for (const sc of ['Q01.1', 'Q01.2', 'Q01.3', 'E01.1']) {
		for (const decks of [['coreLeadership'], ['coreTactics', 'coreSpirit']]) {
			const { g, stuck } = playOut(setup(sc, decks, 11))
			assert.ok(!stuck, `${sc} ${decks}: ${stuck}\n${g.log.slice(-12).join('\n')}`)
			assert.ok(g.ended, `${sc} ended`)
		}
	}
})

test('every scenario sets up and plays a few rounds', () => {
	const bad: string[] = []
	for (const b of BOXES)
		for (const q of b.quests) {
			const key = q.modes.normal
			if (!key || !DECKS[key]) continue
			try {
				const { g, stuck } = playOut(setup(key, ['coreSpirit', 'coreLore'], 3), 400)
				if (stuck && !/over 40/.test(stuck)) bad.push(`${q.name}: ${stuck}`)
				void g
			} catch (e) {
				bad.push(`${q.name}: ${(e as Error).stack?.split('\n').slice(0, 5).join(' ')}`)
			}
		}
	assert.ok(bad.length === 0, bad.join('\n'))
})

test('card db sanity', () => {
	assert.equal(card('51223bd0-ffd1-11df-a976-0801200c9001').name, 'Aragorn')
	const g = setup()
	assert.ok(questTotals(g).threat >= 3)
})

test('coverage: share of card-text steps that run by themselves', async () => {
	const { CARDS } = await import('../data/data')
	let auto = 0
	let all = 0
	for (const c of Object.values(CARDS))
		for (const a of abilities(c.text, c.shadow)) {
			if (a.kind === 'passive' || a.kind === 'setup') continue
			for (const s of parseEffect(a.body, { name: c.name, players: 1, shadow: a.kind === 'shadow' })) {
				all++
				if (s.s !== 'manual') auto++
			}
		}
	console.log(`card-text steps automated: ${auto}/${all} (${((auto / all) * 100).toFixed(1)}%)`)
	assert.ok(auto / all > 0.2)
})
