// Lore allies.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARDS, card, starterDeck } from '../data/data'
import { botMove } from './bot'
import { alonePast, attachTargetOk, attackable, cantPlay, cantUse, cardAbilities, costOf, hasKw, newGame, questPoints, runJobs, stat, tryApply } from './engine'
import { abilities } from './text'
import { parseEffect } from './dsl'
import { readCost } from './costs'
import { triggersOf } from './triggers'
import { readConstant } from './constants'
import { forbidden } from './rules'
import type { Game, Inst, Intent, SysJob } from './types'

const all = (name: string) => Object.values(CARDS).filter((c) => c.name === name && c.type === 'Ally' && c.sphere === 'Lore' && !/^ALeP/.test(c.pack))
function start(): Game {
	let g = newGame({ seed: 7, scenario: 'Q01.1', mode: 'normal', players: [{ name: 'P1', deck: starterDeck('coreSpirit') }] })
	for (let k = 0; k < 60 && g.phase !== 'planning'; k++) g = tryApply(g, botMove(g)!).g
	g.queue = []
	g.jobs = []
	return g
}
/** Runs one of allyStep()'s effects, always picking the first choice. */
function run(g: Game, name: string): Game {
	const a = abilities(all(name)[0].text).find((x) => x.cost || x.timing)!
	g.jobs = [{ title: name, src: null, steps: parseEffect(a.body, { name, players: 1 }), i: 0, player: 0, picks: {}, that: [] }]
	runJobs(g)
	for (let k = 0; k < 12 && g.queue.length; k++) {
		const h = g.queue[0]
		const r = tryApply(g, botMove(g)!)
		assert.equal(r.err, null, h.kind)
		g = r.g
	}
	return g
}

test('every Lore ally A-K in this part is read', () => {
	for (const name of ['Anborn', 'Dale Messenger', 'Dúnedain Lookout', 'Dunedain Lookout', 'Eryn Galen Settler', 'Faramir', 'Firyal', 'Gaffer Gamgee', 'Ghân-buri-Ghân', 'Gildor Inglorion', 'Hunter of Lamedon', 'Ithilien Tracker']) {
		for (const c of all(name)) {
			for (const a of abilities(c.text).filter((x) => x.cost || x.timing || x.kind === 'response')) {
				assert.ok(!parseEffect(a.body, { name, players: 1 }).some((s) => s.s === 'manual'), `${name}: ${a.body}`)
				if (a.cost) assert.ok(readCost(a.cost, name), `${name}: ${a.cost}`)
				if (a.kind === 'response') assert.ok(triggersOf(a, name), `${name} never triggers`)
			}
		}
	}
})

test('Hunter of Lamedon keeps only an Outlands card', () => {
	const hunter = all('Hunter of Lamedon')[0].id
	const g = start()
	const hand = g.players[0].hand.length
	g.players[0].deck.unshift(hunter)
	const yes = run(g, 'Hunter of Lamedon')
	assert.equal(yes.players[0].hand.length, hand + 1)
	const other = yes.players[0].deck[0]
	assert.ok(!card(other).traits?.includes('Outlands'))
	const no = run(yes, 'Hunter of Lamedon')
	assert.equal(no.players[0].hand.length, hand + 1)
	assert.equal(no.players[0].discard.at(-1), other)
})

test('Gildor switches a card and keeps the same number', () => {
	const g = start()
	const P = g.players[0]
	const before = [...P.hand, ...P.deck].sort()
	const [n, d] = [P.hand.length, P.deck.length]
	const r = run(g, 'Gildor Inglorion')
	assert.equal(r.players[0].hand.length, n)
	assert.equal(r.players[0].deck.length, d)
	assert.deepEqual([...r.players[0].hand, ...r.players[0].deck].sort(), before)
})

test('Ithilien Tracker waits for an enemy and Gaffer needs a stronger one', () => {
	const g = run(start(), 'Ithilien Tracker')
	assert.deepEqual(g.tracked, { next: true, uids: [] })
	const enemy = Object.values(g.inst).find((i) => card(i.id).type === 'Enemy' && i.zone === 'staging')
	if (enemy) {
		g.tracked = { next: false, uids: [enemy.uid] }
		assert.equal(stat(g, enemy.uid, 'threat'), 0)
		g.players[0].threat = 0
		const r = run(g, 'Gaffer Gamgee')
		assert.equal(r.kept?.[0].enemy, enemy.uid)
	}
})

test('Faramir engages and damages; the always-on text is read', () => {
	const g = start()
	const enemy = Object.values(g.inst).find((i) => card(i.id).type === 'Enemy' && !card(i.id).unique)!
	enemy.zone = 'staging'
	const r = run(g, 'Faramir')
	const after = r.inst[enemy.uid]
	assert.ok(!after || after.zone !== 'staging')
	for (const name of ['Forest Road Traveler', 'East Road Ranger', 'Erebor Record Keeper'])
		for (const c of all(name)) assert.ok(readConstant((c.text ?? '').replace(/<[^>]+>/g, '').split(/\n| Action:/)[0], name), name)
})

// ── played for real: the card from hand or its ability in play, checked against its printed text ──

const find = (name: string, type: string) => Object.values(CARDS).find((c) => c.name === name && c.type === type && !/^ALeP/.test(c.pack))!.id
function put(g: Game, cid: string, zone: Inst['zone'] = 'play', more: Partial<Inst> = {}): number {
	const uid = g.next++
	const enc = card(cid).back !== 'player'
	g.inst[uid] = { uid, id: cid, side: 'A', zone, ctl: enc ? null : 0, owner: enc ? null : 0, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo: null, shadows: [], mods: [], enc, ...more }
	return uid
}
/** A table with nothing in the staging area and one rich hero. */
function table(phase: Game['phase'] = 'planning', heroes = ['Beravor']): Game {
	const g = start()
	for (const i of Object.values(g.inst)) if (i.zone === 'staging' || i.zone === 'active' || i.zone === 'play') delete g.inst[i.uid]
	g.active = null
	g.phase = phase
	for (const h of heroes) put(g, find(h, 'Hero'), 'play', { res: 9 })
	return g
}
const ally = (name: string, k = 0) => all(name)[k].id
/** Applies a move, then says yes to every question and picks what `want` names (else the first choices). */
function act(g: Game, it: Intent | null, want: { uids?: number[]; picks?: number[][]; no?: boolean; pick?: number } = {}): Game {
	const go = (i: Intent) => {
		const r = tryApply(g, i)
		assert.equal(r.err, null, JSON.stringify(i))
		g = r.g
	}
	if (it) go(it)
	else runJobs(g)
	const picks = [...(want.picks ?? [])]
	for (let k = 0; k < 20 && g.queue.length; k++) {
		const q = g.queue[0]
		if (q.kind === 'choose') {
			const mine = q.options.filter((u) => want.uids?.includes(u))
			go({ t: 'choose', uids: mine.length ? mine.slice(0, q.max) : q.options.slice(0, q.max) } as Intent)
		} else if (q.kind === 'search') go({ t: 'search', picks: picks.shift() ?? [...Array(q.pick).keys()] })
		else if (q.kind === 'ask') go({ t: 'answer', yes: !want.no, ...(want.pick != null ? { pick: want.pick } : {}) } as Intent)
		else break
	}
	return g
}
function playIt(g: Game, id: string, want = {}): Game {
	g.players[0].hand.unshift(id)
	assert.equal(cantPlay(g, 0, 0), null)
	return act(g, { t: 'play', player: 0, hand: 0 } as Intent, want)
}
const use = (g: Game, uid: number, want = {}) => act(g, { t: 'ability', player: 0, uid, line: cardAbilities(g, uid)[0].line }, want)
const sysJob = (g: Game, k: SysJob, want = {}) => {
	g.jobs = [{ title: '', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, sys: k }]
	return act(g, null, want)
}
const reveal = (g: Game, id: string, want = {}) => {
	g.encounter.unshift(id)
	return sysJob(g, { k: 'reveal', player: 0 }, want)
}
const SPIDER = find('Forest Spider', 'Enemy')
const ROAD = find('Old Forest Road', 'Location')

