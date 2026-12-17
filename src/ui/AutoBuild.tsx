// "Build one for me": the quest you're playing + the boxes you own → a few different decks, or two that work together,
// or a walk through building one step by step.
import { useEffect, useMemo, useState } from 'react'
import { BOXES, card, type PlayerDeck } from '../data/data'
import { cardPool, cardProblem, checkDeck, copiesOf, copyLimit, heroProblem, isSagaHero, MIN_CARDS, poolPacks } from '../data/builder'
import { buildDeck, deckIdeas, deckPair, fillDeck, PLANS, questProfile, ROLE_NAME, rolesOf, STEPS, suggest, type Idea, type Role } from '../data/autobuild'
import { loadOwned, saveOwned } from '../store'
import { HandCard } from './Card'

export interface AutoBuildProps {
	/** Scenario key, when a game is being set up. */
	quest?: string
	/** Heroes the other hand plays (two-handed). */
	taken?: string[]
	onSave: (d: PlayerDeck) => PlayerDeck | null
	onPlay?: (d: PlayerDeck) => void
	onPlayBoth?: (a: PlayerDeck, b: PlayerDeck) => void
	onEdit: (d: PlayerDeck) => void
	onBack: () => void
}
const heroNames = (d: PlayerDeck) => d.heroes.map((h) => card(h).name).join(', ')

