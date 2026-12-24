import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseJoinCode } from './online'

test('a pasted invite link or bare code gives the game code', () => {
	assert.equal(parseJoinCode('https://kbiben29-hue.github.io/lotr/?join=abcd2345'), 'abcd2345')
	assert.equal(parseJoinCode('Join my game: https://kbiben29-hue.github.io/lotr/?net=local&join=abcd2345 '), 'abcd2345')
	assert.equal(parseJoinCode(' ABCD2345 '), 'abcd2345')
	assert.equal(parseJoinCode('https://example.com/'), null)
	assert.equal(parseJoinCode(''), null)
})