test('Barliman Butterbur may take undefended damage while each hero is a Hobbit', () => {
	const attack = (heroes: string[], mine = 0) => {
		const g = table('combat', heroes)
		const b = put(g, ally('Barliman Butterbur'), 'play', { ctl: mine })
		const other = put(g, ally('Anborn'))
		const foe = put(g, SPIDER, 'engaged', { ctl: 0 })
		const r = sysJob(g, { k: 'enemyAttack', enemy: foe, player: 0, noShadow: true })
		assert.equal(r.queue[0].kind, 'defend')
		return { g: tryApply(r, { t: 'defend', uid: null }).g, b, other, foe }
	}
	const { g, b, other, foe } = attack(['Bilbo Baggins', 'Pippin'])
	const q = g.queue[0]
	assert.ok(q.kind === 'undefended' && q.options.includes(b) && !q.options.includes(other) && q.options.length === 3)
	assert.notEqual(tryApply(g, { t: 'undefended', uid: other }).err, null)
	// he takes it all: attack is not reduced by his defense
	const after = tryApply(g, { t: 'undefended', uid: b })
	assert.equal(after.err, null)
	const atk = stat(g, foe, 'atk')
	assert.ok(atk < 3 ? after.g.inst[b].damage === atk : !after.g.inst[b])
	assert.ok(Object.values(after.g.inst).every((i) => i.uid === b || card(i.id).type !== 'Hero' || !i.damage))
	// one hero without the trait, or somebody else's Barliman: heroes only
	for (const r of [attack(['Bilbo Baggins', 'Beravor']), attack(['Bilbo Baggins', 'Pippin'], 1)]) {
		const p = r.g.queue[0]
		assert.ok(p.kind === 'undefended' && !p.options.includes(r.b) && p.options.length === 2)
	}
})

test('Anborn exhausts to take back a Trap', () => {
	const g = table()
	const u = put(g, ally('Anborn'))
	const trap = Object.values(CARDS).find((c) => /\bTrap\./.test(c.traits ?? '') && c.back === 'player')!.id
	g.players[0].hand = []
	g.players[0].discard = [find('Snowbourn Scout', 'Ally'), trap]
	const r = use(g, u)
	assert.deepEqual([r.players[0].hand, r.players[0].discard.length, r.inst[u].exhausted], [[trap], 1, true])
})

test('Dale Messenger heals only the chosen player\'s characters with a player card attachment', () => {
	const g = table('planning', ['Beravor', 'Bifur'])
	const [a, b] = Object.values(g.inst).filter((i) => card(i.id).type === 'Hero').map((i) => i.uid)
	g.inst[a].damage = g.inst[b].damage = 2
	put(g, find('Dagger of Westernesse', 'Attachment'), 'attached', { attachedTo: a })
	const r = playIt(g, ally('Dale Messenger'))
	assert.deepEqual([r.inst[a].damage, r.inst[b].damage], [1, 2])
})

test('Dúnedain Lookout cancels an enemy\'s When Revealed effect, not a treachery\'s', () => {
	const king = find('King Spider', 'Enemy') // each player exhausts 1 character
	for (const c of [...all('Dúnedain Lookout'), ...all('Dunedain Lookout')]) {
		for (const no of [false, true]) {
			const g = table('quest')
			const u = put(g, c.id)
			const r = reveal(g, king, { no })
			assert.equal(!!r.inst[u], no, c.pack)
			assert.equal(Object.values(r.inst).some((i) => i.zone === 'play' && i.exhausted), no, c.pack)
			assert.ok(Object.values(r.inst).some((i) => i.id === king && i.zone === 'staging'))
		}
		const g = table('quest')
		const u = put(g, c.id)
		assert.ok(reveal(g, find('The Necromancer\'s Reach', 'Treachery')).inst[u], 'stays for a treachery')
	}
})

test('East Road Ranger, Forest Road Traveler: their numbers', () => {
	const g = table('quest')
	const e = put(g, ally('East Road Ranger'))
	const side = put(g, Object.values(CARDS).find((c) => c.type === 'Side Quest' && c.back !== 'player')!.id, 'staging')
	assert.equal(stat(g, e, 'will'), 1)
	g.current = side
	assert.equal(stat(g, e, 'will'), 1, 'not committed')
	g.inst[e].committed = true
	assert.equal(stat(g, e, 'will'), 3)
	g.current = null
	assert.equal(stat(g, e, 'will'), 1)
	const f = put(g, ally('Forest Road Traveler'))
	const nums = () => (['will', 'atk', 'def'] as const).map((s) => stat(g, f, s))
	const road = put(g, ROAD, 'active')
	g.active = road
	assert.deepEqual(nums(), [1, 1, 1])
	for (const n of [2, 3]) {
		put(g, find('Dagger of Westernesse', 'Attachment'), 'attached', { attachedTo: road })
		assert.deepEqual(nums(), [n, n, n])
	}
})

test('Eryn Galen Settler discards the twin of the explored active location', () => {
	for (const zone of ['active', 'staging'] as const) {
		const g = table()
		const u = put(g, ally('Eryn Galen Settler'))
		const gone = put(g, ROAD, zone, { progress: 99 })
		if (zone === 'active') g.active = gone
		const twin = put(g, ROAD, 'staging')
		const other = put(g, find('Enchanted Stream', 'Location'), 'staging')
		const r = act(g, { t: 'manual', op: { op: 'tokens', uid: gone, what: 'progress', delta: 1 } })
		assert.equal(!!r.inst[gone], false)
		assert.equal(!!r.inst[twin], zone === 'staging', zone)
		assert.equal(!!r.inst[u], zone === 'staging', zone)
		assert.ok(r.inst[other])
	}
})

test('Faramir takes 2 off the enemy he engages, 4 with an attachment, never a unique one', () => {
	const big = find('Hill Troll', 'Enemy')
	for (const worn of [false, true]) {
		const g = table()
		const foe = put(g, big, 'staging')
		const boss = put(g, Object.values(CARDS).find((c) => c.type === 'Enemy' && c.unique)!.id, 'staging')
		if (worn) put(g, find('Ranger Spikes', 'Attachment'), 'attached', { attachedTo: foe })
		const r = playIt(g, ally('Faramir'))
		assert.deepEqual([r.inst[foe].zone, r.inst[foe].ctl, r.inst[foe].damage, r.inst[boss].zone], ['engaged', 0, worn ? 4 : 2, 'staging'])
	}
})

