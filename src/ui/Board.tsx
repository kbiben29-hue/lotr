import { InviteBox } from './Invite'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useMotion } from './motion'
import { useLongPress } from './look'
import { card, n as num, sideOf, type Stat } from '../data/data'
import { questReady } from '../engine/rules'
import {
	actives,
	attachments,
	attachTargetOk,
	canPayTravel,
	cantHandAct,
	cantPlay,
	handAction,
	handPayers,
	TOP,
	handCard,
	pileCards,
	topCard,
	unattached,
	maxThreat,
	attackTotal,
	cantUse,
	cardAbilities,
	characters,
	engaged,
	hasKw,
	heroes,
	isCharacter,
	isEnemy,
	isHero,
	isLocation,
	keywords,
	nameOf,
	phaseName,
	questTotals,
	isAssault,
	isDefense,
	score,
	sideDef,
	stageBlocked,
	staging,
	stat,
	canSiftHand,
	turnOrder,
	typeOf,
} from '../engine/engine'
import type { Game, Intent, ManualOp, Prompt } from '../engine/types'
import { CardTile, cardImg, ENC_BACK, HandCard, Icon, IconText, isLandscape, PLAYER_BACK, RulesText } from './Card'

type Dispatch = (it: Intent) => string | null
type Sel = { kind: 'inst'; uid: number } | { kind: 'hand'; player: number; index: number } | { kind: 'card'; id: string; side?: 'A' | 'B' } | null
type Pick = { why: string; ok: (uid: number) => boolean; done: (uid: number) => void } | null

const PCOLOR = ['#c9a23a', '#4f8fc0', '#b0563e', '#6aa36a']

