// The Road to Isengard: the Ents, Wizardry, Orthanc, Saruman and his Staff, Nightmare; abilities used in the middle of a prompt.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, DECKS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { parseEffect } from './dsl'
import { abilities, plain } from './text'
import { cantUse, cardAbilities, characters, draw, engaged, heroes, keywords, newGame, runJobs, stat, stageBlocked, tryApply } from './engine'
import * as R from './rules'
import type { Game, Inst, Job } from './types'

const IDS = [...DECKS['Q0B.09'].cards, ...DECKS['N0B.09'].cards].map(([id]) => id)
const id = (name: string) => IDS.find((x) => card(x).name === name && card(x).type !== 'Nightmare')!
const ALLY = Object.values(CARDS).find((c) => c.type === 'Ally' && c.back === 'player' && c.hp === 2 && c.will === 1 && !c.text)?.id ?? Object.values(CARDS).find((c) => c.type === 'Ally' && c.back === 'player' && c.hp === 2 && c.will === 1)!.id
function put(g: Game, cid: string, zone: Inst['zone'], more: Partial<Inst> = {}): number {
	const uid = g.next++
	g.inst[uid] = { uid, id: cid, side: 'A', zone, ctl: null, owner: null, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc: true, ...more }
	return uid
}
const ally = (g: Game, p = 0, more: Partial<Inst> = {}) => put(g, ALLY, 'play', { ctl: p, owner: p, enc: false, ...more })
const move = (g: Game, it: Parameters<typeof tryApply>[1]) => {
	const r = tryApply(g, it)
	assert.equal(r.err, null)
	return r.g
}
const job = (more: Partial<Job>): Job => ({ title: 'x', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, ...more })
const all = (g: Game, name: string) => Object.values(g.inst).filter((i) => card(i.id).name === name)
const run = (g: Game, sys: Job['sys']) => {
	g.jobs.push(job({ sys }))
	runJobs(g)
}
function steps(g: Game, name: string, text: string, more: Partial<Job> = {}, shadow = false) {
	const st = parseEffect(text, { name, players: g.players.length, shadow })
	assert.ok(!/"(manual|if)"/.test(JSON.stringify(st)), `${name}: ${JSON.stringify(st)}`)
	g.jobs.unshift(job({ title: name, steps: st, srcId: id(name), ...more }))
	runJobs(g)
}
const body = (name: string, kind: 'whenRevealed' | 'shadow') => abilities(card(id(name)).text, card(id(name)).shadow).find((a) => a.kind === kind)!.body
/** The bot answers until this holds. */
function play(g: Game, until: (g: Game) => boolean, most = 300): Game {
	for (let k = 0; k < most && !until(g); k++) g = move(g, botMove(g)!)
	assert.ok(until(g))
	return g
}
const start = (decks: string[], sc: string) => play(newGame({ seed: 7, scenario: sc, mode: sc[0] === 'N' ? 'nightmare' : 'normal', players: decks.map((d, k) => ({ name: `P${k + 1}`, deck: starterDeck(d) })) }), (x) => x.phase === 'planning')
/** A cleared table at this stage (side B). */
function at(n: number, decks = ['coreLeadership'], sc = 'Q0B.09'): Game {
	const g = start(decks, sc)
	g.queue = []
	g.jobs = []
	for (const i of Object.values(g.inst)) if (i.enc && i.zone !== 'play' && card(i.id).type !== 'Nightmare') delete g.inst[i.uid]
	const deck = DECKS[sc].cards.filter(([, , to]) => to === 'sharedQuestDeck').map(([x]) => x)
	g.quest = put(g, deck[n - 1], 'quest', { side: 'B' })
	g.questDeck = deck.slice(n)
	g.stage = n
	g.active = null
	g.phase = 'travel'
	return g
}