test('Firyal looks at the top encounter card after committing, and may discard it', () => {
	for (const take of [true, false]) {
		const g = table('quest')
		const u = put(g, ally('Firyal'))
		g.encounter.unshift(ROAD)
		const n = g.encDiscard.length
		g.queue = [{ kind: 'commit', player: 0 }]
		const r = tryApply(g, { t: 'commit', player: 0, uids: [u] }).g
		let x = r
		while (x.queue[0]?.kind === 'ask') x = tryApply(x, { t: 'answer', yes: true } as Intent).g
		assert.ok(x.queue[0]?.kind === 'search')
		assert.deepEqual(x.queue[0].cards, [ROAD])
		const second = x.encounter[1]
		x = tryApply(x, { t: 'search', picks: take ? [0] : [] }).g
		if (take) assert.equal(x.encDiscard[n], ROAD)
		// the staging step then reveals the next card
		assert.ok(Object.values(x.inst).some((i) => i.id === ROAD) === !take || second === ROAD)
	}
})

test('Gaffer Gamgee goes back to hand; a stronger enemy can\'t attack you this round', () => {
	const g = table('combat')
	g.queue = []
	const u = put(g, ally('Gaffer Gamgee'))
	const foe = put(g, SPIDER, 'engaged', { ctl: 0 })
	const eng = stat(g, foe, 'eng')
	g.players[0].threat = eng
	assert.notEqual(tryApply(g, { t: 'ability', player: 0, uid: u, line: cardAbilities(g, u)[0].line }).err, null, 'equal is not higher')
	g.players[0].threat = eng - 1
	const r = use(g, u)
	assert.ok(!r.inst[u] && r.players[0].hand.includes(ally('Gaffer Gamgee')))
	const no = sysJob(r, { k: 'enemyAttack', enemy: foe, player: 0, noShadow: true })
	assert.notEqual(no.queue[0]?.kind, 'defend')
	no.round++
	assert.equal(sysJob(no, { k: 'enemyAttack', enemy: foe, player: 0, noShadow: true }).queue[0]?.kind, 'defend')
})

test('Galdor of the Havens draws 1 card after a discard from hand, once per round', () => {
	const g = table()
	put(g, ally('Galdor of the Havens'))
	const discard = (x: Game) => {
		x.jobs = [{ title: 'x', steps: parseEffect('Discard 2 cards from your hand.', { name: 'x', players: 1 } as never), i: 0, src: null, player: 0, that: [], picks: {} }]
		return act(x, null)
	}
	const [h, d] = [g.players[0].hand.length, g.players[0].deck.length]
	const r = discard(g)
	assert.deepEqual([r.players[0].hand.length, r.players[0].deck.length], [h - 1, d - 1])
	const s = discard(r)
	assert.deepEqual([s.players[0].hand.length, s.players[0].deck.length], [h - 3, d - 1])
	s.round++
	for (const i of Object.values(s.inst)) i.used = {}
	assert.equal(discard(s).players[0].deck.length, d - 2)
})

test('Ghân-buri-Ghân: X is the active location\'s threat; he travels without the Travel effect', () => {
	const pass = find('Necromancer\'s Pass', 'Location') // Travel: discard 2 cards at random
	const g = table('travel')
	const u = put(g, ally('Ghân-buri-Ghân'))
	assert.equal(stat(g, u, 'will'), 0)
	const at = put(g, pass, 'staging')
	const more = put(g, ROAD, 'staging')
	put(g, SPIDER, 'staging') // the encounter phase waits for it
	g.queue = [{ kind: 'travel', options: [at, more] }]
	const hand = g.players[0].hand.length
	const r = use(g, u, { uids: [at] })
	assert.ok(!r.inst[u])
	assert.deepEqual([r.active, r.inst[at].zone, r.inst[more].zone, r.players[0].hand.length], [at, 'active', 'staging', hand])
	assert.deepEqual([r.phase, r.queue[0]?.kind], ['encounter', 'optEngage'], 'no second travel')
	const v = put(r, ally('Ghân-buri-Ghân'))
	assert.equal(stat(r, v, 'will'), stat(r, at, 'threat'))
	r.phase = 'travel'
	r.queue = []
	assert.notEqual(tryApply(r, { t: 'ability', player: 0, uid: v, line: cardAbilities(r, v)[0].line }).err, null, 'there is an active location')
})

test('Gildor Inglorion exhausts and puts the hand card among the top 3', () => {
	const g = table()
	const u = put(g, ally('Gildor Inglorion'))
	const P = g.players[0]
	const [a, b, c, h] = ['Snowbourn Scout', 'Gandalf', 'Faramir', 'Beorn'].map((n) => find(n, 'Ally'))
	const rest = [...P.deck]
	P.deck.unshift(a, b, c)
	P.hand = [h]
	const r = use(g, u, { picks: [[1], [0]] })
	assert.equal(r.inst[u].exhausted, true)
	assert.deepEqual(r.players[0].hand, [b])
	assert.deepEqual(r.players[0].deck.slice(0, 3).sort(), [a, c, h].sort())
	assert.deepEqual(r.players[0].deck.slice(3), rest)
})

test('Harbor Master gains +1 defense each time a card effect gives your hero resources', () => {
	const g = table()
	const u = put(g, ally('Harbor Master'))
	const h = Object.values(g.inst).find((i) => card(i.id).type === 'Hero')!.uid
	const gain = (x: Game) => {
		x.jobs = [{ title: 'x', steps: [{ s: 'resource', to: { r: 'that' }, n: 2 } as never], i: 0, src: null, player: 0, that: [h], picks: {} }]
		return act(x, null)
	}
	let r = gain(g)
	assert.deepEqual([r.inst[h].res, stat(r, u, 'def')], [11, 1])
	r = gain(r)
	assert.equal(stat(r, u, 'def'), 2)
})

test('"must choose and discard 1 character" discards it (King Spider\'s wording)', () => {
	const g = table()
	g.jobs = [{ title: 'x', steps: parseEffect('Each player must choose and discard 1 character he controls.', { name: 'x', players: 1 } as never), i: 0, src: null, player: 0, that: [], picks: {} }]
	const u = put(g, ally('Anborn'))
	assert.ok(!act(g, null, { uids: [u] }).inst[u])
})

test('Pippin (Encounter at Amon Din): one hero without the trait is enough to lose his Response', () => {
	const pip = Object.values(CARDS).find((c) => c.name === 'Pippin' && c.pack === 'Encounter at Amon Din')!.id
	for (const other of ['Bilbo Baggins', 'Beravor']) {
		const g = table('planning', [other])
		const u = put(g, pip)
		assert.equal(cardAbilities(g, u).some((x) => /return it to the staging area/i.test(x.a.raw)), other === 'Bilbo Baggins', other)
	}
})

