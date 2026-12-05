import { test } from 'node:test'
import assert from 'node:assert/strict'
import { card, parseDeckFile, starterDeck } from '../data/data'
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