test('Stage 1: no cards, no resources, nobody quests, nothing is revealed; the Ents are won over during the quest phase', () => {
	let g = start(['coreLeadership', 'coreTactics'], 'Q0B.09')
	assert.equal(g.stage, 1)
	assert.deepEqual(g.players.map((p) => p.hand.length), [6, 6])
	for (const p of [0, 1]) for (const h of heroes(g, p)) assert.equal(h.res, 0)
	assert.equal(all(g, 'Ent of Fangorn').length, 4)
	g = play(g, (x) => x.queue[0]?.kind === 'commit')
	const h = heroes(g, 0).sort((a, b) => stat(g, b.uid, 'will') - stat(g, a.uid, 'will'))[0]
	assert.ok(tryApply(g, { t: 'commit', player: 0, uids: [h.uid] }).err)
	const ent = all(g, 'Ent of Fangorn')[0].uid
	g.inst[ent].res = 2
	g.encounter.unshift(id('Machines of Isengard')) // no threat
	const line = cardAbilities(g, ent)[0].line
	assert.equal(cantUse(g, 0, ent, line), null)
	g = move(g, { t: 'ability', player: 0, uid: ent, line })
	assert.equal(g.queue[0].kind, 'choose', 'asked at once, not after the commit prompt')
	g = move(g, { t: 'choose', uids: [h.uid] })
	assert.ok(g.inst[h.uid].exhausted)
	assert.deepEqual([g.inst[ent].zone, g.inst[ent].ctl, g.inst[ent].res], ['play', 0, 0])
	assert.equal(g.queue[0].kind, 'commit', 'and the prompt is back')
	const deck = g.encounter.length
	g = play(g, (x) => x.phase === 'combat' || x.phase === 'refresh' || x.phase === 'encounter' || x.queue[0]?.kind === 'ask')
	assert.equal(g.encounter.length, deck)
})

test('Leaving stage 1: stage 2A, then a card for each resource, and the other Ents are gone', () => {
	let g = start(['coreLeadership', 'coreTactics'], 'Q0B.09')
	const mine = all(g, 'Ent of Fangorn')[0]
	Object.assign(mine, { zone: 'play', ctl: 0 })
	g.inst[g.quest!].res = 2
	g = play(g, (x) => x.queue[0]?.kind === 'ask')
	assert.equal(g.inst[g.quest!].res, 3)
	g.encounter = Array(9).fill(id('Snaga'))
	g.encDiscard = []
	g = move(g, { t: 'answer', yes: true })
	g = play(g, (x) => x.phase === 'planning' || x.phase === 'resource')
	assert.equal(g.stage, 2)
	assert.equal(card(g.inst[g.active!].id).name, 'Gates of Isengard')
	assert.equal(all(g, 'Saruman').length, 1)
	assert.equal(all(g, 'Orthanc').length, 1)
	assert.equal(all(g, 'Snaga').length, 3)
	assert.deepEqual(all(g, 'Ent of Fangorn').map((i) => i.uid), [mine.uid])
	assert.ok(!g.encDiscard.includes(id('Ent of Fangorn')))
	const no = start(['coreLeadership'], 'Q0B.09')
	let h = play(no, (x) => x.queue[0]?.kind === 'ask')
	h = move(h, { t: 'answer', yes: false })
	assert.equal(h.stage, 1)
	assert.equal(h.round, 2)
})