test('Hunter of Lamedon reveals when played from hand', () => {
	const g = table()
	const id = ally('Hunter of Lamedon')
	g.players[0].hand = []
	g.players[0].deck.unshift(id)
	assert.deepEqual(playIt(g, id).players[0].hand, [id])
})

test('Ithilien Tracker: only the next enemy counts 0 threat, until the end of the phase', () => {
	const g = table('quest')
	const u = put(g, ally('Ithilien Tracker'))
	const before = put(g, SPIDER, 'staging')
	let r = use(g, u)
	assert.equal(r.inst[u].exhausted, true)
	const of = (x: Game) => Object.values(x.inst).filter((i) => i.zone === 'staging' && i.id === SPIDER).map((i) => i.uid)
	r = reveal(r, ROAD)
	r = reveal(r, SPIDER)
	r = reveal(r, SPIDER)
	const [x, y, z] = of(r)
	assert.equal(x, before)
	assert.ok(stat(r, x, 'threat') > 0 && stat(r, z, 'threat') > 0)
	assert.equal(stat(r, y, 'threat'), 0)
	r = sysJob(r, { k: 'phase', to: 'travel' })
	assert.ok(stat(r, y, 'threat') > 0)
})

test('Erebor Record Keeper readies a Dwarf for 1 Lore resource and never fights', () => {
	for (const c of all('Erebor Record Keeper')) {
		const g = table('planning', ['Bifur'])
		const u = put(g, c.id)
		const dwarf = Object.values(g.inst).find((i) => card(i.id).name === 'Bifur')!.uid
		g.inst[dwarf].exhausted = true
		const man = put(g, ally('Anborn'), 'play', { exhausted: true })
		const r = use(g, u, { uids: [dwarf] })
		assert.deepEqual([r.inst[u].exhausted, r.inst[dwarf].exhausted, r.inst[man].exhausted, r.inst[dwarf].res], [true, false, true, 8], c.pack)
		assert.ok(forbidden(g, 'attack', u) && forbidden(g, 'defend', u), c.pack)
	}
})

// ── Lore allies L-Z, first part ──

const at = (g: Game, name: string) => Object.values(g.inst).find((i) => card(i.id).name === name)!.uid

test('Long Lake Trader moves an Item to another character that may have it', () => {
	const g = table('planning', ['Beravor', 'Bifur'])
	const u = put(g, ally('Long Lake Trader'))
	assert.ok(cantUse(g, 0, u, 0))
	const [from, to] = [at(g, 'Beravor'), at(g, 'Bifur')]
	const item = put(g, find("Celebrían's Stone", 'Attachment'), 'attached', { attachedTo: from })
	const map = put(g, find('Protector of Lórien', 'Attachment'), 'attached', { attachedTo: from })
	const will = stat(g, to, 'will')
	const r = use(g, u, { uids: [to] })
	assert.deepEqual([r.inst[u].exhausted, r.inst[item].attachedTo, r.inst[map].attachedTo], [true, to, from])
	assert.equal(stat(r, to, 'will'), will + 2)
	// somebody else's hero: not yours to take from
	const no = table('planning', ['Beravor', 'Bifur'])
	const w = put(no, ally('Long Lake Trader'))
	no.inst[at(no, 'Beravor')].ctl = 1
	put(no, find("Celebrían's Stone", 'Attachment'), 'attached', { attachedTo: at(no, 'Beravor'), ctl: 1 })
	assert.ok(cantUse(no, 0, w, 0))
})

test('Ravenhill Scout and Mirkwood Explorer move progress, and it can explore the location', () => {
	const g = table()
	const scout = put(g, ally('Ravenhill Scout'))
	const a = put(g, ROAD, 'staging')
	const b = put(g, ROAD, 'staging')
	assert.ok(cantUse(g, 0, scout, 0))
	g.inst[a].progress = 2
	const two = use(structuredClone(g), scout, { pick: 0 })
	assert.deepEqual([two.inst[a].progress, two.inst[b].progress, two.inst[scout].exhausted], [0, 2, true])
	const one = use(structuredClone(g), scout, { pick: 1 })
	assert.deepEqual([one.inst[a].progress, one.inst[b].progress], [1, 1])
	// the Explorer brings all of its own
	const walker = put(g, ally('Mirkwood Explorer'))
	const line = cardAbilities(g, walker).find((x) => x.a.kind === 'action')!.line
	assert.ok(cantUse(g, 0, walker, line))
	g.inst[walker].progress = 9
	const r = act(g, { t: 'ability', player: 0, uid: walker, line }, { uids: [b] })
	assert.equal(r.inst[walker].progress, 0)
	assert.ok(!r.inst[b] && r.inst[a].progress === 2)
})

test('Master of Lore: the next Lore card of the named type costs 1 less, never below 1', () => {
	const g = table()
	const [u, v] = [put(g, ally('Master of Lore')), put(g, ally('Master of Lore'))]
	const [three, two] = [ally('Ravenhill Scout'), ally('Long Lake Trader')]
	const event = Object.values(CARDS).find((c) => c.type === 'Event' && c.sphere === 'Lore' && c.cost === 3)!.id
	const spirit = Object.values(CARDS).find((c) => c.type === 'Ally' && c.sphere === 'Spirit' && c.cost === 3)!.id
	let r = use(g, u, { pick: 0 })
	assert.deepEqual([three, two, event, spirit].map((id) => costOf(r, 0, id)), [2, 1, 3, 3])
	r = use(r, v, { pick: 0 })
	assert.deepEqual([three, two].map((id) => costOf(r, 0, id)), [1, 1])
	const res = r.inst[at(r, 'Beravor')].res
	r = playIt(r, three)
	assert.equal(r.inst[at(r, 'Beravor')].res, res - 1)
	assert.equal(costOf(r, 0, three), 3)
	const fresh = table()
	const later = use(fresh, put(fresh, ally('Master of Lore')), { pick: 0 })
	assert.equal(costOf(later, 0, three), 2)
	later.phase = 'quest'
	assert.equal(costOf(later, 0, three), 3)
})

test('Loyal Hound takes up to 2 damage off your hero, even a deadly blow', () => {
	const g = table('planning', ['Beravor', 'Bifur'])
	const u = put(g, ally('Loyal Hound'))
	const hero = at(g, 'Beravor')
	const hp = stat(g, hero, 'hp')
	g.inst[hero].damage = hp - 1
	const hit = (x: Game, to: number, n: number, want = {}) => {
		x.jobs = [{ title: 'x', steps: [{ s: 'damage', to: { r: 'that' }, n }], i: 0, src: null, player: 0, that: [to], picks: {} }]
		return act(x, null, want)
	}
	const r = hit(structuredClone(g), hero, 2)
	assert.ok(!r.inst[u] && r.inst[hero].damage === hp - 1)
	const no = hit(structuredClone(g), hero, 2, { no: true })
	assert.deepEqual([!!no.inst[u], !!no.inst[hero]], [true, false], no.log.slice(-3).map((x) => JSON.stringify(x)).join())
	// not for an ally
	const man = put(g, ally('Mirkwood Explorer'))
	assert.ok(hit(g, man, 1).inst[u])
})

