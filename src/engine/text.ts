// Splits a card's text into its parts: keywords, triggered abilities (Action / Response / Forced /
// When Revealed / Travel / Shadow / Setup), and passive text.

export type AbilityKind = 'action' | 'response' | 'forced' | 'whenRevealed' | 'travel' | 'shadow' | 'setup' | 'wizardry' | 'passive'
export interface Ability {
	kind: AbilityKind
	/** "Planning Action", "Combat Action"… → the phase it's limited to. */
	phase?: string
	/** "After Aragorn commits to a quest" (responses / forced effects). */
	/** “Valour …”: only at 40 threat or more. */
	valour?: boolean
	timing?: string
	/** "Exhaust Denethor" (paid before the effect). */
	cost?: string
	/** The effect itself. */
	body: string
	limit?: 'phase' | 'round' | 'game' | 'attack'
	/** "Limit 3 times per phase" (once if it doesn't say). */
	times?: number
	/** "This effect may be triggered by each player once each round.": anybody can use it, the limit is per player. */
	each?: boolean
	/** "Any player may trigger this action.": whoever uses it pays; the limit is shared. */
	anyone?: boolean
	/** The original wording. */
	raw: string
}

export const plain = (t?: string) =>
	(t ?? '')
		.replace(/<[^>]+>/g, '')
		// a line without a full stop still ends there
		.replace(/([\]\w])[ \t]*\n+\s*(?=(?:If|While|Each|Attached|Response|Action|Forced|Limit|Cannot|Restricted|When|Travel|Shadow)\b)/g, '$1. ')
		.replace(/[’‘`]/g, "'")
		.replace(/[“”]/g, '"')
		.replace(/([a-z)\]]\.)(?=[A-Z][a-z]+ )/g, '$1 ')
		.replace(/(\]|trait|icon) (?=(?:If|Response:|Action:|Forced:) )/g, '$1. ')
		.replace(/\s+/g, ' ')
		// misprints in the card database (The Ring Goes South)
		.replace(/\bdestoys\b/g, 'destroys')
		.replace(/\beligble\b/g, 'eligible')
		.replace(/\bcommited\b/g, 'committed')
		.replace(/"when revealed' effect/gi, "'when revealed' effect")
		.replace(/^Cannot have attachments or be optionally engaged, While (.+?) is in the staging area it gains, "Forced" AFter a player plays an ally, he must /, 'Cannot have attachments. Cannot be optionally engaged. While $1 is in the staging area, it gains: "Forced: After a player plays an ally, that player must ')
		// Glamdring, Wild Stallion: no full stop after the first line
		.replace(/(Guarded \([^)]*\)) (?=Attach )/g, '$1. ')
		.replace(/^Cannot have attachments (?=(?:<b>)?Planning Action)/, 'Cannot have attachments. ')
		// (Helm's Deep)
		.replace(/\bImmmune\b/g, 'Immune')
		.replace(/\bBloodied Berserker\b/g, 'Blooded Berserker')
		// (The Road to Isengard)
		.replace(/\bbe readed by\b/g, 'be readied by')
		// (The Passage of the Marshes)
		.replace(/\bEvilsmelling\b/g, 'Evil-smelling')
		.replace(/\bSpend 2 \? resources\b/g, 'Spend 2 [fellowship] resources')
		.replace(/, when X is the Mire X value of\b/g, ', where X is the mire value of')
		// a card name with its own exclamation mark isn't the end of a sentence
		.replace(/To Isengard!(?= (?:to|and)\b)/g, 'To Isengard')
		.replace(/To Isengard!/g, 'To Isengard.')
		.trim()

const KW = /^(Sentinel|Ranged|Surge|Doomed \d+|Doomed X|Guarded(?: \([^)]*\))?|Restricted|Archery \d+|Archery X|Indestructible|Peril|Immune to player card effects|Ambush|Toughness \d+|Secrecy \d+|Victory \d+|Prowl \d+|Battle|Siege|Defense|Hide \d+|Sailing|Deep|Underworld \d+|Regenerate \d+|Encounter|Permanent|Unique|Boarding \d+|Region|Steed|Time \d+|Devoted|Assault|Hinder|Toughness X|Valour|Mire \d+|Phantom|Dire)\.\s*/i

/** Keywords printed in the keyword line and at the start of the text. */
export function keywordsIn(kw?: string, text?: string): string[] {
	const out: string[] = []
	const take = (s: string) => {
		let t = plain(s)
		for (;;) {
			const m = KW.exec(t)
			if (!m) break
			out.push(m[1].replace(/\s+/g, ' '))
			t = t.slice(m[0].length)
		}
		return t
	}
	if (kw) take(kw.endsWith('.') ? kw : kw + '.')
	if (text) {
		take(text)
		// "Attach to a hero. Restricted.": also after other text
		for (const s of sentences(quoted(plain(text)))) {
			const m = KW.exec(s + ' ')
			if (m && m[0].trim().length === s.length) out.push(m[1])
		}
	}
	return [...new Set(out.map((k) => k[0].toUpperCase() + k.slice(1)))]
}

/** Text gained by a card is in quotes, sometimes single ones: make them double. */
const quoted = (t: string) => t.replace(/((?:gains?|text)[:,]?:?) '((?:[^']|'(?=when revealed)|(?<=when revealed)'|(?<=[a-z])'(?=[a-z]))+)'/gi, '$1 "$2"').replace(/(gains)(:?) "/g, '$1: "')

const MARK = /\b((?:Valour\s+(?=Planning|Quest|Combat|Refresh|Resource|Encounter|Travel))?(?:Planning|Quest|Combat|Refresh|Resource|Encounter|Travel|Valour|Setup)\s+)?(Action|Response|Forced|When Revealed|When revealed|When Sacked|Last Gasp|Resolution|Travel|Shadow|Setup|Wizardry|Valour Action|Valour Response):\s*/g

/** "Exhaust X to ready Y": what comes before the first "to <do something>" in the first sentence is the cost. */
const DO = '(?:add|attach|attack|cancel|change|choose|commit|count|deal|declare|discard|discover|draw|engage|exhaust|explore|flip|gain|give|have|heal|increase|look|lower|make|move|name|place|play|prevent|put|raise|ready|reduce|remove|reset|resolve|return|reveal|search|shuffle|switch|swap|take|target|travel|treat|trigger|use|immediately|allow|force|redirect|optionally|reorder|examine|set|skip|spend|pay|turn|double|apply|copy|claim|rescue|pass|lose|unattach|transfer)'
const COST = new RegExp(`^((?:Choose and discard|Exhaust|Spend|Pay|Discard|Raise your threat|Return|Remove|Deal|Sacrifice|Place|Reduce your threat)\\b(?:(?!\\. ).)*?),?\\s+to:?\\s+(?=(?:\\(choose|${DO}\\b))(.*)$`, 'i')

const cache = new Map<string, Ability[]>()
/** "Burgle: …" only counts during a burgle attempt (the engine's `burgle` step reads it itself). */
const noBurgle = (t?: string) => t?.replace(/\b(?:<b>)?Burgle:?(?:<\/b>)?:? The first player.*$/s, '').replace(RIDDLE, '')
/** "Riddle: The first player names …": answered when the card is revealed (the engine's `riddle` step), not an ability. */
const RIDDLE = /\s*\bRiddle:\s*(?:The|THe) first player names.*$/is
export function riddleOf(text?: string): string | null {
	const m = RIDDLE.exec(plain(text))
	return m ? m[0].trim().replace(/^Riddle:\s*THe/, 'Riddle: The') : null
}
export function abilities(text?: string, shadow?: string): Ability[] {
	const key = (text ?? '') + '\u0000' + (shadow ?? '')
	const hit = cache.get(key)
	if (hit) return hit
	const out: Ability[] = []
	const parse = (t0: string) => {
		// "Forced: At the end of the round. Reduce …" (a misprinted comma)
		let t = quoted(plain(noBurgle(t0))
			// Herald of Anórien: the doomed you may give it comes with the response it gains
			.replace(/^You may give (.+?) doomed (\d+) when you play (?:it )?from your hand\. If you do, it gains: ["“]Response: After you play \1, (.+?)["”]$/i, 'Response: After you play $1 from your hand, give it doomed $2. $3')
			// Ceorl: an action printed without the word
			.replace(/^(Spend \d \[\w+\] resource) to (ready [^.]+\.)(?=.*any player may trigger this action)/i, 'Action: $1 to $2')).replace(/\b(Forced|Response): (At the (?:beginning|end) of (?:the|each) (?:round|\w+ phase))\. ([A-Z])/g, (_, k, w, c) => `${k}: ${w}, ${c.toLowerCase()}`)
		// drop leading keywords
		for (;;) {
			const m = KW.exec(t)
			if (!m) break
			t = t.slice(m[0].length)
		}
		const marks: { at: number; end: number; phase?: string; kind: string }[] = []
		MARK.lastIndex = 0
		let m: RegExpExecArray | null
		while ((m = MARK.exec(t))) {
			// only at the start or after a sentence end / closing paren
			const before = t.slice(0, m.index).trimEnd()
			if (before && !/[.)!"']$|\bSack \d$/.test(before)) continue
			// inside quotes: text the card may gain (constants.ts)
			if ((before.match(/"/g) ?? []).length % 2) continue
			marks.push({ at: m.index, end: m.index + m[0].length, phase: m[1]?.trim(), kind: m[2] })
		}
		const head = (marks.length ? t.slice(0, marks[0].at) : t).trim()
		if (head) {
			// "At the end of the round, discard Gandalf from play." is a Forced effect without the word
			const still: string[] = []
			for (const s0 of sentences(head)) {
				let s = s0
				// "Players cannot travel to X unless A and the first player spends 5 resources." : a rule and a Travel cost
				const toll = /^(Players cannot travel (?:here|to .+?) unless .+?) and the first player (spends .+)$/i.exec(s)
				if (toll) {
					out.push({ kind: 'travel', body: `The first player ${toll[2]}`, raw: s })
					s = toll[1] + '.'
				}
				const tm = /^(At the (?:beginning|start|end) of (?:the|each|every) [^,]+),\s*(.*)$/i.exec(s) ?? /^((?:When|After) [^,"]+),\s*(.*)$/.exec(s)
				// "If X leaves play, the players lose the game."
				const gone = /^If ([^,"]+? (?:leaves play|is destroyed|is defeated|is explored)),\s*(.*)$/.exec(s)
				if (tm && /^When (?:this stage is complete, do not advance|counting the number of )/i.test(s)) still.push(s)
				else if (tm) out.push({ kind: 'forced', timing: tm[1], body: tm[2], raw: s })
				else if (gone) out.push({ kind: 'forced', timing: 'When ' + gone[1], body: gone[2], raw: s })
				else if (/^\(\+.* instead if /.test(s) && still.length) still.push(still.pop()!.replace(/\.$/, '') + ' ' + s.replace(/\.?\)$/, ')') + '.')
				else still.push(s)
			}
			if (still.length) out.push({ kind: 'passive', body: still.join(' '), raw: still.join(' ') })
		}
		marks.forEach((mk, i) => {
			let body = t.slice(mk.end, i + 1 < marks.length ? marks[i + 1].at : undefined).trim()
			// "… If Arador leaves play, the players lose the game." at the end is a rule of its own
			const lose = / If ([^,"]+? (?:leaves play|is destroyed|is ever destroyed|is explored)),\s*((?:the players (?:lose|win)|you are eliminated)[^."]*\.)$/.exec(body)
			if (lose) {
				out.push({ kind: 'forced', timing: 'When ' + lose[1].replace(' ever', ''), body: lose[2], raw: lose[0].trim() })
				body = body.slice(0, lose.index).trim()
			}
			// "If the players defeat this stage, they win the game."
			// "… After Bucklebury Ferry leaves play as an explored location, the players win the game."
			const ferry = /(?:^| )(After [^,"]+? leaves play as an explored location), (the players win the game\.)$/.exec(body)
			if (ferry) {
				out.push({ kind: 'forced', timing: ferry[1], body: ferry[2], raw: ferry[0].trim() })
				body = body.slice(0, ferry.index).trim()
			}
			const win = /(?:^| )If the players defeat this stage, (?:they|the players)[^."]* (?:won|win) the game(?: and discovered [^."]+)?\.$/.exec(body)
			if (win) {
				out.push({ kind: 'forced', timing: 'When this stage is defeated', body: 'The players win the game.', raw: win[0].trim() })
				body = body.slice(0, win.index).trim()
				if (!body) return
			}
			const raw = t.slice(mk.at, i + 1 < marks.length ? marks[i + 1].at : undefined).trim()
			const k = mk.kind.toLowerCase()
			const kind: AbilityKind = k.includes('action') ? 'action' : k.includes('response') ? 'response' : k === 'forced' || k === 'last gasp' || k === 'resolution' ? 'forced' : k === 'when revealed' || k === 'when sacked' ? 'whenRevealed' : k === 'travel' ? 'travel' : k === 'shadow' ? 'shadow' : k === 'wizardry' ? 'wizardry' : 'setup'
			// always-on text after the effect: "Attached character cannot ready.", "If this Sack card is removed, …"
			if (kind !== 'action' && kind !== 'response' && !/"/.test(body)) {
				const all = sentences(body)
				const at = all.findIndex((s, j) => j > 0 && /^(?:Attached (?:hero|character|enemy|ally|location) (?:cannot|gets|gains|does not)|If this Sack card is|Damage from undefended|All riddle effects|Progress cannot be placed|(?:If )[^,"]+ is destroyed, the players win|No more than \d+ progress|(?:The )?players cannot (?:advance|defeat|win|travel)|Any time players would place progress|While (?:[A-Z~]|at least \d)|When a player (?:makes|fails) a Hide test|The One Ring cannot ready while|[A-Z][\w' -]+ gets [+-]\d+ \[\w+\] for each mire token)/.test(s))
				if (at > 0) {
					const still2: string[] = []
					for (const x of all.slice(at)) {
						const hm = /^(When a player fails a Hide test),\s*(.*)$/.exec(x)
						if (hm) out.push({ kind: 'forced', timing: hm[1], body: hm[2], raw: x })
						else still2.push(x)
					}
					const rest = still2.join(' ')
					if (rest) out.push({ kind: 'passive', body: rest, raw: rest })
					body = all.slice(0, at).join(' ')
				}
			}
			// "Forced: If there are no enemies in play, advance to the next stage." has no moment: it's simply always so
			if (kind === 'forced' && /^If [^"]+?, (?:immediately )?(?:advance to the next stage|the players (?:have )?(?:win|won|lose|lost) the game|remove .+? from play)\.?$/i.test(body)) {
				out.push({ kind: 'passive', body, raw })
				return
			}
			// "Action: When answering a riddle, spend 1 [baggins] resource to …" only happens during a riddle (the `riddle` step)
			if (kind === 'action' && /^(?:When answering a riddle|While making a burgle attempt),/i.test(body)) {
				out.push({ kind: 'passive', body, raw })
				return
			}
			// "Forced: If Wild Wargs is dealt a shadow card with a riddle, it gets +2 [attack]."
			const dealt = kind === 'forced' && /^If ([^,"]+? is dealt a shadow card with (?:a riddle|a burgle effect)),\s*(.*)$/i.exec(body)
			if (dealt) {
				out.push({ kind: 'forced', timing: 'After ' + dealt[1], body: dealt[2], raw })
				return
			}
			const a: Ability = { kind, body, raw }
			if (k === 'last gasp') a.timing = 'When this enemy is destroyed'
			if (k === 'resolution') a.timing = 'When this stage is defeated'
			const when = mk.phase?.replace(/^Valour\s*/, '')
			if (when) a.phase = when.toLowerCase()
			if (mk.phase?.startsWith('Valour')) a.valour = true
			const lim = /\(Limit (once|twice|\d+ times?) per (phase|round|game|attack)[^)]*\)\.?/i.exec(a.body) ?? /(?<=\. )Limit (once|twice|\d+ times?) per (phase|round|game)\.?$/i.exec(a.body)
			if (lim) {
				a.limit = lim[2].toLowerCase() as Ability['limit']
				const times = /twice/i.test(lim[1]) ? 2 : parseInt(lim[1]) || 1
				if (times > 1) a.times = times
				a.body = a.body.replace(lim[0], '').trim()
			}
			// (Ambush: whoever is engaged with its enemy; cantUse() checks who that is)
			if (kind === 'action' && /any player may trigger this action|^The engaged player discards /i.test(a.body)) a.anyone = true
			const all = / ?This effect may be triggered by each player once (?:each|per) (phase|round|game)\./i.exec(a.body)
			if (all) {
				a.limit = all[1].toLowerCase() as Ability['limit']
				a.each = true
				a.body = a.body.replace(all[0], '').trim()
			}
			if ((kind === 'response' || kind === 'forced') && !a.timing) a.body = a.body.replace(/^((?:When|After) [^:]+?) \(choose (?:one|1)\):\s*/i, '$1, (choose 1): ')
			if ((kind === 'response' || kind === 'forced') && !a.timing) {
				const tm = /^((?:After|When|Each time|At the (?:beginning|start|end) of)(?:[^,]|,(?= (?:or )?\[(?:leadership|lore|spirit|tactics)\]))+),\s*(.*)$/i.exec(a.body)
				const bare = /^(At the (?:beginning|start|end) of (?:the|each) (?:round|(?:resource|planning|quest|travel|encounter|combat|refresh) phase)) (?=[a-z])(.*)$/i.exec(a.body)
				// "If X is the active location at the end of the quest phase, …" / "Return it to the staging area at the end of the combat phase."
				const late = /^((?:(?!\. ).)*?),? at the (end|beginning) of (?:the|each|any) (round|(?:quest|combat|encounter|planning|travel|refresh|resource) phase)(.*)$/i.exec(a.body)
				if (tm && /\s*\(choose (?:one|1)\)$/i.test(tm[1])) {
					tm[2] = `(choose 1): ${tm[2]}`
					tm[1] = tm[1].replace(/\s*\(choose (?:one|1)\)$/i, '')
				}
				if (bare) {
					a.timing = bare[1]
					a.body = bare[2]
				} else if (tm) {
					a.timing = tm[1]
					a.body = tm[2]
				} else if (late && late[1]) {
					a.timing = `At the ${late[2]} of the ${late[3]}`
					a.body = late[1] + late[4]
				}
			}
			if (kind === 'action' || kind === 'response') {
				const cm = COST.exec(a.body)
				if (cm && !/^Place \d+ progress|to immediately declare it as an attacker \(and resolve its attack\) against any eligible enemy target/i.test(a.body)) {
					a.cost = cm[1]
					a.body = cm[2].replace(/^./, (c) => c.toUpperCase())
				}
			}
			out.push(a)
		})
	}
	if (text) parse(text)
	if (shadow) parse(/^\s*Shadow:/i.test(plain(shadow)) ? shadow : 'Shadow: ' + shadow)
	cache.set(key, out)
	return out
}

/** Sentences of an effect (not split inside parentheses or quotes). */
export function sentences(t: string): string[] {
	const out: string[] = []
	let depth = 0
	let q = false
	let cur = ''
	for (let i = 0; i < t.length; i++) {
		const ch = t[i]
		cur += ch
		if (ch === '(') depth++
		else if (ch === ')') depth = Math.max(0, depth - 1)
		else if (ch === '"') {
			q = !q
			// '… gains: "Forced: X." Next sentence'
			if (!q && /[.!]"$/.test(cur) && (i + 1 >= t.length || t[i + 1] === ' ')) {
				out.push(cur.trim())
				cur = ''
				continue
			}
		}
		if (!q && depth === 0 && (ch === '.' || ch === '!') && (i + 1 >= t.length || t[i + 1] === ' ')) {
			out.push(cur.trim())
			cur = ''
		} else if (!q && ch === ')' && depth === 0 && /\."?\)$/.test(cur) && (i + 1 >= t.length || t[i + 1] === ' ')) {
			out.push(cur.trim())
			cur = ''
		}
	}
	if (cur.trim()) out.push(cur.trim())
	return out
}
