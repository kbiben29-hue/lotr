import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deckIdeas, deckPair, questProfile } from '../data/autobuild'
import { BOXES, card, CARDS, parseDeckFile, ringsDeck, starterDeck } from '../data/data'
import { cardPool, cardProblem, checkDeck, heroProblem, HOBBIT_PACKS, isSagaHero, poolPacks, SAGA_PACKS } from '../data/builder'
import { intentPlayer } from '../net/online'
import { newGame } from './engine'

test('deck files: RingsDB text and OCTGN .o8d', () => {
	const t = parseDeckFile('Hero (3)\nAragorn (Core Set)\nGimli (Core Set)\nLegolas (Core Set)\n\nAlly\n3x Gandalf (Core Set)\nSideboard\n1x Unexpected Courage', 'my-deck.txt')
	assert.deepEqual(t.deck.heroes.map((id) => card(id).name), ['Aragorn', 'Gimli', 'Legolas'])
	assert.equal(t.deck.cards.length, 3)
	assert.equal(card(t.deck.cards[0]).type, 'Ally')
	const o = parseDeckFile('<deck><section name="Hero"><card qty="1" id="51223bd0-ffd1-11df-a976-0801200c9001">Aragorn</card></section><section name="Ally"><card qty="2" id="nope">Gandalf</card></section></deck>', 'x.o8d')
	assert.equal(o.deck.heroes.length, 1)
	assert.deepEqual(o.deck.cards.map((id) => card(id).type), ['Ally', 'Ally'])
})

test('online: intents belong to the player whose prompt it is', () => {
	const g = newGame({ seed: 1, scenario: 'Q01.1', mode: 'normal', players: [{ name: 'A', deck: starterDeck('coreLore') }, { name: 'B', deck: starterDeck('coreSpirit') }] })
	assert.equal(intentPlayer(g, { t: 'keep', player: 1, mulligan: false }), 1)
	assert.equal(intentPlayer(g, { t: 'answer', yes: true }), 0) // the open prompt is player 0's mulligan
	assert.equal(intentPlayer(g, { t: 'manual', op: { op: 'note', text: 'x' } }), null) // card tools: anyone
})

test('deck builder: every player card of the Saga and Hobbit boxes is in the pool', () => {
	const pool = cardPool()
	for (const k of [...SAGA_PACKS, ...HOBBIT_PACKS]) {
		const want = Object.values(CARDS).filter((c) => c.pack === k && c.back === 'player' && /^(Hero|Ally|Attachment|Event)$/.test(c.type) && !/Boon|Burden/.test(c.sphere ?? ''))
		assert.ok(want.length >= 10, k)
		for (const c of want) assert.ok(pool.some((p) => p.c.id === c.id), `${c.name} (${k})`)
		assert.ok(poolPacks().includes(k), k)
	}
	const saga = pool.filter((p) => isSagaHero(p.c) && SAGA_PACKS.includes(p.c.pack)).map((p) => p.c.name)
	assert.ok(saga.includes('Frodo Baggins') && saga.includes('Aragorn'))
	assert.equal(pool.filter((p) => isSagaHero(p.c) && HOBBIT_PACKS.includes(p.c.pack)).length, 2) // a Bilbo in each box
	// reprints are folded into the original, and no campaign cards
	assert.equal(pool.filter((p) => p.c.name === 'Steward of Gondor').length, 1)
	assert.ok(!pool.some((p) => /Boon|Burden/.test(p.c.sphere ?? '')))
})