test('Warden of Healing heals two and may be readied for 2 Lore', () => {
	const g = table('planning', ['Beravor', 'Bifur'])
	const u = put(g, ally('Warden of Healing'))
	const [a, b] = [at(g, 'Beravor'), at(g, 'Bifur')]
	g.inst[a].damage = g.inst[b].damage = 2
	const pool = (x: Game) => x.inst[a].res + x.inst[b].res
	const yes = use(structuredClone(g), u, { uids: [a, b] })
	assert.deepEqual([yes.inst[a].damage, yes.inst[b].damage, yes.inst[u].exhausted, pool(yes)], [1, 1, false, 16])
	const no = use(g, u, { uids: [a, b], no: true })
	assert.deepEqual([no.inst[u].exhausted, pool(no)], [true, 18])
})

test('Miner of the Iron Hills discards a Condition; Mirkwood Runner alone gets past defense', () => {
	const cond = Object.values(CARDS).find((c) => c.type === 'Attachment' && c.back === 'player' && /Condition/.test(c.traits ?? ''))!.id
	for (const c of all('Miner of the Iron Hills')) {
		const g = table()
		const x = put(g, cond, 'attached', { attachedTo: at(g, 'Beravor') })
		assert.ok(!playIt(g, c.id).inst[x], c.pack)
	}
	for (const c of all('Mirkwood Runner')) {
		const g = table('combat')
		assert.ok(alonePast(g, put(g, c.id), put(g, SPIDER, 'engaged', { ctl: 0 })), c.pack)
	}
})

test('Lindon Navigator quests without exhausting, even while exhausted', () => {
	const g = table('quest')
	const u = put(g, ally('Lindon Navigator'))
	const [tired, man] = [put(g, ally('Lindon Navigator'), 'play', { exhausted: true }), put(g, ally('Anborn'), 'play', { exhausted: true })]
	g.queue = [{ kind: 'commit', player: 0 }]
	assert.equal(tryApply(g, { t: 'commit', player: 0, uids: [man] }).err, 'Anborn is exhausted.')
	const m = botMove(g)!
	assert.ok(m.t === 'commit' && !m.uids.includes(man))
	const r = tryApply(g, { t: 'commit', player: 0, uids: [u, tired] })
	assert.equal(r.err, null)
	assert.deepEqual([u, tired].map((x) => [r.g.inst[x].exhausted, r.g.inst[x].committed]), [[false, true], [true, true]])
	const [a] = abilities(card(ally('Lindon Navigator')).text).filter((x) => x.kind === 'forced')
	assert.ok(triggersOf(a, 'Lindon Navigator'))
})

test('Mirkwood Pioneer: doomed 1 for a card without threat this round, or neither', () => {
	const g = table()
	const foe = put(g, SPIDER, 'staging')
	const was = g.players[0].threat
	const yes = playIt(structuredClone(g), ally('Mirkwood Pioneer'))
	assert.deepEqual([stat(yes, foe, 'threat'), yes.players[0].threat], [0, was + 1])
	const no = playIt(g, ally('Mirkwood Pioneer'), { no: true })
	assert.ok(stat(no, foe, 'threat') > 0 && no.players[0].threat === was)
})

test('Mablung: +5 engagement cost, then engage, send back or leave', () => {
	for (const c of all('Mablung')) {
		const g = table()
		const foe = put(g, SPIDER, 'staging')
		const eng = stat(g, foe, 'eng')
		const near = playIt(structuredClone(g), c.id, { pick: 0 })
		assert.deepEqual([stat(near, foe, 'eng'), near.inst[foe].zone, near.inst[foe].ctl], [eng + 5, 'engaged', 0], c.pack)
		assert.equal(playIt(structuredClone(g), c.id, { pick: 1 }).inst[foe].zone, 'staging')
		Object.assign(g.inst[foe], { zone: 'engaged', ctl: 0 })
		assert.equal(playIt(structuredClone(g), c.id, { pick: 0 }).inst[foe].zone, 'staging')
		assert.equal(playIt(g, c.id, { pick: 1 }).inst[foe].zone, 'engaged')
	}
})

test('Woodland Sentry discards a card with a copy in the victory display', () => {
	const g = table()
	const [foe, road] = [put(g, SPIDER, 'staging'), put(g, ROAD, 'active')]
	g.active = road
	const none = playIt(structuredClone(g), ally('Woodland Sentry'))
	assert.ok(none.inst[foe] && none.inst[road])
	g.victory.push(ROAD)
	const r = playIt(g, ally('Woodland Sentry'))
	assert.ok(r.inst[foe] && !r.inst[road] && r.active == null)
	assert.ok(r.encDiscard.includes(ROAD))
})

const second = (g: Game) => {
	g.players.push({ ...structuredClone(g.players[0]), name: 'P2' })
	return put(g, find('Bifur', 'Hero'), 'play', { ctl: 1, owner: 1, res: 0 })
}
test('Robin Smallburrow raises engagement costs; any player may pay, once', () => {
	for (const payer of [0, 1]) {
		const g = table('travel', ['Eowyn', 'Éowyn'].filter((n) => Object.values(CARDS).some((c) => c.name === n && c.type === 'Hero')))
		const h0 = Object.values(g.inst).find((i) => card(i.id).type === 'Hero')!.uid
		const h1 = second(g)
		g.inst[h1].id = g.inst[h0].id
		g.inst[h0].res = payer ? 0 : 3
		g.inst[h1].res = payer ? 3 : 0
		put(g, ally('Robin Smallburrow'))
		const [foe, road] = [put(g, SPIDER, 'staging'), put(g, ROAD, 'staging')]
		const [eng, qp] = [stat(g, foe, 'eng'), stat(g, road, 'qp')]
		g.queue = [{ kind: 'travel', player: 0, options: [road] } as Game['queue'][number]]
		const r = act(g, { t: 'travel', uid: road })
		assert.equal(r.inst[road].zone, 'active')
		assert.deepEqual([stat(r, foe, 'eng'), r.inst[h0].res + r.inst[h1].res], [eng + qp, 2], `player ${payer}`)
	}
})

test('Soldier of Isengard may go to another player who raised his threat from doomed', () => {
	const g = table()
	second(g)
	const u = put(g, ally('Soldier of Isengard'))
	g.jobs = [{ title: 'x', steps: [{ s: 'doomed', n: 1 }], i: 0, src: null, player: 0, that: [], picks: {} }]
	assert.equal(act(structuredClone(g), null).inst[u].ctl, 1)
	assert.equal(act(g, null, { no: true }).inst[u].ctl, 0)
})

// ───────── Lore attachments A-K, first part ─────────
const att = (name: string) => Object.values(CARDS).find((c) => c.name === name && c.type === 'Attachment' && c.sphere === 'Lore' && !/^ALeP/.test(c.pack))!.id
const wear = (g: Game, name: string, host: number) => put(g, att(name), 'attached', { attachedTo: host })
const heroOf = (g: Game) => Object.values(g.inst).find((i) => card(i.id).type === 'Hero')!.uid

