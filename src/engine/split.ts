// Separate staging areas (Breaking of the Fellowship, stage 3 on): each player has a quest stage, staging area and active location.
// Only one area is "in focus" at a time. The others' cards sit in zone 'away', so every rule that looks at the staging
// area, the quest or the active location sees just this stage without being told about it.
import type { Game, Inst } from './types'

/** Area number of cards removed from the game for now (the Ring-bearer at stage 2). */
export const GONE = -1

export function hide(g: Game, i: Inst, area: number) {
	if (i.zone !== 'away') i.was = i.zone
	i.zone = 'away'
	i.area = area
}
export function show(i: Inst) {
	i.zone = i.was ?? 'staging'
	delete i.was
	delete i.area
}
export function focus(g: Game, p: number) {
	const s = g.split
	if (!s || s.here === p) return
	for (const i of Object.values(g.inst)) if (i.zone === 'staging' || i.zone === 'active' || i.zone === 'quest') hide(g, i, s.here)
	s.areas[s.here] = { quest: g.quest, stage: g.stage, active: g.active, active2: g.active2 ?? null, current: g.current ?? null }
	s.here = p
	const a = s.areas[p]
	if (a) {
		g.quest = a.quest
		g.stage = a.stage
		g.active = a.active
		g.active2 = a.active2
		g.current = a.current
	}
	for (const i of Object.values(g.inst)) if (i.zone === 'away' && i.area === p) show(i)
}
/** The player on your left. */
export function leftOf(g: Game, p: number): number {
	for (let k = 1; k <= g.players.length; k++) {
		const q = (p + k) % g.players.length
		if (!g.players[q].out) return q
	}
	return p
}
/** A card goes to another player's staging area. */
export function moveToArea(g: Game, uid: number, p: number) {
	const i = g.inst[uid]
	if (!i) return
	i.ctl = null
	i.exhausted = false
	if (!g.split || g.split.here === p) {
		i.zone = 'staging'
		return
	}
	i.was = 'staging'
	i.zone = 'away'
	i.area = p
}
/** Staging areas of players still in the game, this one first. */
export const areaPlayers = (g: Game) => (g.split ? g.players.map((_, p) => p).filter((p) => !g.players[p].out) : [])
