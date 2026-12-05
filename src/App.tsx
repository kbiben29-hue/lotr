import { useCallback, useEffect, useRef, useState } from 'react'
import { newGame, migrate, tryApply } from './engine/engine'
import type { Game, Intent } from './engine/types'
import { Board } from './ui/Board'
import { Home, NewGame, type NewGameSetup } from './ui/Screens'
import { useLongPress } from './ui/look'
import { card } from './data/data'
import { cardImg } from './ui/Card'
import { deleteGame, loadDecks, loadGames, saveDeck, saveGame, type SavedGame } from './store'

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

type Screen = { s: 'home' } | { s: 'new' } | { s: 'game'; id: string }

export default function App() {
	const [games, setGames] = useState<SavedGame[]>(() => loadGames())
	const [decks, setDecks] = useState(() => loadDecks())
	const [screen, setScreen] = useState<Screen>(() => {
		const id = localStorage.getItem('lotr.open')
		return id && loadGames().some((c) => c.id === id) ? { s: 'game', id } : { s: 'home' }
	})
	const [history, setHistory] = useState<Game[]>([])
	const [toast, setToast] = useState<string | null>(null)
	const toastTimer = useRef<number>(0)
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

	const dispatch = (it: Intent): string | null => {
		if (!current) return 'No game open.'
		const { g, err } = tryApply(current.game, it)
		if (err) {
			say(err)
			return err
		}
		setHistory((h) => [...h.slice(-80), current.game])
		update({ ...current, game: g })
		return null
	}
	const undo = () => {
		if (!current || !history.length) return
		const prev = history[history.length - 1]
		setHistory(history.slice(0, -1))
		update({ ...current, game: prev })
	}
	const start = (s: NewGameSetup) => {
		const g = newGame({ seed: Math.floor(Math.random() * 2 ** 31), scenario: s.scenario, mode: s.mode, players: s.players })
		const saved: SavedGame = { id: `g${Date.now().toString(36)}`, title: s.title, heroes: s.players[0].deck.heroes, created: Date.now(), updated: Date.now(), game: g }
		update(saved)
		setHistory([])
		setScreen({ s: 'game', id: saved.id })
	}

	return (
		<>
			{screen.s === 'home' && <Home games={games} onNew={() => setScreen({ s: 'new' })} onOpen={(id) => (setHistory([]), setScreen({ s: 'game', id }))} onDelete={(id) => (deleteGame(id), setGames(loadGames()))} />}
			{screen.s === 'new' && (
				<NewGame
					decks={decks}
					onSaveDeck={(d) => {
						saveDeck(d)
						setDecks(loadDecks())
					}}
					onStart={start}
					onBack={() => setScreen({ s: 'home' })}
				/>
			)}
			{screen.s === 'game' && current && <Board g={current.game} dispatch={dispatch} undo={undo} canUndo={history.length > 0} onExit={() => setScreen({ s: 'home' })} />}
			{screen.s !== 'game' && <LookLayer />}
			{toast && <div className="toast">{toast}</div>}
		</>
	)
}
