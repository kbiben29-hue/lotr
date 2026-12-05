// Saved games and imported decks, kept in this browser (localStorage).
import type { PlayerDeck } from './data/data'
import type { Game } from './engine/types'

export interface SavedGame {
	id: string
	title: string
	heroes: string[]
	created: number
	updated: number
	game: Game
	/** solo / twoHanded / local / online */
	style?: string
	/** Online games: the invite code, and which seat this browser plays. */
	online?: { code: string; role: 'host' | 'guest'; seat: number; friend?: string }
}
const GAMES = 'lotr.games'
const DECKS = 'lotr.decks'

const read = <T,>(k: string, d: T): T => {
	try {
		const s = localStorage.getItem(k)
		return s ? (JSON.parse(s) as T) : d
	} catch {
		return d
	}
}
const write = (k: string, v: unknown): boolean => {
	try {
		localStorage.setItem(k, JSON.stringify(v))
		return true
	} catch {
		return false
	}
}
export const loadGames = (): SavedGame[] => read<SavedGame[]>(GAMES, []).sort((a, b) => b.updated - a.updated)
export function saveGame(s: SavedGame): boolean {
	const all = loadGames().filter((x) => x.id !== s.id)
	return write(GAMES, [{ ...s, updated: Date.now() }, ...all])
}
export const deleteGame = (id: string) => write(GAMES, loadGames().filter((x) => x.id !== id))
export const loadDecks = (): PlayerDeck[] => read<PlayerDeck[]>(DECKS, [])
export function saveDeck(d: PlayerDeck) {
	const all = loadDecks().filter((x) => x.name !== d.name || x.from !== d.from)
	write(DECKS, [d, ...all])
}
