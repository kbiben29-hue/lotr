import { useMemo, useState } from 'react'
import { BOXES, card, DECKS, ringsDeck, starterDeck, STARTERS, type PlayerDeck } from '../data/data'
import { cardImg, HandCard } from './Card'
import type { SavedGame } from '../store'

// ───────────────────────────── home ─────────────────────────────

export function Home({ games, onNew, onOpen, onDelete }: { games: SavedGame[]; onNew: () => void; onOpen: (id: string) => void; onDelete: (id: string) => void }) {
	return (
		<div className="screen home">
			<header className="hero">
				<h1>
					The Lord of the Rings<span>The Card Game</span>
				</h1>
				<p className="sub">An unofficial table for the LCG: every scenario, 1–4 players on one device. Card data from DragnCards and RingsDB.</p>
			</header>
			<button className="primary big" onClick={onNew}>
				⚔ New game
			</button>
			{games.length > 0 && (
				<section className="panel">
					<h3>Your games</h3>
					<ul className="games">
						{games.map((s) => (
							<li key={s.id}>
								<button className="game-card" onClick={() => onOpen(s.id)}>
									{s.game.quest != null && s.game.inst[s.game.quest] ? <img src={cardImg(s.game.inst[s.game.quest].id, 'B')} alt="" className="land" /> : <img src={cardImg(s.heroes[0] ?? '')} alt="" />}
									<span>
										<b>{s.title}</b>
										<small>
											{s.game.players.map((p) => p.name).join(', ')} · {s.game.ended ? (s.game.ended.win ? `won (score ${s.game.ended.score})` : 'lost') : `round ${Math.max(1, s.game.round)}`} · {new Date(s.updated).toLocaleDateString()}
										</small>
									</span>
								</button>
								<button className="ghost danger" title="Delete" onClick={() => confirm(`Delete “${s.title}”?`) && onDelete(s.id)}>
									🗑
								</button>
							</li>
						))}
					</ul>
				</section>
			)}
			<p className="fine">
				Fan project, no official standing. The Lord of the Rings: The Card Game is © Fantasy Flight Games / Middle-earth Enterprises. Card pictures and data: DragnCards LotR plugin, RingsDB.
			</p>
		</div>
	)
}

// ───────────────────────────── new game ─────────────────────────────

export interface NewGameSetup {
	scenario: string
	title: string
	mode: 'easy' | 'normal' | 'nightmare'
	players: { name: string; deck: PlayerDeck }[]
}

const MODES: ('easy' | 'normal' | 'nightmare')[] = ['easy', 'normal', 'nightmare']
const MODE_TEXT = { easy: 'Easy: the scenario without its nastiest encounter cards, and each hero starts with 1 extra resource.', normal: 'The standard game.', nightmare: 'Nightmare: the scenario plus its Nightmare deck.' }

