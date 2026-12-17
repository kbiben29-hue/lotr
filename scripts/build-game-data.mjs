#!/usr/bin/env node
// Compacts the card data into src/data/game.json, the file the game reads:
//   cards     — every card (both sides), keyed by DragnCards id (= RingsDB "octgnid")
//   boxes     — scenario menu: box → quest → { easy, normal, nightmare } deck keys
//   decks     — every scenario (quest deck, encounter deck, staging area, set-aside…) and starter deck
//   codes     — RingsDB card code → card id (to read imported decks)
// Player card text comes from RingsDB where it has the card (it carries errata), otherwise DragnCards.

import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')
const read = (f) => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'))
const db = read('data/dragncards/card-db.json')
const sc = read('data/dragncards/scenarios.json')
const rings = read('data/ringsdb/cards.json')

// RingsDB lists 100 unique allies a second time as "(MotK)" heroes, for the Messenger of the King contract, with the
// ally's own octgnid: those rows must not replace the ally (its code, its limit of 3).
const byOctgn = new Map()
const codesOf = new Map()
for (const c of rings) {
	if (!c.octgnid || c.name.startsWith('(MotK)')) continue
	const k = c.octgnid.toLowerCase()
	if (!byOctgn.has(k)) byOctgn.set(k, c)
	codesOf.set(k, [...(codesOf.get(k) ?? []), c.code])
}
const num = (v) => {
	if (v == null || v === '') return undefined
	if (/^-?\d+$/.test(String(v).trim())) return Number(v)
	return String(v).trim() // X, -, *
}
const clean = (t) =>
	t == null
		? undefined
		: String(t)
				.replace(/\r/g, '')
				.replace(/<\/?(p|cite)[^>]*>/g, '')
				.replace(/\s{3,}/g, '  ')
				.trim() || undefined

function side(s, id) {
	if (!s) return undefined
	const o = {
		name: s.name,
		type: s.type,
		img: s.imageUrl,
	}
	const put = (k, v) => {
		if (v !== undefined && v !== null && v !== '') o[k] = v
	}
	put('sphere', s.sphere)
	put('cost', num(s.cost))
	put('threat', num(s.threat))
	put('will', num(s.willpower))
	put('atk', num(s.attack))
	put('def', num(s.defense))
	put('hp', num(s.hitPoints))
	put('eng', num(s.engagementCost))
	put('qp', num(s.questPoints))
	put('vp', num(s.victoryPoints))
	put('traits', clean(s.traits))
	put('kw', clean(s.keywords))
	put('text', clean(s.text))
	put('shadow', clean(s.shadow))
	if (s.unique === '1' || s.unique === 1 || s.unique === true) o.unique = true
	return o
}

const cards = {}
const codes = {}
for (const [id, c] of Object.entries(db)) {
	const A = side(c.A, id)
	const d = { id, ...A, set: c.A.encounterSet || undefined, pack: c.A.packName, back: c.A.cardBack === 'player' ? 'player' : c.A.cardBack === 'encounter' ? 'encounter' : 'multi', n: Number(c.A.numberInPack) || undefined }
	const r = byOctgn.get(id.toLowerCase())
	if (r) {
		for (const code of codesOf.get(id.toLowerCase())) codes[code] = id
		d.code = r.code
		if (r.text) d.text = clean(r.text)
		if (r.limit) d.limit = r.limit
	}
	if (c.B && c.A.cardBack === 'multi_sided' && c.B.type) d.B = side(c.B, id)
	for (const k of Object.keys(d)) if (d[k] === undefined) delete d[k]
	cards[id] = d
}

// decks: compact card lists [id, n, where]
const decks = {}
for (const [k, v] of Object.entries(sc.decks)) decks[k] = { label: v.label, cards: v.cards.filter((c) => cards[c.id]).map((c) => [c.id, c.n, c.to]) }

const out = { img: sc.imageUrlPrefix, backs: sc.backs, boxes: sc.boxes, decks, codes, cards }
fs.writeFileSync(path.join(root, 'src/data/game.json'), JSON.stringify(out))
const kb = Math.round(fs.statSync(path.join(root, 'src/data/game.json')).size / 1024)
console.log(`game.json: ${Object.keys(cards).length} cards, ${Object.keys(decks).length} decks, ${Object.keys(codes).length} RingsDB codes, ${kb} KB`)
