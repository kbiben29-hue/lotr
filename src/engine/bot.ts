// A simple player for tests (and the "suggested move" hints): answers every prompt sensibly.
import { card } from '../data/data'
import { commitMax, forbidden, questReady } from './rules'
import { facing, shuns, attachTargetOk, cantPlay, characters, hasKw, heroes, isHero, questStat, stat } from './engine'
import type { Game, Intent } from './types'

export function botMove(g: Game): Intent | null {
	const h = g.queue[0]
	if (!h) {
		if (g.jobs.length || g.ended) return null
		if (g.phase === 'planning') {
			const p = g.turn
			const P = g.players[p]
			for (let i = 0; i < P.hand.length; i++) {
				const c = card(P.hand[i])
				if (c.type === 'Event') continue
				if (cantPlay(g, p, i)) continue
				if (c.type === 'Attachment') {
					const t = characters(g, p).find((x) => !attachTargetOk(g, c.id, x.uid))
					if (t) return { t: 'play', player: p, hand: i, target: t.uid }
					continue
				}
				return { t: 'play', player: p, hand: i }
			}
			return { t: 'pass' }
		}
		return null
	}
	switch (h.kind) {
		case 'mulligan':
			return { t: 'keep', player: h.player, mulligan: false }
		case 'commit': {
			const cs = characters(g, h.player).filter((c) => questReady(g, c.uid) && stat(g, c.uid, questStat(g)) > 0 && !forbidden(g, 'commit', c.uid))
			// keep the best defender home
			const keep = cs.slice().sort((a, b) => stat(g, b.uid, 'def') - stat(g, a.uid, 'def'))[0]
			return { t: 'commit', player: h.player, uids: cs.filter((c) => c !== keep || cs.length === 1).map((c) => c.uid).slice(0, commitMax(g) ?? 99) }
		}
		case 'choose':
			return { t: 'choose', uids: h.options.slice(0, Math.max(h.min, Math.min(h.max, 1))) }
		case 'choosePlayer':
			return { t: 'choosePlayer', player: h.options[0] }
		case 'ask':
			return { t: 'answer', yes: true, pick: 0 }
		case 'offer':
			return { t: 'offer', id: h.cards[0] ?? null }
		case 'peek':
			return { t: 'peek', bottom: false }
		case 'manual':
			return { t: 'manualDone' }
		case 'travel':
			return { t: 'travel', uid: h.options[0] ?? null }
		case 'optEngage':
			return { t: 'engage', uid: null }
		case 'defend': {
			const best = h.options.slice().sort((a, b) => stat(g, b, 'def') - stat(g, a, 'def'))[0]
			return { t: 'defend', uid: best ?? null, ...(h.all ? { more: h.options.filter((u) => u !== best) } : {}) }
		}
		case 'undefended': {
			const hs = h.options.slice().sort((a, b) => stat(g, b, 'hp') - g.inst[b].damage - (stat(g, a, 'hp') - g.inst[a].damage))
			return { t: 'undefended', uid: hs[0] }
		}
		case 'attack': {
			const ready = characters(g, h.player).filter((c) => !c.exhausted && !forbidden(g, 'attack', c.uid))
			const mine = h.options.filter((u) => facing(g, u, h.player))
			// Dúnhere's targets in the staging area are left alone
			const theirs = h.options.filter((u) => g.inst[u].zone !== 'staging')
			const enemy = mine[0] ?? theirs[0]
			const who = (mine.length ? ready : ready.filter((c) => hasKw(g, c.uid, 'Ranged'))).filter((c) => !shuns(g, enemy, c.uid))
			if (!who.length || enemy == null) return { t: 'attack', enemy: null, attackers: [] }
			// The Black Serpent: one character at a time
			if (forbidden(g, 'gang', enemy)) who.sort((a, b) => stat(g, b.uid, 'atk') - stat(g, a.uid, 'atk')).splice(1)
			return { t: 'attack', enemy, attackers: who.map((c) => c.uid) }
		}
		case 'assign': {
			// allies first: as much as they can take
			const must = (h.first ?? []).flatMap((u) => Array<number>(Math.max(0, stat(g, u, 'hp') - g.inst[u].damage)).fill(u)).slice(0, h.n)
			const hs = h.options.filter((u) => isHero(g, u))
			const tgt = (hs.length ? hs : h.options).slice().sort((a, b) => stat(g, b, 'hp') - g.inst[b].damage - (stat(g, a, 'hp') - g.inst[a].damage))
			const out: number[] = []
			for (let k = 0; k < h.n; k++) out.push(must[k] ?? tgt[k % tgt.length])
			return { t: 'assign', uids: out }
		}
		case 'search':
			return { t: 'search', picks: h.to === 'discard' || h.to === 'name' ? h.cards.slice(0, h.pick).map((_, k) => k) : h.cards.length ? [0] : [] }
		case 'gameOver':
			return null
	}
	void heroes
	return null
}