export function NewGame({ decks, onSaveDeck, onStart, onBack }: { decks: PlayerDeck[]; onSaveDeck: (d: PlayerDeck) => void; onStart: (s: NewGameSetup) => void; onBack: () => void }) {
	const [box, setBox] = useState<number | null>(null)
	const [quest, setQuest] = useState<number | null>(null)
	const [mode, setMode] = useState<'easy' | 'normal' | 'nightmare'>('normal')
	const [count, setCount] = useState(1)
	const [players, setPlayers] = useState<{ name: string; deck: PlayerDeck | null }[]>([0, 1, 2, 3].map((k) => ({ name: `Player ${k + 1}`, deck: k === 0 ? starterDeck('coreLeadership') : null })))
	const [choosing, setChoosing] = useState<number | null>(null)
	const B = box != null ? BOXES[box] : null
	const Q = B && quest != null ? B.quests[quest] : null
	const key = Q ? Q.modes[mode] ?? Q.modes.normal : null
	const ready = !!key && DECKS[key] && players.slice(0, count).every((p) => p.deck && p.deck.heroes.length)
	if (choosing != null)
		return (
			<DeckPicker
				decks={decks}
				onSaveDeck={onSaveDeck}
				onPick={(d) => {
					setPlayers(players.map((p, k) => (k === choosing ? { ...p, deck: d } : p)))
					setChoosing(null)
				}}
				onBack={() => setChoosing(null)}
			/>
		)
	return (
		<div className="screen new-game">
			<div className="row-between">
				<button className="ghost" onClick={box == null ? onBack : quest == null ? () => setBox(null) : () => setQuest(null)}>
					← Back
				</button>
				<h2>New game</h2>
				<span />
			</div>
			{box == null ? (
				<section>
					<h3>1 · Choose a box</h3>
					<div className="box-grid">
						{BOXES.map((b, k) => (
							<button key={k} className="box-card" onClick={() => setBox(k)}>
								<QuestThumb modes={b.quests[0]?.modes} />
								<b>{b.name}</b>
								<small>{b.quests.length} scenarios</small>
							</button>
						))}
					</div>
				</section>
			) : quest == null ? (
				<section>
					<h3>2 · {B!.name}: choose a scenario</h3>
					<div className="box-grid">
						{B!.quests.map((q, k) => (
							<button key={k} className="box-card" onClick={() => setQuest(k)}>
								<QuestThumb modes={q.modes} />
								<b>{q.name}</b>
								<small>{Object.keys(q.modes).join(' · ')}</small>
							</button>
						))}
					</div>
				</section>
			) : (
				<section className="setup">
					<div className="chosen">
						<QuestThumb modes={Q!.modes} />
						<div>
							<h3>{Q!.name}</h3>
							<small>{B!.name}</small>
							<div className="seg">
								{MODES.filter((m) => Q!.modes[m]).map((m) => (
									<button key={m} className={m === mode ? 'on' : ''} onClick={() => setMode(m)}>
										{m[0].toUpperCase() + m.slice(1)}
									</button>
								))}
							</div>
							<p className="sub">{MODE_TEXT[mode]}</p>
						</div>
					</div>
					<h3>3 · Players</h3>
					<div className="seg">
						{[1, 2, 3, 4].map((k) => (
							<button key={k} className={k === count ? 'on' : ''} onClick={() => setCount(k)}>
								{k} player{k > 1 ? 's' : ''}
							</button>
						))}
					</div>
					<ul className="player-list">
						{players.slice(0, count).map((p, k) => (
							<li key={k} className="panel">
								<input value={p.name} onChange={(e) => setPlayers(players.map((x, j) => (j === k ? { ...x, name: e.target.value } : x)))} />
								{p.deck ? (
									<button className="deck-line" onClick={() => setChoosing(k)}>
										<span className="heroes-row">
											{p.deck.heroes.map((h, j) => (
												<img key={j} src={cardImg(h)} alt={card(h).name} />
											))}
										</span>
										<span>
											<b>{p.deck.name}</b>
											<small>
												{p.deck.heroes.map((h) => card(h).name).join(', ')} · {p.deck.cards.length} cards · threat {p.deck.heroes.reduce((s, h) => s + (Number(card(h).cost) || 0), 0)}
											</small>
											<small className="change">Tap to change deck</small>
										</span>
									</button>
								) : (
									<button onClick={() => setChoosing(k)}>Choose a deck…</button>
								)}
							</li>
						))}
					</ul>
					<button
						className="primary big"
						disabled={!ready}
						onClick={() =>
							onStart({
								scenario: key!,
								title: `${Q!.name}${mode !== 'normal' ? ` (${mode})` : ''}`,
								mode,
								players: players.slice(0, count).map((p) => ({ name: p.name.trim() || 'Player', deck: p.deck! })),
							})
						}
					>
						Set up the table
					</button>
				</section>
			)}
		</div>
	)
}
function QuestThumb({ modes }: { modes?: Record<string, string> }) {
	const key = modes?.normal ?? (modes ? Object.values(modes)[0] : undefined)
	const first = key ? DECKS[key]?.cards.find(([, , to]) => to === 'sharedQuestDeck')?.[0] : undefined
	return first ? <img className="thumb land" src={cardImg(first, 'A')} alt="" loading="lazy" /> : <div className="thumb land empty-thumb">📜</div>
}

// ───────────────────────────── decks ─────────────────────────────

/** RingsDB: deck / decklist URL or number → the public API address(es) to try. */
export function ringsUrls(input: string): string[] {
	const t = input.trim()
	const dl = /decklist\/view\/(\d+)/.exec(t)
	if (dl) return [`https://ringsdb.com/api/public/decklist/${dl[1]}`]
	const dk = /deck\/(?:view|edit)\/(\d+)/.exec(t)
	if (dk) return [`https://ringsdb.com/api/public/deck/${dk[1]}`]
	if (/^\d+$/.test(t)) return [`https://ringsdb.com/api/public/decklist/${t}`, `https://ringsdb.com/api/public/deck/${t}`]
	return []
}