export function AutoBuild({ quest: given, taken, onSave, onPlay, onPlayBoth, onEdit, onBack }: AutoBuildProps) {
	const [quest, setQuest] = useState(given ?? BOXES[0].quests[0].modes.normal)
	const [owned, setOwned] = useState<string[] | null>(loadOwned)
	const [boxes, setBoxes] = useState(false)
	const [heroes, setHeroes] = useState<string[]>([])
	const [choosing, setChoosing] = useState(false)
	const [q, setQ] = useState('')
	const [plan, setPlan] = useState('')
	const [seed, setSeed] = useState(1)
	const [ideas, setIdeas] = useState<Idea[] | null>(null)
	const [pair, setPair] = useState(false)
	const [busy, setBusy] = useState(false)
	const [walk, setWalk] = useState<Idea | null>(null)
	const [err, setErr] = useState('')
	const packs = useMemo(poolPacks, [])
	const prof = useMemo(() => questProfile(quest), [quest])
	const opts = { quest, owned, heroes, taken, seed }
	const pool = useMemo(() => {
		const own = owned && new Set(owned)
		return cardPool().filter((x) => x.c.type === 'Hero' && !isSagaHero(x.c) && (!own || x.packs.some((p) => own.has(p))))
	}, [owned])
	useEffect(() => void window.scrollTo(0, 0), [walk, choosing, boxes])

	const own = (v: string[] | null) => {
		setOwned(v)
		saveOwned(v)
		setIdeas(null)
	}
	const go = (two: boolean, s: number) => {
		setBusy(true)
		setErr('')
		setSeed(s)
		// let the button show it's working first
		window.setTimeout(() => {
			try {
				const o = { ...opts, seed: s }
				const out = two ? deckPair(o) : plan ? [buildDeck(o, plan), buildDeck({ ...o, seed: s + 100 }, plan)] : deckIdeas(o)
				setIdeas(out.filter((i) => i.deck.heroes.length))
				setPair(two)
				if (!out.some((i) => i.deck.heroes.length)) setErr('There are no heroes in the boxes you ticked.')
			} finally {
				setBusy(false)
			}
		}, 30)
	}
	const keep = (i: Idea, then: (d: PlayerDeck) => void) => {
		const d = onSave(i.deck)
		if (d) then(d)
		else setErr('Your browser’s storage is full. Delete an old game or deck first.')
	}

	if (walk) return <Walk idea={walk} opts={opts} onBack={() => setWalk(null)} onDone={(d) => keep({ ...walk, deck: d }, onEdit)} />
	if (boxes) {
		const on = new Set(owned ?? packs)
		const official = packs.filter((p) => !/^ALeP/.test(p))
		return (
			<div className="screen">
				<div className="row-between">
					<h2>Which boxes do you own?</h2>
					<button className="primary" onClick={() => setBoxes(false)}>
						Done
					</button>
				</div>
				<p className="sub">This is remembered, so you only do it once.</p>
				<div className="btns">
					<button className={!owned ? 'on' : ''} onClick={() => own(null)}>
						Everything
					</button>
					<button onClick={() => own(official)}>Official boxes only</button>
					<button onClick={() => own([])}>None</button>
				</div>
				<div className="own-list">
					{packs.map((p) => (
						<label key={p}>
							<input
								type="checkbox"
								checked={on.has(p)}
								onChange={() => {
									const next = packs.filter((x) => (x === p ? !on.has(x) : on.has(x)))
									own(next.length === packs.length ? null : next)
								}}
							/>
							{p}
						</label>
					))}
				</div>
			</div>
		)
	}
	if (choosing) {
		const words = q.toLowerCase().split(/\s+/).filter(Boolean)
		const list = pool.filter(({ c }) => words.every((w) => `${c.name} ${c.sphere} ${c.traits ?? ''}`.toLowerCase().includes(w))).sort((a, b) => a.c.name.localeCompare(b.c.name))
		return (
			<div className="screen">
				<div className="row-between">
					<h2>Build around…</h2>
					<button className="primary" onClick={() => setChoosing(false)}>
						Done
					</button>
				</div>
				<p className="sub">Tap up to 3 heroes you want in the deck. The rest are picked for you. Hold a card to read it.</p>
				<div className="row-input">
					<input type="search" aria-label="Search heroes" placeholder="Name, sphere or trait" value={q} onChange={(e) => setQ(e.target.value)} />
				</div>
				<div className="pick-grid heroes">
					{list.map(({ c }) => {
						const on = heroes.includes(c.id)
						const no = !on && !!heroProblem(heroes, c.id)
						return (
							<HandCard
								key={c.id}
								id={c.id}
								selected={on}
								dim={no}
								note={on ? '✔' : undefined}
								onClick={() => {
									if (no) return
									setHeroes(on ? heroes.filter((h) => h !== c.id) : [...heroes, c.id])
									setIdeas(null)
								}}
							/>
						)
					})}
				</div>
			</div>
		)
	}
	return (
		<div className="screen auto">
			<div className="row-between">
				<button className="ghost" onClick={onBack}>
					← Back
				</button>
				<h2>Build one for me</h2>
				<span />
			</div>
			<section className="panel">
				<h3>The quest</h3>
				{given ? (
					<b>{prof.name.replace(/^ALeP /, '')}</b>
				) : (
					<select
						aria-label="Quest"
						className="wide-select"
						value={quest}
						onChange={(e) => {
							setQuest(e.target.value)
							setIdeas(null)
						}}
					>
						{BOXES.map((b) => (
							<optgroup key={b.name} label={b.name}>
								{b.quests.map((x) => {
									const k = x.modes.normal ?? Object.values(x.modes)[0]
									return (
										<option key={k} value={k}>
											{x.name.replace(/^ALeP /, '')}
										</option>
									)
								})}
							</optgroup>
						))}
					</select>
				)}
				<ul className="builder-notes open">
					{prof.notes.map((t) => (
						<li key={t}>{t}</li>
					))}
				</ul>
			</section>
			<section className="panel">
				<div className="row-between">
					<span>
						<b>Your boxes:</b> {!owned ? 'every box' : `${owned.length} of ${packs.length}`}
					</span>
					<button onClick={() => setBoxes(true)} aria-label="Change which boxes you own">
						✏️
					</button>
				</div>
				<h4>Build around (if you like)</h4>
				<div className="pick-grid around">
					{heroes.map((h) => (
						<HandCard
							key={h}
							id={h}
							selected
							note="✕"
							onClick={() => {
								setHeroes(heroes.filter((x) => x !== h))
								setIdeas(null)
							}}
						/>
					))}
					{heroes.length < 3 && (
						<button className="add-hero" onClick={() => setChoosing(true)}>
							＋<small>a hero</small>
						</button>
					)}
				</div>
				<h4>Play style</h4>
				<select
					aria-label="Play style"
					className="wide-select"
					value={plan}
					onChange={(e) => {
						setPlan(e.target.value)
						setIdeas(null)
					}}
				>
					<option value="">Surprise me: several different ideas</option>
					{PLANS.map((p) => (
						<option key={p.k} value={p.k}>
							{p.name}
						</option>
					))}
				</select>
				{plan && <p className="sub">{PLANS.find((p) => p.k === plan)!.text}</p>}
			</section>
			<div className="btns">
				<button className="primary big" disabled={busy} onClick={() => go(false, ideas && !pair ? seed + 1 : seed)}>
					{busy ? 'Building…' : ideas && !pair ? '🎲 Show me others' : '✨ Build decks'}
				</button>
				{(onPlayBoth || !onPlay) && (
					<button className="big" disabled={busy} onClick={() => go(true, ideas && pair ? seed + 1 : seed)}>
						{ideas && pair ? '🎲 Another pair' : '🂠🂠 Two decks that work together'}
					</button>
				)}
			</div>
			{err && <p className="msg">{err}</p>}
			{ideas && pair && ideas.length === 2 && (
				<section className="panel">
					<p>One deck quests, the other fights. No hero is in both.</p>
					<button
						className="primary big"
						onClick={() =>
							keep(ideas[0], (a) =>
								keep(ideas[1], (b) => {
									if (onPlayBoth) onPlayBoth(a, b)
									else onBack()
								}),
							)
						}
					>
						{onPlayBoth ? 'Play both' : 'Save both to My decks'}
					</button>
				</section>
			)}
			{ideas?.map((i, k) => {
				const ck = checkDeck(i.deck)
				return (
					<section key={`${seed}-${k}`} className="panel idea">
						<h3>{i.plan.name}</h3>
						<p className="sub">{i.plan.text}</p>
						<div className="pick-grid around">
							{i.deck.heroes.map((h) => (
								<HandCard key={h} id={h} />
							))}
						</div>
						<small>
							{heroNames(i.deck)} · {i.deck.cards.length} cards · threat {ck.threat} · best at {i.strong.map((r) => ROLE_NAME[r].toLowerCase()).join(', ')}
						</small>
						{!ck.ok && <p className="msg">{ck.errors[0]} Tick more boxes to fill it up.</p>}
						<details>
							<summary>See the {i.deck.cards.length} cards</summary>
							<div className="pick-grid small">
								{[...new Set(i.deck.cards)].map((id) => (
									<HandCard key={id} id={id} note={`×${i.deck.cards.filter((x) => x === id).length}`} />
								))}
							</div>
						</details>
						<div className="btns">
							{onPlay && !pair && (
								<button className="primary" onClick={() => keep(i, onPlay)}>
									Play it
								</button>
							)}
							<button className={onPlay ? '' : 'primary'} onClick={() => keep(i, onEdit)}>
								Save and change it
							</button>
							{!pair && <button onClick={() => setWalk(i)}>Walk me through it</button>}
						</div>
					</section>
				)
			})}
		</div>
	)
}