test('Stage 2B: an Ent breaks a wall, Wizardry goes off, 5 damage leads to stage 3, Orthanc is closed', () => {
	let g = at(2)
	const orth = put(g, id('Orthanc'), 'staging')
	assert.ok(R.forbidden(g, 'travel', orth))
	const wall = put(g, id('Open Pit'), 'staging', { progress: 1 })
	put(g, id('Ent of Fangorn'), 'play', { ctl: 0, exhausted: true })
	const ent = put(g, id('Ent of Fangorn'), 'play', { ctl: 0 })
	g.phase = 'quest'
	g.queue = [{ kind: 'commit', player: 0 }]
	const threat = g.players[0].threat
	const line = cardAbilities(g, g.quest!)[0].line
	g = move(g, { t: 'ability', player: 0, uid: g.quest!, line })
	assert.ok(g.inst[ent].exhausted)
	assert.ok(!g.inst[wall])
	assert.equal(g.players[0].threat, threat + 2)
	assert.equal(g.inst[g.quest!].damage, 1)
	assert.ok(cantUse(g, 0, g.quest!, line), 'no ready Ent is left')

	const h = at(2)
	put(h, id('Saruman'), 'staging')
	h.inst[h.quest!].damage = 4
	h.piles['Set aside'] = [id("Saruman's Staff")]
	h.players[0].hand = h.players[0].hand.slice(0, 5)
	h.jobs = []
	const pit = put(h, id('Open Pit'), 'staging')
	steps(h, 'Snaga', 'Place 3 progress on Open Pit.')
	assert.ok(!h.inst[pit])
	assert.equal(h.stage, 3)
	assert.equal(h.queue[0].kind, 'search')
	let k = play(h, (x) => !x.queue.length)
	assert.equal(k.players[0].hand.length, 6)
	assert.equal(all(k, "Saruman's Staff")[0].attachedTo, all(k, 'Saruman')[0].uid)
	assert.equal(k.ended, undefined)
})

test('Gates of Isengard: an enemy for each player, and a victory point', () => {
	const g = at(2, ['coreLeadership', 'coreTactics'])
	g.active = put(g, id('Gates of Isengard'), 'active')
	g.encounter = [id('Snaga'), id('Snaga'), id('Open Pit')]
	g.encDiscard = []
	steps(g, 'Snaga', 'Place 1 progress on Gates of Isengard.')
	const h = play(g, (x) => !x.queue.length)
	assert.deepEqual([engaged(h, 0).length, engaged(h, 1).length], [1, 1])
	assert.ok(h.victory.includes(id('Gates of Isengard')))
	assert.equal(h.inst[h.quest!].damage, 0)
})

test('Every Wizardry effect, for both players', () => {
	const go = (name: string, set?: (g: Game) => void) => {
		const g = at(2, ['coreLeadership', 'coreTactics'])
		set?.(g)
		put(g, id(name), 'staging', { progress: 9 })
		runJobs(g)
		steps(g, 'Snaga', 'Raise your threat by 0.')
		return g
	}
	const wall = go('Ring-wall of Isengard')
	assert.deepEqual(wall.players.map((p) => p.hand.length), [5, 5])
	const arm = go('Underground Armoury')
	const done = play(arm, (x) => !x.queue.length)
	for (const p of [0, 1]) assert.equal(characters(done, p).filter((c) => c.exhausted).length, 1)
	const vent = go('Steaming Vent')
	assert.ok(vent.queue[0].kind === 'assign' && vent.queue[0].n === 3)
	const pl = go('Plain of Isengard', (g) => (ally(g, 0), ally(g, 1)))
	assert.equal(Object.values(pl.inst).filter((i) => i.id === ALLY).length, 0)
	const shaft = go('Poisonous Shaft', (g) => {
		ally(g, 0, { damage: 1 })
		ally(g, 1)
	})
	assert.deepEqual(Object.values(shaft.inst).filter((i) => i.id === ALLY).map((i) => i.ctl), [1])
	const fort = go('Fortress of Isengard', (g) => (g.encDiscard = [id('Snaga'), id('Gríma'), id('Open Pit')]))
	assert.equal(all(fort, 'Gríma')[0].zone, 'staging')
	assert.equal(all(fort, 'Snaga').length, 0)
})

test('Machines of Isengard: the active location’s Wizardry, or surge', () => {
	const g = at(2)
	g.active = put(g, id('Open Pit'), 'active')
	const t = g.players[0].threat
	g.encounter = [id('Open Pit')]
	steps(g, 'Machines of Isengard', body('Machines of Isengard', 'whenRevealed'))
	assert.equal(g.players[0].threat, t + 2)
	assert.equal(g.encounter.length, 1)
	const h = at(2)
	h.active = put(h, id('Gates of Isengard'), 'active')
	h.encounter = [id('Open Pit'), id('Open Pit')]
	steps(h, 'Machines of Isengard', body('Machines of Isengard', 'whenRevealed'))
	assert.equal(h.encounter.length, 1)
})

