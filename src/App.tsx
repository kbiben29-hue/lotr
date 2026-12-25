import { useCallback, useEffect, useRef, useState } from 'react'
import { newGame, migrate, tryApply } from './engine/engine'
import type { Game, Intent } from './engine/types'
import { Board } from './ui/Board'
import { DeckPicker, Home, NewGame, type NewGameSetup } from './ui/Screens'
import { FriendScreen, JoinScreen, Lobby } from './ui/Online'
import { useLongPress } from './ui/look'
import { card, type PlayerDeck } from './data/data'
import { cardImg } from './ui/Card'
import { deleteDeck, deleteGame, loadDecks, loadGames, saveDeck, saveGame, type SavedGame } from './store'
import { hostGame, joinGame, newGameCode, type Conn, type Host } from './net/transport'
import { clearJoinFromUrl, intentPlayer, isGuestMsg, isHostMsg, joinCodeFromUrl, joinLink, type HostMsg } from './net/online'

/** Hold a card anywhere outside the table to read it. */
function LookLayer() {
	const [id, setId] = useState<string | null>(null)
	useLongPress(null, (el) => {
		if (el.closest('.board.tabletop') || !el.dataset.look) return false
		setId(el.dataset.look)
		return true
	})
	if (!id) return null
	return (
		<div className="peek" onClick={() => setId(null)} onContextMenu={(e) => e.preventDefault()}>
			<img src={cardImg(id)} alt={card(id).name} draggable={false} />
		</div>
	)
}

type Screen = { s: 'home' } | { s: 'new'; friend?: boolean } | { s: 'friend' } | { s: 'decks' } | { s: 'game'; id: string } | { s: 'lobby'; code: string } | { s: 'join'; code: string }