test('Asfaloth: 1 progress on any location, 2 with Glorfindel', () => {
	for (const [name, n] of [['Glorfindel', 2], ['Elrond', 1]] as const) {
		const g = table('planning', [name])
		const road = put(g, ROAD, 'staging')
		const horse = wear(g, 'Asfaloth', heroOf(g))
		const r = use(g, horse)
		assert.deepEqual([r.inst[road].progress, r.inst[horse].exhausted], [n, true], name)
	}
})

test('Athelas: discard it and exhaust its character to heal everything and drop a Condition', () => {
	const g = table('planning', ['Aragorn', 'Beravor'])
	const [host, hurt] = Object.values(g.inst).filter((i) => card(i.id).type === 'Hero').map((i) => i.uid)
	const herb = wear(g, 'Athelas', host)
	assert.ok(cantUse(g, 0, herb, cardAbilities(g, herb)[0].line))
	g.inst[hurt].damage = 3
	const bad = Object.values(CARDS).find((c) => c.back === 'encounter' && /Condition/.test(c.traits ?? ''))!.id
	const sick = put(g, bad, 'attached', { attachedTo: hurt })
	const r = use(g, herb)
	assert.deepEqual([r.inst[hurt].damage, r.inst[host].exhausted, !!r.inst[herb], !!r.inst[sick]], [0, true, false, false])
	assert.ok(r.players[0].discard.includes(att('Athelas')))
	g.inst[host].exhausted = true
	assert.ok(cantUse(g, 0, herb, cardAbilities(g, herb)[0].line))
})

test('Dúnedain Pipe: a card under the deck, then draw one', () => {
	const g = table('planning', ['Aragorn'])
	const pipe = wear(g, 'Dúnedain Pipe', heroOf(g))
	const { hand, deck } = structuredClone(g.players[0])
	const r = use(g, pipe, { picks: [[1]] })
	assert.equal(r.players[0].deck.at(-1), hand[1])
	assert.equal(r.players[0].hand.at(-1), deck[0])
	assert.deepEqual([r.players[0].hand.length, r.players[0].deck.length, r.inst[pipe].exhausted], [hand.length, deck.length, true])
	g.players[0].hand = []
	assert.ok(cantUse(g, 0, pipe, cardAbilities(g, pipe)[0].line))
})

test('Ent Draught needs an Ent', () => {
	const g = table()
	g.players[0].hand.unshift(att('Ent Draught'))
	assert.ok(cantPlay(g, 0, 0))
	put(g, find('Treebeard', 'Ally'))
	assert.equal(cantPlay(g, 0, 0), null)
	const hp = stat(g, heroOf(g), 'hp')
	wear(g, 'Ent Draught', heroOf(g))
	assert.equal(stat(g, heroOf(g), 'hp'), hp + 2)
})

test('Glamdring waits behind its guard, then goes to a hero', () => {
	const g = table()
	g.encounter.unshift(ROAD)
	g.players[0].hand.unshift(att('Glamdring'))
	const h = heroOf(g)
	const atk = stat(g, h, 'atk')
	let r = act(g, { t: 'play', player: 0, hand: 0, target: h } as Intent)
	const sword = Object.values(r.inst).find((i) => i.id === att('Glamdring'))!.uid
	const guard = Object.values(r.inst).find((i) => i.guards === sword)!
	assert.deepEqual([r.inst[sword].zone, guard.id], ['staging', ROAD])
	r.jobs = [{ title: 'x', steps: [{ s: 'progress', to: { r: 'that' }, n: 20 }], i: 0, src: null, player: 0, that: [guard.uid], picks: {} }]
	r = act(r, null)
	assert.equal(r.inst[guard.uid], undefined)
	// (act(g, null) skips the settle that tryApply() does)
	r = act(r, { t: 'pass' } as Intent)
	r = act(r, { t: 'commit', player: 0, uids: [] } as Intent)
	assert.deepEqual([r.inst[sword].attachedTo, stat(r, h, 'atk')], [h, atk + 2])
})

test('A Burning Brand cancels a shadow effect only when its character defends', () => {
	const shadow = Object.values(CARDS).find((c) => c.back === 'encounter' && /^(?:Shadow: )?Attacking enemy gets \+1 \[attack\]\.?$/i.test((c.shadow ?? '').replace(/<[^>]+>/g, '').trim()))!.id
	for (const mine of [true, false]) {
		const g = table('combat', ['Beravor', 'Denethor'])
		const [a, b] = Object.values(g.inst).filter((i) => card(i.id).type === 'Hero').map((i) => i.uid)
		const brand = wear(g, 'A Burning Brand', a)
		const foe = put(g, SPIDER, 'engaged', { ctl: 0, shadows: [shadow] })
		const r = sysJob(g, { k: 'enemyAttack', enemy: foe, player: 0 })
		assert.equal(r.queue[0].kind, 'defend')
		const end = act(r, { t: 'defend', uid: mine ? a : b })
		assert.equal(end.inst[brand].exhausted, mine)
		assert.equal(end.log.some((l) => /shadow effect is canceled/i.test(JSON.stringify(l))), mine)
	}
})

test('Keen Longbow: 1 damage for each card discarded, up to 3', () => {
	for (const n of [2, 0]) {
		const g = table('combat')
		const h = heroOf(g)
		wear(g, 'Keen Longbow', h)
		assert.ok(hasKw(g, h, 'Ranged'))
		const foe = put(g, find('Hill Troll', 'Enemy'), 'engaged', { ctl: 0 })
		const was = g.players[0].hand.length
		g.queue = [{ kind: 'attack', player: 0, options: [foe] } as Game['queue'][number]]
		const r = act(g, { t: 'attack', enemy: foe, attackers: [h] }, { picks: [[...Array(n).keys()]] })
		const hit = Math.max(0, stat(g, h, 'atk') - stat(g, foe, 'def'))
		assert.deepEqual([r.inst[foe].damage, r.players[0].hand.length], [n + hit, was - n])
	}
})

// ───────── Lore attachments A-K, second part ─────────
test("Explorer's Almanac: its location may take quest progress before the stage", () => {
	for (const mine of [true, false]) {
		const g = table('staging', ['Beravor'])
		const h = heroOf(g)
		g.inst[h].committed = true
		g.inst[h].mods.push({ stat: 'will', n: 20, until: 'round' })
		const road = put(g, ROAD, 'staging')
		assert.equal(attachTargetOk(g, att("Explorer's Almanac"), road, 0), null)
		assert.ok(attachTargetOk(g, att("Explorer's Almanac"), put(g, ROAD, 'active'), 0))
		wear(g, "Explorer's Almanac", road)
		for (const i of Object.values(g.inst)) if (i.zone === 'active') delete g.inst[i.uid]
		const qp = questPoints(g, road)!
		g.jobs = [{ title: '', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, sys: { k: 'questResolve', done: true } }]
		runJobs(g)
		assert.equal(g.queue[0].kind, 'choose')
		const result = (g.queue[0] as { text: string }).text.match(/^\d+/)![0]
		const r = tryApply(g, { t: 'choose', uids: mine ? [road] : [] } as Intent)
		assert.equal(r.err, null)
		const put1 = r.g.log.filter((l) => /progress on/.test(JSON.stringify(l))).slice(mine ? -2 : -1).map((l) => Number(/(\d+) progress on/.exec(JSON.stringify(l))![1]))
		assert.deepEqual(put1, mine ? [qp, Number(result) - qp] : [Number(result)])
		assert.equal(!!r.g.inst[road], !mine)
		assert.equal(r.g.almanac, undefined)
	}
})

