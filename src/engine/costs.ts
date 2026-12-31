// Reads what you pay for an ability ("Exhaust a Ranger character and raise your threat by 1") into steps the engine
// can check (`canPay` in engine.ts) and run. null = not understood (asked for by hand).
import { filterOf, type Ref, type Step } from './dsl'

const NUM: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10 }
const bare = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’`]/g, "'")
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function readCost(cost: string, name: string): Step[] | null {
	// Tale of Tinúviel: who exhausts depends on who readies, so the effect does both
	if (name === 'Tale of Tinúviel') return []
	const key = `${name}|${cost}`
	const hit = memo.get(key)
	if (hit !== undefined) return hit && structuredClone(hit)
	let t = bare(cost).replace(/~(?=[A-Z])/g, '').trim().replace(/\.$/, '').replace(/\s+/g, ' ').replace(/^choose and (?=discard\b)/i, '')
	for (const nm of [bare(name), bare(name).split(/ [Oo]f /)[0]]) if (nm.length > 2) t = t.replace(new RegExp(`(?:\\bthe )?(?<![\\w])${esc(nm)}(?![\\w])`, 'gi'), 'this')
	t = t.replace(/\b(him|her|himself|herself|itself|it)\b(?!s?\w)/g, 'this')
	// Livery of the Tower: X is picked, and paid, by the effect itself
	if (name === 'Livery of the Tower' && /^spend X resources from attached hero's pool$/i.test(bare(cost).trim().replace(/\.$/, ''))) return []
	// To the Sea, to the Sea!: the cards are picked, and discarded, by the effect itself
	if (/^exhaust this and discard X cards from your hand$/i.test(t)) return [{ s: 'exhaust', to: { r: 'self' } }]
	// Dúnedain Pipe; Keen Longbow
	if (/^exhaust this and place a card from your hand on the bottom of your deck$/i.test(t)) return [{ s: 'exhaust', to: { r: 'self' } }, { s: 'ally', do: 'pipeUnder' }]
	if (/^discard up to 3 cards from your hand$/i.test(t)) return [{ s: 'ally', do: 'longbowPay' }]
	const out: Step[] = []
	let ok = true
	// Backtrack
	if (/^remove X progress from the main quest$/i.test(t)) return [{ s: 'spe', do: 'backPay' }]
	// "Exhaust X and Y" / "Exhaust and discard X" / "Spend 1 resource and discard X"
	const both = /^exhaust and discard (.+)$/i.exec(t)
	if (both) t = `exhaust ${both[1]} and discard ${both[1]}`
	let verb = ''
	for (const part0 of t.split(/(?:,? and |, )(?=(?:exhaust|discard|raise|spend|pay|return|remove|deal|reduce|this\b|attached\b|galadriel|elrond|its |an? (?:weapon|staff)))/i)) {
		let part = part0.trim()
		const v = /^(exhaust|discard|raise|spend|pay|return|remove|deal|reduce)\b/i.exec(part)
		if (v) verb = v[1].toLowerCase()
		else part = `${verb} ${part}`
		const s = one(part)
		if (!s) {
			ok = false
			break
		}
		out.push(...s)
	}
	// Athelas: "Discard this and exhaust attached character": it goes last, while it still has a host
	if (out.length === 2 && out[0].s === 'discard' && out[0].to.r === 'self' && 'to' in out[1] && typeof out[1].to === 'object' && 'r' in out[1].to && out[1].to.r === 'attached') out.reverse()
	const r = ok && out.length ? out : null
	memo.set(key, r)
	return r && structuredClone(r)
}
const memo = new Map<string, Step[] | null>()

function refOf(s: string): Ref | null {
	const t = s.trim().replace(/^the /i, '')
	if (/^this( card| ally| hero| character| attachment)?$/i.test(t)) return { r: 'self' }
	if (/^attached (hero|character|ally)$/i.test(t)) return { r: 'attached' }
	if (/^One Ring$/i.test(t)) return { r: 'named', name: 'The One Ring' }
	const m = /^(an?|one|two|three|\d+) (.+)$/i.exec(t)
	if (!m) return /^[A-Z][\w' -]+$/.test(t) && !/ and [a-z]/.test(t) ? { r: 'named', name: t } : null
	const f = filterOf('a ' + m[2].replace(/ with the ranged keyword$/, ' with ranged').replace(/^(\[\w+\]) /, '').replace(/ from play$/, ''), { name: '', players: 1 })
	if (!f || f.type === 'card' || f.type === 'event') return null
	const sp = /^\[(\w+)\] /.exec(m[2])
	if (sp) f.sphere = sp[1][0].toUpperCase() + sp[1].slice(1)
	// what you pay with is yours ("exhaust a hero")
	if (!f.ctl && f.zone === undefined) f.ctl = 'you'
	return { r: 'choose', f, n: NUM[m[1].toLowerCase()] ?? Number(m[1]) }
}
function one(p: string): Step[] | null {
	let m: RegExpExecArray | null
	const t = p.replace(/ from play$/i, '')
	// Island Amid Perils: its printed cost is remembered
	if (/^return a silvan ally you control to your hand$/i.test(t)) return [{ s: 'spe', do: 'islandPay' }]
	// Hail of Stones, Goblin-cleaver
	if (/^exhaust X characters$/i.test(t)) return [{ s: 'tev', do: 'hail' }]
	if (/^exhaust a weapon card attached to a hero you control$/i.test(t)) return [{ s: 'tev', do: 'weapon' }]
	// Sterner than Steel, Swift and Strong (which card is known only when it is offered)
	if (/^exhaust a weapon or armor card attached to the defending character$/i.test(t)) return [{ s: 'tev', do: 'steel' }]
	if (/^exhaust a weapon(?: card)? attached to that character$/i.test(t)) return [{ s: 'tev', do: 'swiftPay' }]
	// one of several copies the players may have (Breaking Isengard)
	if ((m = /^exhaust (Ent of Fangorn)$/i.exec(t))) return [{ s: 'exhaust', to: { r: 'choose', f: { type: 'character', name: m[1], ctl: 'you' }, n: 1 } }]
	// Foe-hammer: which hero is known only when it is offered (collect() in engine.ts)
	if (/^exhaust a weapon card attached to that hero$/i.test(t)) return [{ s: 'gondor', do: 'foehammer' }]
	// Blocked Tunnel
	if ((m = /^exhaust an? character with an? (\w+) attachment$/i.exec(t))) return [{ s: 'exhaust', to: { r: 'choose', f: { type: 'character', ctl: 'you', with: { trait: m[1] } }, n: 1 } }]
	if ((m = /^discard (\d+) random cards? from each player's hand$/i.exec(t))) return [{ s: 'discardRandom', who: 'each', n: Number(m[1]) }]
	// Zigil Miner: the number is named as it happens
	if (/^exhaust this and name a number$/i.test(t)) return [{ s: 'exhaust', to: { r: 'self' } }]
	// Faramir
	if (/^return an enemy engaged with you to the staging area$/i.test(t)) return [{ s: 'toStaging', to: { r: 'choose', f: { type: 'enemy', zone: 'engaged', ctl: 'you' }, n: 1 } }]
	// Fastred: once the attack is over
	if (/^return that enemy to the staging area$/i.test(t)) return [{ s: 'after', then: [{ s: 'toStaging', to: { r: 'attacker' } }] }]
	// Landroval
	if (/^return (?:this|landroval) to (?:his|its) owner's hand$/i.test(t)) return [{ s: 'toHand', to: { r: 'self' } }]
	// Wiglaf
	if (/^exhaust an attachment on this$/i.test(t)) return [{ s: 'ally', do: 'wiglafPay' }]
	if ((m = /^exhaust (.+)$/i.exec(t))) {
		const to = refOf(m[1])
		return to && [{ s: 'exhaust', to }]
	}
	if ((m = /^(?:spend|pay) (\d+) (?:\[(\w+)\] )?resources?(?: from (.+?)(?:'s|s')?(?: resource)? pools?)?$/i.exec(t))) {
		const from = m[3]?.toLowerCase()
		const n = Number(m[1])
		const sphere = m[2] && m[2][0].toUpperCase() + m[2].slice(1).toLowerCase()
		if (!from || /^(a hero|your heroes|a hero you control)$/.test(from)) return [{ s: 'pay', n, ...(sphere ? { sphere } : {}) }]
		if (/^(this|his|its|this hero|attached hero|the attached hero|attached character|that hero|your hero)$/.test(from)) return [{ s: 'spend', n }]
		return null
	}
	if ((m = /^raise each player's threat by (\d+)$/i.exec(t))) return [{ s: 'threat', who: 'each', n: Number(m[1]) }]
	if ((m = /^reduce your threat by (\d+)$/i.exec(t))) return [{ s: 'threat', who: 'you', n: -Number(m[1]) }]
	if ((m = /^discard (\d+) resources? from (?:your hero|this|attached hero|his|its)(?:'s)?(?: resource)? pool$/i.exec(t))) return [{ s: 'spend', n: Number(m[1]) }]
	if ((m = /^(?:spend|pay) (\d+) resources? from a hero you control$/i.exec(t))) return [{ s: 'pay', n: Number(m[1]) }]
	if ((m = /^raise your threat by (\d+)$/i.exec(t))) return [{ s: 'threat', who: 'you', n: Number(m[1]) }]
	if ((m = /^discard (an?|\d+) (?:(.+?) )?cards? from your hand(?: at random)?$/i.exec(t))) {
		const n = NUM[m[1].toLowerCase()] ?? Number(m[1])
		if (/at random/i.test(t) || /^random$/i.test(m[2] ?? '')) return [{ s: 'discardRandom', who: 'you', n }]
		const what = m[2]?.trim()
		if (what && !/^[\w' ]+$/.test(what)) return null
		return [{ s: 'discardHand', who: 'you', n, ...(what ? { what } : {}) }]
	}
	if ((m = /^discard (?:the top (?:(\d+|two|three) )?cards? (?:of|from) your deck|(\d+) cards from the top of your deck)$/i.exec(t))) return [{ s: 'discardTop', who: 'you', n: NUM[(m[1] ?? m[2] ?? '1').toLowerCase()] ?? 1 }]
	if ((m = /^(?:remove this from the game|remove Book of Eldacar from the game)$/i.exec(t))) return [{ s: 'discard', to: { r: 'self' }, gone: true }]
	if ((m = /^remove (\d+) progress(?: tokens?)? from (.+)$/i.exec(t))) {
		const to: Ref | null = /^this( cave| location)?$/i.test(m[2]) ? { r: 'self' } : /^this stage|this quest|the (main|current) quest$/i.test(m[2]) ? { r: 'quest' } : refOf(m[2])
		return to && [{ s: 'unprogress', to, n: Number(m[1]) }]
	}
	if ((m = /^discard (.+)$/i.exec(t)) && !/resource|shadow|up\b|all\b|each\b/i.test(m[1])) {
		const to = refOf(m[1])
		return to && [{ s: 'discard', to }]
	}
	if ((m = /^return (.+) to (?:your|its owner's|his|her) hand$/i.exec(t))) {
		const to = refOf(m[1])
		return to && [{ s: 'toHand', to }]
	}
	if ((m = /^deal (\d+) damage to (.+)$/i.exec(t))) {
		const to = refOf(m[2])
		return to && [{ s: 'damage', to, n: Number(m[1]) }]
	}
	return null
}
