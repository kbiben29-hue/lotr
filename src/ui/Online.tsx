import { useState } from 'react'
import { card, starterDeck, type PlayerDeck } from '../data/data'
import { cardImg } from './Card'
import { DeckPicker } from './Screens'
import { InviteBox } from './Invite'
import { parseJoinCode } from '../net/online'

/** Host: waiting for the friend to open the invite link. */
export function Lobby({ title, link, status, onCancel }: { title: string; link: string; status: string; onCancel: () => void }) {
	return (
		<div className="screen lobby">
			<div className="row-between">
				<button className="ghost" onClick={onCancel}>
					← Cancel
				</button>
				<h2>Invite a friend</h2>
				<span />
			</div>
			<section className="panel">
				<h3>{title}</h3>
				<p>When your friend scans the code or opens the link, they pick their name and deck, and the game starts on both screens.</p>
				<InviteBox link={link} title={title} />
				<p className="status">{status}</p>
				<p className="sub">Keep this screen open until your friend joins. You can both close the game and come back later: open it from “Your games” and it reconnects.</p>
			</section>
		</div>
	)
}

/** Home → Play with a friend: start a game and invite them, or join theirs. */
export function FriendScreen({ onHost, onJoin, onBack }: { onHost: () => void; onJoin: (code: string) => void; onBack: () => void }) {
	const [text, setText] = useState('')
	const code = parseJoinCode(text)
	return (
		<div className="screen join">
			<div className="row-between">
				<button className="ghost" onClick={onBack}>
					← Back
				</button>
				<h2>Play with a friend</h2>
				<span />
			</div>
			<section className="panel">
				<h3>Invite a friend</h3>
				<p>Choose a scenario and your deck. You then get a QR code they can scan and a link you can send. They play on their own device with their own deck.</p>
				<button className="primary big" onClick={onHost}>
					🤝 Start a game
				</button>
			</section>
			<section className="panel">
				<h3>Join a friend's game</h3>
				<p>Scan their QR code with your camera or open their link. You can also paste the link here.</p>
				<input value={text} placeholder="Paste the invite link" autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={(e) => setText(e.target.value)} />
				{text.trim() && !code && <p className="status">That doesn't look like an invite link.</p>}
				<div className="btns">
					<button disabled={!code} onClick={() => code && onJoin(code)}>
						Join
					</button>
				</div>
			</section>
		</div>
	)
}

/** Guest: opened an invite link. */
export function JoinScreen({ status, decks, onSaveDeck, onDeleteDeck, onJoin, onCancel, busy }: { status: string; decks: PlayerDeck[]; onSaveDeck: (d: PlayerDeck) => boolean; onDeleteDeck: (id: string) => void; onJoin: (name: string, deck: PlayerDeck) => void; onCancel: () => void; busy: boolean }) {
	const [name, setName] = useState(() => localStorage.getItem('lotr.name') ?? '')
	const [deck, setDeck] = useState<PlayerDeck>(() => starterDeck('coreSpirit'))
	const [picking, setPicking] = useState(false)
	if (picking) return <DeckPicker decks={decks} onSaveDeck={onSaveDeck} onDeleteDeck={onDeleteDeck} onPick={(d) => (setDeck(d), setPicking(false))} onBack={() => setPicking(false)} />
	return (
		<div className="screen join">
			<header className="hero">
				<h1>
					The Lord of the Rings<span>You're invited</span>
				</h1>
			</header>
			<section className="panel">
				<h3>Your name</h3>
				<input value={name} placeholder="Your name" onChange={(e) => setName(e.target.value)} />
				<h3>Your deck</h3>
				<button className="deck-line" onClick={() => setPicking(true)}>
					<span className="heroes-row">
						{deck.heroes.map((h, j) => (
							<img key={j} src={cardImg(h)} alt={card(h).name} />
						))}
					</span>
					<span>
						<b>{deck.name}</b>
						<small>
							{deck.heroes.map((h) => card(h).name).join(', ')} · {deck.cards.length} cards
						</small>
						<small className="change">Tap to change deck (build one, starter, RingsDB or a file)</small>
					</span>
				</button>
				<div className="btns">
					<button
						className="primary big"
						disabled={busy || !deck.heroes.length}
						onClick={() => {
							try {
								localStorage.setItem('lotr.name', name.trim())
							} catch {}
							onJoin(name.trim() || 'Friend', deck)
						}}
					>
						⚔ Join the game
					</button>
					<button className="ghost" onClick={onCancel}>
						Not now
					</button>
				</div>
				{status && <p className="status">{status}</p>}
			</section>
		</div>
	)
}