/** An enemy attacks with these shadow cards; nobody defends. */
function hit(g: Game, foe: number, shadows: string[], p = 0): Game {
	g.inst[foe].shadows = shadows.map(id)
	g.phase = 'combat'
	g.jobs.push(job({ sys: { k: 'enemyAttack', enemy: foe, player: p } }))
	runJobs(g)
	assert.equal(g.queue[0].kind, 'defend')
	return move(g, { t: 'defend', uid: null })
}
test('Wizardry as a shadow card: Saruman (that player alone), Wolf of Isengard', () => {
	const g = at(3, ['coreLeadership', 'coreTactics'])
	const s = put(g, id('Saruman'), 'staging')
	const t = g.players.map((p) => p.threat)
	const a = hit(g, s, ['Open Pit'], 1)
	assert.deepEqual(a.players.map((p) => p.threat), [t[0], t[1] + 2])
	const v = at(3, ['coreLeadership', 'coreTactics'])
	const b = hit(v, put(v, id('Saruman'), 'staging'), ['Steaming Vent'], 1)
	const q = b.queue[0]
	assert.ok(q.kind === 'assign' && q.n === 2 && q.player === 1 && q.options.every((u) => b.inst[u].ctl === 1))

	const w = at(2)
	const wolf = put(w, id('Wolf of Isengard'), 'engaged', { ctl: 0 })
	w.players[0].hand = []
	w.encounter = Array(5).fill(id('Snaga'))
	let c = hit(w, wolf, ['Open Pit'])
	assert.equal(c.queue[0].kind, 'undefended', 'an empty hand: this attack first')
	c = move(c, botMove(c)!)
	assert.ok(c.queue[0].kind === 'defend' && c.queue[0].enemy === wolf, 'then another one')
	const x = at(2)
	const wolf2 = put(x, id('Wolf of Isengard'), 'engaged', { ctl: 0 })
	const n = x.players[0].hand.length
	let d = hit(x, wolf2, ['Ring-wall of Isengard'])
	assert.equal(d.queue[0].kind, 'ask')
	d = move(d, { t: 'answer', yes: true, pick: 0 })
	d = move(d, { t: 'search', picks: [0] })
	assert.equal(d.players[0].hand.length, n - 1, 'his own Wizardry effect does nothing')
})

test('Stage 3B: Orthanc comes back and cancels the progress; Saruman fights while it is active', () => {
	const g = at(3)
	const s = put(g, id('Saruman'), 'staging')
	assert.equal(engaged(g, 0).length, 0)
	const o = put(g, id('Orthanc'), 'active')
	g.active = o
	assert.deepEqual(engaged(g, 0).map((i) => i.uid), [s])
	g.inst[g.quest!].progress = 10
	for (const h of heroes(g, 0)) h.committed = true
	for (const h of heroes(g, 0)) h.mods.push({ stat: 'will', n: 9, until: 'round' })
	g.phase = 'staging'
	g.inst[s].damage = 6
	run(g, { k: 'questResolve', done: true })
	assert.equal(g.ended, undefined)
	assert.equal(g.inst[g.quest!].progress, 10)
	assert.deepEqual([g.inst[o].zone, g.inst[o].progress, g.active], ['staging', 0, null])
})

test('Stage 3B: an empty hand is the end, and no win while Saruman has hit points', () => {
	const g = at(3, ['coreLeadership', 'coreTactics'])
	g.players[1].hand = []
	steps(g, 'Snaga', 'Raise your threat by 1.')
	assert.ok(g.players[1].out)
	assert.ok(!g.players[0].out)
	const h = at(3)
	const s = put(h, id('Saruman'), 'staging')
	put(h, id("Saruman's Staff"), 'attached', { attachedTo: s })
	h.inst[h.quest!].progress = 15
	assert.match(stageBlocked(h)!, /Saruman/)
	steps(h, 'Snaga', 'Raise your threat by 1.')
	assert.equal(h.ended, undefined)
	h.inst[s].damage = 6
	steps(h, 'Snaga', 'Raise your threat by 1.')
	assert.equal((h as Game).ended?.win, true)
})