export interface NetInfo {
	connected: boolean
	role: 'host' | 'guest'
	/** The other player's name. */
	other: string
	link?: string
}
export function Board({ g, dispatch, undo, canUndo, onExit, seat, net }: { g: Game; dispatch: Dispatch; undo: () => void; canUndo: boolean; onExit: () => void; seat?: number; net?: NetInfo }) {
	const head = g.queue[0] as Prompt | undefined
	const [me, setMe0] = useState(seat ?? 0)
	// online: this browser always looks at its own seat
	const setMe = (k: number) => setMe0(seat ?? k)
	const [sel, setSel] = useState<Sel>(null)
	const [pick, setPick] = useState<Pick>(null)
	const [bubble, setBubble] = useState<{ uid: number; x: number; y: number } | null>(null)
	const [panel, setPanel] = useState<'none' | 'log' | 'menu' | 'search'>('none')
	const [drag, setDrag] = useState<{ index: number; x: number; y: number } | null>(null)
	const [lifted, setLifted] = useState<{ index: number; x: number; y: number } | null>(null)
	const [peek, setPeek] = useState<string | null>(null)
	const [pileView, setPileView] = useState<{ title: string; ids: string[]; from?: string } | null>(null)
	// selections for the open prompt
	const [commitSel, setCommitSel] = useState<number[]>([])
	const [attackers, setAttackers] = useState<number[]>([])
	const [target, setTarget] = useState<number | null>(null)
	const [defender, setDefender] = useState<number | null>(null)
	const [assignSel, setAssignSel] = useState<number[]>([])
	const [multi, setMulti] = useState<number[]>([])
	/** Who defends: one, or (Stand Together) as many of your own as you like. */
	const many = head?.kind === 'defend' && !!head.many
	const defs = many ? multi : defender != null ? [defender] : []
	const toggleDef = (u: number) => {
		if (!many || head?.kind !== 'defend') return setDefender((d) => (d === u ? null : u))
		if (head.all) return
		const own = (x: number) => g.inst[x]?.ctl === head.player
		const max = head.max
		setMulti((s) => (s.includes(u) ? s.filter((x) => x !== u) : max ? (s.length < max ? [...s, u] : s) : own(u) ? [...s.filter(own), u] : [u]))
	}
	const [trayMini, setTrayMini] = useState(false)
	const boardRef = useRef<HTMLDivElement>(null)
	const gRef = useRef(g)
	gRef.current = g

	// whoever must act is the one whose hand you see
	const actor = head && 'player' in head ? head.player : g.phase === 'planning' && !head ? g.turn : null
	const headKey = head ? `${head.kind}:${'player' in head ? head.player : ''}:${'key' in head ? head.key : ''}:${g.log.length}` : ''
	useEffect(() => {
		if (seat == null && actor != null && actor < g.players.length) setMe(actor)
	}, [actor, headKey])
	useEffect(() => {
		setCommitSel([])
		setAttackers([])
		setTarget(null)
		setDefender(null)
		setAssignSel([])
		setMulti(head?.kind === 'defend' && head.all ? head.options : [])
		setBubble(null)
		setTrayMini(false)
	}, [head?.kind, head && 'key' in head ? head.key : '', head && 'player' in head ? head.player : -1, head && 'enemy' in head ? head.enemy : -1])

	// Fit the table when it opens or the viewport changes. Card taps and game updates
	// keep that scale, and the felt can scroll as more cards enter play.
	const [vw, setVw] = useState(() => [window.innerWidth, window.innerHeight])
	useEffect(() => {
		const r = () => setVw([window.innerWidth, window.innerHeight])
		window.addEventListener('resize', r)
		return () => window.removeEventListener('resize', r)
	}, [])
	useLayoutEffect(() => {
		const el = boardRef.current
		const felt = el?.querySelector<HTMLElement>('.felt')
		if (!el || !felt) return
		const [w, h] = vw
		const portrait = h > w
		const base = Math.round(Math.max(52, Math.min(140, portrait ? Math.min(w / 6.2, h / 11) : Math.min(w / 12, h / 7.2))))
		el.style.setProperty('--cw', `${base}px`)
		let cw = base
		for (let k = 0; k < 6 && felt.scrollHeight > felt.clientHeight + 2 && cw > 46; k++) {
			cw = Math.max(46, Math.floor(cw * Math.max(0.8, Math.min(0.97, felt.clientHeight / felt.scrollHeight))))
			el.style.setProperty('--cw', `${cw}px`)
		}
	}, [vw])

	useMotion(boardRef, g, me, !!drag)
	useLongPress(boardRef, (el) => {
		const uid = el.dataset.uid != null ? Number(el.dataset.uid) : NaN
		const inst = Number.isNaN(uid) ? null : gRef.current.inst[uid]
		const url = el.dataset.lookImg ?? (inst ? cardImg(inst.id, inst.side) : el.dataset.look ? cardImg(el.dataset.look) : null)
		if (!url) return false
		setBubble(null)
		setLifted(null)
		setPeek(url)
		return true
	})
	// keyboard: Ctrl/⌘+Z or U = undo, L = log, Esc = close
	const keys = useRef({ undo, canUndo })
	keys.current = { undo, canUndo }
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			const t = e.target as HTMLElement | null
			if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return
			if ((e.key === 'z' && (e.ctrlKey || e.metaKey)) || (e.key === 'u' && !e.ctrlKey && !e.metaKey)) {
				if (keys.current.canUndo) keys.current.undo()
				e.preventDefault()
			} else if (e.key === 'Escape') {
				setSel(null)
				setBubble(null)
				setPick(null)
				setPanel('none')
				setPeek(null)
				setLifted(null)
			} else if (e.key === 'l') setPanel((p) => (p === 'log' ? 'none' : 'log'))
		}
		window.addEventListener('keydown', onKey)
		return () => window.removeEventListener('keydown', onKey)
	}, [])

	const P = g.players[me]
	const turnOk = !g.ended
	const top = topCard(g, me)
	const inHand = (i: number) => handCard(g, me, i)
	const playable = (i: number) => !cantPlay(g, me, i) && (!head || head.kind === 'manual' || (head.kind === 'ask' && !!head.window && card(inHand(i)!).type === 'Event'))

	const tryDispatch = (it: Intent) => {
		const e = dispatch(it)
		return e
	}
	const playHand = (i: number, dropOn?: number) => {
		const id = inHand(i)
		if (!id) return
		const c = card(id)
		if (c.type === 'Attachment' && !unattached(id)) {
			if (dropOn != null && !attachTargetOk(g, id, dropOn)) {
				tryDispatch({ t: 'play', player: me, hand: i, target: dropOn })
				return
			}
			setPick({ why: `Tap the card to attach ${c.name} to`, ok: (u) => !attachTargetOk(g, id, u), done: (u) => tryDispatch({ t: 'play', player: me, hand: i, target: u }) })
			return
		}
		tryDispatch({ t: 'play', player: me, hand: i, target: dropOn ?? null })
	}

	const onHandDown = (i: number, e: React.PointerEvent) => {
		if (e.button !== 0) return
		const sx = e.clientX
		const sy = e.clientY
		let moved = false
		let held = false
		const noScroll = (ev: TouchEvent) => ev.preventDefault()
		window.addEventListener('touchmove', noScroll, { passive: false })
		const timer = window.setTimeout(() => {
			if (moved) return
			held = true
			setLifted(null)
			setPeek(cardImg(inHand(i)!))
		}, 550)
		const move = (ev: PointerEvent) => {
			if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 14) return
			window.clearTimeout(timer)
			moved = true
			setDrag({ index: i, x: ev.clientX, y: ev.clientY })
		}
		const up = (ev: PointerEvent) => {
			window.removeEventListener('pointermove', move)
			window.removeEventListener('pointerup', up)
			window.removeEventListener('pointercancel', up)
			window.removeEventListener('touchmove', noScroll)
			window.clearTimeout(timer)
			setDrag(null)
			if (held) return
			const handTop = document.querySelector('.handbar')?.getBoundingClientRect().top ?? 9999
			if (moved && ev.clientY < handTop - 20) {
				const under = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-uid]')
				const dropOn = under ? Number(under.dataset.uid) : undefined
				playHand(i, dropOn)
			} else if (!moved) {
				const r = (ev.target as HTMLElement).closest('.hcard')?.getBoundingClientRect()
				setBubble(null)
				setLifted(lifted?.index === i ? null : { index: i, x: r ? r.left + r.width / 2 : ev.clientX, y: r ? r.top : ev.clientY })
			}
		}
		window.addEventListener('pointermove', move)
		window.addEventListener('pointerup', up)
		window.addEventListener('pointercancel', up)
	}

	// ── what glows, what a tap does ──
	const glowOf = (uid: number): 'pick' | 'use' | 'commit' | 'target' | null => {
		const i = g.inst[uid]
		if (!i) return null
		if (pick) return pick.ok(uid) ? 'pick' : null
		if (head && seat != null && 'player' in head && head.player !== seat) return null
		if (head) {
			switch (head.kind) {
				case 'commit':
					if (isCharacter(g, uid) && i.ctl === head.player && questReady(g, uid)) return commitSel.includes(uid) ? 'commit' : 'pick'
					return null
				case 'defend':
				case 'undefended':
					return head.options.includes(uid) ? ((head.kind === 'defend' ? defs.includes(uid) : defender === uid) ? 'commit' : 'pick') : null
				case 'travel':
				case 'optEngage':
					return head.options.includes(uid) ? 'pick' : null
				case 'choose':
					return head.options.includes(uid) && !head.notes ? (multi.includes(uid) ? 'commit' : 'pick') : null
				case 'assign':
					return head.options.includes(uid) ? (assignSel.includes(uid) ? 'commit' : 'pick') : null
				case 'attack':
					if (head.options.includes(uid)) return target === uid ? 'target' : 'pick'
					if (isCharacter(g, uid) && !i.exhausted && (i.ctl === head.player || hasKw(g, uid, 'Ranged'))) return attackers.includes(uid) ? 'commit' : target != null ? 'pick' : null
					return null
			}
		}
		if (cardAbilities(g, uid).some((x) => (x.a.each || x.a.anyone || i.ctl === me) && !cantUse(g, me, uid, x.line))) return 'use'
		return null
	}
	const onTile = (uid: number, e: React.MouseEvent) => {
		e.stopPropagation()
		setLifted(null)
		const i = g.inst[uid]
		if (pick) {
			if (pick.ok(uid)) {
				pick.done(uid)
				setPick(null)
			}
			return
		}
		if (head && !(seat != null && 'player' in head && head.player !== seat)) {
			switch (head.kind) {
				case 'commit':
				case 'defend':
				case 'undefended':
					// characters open the bubble: Quest / Attack / Defend / Use ability
					break
				case 'travel':
					if (head.options.includes(uid)) return void tryDispatch({ t: 'travel', uid })
					break
				case 'optEngage':
					if (head.options.includes(uid)) return void tryDispatch({ t: 'engage', uid })
					break
				case 'choose':
					// (with notes, the card to tap is the one in the prompt)
					if (head.options.includes(uid) && !head.notes) {
						if (head.max === 1) return void tryDispatch({ t: 'choose', uids: [uid] })
						setMulti((s) => (s.includes(uid) ? s.filter((x) => x !== uid) : s.length < head.max ? [...s, uid] : s))
						return
					}
					break
				case 'assign':
					if (head.options.includes(uid)) {
						setAssignSel((s) => (s.length < head.n ? [...s, uid] : s))
						return
					}
					break
				case 'attack':
					if (head.options.includes(uid)) {
						setTarget(uid)
						return
					}
					break
			}
		}
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
		setBubble(bubble?.uid === uid ? null : { uid, x: r.left + r.width / 2, y: r.top })
	}
	const tile = (uid: number, opts: { small?: boolean; big?: boolean } = {}) => {
		const i = g.inst[uid]
		if (!i) return null
		const atts = attachments(g, uid)
		return (
			<div className="stack" key={uid}>
				<CardTile g={g} inst={i} onClick={(e) => onTile(uid, e)} glow={glowOf(uid)} small={opts.small} big={opts.big} />
				{atts.map((a) => (
					<div className="attached" key={a.uid}>
						<CardTile g={g} inst={a} onClick={(e) => onTile(a.uid, e)} glow={glowOf(a.uid)} small />
					</div>
				))}
				{head?.kind === 'assign' && assignSel.filter((x) => x === uid).length > 0 && <span className="assign-n">✖{assignSel.filter((x) => x === uid).length}</span>}
			</div>
		)
	}

	const qt = questTotals(g)
	const stagingCards = staging(g).map((i) => i.uid)
	const banner = head ? promptBanner(g, head) : g.phase === 'planning' ? `${g.players[g.turn].name} plans` : phaseName(g.phase)
	const lastEnc = g.encDiscard[g.encDiscard.length - 1]
	const blocked = stageBlocked(g)

	// actions on a card in play (bubble)
	const bubbleActions = (uid: number) => {
		const out: { label: string; run: () => void; off?: string | null; main?: boolean }[] = []
		const i = g.inst[uid]
		const mine = seat == null || i.ctl === seat
		const live = head && !(seat != null && 'player' in head && head.player !== seat) ? head : null
		if (isCharacter(g, uid) && (mine || (live?.kind === 'attack' && hasKw(g, uid, 'Ranged')))) {
			const tired = i.exhausted ? 'exhausted' : null
			// Quest
			const questing = commitSel.includes(uid)
			out.push({
				main: true,
				label: `${questing ? 'Stop questing' : 'Quest'} · [willpower] ${stat(g, uid, 'will')}`,
				off: live?.kind !== 'commit' ? 'only when committing to the quest' : i.ctl !== live.player ? 'not this player\u2019s turn to commit' : questReady(g, uid) ? null : tired,
				run: () => setCommitSel((s) => (s.includes(uid) ? s.filter((x) => x !== uid) : [...s, uid])),
			})
			// Attack
			const attacking = attackers.includes(uid)
			const atk = live?.kind === 'attack' ? live : null
			out.push({
				main: true,
				label: `${attacking ? 'Stop attacking' : 'Attack'} · [attack] ${stat(g, uid, 'atk')}`,
				off: !atk ? 'only in the combat phase, when you attack' : !atk.options.length ? 'no enemy to attack' : i.ctl !== atk.player && !hasKw(g, uid, 'Ranged') ? 'needs Ranged to attack another player\u2019s enemy' : tired,
				run: () => {
					if (!atk) return
					const add = () => setAttackers((s) => (s.includes(uid) ? s.filter((x) => x !== uid) : [...s, uid]))
					if (target != null || attacking) return add()
					if (atk.options.length === 1) return (setTarget(atk.options[0]), add())
					setPick({ why: `Tap the enemy ${nameOf(g, uid)} attacks`, ok: (u) => atk.options.includes(u), done: (u) => (setTarget(u), setAttackers([uid])) })
				},
			})
			// Defend (or take an undefended attack)
			if (live?.kind === 'undefended' && live.options.includes(uid)) {
				out.push({ main: true, label: `${defender === uid ? 'Don\u2019t take' : 'Take'} the ${live.dmg} damage`, run: () => setDefender((d) => (d === uid ? null : uid)) })
			} else {
				const def = live?.kind === 'defend' ? live : null
				out.push({
					main: true,
					label: `${def && defs.includes(uid) ? 'Stop defending' : 'Defend'}${def ? ` vs ${nameOf(g, def.enemy)}` : ''} · [defense] ${stat(g, uid, 'def')}`,
					off: !def ? 'only when an enemy attacks you' : tired ?? (def.options.includes(uid) ? null : 'can\u2019t defend this attack'),
					run: () => def && toggleDef(uid),
				})
			}
		}
		for (const { line, a } of cardAbilities(g, uid)) {
			// Éowyn: each player may use it
			const who = a.each || a.anyone ? (seat != null ? [seat] : g.players.map((_, p) => p).filter((p) => !g.players[p].out)) : [g.inst[uid].ctl ?? me]
			for (const p of who) out.push({ label: who.length > 1 ? `${g.players[p].name}: ${a.raw}` : a.raw, run: () => tryDispatch({ t: 'ability', player: p, uid, line }), off: cantUse(g, p, uid, line) })
		}
		return out
	}

	return (
		<div className={`board tabletop ${pick ? 'picking' : ''} ${drag ? 'dropping' : ''}`} ref={boardRef} onContextMenu={(e) => e.preventDefault()} onClick={() => setBubble(null)}>
			<header className="topbar">
				<button className="ghost" onClick={(e) => (e.stopPropagation(), setPanel(panel === 'menu' ? 'none' : 'menu'))} title="Menu">
					☰
				</button>
				<div className="title">
					<b>Round {Math.max(1, g.round)}</b>
					<span className="hide-narrow"> · {phaseName(g.phase)}</span>
					{g.life != null && (
						<span className="life-pill" title="The Ring-bearer's life (An Evil Wound): at 0 the players lose">
							{' '}· ❤ {g.life}
						</span>
					)}
				</div>
				<div className="phase-pill">{banner}</div>
				{net && (
					<span className={`net-pill ${net.connected ? 'on' : 'off'}`} title={net.connected ? `Connected to ${net.other}` : net.role === 'host' ? 'Your friend isn\u2019t connected — send them the link again (☰ menu)' : 'Not connected to the host'}>
						{net.connected ? '●' : '○'}
						<span className="hide-narrow"> {net.connected ? net.other : 'offline'}</span>
					</span>
				)}
				<button className="ghost" onClick={(e) => (e.stopPropagation(), undo())} disabled={!canUndo} title="Undo">
					↶
				</button>
				<button className="ghost" onClick={(e) => (e.stopPropagation(), setPanel(panel === 'log' ? 'none' : 'log'))} title="Log">
					☷
				</button>
			</header>

			<main className="felt" onClick={() => (setBubble(null), setLifted(null))}>
				<section className="sky">
					<div className="piles">
						<Pile label="Encounter" n={g.encounter.length} back={ENC_BACK} anchor="enc-deck" />
						<Pile label="Discard" n={g.encDiscard.length} face={lastEnc} anchor="enc-discard" onClick={() => g.encDiscard.length && setPileView({ title: 'Encounter discard pile', ids: g.encDiscard.slice().reverse(), from: 'encDiscard' })} />
					</div>
					<div className="quest-spot">
						{g.quest != null && g.inst[g.quest] ? tile(g.quest, { big: true }) : <div className="empty-slot land">Quest</div>}
						<div className={`meter ${qt.will > qt.threat ? 'good' : qt.will < qt.threat ? 'bad' : ''}`} title="Willpower committed vs threat in the staging area">
							<span>
								<Icon k="willpower" /> <b>{qt.will}</b>
							</span>
							<span>vs</span>
							<span>
								<Icon k="threat" /> <b>{qt.threat}</b>
							</span>
						</div>
						{g.pursuit != null && (
							<div className="meter" title="The pursuit value: at 30 or more at the end of the refresh phase the players lose">
								<span>
									👣 <b>{g.pursuit}</b> / 30
								</span>
							</div>
						)}
						{blocked && <div className="blocked">⛔ {blocked}</div>}
					</div>
					<div className="active-spot" data-drop="play">
						<span className="zone-label">Active location</span>
						{actives(g).length ? actives(g).map((u) => tile(u)) : <div className="empty-slot">—</div>}
					</div>
					<div className="staging" data-drop="play">
						<span className="zone-label">{g.split ? `${g.players[g.split.here].name}’s staging area` : 'Staging area'}</span>
						<div className="row center">{stagingCards.length ? stagingCards.map((u) => tile(u)) : <span className="empty">empty</span>}</div>
					</div>
					<div className="piles">
						<Pile label="Victory" n={g.victory.length} face={g.victory[g.victory.length - 1]} anchor="victory" onClick={() => g.victory.length && setPileView({ title: `Victory display (${g.victory.reduce((s, id) => s + num(sideOf(id).vp), 0)} points)`, ids: g.victory.slice().reverse(), from: 'victory' })} />
						{g.taken && g.inst[g.taken.by] && <Pile label={`Under ${nameOf(g, g.taken.by)}`} n={g.taken.cards.length} face={g.taken.cards[0].id} anchor="taken" onClick={() => setPileView({ title: `Under ${nameOf(g, g.taken!.by)}`, ids: g.taken!.cards.map((c) => c.id), from: 'taken' })} />}
						{Object.entries(g.piles)
							.filter(([, ids]) => ids.length)
							.map(([name, ids]) => (
								<Pile key={name} label={name} n={ids.length} back={ENC_BACK} anchor={`pile-${name}`} onClick={name === 'Under The Cross-roads' ? undefined : () => setPileView({ title: name, ids: ids.slice(), from: name })} />
							))}
					</div>
				</section>

				<section className={`mats n${g.players.length}`}>
					{g.players.map((pl, k) => {
						const eng = engaged(g, k).map((i) => i.uid)
						const hs = heroes(g, k).map((i) => i.uid)
						const others = Object.values(g.inst)
							.filter((i) => i.zone === 'play' && i.ctl === k && !isHero(g, i.uid))
							.map((i) => i.uid)
						return (
							<div key={k} className={`mat ${k === me ? 'me' : ''} ${pl.out ? 'out' : ''}`} style={{ ['--pc' as string]: PCOLOR[k] }} onClick={(e) => (e.stopPropagation(), k !== me && setMe(k))}>
								<div className="mat-head" data-anchor={`mat-${k}`}>
									<span className="chip">{pl.name}</span>
									{k === g.first && <span className="first" title="First player">⚑ first</span>}
									<span className={`threat ${pl.threat >= maxThreat(g) - 10 ? 'hot' : ''}`} title={`Threat (out at ${maxThreat(g)})`}>
										<Icon k="threat" /> {pl.threat}
									</span>
									{pl.out && <span className="out-tag">out: {pl.out}</span>}
									<span className="piles small">
										<Pile label="Deck" n={pl.deck.length} back={PLAYER_BACK} anchor={`deck-${k}`} />
										<Pile label="Discard" n={pl.discard.length} face={pl.discard[pl.discard.length - 1]} anchor={`discard-${k}`} onClick={() => pl.discard.length && setPileView({ title: `${pl.name}'s discard`, ids: pl.discard.slice().reverse(), from: `discard:${k}` })} />
									</span>
								</div>
								<div className="mat-body">
									<div className={`engaged ${eng.length ? '' : 'none'}`} data-drop="play">
										<span className="zone-label">engaged</span>
										{eng.map((u) => tile(u))}
									</div>
									<div className="heroes">{hs.map((u) => tile(u))}</div>
									{others.length > 0 && <div className="allies">{others.map((u) => tile(u, { small: true }))}</div>}
								</div>
							</div>
						)
					})}
				</section>
			</main>

			<section className="handbar" onClick={(e) => e.stopPropagation()}>
				<div className="dock">
					{g.players.length > 1 && seat == null && (
						<span className="switch">
							{g.players.map((pl, k) => (
								<button key={k} className={`chip-btn ${k === me ? 'on' : ''}`} style={{ ['--pc' as string]: PCOLOR[k] }} onClick={() => setMe(k)}>
									{pl.name} <small>({pl.hand.length})</small>
								</button>
							))}
						</span>
					)}
					<span className="res-line" title="Resources in each hero's pool">
						{heroes(g, me).map((h) => (
							<span key={h.uid} className={`res-chip sph-${(card(h.id).sphere ?? 'Neutral').toLowerCase()}`}>
								{nameOf(g, h.uid).split(' ')[0]} <Icon k="resource" />
								{h.res}
							</span>
						))}
					</span>
					{!head && g.phase === 'planning' && !g.jobs.length && (seat == null || g.turn === seat) && (
						<button className="act primary" onClick={() => tryDispatch({ t: 'pass' })}>
							{g.turn === me ? 'Done planning ▶' : `Done (${g.players[g.turn].name}) ▶`}
						</button>
					)}
				</div>
				<div className="hand fan" data-anchor={`hand-${me}`} data-look-skip>
					{top && (
						<div
							key="top"
							className={`hcard top-of-deck ${playable(TOP) ? 'glow-play' : ''} ${drag?.index === TOP ? 'dragging' : ''} ${lifted?.index === TOP ? 'lifted' : ''}`}
							onPointerDown={(e) => onHandDown(TOP, e)}
							onContextMenu={(e) => {
								e.preventDefault()
								setPeek(cardImg(top))
							}}
						>
							<img src={cardImg(top)} alt={`Top of your deck: ${card(top).name}`} draggable={false} />
						</div>
					)}
					{pileCards(g, me).map((i) => (
						<div
							key={`pile#${inHand(i)}`}
							className={`hcard top-of-deck ${playable(i) ? 'glow-play' : ''} ${drag?.index === i ? 'dragging' : ''} ${lifted?.index === i ? 'lifted' : ''}`}
							onPointerDown={(e) => onHandDown(i, e)}
							onContextMenu={(e) => {
								e.preventDefault()
								setPeek(cardImg(inHand(i)!))
							}}
						>
							<img src={cardImg(inHand(i)!)} alt={`In your discard pile: ${card(inHand(i)!).name}`} draggable={false} />
						</div>
					))}
					{P.hand.map((id, i) => {
						const nn = P.hand.length
						const mid = (nn - 1) / 2
						const nth = P.hand.slice(0, i).filter((x) => x === id).length
						return (
							<div
								key={`${id}#${nth}`}
								className={`hcard ${playable(i) || (turnOk && !cantHandAct(g, me, i)) ? 'glow-play' : ''} ${drag?.index === i ? 'dragging' : ''} ${lifted?.index === i ? 'lifted' : ''}`}
								style={{ ['--r' as string]: `${(i - mid) * Math.min(4, 24 / nn)}deg`, ['--y' as string]: `${Math.abs(i - mid) ** 1.6 * 2}px` }}
								onPointerDown={(e) => onHandDown(i, e)}
								onContextMenu={(e) => {
									e.preventDefault()
									setSel({ kind: 'hand', player: me, index: i })
								}}
							>
								<img src={cardImg(id)} alt={card(id).name} draggable={false} />
							</div>
						)
					})}
					{!P.hand.length && <p className="empty">No cards in hand.</p>}
					{seat != null && !head && g.phase === 'planning' && g.turn !== seat && <p className="waiting-note">{g.players[g.turn]?.name} is planning…</p>}
				</div>
				{drag && inHand(drag.index) && <img className="drag-ghost" src={cardImg(inHand(drag.index)!)} style={{ left: drag.x, top: drag.y }} alt="" />}
				{lifted && inHand(lifted.index) && !drag && (
					<Floating className="bubble hand-tip" x={lifted.x} y={lifted.y - 70}>
						<b>{card(inHand(lifted.index)!).name}</b>
						<p className="sub">
							{(() => {
								const why = cantPlay(g, me, lifted.index)
								if (why) return why
								return card(inHand(lifted.index)!).type === 'Attachment' ? 'Drag it onto the card to attach it to.' : 'Drag it up onto the table to play it.'
							})()}
						</p>
						{lifted.index >= 0 && handAction(inHand(lifted.index)!) && turnOk && (
							<div className="hand-act">
								<small>{cantHandAct(g, me, lifted.index) ?? handAction(inHand(lifted.index)!)}</small>
								{!cantHandAct(g, me, lifted.index) && (
									<div>
										{(handPayers(g, me, inHand(lifted.index)!) ?? [null]).map((h) => (
											<button
												key={h ?? 'self'}
												aria-label={h == null ? handAction(inHand(lifted.index)!)! : `${nameOf(g, h)} pays 1 resource`}
												onClick={() => {
													tryDispatch({ t: 'handAct', player: me, hand: lifted.index, pay: h ?? undefined })
													setLifted(null)
												}}
											>
												<img src={cardImg(h == null ? inHand(lifted.index)! : g.inst[h].id)} alt={h == null ? card(inHand(lifted.index)!).name : nameOf(g, h)} draggable={false} />
												{h != null && (
													<span>
														<Icon k="resource" />
														{g.inst[h].res}
													</span>
												)}
											</button>
										))}
									</div>
								)}
							</div>
						)}
						{playable(lifted.index) && (
							<button
								className="primary"
								onClick={() => {
									playHand(lifted.index)
									setLifted(null)
								}}
							>
								Play it
							</button>
						)}
						<button
							className="ghost"
							onClick={() => {
								setSel({ kind: 'hand', player: me, index: lifted.index })
								setLifted(null)
							}}
						>
							Look closer…
						</button>
					</Floating>
				)}
			</section>

			{pick && (
				<div className="aimbar">
					{pick.why}
					<button onClick={() => setPick(null)}>Cancel</button>
				</div>
			)}

			<div className={`tray ${trayMini ? 'mini' : ''}`} data-anchor="tray" onClick={(e) => e.stopPropagation()}>
				{head && head.kind !== 'gameOver' && (
					<div className="mini-head">
						<button onClick={() => setTrayMini(!trayMini)}>{trayMini ? `▴ Show: ${promptBanner(g, head)}` : '▾ Hide to see the table'}</button>
					</div>
				)}
				{head && seat != null && 'player' in head && head.player !== seat ? (
					<div className="panel prompt waiting">
						<h3>⏳ Waiting for {g.players[head.player]?.name}</h3>
						<p className="sub">{promptBanner(g, head)}</p>
					</div>
				) : head && (
					<PromptPanel
						g={g}
						head={head}
						dispatch={tryDispatch}
						commitSel={commitSel}
						setCommitSel={setCommitSel}
						attackers={attackers}
						setAttackers={setAttackers}
						target={target}
						setTarget={setTarget}
						defender={defender}
						setDefender={setDefender}
						defs={defs}
						toggleDef={toggleDef}
						assignSel={assignSel}
						setAssignSel={setAssignSel}
						multi={multi}
						onExit={onExit}
						look={(id, side) => setSel({ kind: 'card', id, side })}
					/>
				)}
				{!head && g.lastQuest && g.phase === 'travel' && null}
			</div>

			{bubble && g.inst[bubble.uid] && (
				<Floating className="bubble" x={bubble.x} y={bubble.y}>
					<b>{nameOf(g, bubble.uid)}</b>
					<StatLine g={g} uid={bubble.uid} />
					{(() => {
						const acts = bubbleActions(bubble.uid)
						const main = acts.filter((a) => a.main)
						const abil = acts.filter((a) => !a.main)
						const row = (a: (typeof acts)[number], k: number) => (
							<button key={k} className={a.main ? 'act' : ''} disabled={!!a.off || !turnOk} title={a.off ?? ''} onClick={() => (setBubble(null), a.run())}>
								<IconText text={a.label} />
								{a.off && <small className="why"> — {a.off}</small>}
							</button>
						)
						return (
							<>
								{main.length > 0 && <div className="bubble-acts">{main.map(row)}</div>}
								{main.length > 0 && <small className="bubble-head">Use ability</small>}
								{main.length > 0 && !abil.length && <small className="bubble-none">No ability on this card</small>}
								{abil.map(row)}
							</>
						)
					})()}
					<button className="ghost" onClick={() => (setSel({ kind: 'inst', uid: bubble.uid }), setBubble(null))}>
						Look closer / card tools…
					</button>
				</Floating>
			)}

			{pileView && (
				<div className="drawer" onClick={() => setPileView(null)}>
					<div className="drawer-body wide" onClick={(e) => e.stopPropagation()}>
						<h3>
							{pileView.title} <small>({pileView.ids.length} · tap a card to read it)</small>
						</h3>
						<div className="hand mini pile-list">
							{pileView.ids.map((id, k) => (
								<HandCard key={k} id={id} onClick={() => setSel({ kind: 'card', id })} />
							))}
						</div>
						<button onClick={() => setPileView(null)}>Close</button>
					</div>
				</div>
			)}
			{sel && (
				<div className="drawer" onClick={() => setSel(null)}>
					<div className="drawer-body" onClick={(e) => e.stopPropagation()}>
						<Viewer g={g} sel={sel} me={me} dispatch={(it) => tryDispatch(it)} close={() => setSel(null)} setPick={setPick} />
					</div>
				</div>
			)}
			{panel === 'log' && (
				<div className="drawer" onClick={() => setPanel('none')}>
					<div className="drawer-body" onClick={(e) => e.stopPropagation()}>
						<h3>Log</h3>
						<ol className="log">
							{g.log
								.slice(-200)
								.reverse()
								.map((l, i) => (
									<li key={i} className={l.startsWith('—') ? 'phase' : ''}>
										<IconText text={l} />
									</li>
								))}
						</ol>
					</div>
				</div>
			)}
			{panel === 'menu' && <Menu g={g} me={me} dispatch={tryDispatch} close={() => setPanel('none')} openSearch={() => setPanel('search')} onExit={onExit} link={net?.link} />}
			{panel === 'search' && <Search g={g} me={me} dispatch={tryDispatch} close={() => setPanel('none')} />}
			{peek && (
				<div className="peek" onClick={() => setPeek(null)} onContextMenu={(e) => e.preventDefault()}>
					<img src={peek} alt="" draggable={false} />
				</div>
			)}
		</div>
	)
}

