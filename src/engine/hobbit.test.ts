// Over the Misty Mountains Grim: the wordings and rules its cards needed.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, starterDeck } from '../data/data'
import { parseEffect, type Step } from './dsl'
import { defenders, engaged, newGame, runJobs, shuns, stacked, stat, tryApply } from './engine'
import { botMove } from './bot'
import { amount, readConstant } from './constants'
import * as R from './rules'
import type { Game, Inst, Job } from './types'

const read = (t: string, name = 'Test Card') => parseEffect(t, { name, players: 2 })
const idOf = (name: string, type?: string) => Object.values(CARDS).find((c) => c.name === name && (!type || c.type === type))!.id
const setup = (seed = 3): Game => newGame({ seed, scenario: 'Q0A.2', mode: 'normal', players: ['coreLeadership', 'coreTactics'].map((d, i) => ({ name: `P${i + 1}`, deck: starterDeck(d) })) })
function put(g: Game, id: string, zone: Inst['zone'], more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id, side: 'A', zone, ctl: null, owner: null, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: true, ...more }
	return uid
}
function run(g: Game, text: string, more: Partial<Job> = {}, name = 'Test Card'): Game {
	const steps = read(text, name)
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

test('Misty Mountains wordings are read', () => {
	assert.deepEqual(read('That character takes 3 damage and is removed from the quest.').map((s) => s.s), ['damage', 'removeFromQuest'])
	const d = read('The first player chooses 1 Stone-giant in the staging area. At the end of the quest phase, that Stone-giant engages the player with the highest threat.')
	assert.deepEqual(d.map((s) => s.s), ['pick', 'delay'])
	assert.deepEqual((d[1] as Extract<Step, { s: 'delay' }>).steps, [{ s: 'engage', to: { r: 'that' }, who: 'highest' }])
	const r = read('Reveal 3 encounter cards per player. Bilbo Baggins may spend X resources to reduce the total number of encounter cards revealed by X. (To a minimum of 1.)')
	assert.deepEqual(r, [{ s: 'reveal', n: 3, perPlayer: true, bilbo: true }])
	assert.equal(read('Each player may search his deck for 1 treasure card and add it to his hand, then shuffle his deck.').some((s) => JSON.stringify(s).includes('searchDeck')), true)
	const gg = read('Discard the top card of the encounter deck. If it is a Goblin enemy, put it into play engaged with the defending player and deal it a shadow card.')
	assert.deepEqual(gg.map((s) => s.s), ['discardEnc', 'found', 'extraShadow'])
	assert.equal(read("The first player may spend 2 [baggins] resources to treat Front Porch's printed text box as if it were blank until the end of the round.", 'Front Porch').some((s) => JSON.stringify(s).includes('"blank"')), true)
	// amounts
	const sw = amount('the total number of Goblin enemies engaged with him and in the staging area')
	assert.ok(sw?.plus)
	assert.deepEqual(amount('the combined printed cost of the cards he discarded'), { base: 0, mul: 1, of: { o: 'discardCost' } })
	// always-on text
	assert.deepEqual(readConstant('While Narrow Ledge is the active location, each player cannot commit more than 3 characters to the quest.', 'Narrow Ledge')?.[0].eff, [{ e: 'commitMax', n: 3 }])
	assert.deepEqual(readConstant('While at least one Stone-Giant is in the staging area, the Galloping Boulders card gains surge.', 'Stone-Giant')?.[0].eff, [{ e: 'kw', kw: 'Surge' }])
})

test('Swish, smack!: damage for Goblins engaged with you and in the staging area', () => {
	let g = setup()
	const gob = idOf('Goblin Sniper', 'Enemy')
	put(g, gob, 'staging')
	put(g, gob, 'engaged', { ctl: 0 })
	put(g, gob, 'engaged', { ctl: 1 })
	g.queue = []
	g.jobs = []
	g = run(g, 'Each player must assign damage among characters he controls equal to the total number of Goblin enemies engaged with him and in the staging area.')
	const a = g.queue.find((q) => q.kind === 'assign')
	assert.ok(a && a.kind === 'assign')
	assert.equal(a.n, 2)
})

test('Lightning Splinters: damage equal to the cost of what you discarded', () => {
	let g = setup()
	g.queue = []
	g.jobs = []
	g.players.length = 1
	const hand = g.players[0].hand.slice(0, 3)
	const cost = hand.reduce((t, id) => t + (Number(CARDS[id].cost) || 0), 0)
	g = run(g, 'Each player must choose and discard 3 cards from his hand. Each player assigns X damage among characters he controls, where X is the combined printed cost of the cards he discarded.')
	const q = g.queue[0]
	assert.equal(q.kind, 'search')
	g = answer(g, { t: 'search', picks: q.kind === 'search' ? hand.map((id) => q.cards.indexOf(id)) : [] })
	const a = g.queue[0]
	if (cost) assert.ok(a?.kind === 'assign' && a.n === cost)
	else assert.equal(a, undefined)
})

test('Dark Passages: two active locations, progress on both, the second moves up', () => {
	let g = setup()
	g.queue = []
	g.jobs = []
	const loc = Object.values(CARDS).filter((c) => c.type === 'Location' && typeof c.qp === 'number' && c.qp > 0)
	const a = put(g, loc[0].id, 'active')
	g.active = a
	const b = put(g, loc[1].id, 'staging')
	g = run(g, 'Choose a location in the staging area with a title other than Dark Passages and make it the active location. (If there was already an active location, there are now 2 active locations.)')
	if (g.queue[0]?.kind === 'choose') g = answer(g, { t: 'choose', uids: [b] })
	assert.equal(g.active, a)
	assert.equal(g.active2, b)
	assert.equal(g.inst[b].zone, 'active')
	// the first one goes: the second is the active location
	g.inst[a].progress = 99
	g = run(g, 'Deal 0 damage to each enemy.')
	assert.ok(!g.inst[a])
	assert.equal(g.active, b)
	assert.equal(g.active2, null)
})

test('Guffawing of Giants: the chosen Stone-giant engages at the end of the quest phase', () => {
	let g = setup()
	g.queue = []
	g.jobs = []
	const sg = put(g, idOf('Stone-Giant'), 'staging')
	g = run(g, 'The first player chooses 1 Stone-giant in the staging area. At the end of the quest phase, that Stone-giant engages the player with the highest threat.')
	if (g.queue[0]?.kind === 'choose') g = answer(g, { t: 'choose', uids: [sg] })
	assert.equal(g.delayed?.length, 1)
	assert.equal(g.inst[sg].zone, 'staging')
	g.jobs.unshift(g.delayed![0].job)
	g.delayed = []
	runJobs(g)
	assert.equal(g.inst[sg].zone, 'engaged')
})

test('Stone-Giant gives Galloping Boulders surge; Narrow Ledge caps commits', () => {
	const g = setup()
	for (const i of Object.values(g.inst)) if (CARDS[i.id].name === 'Stone-Giant') delete g.inst[i.uid]
	const gb = idOf('Galloping Boulders')
	assert.equal(R.asIf(g, gb, 0, (u) => R.kwGains(g, u).gain.includes('Surge')), false)
	put(g, idOf('Stone-Giant'), 'staging')
	assert.equal(R.asIf(g, gb, 0, (u) => R.kwGains(g, u).gain.includes('Surge')), true)
	assert.equal(R.commitMax(g), null)
	const nl = put(g, idOf('Narrow Ledge'), 'active')
	g.active = nl
	assert.equal(R.commitMax(g), 3)
})

test('Bilbo Baggins spends resources to reveal fewer cards', () => {
	let g = setup()
	g.queue = []
	g.jobs = []
	const bilbo = Object.values(g.inst).find((i) => CARDS[i.id].name === 'Bilbo Baggins')
	assert.ok(bilbo, 'Bilbo is dealt in this quest')
	bilbo.res = 3
	const before = g.encounter.length
	g = run(g, 'Reveal 2 encounter cards per player. Bilbo Baggins may spend X resources to reduce the total number of encounter cards revealed by X.')
	const q = g.queue[0]
	assert.ok(q?.kind === 'ask' && q.options?.length === 4)
	g = answer(g, { t: 'answer', yes: true, pick: 3 })
	assert.equal(g.inst[bilbo.uid].res, 0)
	assert.equal(before - g.encounter.length >= 1, true)
})

test('Front Porch: a blank text box stops its rules for the round', () => {
	const g = setup()
	const fp = put(g, idOf('Front Porch'), 'active')
	g.active = fp
	const gob = put(g, idOf('Goblin Sniper', 'Enemy'), 'engaged', { ctl: 0 })
	assert.equal(R.forbidden(g, 'beAttacked', gob), true)
	g.inst[fp].blank = g.round
	assert.equal(R.forbidden(g, 'beAttacked', gob), false)
})

// ───────── Dungeons Deep and Caverns Dim ─────────
const riddleGame = (): Game => {
	let g = newGame({ seed: 4, scenario: 'Q0A.3', mode: 'normal', players: [{ name: 'P1', deck: starterDeck('coreLeadership') }] })
	for (let k = 0; k < 200 && !(g.phase === 'planning' && !g.queue.length); k++) {
		const it = botMove(g)
		if (!it) break
		g = answer(g, it)
	}
	g.queue = []
	g.jobs = []
	return g
}
const playOut = (g: Game, max = 30): Game => {
	for (let k = 0; k < max && g.queue.length; k++) {
		const q = g.queue[0]
		const it = q.kind === 'ask' ? { t: 'answer' as const, yes: true, pick: 0 } : q.kind === 'search' ? { t: 'search' as const, picks: [0] } : q.kind === 'choose' ? { t: 'choose' as const, uids: q.options.slice(0, 1) } : q.kind === 'manual' ? { t: 'manualDone' as const } : null
		if (!it) break
		g = answer(g, it)
	}
	return g
}

test('riddles: read apart from the abilities, answered from the card, ignored on stage 3', async () => {
	const { abilities, riddleOf } = await import('./text')
	const pocket = CARDS[idOf("What's In My Pocket?")]
	assert.match(riddleOf(pocket.text) ?? '', /^Riddle: The first player names a sphere and cost/)
	assert.ok(!abilities(pocket.text).some((a) => /Riddle:/.test(a.body)))
	assert.deepEqual(read('The first player must choose to answer the riddle on this card. This effect cannot be canceled.').map((s) => s.s), ['asRiddle'])
	const likes = read('The first player must choose to answer the riddle on this card. If he finds at least 1 match, discard cards from the encounter deck until another card with a riddle is discarded. Then, answer that riddle.')
	assert.deepEqual(likes.map((s) => s.s), ['asRiddle', 'riddleChain'])
	assert.deepEqual(read('Discard 2 resources from Bilbo Baggins\'s resource pool, or Gollum makes an attack against Bilbo Baggins.').map((s) => s.s), ['options'])
	assert.deepEqual(read('Deal attacking enemy 2 additional shadow cards for this attack.'), [{ s: 'extraShadow', to: { r: 'attacker' }, n: 2 }])
	assert.deepEqual(read('Return all Creature enemies to the staging area at the end of the combat phase.').map((s) => s.s), ['delay'])
	assert.deepEqual(read('Attach We Hates It! to Gollum.', 'We Hates It!'), [{ s: 'attachSelf', to: { r: 'named', name: 'Gollum' } }])
	assert.deepEqual(readConstant('No more than 4 progress can be placed on the current quest each round.', 'The Lower Gate')?.[0].t, 'quest')

	// answering the riddle on the card discards from the first player's deck
	let g = riddleGame()
	const deck = g.players[0].deck.length
	g = run(g, 'The first player must choose to answer the riddle on this card.', { srcId: pocket.id })
	g = playOut(g)
	assert.equal(g.players[0].deck.length, deck - 2)
	assert.equal(typeof g.lastRiddle, 'number')
})

test('Not fair! Not fair!: misses take progress off the riddle area', () => {
	let g = riddleGame()
	const area = Object.values(g.inst).find((i) => CARDS[i.id].name === 'Riddles in the Dark')!
	area.progress = 3
	g.encounter = [idOf('Wild Wargs', 'Enemy'), idOf('Wild Wargs', 'Enemy'), idOf("What's In My Pocket?"), ...g.encounter]
	g = run(g, 'The first player names a card type and then discards the top 3 cards of the encounter deck. For each of those cards that does not match the named type, remove 1 progress token from stage 2.')
	g = answer(g, { t: 'answer', yes: true, pick: 0 }) // Enemy
	assert.equal(g.inst[area.uid].progress, 2)
})

test('Fallen Stones: [baggins] resources spent cut the damage, and Pine Slopes raises threat for each', () => {
	let g = riddleGame()
	const bilbo = Object.values(g.inst).find((i) => CARDS[i.id].name === 'Bilbo Baggins')!
	bilbo.res = 2
	bilbo.ctl = 0
	bilbo.zone = 'play'
	bilbo.attachedTo = null
	const pine = Object.values(CARDS).find((c) => c.name === 'Pine Slopes' && /spent or discarded/.test(c.text ?? ''))!
	put(g, pine.id, 'staging')
	const hero = Object.values(g.inst).find((i) => i.ctl === 0 && CARDS[i.id].type === 'Hero' && i.uid !== bilbo.uid)!
	hero.exhausted = false
	const t0 = g.players[0].threat
	g = run(g, 'Deal 3 damage to each ready character. The first player may spend up to 3 [baggins] resources to reduce the damage dealt to each character by 1 for each [baggins] resource spent.')
	const q = g.queue[0]
	assert.ok(q?.kind === 'ask' && q.options?.length === 3)
	g = answer(g, { t: 'answer', yes: true, pick: 2 })
	g = playOut(g)
	assert.equal(g.inst[hero.uid].damage, 1)
	assert.equal(g.inst[bilbo.uid].res, 0)
	assert.equal(g.players[0].threat, t0 + 2)
})

test('Into the Fire: undefended attacks by Gollum hit Bilbo; riddles are off', () => {
	let g = riddleGame()
	const bilbo = Object.values(g.inst).find((i) => CARDS[i.id].name === 'Bilbo Baggins')!
	Object.assign(bilbo, { ctl: 0, zone: 'play', attachedTo: null })
	const gollum = Object.values(g.inst).find((i) => CARDS[i.id].name === 'Gollum')!
	Object.assign(gollum, { ctl: 0, zone: 'engaged', attachedTo: null })
	for (const i of Object.values(g.inst)) if (CARDS[i.id].name === 'Riddles in the Dark') delete g.inst[i.uid]
	put(g, idOf('Into the Fire'), 'quest', { side: 'B' })
	g.jobs.unshift({ title: 'attack', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, sys: { k: 'attackDamage', enemy: gollum.uid, player: 0, defender: null } })
	runJobs(g)
	const q = g.queue[0]
	assert.ok(q?.kind === 'undefended')
	assert.deepEqual(q.options, [bilbo.uid])
})

// ───────── Flies and Spiders ─────────
test('poison and unconscious characters', () => {
	let g = setup()
	g.queue = []
	g.jobs = []
	const mine = Object.values(g.inst).filter((i) => i.ctl === 0 && CARDS[i.id].type === 'Hero')
	const [a, b] = mine
	g = run(g, 'Each character committed to the quest gets 1 poison.')
	assert.ok(!a.poison)
	a.committed = true
	g = run(g, 'Each character committed to the quest gets 1 poison.')
	assert.equal(g.inst[a.uid].poison, 1)
	// poisoned characters cannot quest while Forest Stream is active
	const fs = put(g, Object.values(CARDS).find((c) => c.name === 'Forest Stream' && /poisoned characters cannot quest/.test(c.text ?? ''))!.id, 'active')
	g.active = fs
	assert.equal(R.forbidden(g, 'commit', a.uid), true)
	assert.equal(R.forbidden(g, 'commit', b.uid), false)
	// unconscious: no questing or readying, until an effect for unconscious characters readies it
	put(g, idOf('Into Mirkwood'), 'quest', { side: 'B' })
	g = run(g, 'Make each character you control (except Bilbo Baggins) unconscious.')
	assert.equal(g.inst[b.uid].ko, true)
	assert.equal(g.inst[b.uid].exhausted, true)
	assert.equal(R.forbidden(g, 'ready', b.uid), true)
	g = run(g, 'Ready each exhausted character.')
	assert.equal(g.inst[b.uid].exhausted, true)
	g = run(g, 'Ready an unconscious character you control.')
	if (g.queue[0]?.kind === 'choose') g = answer(g, { t: 'choose', uids: [b.uid] })
	assert.equal(g.inst[b.uid].ko, false)
	assert.equal(g.inst[b.uid].exhausted, false)
	// damage equal to poison
	const dmg = g.inst[a.uid].damage
	g = run(g, 'Each character takes damage equal to the number of poison it has.')
	assert.equal(g.inst[a.uid].damage, dmg + 1)
	g = run(g, 'Discard 4 poison.')
	assert.equal(g.inst[a.uid].poison, 0)
})

test('Attercop, Fat Spider, Giant Web and Fighting Among Friends', () => {
	let g = setup()
	g.queue = []
	g.jobs = []
	const [a, b] = Object.values(g.inst).filter((i) => i.ctl === 0 && CARDS[i.id].type === 'Hero')
	a.poison = 2
	const att = put(g, idOf('Attercop'), 'engaged', { ctl: 0 })
	const ds = defenders(g, 0, att)
	assert.ok(!ds.includes(a.uid) && ds.includes(b.uid))
	assert.ok(shuns(g, att, a.uid))
	const fat = put(g, idOf('Fat Spider'), 'engaged', { ctl: 0 })
	const base = Number(CARDS[g.inst[fat].id].atk)
	assert.equal(stat(g, fat, 'atk'), base + 3)
	a.poison = 0
	assert.equal(stat(g, fat, 'atk'), base)
	a.poison = 2
	const gw = put(g, Object.values(CARDS).find((c) => c.name === 'Giant Web' && /for each poison/.test(c.text ?? ''))!.id, 'active')
	g.active = gw
	assert.equal(stat(g, a.uid, 'will'), Math.max(0, Number(CARDS[a.id].will) - 2))
	// names a sphere: questing characters outside it leave the quest (not Baggins ones)
	for (const i of Object.values(g.inst)) if (i.ctl === 0 && CARDS[i.id].type === 'Hero') i.committed = true
	g = run(g, 'The first player names a sphere. Then, all non-Baggins characters who do not belong to the named sphere are removed from the quest.')
	g = answer(g, { t: 'answer', yes: true, pick: 0 }) // Leadership
	for (const i of Object.values(g.inst)) if (i.ctl === 0 && CARDS[i.id].type === 'Hero') assert.equal(!!i.committed, CARDS[i.id].sphere === 'Leadership' || CARDS[i.id].sphere === 'Baggins', CARDS[i.id].name)
})

// ───────── The Lonely Mountain ─────────
const lonely = (): Game => {
	const g = newGame({ seed: 6, scenario: 'Q0A.5', mode: 'normal', players: [{ name: 'P1', deck: starterDeck('coreLeadership') }] })
	g.queue = []
	g.jobs = []
	return g
}
test('The Lonely Mountain: stacked treasures, Smaug in the staging area, skipped quest phase', () => {
	let g = lonely()
	const lm = Object.values(g.inst).find((i) => CARDS[i.id].name === 'The Lonely Mountain')
	assert.ok(lm, 'The Lonely Mountain is in the staging area')
	assert.ok(stacked(g) > 0, 'treasures are stacked under it')
	assert.equal(stat(g, lm.uid, 'threat'), Math.max(0, Number(CARDS[lm.id].threat) - 2 * stacked(g)))
	// Smaug the Magnificent attacks the first player from the staging area
	const sm = put(g, Object.values(CARDS).find((c) => c.name === 'Smaug the Magnificent' && /considered to be engaged/.test(c.text ?? ''))!.id, 'staging')
	assert.ok(engaged(g, 0).some((i) => i.uid === sm))
	assert.equal(R.forbidden(g, 'leaveStaging', sm), true)
	// A Bare Patch on him: -3 [defense]
	const def = stat(g, sm, 'def')
	put(g, Object.values(CARDS).find((c) => c.name === 'A Bare Patch' && /While attached/.test(c.text ?? ''))!.id, 'attached', { attachedTo: sm })
	assert.equal(stat(g, sm, 'def'), Math.max(0, def - 3))
	// Pretending to Sleep: spend X [baggins] resources or advance
	const sg = Object.values(g.inst).find((i) => CARDS[i.id].name === 'Smaug the Golden')!
	sg.progress = 2
	const steps = read('Then, spend X [baggins] resources or advance to stage 4A. X is the number of progress tokens on Smaug the Golden.')
	assert.deepEqual(steps.map((s) => s.s), ['spendOr'])
	assert.deepEqual(read('Each player discards 2 random cards from hand.').map((s) => s.s), ['perPlayer'])
	assert.deepEqual(read('Each Dragon enemy in play makes an immediate attack against each player in turn order. Do not deal shadow cards for these attacks. For each character that is destroyed by one of these attacks, place 1 progress on each Dragon enemy in play.'), [{ s: 'ire', f: { type: 'enemy', trait: 'Dragon' }, progress: true }])
	assert.deepEqual(read('Attach to the hero with the most resources without Dragon-Spell attached.', 'Dragon-Spell'), [{ s: 'attachSelf', to: { r: 'most', f: { without: { name: 'this' }, type: 'hero' }, stat: 'res' } }])
	void g
})

// ───────── The Battle of Five Armies ─────────
test('Five Armies: Bolg engaged from the staging area, Ravenous Warg picks the defender, wordings', () => {
	const g = newGame({ seed: 7, scenario: 'Q0A.6', mode: 'normal', players: [{ name: 'P1', deck: starterDeck('coreLeadership') }] })
	g.queue = []
	g.jobs = []
	const clouds = put(g, idOf('The Clouds Burst'), 'staging', { side: 'B' })
	const bolg = put(g, Object.values(CARDS).find((c) => c.name === 'Bolg' && /Cannot leave the staging area/.test(c.text ?? ''))!.id, 'staging')
	assert.ok(engaged(g, 0).some((i) => i.uid === bolg))
	delete g.inst[clouds]
	assert.ok(!engaged(g, 0).some((i) => i.uid === bolg))
	assert.deepEqual(read('Bolg makes an attack against each player in turn order. If at least 1 character is destroyed by one of these attacks, the players cannot place progress on the current quest this round.'), [{ s: 'ire', f: { type: 'enemy', name: 'Bolg' }, progress: false, block: true }])
	assert.deepEqual(read('Remove 1 progress from every quest stage in play. (2 progress instead if 3 or more players in the game.)').map((s) => s.s), ['token'])
	assert.deepEqual(read('Choose a different quest to be the current quest until the end of the round, if able. If the current quest did not change as a result of this effect, this card gains Doomed 3.'), [{ s: 'switchQuest', doomed: 3 }])
	assert.deepEqual(read('The players (as a group) exhaust X characters. X is the number of quest stages with no progress on them.').map((s) => s.s), ['exhaustN'])
})