test('Saruman’s Staff: drawing cards brings an attack with 2 shadow cards, then he heals 1', () => {
	const g = at(3, ['coreLeadership', 'coreTactics'])
	const s = put(g, id('Saruman'), 'staging', { damage: 3 })
	put(g, id("Saruman's Staff"), 'attached', { attachedTo: s })
	g.encounter = Array(6).fill(id('Snaga'))
	draw(g, 1, 2)
	runJobs(g)
	const q = g.queue[0]
	assert.ok(q.kind === 'defend' && q.player === 1 && q.enemy === s)
	assert.equal(g.inst[s].shadows.length, 2)
	assert.equal(g.inst[s].damage, 3)
	const h = play(g, (x) => !x.queue.length)
	assert.equal(h.inst[s].damage, 2)
	assert.equal(h.inst[s].shadows.length, 0)
	assert.equal(h.encounter.length, 4)
})

test('Orthanc: look at 3, reveal 1, discard the others, no shuffle', () => {
	let g = at(2)
	put(g, id('Orthanc'), 'staging')
	g.encounter = ['Open Pit', 'Snaga', 'Machines of Isengard', 'Wolf of Isengard', 'Snaga', 'Open Pit'].map(id)
	g.encDiscard = []
	const rest = g.encounter.slice(3)
	for (const h of heroes(g, 0)) h.committed = true
	run(g, { k: 'questResolve', done: true })
	const q = g.queue[0]
	assert.ok(q.kind === 'search' && q.cards.length === 3)
	assert.ok(tryApply(g, { t: 'search', picks: [] }).err)
	g = move(g, { t: 'search', picks: [0] })
	assert.equal(all(g, 'Open Pit').length, 1)
	assert.deepEqual(g.encounter, rest)
	assert.deepEqual(g.encDiscard.map((x) => card(x).name).sort(), ['Machines of Isengard', 'Snaga'])
})

test('The locations in the staging area: heals, engagements, card draws, archery', () => {
	const g = at(2, ['coreLeadership', 'coreTactics'])
	put(g, id('Ring-wall of Isengard'), 'staging')
	const h = heroes(g, 1)[0]
	h.damage = 2
	const n = g.players.map((p) => p.hand.length)
	steps(g, 'Snaga', 'Heal 1 damage from each hero.')
	assert.ok(g.queue[0].kind === 'search' && g.queue[0].player === 1)
	const g2 = move(g, { t: 'search', picks: [0] })
	assert.deepEqual(g2.players.map((p) => p.hand.length), [n[0], n[1] - 1])

	const p = at(2)
	put(p, id('Open Pit'), 'staging')
	const t = p.players[0].threat
	draw(p, 0, 1)
	runJobs(p)
	assert.equal(p.players[0].threat, t, 'not from a player card')
	const event = Object.values(CARDS).find((c) => c.back === 'player' && c.type === 'Event')!.id
	p.jobs.unshift(job({ steps: [{ s: 'draw', who: 'you', n: 1 }], srcId: event }))
	runJobs(p)
	assert.equal(p.players[0].threat, t + 2)

	const a = at(2)
	put(a, id('Plain of Isengard'), 'staging')
	put(a, id('Snaga'), 'staging')
	put(a, id('Snaga'), 'staging')
	put(a, id('Snaga'), 'staging')
	const x = ally(a)
	a.phase = 'combat'
	run(a, { k: 'combat' })
	const hero = heroes(a, 0)[0].uid
	assert.ok(a.queue[0].kind === 'assign')
	assert.match(tryApply(a, { t: 'assign', uids: [hero, hero, x] }).err ?? '', /allies first/)
	assert.equal(tryApply(a, { t: 'assign', uids: [hero, x, x] }).err, null)
	assert.equal(tryApply(a, botMove(a)!).err, null)
})

