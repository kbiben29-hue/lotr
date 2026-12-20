// The deck builder: pick 1-3 heroes, tap cards to add them, tap them in your deck to take them out.
// Every change is saved straight away (onSave), so nothing is lost by leaving.
import { useEffect, useMemo, useRef, useState } from 'react'
import { card, type CardDef, type PlayerDeck } from '../data/data'
import { cardPool, cardProblem, checkDeck, copiesOf, copyLimit, DECK_TYPES, heroProblem, HOBBIT_PACKS, isSagaHero, MIN_CARDS, poolPacks, SAGA_PACKS, spheresOf } from '../data/builder'
import { HandCard, Icon } from './Card'

const SPHERES: [string, string][] = [
	['Leadership', 'leadership'],
	['Tactics', 'tactics'],
	['Spirit', 'spirit'],
	['Lore', 'lore'],
	['Neutral', ''],
	['Fellowship', 'fellowship'],
	['Baggins', 'baggins'],
]
const TYPE_NAME: Record<string, string> = { Ally: 'Allies', Attachment: 'Attachments', Event: 'Events' }
const COSTS = [0, 1, 2, 3, 4, 5]
const STEP = 60
const costNum = (c: CardDef) => (typeof c.cost === 'number' ? c.cost : 99)
const plain = (s: string) =>
	s
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.replace(/<[^>]+>/g, '')
		.replace(/’/g, "'")
		.toLowerCase()
const toggle = <T,>(xs: T[], x: T) => (xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x])
type Tab = 'heroes' | 'cards' | 'deck'