function promptBanner(g: Game, h: Prompt): string {
	const who = 'player' in h && g.players.length > 1 ? `${g.players[h.player]?.name}: ` : ''
	switch (h.kind) {
		case 'mulligan':
			return `${who}keep or mulligan`
		case 'commit':
			return `${who}commit to the quest`
		case 'defend':
			return `${who}defend vs ${nameOf(g, h.enemy)}`
		case 'undefended':
			return h.among ? `${who}who takes the damage?` : `${who}undefended attack`
		case 'attack':
			return `${who}attack enemies`
		case 'travel':
			return 'Travel?'
		case 'optEngage':
			return `${who}engage an enemy?`
		case 'choose':
			return `${who}choose`
		case 'assign':
			return /^Archery/.test(h.title) ? 'Assign archery damage' : 'Assign damage'
		case 'manual':
			return 'Do this by hand'
		case 'peek':
			return 'Look at the encounter deck'
		case 'offer':
			return 'Play an event?'
		case 'ask':
			return h.title
		case 'gameOver':
			return h.win ? 'Victory!' : 'Defeat'
		default:
			return phaseName(g.phase)
	}
}

function StatLine({ g, uid }: { g: Game; uid: number }) {
	const t = typeOf(g, uid)
	const parts: [string, ReactNode][] = []
	const hpLeft = () => `${stat(g, uid, 'hp') - g.inst[uid].damage}/${stat(g, uid, 'hp')}`
	if (isCharacter(g, uid)) parts.push(['willpower', stat(g, uid, 'will')], ['attack', stat(g, uid, 'atk')], ['defense', stat(g, uid, 'def')], ['hp', hpLeft()])
	else if (isEnemy(g, uid)) parts.push(['engage', typeof sideDef(g, uid).eng === 'number' ? stat(g, uid, 'eng') : sideDef(g, uid).eng ?? '–'], ['threat', stat(g, uid, 'threat')], ['attack', stat(g, uid, 'atk')], ['defense', stat(g, uid, 'def')], ['hp', hpLeft()])
	// Minas Tirith, allies in the staging area
	else if (stat(g, uid, 'hp')) parts.push(['hp', hpLeft()])
	else if (isLocation(g, uid)) parts.push(['threat', stat(g, uid, 'threat')], ['', `quest points ${sideDef(g, uid).qp ?? '–'}`])
	const kw = keywords(g, uid)
	if (!parts.length && !kw.length) return <small className="sub">{t}</small>
	return (
		<small className="statline">
			{parts.map(([k, v], n) => (
				<span key={n} className="stat">
					{k && <Icon k={k} title={k === 'hp' ? 'hit points' : k === 'engage' ? 'engagement cost' : k} />}
					{v}
				</span>
			))}
			{kw.length ? ` · ${kw.join(', ')}` : ''}
		</small>
	)
}