test('Expert Treasure-hunter: the discarded card is kept only if it is the named type', () => {
	for (const [pick, hit] of [[0, true], [2, false]] as const) {
		const g = table('staging', ['Beravor'])
		const h = heroOf(g)
		g.inst[h].committed = true
		g.inst[h].mods.push({ stat: 'will', n: 9, until: 'round' })
		wear(g, 'Expert Treasure-hunter', h)
		const top = ally('Anborn')
		g.players[0].deck.unshift(top)
		let r = sysJob(g, { k: 'questResolve', done: true }, { pick })
		assert.equal(r.queue[0]?.kind, 'peek')
		r = act(r, { t: 'peek', bottom: false } as Intent)
		assert.deepEqual([r.players[0].hand.filter((x) => x === top).length, r.players[0].discard.includes(top)], [hit ? 1 : 0, !hit])
	}
})

test('Ambush: attaches to the next enemy; the engaged player discards it for an extra attack', () => {
	let g = table('planning', ['Beravor'])
	g = playIt(g, att('Ambush'))
	const trap = Object.values(g.inst).find((i) => i.id === att('Ambush'))!.uid
	assert.deepEqual([g.inst[trap].zone, g.inst[trap].attachedTo], ['staging', null])
	const troll = find('Hill Troll', 'Enemy')
	g = reveal(g, troll)
	const foe = Object.values(g.inst).find((i) => i.id === troll)!.uid
	assert.equal(g.inst[trap].attachedTo, foe)
	g.phase = 'combat'
	g.queue = []
	g.jobs = []
	const line = cardAbilities(g, trap)[0].line
	assert.ok(cantUse(g, 0, trap, line), 'not while it is in the staging area')
	Object.assign(g.inst[foe], { zone: 'engaged', ctl: 0 })
	assert.equal(cantUse(g, 0, trap, line), null)
	const h = heroOf(g)
	// also while an enemy attack is waiting for a defender: that prompt comes back afterwards
	g.queue = [{ kind: 'defend', player: 0, enemy: foe, options: [h] } as Game['queue'][number]]
	let r = act(g, { t: 'ability', player: 0, uid: trap, line } as Intent)
	assert.ok(!r.inst[trap] && r.players[0].discard.includes(att('Ambush')))
	assert.equal(r.queue[0].kind, 'attack')
	const hit = Math.max(0, stat(r, h, 'atk') - stat(r, foe, 'def'))
	r = act(r, { t: 'attack', enemy: foe, attackers: [h] } as Intent)
	assert.deepEqual([r.inst[foe].damage, r.inst[h].exhausted, r.queue[0]?.kind], [hit, true, 'defend'])
	assert.ok(attackable(r, 0).includes(foe), 'the usual attack is still there')
	g.inst[h].exhausted = true
	assert.ok(cantUse(g, 0, trap, line))
})

test('Ambush belongs to whoever is engaged, not to who played it', () => {
	const g = table('combat', ['Beravor'])
	g.players.push({ ...structuredClone(g.players[0]), name: 'P2' })
	const foe = put(g, SPIDER, 'engaged', { ctl: 1 })
	put(g, ally('Anborn'), 'play', { ctl: 1 })
	const trap = wear(g, 'Ambush', foe)
	const line = cardAbilities(g, trap)[0].line
	assert.ok(cantUse(g, 0, trap, line))
	assert.equal(cantUse(g, 1, trap, line), null)
})

// ───────── Lore attachments L-Z, first part ─────────
test('Woodmen\'s Path: 1 quest point, only while its location is active', () => {
	const g = table('planning', ['Beravor'])
	const road = put(g, ROAD, 'staging')
	const qp = questPoints(g, road)!
	assert.ok(qp > 1)
	assert.equal(attachTargetOk(g, att("Woodmen's Path"), road, 0), null)
	wear(g, "Woodmen's Path", road)
	assert.equal(questPoints(g, road), qp)
	g.inst[road].zone = 'active'
	g.active = road
	assert.equal(questPoints(g, road), 1)
})

test('Ranger Spear: +1 attack, +2 against an enemy with an attachment', () => {
	for (const trapped of [false, true]) {
		const g = table('combat', ['Beravor'])
		const h = heroOf(g)
		const was = stat(g, h, 'atk')
		wear(g, 'Ranger Spear', h)
		assert.equal(stat(g, h, 'atk'), was + 1)
		const foe = put(g, find('Hill Troll', 'Enemy'), 'engaged', { ctl: 0 })
		if (trapped) wear(g, 'Poisoned Stakes', foe)
		const def = stat(g, foe, 'def')
		g.queue = [{ kind: 'attack', player: 0, options: [foe] } as Game['queue'][number]]
		const r = act(g, { t: 'attack', enemy: foe, attackers: [h] } as Intent)
		assert.equal(r.inst[foe].damage, Math.max(0, was + (trapped ? 2 : 1) - def))
	}
})

test('Poisoned Stakes: springs on the next enemy, then 2 damage at the end of each round', () => {
	let g = playIt(table('planning', ['Beravor']), att('Poisoned Stakes'))
	const trap = Object.values(g.inst).find((i) => i.id === att('Poisoned Stakes'))!.uid
	assert.deepEqual([g.inst[trap].zone, g.inst[trap].attachedTo], ['staging', null])
	const troll = find('Hill Troll', 'Enemy')
	g = reveal(g, troll)
	const foe = Object.values(g.inst).find((i) => i.id === troll)!.uid
	assert.equal(g.inst[trap].attachedTo, foe)
	g.queue = []
	g.phase = 'refresh'
	const r = sysJob(g, { k: 'phase', to: 'resource' })
	assert.equal(r.inst[foe].damage, 2)
})

test('Weather-stained Cloak cancels 1 damage, only while its character is committed', () => {
	for (const on of [true, false]) {
		const g = table('staging', ['Beravor'])
		const h = heroOf(g)
		g.inst[h].committed = on
		const cloak = wear(g, 'Weather-stained Cloak', h)
		for (const n of [1, 2]) {
			const at = structuredClone(g)
			at.jobs = [{ title: '', src: null, steps: parseEffect(`Deal ${n} damage to a hero.`, { name: '', players: 1 }), i: 0, player: 0, picks: {}, that: [] }]
			const r = act(at, null)
			assert.deepEqual([r.inst[h].damage, r.inst[cloak].exhausted], on ? [n - 1, true] : [n, false])
		}
		// the last hit point
		const at = structuredClone(g)
		at.inst[h].damage = stat(g, h, 'hp') - 1
		at.jobs = [{ title: '', src: null, steps: parseEffect('Deal 1 damage to a hero.', { name: '', players: 1 }), i: 0, player: 0, picks: {}, that: [] }]
		assert.equal(!!act(at, null).inst[h], on)
	}
})

