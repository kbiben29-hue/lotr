import { useEffect, useMemo, useState } from 'react'
import { BOXES, card, CODES, DECKS, parseDeckFile, ringsDeck, starterDeck, STARTERS, type PlayerDeck } from '../data/data'
import { cardImg, HandCard } from './Card'
import { AutoBuild } from './AutoBuild'
import { Builder } from './Builder'
import { checkDeck } from '../data/builder'
import { newDeckId, type SavedGame } from '../store'

// ───────────────────────────── home ─────────────────────────────

export function Home({ games, onNew, onFriend, onDecks, onOpen, onDelete }: { games: SavedGame[]; onNew: () => void; onFriend: () => void; onDecks: () => void; onOpen: (id: string) => void; onDelete: (id: string) => void }) {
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
			<button className="big" onClick={onFriend}>
				🤝 Play with a friend
			</button>
			<button className="big" onClick={onDecks}>
				🂠 My decks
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

export type PlayStyle = 'solo' | 'twoHanded' | 'local' | 'online'
export interface NewGameSetup {
	scenario: string
	title: string
	mode: 'easy' | 'normal' | 'nightmare'
	style: PlayStyle
	/** Online: the friend's seat is filled when they join. */
	players: { name: string; deck: PlayerDeck | null }[]
}
const STYLES: { k: PlayStyle; label: string; text: string }[] = [
	{ k: 'solo', label: 'Solo', text: 'One deck, one player.' },
	{ k: 'twoHanded', label: 'Two-handed', text: 'You play two decks yourself; the table follows whichever deck has to act.' },
	{ k: 'local', label: 'Same device', text: '2–4 players passing one phone or tablet around.' },
	{ k: 'online', label: 'Invite a friend', text: 'Your friend plays on their own phone, tablet or computer. You get a QR code to scan and a link to send; they pick their own deck.' },
]

const MODES: ('easy' | 'normal' | 'nightmare')[] = ['easy', 'normal', 'nightmare']
const MODE_TEXT = { easy: 'Easy: the scenario without its nastiest encounter cards, and each hero starts with 1 extra resource.', normal: 'The standard game.', nightmare: 'Nightmare: the scenario plus its Nightmare deck.' }

export function NewGame({ withFriend, decks, onSaveDeck, onDeleteDeck, onStart, onBack }: { /** came from “Play with a friend” */ withFriend?: boolean; decks: PlayerDeck[]; onSaveDeck: (d: PlayerDeck) => boolean; onDeleteDeck: (id: string) => void; onStart: (s: NewGameSetup) => void; onBack: () => void }) {
	const [box, setBox] = useState<number | null>(null)
	const [quest, setQuest] = useState<number | null>(null)
	const [mode, setMode] = useState<'easy' | 'normal' | 'nightmare'>('normal')
	const [count, setCount] = useState(1)
	const [style, setStyle] = useState<PlayStyle>('solo')
	const pickStyle = (st: PlayStyle) => {
		setStyle(st)
		if (st === 'solo') setCount(1)
		else if (st === 'local') setCount(Math.max(2, count))
		else setCount(2)
		if (st === 'twoHanded') setPlayers(players.map((p, k) => (/^(Player|Deck|Friend) \d$|^Your friend$/.test(p.name) ? { ...p, name: `Deck ${k + 1}` } : p)))
		else if (st === 'online') {
			let mine = ''
			try {
				mine = localStorage.getItem('lotr.name') ?? ''
			} catch {}
			setPlayers(players.map((p, k) => (k === 1 ? { name: 'Your friend', deck: null } : k === 0 && mine && /^(Deck|Player) \d$/.test(p.name) ? { ...p, name: mine } : /^Deck \d$/.test(p.name) ? { ...p, name: `Player ${k + 1}` } : p)))
		} else setPlayers(players.map((p, k) => (/^(Deck \d|Your friend)$/.test(p.name) ? { ...p, name: `Player ${k + 1}` } : p)))
	}
	const [seats, setPlayers] = useState<{ name: string; deck: PlayerDeck | null }[]>([0, 1, 2, 3].map((k) => ({ name: `Player ${k + 1}`, deck: k === 0 ? starterDeck('coreLeadership') : null })))
	// a deck changed in the deck builder changes for every hand that plays it
	const players = seats.map((p) => (p.deck?.id ? { ...p, deck: decks.find((d) => d.id === p.deck!.id) ?? p.deck } : p))
	useEffect(() => {
		if (withFriend) pickStyle('online')
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [])
	const [choosing, setChoosing] = useState<number | null>(null)
	const B = box != null ? BOXES[box] : null
	const Q = B && quest != null ? B.quests[quest] : null
	const key = Q ? Q.modes[mode] ?? Q.modes.normal : null
	const ready = !!key && DECKS[key] && players.slice(0, count).every((p, k) => (style === 'online' && k === 1) || (p.deck && p.deck.heroes.length))
	if (choosing != null)
		return (
			<DeckPicker
				decks={decks}
				onSaveDeck={onSaveDeck}
				onDeleteDeck={onDeleteDeck}
				quest={key ?? undefined}
				taken={players.slice(0, count).flatMap((p, k) => (k === choosing || !p.deck ? [] : p.deck.heroes.map((h) => card(h).name)))}
				onPickBoth={
					style === 'twoHanded'
						? (a, b) => {
								setPlayers(players.map((p, k) => (k === 0 ? { ...p, deck: a } : k === 1 ? { ...p, deck: b } : p)))
								setChoosing(null)
							}
						: undefined
				}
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
				<h2>{style === 'online' ? 'Play with a friend' : 'New game'}</h2>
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
					<h3>3 · How are you playing?</h3>
					<div className="style-grid">
						{STYLES.map((x) => (
							<button key={x.k} className={`style-card ${x.k === style ? 'on' : ''}`} onClick={() => pickStyle(x.k)}>
								<b>{x.label}</b>
								<small>{x.text}</small>
							</button>
						))}
					</div>
					{style === 'local' && (
						<div className="seg">
							{[2, 3, 4].map((k) => (
								<button key={k} className={k === count ? 'on' : ''} onClick={() => setCount(k)}>
									{k} players
								</button>
							))}
						</div>
					)}
					<ul className="player-list">
						{players.slice(0, count).map((p, k) => (
							<li key={k} className="panel">
								{!(style === 'online' && k === 1) && <input value={p.name} onChange={(e) => setPlayers(players.map((x, j) => (j === k ? { ...x, name: e.target.value } : x)))} />}
								{style === 'online' && k === 1 ? (
									<p className="sub">🤝 Your friend picks their name and deck when they scan your QR code or open your invite link.</p>
								) : p.deck ? (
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
								style,
								players: players.slice(0, count).map((p, k) => ({ name: p.name.trim() || 'Player', deck: style === 'online' && k === 1 ? null : p.deck })),
							})
						}
					>
						{style === 'online' ? 'Invite a friend' : 'Set up the table'}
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

/** Decks: pick one for a game (onPick), or just look after them (from the home screen). */
export function DeckPicker({ decks, onSaveDeck, onDeleteDeck, onPick, onPickBoth, quest, taken, onBack }: { quest?: string; taken?: string[]; onPickBoth?: (a: PlayerDeck, b: PlayerDeck) => void; decks: PlayerDeck[]; onSaveDeck: (d: PlayerDeck) => boolean; onDeleteDeck: (id: string) => void; onPick?: (d: PlayerDeck) => void; onBack: () => void }) {
	const [auto, setAuto] = useState(false)
	const [building, setBuilding] = useState<PlayerDeck | null>(null)
	const freeName = (base: string) => {
		let k = 1
		let nm = base
		while (decks.some((d) => d.name === nm)) nm = `${base} ${++k}`
		return nm
	}
	const copy = (d: PlayerDeck, name: string): PlayerDeck => ({ id: newDeckId(), name: freeName(name), heroes: d.heroes.slice(), cards: d.cards.slice(), from: 'mine' })
	const [url, setUrl] = useState('')
	const [busy, setBusy] = useState(false)
	const [msg, setMsg] = useState('')
	const [look, setLook] = useState<PlayerDeck | null>(null)
	useEffect(() => void window.scrollTo(0, 0), [look, building, auto])
	const [browse, setBrowse] = useState<{ id: number; name: string; heroes: string[]; user?: string; likes?: number; raw: Parameters<typeof ringsDeck>[0] }[] | null>(null)
	const upload = async (f: File | undefined) => {
		if (!f) return
		const text = await f.text()
		const { deck, skipped } = parseDeckFile(text, f.name)
		if (!deck.heroes.length) {
			setMsg('That file has no heroes the game knows. Use a RingsDB download (.o8d or .txt) or a list like “3x Gandalf (Core Set)”.')
			return
		}
		onSaveDeck(deck)
		setMsg(`Loaded “${deck.name}” (${deck.heroes.length} heroes, ${deck.cards.length} cards)${skipped.length ? `; ${skipped.length} unknown card${skipped.length > 1 ? 's' : ''} skipped` : ''}.`)
	}
	const loadRecent = async () => {
		setBusy(true)
		setMsg('')
		const out: NonNullable<typeof browse> = []
		const day = new Date()
		for (let k = 0; k < 14 && out.length < 40; k++) {
			const d = new Date(day.getTime() - k * 86400000).toISOString().slice(0, 10)
			try {
				const r = await fetch(`https://ringsdb.com/api/public/decklists/by_date/${d}`)
				if (!r.ok) continue
				const list = (await r.json()) as { id: number; name: string; heroes?: Record<string, number>; slots?: Record<string, number>; nb_votes?: number; username?: string }[]
				for (const x of list) out.push({ id: x.id, name: x.name, heroes: Object.keys(x.heroes ?? {}).map((c) => CODES[c]).filter(Boolean), likes: x.nb_votes, user: x.username, raw: x })
			} catch {
				/* skip that day */
			}
		}
		setBusy(false)
		if (!out.length) setMsg('Couldn’t reach RingsDB right now.')
		setBrowse(out)
	}
	const importId = async (id: number) => {
		setBusy(true)
		try {
			const raw = browse?.find((x) => x.id === id)?.raw
			const { deck, skipped } = ringsDeck(raw ?? (await (await fetch(`https://ringsdb.com/api/public/decklist/${id}`)).json()), `ringsdb:${id}`)
			onSaveDeck(deck)
			setBrowse(null)
			setMsg(`Imported “${deck.name}”${skipped.length ? ` (${skipped.length} unknown cards skipped)` : ''}.`)
		} catch {
			setMsg('RingsDB didn’t return that deck.')
		}
		setBusy(false)
	}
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
	if (building)
		return (
			<Builder
				key={building.id}
				start={building}
				// an empty new deck isn't kept until it has something in it
				onSave={(d) => (d.heroes.length || d.cards.length || decks.some((x) => x.id === d.id) ? onSaveDeck(d) : true)}
				onUse={onPick}
				onBack={() => setBuilding(null)}
			/>
		)
	if (auto)
		return (
			<AutoBuild
				quest={quest}
				taken={taken}
				onSave={(d) => {
					const c = copy(d, d.name)
					return onSaveDeck(c) ? c : null
				}}
				onPlay={onPick}
				onPlayBoth={onPickBoth}
				onEdit={(d) => {
					setAuto(false)
					setBuilding(d)
				}}
				onBack={() => setAuto(false)}
			/>
		)
	if (look)
		return (
			<div className="screen">
				<div className="row-between">
					<button className="ghost" onClick={() => setLook(null)}>
						← Back
					</button>
					<h2>{look.name}</h2>
					{onPick ? (
						<button className="primary" onClick={() => onPick(look)}>
							Use this deck
						</button>
					) : (
						<span />
					)}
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
	const deckRow = (d: PlayerDeck, own: boolean) => (
		<li key={d.id ?? d.from}>
			<button className="deck-line" onClick={() => (onPick ? onPick(d) : own ? setBuilding({ ...d, from: 'mine' }) : setLook(d))}>
				<span className="heroes-row">
					{d.heroes.map((h, j) => (
						<img key={j} src={cardImg(h)} alt={card(h).name} />
					))}
				</span>
				<span>
					<b>{d.name}</b>
					<small>
						{d.heroes.map((h) => card(h).name).join(', ')} · {d.cards.length} cards{own && !checkDeck(d).ok ? ' · not finished' : ''}
					</small>
				</span>
			</button>
			<span className="deck-tools">
				<button className="ghost" onClick={() => setLook(d)} aria-label={`See the cards in ${d.name}`} title="See the cards">
					👁
				</button>
				{own && (
					<button className="ghost" onClick={() => setBuilding({ ...d, from: 'mine' })} aria-label={`Change ${d.name}`} title="Change this deck">
						✏️
					</button>
				)}
				<button
					className="ghost"
					onClick={() => {
						const c = copy(d, `${d.name.replace(/^(Core Set|Starter deck): /, '')} copy`)
						if (onSaveDeck(c)) setBuilding(c)
						else setMsg('Your browser’s storage is full. Delete an old game or deck first.')
					}}
					aria-label={`Copy ${d.name} and change the copy`}
					title="Copy it and change the copy"
				>
					⧉
				</button>
				{own && (
					<button className="ghost danger" onClick={() => confirm(`Delete “${d.name}”?`) && d.id && onDeleteDeck(d.id)} aria-label={`Delete ${d.name}`} title="Delete">
						🗑
					</button>
				)}
			</span>
		</li>
	)
	return (
		<div className="screen deck-picker">
			<div className="row-between">
				<button className="ghost" onClick={onBack}>
					← Back
				</button>
				<h2>{onPick ? 'Choose a deck' : 'My decks'}</h2>
				<span />
			</div>
			<button className="primary big" onClick={() => setBuilding({ id: newDeckId(), name: freeName('My deck'), heroes: [], cards: [], from: 'mine' })}>
				🛠 Build a new deck
			</button>
			<button className="big" onClick={() => setAuto(true)}>
				✨ Build one for me
			</button>
			{decks.length > 0 && (
				<section>
					<h3>My decks</h3>
					<ul className="deck-list">{decks.map((d) => deckRow(d, true))}</ul>
					<p className="sub">{onPick ? 'Tap a deck to play it.' : 'Tap a deck to change it.'} 👁 see the cards · ✏️ change it · ⧉ copy it · 🗑 delete it</p>
				</section>
			)}
			<section className="panel">
				<h3>Import from RingsDB</h3>
				<div className="row-input">
					<input placeholder="https://ringsdb.com/decklist/view/…" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && load()} />
					<button className="primary" disabled={busy || !url.trim()} onClick={load}>
						{busy ? 'Loading…' : 'Import'}
					</button>
				</div>
				<div className="btns">
					<label className="btn file-btn">
						📄 Upload a deck file
						<input type="file" accept=".o8d,.txt,.json,text/plain,application/json" onChange={(e) => (upload(e.target.files?.[0]), (e.target.value = ''))} />
					</label>
					<button disabled={busy} onClick={loadRecent}>
						🔎 Browse new RingsDB decks
					</button>
				</div>
				<p className="sub">Files: RingsDB's “Download → OCTGN (.o8d)” or “Text file”, or any list like “3x Gandalf (Core Set)”.</p>
				{msg && <p className="msg">{msg}</p>}
				{browse && (
					<ul className="deck-list browse">
						{browse.map((d) => (
							<li key={d.id}>
								<button className="deck-line" disabled={busy} onClick={() => importId(d.id)}>
									<span className="heroes-row">
										{d.heroes.map((h, j) => (
											<img key={j} src={cardImg(h)} alt={card(h).name} />
										))}
									</span>
									<span>
										<b>{d.name}</b>
										<small>
											{d.heroes.map((h) => card(h).name).join(', ')}
											{d.user ? ` · by ${d.user}` : ''}
											{d.likes ? ` · ♥ ${d.likes}` : ''}
										</small>
										<small className="change">Tap to import</small>
									</span>
								</button>
							</li>
						))}
					</ul>
				)}
			</section>
			<section>
				<h3>Starter decks</h3>
				<ul className="deck-list">{starters.map((d) => deckRow(d, false))}</ul>
			</section>
		</div>
	)
}