test('deck builder: the rules check', () => {
	const id = (name: string, type: string, pack: string) => Object.values(CARDS).find((c) => c.name === name && c.type === type && c.pack === pack)!.id
	for (const s of ['starterDwarves', 'starterElves', 'starterGondor', 'starterRohan']) assert.deepEqual(checkDeck(starterDeck(s)).errors, [], s)
	assert.match(checkDeck(starterDeck('coreLore')).errors.join(), /at least 50/)
	const aragorn = id('Aragorn', 'Hero', 'Core Set')
	const aragorn2 = id('Aragorn', 'Hero', 'The Watcher in the Water')
	assert.match(heroProblem([aragorn], aragorn2)!, /already/)
	assert.match(checkDeck({ heroes: [aragorn, aragorn2], cards: [] }).errors.join(), /Aragorn is in there twice/)
	const g1 = id('Gandalf', 'Ally', 'Core Set')
	const g2 = id('Gandalf', 'Ally', 'The Hobbit - Over Hill and Under Hill')
	assert.equal(cardProblem([g1, g1], g2), null)
	assert.match(cardProblem([g1, g1, g2], g2)!, /At most 3/) // by title, whatever the version
	const arrow = id('The Red Arrow', 'Attachment', 'Beneath the Sands')
	assert.match(cardProblem([arrow], arrow)!, /Only 1/)
	const feint = id('Feint', 'Event', 'Core Set')
	assert.deepEqual(checkDeck({ heroes: [aragorn], cards: [feint, g1] }).unpayable, [feint])
})

test('RingsDB: unique allies keep their own code and limit (not the Messenger of the King copy)', () => {
	const { deck, skipped } = ringsDeck({ name: 'x', heroes: { '01001': 1 }, slots: { '01001': 1, '01014': 3 } })
	assert.deepEqual(skipped, [])
	assert.deepEqual(deck.cards.map((c) => card(c).name), ['Faramir', 'Faramir', 'Faramir'])
	assert.equal(card(deck.cards[0]).limit, 3)
})

test('Saga quests: a deck that brings Frodo (Fellowship) does not get him twice', () => {
	const frodo = Object.values(CARDS).find((c) => c.name === 'Frodo Baggins' && c.pack === 'The Black Riders' && c.type === 'Hero')!.id
	const d = starterDeck('coreLeadership')
	const g = newGame({ seed: 1, scenario: 'Q0B.01', mode: 'normal', players: [{ name: 'A', deck: { ...d, heroes: [...d.heroes.slice(0, 2), frodo] } }] })
	assert.equal(Object.values(g.inst).filter((i) => card(i.id).name === 'Frodo Baggins').length, 1)
	assert.equal(g.players[0].heroes.length, 2)
})

test('decks built for a quest: legal, different, for every Saga and Hobbit quest; a pair shares no hero', () => {
	const keys = BOXES.filter((b) => /^The Hobbit$|Lord of the Rings Standalone/.test(b.name)).flatMap((b) => b.quests.map((q) => q.modes.normal))
	assert.equal(keys.length, 24)
	for (const quest of keys) {
		const ideas = deckIdeas({ quest, owned: null })
		assert.equal(ideas.length, 4, quest)
		const given = questProfile(quest).dealt
		assert.ok(given.length, `${quest} deals a hero`)
		for (const { deck, plan } of ideas) {
			assert.deepEqual(checkDeck(deck).errors, [], `${quest} ${plan.k}`)
			assert.deepEqual(checkDeck(deck).unpayable, [], `${quest} ${plan.k}`)
			for (const h of deck.heroes) assert.ok(!given.includes(card(h).name), `${quest}: ${card(h).name} is dealt by the quest`)
		}
		assert.equal(new Set(ideas.map((i) => i.deck.heroes.slice().sort().join())).size, 4, `${quest}: different heroes`)
	}
	const [a, b] = deckPair({ quest: keys[0], owned: null })
	const names = (d: { heroes: string[] }) => d.heroes.map((h) => card(h).name)
	assert.ok(!names(a.deck).some((x) => names(b.deck).includes(x)))
	assert.deepEqual([checkDeck(a.deck).errors, checkDeck(b.deck).errors], [[], []])
})

test('decks built for you only use your boxes and keep the hero you asked for', () => {
	const core = cardPool().filter((x) => x.packs.includes('Core Set')).map((x) => x.c.id)
	const gimli = cardPool().find((x) => x.c.name === 'Gimli' && x.c.type === 'Hero' && x.packs.includes('Core Set'))!.c.id
	for (const { deck } of deckIdeas({ quest: 'Q01.1', owned: ['Core Set'], heroes: [gimli] })) {
		assert.ok(deck.heroes.includes(gimli))
		for (const id of [...deck.heroes, ...deck.cards]) assert.ok(core.includes(id), card(id).name)
		assert.deepEqual(checkDeck(deck).errors, [])
	}
})
