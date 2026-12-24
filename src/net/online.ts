// Online play protocol. The host's browser is the referee: it owns the Game, applies every intent
// (its own and the guest's) with the normal engine, and sends the new state to the guest. The guest
// checks its intents locally first (same engine, so illegal moves get an instant message), then sends
// them to the host and waits for the host's state.
import type { PlayerDeck } from '../data/data'
import type { Game, Intent } from '../engine/types'

export type GuestMsg = { type: 'hello'; name: string; deck: PlayerDeck | null } | { type: 'intent'; intent: Intent }
export type HostMsg =
	| { type: 'lobby'; hostName: string; title: string }
	| { type: 'state'; game: Game; seat: number; title: string }
	| { type: 'error'; message: string }

/** Where invite links point when the game runs inside the desktop app (which has no web address). */
export const PLAY_URL = 'https://kbiben29-hue.github.io/lotr/'

export function joinLink(code: string): string {
	const inApp = !!(window as unknown as { __TAURI__?: unknown }).__TAURI__ || !/^https?:$/.test(window.location.protocol)
	const u = new URL(inApp ? PLAY_URL : window.location.href)
	u.search = ''
	u.hash = ''
	u.searchParams.set('join', code)
	const net = new URLSearchParams(window.location.search).get('net')
	if (net) u.searchParams.set('net', net)
	return u.toString()
}
export function joinCodeFromUrl(): string | null {
	const c = new URLSearchParams(window.location.search).get('join')
	return c && /^[a-z0-9]{4,16}$/.test(c) ? c : null
}
/** The game code in something a friend pasted: the invite link (with or without text around it) or just the code. */
export function parseJoinCode(text: string): string | null {
	const m = /[?&]join=([a-z0-9]{4,16})(?![a-z0-9])/i.exec(text) ?? /^\s*([a-z0-9]{4,16})\s*$/i.exec(text)
	return m ? m[1].toLowerCase() : null
}
export function clearJoinFromUrl() {
	const u = new URL(window.location.href)
	u.searchParams.delete('join')
	window.history.replaceState(null, '', u.toString())
}
export const isGuestMsg = (m: unknown): m is GuestMsg => !!m && typeof m === 'object' && ['hello', 'intent'].includes((m as { type?: string }).type ?? '')
export const isHostMsg = (m: unknown): m is HostMsg => !!m && typeof m === 'object' && ['lobby', 'state', 'error'].includes((m as { type?: string }).type ?? '')

/** Intents that act for a particular player (the guest may only send its own). */
export function intentPlayer(g: Game, it: Intent): number | null {
	// card tools are for anyone at the table
	if (it.t === 'manual' || it.t === 'manualDone' || it.t === 'gameOver') return null
	if ('player' in it && typeof it.player === 'number') return it.player
	const h = g.queue[0]
	if (h && 'player' in h && ['commit', 'defend', 'undefended', 'attack', 'optEngage', 'mulligan', 'assign', 'search', 'choose', 'ask', 'peek', 'offer'].includes(h.kind)) return h.player
	if (it.t === 'pass') return g.turn
	return null
}
