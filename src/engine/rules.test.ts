import { test } from 'node:test'
import assert from 'node:assert/strict'
import { card, CARDS, starterDeck } from '../data/data'
import { botMove } from './bot'
import { readAttach, readConstant, readPlayIf } from './constants'
import { attachTargetOk, cantPlay, costOf, hasKw, heroes, newGame, questPoints, stat, traitsOf, tryApply } from './engine'
import { abilitiesOf, barred, forbidden } from './rules'
import { plain } from './text'
import type { Game, Zone } from './types'

const find = (name: string, type: string, text?: RegExp) => {
	const c = Object.values(CARDS).find((c) => c.name === name && c.type === type && (!text || text.test(c.text ?? '')))
	assert.ok(c, name)
	return c.id
}
function table(deck = 'coreLeadership'): Game {
	let g = newGame({ seed: 5, scenario: 'Q01.1', mode: 'normal', players: [{ name: 'A', deck: starterDeck(deck) }] })
	while (g.phase !== 'planning' || g.queue.length) g = tryApply(g, botMove(g)!).g
	return g
}
const put = (g: Game, id: string, zone: Zone, ctl: number | null = null, attachedTo: number | null = null) => {
	const uid = g.next++
	g.inst[uid] = { uid, id, side: 'A', zone, ctl, owner: ctl, exhausted: false, damage: 0, progress: 0, res: 0, attachedTo, shadows: [], mods: [], enc: ctl == null }
	return uid
}
const hero = (g: Game, name: string) => heroes(g, 0).find((h) => card(h.id).name === name)!.uid

test('always-on wordings', () => {
	const ok = (s: string) => readConstant(s, 'Bob')
	for (const s of [
		'Each Dwarf character you control gets +1 [willpower].',
		'While Bob is in the staging area, it gains: "Forced: After an enemy engages you, raise your threat by 1."',
		'X is 3 plus 2[pp].',
		'Bob gets +1 [threat] for each resource on it.',
		'Cannot have attachments.',
		'While Bob is the active location, enemies cannot be optionally engaged.',
		'Attached hero gets +1 [attack] (+2 [attack] if your threat is 40 or higher).',
		'Reduce the cost to play Bob by 1 for each hero you control with a printed [lore] resource icon.',
		'Progress cannot be placed on Bob while it is in the staging area.',
	])
		assert.ok(ok(s), s)
	assert.equal(ok('Bob whistles a merry tune.'), null)
	assert.equal(readAttach('Attach to a [lore] or Noldor hero.')!.length, 2)
	assert.ok('has' in readPlayIf('Play only if you control a Noldor or Silvan hero.')!)
})

test('Dáin Ironfoot: Dwarves get +1 attack and willpower only while he is ready', () => {
	const g = table()
	const d = put(g, find('Dáin Ironfoot', 'Hero', /Dwarf/), 'play', 0)
	const gl = hero(g, 'Glóin')
	const was = card(g.inst[gl].id)
	assert.equal(stat(g, gl, 'will'), Number(was.will) + 1)
	assert.equal(stat(g, hero(g, 'Aragorn'), 'will'), Number(card(g.inst[hero(g, 'Aragorn')].id).will))
	g.inst[d].exhausted = true
	assert.equal(stat(g, gl, 'will'), was.will)
})

test('attachments: stats, traits, icons, restricted, spheres', () => {
	const g = table()
	const a = hero(g, 'Aragorn')
	const gl = hero(g, 'Glóin')
	put(g, find('Steward of Gondor', 'Attachment'), 'attached', 0, gl)
	assert.ok(traitsOf(g, gl).includes('Gondor'))
	put(g, find('Celebrían\'s Stone', 'Attachment'), 'attached', 0, a)
	assert.equal(stat(g, a, 'will'), Number(card(g.inst[a].id).will) + 2)
	const axe = find('Dwarven Axe', 'Attachment')
	assert.equal(attachTargetOk(g, axe, gl, 0), null)
	put(g, axe, 'attached', 0, gl)
	put(g, axe, 'attached', 0, gl)
	assert.match(attachTargetOk(g, axe, gl, 0)!, /2 restricted/)
	assert.match(attachTargetOk(g, find('Vilya', 'Attachment'), a, 0)!, /Elrond/)
	assert.match(attachTargetOk(g, find('Silver Circlet', 'Attachment'), a, 0)!, /spirit/i)
})

test('X on encounter cards, text gained in the staging area, immunity, forbidden actions', () => {
	const g = table()
	const orcs = Object.values(CARDS).find((c) => /Enemy/.test(c.type) && c.hp === 'X' && /X is 5 plus 4\[pp\]/.test(plain(c.text)))!
	assert.equal(stat(g, put(g, orcs.id, 'staging'), 'hp'), 9)
	const loc = Object.values(CARDS).find((c) => c.type === 'Location' && /is in the staging area, it gains: "Forced: /.test(plain(c.text)))!
	const u = put(g, loc.id, 'staging')
	const n = abilitiesOf(g, u).filter((a) => a.kind === 'forced').length
	assert.ok(n >= 1)
	g.inst[u].zone = 'active'
	assert.equal(abilitiesOf(g, u).filter((a) => a.kind === 'forced').length, n - 1)
	const no = Object.values(CARDS).find((c) => c.type === 'Enemy' && /(^|\. )Cannot be optionally engaged\./.test(plain(c.text)))!
	assert.ok(forbidden(g, 'optEngage', put(g, no.id, 'staging')))
	assert.equal(barred(g, 'draw', 0), false)
	assert.ok(questPoints(g, g.quest!)! > 0)
})

test('Secrecy makes a card cheaper at 20 threat or less', () => {
	const g = table('coreSpirit')
	const c = Object.values(CARDS).find((c) => c.back === 'player' && /Secrecy 2/.test(`${c.kw} ${c.text}`) && typeof c.cost === 'number' && c.cost >= 2)!
	g.players[0].threat = 25
	assert.equal(costOf(g, 0, c.id), c.cost)
	g.players[0].threat = 20
	assert.equal(costOf(g, 0, c.id), Number(c.cost) - 2)
	void cantPlay
	void hasKw
})

test('Caught in a Web: the text in quotes works once it is attached', () => {
	const g = table()
	const a = hero(g, 'Aragorn')
	const id = Object.values(CARDS).find((c) => c.type === 'Treachery' && /Counts as a Condition attachment with the text: "Attached (hero|character) gets -\d/.test(plain(c.text)))!.id
	const s = /gets -(\d) \[(\w+)\]/.exec(plain(card(id).text))!
	const k = ({ willpower: 'will', attack: 'atk', defense: 'def' } as const)[s[2] as 'attack']
	const was = stat(g, a, k)
	const u = put(g, id, 'attached', null, a)
	assert.equal(stat(g, a, k), Math.max(0, was - Number(s[1])))
	g.inst[u].zone = 'staging'
	assert.equal(stat(g, a, k), was)
})