function Floating({ x, y, className, children }: { x: number; y: number; className: string; children: React.ReactNode }) {
	const ref = useRef<HTMLDivElement>(null)
	const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
	useLayoutEffect(() => {
		const el = ref.current
		if (!el) return
		const w = el.offsetWidth
		const h = el.offsetHeight
		const vw = window.innerWidth
		const vh = window.innerHeight
		let top = y - h - 10
		if (top < 8) top = Math.min(vh - h - 8, y + 30)
		if (top + h > vh - 8) top = Math.max(8, vh - h - 8)
		const left = Math.min(Math.max(8, x - w / 2), vw - w - 8)
		setPos({ left, top })
	}, [x, y])
	return (
		<div ref={ref} className={`${className} floating`} style={pos ? { left: pos.left, top: pos.top } : { left: x, top: y, visibility: 'hidden' }} onClick={(e) => e.stopPropagation()}>
			{children}
		</div>
	)
}

function Pile({ label, n, back, face, anchor, onClick }: { label: string; n: number; back?: string; face?: string; anchor: string; onClick?: () => void }) {
	return (
		<div className="pile" onClick={(e) => (e.stopPropagation(), onClick?.())} title={`${label}: ${n}`}>
			<div className="pile-card" data-anchor={anchor}>
				{n > 0 ? face ? <img src={cardImg(face)} alt="" data-look={face} /> : <img src={back} alt="" /> : <div className="pile-empty" />}
				{n > 1 && <div className="pile-shadow" />}
				<span className="pile-n">{n}</span>
			</div>
			<span className="pile-label">{label}</span>
		</div>
	)
}

