// The general sentence reader behind dsl.ts: "Each player must choose and discard 1 ally he controls" is read as
// "for each player: discard 1 ally you control". One imperative ("you") grammar, whoever the sentence is about.
import { isTrait, acts, amount, condition, count, effects, filter, isCardName, target, type Amount, type C, type Tally } from './constants'
import { readCost } from './costs'
import { filterOf, type Ctx, type Filter, type Ref, type Step, type Who } from './dsl'

const NUM: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, ten: 10, another: 1, 'an additional': 1 }
const WHO: [RegExp, Who][] = [
	[/^(?:each|every) player(?: in turn order)?(?: \(starting with the first player\))?,? /i, 'each'],
	[/^(?:the )?(?:first|1st) player /i, 'first'],
	[/^(?:the )?defending player /i, 'defending'],
	[/^(?:the )?(?:engaged player|player engaged with this(?: enemy)?) /i, 'you'],
	[/^that player /i, 'that'],
	[/^(?:the )?player with the highest threat(?: level)? /i, 'highest'],
	[/^each other player /i, 'eachOther'],
	[/^you /i, 'you'],
]
/** "discards" → "discard", "his hand" → "your hand". */
function toYou(s: string): string {
	return s
		.replace(/^(?:must|may) /i, '')
		.replace(/^(\w+?)(?:es|s)\b/i, (m, v) => VERB3[m.toLowerCase()] ?? v)
		.replace(/, (reveals) it, and /gi, ', reveal it, and ')
		.replace(/ and (\w+s)\b/gi, (m, v) => (VERB3[v.toLowerCase()] ? ` and ${VERB3[v.toLowerCase()]}` : m))
		.replace(/\b(?:he or she|he|she|they|that player) (?:controls?|owns?)\b/gi, 'you control')
		.replace(/\b(?:controlled by|under the control of) that player\b/gi, 'you control')
		.replace(/\b(?:his or her|his|their|that player's)\b/gi, 'your')
		.replace(/\bengaged with (?:him or her|him|them|that player)\b/gi, 'engaged with you')
}
const VERB3: Record<string, string> = Object.fromEntries(
	['discard', 'raise', 'reduce', 'lower', 'draw', 'deal', 'exhaust', 'ready', 'choose', 'return', 'place', 'remove', 'add', 'reveal', 'search', 'put', 'take', 'lose', 'assign', 'attach', 'heal', 'shuffle', 'move', 'spend', 'engage', 'look', 'gain', 'claim', 'sacrifice'].map((v) => [/(s|sh|ch|x)$/.test(v) ? v + 'es' : /[^aeiou]y$/.test(v) ? v.slice(0, -1) + 'ies' : v + 's', v]),
)

/** A number, X, or "all". */
type N = number | Amount
function nOf(s: string, x: Amount | null): N | null {
	const t = s.trim().toLowerCase()
	if (t === 'x') return x
	const k = NUM[t] ?? (/^\d+$/.test(t) ? Number(t) : null)
	return k
}
const NW = '(\\d+|x|an?|one|two|three|four|five|six|another|an additional)'

export function ref(s0: string, ctx: Ctx, k: number | null = null): Ref | null {
	const s = s0.trim().replace(/\.$/, '').replace(/ \(if able\)$|,? if able$/i, '')
	if (/^(?:the )?attacking enemy$|^this attacker$/i.test(s)) return { r: 'attacker' }
	if (/^(?:the )?defending character$/i.test(s)) return { r: 'defender' }
	if (/^(this|it|him|her|here|itself)$|^this (enemy|location|card|ally|character|hero|objective|side quest)$/i.test(s)) return /^(it|him|her)$/i.test(s) ? (ctx.shadow ? { r: 'attacker' } : { r: 'it' }) : { r: 'self' }
	if (/^(that|those|the chosen|the same|each of those|these) [\w'-]+$|^them$/i.test(s)) return { r: 'that' }
	if (/^(?:the )?attached (hero|character|ally|enemy|location)$/i.test(s)) return { r: 'attached' }
	if (/^each active location$/i.test(s)) return { r: 'active', each: true }
	if (/^(?:the |an )?active location$/i.test(s)) return { r: 'active' }
	if (/^(?:the )?ring-bearer$/i.test(s)) return { r: 'ringBearer' }
	const st = /^stage (\d)[AB]?$/i.exec(s)
	if (st) return { r: 'stage', n: Number(st[1]) }
	if (/^one of (?:your|his) hero(?:es|'s|es'|s')?$/i.test(s)) return { r: 'choose', f: { type: 'hero', ctl: 'you' }, n: 1 }
	if (/^(?:the )?(?:current|main) quest(?: card)?$|^this (?:stage|quest)(?: card)?$|^the current main quest$/i.test(s)) return { r: 'quest' }
	const most = /^(?:the |a |an )?(.+?) with the (highest|lowest|most|fewest) (?:printed )?(\[\w+\]|(?:printed )?cost|resources|attachments|engagement cost|(?:remaining )?hit points|poison(?: tokens?)?(?: attached)?)( .+)?$/i.exec(s) ?? ((q) => (q ? [q[0], q[3], q[1], q[2], ''] : null))(/^the (highest|lowest) (\[\w+\]|cost|engagement cost) (.+)$/i.exec(s))
	if (most && !/^each|^all/i.test(s)) {
		const f = filter('a ' + most[1] + (most[4] ?? ''))
		const w = most[3].toLowerCase().replace(/^(printed|remaining) /, '').replace(/^poison.*/, 'poison')
		return f && { r: 'most', f, stat: ({ '[willpower]': 'will', '[attack]': 'atk', '[defense]': 'def', '[threat]': 'threat', cost: 'cost', resources: 'res', attachments: 'atts', poison: 'poison', 'engagement cost': 'eng', 'hit points': 'hp' } as const)[w] ?? 'cost', ...(/lowest|fewest/i.test(most[2]) ? { low: true } : {}), ...(/ printed /i.test(s) ? { printed: true } : {}) }
	}
	const each = /^(?:each|all|every|all of the) (.+)$/i.exec(s)
	if (each) {
		const two = /^enemy and (?:each )?location(.*)$/i.exec(each[1])
		const f = two ? filter(`a card${two[1]}`) : filter('a ' + each[1])
		return f ? { r: 'each', f } : null
	}
	const m = /^(?:any |up to )?(\d+|an?|any|one|two|three|four|another) (.+)$/i.exec(s)
	if (m) {
		const f = filterOf('a ' + m[2], ctx)
		const n = NUM[m[1].toLowerCase()] ?? (m[1].toLowerCase() === 'any' ? 1 : Number(m[1]))
		if (f) return { r: 'choose', f: m[1].toLowerCase() === 'another' ? { ...f, other: true } : f, n }
	}
	if (k) {
		const f = filterOf('a ' + s, ctx)
		if (f) return { r: 'choose', f, n: k }
	}
	// a card naming itself ("engage Fell Rider") means this one, not the first copy found
	if (ctx.name && s.toLowerCase().replace(/^the /, '') === ctx.name.toLowerCase().replace(/^the /, '')) return { r: 'self' }
	return isCardName(s) ? { r: 'named', name: s.replace(/^the /i, '') } : null
}
/** What to look for in a deck: "an Orc enemy", "a location". */
const what = (s: string) => {
	const t = s.trim().replace(/^(?:\d+|an?|any|one) /i, '').replace(/ cards?$/i, '')
	return filter('a ' + t) ?? (isCardName(t) ? ({ type: 'card', name: t } as Filter) : null)
}

export function readGeneral(t0: string, ctx: Ctx, again: (t: string) => Step[] | null): Step[] | null {
	let t = t0.trim().replace(/\.$/, '').replace(/^(?:then|immediately),? /i, '').replace(/,? if able$|,? \(if able\)$/i, '').replace(/^if able, /i, '')
	if (!t) return []
	let m: RegExpExecArray | null
	// wait for the attack to end
	if ((m = /^if this attack (destroys|damages|deals (?:any )?damage to|deals (?:at least 1|any|any amount of) damage|deals no damage)(?: (?:an?|any|1 or more|at least 1))? ?(character|ally|hero|enemy|allies|characters)?(?: you control)?,? (.+)$/i.exec(t))) {
		const then = again(cap(m[3]))
		if (!then) return null
		const one = m[2]?.toLowerCase().replace('allies', 'ally').replace('characters', 'character') as 'character' | undefined
		if (/^deals no/i.test(m[1])) return [{ s: 'after', kill: 'nodamage', then }]
		if (!/^destroys/i.test(m[1])) return [{ s: 'after', kill: 'damage', then }]
		return one ? [{ s: 'after', kill: one, then }] : null
	}
	if ((m = /^after (?:this attack(?: resolves)?|the attack|it attacks),? (.+)$/i.exec(t)) || (m = /^(.+?) after (?:this attack(?: resolves)?|it attacks)$/i.exec(t))) {
		const then = again(cap(m[1]))
		return then && [{ s: 'after', then }]
	}
	// "Discard an ally to travel here" is the Travel cost itself
	t = t.replace(/,? (?:in order )?to travel (?:here|to this(?: location)?)(?=$|, where X is)/i, '')
	// "assign damage among … equal to the number of …"
	if ((m = /^(.*\b(?:assigns?|deals?)) damage (among .+?|to .+?) equal to (.+)$/i.exec(t))) t = `${m[1]} X damage ${m[2]}, where X is ${m[3]}`
	// conditions the game can check by itself
	if ((m = /^(?:if|while) /i.exec(t))) {
		for (let i = t.indexOf(', '); i > 0; i = t.indexOf(', ', i + 2)) {
			const c = cond(t.slice(m[0].length, i))
			if (!c) continue
			const then = again(t.slice(i + 2))
			if (then) return [{ s: 'when', cond: c, then }]
		}
		return null
	}
	if ((m = /^(.+?) (if|unless) ([^,]+)$/i.exec(t)) && !/"/.test(t)) {
		const c = cond(m[3])
		if (c && (m[2].toLowerCase() === 'if' || c.length === 1)) {
			const then = again(m[1])
			if (then) return [{ s: 'when', cond: m[2].toLowerCase() === 'if' ? c : [{ ...c[0], not: !c[0].not }], then }]
		}
	}
	// "If he fails this test, raise his threat by 3"
	// lasting effects: "Until the end of the round, that enemy cannot take damage."
	const span = /^until the end of the (phase|round|game),? (.+)$/i.exec(t) ?? (/^(.+?) (?:until the end|for the remainder) of the (phase|round|game)$/i.exec(t) && ((x) => [x[0], x[2], x[1]] as unknown as RegExpExecArray)(/^(.+?) (?:until the end|for the remainder) of the (phase|round|game)$/i.exec(t)!))
	if (span) {
		const until = span[1].toLowerCase() as 'phase'
		const s = lasting(span[2], until, ctx)
		if (s) return s
	}
	const now = /^(.+?) this (phase|round)$/i.exec(t)
	if (now && / (?:gets?|gains?|cannot|does not|do not) /.test(t)) {
		const s = lasting(now[1], now[2].toLowerCase() as 'phase', ctx)
		if (s) return s
	}
	const forThis = /^(.+?) (?:for|during) this attack$/i.exec(t) ?? (ctx.shadow && / (?:gets|gains|cannot|does not) /.test(t) ? [t, t] : null)
	if (forThis) {
		const s = lasting(forThis[1], 'phase', ctx)
		if (s) return s
	}
	// "gets +X [threat] until the end of the round, where X is …"
	if ((m = /^(.+?) until the end of the (phase|round), (where X is .+)$/i.exec(t))) return again(`Until the end of the ${m[2]}, ${m[1]}, ${m[3]}`)
	// who does it
	for (const [re, who] of WHO) {
		if (!(m = re.exec(t))) continue
		const rest = t.slice(m[0].length)
		if (/^(?:controls?|is|are|has|have|cannot|with)\b/i.test(rest)) break
		const optional = /^may /i.test(rest)
		const pay = /^may ((?:exhaust|discard|raise|spend|pay|return|remove|deal|reduce) .+?) (?:in order )?to (.+)$/i.exec(rest)
		if (pay && !/ to $/.test(pay[1])) {
			const you = toYou(pay[1])
			const cost = readCost(you, ctx.name)
			const then = cost && again(cap(toYou(pay[2])))
			if (cost && then) {
				const b: Step = { s: 'buy', cost, text: rest.replace(/^may /i, ''), then }
				return who === 'you' ? [b] : [{ s: 'perPlayer', who, steps: [b] }]
			}
		}
		let body = toYou(rest)
		// the choice belongs to the player: "choose: either A, or B"
		const steps = again(body[0].toUpperCase() + body.slice(1))
		if (!steps) return null
		const inner: Step[] = optional ? [{ s: 'if', cond: `__may:${rest.replace(/^may /i, '')}`, then: steps }] : steps
		return who === 'you' ? inner : [{ s: 'perPlayer', who, steps: inner }]
	}
	return imperative(t, ctx, again)
}
function cond(s: string): C[] | null {
	const t = s.trim()
	let c: RegExpExecArray | null
	if (/^it was engaged this round$/i.test(t)) return [{ x: { c: 'fighter', who: 'attacker', s: 'fresh' } }]
	if ((c = /^no (\w+ enemy|enemy|location) is in the staging area$/i.exec(t))) {
		const f = filter(`a ${c[1]} in the staging area`)
		if (f) return [{ x: { c: 'count', of: { o: 'cards', f }, op: '<=', n: 0 } }]
	}
	if (/^(?:this attack|the attack|it) is undefended$|^this is an undefended attack$/i.test(t)) return [{ x: { c: 'undefended' } }]
	if (/^(?:(?:you|he|the first player|that player|this|the) )*(?:fails?|is failed)(?: (?:this|the)(?: hide)? test)?$|^this test is failed$|^the (?:hide )?test fails$/i.test(t)) return [{ x: { c: 'did', what: 'fail' } }]
	if (/^(?:you|he|the first player|that player) (?:pass(?:es)?|succeeds?)(?: (?:this|the)(?: hide)? test)?$/i.test(t)) return [{ x: { c: 'did', what: 'pass' } }]
	if (/^(?:the (?:burgle )?attempt is )?successful$/i.test(t)) return [{ x: { c: 'did', what: 'pass' } }]
	if ((c = /^(?:no|there (?:are|were) no) (.+?) (?:is|are|was|were) (\w+)(?: (?:from|to|into|in|on|engaged|from|here) .+?)? ?(?:(?:in )?this way|(?:by|as a result of) (?:this|the) effect)$/i.exec(t))) {
		const w = /^enters?$/i.test(c[2]) ? 'stage' : DID[c[2].toLowerCase()]
		const what2 = /attack/i.test(c[1]) ? 'attack' : w
		if (what2) return [{ x: { c: 'did', what: what2 }, not: true }]
	}
	if ((c = /^(?:the attacking enemy|attacking enemy|(?:the )?defending character|that (?:character|enemy|ally|hero|location)) (is|has) (?:an? |the )?(.+)$/i.exec(t))) {
		const who = /attacking/i.test(t) ? 'attacker' : /defending/i.test(t) ? 'defender' : 'that'
		const w = c[2].replace(/ trait$/i, '').trim()
		const lo = w.toLowerCase()
		if (/^is/i.test(c[1]) && /^(ready|exhausted|damaged|questing|in the staging area)$/.test(lo)) return [{ x: { c: 'fighter', who, s: (lo.startsWith('in') ? 'staging' : lo) as 'ready' } }]
		if (lo === 'unique') return [{ x: { c: 'fighter', who, f: { type: 'card', unique: true } } }]
		if (isTrait(w)) return [{ x: { c: 'fighter', who, f: { type: 'card', trait: w.replace(/\b[a-z]/g, (x) => x.toUpperCase()) } } }]
		if (isCardName(w)) return [{ x: { c: 'fighter', who, f: { type: 'card', name: w } } }]
		const f = filter('a ' + w)
		return f ? [{ x: { c: 'fighter', who, f } }] : null
	}
	if ((c = /^(?:that|the discarded|the revealed) card(?:'s (?:printed )?cost)? is (?:an? )?(.+)$/i.exec(t))) {
		const k = /^(\d+) or (less|lower|fewer|more|higher|greater)$/i.exec(c[1])
		if (k) return [{ x: { c: 'found', f: { type: 'card' }, cost: Number(k[1]), op: /less|lower|fewer/i.test(k[2]) ? '<=' : '>=' } }]
		const f = filter('a ' + c[1])
		return f && [{ x: { c: 'found', f } }]
	}
	if (/^(?:you do|they do|he does|you did|it does|the player does)$/i.test(t)) return null
	const m = /^no (.+?) (?:is|are|was|were) (?:in play|discarded|returned)?$/i.exec(t)
	void m
	return condition(t.replace(/\bthis (?:card|enemy|location|side quest|ally)\b/gi, '~').replace(/\bthis\b(?! stage| quest)/gi, '~'))
}
function lasting(s0: string, until: 'phase' | 'round' | 'game', ctx: Ctx): Step[] | null {
	let s = s0.trim().replace(/^(?:give|choose) (.+?)(?: and give it)? ([+−–-])/i, '$1 gets $2').replace(/^(.+?) to (?:give|get) ([+−–-])/i, '$1 gets $2')
	if (/^each player cannot|^players cannot|^you cannot/i.test(s)) return null
	const re = / (gets?|gains?|loses?|cannot|does not|do not|is|are)(?: also)?(?: be)? /gi
	let m: RegExpExecArray | null
	while ((m = re.exec(s))) {
		const verb = m[1].toLowerCase()
		let rest = s.slice(m.index + m[0].length)
		if (/ be $/.test(m[0])) rest = 'be ' + rest
		if (/^(is|are)$/.test(verb) && !/^immune/i.test(rest)) continue
		const eff = /^(cannot|do)/.test(verb) ? acts(rest, verb) : effects(rest.replace(/\bthis\b/g, '~'), verb)
		if (!eff) continue
		const who = s.slice(0, m.index).replace(/^the chosen /i, 'that ')
		// "each enemy engaged with you" keeps applying; a chosen or known card is fixed now
		const to = ref(who, ctx)
		if (to) return [{ s: 'lasting', to, eff, until }]
		const tg = target(who)
		if (tg && typeof tg === 'object') return [{ s: 'lasting', to: { r: 'each', f: tg }, eff, until }]
	}
	return null
}
function imperative(t0: string, ctx: Ctx, again: (t: string) => Step[] | null): Step[] | null {
	let m: RegExpExecArray | null
	let t = t0.replace(/ \(do not resolve the quest\)$/i, '')
	if ((m = /^(?:must )?choose(?: one| 1)?:? (?:either )?(.+)$/i.exec(t) ?? /^either (.+)$/i.exec(t)) && / or /.test(m[1])) {
		const body = m[1]
		for (const x of body.matchAll(/,? or /g)) {
			const a = again(cap(body.slice(0, x.index)))
			const b = a && again(cap(body.slice(x.index + x[0].length)))
			if (a && b) return [{ s: 'options', labels: [body.slice(0, x.index), body.slice(x.index + x[0].length)], opts: [a, b] }]
		}
		if (/^either/i.test(t) || /^(?:must )?choose(?: one| 1)?:/i.test(t)) return null
	}
	const x0 = /,? where X is (.+)$/i.exec(t)
	const X = x0 ? amount(x0[1].replace(/\bthis\b/g, '~')) : ctx.x ? ({ base: 0, mul: 1, of: { o: 'x' } } as Amount) : null
	if (x0) {
		if (!X) return null
		t = t.slice(0, x0.index)
	}
	let per: Amount | null = null
	if ((m = / for each (?!player$)(.+)$/i.exec(t))) {
		const of = count(m[1].replace(/\bthis(?: card| enemy| location| stage)?\b/g, '~').replace(/\bthe players control\b/, ''))
		if (!of) return null
		per = { base: 0, mul: 1, of }
		t = t.slice(0, m.index)
	}
	const val = (s: string): N | null => {
		const k = nOf(s, X)
		if (k == null) return null
		if (!per) return k
		return typeof k === 'number' ? { ...per, mul: k } : null
	}
	const R = (s: string, k: number | null = null) => ref(s, ctx, k)
	const one = (...s: Step[]) => s
	let k: N | null
	let to: Ref | null

	// ── threat, cards ──
	if ((m = new RegExp(`^(raise|increase|reduce|lower) your threat by ${NW}$`, 'i').exec(t)) && (k = val(m[2])) != null) return one({ s: 'threat', who: 'you', n: neg(k, /^r?e?d|^l/i.test(m[1]) && !/^raise/i.test(m[1])) })
	if ((m = new RegExp(`^(raise|increase|reduce|lower) (each|the first|the defending|that|the engaged|each other) player's threat by ${NW}$`, 'i').exec(t)) && (k = val(m[3])) != null) return one({ s: 'threat', who: WHOS[m[2].toLowerCase()], n: neg(k, /^(reduce|lower)/i.test(m[1])) })
	if ((m = new RegExp(`^draw ${NW} cards?$`, 'i').exec(t)) && (k = val(m[1])) != null) return one({ s: 'draw', who: 'you', n: k })
	if (/^discard (?:your hand|all (?:of the )?cards (?:in|from) your hand|each card in your hand)$/i.test(t)) return one({ s: 'discardRandom', who: 'you', n: 99 })
	if ((m = new RegExp(`^(?:choose and )?discard ${NW} (?:(random) )?(?:(.+?) )?cards?(?: at random)? from your hand(?: at random)?$`, 'i').exec(t)) && (k = val(m[1])) != null) {
		if (m[2] || /at random/i.test(t)) return m[3] ? null : one({ s: 'discardRandom', who: 'you', n: k })
		return typeof k === 'number' || !m[3] ? one({ s: 'discardHand', who: 'you', n: k, ...(m[3] ? { what: m[3] } : {}) }) : null
	}
	if ((m = new RegExp(`^discard (?:the top ${NW} cards?|the top card|${NW} cards?) (?:of|from) (?:the top of )?(your|the encounter) deck$`, 'i').exec(t))) {
		k = m[1] || m[2] ? val(m[1] ?? m[2]) : per ? { ...per, mul: 1 } : 1
		if (k != null) return one(/your/i.test(m[3]) ? { s: 'discardTop', who: 'you', n: k } : { s: 'discardEnc', n: k })
	}
	if ((m = new RegExp(`^discard (?:the top ${NW} cards?|the top card) of each player's deck$`, 'i').exec(t))) return one({ s: 'discardTop', who: 'each', n: m[1] ? val(m[1]) ?? 1 : 1 })
	if ((m = new RegExp(`^(?:shuffle the encounter discard pile into the encounter deck and )?discard cards from (?:the top of )?(?:the encounter deck|the top) until ${NW} (.+?) (?:is|are|has|have)(?: been)? discarded(?:,? (?:and|then) (.+))?$`, 'i').exec(t))) {
		const f = what(m[2].replace(/ies\b/, 'y').replace(/s$/, ''))
		k = val(m[1])
		if (!f || k == null) return null
		const tail = m[3] ? found(m[3]) : []
		if (!tail) return null
		return [...(/^shuffle/i.test(t) ? one({ s: 'shuffleDiscardIn' }) : []), { s: 'until', f, n: k }, ...tail]
	}
	const fd = found(t)
	if (fd) return fd
	if ((m = new RegExp(`^reveal (?:${NW}|the top(?: ${NW})?) (?:additional )?(?:encounter )?cards?(?: (?:from|of) (?:the top of )?the encounter deck)?( per player)?(?: from the (?:top of the )?encounter deck)?(?:,? and add (?:it|them) to the staging area)?$`, 'i').exec(t))) {
		k = m[1] || m[2] ? val(m[1] ?? m[2]) : 1
		if (k != null) return one({ s: 'reveal', n: k, perPlayer: !!m[3] })
	}
	if (/^reveal the top card of the encounter deck(?:,? and add it to the staging area)?$/i.test(t)) return one({ s: 'reveal', n: 1 })
	if (/^(?:shuffle|return) this(?: card| enemy| location)? (?:back )?into the encounter deck$/i.test(t)) return one({ s: 'shuffleSelf' })
	if (/^(?:otherwise,? )?(?:(?:it|this|this card) )?gains surge$|^surge$/i.test(t)) return one({ s: 'surge' })
	if ((m = /^(?:it|this|this card) gains doomed (\d+)$/i.exec(t))) return one({ s: 'threat', who: 'each', n: Number(m[1]) })
	if (/^shuffle the encounter discard pile (?:back )?into the encounter deck$/i.test(t)) return one({ s: 'shuffleDiscardIn' })
	if (/^shuffle (?:your deck|your deck if searched)$/i.test(t)) return one({ s: 'shuffleDeck', who: 'you' })
	if (/^resolve this card's "?'?when revealed'?"? effects?$/i.test(t)) return one({ s: 'asRevealed' })

	// ── Flight to the Ford: the Ring-bearer's life, the burden deck ──
	if ((m = new RegExp(`^set the ring-bearer'?s life (?:at|to) ${NW}$`, 'i').exec(t)) && (k = val(m[1])) != null) return one({ s: 'life', n: k, set: true })
	if ((m = new RegExp(`^reduce the ring-bearer'?s life by ${NW}$`, 'i').exec(t)) && (k = val(m[1])) != null) return one({ s: 'life', n: neg(k, true) })
	// ── The Uruk-hai: the pursuit value ──
	if ((m = new RegExp(`^set the pursuit value (?:at|to) ${NW}$`, 'i').exec(t)) && (k = val(m[1])) != null) return one({ s: 'pursuit', n: k, set: true })
	if ((m = new RegExp(`^(increase|raise|reduce|lower) the pursuit value by ${NW}$`, 'i').exec(t)) && (k = val(m[2])) != null) return one({ s: 'pursuit', n: neg(k, /^(reduce|lower)/i.test(m[1])) })
	if (/^shuffle the top card of the burden deck into the encounter deck$/i.test(t)) return one({ s: 'burden', to: 'shuffle' })
	if (/^(?:place|put) the top card of the burden deck (?:on|onto|on top of) the encounter deck$/i.test(t)) return one({ s: 'burden', to: 'top' })
	if (/^reveal the top card of the burden deck(?:,? and resolve (?:that|the|it)(?: card)? as if it (?:were|was) just revealed from the encounter deck)?$/i.test(t)) return one({ s: 'burden', to: 'reveal' })
	if ((m = /^attach (.+?) to (the ring-bearer|.+)$/i.exec(t)) && isCardName(m[1]) && (to = R(m[2]))) return one({ s: 'attachNamed', name: m[1], to })
	if (/^attach (?:this card |~ )?to the ring-bearer$/i.test(t)) return one({ s: 'attachSelf', to: { r: 'ringBearer' } })
	if ((m = /^treat the text box of (each character|each hero|each ally)(?: in play)? as (?:if it were )?blank(?: \(except for traits\))? until the end of the round$/i.exec(t)) && (to = R(m[1]))) return one({ s: 'blank', to })
	if ((m = /^all (engaged enemies|enemies engaged with (?:you|each player)) are discarded$/i.exec(t))) return one({ s: 'discard', to: { r: 'each', f: { zone: 'engaged', type: 'enemy' } } })
	// ── searching ──
	if ((m = /^shuffle (?:1|one|an?) out of play (.+?) into the encounter deck$/i.exec(t))) return one({ s: 'shuffleAside', name: m[1] })
	if ((m = /^search the encounter deck and discard pile and add each (.+?) found to the staging area$/i.exec(t))) {
		const f = what(m[1])
		return f && one({ s: 'fetchAll', f })
	}
	if ((m = new RegExp(`^discard ${NW} resource tokens? (?:here|from (?:this|~)(?: card| location)?)$`, 'i').exec(t)) && (k = val(m[1])) != null) return one({ s: 'token', what: 'res', to: { r: 'self' }, n: neg(k, true) })
	t = t.replace(/^(search (?:your|his) deck .+?),? (?:and )?then shuffle (?:your|his) deck$/i, '$1')
	if ((m = /^choose (?:1|one|an?) (.+?) (?:in|from) the (?:encounter )?discard pile and (?:add|put) it (?:in)?to the staging area$/i.exec(t))) {
		const f = what(m[1])
		return f && one({ s: 'fetchEnc', f, discardToo: true, only: 'discard', choose: true, to: 'staging' })
	}
	if ((m = /^treat (.+?)'s? printed text box as if it were blank until the end of the round$/i.exec(t))) {
		const nm = m[1].replace(/^the /i, '')
		to = nm.toLowerCase() === ctx.name.toLowerCase().replace(/^the /, '') || /^(this|~)/i.test(nm) ? { r: 'self' } : R(nm)
		return to && one({ s: 'blank', to })
	}
	if ((m = /^(?:the first player )?search the encounter deck(,? (?:and|or) (?:the )?(?:encounter )?discard pile)?,? for (.+?)(?:,? and |, (?=reveal it))(add (?:it|them|him|her) to the staging area|(?:put|bring) (?:it|him|her) into play,? engaged with (?:the first player|you|him|that player)|put (?:it|them) into the staging area|put it into play(?: in the staging area)?|(?:reveal it,? and )?put it into play engaged with you|reveal it|make it the active location|reveal it,? and add it to the staging area)$/i.exec(t))) {
		const f = what(m[2])
		const dest = /engaged/i.test(m[3]) ? 'engaged' : /active/i.test(m[3]) ? 'active' : 'staging'
		return f && one({ s: 'fetchEnc', f, discardToo: !!m[1], to: dest, ...(/reveal it/i.test(m[3]) ? { reveal: true } : {}) })
	}
	if ((m = /^search (?:the top (\d+|five|ten) cards of your deck|your deck)(?: and (?:your )?discard pile)? for (?:an?|1|any number of|up to \d+) (.+?)(?:,? and|\.) (?:(?:reveal it(?:,|, and| and) )?(?:add|put) (?:it|that card) (?:in)?to your hand|put it into play(?: under your control)?)$/i.exec(t)) && !/any number|up to/.test(t)) return one({ s: 'searchDeck', top: m[1] ? NUM[m[1].toLowerCase()] ?? Number(m[1]) : null, n: 1, what: m[2].replace(/ cards?$/i, ''), to: /hand$/i.test(t) ? 'hand' : 'play', who: 'you' })
	if ((m = /^(?:put|return|adds?|the first player adds) the topmost (.+?) (?:card )?(?:in|from) the (?:encounter )?discard pile (?:to|into) (the staging area|play engaged with you)$/i.exec(t))) {
		const f = what(m[1])
		return f && one({ s: 'fetchEnc', f, discardToo: true, only: 'discard', to: /engaged/.test(m[2]) ? 'engaged' : 'staging' })
	}
	if ((m = /^put (?:1|an?|one) (.+?)(?: card)? (?:into play from your hand|from your hand into play)$/i.exec(t))) {
		const f = what(m[1])
		return f && one({ s: 'putFromHand', f })
	}

	if ((m = /^(spend|pay) /i.exec(t))) {
		const c = readCost(t, ctx.name)
		if (c) return c
	}
	if ((m = new RegExp(`^(.+?) (?:gains?|gets?) ${NW} resources?$`, 'i').exec(t)) && (k = val(m[2])) != null && (to = R(m[1]))) return one({ s: 'token', what: 'res', to, n: k })
	if ((m = new RegExp(`^"?sack ${NW}"?$`, 'i').exec(t)) && (k = val(m[1])) != null) return one({ s: 'sack', n: k })
	if ((m = new RegExp(`^makes? a hide ${NW} test$`, 'i').exec(t)) && (k = val(m[1])) != null) return one({ s: 'hide', n: k })
	if (/^\(?deal (?:and resolve )?a shadow card (?:for|to) (?:this|that|each) (?:attack|enemy)(?: as normal)?\)?$|^\(?deal (?:and resolve )?a (?:new )?shadow card for (?:this|that|each) attack\.?\)?$|^\(?deal and resolve a shadow card.*$/i.test(t)) return one({ s: 'note', text: '' })
	if ((m = new RegExp(`^(?:put|place|return) the top(?: ${NW})? cards? (?:of|from) the encounter (?:deck )?discard pile (?:to|on|onto) (?:the )?(top|bottom)(?: of the encounter deck)?$`, 'i').exec(t)) && (k = m[1] ? val(m[1]) : 1) != null) return one({ s: 'undiscard', n: k, to: m[2].toLowerCase() as 'top' })
	if ((m = /^reveal (the top card|a random card) (?:of|from) the encounter discard pile(?: and add it to the staging area)?$/i.exec(t))) return one({ s: 'undiscard', n: 1, to: 'reveal', ...(/random/i.test(m[1]) ? { random: true } : {}) })
	if (/^(?:immediately )?(?:stop making progress and )?end the quest phase$/i.test(t)) return one({ s: 'endPhase' })
	if ((m = /^(?:choose and )?destroy (.+)$/i.exec(t)) && (to = R(m[1]))) return one({ s: 'destroy', to })
	if ((m = /^remove (.+?) from the game$/i.exec(t)) && !/ deck| hand| pile/.test(m[1])) {
		// "all Troll enemies and Sack cards"
		const parts = m[1].replace(/^(?:all|each) /i, '').split(' and ').map((x) => filter('a ' + x.replace(/ies$/i, 'y').replace(/s$/i, '')))
		if (/^(all|each) /i.test(m[1]) && parts.every(Boolean)) return parts.map((f) => ({ s: 'discard', to: { r: 'each', f: f! }, gone: true }))
		to = R(m[1])
		if (to) return one({ s: 'discard', to, gone: true })
	}
	if (/^(?:the first player )?makes? a burgle attempt$/i.test(t)) return one({ s: 'burgle' })
	if (/^create a riddle area with stage 2A? and follow the setup instructions on that card$/i.test(t)) return one({ s: 'stagesIn', ns: [2], riddle: true })
	if ((m = /^put stage (\d), stage (\d),? and stage (\d) into play at the same time$/i.exec(t))) return one({ s: 'stagesIn', ns: [1, 2, 3].map((i) => Number(m![i])), leave: true })
	if (/^remove this stage from play$/i.test(t)) return one({ s: 'note', text: '' })
	if (/^takes? the top treasure card from under .+ into (?:his|your) hand$/i.test(t)) return one({ s: 'treasure' })
	if (/^the players (?:have )?discovered? |^they have discovered /i.test(t)) return one({ s: 'note', text: '' })
	if ((m = /^(Gollum|this) (?:makes an attack against|attacks) (Bilbo Baggins)$/i.exec(t))) return one({ s: 'duel', by: /this/i.test(m[1]) ? { r: 'self' } : { r: 'named', name: m[1] }, on: { r: 'named', name: m[2] } })
	// the riddle area hands Bilbo to the first player when it leaves (dropExtraStages)
	if (/^(?:the first player )?gains? control of (?:the set-aside )?Bilbo Baggins$/i.test(t)) return one({ s: 'note', text: '' })
	if ((m = new RegExp(`^deal (.+?) ${NW} additional shadow cards?(?: for this attack)?$`, 'i').exec(t)) && (k = val(m[2])) != null && (to = R(m[1]))) return one({ s: 'extraShadow', to, n: k })
	if ((m = new RegExp(`^discard ${NW} resources? from (.+?)(?:'s|') resource pool$`, 'i').exec(t)) && (k = val(m[1])) != null && (to = R(m[2]))) return one({ s: 'token', what: 'res', to, n: neg(k, true) })
	if ((m = new RegExp(`^add ${NW} (?:\\[\\w+\\] )?resources? to (.+?)(?:'s|') resource pool$`, 'i').exec(t)) && (k = val(m[1])) != null && (to = R(m[2]))) return one({ s: 'token', what: 'res', to, n: k })
	if ((m = /^(.+?) (?:attacks|makes an attack against) (the first player|you|that player)$/i.exec(t)) && (to = R(m[1]))) return one({ s: 'immediateAttack', to, who: /first/i.test(m[2]) ? 'first' : /that/i.test(m[2]) ? 'that' : 'you' })
	if ((m = new RegExp(`^remove ${NW} progress(?: tokens?)? from (stage \\d[AB]?|every quest stage in play|each quest stage(?: in play)?)$`, 'i').exec(t)) && (k = val(m[1])) != null && (to = R(m[2].replace(/^every/i, 'each')))) return one({ s: 'token', what: 'progress', to, n: neg(k, true) })
	// ── poison (Flies and Spiders) ──
	if ((m = new RegExp(`^(.+?) gets? ${NW} poison(?: tokens?)?$`, 'i').exec(t)) && (k = val(m[2])) != null && (to = R(m[1]))) return one({ s: 'poison', to, n: k })
	if ((m = new RegExp(`^(?:give|attach|place|put) ${NW} poison(?: tokens?)? (?:to|on|onto) (.+)$`, 'i').exec(t)) && (k = val(m[1])) != null && (to = R(m[2]))) return one({ s: 'poison', to, n: k })
	if ((m = new RegExp(`^give (.+?) ${NW} poison(?: tokens?)?$`, 'i').exec(t)) && (k = val(m[2])) != null && (to = R(m[1]))) return one({ s: 'poison', to, n: k })
	if ((m = new RegExp(`^discard ${NW} poison(?: tokens?)?$`, 'i').exec(t)) && (k = val(m[1])) != null) return one({ s: 'unpoison', n: k })
	if ((m = /^make (.+?) unconscious$/i.exec(t))) {
		const bil = /^(.+?) \(except (.+?)\)$/.exec(m[1])
		to = R(bil ? bil[1] : m[1])
		if (to && bil && to.r === 'each') to = { ...to, f: { ...to.f, not: bil[2].toLowerCase() } }
		return to && one({ s: 'ko', to })
	}
	if (/^each character takes damage equal to the number of poison(?: tokens?)? (?:it has|on it)$/i.test(t)) return one({ s: 'poisonDamage' })
	if ((m = /^(?:~|this enemy|it) attacks (the .+)$/i.exec(t)) && (to = R(m[1])) && to.r === 'most') return one({ s: 'strike', to })
	if ((m = /^remove all resources from each hero's resource pool$/i.exec(t))) return one({ s: 'token', what: 'res', to: { r: 'each', f: { type: 'hero' } }, n: -99 })
	// ── damage, tokens ──
	if ((m = new RegExp(`^deal ${NW} (?:points? of )?damage to (.+)$`, 'i').exec(t)) && (k = val(m[1])) != null && (to = R(m[2]))) return one({ s: 'damage', to, n: k })
	if ((m = new RegExp(`^(?:assign|deal|divide) ${NW} damage(?: divided)? among (?:any number of )?(.+)$`, 'i').exec(t)) && (k = val(m[1])) != null) {
		const f = filter('a ' + m[2].replace(/^(?:all |the )/i, '').replace(/^your (characters)$/i, '$1 you control').replace(/^characters\b/i, 'character').replace(/^(.+?)s( you control| in play|$)/i, '$1$2'))
		return f && one({ s: 'assign', n: k, f })
	}
	if ((m = new RegExp(`^heal (?:${NW}|all) (?:points? of )?damage (?:on|from) (.+)$`, 'i').exec(t)) && (to = R(m[2]))) {
		const h = m[1] ? val(m[1]) : 'all'
		return h == null ? null : one({ s: 'heal', to, n: h })
	}
	if ((m = new RegExp(`^(place|add|put) ${NW} (resource|damage|progress|time|mire)(?: tokens?| counters?)?s? (?:from the token bank )?(?:on|to|here)(?: (.+))?$`, 'i').exec(t)) && (k = val(m[2])) != null) {
		const on = (m[4] ?? 'this').replace(/(?:'s|s') (?:resource )?pools?$/i, '').replace(/^here$/i, 'this')
		to = R(on)
		if (to) return one({ s: 'token', what: tokenOf(m[3]), to, n: k })
	}
	if ((m = /^(?:discard|remove) all \[(\w+)\] resources$/i.exec(t))) return one({ s: 'token', what: 'res', to: { r: 'each', f: { type: 'hero', sphere: m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() } }, n: -999 })
	if (/^return that sack card to the top of the sack deck$|^claim (?:this objective|it)$/i.test(t)) return one({ s: 'note', text: '' })
	if ((m = /^(.+ by) ((?:that|the|its|attacking) .+)$/i.exec(t)) && !X) {
		const a = amount(m[2].replace(/^attacking/i, 'the attacking'))
		if (a) return imperative(`${m[1]} X, where X is ${m[2].replace(/^attacking/i, 'the attacking')}`, ctx, again)
	}
	if ((m = new RegExp(`^(?:remove|discard) (?:${NW}|all) (resources?|damage|progress|time)(?: tokens?| counters?)? from (.+)$`, 'i').exec(t))) {
		const on = m[3].replace(/(?:'s|s') (?:resource )?pools?$/i, '').replace(/^here$/i, 'this')
		const h = m[1] ? val(m[1]) : 999
		to = R(on)
		if (to && h != null) return one({ s: 'token', what: tokenOf(m[2]), to, n: neg(h, true) })
	}
	if ((m = new RegExp(`^(?:add|give) ${NW} resources? to (.+?)(?:(?:'s|s') (?:resource )?pools?)?$`, 'i').exec(t)) && (k = val(m[1])) != null && (to = R(m[2]))) return one({ s: 'token', what: 'res', to, n: k })
	if ((m = new RegExp(`^move ${NW} (resource|damage)s? from (.+?)(?:'s (?:resource )?pools?)? to (.+?)(?:(?:'s|s') (?:resource )?pools?)?$`, 'i').exec(t)) && (k = val(m[1])) != null) {
		const a = R(m[3].replace(/^the resource pool of /i, ''))
		const b = R(m[4])
		return a && b && one({ s: 'move', what: tokenOf(m[2]), from: a, to: b, n: k })
	}

	// ── moving cards ──
	if (/^(?:discard this|discard this (?:card|side quest|ally|enemy|location)|discard it(?: from play)?)$/i.test(t)) return one({ s: 'discard', to: { r: 'self' } })
	if (/^remove (?:this|it) from the game$/i.test(t)) return one({ s: 'discard', to: { r: 'self' }, gone: true })
	if ((m = /^(?:choose and )?(discard|exhaust|ready) (.+?)(?: from play)?$/i.exec(t)) && !/\b(?:from|of) (?:your hand|the encounter|your deck)|shadow card|resource|progress|damage\b(?! )/i.test(m[2]) && (to = R(m[2]))) return one({ s: m[1].toLowerCase() as 'discard', to })
	if ((m = /^(?:return|move|add|put) (.+?) (?:back )?(?:in|into|to) the staging area$/i.exec(t)) && (to = R(m[1]))) return one(to.r === 'named' ? { s: 'addNamed', name: to.name, to: 'staging' } : { s: 'toStaging', to })
	if ((m = /^return (.+?) to (?:your|its owner's|their owners?'?s?'?) hands?$/i.exec(t)) && (to = R(m[1]))) return one({ s: 'toHand', to })
	if ((m = /^(?:add|place) (.+?) (?:to|in) the victory display$/i.exec(t)) && (to = R(m[1]))) return one({ s: 'victory', to })
	if ((m = /^remove (.+?) from the quest$/i.exec(t)) && (to = R(m[1]))) return one({ s: 'removeFromQuest', to })
	if ((m = /^attach (?:this |it |this card )?to (.+)$/i.exec(t)) && (to = R(m[1]))) return one({ s: 'attachSelf', to })
	if ((m = /^make (.+?) the active location$/i.exec(t))) return /^(it|this|that location)$/i.test(m[1]) ? one({ s: 'activate', to: /^that/i.test(m[1]) ? { r: 'that' } : /^it/i.test(m[1]) ? { r: 'it' } : { r: 'self' } }) : (to = R(m[1])) && (to.r === 'named' ? one({ s: 'addNamed', name: to.name, to: 'active' }) : one({ s: 'activate', to }))
	if (/^(?:the players )?(?:immediately )?advance to the next (?:quest )?stage$/i.test(t)) return one({ s: 'advance' })
	if ((m = /^(?:the players )?(?:immediately )?advance to (?:a (?:random|different) )?stage (\d+)[AB]?(?:,? at random)?$/i.exec(t))) return one({ s: 'advance', n: Number(m[1]), ...(/random|different/i.test(t) ? { random: true } : {}) })

	if ((m = /^the players may (?:immediately )?advance to stage (\d)[AB]?$/i.exec(t))) return one({ s: 'if', cond: `__may:advance to stage ${m[1]}`, then: [{ s: 'advance', n: Number(m[1]) }] })
	if (/^you are eliminated(?: from the game)?$/i.test(t)) return one({ s: 'eliminate', who: 'you' })
	if ((m = /^set (.+?) aside(?:,? out of play)?$/i.exec(t)) && (to = R(m[1]))) return one({ s: 'aside', to })
	if ((m = new RegExp(`^(.+?) takes? ${NW} damage$`, 'i').exec(t)) && (k = val(m[2])) != null && (to = R(m[1]))) return one({ s: 'damage', to, n: k })
	if ((m = /^(.+?) is removed from the quest$/i.exec(t)) && (to = R(m[1]))) return one({ s: 'removeFromQuest', to })
	if ((m = /^(.+?) (?:returns?|is returned|are returned) to the staging area( after (?:its|this) attack(?: resolves)?)?$/i.exec(t)) && (to = R(m[1]))) return m[2] ? one({ s: 'after', then: [{ s: 'toStaging', to }] }) : one({ s: 'toStaging', to })
	if (/^(?:put|place) (?:this card|this|it) on top of the encounter deck$/i.test(t)) return one({ s: 'shuffleSelf', top: true })
	if (/^shuffle all encounter cards back into the encounter deck and set it aside, inactive$/i.test(t)) return one({ s: 'swapDeck' })
	if (/^the second encounter deck becomes the active encounter deck$/i.test(t)) return one({ s: 'note', text: '' })
	if ((m = /^shuffle (?:all|each) cop(?:y|ies) of (.+?) from the encounter discard pile into the encounter deck$/i.exec(t)) && (m[1] === 'this' || isCardName(m[1]))) return one({ s: 'shuffleNamed', name: m[1] === 'this' ? ctx.name : m[1] })
	if (/^progress cannot be placed on (?:the|the current|this) quest until the end of the round$/i.test(t)) return one({ s: 'lasting', to: { r: 'quest' }, eff: [{ e: 'no', act: 'progress' }], until: 'round' })
	// ── The Passage of the Marshes ──
	if ((m = /^flip (?:Sm[eé]agol|Gollum|him|it|this(?: card)?) to (Sm[eé]agol|Gollum)( and exhaust Sm[eé]agol)?$/i.exec(t))) return one({ s: 'flip', to: /^g/i.test(m[1]) ? 'Gollum' : 'Smeagol', ...(m[2] ? { exhaust: true } : {}) })
	if ((m = /^(?:shuffle all|return a random) (location|enem(?:y|ies))s? (?:in|from) the victory display (?:in)?to the (encounter deck|staging area)$/i.exec(t))) return one({ s: 'fromVictory', f: { type: /^l/i.test(m[1]) ? 'location' : 'enemy' }, to: /deck/i.test(m[2]) ? 'deck' : 'staging' })
	if ((m = /^search the encounter deck, discard pile, and victory display for (an? .+?) and add it to the staging area$/i.exec(t))) {
		const f = what(m[1])
		if (f && !f.name) return one({ s: 'fetchEnc', f, discardToo: true, vp: true, to: 'staging' })
	}
	if ((m = /^deal (.+?) to (.+?) as a facedown shadow card$/i.exec(t)) && isCardName(m[2]) && (m[1] === 'this' || m[1] === ctx.name)) return one({ s: 'shadowSelf', name: m[2] })
	if (ctx.shadow && (m = /^(it gets .+? \[attack\]) and (makes an additional attack.*)$/i.exec(t))) {
		const a = again(cap(m[1]))
		const b = again(`It ${m[2]}`)
		return a && b && [...a, ...b]
	}
	// ── enemies ──
	if ((m = /^engage (.+)$/i.exec(t)) && (to = R(m[1]))) return one({ s: 'engage', to, who: 'you' })
	if ((m = /^(.+?) engages? (you|the defending player|that player|the first player|the player with the highest threat|the next player)$/i.exec(t)) && !/next/i.test(m[2]) && (to = R(m[1]))) return one({ s: 'engage', to, who: /first/i.test(m[2]) ? 'first' : /highest/i.test(m[2]) ? 'highest' : /that/i.test(m[2]) ? 'that' : /def/i.test(m[2]) ? 'defending' : 'you' })
	if (ctx.shadow && /^(?:it|(?:the )?attacking enemy|this enemy) (?:immediately )?makes an? (?:immediate |additional )+attack(?: against you)?(?: immediately)?(?: after (?:this one|this attack))?$/i.test(t)) return one({ s: 'extraAttack' })
	if ((m = /^(.+?) makes an additional attack after this one$/i.exec(t)) && (to = R(m[1])) && (to.r === 'it' || to.r === 'self')) return one({ s: 'extraAttack' })
	if ((m = /^(.+?) makes? an? (?:immediate|additional) attack(?: against (you|the engaged player|the first player|the defending player|that player|its controller|the player engaged with it))?(?: after this one)?(?: \(deal and resolve a shadow card.*\))?$/i.exec(t)) && (to = R(m[1]))) return ctx.shadow && to.r === 'attacker' ? one({ s: 'extraAttack' }) : one({ s: 'immediateAttack', to, who: /first/i.test(m[2] ?? '') ? 'first' : /that/i.test(m[2] ?? '') ? 'that' : 'you' })
	if ((m = new RegExp(`^deal ${NW} (?:additional |facedown )?shadow cards? to (.+)$`, 'i').exec(t)) && (to = R(m[2]))) {
		k = nOf(m[1], X)
		if (k != null) return one({ s: 'extraShadow', to, n: k })
	}
	if ((m = new RegExp(`^deal (.+?) ${NW} (?:additional )?shadow cards?$`, 'i').exec(t)) && (to = R(m[1]))) return (k = nOf(m[2], X)) == null ? null : one({ s: 'extraShadow', to, n: k })
	if (/^this attack (?:is|is considered(?: to be)?) undefended$/i.test(t)) return one({ s: 'setUndefended' })
	// ── choosing ──
	if ((m = /^(?:must )?choose:? (?:either )?(.+?),? or (.+)$/i.exec(t)) || (m = /^either (.+?),? or (.+)$/i.exec(t))) {
		const a = again(cap(m[1]))
		const b = again(cap(m[2]))
		return a && b && one({ s: 'options', labels: [m[1], m[2]], opts: [a, b] })
	}
	if ((m = /^choose (.+)$/i.exec(t)) && (to = R(m[1])) && to.r === 'choose') return one({ s: 'pick', to })
	if (/^end the (?:current )?(?:phase|quest phase|round)$/i.test(t)) return one({ s: 'endPhase' })
	return null

	/** "add that enemy to the staging area": the card an earlier "discard until" turned up. */
	function found(s: string): Step[] | null {
		let q: RegExpExecArray | null
		if (/^(?:add|put|place|return) (?:that|the discarded) (?:card|enemy|location) (?:in)?to the staging area$|^(?:add|put) it (?:in)?to the staging area$/i.test(s) && (m || /^(add|put|place|return) (that|the disc)/i.test(s))) return [{ s: 'found', to: 'staging' }]
		if ((q = /^(add|put|place|return|reveal) (?:each|all|those|the|that|any) (?:discarded )?(.+?)(?: (?:that (?:was|were) )?discarded (?:in this way|this way|by this effect))?(?: (?:to|into) the staging area)?$/i.exec(s)) && /discarded|^\w+ those/i.test(s) && (/^reveal/i.test(q[1]) || /staging area$/i.test(s))) {
			const f = q[2].split(' or ').length > 1 ? null : filter('a ' + q[2].replace(/ies$/i, 'y').replace(/s$/i, ''))
			return f && [{ s: 'found', to: /^reveal/i.test(q[1]) ? 'reveal' : 'staging', f }]
		}
		if (/^put (?:that|the discarded|each) (?:card|enemy)(?: discarded (?:by this effect|this way|by ~ effect))? into play engaged with (?:you|the first player|that player)$|^put it into play engaged with you$/i.test(s)) return [{ s: 'found', to: 'engaged', ...(/each enemy/i.test(s) ? { f: { type: 'enemy' } } : {}) }]
		if (/^reveal (?:that|the discarded) (?:card|enemy|location|treachery)$/i.test(s)) return [{ s: 'found', to: 'reveal' }]
		return null
	}
}
const DID: Record<string, Tally> = { discarded: 'discard', damaged: 'damage', exhausted: 'exhaust', returned: 'stage', added: 'stage', revealed: 'reveal', placed: 'progress', removed: 'resource', engaged: 'engage', destroyed: 'kill', put: 'stage', made: 'attack', dealt: 'damage' }
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)
const WHOS: Record<string, Who> = { each: 'each', 'the first': 'first', 'the defending': 'defending', that: 'that', 'the engaged': 'you', 'each other': 'eachOther' }
const tokenOf = (s: string): 'res' | 'damage' | 'progress' => (/^prog/i.test(s) ? 'progress' : /^dam/i.test(s) ? 'damage' : 'res')
const neg = (n: N, yes: boolean): N => (!yes ? n : typeof n === 'number' ? -n : { base: -n.base, ...(n.per ? { per: -n.per } : {}), ...(n.of ? { mul: -(n.mul ?? 1), of: n.of } : {}) })