test('Poisoned Vapour, Lieutenant of Orthanc, Blast of Sorcery, Poisonous Shaft', () => {
	const g = at(2)
	const hero = heroes(g, 0).find((x) => cardAbilities(g, x.uid).length)!
	hero.damage = 1
	steps(g, 'Poisoned Vapour', body('Poisoned Vapour', 'whenRevealed'))
	assert.ok(hero.exhausted)
	assert.equal(cardAbilities(g, hero.uid).length, 0)
	assert.deepEqual(keywords(g, hero.uid), [])
	g.round++
	assert.equal(cardAbilities(g, hero.uid).length, 0)
	g.phase = 'combat'
	run(g, { k: 'phase', to: 'refresh' })
	assert.ok(cardAbilities(g, hero.uid).length)

	const l = at(2, ['coreLeadership', 'coreTactics'])
	const foe = put(l, id('Lieutenant of Orthanc'), 'engaged', { ctl: 0 })
	const helper = ally(l, 1, { damage: 1 })
	const n = l.players.map((p) => p.hand.length)
	l.jobs.push(job({ sys: { k: 'attackDamage', enemy: foe, player: 0, defender: helper } }))
	runJobs(l)
	assert.ok(!l.inst[helper])
	assert.deepEqual(l.players.map((p) => p.hand.length), [n[0], n[1] - 1], 'the controller, not the attacked player')

	const atk = (cards: number) => {
		const b = at(2)
		const w = put(b, id('Wolf of Isengard'), 'engaged', { ctl: 0 })
		b.players[0].hand = b.players[0].hand.slice(0, cards)
		steps(b, 'Blast of Sorcery', body('Blast of Sorcery', 'shadow'), { attack: w }, true)
		return stat(b, w, 'atk')
	}
	assert.deepEqual([atk(2), atk(1)], [4, 5])

	const s = at(2)
	put(s, id('Poisonous Shaft'), 'staging')
	const a = ally(s, 0, { damage: 1, exhausted: true })
	const event = Object.values(CARDS).find((c) => c.back === 'player' && c.type === 'Event')!.id
	s.jobs.unshift(job({ steps: [{ s: 'ready', to: { r: 'each', f: { type: 'ally' } } }], srcId: event }))
	runJobs(s)
	assert.ok(s.inst[a].exhausted)
	s.phase = 'refresh'
	run(s, { k: 'refresh' })
	assert.ok(!s.inst[a].exhausted, 'the refresh phase still readies it')
})

test('Nightmare: Ents leave the game, Orthanc Archer, Traitor of Many Colors, Daunting Power', () => {
	const g = at(2, ['coreLeadership'], 'N0B.09')
	const ent = put(g, id('Ent of Fangorn'), 'play', { ctl: 0, damage: 4 })
	g.encDiscard = []
	runJobs(g)
	steps(g, 'Snaga', 'Raise your threat by 1.')
	assert.ok(!g.inst[ent])
	assert.deepEqual(g.encDiscard, [])
	assert.ok(Object.values(g.inst).some((i) => card(i.id).type === 'Nightmare'))

	const P = g.players[0]
	const three = Object.values(CARDS).find((c) => c.back === 'player' && c.type === 'Ally' && c.cost === 3)!.id
	P.hand = [three]
	steps(g, 'Orthanc Archer', body('Orthanc Archer', 'whenRevealed'))
	assert.ok(g.queue[0].kind === 'assign' && g.queue[0].n === 3)

	const h = at(2, ['coreLeadership'], 'N0B.09')
	const s = put(h, id('Saruman'), 'staging')
	steps(h, 'Traitor of Many Colors', body('Traitor of Many Colors', 'whenRevealed'))
	assert.ok(h.queue[0].kind === 'defend' && h.queue[0].enemy === s)
	const d = at(2, ['coreLeadership'], 'N0B.09')
	const t = d.players[0].threat
	steps(d, 'Daunting Power', body('Daunting Power', 'whenRevealed'))
	assert.equal(d.noAttacks, d.round)
	assert.equal(d.players[0].threat, t + 4)
	assert.ok(!/readed/.test(plain(card(id('Poisonous Shaft')).text)))
})