/** Step by step: each step offers the best cards for one job. */
function Walk({ idea, opts, onBack, onDone }: { idea: Idea; opts: Parameters<typeof suggest>[0]; onBack: () => void; onDone: (d: PlayerDeck) => void }) {
	const [cards, setCards] = useState<string[]>([])
	const [step, setStep] = useState(0)
	const [more, setMore] = useState(12)
	const S = STEPS[step]
	const heroes = idea.deck.heroes
	// the offers stay put while you tap; a new step looks at what the deck has by then
	const offers = useMemo(() => suggest(opts, idea.plan.k, heroes, cards, S.role as Role | undefined, 36), [step]) // eslint-disable-line react-hooks/exhaustive-deps
	useEffect(() => void window.scrollTo(0, 0), [step])
	const points = (r: Role) => Math.round([...cards, ...heroes].reduce((s, id) => s + (rolesOf(card(id))[r] ? 1 : 0), 0))
	const next = (k: number) => {
		setStep(k)
		setMore(12)
	}
	const finish = () => onDone({ ...idea.deck, cards: cards.length < MIN_CARDS ? fillDeck(opts, idea.plan.k, heroes, cards) : cards })
	const last = step === STEPS.length - 1
	return (
		<div className="screen builder">
			<div className="builder-top">
				<div className="row-between">
					<button className="ghost" onClick={() => (step ? next(step - 1) : onBack())} aria-label="Back">
						←
					</button>
					<b>
						{step + 1}/{STEPS.length} · {S.title}
					</b>
					{last ? (
						<button className="primary" onClick={finish}>
							Finish
						</button>
					) : (
						<button className="primary" onClick={() => next(step + 1)}>
							Next →
						</button>
					)}
				</div>
				<div className="walk-bar" role="img" aria-label={`${cards.length} of ${MIN_CARDS} cards`}>
					<i style={{ width: `${Math.min(100, (cards.length / MIN_CARDS) * 100)}%` }} />
					<span>
						{cards.length}/{MIN_CARDS} cards
					</span>
				</div>
			</div>
			<p>
				{S.text} {S.role && `You have ${points(S.role)} cards for this, heroes included.`} {S.add < 50 ? `Around ${S.add} cards is a good number here.` : cards.length < MIN_CARDS ? 'Tap Finish whenever you like: I’ll fill the rest.' : 'Your deck is full. Tap Finish.'}
			</p>
			<p className="sub">Best first. Tap a card to add a copy, − to take one out. Hold it to read it.</p>
			<div className="pick-grid">
				{offers.slice(0, more).map((c) => {
					const k = copiesOf(cards, c.id)
					return (
						<div key={c.id} className="pick-card">
							<HandCard id={c.id} selected={k > 0} dim={k >= copyLimit(c)} note={k ? `${k}/${copyLimit(c)}` : undefined} onClick={() => !cardProblem(cards, c.id) && setCards([...cards, c.id])} />
							{cards.includes(c.id) && (
								<button
									className="minus"
									aria-label={`Take out 1 ${c.name}`}
									onClick={() => {
										const i = cards.lastIndexOf(c.id)
										setCards(cards.filter((_, j) => j !== i))
									}}
								>
									−
								</button>
							)}
						</div>
					)
				})}
			</div>
			{!offers.length && <p className="empty">Your boxes have nothing more for this. On to the next step.</p>}
			{more < offers.length && (
				<button className="ghost" onClick={() => setMore(more + 12)}>
					More like these
				</button>
			)}
		</div>
	)
}