export default function App() {
	const [games, setGames] = useState<SavedGame[]>(() => loadGames())
	const [decks, setDecks] = useState(() => loadDecks())
	const [screen, setScreen] = useState<Screen>(() => {
		const j = joinCodeFromUrl()
		if (j) return { s: 'join', code: j }
		const id = localStorage.getItem('lotr.open')
		return id && loadGames().some((c) => c.id === id) ? { s: 'game', id } : { s: 'home' }
	})
	const [history, setHistory] = useState<Game[]>([])
	const [toast, setToast] = useState<string | null>(null)
	const toastTimer = useRef<number>(0)
	// online play
	const hostRef = useRef<{ code: string; host: Host } | null>(null)
	const connRef = useRef<Conn | null>(null)
	const [netStatus, setNetStatus] = useState('')
	const [connected, setConnected] = useState(false)
	const [busy, setBusy] = useState(false)
	const pending = useRef<NewGameSetup | null>(null)
	/** Guest: still trying to get into the friend's game (until the host answers or we give up). */
	const joining = useRef(false)

	const current = screen.s === 'game' ? games.find((c) => c.id === screen.id) : undefined
	if (current) migrate(current.game)

	const say = (m: string) => {
		setToast(m)
		clearTimeout(toastTimer.current)
		toastTimer.current = window.setTimeout(() => setToast(null), 3500)
	}
	const update = useCallback((s: SavedGame) => {
		const ok = saveGame(s)
		setGames(ok ? loadGames() : (prev) => [s, ...prev.filter((x) => x.id !== s.id)])
		if (!ok) say('Your browser’s storage is full, so this isn’t being saved. Delete an old game to free space.')
	}, [])
	useEffect(() => {
		try {
			localStorage.setItem('lotr.open', screen.s === 'game' ? screen.id : '')
		} catch {}
	}, [screen])

	const sendState = (s: SavedGame) => {
		if (s.online?.role !== 'host' || !connRef.current) return
		const msg: HostMsg = { type: 'state', game: s.game, seat: 1, title: s.title }
		connRef.current.send(msg)
	}

	// ── host: a friend's browser talks to us ──
	const attachGuest = (c: Conn, code: string) => {
		connRef.current?.close()
		connRef.current = c
		setConnected(true)
		c.onClose(() => {
			if (connRef.current === c) {
				connRef.current = null
				setConnected(false)
				say('Your friend disconnected. They can open the link again to come back.')
			}
		})
		c.onMessage((m) => {
			if (!isGuestMsg(m)) return
			const saved = loadGames().find((x) => x.online?.code === code && x.online.role === 'host')
			if (m.type === 'hello') {
				if (saved) {
					const P = saved.game.players[1]
					if (P && m.name && P.name !== m.name && /^Your friend$|^Friend$/.test(P.name)) P.name = m.name
					c.send({ type: 'state', game: saved.game, seat: 1, title: saved.title } satisfies HostMsg)
					return
				}
				const setup = pending.current
				if (!setup || !m.deck) {
					c.send({ type: 'error', message: 'That game isn’t open any more.' } satisfies HostMsg)
					return
				}
				const players = setup.players.map((p, k) => (k === 1 ? { name: m.name || 'Friend', deck: m.deck! } : { name: p.name, deck: p.deck! }))
				const g = newGame({ seed: Math.floor(Math.random() * 2 ** 31), scenario: setup.scenario, mode: setup.mode, players })
				const s: SavedGame = { id: `g${Date.now().toString(36)}`, title: setup.title, heroes: players[0].deck.heroes, created: Date.now(), updated: Date.now(), game: g, style: 'online', online: { code, role: 'host', seat: 0, friend: m.name } }
				pending.current = null
				update(s)
				setHistory([])
				setScreen({ s: 'game', id: s.id })
				c.send({ type: 'state', game: g, seat: 1, title: s.title } satisfies HostMsg)
				return
			}
			if (m.type === 'intent' && saved) {
				const who = intentPlayer(saved.game, m.intent)
				if (who === 0) {
					c.send({ type: 'error', message: 'That’s for the host to do.' } satisfies HostMsg)
					return
				}
				const { g, err } = tryApply(saved.game, m.intent)
				if (err) {
					c.send({ type: 'error', message: err } satisfies HostMsg)
					c.send({ type: 'state', game: saved.game, seat: 1, title: saved.title } satisfies HostMsg)
					return
				}
				const s = { ...saved, game: g }
				setHistory((h) => [...h.slice(-80), saved.game])
				update(s)
				c.send({ type: 'state', game: g, seat: 1, title: s.title } satisfies HostMsg)
			}
		})
	}
	const startHosting = async (code: string) => {
		if (hostRef.current?.code === code) return
		hostRef.current?.host.destroy()
		hostRef.current = null
		setNetStatus('Opening the game for your friend…')
		try {
			const h = await hostGame(code)
			hostRef.current = { code, host: h }
			h.onConnection((c) => attachGuest(c, code))
			h.onError((e) => setNetStatus(e))
			setNetStatus('Waiting for your friend to scan the code or open the link…')
		} catch (e) {
			setNetStatus((e as Error).message)
		}
	}
	// reopening a hosted game (after a refresh) opens it again for the friend
	useEffect(() => {
		if (current?.online?.role === 'host') startHosting(current.online.code)
		if (current?.online?.role === 'guest' && !connRef.current) connectAsGuest(current.online.code, null, current.game.players[current.online.seat]?.name ?? 'Friend')
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [current?.id])

	// ── guest ──
	const connectAsGuest = async (code: string, deck: PlayerDeck | null, name: string, tries = 0) => {
		setBusy(true)
		setNetStatus('Connecting to your friend’s game…')
		joining.current = true
		try {
			const c = await joinGame(code)
			connRef.current = c
			setConnected(true)
			setNetStatus('Connected. Waiting for the game to start…')
			// no answer to our hello (or the link closed first) → drop it and connect again
			let hello = 0
			c.onClose(() => {
				if (connRef.current === c) {
					connRef.current = null
					setConnected(false)
					if (!joining.current) say('Lost the connection to the host. Open this game again to reconnect.')
				}
			})
			c.onMessage((m) => {
				if (!isHostMsg(m)) return
				joining.current = false
				window.clearTimeout(hello)
				if (m.type === 'error') say(m.message)
				else if (m.type === 'state') {
					const id = `j${code}`
					const old = loadGames().find((x) => x.id === id)
					const s: SavedGame = { id, title: m.title, heroes: m.game.players[m.seat]?.heroes ?? [], created: old?.created ?? Date.now(), updated: Date.now(), game: m.game, style: 'online', online: { code, role: 'guest', seat: m.seat } }
					update(s)
					clearJoinFromUrl()
					setScreen((sc) => (sc.s === 'game' && sc.id === id ? sc : { s: 'game', id }))
				}
			})
			c.send({ type: 'hello', name, deck })
			hello = window.setTimeout(() => {
				if (!joining.current || (connRef.current && connRef.current !== c)) return
				connRef.current = null
				setConnected(false)
				c.close()
				if (tries < 4) return void connectAsGuest(code, deck, name, tries + 1)
				joining.current = false
				setNetStatus('Connected, but your friend’s game isn’t answering. Ask them to keep it open on screen, then try again.')
			}, 4000)
		} catch (e) {
			setNetStatus((e as Error).message)
		}
		setBusy(false)
	}

	const dispatch = (it: Intent): string | null => {
		if (!current) return 'No game open.'
		const on = current.online
		if (on?.role === 'guest') {
			if (!connRef.current) {
				say('Not connected to the host. Open the game again to reconnect.')
				return 'offline'
			}
			const who = intentPlayer(current.game, it)
			if (who != null && who !== on.seat) {
				say(`That's ${current.game.players[who]?.name ?? 'the host'}'s to do.`)
				return 'not yours'
			}
			const { g, err } = tryApply(current.game, it)
			if (err) {
				say(err)
				return err
			}
			update({ ...current, game: g })
			connRef.current.send({ type: 'intent', intent: it })
			return null
		}
		if (on?.role === 'host') {
			const who = intentPlayer(current.game, it)
			if (who === 1) {
				say(`That's ${current.game.players[1]?.name ?? 'your friend'}'s to do.`)
				return 'not yours'
			}
		}
		const { g, err } = tryApply(current.game, it)
		if (err) {
			say(err)
			return err
		}
		setHistory((h) => [...h.slice(-80), current.game])
		const s = { ...current, game: g }
		update(s)
		sendState(s)
		return null
	}
	const undo = () => {
		if (!current || !history.length || current.online?.role === 'guest') return
		const prev = history[history.length - 1]
		setHistory(history.slice(0, -1))
		const s = { ...current, game: prev }
		update(s)
		sendState(s)
	}
	const start = (s: NewGameSetup) => {
		if (s.style === 'online') {
			try {
				if (s.players[0].name && !/^Player \d$/.test(s.players[0].name)) localStorage.setItem('lotr.name', s.players[0].name)
			} catch {}
			const code = newGameCode()
			pending.current = s
			setScreen({ s: 'lobby', code })
			startHosting(code)
			return
		}
		const players = s.players.map((p) => ({ name: p.name, deck: p.deck! }))
		const g = newGame({ seed: Math.floor(Math.random() * 2 ** 31), scenario: s.scenario, mode: s.mode, players })
		const saved: SavedGame = { id: `g${Date.now().toString(36)}`, title: s.title, heroes: players[0].deck.heroes, created: Date.now(), updated: Date.now(), game: g, style: s.style }
		update(saved)
		setHistory([])
		setScreen({ s: 'game', id: saved.id })
	}
	const leave = () => {
		setScreen({ s: 'home' })
	}

	const keepDeck = (d: PlayerDeck) => {
		const ok = saveDeck(d)
		setDecks(loadDecks())
		return ok
	}
	const dropDeck = (id: string) => {
		deleteDeck(id)
		setDecks(loadDecks())
	}

	const online = current?.online
	return (
		<>
			{screen.s === 'home' && <Home games={games} onNew={() => setScreen({ s: 'new' })} onFriend={() => setScreen({ s: 'friend' })} onDecks={() => setScreen({ s: 'decks' })} onOpen={(id) => (setHistory([]), setScreen({ s: 'game', id }))} onDelete={(id) => (deleteGame(id), setGames(loadGames()))} />}
			{screen.s === 'decks' && <DeckPicker decks={decks} onSaveDeck={keepDeck} onDeleteDeck={dropDeck} onBack={() => setScreen({ s: 'home' })} />}
			{screen.s === 'friend' && <FriendScreen onHost={() => setScreen({ s: 'new', friend: true })} onJoin={(code) => (setNetStatus(''), setScreen({ s: 'join', code }))} onBack={() => setScreen({ s: 'home' })} />}
			{screen.s === 'new' && (
				<NewGame
					withFriend={screen.friend}
					decks={decks}
					onSaveDeck={keepDeck}
					onDeleteDeck={dropDeck}
					onStart={start}
					onBack={() => setScreen({ s: screen.friend ? 'friend' : 'home' })}
				/>
			)}
			{screen.s === 'lobby' && (
				<Lobby
					title={pending.current?.title ?? ''}
					link={joinLink(screen.code)}
					status={netStatus}
					onCancel={() => {
						hostRef.current?.host.destroy()
						hostRef.current = null
						pending.current = null
						setScreen({ s: 'new', friend: true })
					}}
				/>
			)}
			{screen.s === 'join' && (
				<JoinScreen
					status={netStatus}
					busy={busy}
					decks={decks}
					onSaveDeck={keepDeck}
					onDeleteDeck={dropDeck}
					onJoin={(name, deck) => connectAsGuest(screen.code, deck, name)}
					onCancel={() => {
						joining.current = false
						connRef.current?.close()
						connRef.current = null
						setConnected(false)
						clearJoinFromUrl()
						setScreen({ s: 'home' })
					}}
				/>
			)}
			{screen.s === 'game' && current && (
				<Board
					g={current.game}
					dispatch={dispatch}
					undo={undo}
					canUndo={history.length > 0 && online?.role !== 'guest'}
					onExit={leave}
					seat={online ? online.seat : undefined}
					net={online ? { connected, role: online.role, other: current.game.players[online.seat === 0 ? 1 : 0]?.name ?? 'Friend', link: online.role === 'host' ? joinLink(online.code) : undefined } : undefined}
				/>
			)}
			{screen.s !== 'game' && <LookLayer />}
			{toast && <div className="toast">{toast}</div>}
		</>
	)
}
