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
export const newDeckId = () => `d${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
export function loadDecks(): PlayerDeck[] {
	const all = read<PlayerDeck[]>(DECKS, [])
	// decks saved before the deck builder have no id yet
	if (all.some((d) => !d.id)) {
		for (const d of all) d.id ??= newDeckId()
		write(DECKS, all)
	}
	return all
}
/** Saves a deck: the same deck (id) is updated in place, importing the same deck again replaces the earlier import. */
export function saveDeck(d: PlayerDeck): boolean {
	const all = loadDecks()
	const at = all.findIndex((x) => (d.id ? x.id === d.id : x.name === d.name && x.from === d.from))
	const next = { ...d, id: d.id ?? all[at]?.id ?? newDeckId() }
	if (at >= 0) all[at] = next
	else all.unshift(next)
	return write(DECKS, all)
}
export const deleteDeck = (id: string) => write(DECKS, loadDecks().filter((x) => x.id !== id))

/** Boxes the player owns, for the decks the game builds (null = every box). */
export const loadOwned = (): string[] | null => read<string[] | null>('lotr.owned', null)
export const saveOwned = (v: string[] | null) => write('lotr.owned', v)