// ───────────────────────────── prompts ─────────────────────────────

/** Keep or mulligan. With Galdor of the Havens, tap cards to discard and redraw them instead (hold one to read it). */
function StartingHand({ g, player, who, look, dispatch }: { g: Game; player: number; who: ReactNode; look: (id: string) => void; dispatch: Dispatch }) {
	const [out, setOut] = useState<number[]>([])
	const sift = canSiftHand(g, player)
	const keep = (mulligan: boolean) => dispatch({ t: 'keep', player, mulligan, discard: out.length ? out : undefined })
	return (
		<div className="panel prompt">
			<h3>{who}Your starting hand</h3>
			<p className="sub">
				Keep it, or shuffle it back and draw 6 new cards (once).
				{sift && ' Galdor: or tap the cards to discard, then draw that many.'}
			</p>
			<div className="hand mini">
				{g.players[player].hand.map((id, k) => (
					<HandCard key={k} id={id} selected={out.includes(k)} onClick={() => (sift ? setOut((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k])) : look(id))} />
				))}
			</div>
			<div className="btns">
				<button className="primary" onClick={() => keep(false)}>
					{out.length ? `Discard ${out.length} and draw ${out.length}` : 'Keep'}
				</button>
				{!out.length && <button onClick={() => keep(true)}>Mulligan</button>}
			</div>
		</div>
	)
}