function DeckPicker({ decks, onSaveDeck, onPick, onBack }: { decks: PlayerDeck[]; onSaveDeck: (d: PlayerDeck) => void; onPick: (d: PlayerDeck) => void; onBack: () => void }) {
	const [url, setUrl] = useState('')
	const [busy, setBusy] = useState(false)
	const [msg, setMsg] = useState('')
	const [look, setLook] = useState<PlayerDeck | null>(null)
	const starters = useMemo(() => STARTERS.filter((s) => DECKS[s.key]).map((s) => starterDeck(s.key)), [])
	const load = async () => {
		const urls = ringsUrls(url)
		if (!urls.length) {
			setMsg('Paste a RingsDB link (ringsdb.com/decklist/view/… or a shared ringsdb.com/deck/view/…) or a decklist number.')
			return
		}
		setBusy(true)
		setMsg('')
		for (const u of urls) {
			try {
				const r = await fetch(u)
				if (!r.ok) continue
				const j = await r.json()
				const { deck, skipped } = ringsDeck(j, `ringsdb:${u}`)
				if (!deck.heroes.length) {
					setMsg('That deck has no heroes the game knows.')
					break
				}
				onSaveDeck(deck)
				setMsg(`Imported “${deck.name}”${skipped.length ? ` (${skipped.length} unknown card${skipped.length > 1 ? 's' : ''} skipped)` : ''}.`)
				setUrl('')
				setBusy(false)
				return
			} catch {
				/* try the next one */
			}
		}
		setBusy(false)
		setMsg((m) => m || 'RingsDB didn’t return that deck. Private decks must be shared (Deck → Share) to import them.')
	}
	if (look)
		return (
			<div className="screen">
				<div className="row-between">
					<button className="ghost" onClick={() => setLook(null)}>
						← Back
					</button>
					<h2>{look.name}</h2>
					<button className="primary" onClick={() => onPick(look)}>
						Use this deck
					</button>
				</div>
				<h4>Heroes</h4>
				<div className="hand mini">
					{look.heroes.map((id, k) => (
						<HandCard key={k} id={id} />
					))}
				</div>
				<h4>{look.cards.length} cards</h4>
				<div className="hand mini pile-list">
					{look.cards.map((id, k) => (
						<HandCard key={k} id={id} />
					))}
				</div>
				<p className="sub">Hold a card to read it.</p>
			</div>
		)
	const DeckRow = ({ d }: { d: PlayerDeck }) => (
		<li>
			<button className="deck-line" onClick={() => onPick(d)}>
				<span className="heroes-row">
					{d.heroes.map((h, j) => (
						<img key={j} src={cardImg(h)} alt={card(h).name} />
					))}
				</span>
				<span>
					<b>{d.name}</b>
					<small>
						{d.heroes.map((h) => card(h).name).join(', ')} · {d.cards.length} cards
					</small>
				</span>
			</button>
			<button className="ghost" onClick={() => setLook(d)} title="See the cards">
				👁
			</button>
		</li>
	)
	return (
		<div className="screen deck-picker">
			<div className="row-between">
				<button className="ghost" onClick={onBack}>
					← Back
				</button>
				<h2>Choose a deck</h2>
				<span />
			</div>
			<section className="panel">
				<h3>Import from RingsDB</h3>
				<div className="row-input">
					<input placeholder="https://ringsdb.com/decklist/view/…" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && load()} />
					<button className="primary" disabled={busy || !url.trim()} onClick={load}>
						{busy ? 'Loading…' : 'Import'}
					</button>
				</div>
				{msg && <p className="sub">{msg}</p>}
			</section>
			{decks.length > 0 && (
				<section>
					<h3>My decks</h3>
					<ul className="deck-list">
						{decks.map((d, k) => (
							<DeckRow key={k} d={d} />
						))}
					</ul>
				</section>
			)}
			<section>
				<h3>Starter decks</h3>
				<ul className="deck-list">
					{starters.map((d, k) => (
						<DeckRow key={k} d={d} />
					))}
				</ul>
			</section>
		</div>
	)
}