export function Builder({ start, onSave, onUse, onBack }: { start: PlayerDeck; onSave: (d: PlayerDeck) => boolean; onUse?: (d: PlayerDeck) => void; onBack: () => void }) {
	const [deck, setDeck] = useState(start)
	const [past, setPast] = useState<PlayerDeck[]>([])
	const [tab, setTab] = useState<Tab>(start.heroes.length ? (start.cards.length ? 'deck' : 'cards') : 'heroes')
	const [spheres, setSpheres] = useState<string[]>([])
	const [types, setTypes] = useState<string[]>([])
	const [costs, setCosts] = useState<number[]>([])
	const [box, setBox] = useState('')
	const [q, setQ] = useState('')
	const [shown, setShown] = useState(STEP)
	const [msg, setMsg] = useState('')
	const [checkOpen, setCheckOpen] = useState(false)
	const timer = useRef(0)
	const say = (m: string) => {
		setMsg(m)
		window.clearTimeout(timer.current)
		timer.current = window.setTimeout(() => setMsg(''), 2600)
	}
	useEffect(() => () => window.clearTimeout(timer.current), [])

	const keep = (d: PlayerDeck) => {
		setDeck(d)
		if (!onSave(d)) say('Your browser’s storage is full, so this deck isn’t being saved. Delete an old game or deck.')
	}
	const change = (d: PlayerDeck) => {
		setPast((p) => [...p.slice(-60), deck])
		keep(d)
	}
	const undo = () => {
		const prev = past[past.length - 1]
		if (!prev) return
		setPast(past.slice(0, -1))
		keep({ ...prev, name: deck.name })
	}
	const tapHero = (id: string) => {
		if (deck.heroes.includes(id)) return change({ ...deck, heroes: deck.heroes.filter((h) => h !== id) })
		const why = heroProblem(deck.heroes, id)
		if (why) return say(why)
		change({ ...deck, heroes: [...deck.heroes, id] })
	}
	const addCard = (id: string) => {
		const why = cardProblem(deck.cards, id)
		if (why) return say(why)
		change({ ...deck, cards: [...deck.cards, id] })
	}
	const takeOut = (id: string) => {
		const i = deck.cards.lastIndexOf(id)
		if (i < 0) return
		change({ ...deck, cards: deck.cards.filter((_, k) => k !== i) })
		say(`Took out 1 ${card(id).name}. ↶ puts it back.`)
	}

	const ck = useMemo(() => checkDeck(deck), [deck])
	const packs = useMemo(poolPacks, [])
	const mine = spheresOf(deck.heroes)
	// with heroes picked and no sphere chosen, show what those heroes can pay for
	const activeSpheres = spheres.length ? spheres : tab === 'cards' && mine.length ? [...mine, 'Neutral'] : []
	const list = useMemo(() => {
		const words = plain(q).split(/\s+/).filter(Boolean)
		const inBox = box === 'hobbit' ? HOBBIT_PACKS : box === 'saga' ? SAGA_PACKS : box && box !== 'official' ? [box] : null
		const num = (c: CardDef) => (c.type === 'Hero' ? 0 : costNum(c))
		return cardPool()
			.filter(({ c, packs }) => {
				if ((c.type === 'Hero') !== (tab === 'heroes')) return false
				if (activeSpheres.length && !activeSpheres.includes(c.sphere!)) return false
				if (tab === 'cards' && types.length && !types.includes(c.type)) return false
				if (tab === 'cards' && costs.length && !costs.includes(Math.min(5, costNum(c)))) return false
				if (box === 'official' && packs.every((p) => /^ALeP/.test(p))) return false
				if (inBox && !packs.some((p) => inBox.includes(p))) return false
				if (!words.length) return true
				const t = plain(`${c.name} ${c.type} ${c.sphere} ${c.traits ?? ''} ${c.kw ?? ''} ${c.text ?? ''}`)
				return words.every((w) => t.includes(w))
			})
			.map((x) => x.c)
			.sort((a, b) => SPHERES.findIndex(([s]) => s === a.sphere) - SPHERES.findIndex(([s]) => s === b.sphere) || DECK_TYPES.indexOf(a.type as 'Ally') - DECK_TYPES.indexOf(b.type as 'Ally') || num(a) - num(b) || a.name.localeCompare(b.name))
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [tab, activeSpheres.join(), types, costs, box, q])
	useEffect(() => setShown(STEP), [list])
	useEffect(() => void window.scrollTo(0, 0), [tab])
	// more cards as you scroll
	const end = useRef<HTMLDivElement>(null)
	useEffect(() => {
		const el = end.current
		if (!el) return
		const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setShown((k) => k + STEP), { rootMargin: '600px' })
		io.observe(el)
		return () => io.disconnect()
	}, [tab, shown, list])

	const unique = [...new Set(deck.cards)].map(card)
	const groups = [...DECK_TYPES, 'Other'].map((t) => [t, unique.filter((c) => (t === 'Other' ? !(DECK_TYPES as readonly string[]).includes(c.type) : c.type === t)).sort((a, b) => costNum(a) - costNum(b) || a.name.localeCompare(b.name))] as const)
	const curve = COSTS.map((k) => deck.cards.filter((id) => Math.min(5, costNum(card(id))) === k).length)
	const top = Math.max(1, ...curve)
	const filtered = !!(spheres.length || types.length || costs.length || box || q)

	return (
		<div className="screen builder">
			<div className="builder-top">
				<div className="row-input">
					<button className="ghost" onClick={onBack} aria-label="Back">
						←
					</button>
					<input aria-label="Deck name" value={deck.name} maxLength={60} onChange={(e) => keep({ ...deck, name: e.target.value })} onBlur={() => !deck.name.trim() && keep({ ...deck, name: 'My deck' })} />
					<button disabled={!past.length} onClick={undo} aria-label="Undo" title="Undo">
						↶
					</button>
					{onUse && (
						<button className="primary" disabled={!deck.heroes.length} onClick={() => onUse(deck)}>
							Play it
						</button>
					)}
				</div>
				<div className="builder-tabs" role="tablist">
					<button role="tab" aria-selected={tab === 'heroes'} className={tab === 'heroes' ? 'on' : ''} onClick={() => setTab('heroes')}>
						Heroes <small>{deck.heroes.length}/3</small>
					</button>
					<button role="tab" aria-selected={tab === 'cards'} className={tab === 'cards' ? 'on' : ''} onClick={() => setTab('cards')}>
						Add cards
					</button>
					<button role="tab" aria-selected={tab === 'deck'} className={tab === 'deck' ? 'on' : ''} onClick={() => setTab('deck')}>
						My deck{' '}
						<small>
							{deck.cards.length}/{MIN_CARDS}
						</small>
					</button>
				</div>
				<button className={`builder-check ${ck.ok ? 'good' : 'bad'}`} aria-expanded={checkOpen} onClick={() => setCheckOpen(!checkOpen)}>
					<span>{ck.ok ? '✔ Legal deck' : `✖ ${ck.errors[0]}${ck.errors.length > 1 ? ` (+${ck.errors.length - 1} more)` : ''}`}</span>
					<span>
						{ck.warnings.length > 0 && `⚠ ${ck.warnings.length} · `}<Icon k="threat" /> {ck.threat} {checkOpen ? '▴' : '▾'}
					</span>
				</button>
				{checkOpen && (
					<ul className="builder-notes">
						{ck.errors.map((e) => (
							<li key={e}>✖ {e}</li>
						))}
						{ck.warnings.map((e) => (
							<li key={e}>⚠ {e}</li>
						))}
						<li>
							<Icon k="threat" /> Starting threat {ck.threat}
						</li>
						{!ck.ok && deck.heroes.length > 0 && <li>You can still play it as it is.</li>}
					</ul>
				)}
				{msg && (
					<p className="builder-msg" role="status">
						{msg}
					</p>
				)}
			</div>

			{deck.heroes.length > 0 && tab !== 'cards' && (
				<section>
					<h4>Your heroes</h4>
					<div className="pick-grid heroes">
						{deck.heroes.map((id) => (
							<HandCard key={id} id={id} selected onClick={() => tapHero(id)} note="✕" />
						))}
					</div>
				</section>
			)}

			{tab !== 'deck' && (
				<>
					<section className="filters">
						<div className="seg">
							{SPHERES.map(([s, icon]) => (
								<button key={s} className={`sphere ic-${s.toLowerCase()} ${activeSpheres.includes(s) ? 'on' : ''}`} aria-pressed={activeSpheres.includes(s)} onClick={() => setSpheres(toggle(spheres.length ? spheres : activeSpheres, s))}>
									{icon ? <Icon k={icon} /> : <span className="ic ic-neutral" />} {s}
								</button>
							))}
						</div>
						{tab === 'cards' && (
							<div className="seg">
								{DECK_TYPES.map((t) => (
									<button key={t} className={types.includes(t) ? 'on' : ''} aria-pressed={types.includes(t)} onClick={() => setTypes(toggle(types, t))}>
										{TYPE_NAME[t]}
									</button>
								))}
								<span className="cost-seg">
									{COSTS.map((k) => (
										<button key={k} className={costs.includes(k) ? 'on' : ''} aria-pressed={costs.includes(k)} aria-label={`Cost ${k === 5 ? '5 or more, or X' : k}`} onClick={() => setCosts(toggle(costs, k))}>
											{k === 5 ? '5+' : k}
										</button>
									))}
								</span>
							</div>
						)}
						<div className="row-input">
							<input type="search" aria-label="Search" placeholder="Name, trait or words on the card" value={q} onChange={(e) => setQ(e.target.value)} />
							<select aria-label="Box" value={box} onChange={(e) => setBox(e.target.value)}>
								<option value="">All boxes</option>
								<option value="official">Official boxes only (no fan-made ALeP)</option>
								<option value="hobbit">The Hobbit (both boxes)</option>
								<option value="saga">The Lord of the Rings (all 6 boxes)</option>
								{packs.map((p) => (
									<option key={p} value={p}>
										{p}
									</option>
								))}
							</select>
						</div>
						<p className="sub">
							{list.length} {tab === 'heroes' ? 'heroes' : 'cards'}. {tab === 'heroes' ? 'Tap a hero to pick them.' : 'Tap a card to add a copy.'} Hold it to read it.{' '}
							{filtered && (
								<button className="link" onClick={() => (setSpheres([]), setTypes([]), setCosts([]), setBox(''), setQ(''))}>
									Clear filters
								</button>
							)}
						</p>
					</section>
					<div className={`pick-grid ${tab === 'heroes' ? 'heroes' : ''}`}>
						{list.slice(0, shown).map((c) => {
							if (tab === 'heroes') {
								const on = deck.heroes.includes(c.id)
								return <HandCard key={c.id} id={c.id} selected={on} dim={!on && !!heroProblem(deck.heroes, c.id)} note={on ? '✔' : isSagaHero(c) ? 'Saga' : undefined} onClick={() => tapHero(c.id)} />
							}
							const k = copiesOf(deck.cards, c.id)
							const here = deck.cards.includes(c.id)
							return (
								<div key={c.id} className="pick-card">
									<HandCard id={c.id} selected={here} dim={k >= copyLimit(c)} note={k ? `${k}/${copyLimit(c)}` : undefined} onClick={() => addCard(c.id)} />
									{here && (
										<button className="minus" aria-label={`Take out 1 ${c.name}`} onClick={() => takeOut(c.id)}>
											−
										</button>
									)}
								</div>
							)
						})}
					</div>
					{!list.length && <p className="empty">Nothing matches these filters.</p>}
					{shown < list.length && <div ref={end} className="more-end" />}
				</>
			)}

			{tab === 'deck' && (
				<>
					{!deck.cards.length && <p className="empty">No cards yet. Open “Add cards” and tap the ones you want.</p>}
					{deck.cards.length > 0 && (
						<>
							<div className="curve" role="img" aria-label={`Cards by cost: ${curve.map((n, k) => `${k === 5 ? '5 or more' : k}: ${n}`).join(', ')}`}>
								{curve.map((n, k) => (
									<span key={k}>
										<small>{n}</small>
										<i style={{ height: `${(n / top) * 44}px` }} />
										<b>{k === 5 ? '5+' : k}</b>
									</span>
								))}
							</div>
							<p className="sub">Number of cards at each cost. Tap a card to take one copy out; hold it to read it.</p>
						</>
					)}
					{groups.map(([t, cs]) =>
						cs.length ? (
							<section key={t}>
								<h4>
									{TYPE_NAME[t] ?? 'Other cards'} ({deck.cards.filter((id) => cs.some((c) => c.id === id)).length})
								</h4>
								<div className="pick-grid">
									{cs.map((c) => (
										<HandCard key={c.id} id={c.id} dim={ck.unpayable.includes(c.id)} note={`${ck.unpayable.includes(c.id) ? '⚠ ' : ''}×${deck.cards.filter((x) => x === c.id).length}`} onClick={() => takeOut(c.id)} />
									))}
								</div>
							</section>
						) : null,
					)}
				</>
			)}
		</div>
	)
}