function PromptPanel({
	g,
	head,
	dispatch,
	commitSel,
	setCommitSel,
	attackers,
	setAttackers,
	target,
	setTarget,
	defender,
	setDefender,
	defs,
	toggleDef,
	assignSel,
	setAssignSel,
	multi,
	onExit,
	look,
}: {
	g: Game
	head: Prompt
	dispatch: Dispatch
	commitSel: number[]
	setCommitSel: (f: (s: number[]) => number[]) => void
	attackers: number[]
	setAttackers: (f: (s: number[]) => number[]) => void
	target: number | null
	setTarget: (u: number | null) => void
	defender: number | null
	setDefender: (u: number | null) => void
	defs: number[]
	toggleDef: (u: number) => void
	assignSel: number[]
	setAssignSel: (x: number[]) => void
	multi: number[]
	onExit: () => void
	look: (id: string, side?: 'A' | 'B') => void
}) {
	const who = 'player' in head && g.players.length > 1 ? <span className="who">{g.players[head.player]?.name}</span> : null
	const toggle = (u: number) => (s: number[]) => (s.includes(u) ? s.filter((x) => x !== u) : [...s, u])
	/** The cards you can choose, shown as the cards themselves: tap to pick or unpick, then confirm. */
	const row = (uids: number[], on: (u: number) => boolean, tap: (u: number) => void, note: (u: number) => ReactNode) =>
		uids.length > 0 && (
			<div className="hand mini pick-row">
				{uids.map((u) => (
					<HandCard key={u} id={g.inst[u].id} selected={on(u)} note={note(u)} onClick={() => tap(u)} />
				))}
			</div>
		)
	switch (head.kind) {
		case 'mulligan':
			return <StartingHand key={head.player} g={g} player={head.player} who={who} look={look} dispatch={dispatch} />
		case 'commit': {
			const will = commitSel.reduce((s, u) => s + stat(g, u, 'will'), 0)
			const { will: already, threat } = questTotals(g)
			// Rouse the Ents
			const closed = g.quest != null && /Do not commit characters to the quest/i.test(sideDef(g, g.quest).text ?? '')
			return (
				<div className="panel prompt">
					<h3>{who}Commit characters to the quest</h3>
					{closed ? <p className="sub">Nobody can quest at this stage and no encounter cards are revealed. Tap a card with a <b>Quest Action</b> to use it (as often as you like), then confirm.</p> : <p className="sub">Tap the characters you send questing (they exhaust), then confirm. The staging area has <Icon k="threat" /> {threat} threat — and more cards are about to be revealed.{isAssault(g) && <> <b>Assault:</b> progress only goes on the active location, and if threat beats your willpower the difference is damage to Minas Tirith (your threat doesn't rise).</>}{isDefense(g) && <> <b>Defense:</b> if threat beats your willpower, the enemy makes that much progress (your threat doesn’t go up). Hold them off: you make no progress yourself.</>}</p>}
					{row(
						characters(g, head.player).filter((c) => questReady(g, c.uid)).map((c) => c.uid),
						(u) => commitSel.includes(u),
						(u) => setCommitSel(toggle(u)),
						(u) => <><Icon k="willpower" /> {stat(g, u, 'will')}</>,
					)}
					<p className="total">
						<Icon k="willpower" /> <b>{will + already}</b> willpower vs <Icon k="threat" /> {threat}{already ? ` (${already} already questing)` : ''}
					</p>
					<button className="primary" onClick={() => dispatch({ t: 'commit', player: head.player, uids: commitSel })}>
						{commitSel.length ? `Confirm: quest with ${commitSel.length}` : 'Confirm: commit no one'}
					</button>
				</div>
			)
		}
		case 'defend': {
			const e = head.enemy
			const wall = defs.reduce((t, u) => t + stat(g, u, 'def'), 0)
			return (
				<div className="panel prompt">
					<h3>
						{who}
						{nameOf(g, e)} attacks!
					</h3>
					<div className="enemy-line">
						<img src={cardImg(g.inst[e].id)} alt="" data-uid={e} />
						<span>
							<Icon k="attack" /> <b>{stat(g, e, 'atk')}</b> attack · {g.inst[e].shadows.length} shadow card{g.inst[e].shadows.length === 1 ? '' : 's'}
						</span>
						{/* Silver Lamp: the faceup ones */}
						{g.inst[e].shadows.filter((id) => g.inst[e].lit?.includes(id)).map((id, k) => (
							<img key={k} src={cardImg(id)} alt={card(id).name} data-look={id} />
						))}
					</div>
					<p className="sub">{head.all ? <><b>Anchor Watch:</b> these characters are defending (their defense adds up and one of them takes the damage); confirm. </> : head.max ? <><b>Hold the Line:</b> tap up to {head.max} characters (their defense adds up and one of them takes the damage), then confirm. </> : head.many ? <><b>Stand Together:</b> tap as many of your characters as you like (they exhaust; their defense adds up and one of them takes the damage), then confirm. </> : <>Tap the character that defends (it exhausts; damage = attack − its defense), then confirm. </>}{hasKw(g, e, 'Phantom') ? <><b>Phantom:</b> nobody takes damage from this attack; your threat goes up by that much instead (all of it if undefended).</> : 'Or let the attack through: all of it goes to one hero, and shadow effects get worse.'}</p>
					{row(head.options, (u) => defs.includes(u), toggleDef, (u) => <><Icon k="defense" /> {stat(g, u, 'def')}</>)}
					{defs.length > 0 && (
						<p className="total">
							<Icon k="attack" /> {stat(g, e, 'atk')} vs <Icon k="defense" /> {wall} → <b>{Math.max(0, stat(g, e, 'atk') - wall)}</b> {hasKw(g, e, 'Phantom') ? 'threat for you' : `damage to ${defs.length > 1 ? 'one of them' : nameOf(g, defs[0])}`} (before shadow effects)
						</p>
					)}
					<div className="btns">
						<button className="primary" disabled={!defs.length} onClick={() => dispatch({ t: 'defend', uid: defs[0], ...(defs.length > 1 ? { more: defs.slice(1) } : {}) })}>
							{defs.length ? `Confirm: defend with ${defs.length > 1 ? `${defs.length} characters` : nameOf(g, defs[0])}` : 'Confirm defender'}
						</button>
						{!head.all && <button onClick={() => dispatch({ t: 'defend', uid: null })}>No defender (undefended)</button>}
					</div>
				</div>
			)
		}
		case 'undefended':
			return (
				<div className="panel prompt">
					<h3>{who}{head.among ? 'Who takes the damage?' : 'Undefended attack'}</h3>
					<p>
						Tap the {head.among ? 'defender' : head.options.some((u) => typeOf(g, u) !== 'Hero') ? 'character' : 'hero'} that takes all <b>{head.dmg}</b> damage from {nameOf(g, head.enemy)}, then confirm.
					</p>
					{row(head.options, (u) => defender === u, (u) => setDefender(defender === u ? null : u), (u) => <>{stat(g, u, 'hp') - g.inst[u].damage} <Icon k="hitpoints" /></>)}
					<button className="primary" disabled={defender == null} onClick={() => dispatch({ t: 'undefended', uid: defender! })}>
						{defender != null ? `Confirm: ${nameOf(g, defender)} takes ${head.dmg}` : head.among ? 'Confirm defender' : 'Confirm'}
					</button>
				</div>
			)
		case 'attack': {
			const atk = target != null ? attackTotal(g, attackers, target) : attackers.reduce((s, u) => s + stat(g, u, 'atk'), 0)
			const def = target != null ? stat(g, target, 'def') : 0
			return (
				<div className="panel prompt">
					<h3>{who}Attack an enemy</h3>
					<p className="sub">Tap the enemy to attack, then the characters that attack it (they exhaust), then confirm.</p>
					{row(head.options, (u) => target === u, (u) => setTarget(target === u ? null : u), (u) => <><Icon k="defense" /> {stat(g, u, 'def')} · {stat(g, u, 'hp') - g.inst[u].damage} <Icon k="hitpoints" /></>)}
					{row(
						Object.values(g.inst)
							.filter((c) => c.zone === 'play' && !c.exhausted && isCharacter(g, c.uid) && (c.ctl === head.player || hasKw(g, c.uid, 'Ranged')))
							.map((c) => c.uid),
						(u) => attackers.includes(u),
						(u) => setAttackers(toggle(u)),
						(u) => <><Icon k="attack" /> {stat(g, u, 'atk')}</>,
					)}
					{target == null ? null : (
						<p>
							Attacking <b>{nameOf(g, target)}</b> ({stat(g, target, 'hp') - g.inst[target].damage} hit points left): <Icon k="attack" /> {atk} vs <Icon k="defense" /> {def} → <b>{Math.max(0, atk - def)}</b> damage
						</p>
					)}
					<div className="btns">
						<button className="primary" disabled={target == null || !attackers.length} onClick={() => dispatch({ t: 'attack', enemy: target, attackers })}>
							{target != null && attackers.length ? `Confirm: attack ${nameOf(g, target)}` : 'Confirm attack'}
						</button>
						<button onClick={() => dispatch({ t: 'attack', enemy: null, attackers: [] })}>Done attacking</button>
					</div>
				</div>
			)
		}
		case 'travel':
			return (
				<div className="panel prompt">
					<h3>Travel?</h3>
					<p className="sub">There's no active location. Tap a glowing location to travel there (its Travel cost is paid first), or stay put.</p>
					{staging(g).filter((i) => isLocation(g, i.uid) && !canPayTravel(g, i.uid)).map((i) => (
						<p key={i.uid} className="sub">{nameOf(g, i.uid)}: its Travel cost can’t be paid now.</p>
					))}
					<div className="hand mini">
						{head.options.map((u) => (
							<HandCard key={u} id={g.inst[u].id} onClick={() => dispatch({ t: 'travel', uid: u })} />
						))}
					</div>
					<button onClick={() => dispatch({ t: 'travel', uid: null })}>Don't travel</button>
				</div>
			)
		case 'optEngage':
			return (
				<div className="panel prompt">
					<h3>{who}Engage an enemy?</h3>
					<p className="sub">You may engage one enemy in the staging area now (optional). After this, enemies with an engagement cost at or below your threat ({g.players[head.player].threat}) engage you anyway.</p>
					<div className="hand mini">
						{head.options.map((u) => (
							<HandCard key={u} id={g.inst[u].id} note={`${typeof sideDef(g, u).eng === 'number' ? stat(g, u, 'eng') : sideDef(g, u).eng ?? '–'}`} onClick={() => dispatch({ t: 'engage', uid: u })} />
						))}
					</div>
					<button onClick={() => dispatch({ t: 'engage', uid: null })}>No</button>
				</div>
			)
		case 'choose':
			return (
				<div className="panel prompt">
					<h3>
						{who}
						{head.title}
					</h3>
					<p>
						<IconText text={head.text} />
					</p>
					<div className="hand mini">
						{head.options.map((u, k) => (
							<HandCard key={`${u}:${k}`} id={g.inst[u].id} side={g.inst[u].side} selected={multi.includes(u)} note={head.notes && <IconText text={head.notes[k]} />} onClick={() => (head.max === 1 ? dispatch({ t: 'choose', uids: [u], ...(head.notes ? { at: k } : {}) }) : null)} />
						))}
					</div>
					{head.max > 1 && (
						<button className="primary" disabled={multi.length < head.min} onClick={() => dispatch({ t: 'choose', uids: multi })}>
							Done ({multi.length})
						</button>
					)}
					{head.min === 0 && head.max === 1 && <button onClick={() => dispatch({ t: 'choose', uids: [] })}>None</button>}
				</div>
			)
		case 'choosePlayer':
			return (
				<div className="panel prompt">
					<h3>{head.title}</h3>
					<p>{head.text}</p>
					<div className="btns">
						{head.options.map((p) => (
							<button key={p} onClick={() => dispatch({ t: 'choosePlayer', player: p })}>
								{g.players[p].name}
							</button>
						))}
					</div>
				</div>
			)
		case 'offer':
			return (
				<div className="panel prompt">
					<h3>
						{who}
						{head.title}
					</h3>
					<p className="sub">Tap the event to play it. Hold it to read it.</p>
					<div className="hand mini">
						{head.cards.map((id) => (
							<HandCard key={id} id={id} onClick={() => dispatch({ t: 'offer', id })} />
						))}
					</div>
					<div className="btns">
						<button onClick={() => dispatch({ t: 'offer', id: null })}>Not now</button>
					</div>
				</div>
			)
		case 'ask':
			return (
				<div className="panel prompt">
					<h3>
						{who}
						{head.title}
					</h3>
					{head.cards && head.cards.length > 0 && (
						<div className="hand mini">
							{head.cards.map((id, k) => (
								<HandCard key={k} id={id} onClick={() => look(id)} />
							))}
						</div>
					)}
					<p>
						<IconText text={head.text} />
					</p>
					{head.options ? (
						<div className="btns options">
							{head.options.map((o, k) => (
								<button key={k} onClick={() => dispatch({ t: 'answer', yes: true, pick: k })}>
									<IconText text={o[0].toUpperCase() + o.slice(1)} />
								</button>
							))}
						</div>
					) : (
						<div className="btns">
							<button className="primary" onClick={() => dispatch({ t: 'answer', yes: true })}>
								{head.yes ?? 'Yes'}
							</button>
							<button onClick={() => dispatch({ t: 'answer', yes: false })}>{head.no ?? 'No'}</button>
						</div>
					)}
				</div>
			)
		case 'peek':
			return (
				<div className="panel prompt">
					<h3>{head.title}</h3>
					<p className="sub">{head.what ?? (head.cards.length ? `The top of the encounter deck:` : 'The encounter deck is empty.')}</p>
					<div className="hand mini">
						{head.cards.map((id, k) => (
							<HandCard key={k} id={id} onClick={() => look(id)} />
						))}
					</div>
					<div className="btns">
						<button className="primary" onClick={() => dispatch({ t: 'peek', bottom: false })}>
							{head.what ? 'Done' : 'Leave it on top'}
						</button>
						{head.mayBottom && head.cards.length > 0 && <button onClick={() => dispatch({ t: 'peek', bottom: true })}>Move it to the bottom</button>}
					</div>
				</div>
			)
		case 'manual':
			return (
				<div className="panel prompt manual">
					<h3>✋ Do this by hand</h3>
					<p className="sub">{head.title}</p>
					<div className="manual-body">
						{head.src && <img src={cardImg(head.src, sideOf(head.src).type === 'Quest' ? 'A' : 'A')} alt="" data-look={head.src} className={isLandscape(head.src) ? 'land' : ''} />}
						<p className="manual-text">
							<IconText text={head.text} />
						</p>
					</div>
					<p className="sub">Tap cards on the table for their card tools (damage, progress, exhaust, move, discard…), or use ☰ for decks and threat.</p>
					<button className="primary" onClick={() => dispatch({ t: 'manualDone' })}>
						Done
					</button>
				</div>
			)
		case 'assign':
			return (
				<div className="panel prompt">
					<h3>{head.title}</h3>
					<p className="sub">Tap the glowing cards to give them 1 damage each ({assignSel.length} of {head.n}).</p>
					<div className="btns">
						<button className="primary" disabled={assignSel.length !== head.n} onClick={() => dispatch({ t: 'assign', uids: assignSel })}>
							Deal the damage
						</button>
						<button onClick={() => setAssignSel([])}>Start over</button>
					</div>
				</div>
			)
		case 'search':
			return <Search1 g={g} head={head} dispatch={dispatch} />
		case 'gameOver': {
			const vp = g.victory.reduce((s, id) => s + num(sideOf(id).vp), 0)
			return (
				<div className={`panel prompt over ${head.win ? 'win' : 'lose'}`}>
					<h2>{head.win ? '🏆 Victory!' : '💀 Defeat'}</h2>
					<p>{head.reason}</p>
					<p className="sub">
						Round {g.round} · victory points {vp} · score <b>{g.ended?.score ?? score(g)}</b> (lower is better)
					</p>
					<button className="primary" onClick={onExit}>
						Back to the start
					</button>
				</div>
			)
		}
		case 'action':
			return null
	}
}

function Search1({ g, head, dispatch }: { g: Game; head: Extract<Prompt, { kind: 'search' }>; dispatch: Dispatch }) {
	const [sel, setSel] = useState<number[]>([])
	return (
		<div className="panel prompt">
			<h3>{head.title}</h3>
			<p className="sub">
				{head.note ? head.note : head.must ? `Tap the card to ${head.must}.` : head.to === 'name' ? (head.from === 'hand' ? `Tap ${head.pick === 1 ? 'the card' : `${head.pick} cards`} to discard, or let the attempt fail.` : 'Tap the card you want to name.') : head.to === 'discard' ? `Tap the ${head.pick === 1 ? 'card' : `${head.pick} cards`} to discard.` : head.cards.length ? `Tap up to ${head.pick} card${head.pick === 1 ? '' : 's'} to take (${head.to === 'hand' ? 'into your hand' : head.to === 'staging' ? 'into the staging area' : 'into play'}).` : 'Nothing matches.'}
			</p>
			<div className="hand mini pile-list">
				{head.cards.map((id, k) => (
					<HandCard key={k} id={id} selected={sel.includes(k)} onClick={() => setSel(sel.includes(k) ? sel.filter((x) => x !== k) : sel.length < head.pick ? [...sel, k] : [k])} />
				))}
			</div>
			<button className="primary" disabled={(!!head.must && !sel.length) || (head.to === 'discard' && !head.upTo && sel.length < head.pick) || (head.to === 'name' && sel.length > 0 && sel.length < head.pick)} onClick={() => dispatch({ t: 'search', picks: sel })}>
				{head.must ? 'Confirm' : head.upTo && head.to === 'discard' ? (sel.length ? `Discard ${sel.length}` : 'Discard nothing') : head.note ? (sel.length ? 'Take it' : 'Take nothing') : head.to === 'name' ? (head.from === 'hand' ? (sel.length ? 'Discard' : 'Let it fail') : sel.length ? 'Name it' : 'Name nothing') : head.to === 'discard' ? 'Discard' : sel.length ? 'Take it' : 'Take nothing'}
			</button>
		</div>
	)
}

// ───────────────────────────── viewer & card tools ─────────────────────────────

function Viewer({ g, sel, me, dispatch, close, setPick }: { g: Game; sel: NonNullable<Sel>; me: number; dispatch: Dispatch; close: () => void; setPick: (p: Pick) => void }) {
	const op = (o: ManualOp) => dispatch({ t: 'manual', op: o })
	if (sel.kind === 'card' || sel.kind === 'hand') {
		const id = sel.kind === 'card' ? sel.id : handCard(g, sel.player, sel.index)
		if (!id) return null
		const c = card(id)
		const side = sel.kind === 'card' ? sel.side ?? 'A' : 'A'
		return (
			<div className="viewer">
				<CardFace id={id} side={side} />
				{c.B && (
					<details>
						<summary>Other side: {c.B.name}</summary>
						<CardFace id={id} side={side === 'A' ? 'B' : 'A'} />
					</details>
				)}
				{sel.kind === 'hand' && sel.index >= 0 && (
					<div className="tools">
						<button
							onClick={() => {
								op({ op: 'discardHand', player: sel.player, index: sel.index })
								close()
							}}
						>
							Discard from hand
						</button>
					</div>
				)}
				<button onClick={close}>Close</button>
			</div>
		)
	}
	const uid = sel.uid
	const i = g.inst[uid]
	if (!i) return null
	const tok = (what: 'damage' | 'progress' | 'res', label: string) => (
		<div className="stepper">
			<span>{label}</span>
			<button onClick={() => op({ op: 'tokens', uid, what, delta: -1 })}>−</button>
			<b>{i[what]}</b>
			<button onClick={() => op({ op: 'tokens', uid, what, delta: 1 })}>+</button>
		</div>
	)
	const modBtn = (stat0: Stat, icon: string, label: string) => (
		<div className="stepper">
			<span>
				<Icon k={icon} /> {label} (this phase)
			</span>
			<button onClick={() => op({ op: 'mod', uid, stat: stat0, delta: -1, until: 'phase' })}>−1</button>
			<b>{stat(g, uid, stat0)}</b>
			<button onClick={() => op({ op: 'mod', uid, stat: stat0, delta: 1, until: 'phase' })}>+1</button>
		</div>
	)
	return (
		<div className="viewer">
			<CardFace id={i.id} side={i.side} />
			<StatLine g={g} uid={uid} />
			<h4>Card tools</h4>
			<div className="tools">
				{tok('damage', 'Damage')}
				{tok('progress', 'Progress')}
				{tok('res', 'Resources / tokens')}
				{(isCharacter(g, uid) || isEnemy(g, uid)) && (
					<>
						{isCharacter(g, uid) && modBtn('will', 'willpower', 'Willpower')}
						{modBtn('atk', 'attack', 'Attack')}
						{modBtn('def', 'defense', 'Defense')}
					</>
				)}
				{(isEnemy(g, uid) || isLocation(g, uid)) && modBtn('threat', 'threat', 'Threat')}
				<button onClick={() => op({ op: 'exhaust', uid })}>{i.exhausted ? 'Ready' : 'Exhaust'}</button>
				{isEnemy(g, uid) && i.zone === 'staging' && <button onClick={() => (op({ op: 'engage', uid, player: me }), close())}>Engage {g.players[me].name}</button>}
				{isEnemy(g, uid) && i.zone === 'engaged' && <button onClick={() => (op({ op: 'toStaging', uid }), close())}>Back to the staging area</button>}
				{isEnemy(g, uid) && <button onClick={() => op({ op: 'shadow', uid })}>Deal a shadow card</button>}
				{isLocation(g, uid) && !actives(g).includes(uid) && <button onClick={() => (op({ op: 'activate', uid }), close())}>Make it the active location</button>}
				{isLocation(g, uid) && actives(g).includes(uid) && <button onClick={() => (op({ op: 'toStaging', uid }), close())}>Back to the staging area</button>}
				{i.enc && i.zone !== 'quest' && <button onClick={() => (op({ op: 'victory', uid }), close())}>To the victory display</button>}
				{!i.enc && <button onClick={() => (op({ op: 'toHand', uid }), close())}>Return to hand</button>}
				{i.zone !== 'quest' && (
					<button
						onClick={() => {
							close()
							setPick({ why: `Tap the card to attach ${nameOf(g, uid)} to`, ok: (u) => u !== uid && !!g.inst[u], done: (u) => op({ op: 'attach', uid, to: u }) })
						}}
					>
						Attach to…
					</button>
				)}
				{(i.enc || g.players.length > 1) && i.zone !== 'quest' && (
					<span className="mini-btns">
						{g.players.map((pl, k) => (
							<button key={k} onClick={() => op({ op: 'control', uid, player: k })}>
								{pl.name} takes control
							</button>
						))}
					</span>
				)}
				{i.zone !== 'quest' && <button onClick={() => (op({ op: 'shuffleIn', uid }), close())}>Shuffle into its deck</button>}
				{i.zone !== 'quest' && (
					<button className="danger" onClick={() => (op({ op: 'discard', uid }), close())}>
						Discard
					</button>
				)}
			</div>
			<button onClick={close}>Close</button>
		</div>
	)
}
function CardFace({ id, side }: { id: string; side: 'A' | 'B' }) {
	const s = sideOf(id, side)
	return (
		<div className={`face ${isLandscape(id, side) ? 'land' : ''}`}>
			<img src={cardImg(id, side)} alt={s.name} />
			<div>
				<h3>
					{s.unique ? <Icon k="unique" title="Unique" /> : null}
					{s.name}
				</h3>
				<small>
					{s.type}
					{s.sphere ? ` · ${s.sphere}` : ''}
					{s.traits ? ` · ${s.traits}` : ''}
				</small>
				{s.kw && <p className="kw">{s.kw}</p>}
				<RulesText text={s.text} />
				{s.shadow && <RulesText text={s.shadow} />}
				<small className="pack">
					{card(id).pack}
					{card(id).set && card(id).set !== card(id).pack ? ` · ${card(id).set}` : ''}
				</small>
			</div>
		</div>
	)
}

function Menu({ g, me, dispatch, close, openSearch, onExit, link }: { g: Game; me: number; dispatch: Dispatch; close: () => void; openSearch: () => void; onExit: () => void; link?: string }) {
	const op = (o: ManualOp) => dispatch({ t: 'manual', op: o })
	const [note, setNote] = useState('')
	return (
		<div className="drawer" onClick={close}>
			<div className="drawer-body" onClick={(e) => e.stopPropagation()}>
				<h3>Menu</h3>
				<p className="sub">
					{g.players[me].name}: threat {g.players[me].threat}, {g.players[me].deck.length} cards in deck. Turn order: {turnOrder(g).map((p) => g.players[p].name).join(' → ')}.
				</p>
				<div className="tools">
					<div className="stepper">
						<span>{g.players[me].name}'s threat</span>
						<button onClick={() => op({ op: 'threat', player: me, delta: -1 })}>−1</button>
						<b>{g.players[me].threat}</b>
						<button onClick={() => op({ op: 'threat', player: me, delta: 1 })}>+1</button>
					</div>
					<button onClick={() => op({ op: 'draw', player: me, n: 1 })}>{g.players[me].name} draws a card</button>
					<button onClick={() => (op({ op: 'reveal', n: 1 }), close())}>Reveal an encounter card</button>
					<button onClick={() => op({ op: 'shuffleEncDiscard' })}>Shuffle the encounter discard into the deck</button>
					<button onClick={() => (close(), openSearch())}>Find a card (decks, discard piles, set-aside)…</button>
					<button onClick={() => (op({ op: 'advance' }), close())}>Advance to the next quest stage</button>
				</div>
				<div className="row-input">
					<input placeholder="Note for the log" value={note} onChange={(e) => setNote(e.target.value)} />
					<button disabled={!note.trim()} onClick={() => (op({ op: 'note', text: note.trim() }), setNote(''))}>
						Add
					</button>
				</div>
				{link && (
					<>
						<h3>Invite your friend (back)</h3>
						<InviteBox link={link} />
					</>
				)}
				<h4>The game</h4>
				<div className="tools">
					<button onClick={() => (op({ op: 'end', win: true }), close())}>We won</button>
					<button onClick={() => (op({ op: 'end', win: false }), close())}>We lost</button>
					<button onClick={onExit}>Save and go back to the start</button>
				</div>
				<button onClick={close}>Close</button>
			</div>
		</div>
	)
}

function Search({ g, me, dispatch, close }: { g: Game; me: number; dispatch: Dispatch; close: () => void }) {
	const piles: [string, string, string[]][] = [
		['deck', `${g.players[me].name}'s deck`, g.players[me].deck],
		['discard', `${g.players[me].name}'s discard`, g.players[me].discard],
		['encounter', 'Encounter deck', g.encounter],
		['encDiscard', 'Encounter discard', g.encDiscard],
		['victory', 'Victory display', g.victory],
		...Object.entries(g.piles).map(([k, v]) => [k, k, v] as [string, string, string[]]),
	]
	const [from, setFrom] = useState('encounter')
	const [q, setQ] = useState('')
	const pile = piles.find((p) => p[0] === from)?.[2] ?? []
	const list = useMemo(() => {
		const seen = new Set<string>()
		return pile.filter((id) => {
			if (seen.has(id)) return false
			seen.add(id)
			return !q || card(id).name.toLowerCase().includes(q.toLowerCase())
		})
	}, [pile, q])
	const isPlayer = from === 'deck' || from === 'discard'
	return (
		<div className="drawer" onClick={close}>
			<div className="drawer-body wide" onClick={(e) => e.stopPropagation()}>
				<h3>Find a card</h3>
				<div className="row-input">
					<select value={from} onChange={(e) => setFrom(e.target.value)}>
						{piles.map(([k, label, ids]) => (
							<option key={k} value={k}>
								{label} ({ids.length})
							</option>
						))}
					</select>
					<input placeholder="Name" value={q} onChange={(e) => setQ(e.target.value)} />
				</div>
				<ul className="search">
					{list.map((id) => (
						<li key={id}>
							<HandCard id={id} />
							<div>
								<b>{card(id).name}</b>
								<small> · {card(id).type}</small>
								<div className="mini-btns">
									{isPlayer ? (
										<>
											<button onClick={() => dispatch({ t: 'manual', op: { op: 'fetch', from, id, player: me, to: 'hand' } })}>To hand</button>
											<button onClick={() => dispatch({ t: 'manual', op: { op: 'fetch', from, id, player: me, to: 'play' } })}>Into play</button>
										</>
									) : (
										<>
											<button onClick={() => dispatch({ t: 'manual', op: { op: 'fetch', from, id, player: me, to: 'staging' } })}>To staging area</button>
											<button onClick={() => dispatch({ t: 'manual', op: { op: 'fetch', from, id, player: me, to: 'engaged' } })}>Engage {g.players[me].name}</button>
											<button onClick={() => dispatch({ t: 'manual', op: { op: 'fetch', from, id, player: me, to: 'play' } })}>Into play</button>
											<button onClick={() => dispatch({ t: 'manual', op: { op: 'fetch', from, id, player: me, to: 'encTop' } })}>Top of encounter deck</button>
										</>
									)}
								</div>
							</div>
						</li>
					))}
					{!list.length && <li className="empty">Nothing here.</li>}
				</ul>
				<button onClick={close}>Close</button>
			</div>
		</div>
	)
}
void characters