const SIDE = Object.values(CARDS).find((c) => c.type === 'Side Quest' && c.back === 'player' && typeof c.qp === 'number' && !/this stage is defeated/i.test(c.text ?? ''))!
const settled = (g: Game, want = {}) => sysJob(g, { k: 'stageDone' }, want)
/** A side quest about to be completed, with this attachment on it. */
function finishing(name: string): Game {
	const g = table('planning', ['Beravor', 'Denethor'])
	const q = put(g, SIDE.id, 'staging', { ctl: null })
	assert.equal(attachTargetOk(g, att(name), q, 0), null)
	assert.equal(attachTargetOk(g, att(name), g.quest!, 0), null)
	wear(g, name, q)
	if (name === 'The Long Defeat') assert.ok(attachTargetOk(g, att(name), q, 0), 'limit 1 per quest')
	g.inst[q].progress = Number(SIDE.qp)
	return g
}
test('The Long Defeat: draw 2 cards, or heal up to 5 damage split as you like', () => {
	const g = finishing('The Long Defeat')
	const [a, b] = Object.values(g.inst).filter((i) => card(i.id).type === 'Hero').map((i) => i.uid)
	const hand = g.players[0].hand.length
	// nobody is hurt: the cards
	assert.equal(settled(structuredClone(g)).players[0].hand.length, hand + 2)
	// 2 and 2: all healed at once
	const few = structuredClone(g)
	few.inst[a].damage = few.inst[b].damage = 2
	const r1 = settled(few, { pick: 1 })
	assert.deepEqual([r1.inst[a].damage, r1.inst[b].damage, r1.players[0].hand.length], [0, 0, hand])
	// 4 and 4: 5 in all
	for (const u of [a, b]) {
		g.inst[u].mods.push({ stat: 'hp', n: 9, until: 'game' })
		g.inst[u].damage = 4
	}
	const r2 = settled(g, { pick: 1 })
	assert.deepEqual([r2.inst[a].damage, r2.inst[b].damage], [0, 3])
})

test('The Long Defeat also answers the main quest stage', () => {
	const a = abilities(card(att('The Long Defeat')).text).find((x) => x.kind === 'response')!
	assert.deepEqual(triggersOf(a, 'The Long Defeat'), [{ k: 'stageDone', who: 'attached' }])
	const g = table('planning', ['Beravor'])
	wear(g, 'The Long Defeat', g.quest!)
	const [hand, was] = [g.players[0].hand.length, g.stage]
	g.inst[g.quest!].progress = questPoints(g, g.quest!)!
	const r = settled(g)
	assert.notEqual(r.stage, was)
	assert.equal(r.players[0].hand.length, hand + 2)
})

test('The Road Goes Ever On: a side quest from the deck to the hand', () => {
	const g = finishing('The Road Goes Ever On')
	g.players[0].deck.push(SIDE.id)
	const r = settled(g)
	assert.ok(r.players[0].hand.includes(SIDE.id) && !r.players[0].deck.includes(SIDE.id))
	const none = finishing('The Road Goes Ever On')
	none.players[0].deck = none.players[0].deck.filter((id) => card(id).type !== 'Side Quest')
	assert.equal(settled(none).players[0].hand.length, none.players[0].hand.length)
})

test('Wingfoot: both printings are read', () => {
	for (const c of Object.values(CARDS).filter((x) => x.name === 'Wingfoot'))
		assert.ok(abilities(c.text).some((a) => a.kind === 'response' && !parseEffect(a.body, { name: c.name, players: 1 }).some((s) => s.s === 'manual')), c.pack)
})

test('Put Off Pursuit: a location joins the staging area, a non-unique enemy goes back into the deck', () => {
	const setUp = () => {
		const g = table('planning', ['Beravor'])
		const road = put(g, ROAD, 'active')
		g.active = road
		const qp = questPoints(g, road)!
		assert.equal(attachTargetOk(g, att('Put Off Pursuit'), road, 0), null)
		wear(g, 'Put Off Pursuit', road)
		assert.equal(questPoints(g, road), qp + 2)
		assert.ok(attachTargetOk(g, att('Put Off Pursuit'), road, 0), 'limit 1 per location')
		g.inst[road].progress = qp + 2
		const boss = Object.values(CARDS).find((c) => c.type === 'Enemy' && c.unique && !c.kw && !/staging area|immune/i.test(c.text ?? ''))!.id
		return { g, road, spider: put(g, SPIDER, 'staging'), troll: put(g, find('Hill Troll', 'Enemy'), 'staging'), boss: put(g, boss, 'staging') }
	}
	const { g, road, spider, troll, boss } = setUp()
	g.encounter = [SPIDER, ROAD, SPIDER]
	// every enemy but the unique one can be picked
	let asked: number[] = []
	let r = structuredClone(g)
	r.jobs = [{ title: '', steps: [], i: 0, src: null, player: 0, that: [], picks: {}, sys: { k: 'stageDone' } }]
	runJobs(r)
	for (let k = 0; k < 5 && r.queue.length; k++) {
		const q = r.queue[0]
		if (q.kind === 'choose') asked = q.options
		const t = tryApply(r, (q.kind === 'choose' ? { t: 'choose', uids: [troll] } : { t: 'answer', yes: true }) as Intent)
		assert.equal(t.err, null)
		r = t.g
	}
	assert.deepEqual([...asked].sort(), [spider, troll].sort())
	assert.ok(!r.inst[road] && !r.inst[troll] && r.inst[spider] && r.inst[boss])
	assert.ok(Object.values(r.inst).some((i) => i.id === ROAD && i.zone === 'staging'))
	assert.deepEqual([...r.encounter].sort(), [SPIDER, card(g.inst[troll].id).id].sort())
	// no location left in the deck: nobody goes
	const none = setUp()
	none.g.encounter = [SPIDER]
	const r2 = settled(none.g)
	assert.ok(r2.inst[none.spider] && r2.inst[none.troll] && !r2.inst[none.road])
})

test('Scroll of Isildur plays a Lore event from the discard pile, then puts it under the deck', () => {
	const ev = find('Lore of Imladris', 'Event')
	for (const c of Object.values(CARDS).filter((x) => x.name === 'Scroll of Isildur')) {
		let g = table('planning', ['Beravor'])
		const h = Object.values(g.inst).find((i) => card(i.id).type === 'Hero')!.uid
		const scroll = put(g, c.id, 'attached', { attachedTo: h })
		const line = cardAbilities(g, scroll)[0].line
		g.players[0].discard = []
		assert.ok(cantUse(g, 0, scroll, line), 'nothing to play')
		g.players[0].discard = [ev]
		g.inst[h].damage = 2
		g = use(g, scroll)
		assert.equal(g.queue[0]?.kind, 'offer')
		g = act(g, { t: 'offer', id: ev } as Intent)
		assert.equal(g.inst[h].damage, 0, c.pack)
		assert.equal(g.players[0].deck.at(-1), ev)
		assert.ok(!g.players[0].discard.includes(ev) && !g.inst[scroll])
		assert.equal(g.players[0].discard.includes(c.id), !/Remove Scroll/.test(c.text ?? ''))
	}
})
