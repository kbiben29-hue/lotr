#!/usr/bin/env node
// Downloads every Lord of the Rings LCG card:
//   - the card database of DragnCards' LotR plugin (id 1): player, encounter, quest and campaign
//     cards, typed up by the plugin's authors, plus its scenario list (every quest, easy / normal /
//     nightmare, with the cards each one uses) and the starter decks
//   - RingsDB's public card list (ringsdb.com/api/public/cards/): player card codes, used to read
//     decks imported from RingsDB, and its card text (with errata)
// Writes data/dragncards/card-db.json, data/dragncards/scenarios.json, data/dragncards/plugin.json
// and data/ringsdb/cards.json. Pictures are not stored: the game loads them from DragnCards' public
// image storage. Runs in the "Fetch cards" GitHub Action (needs internet; Node 20+).

import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')
const dnc = path.join(root, 'data', 'dragncards')
const rdb = path.join(root, 'data', 'ringsdb')
fs.mkdirSync(dnc, { recursive: true })
fs.mkdirSync(rdb, { recursive: true })
const PLUGIN = 1
const get = (url) => fetch(url, { signal: AbortSignal.timeout(120000) })
const write = (file, obj) => fs.writeFileSync(file, JSON.stringify(obj, null, '\t') + '\n')

// 1) DragnCards: a JSON string holding gzipped, base64-encoded JSON (or a local copy with --from).
let body
const from = process.argv.indexOf('--from')
if (from > 0) body = JSON.parse(fs.readFileSync(process.argv[from + 1], 'utf8'))
else {
	const res = await get(`https://dragncards.com/be/api/plugins/${PLUGIN}`)
	if (!res.ok) throw new Error(`DragnCards answered ${res.status}`)
	body = await res.json()
}
if (typeof body === 'string') body = JSON.parse(zlib.gunzipSync(Buffer.from(body, 'base64')).toString('utf8'))
if (!/lotr|lord of the rings/i.test(body.name)) throw new Error(`Plugin ${PLUGIN} is "${body.name}", not LotR`)

const tidy = (side) => {
	if (!side || !side.name || side.type == null) return null
	const o = {}
	for (const [k, v] of Object.entries(side)) if (v !== '' && v != null) o[k] = v
	return o
}
const cards = {}
for (const id of Object.keys(body.card_db).sort()) {
	const c = body.card_db[id]
	const A = tidy(c.A)
	if (!A) continue
	cards[id] = { A }
	const B = tidy(c.B)
	if (B) cards[id].B = B
}
write(path.join(dnc, 'card-db.json'), cards)

// scenarios: the plugin's deck menu (box → quest → easy / normal / nightmare) and the card lists
const gd = body.game_def
const label = (s) => String(s || '').replace(/^id:/, '')
const boxes = []
for (const sub of gd.deckMenu.subMenus) {
	if (sub.deckLists && !sub.subMenus) continue // Player starter decks (below)
	const box = { name: label(sub.label), quests: [] }
	for (const q of sub.subMenus || []) {
		const modes = {}
		for (const dl of q.deckLists || []) modes[label(dl.label)] = dl.deckListId
		box.quests.push({ name: label(q.label), modes })
	}
	if (box.quests.length) boxes.push(box)
}
const decks = {}
for (const [k, v] of Object.entries(gd.preBuiltDecks)) decks[k] = { label: label(v.label), cards: v.cards.map((c) => ({ id: c.databaseId, n: c.quantity, to: c.loadGroupId })) }
const backs = {}
for (const [k, v] of Object.entries(gd.cardBacks || {})) if (v?.sideA?.imageUrl || v?.imageUrl) backs[k] = v.sideA?.imageUrl || v.imageUrl
write(path.join(dnc, 'scenarios.json'), { boxes, decks, backs, imageUrlPrefix: gd.imageUrlPrefix?.English || gd.imageUrlPrefix?.Default })
write(path.join(dnc, 'plugin.json'), { id: PLUGIN, name: body.name, version: body.version, cards: Object.keys(cards).length, fetched: new Date().toISOString() })
console.log(`DragnCards: ${Object.keys(cards).length} cards, ${boxes.length} boxes, ${Object.keys(decks).length} decks (plugin version ${body.version})`)

// 2) RingsDB player cards
const r = await get('https://ringsdb.com/api/public/cards/')
if (!r.ok) throw new Error(`RingsDB answered ${r.status}`)
const rings = (await r.json()).map((c) => ({
	code: c.code,
	octgnid: c.octgnid,
	name: c.name,
	pack: c.pack_name,
	type: c.type_code,
	sphere: c.sphere_code,
	text: c.text,
	limit: c.deck_limit,
	img: c.imagesrc,
}))
write(path.join(rdb, 'cards.json'), rings)
console.log(`RingsDB: ${rings.length} player cards`)
