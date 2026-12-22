import type { ReactNode } from 'react'
import { BACKS, card, IMG_BASE, sideOf, type CardDef } from '../data/data'
import type { Game, Inst } from '../engine/types'
import { isCharacter, isEnemy, isLocation, kwNum, nameOf, questPoints, sideDef, stat } from '../engine/engine'

export const imgUrl = (file: string) => (/^https?:/.test(file) ? file : IMG_BASE + file)
export const cardImg = (id: string, side: 'A' | 'B' = 'A') => {
	const s = sideOf(id, side)
	return s.img ? imgUrl(s.img) : BACKS.player
}
export const backImg = (id: string) => (card(id).back === 'player' ? BACKS.player : BACKS.encounter)
export const ENC_BACK = BACKS.encounter
export const PLAYER_BACK = BACKS.player

/** Landscape cards (quests and some campaign cards). */
export const isLandscape = (id: string, side: 'A' | 'B' = 'A') => /Quest|Campaign|Nightmare|Contract|Rules/.test(sideOf(id, side).type ?? '')

/** A card in play, with its tokens. */
export function CardTile({ g, inst, onClick, selected, glow, small, big }: { g: Game; inst: Inst; onClick?: (e: React.MouseEvent) => void; selected?: boolean; glow?: 'pick' | 'use' | 'commit' | 'target' | null; small?: boolean; big?: boolean }) {
	const d = sideDef(g, inst.uid)
	const land = isLandscape(inst.id, inst.side)
	const qp = isLocation(g, inst.uid) || inst.zone === 'quest' ? questPoints(g, inst.uid) : null
	const hp = isCharacter(g, inst.uid) || isEnemy(g, inst.uid) ? stat(g, inst.uid, 'hp') : 0
	const mire = isLocation(g, inst.uid) ? kwNum(g, inst.uid, 'Mire') : 0
	const mods = inst.mods.length ? summarizeMods(inst) : ''
	return (
		<button
			className={`tile ${small ? 'small' : ''} ${big ? 'big' : ''} ${land ? 'land' : ''} ${inst.exhausted ? 'exhausted' : ''} ${selected ? 'selected' : ''} ${glow ? `glow-${glow}` : ''} ${inst.committed ? 'committed' : ''}`}
			onClick={onClick}
			title={d.name}
			data-uid={inst.uid}
		>
			<img src={cardImg(inst.id, inst.side)} alt={d.name} loading="lazy" draggable={false} />
			<span className="badges">
				{inst.res > 0 && <Token kind="resource" n={inst.res} of={mire || undefined} title={mire ? 'Mire tokens' : 'Resources'} />}
				{inst.damage > 0 && <Token kind="damage" n={inst.damage} of={hp || undefined} title="Damage" />}
				{(inst.progress > 0 || (qp != null && (inst.zone !== 'staging' || d.type === 'Quest'))) && <Token kind="progress" n={inst.progress} of={qp ?? undefined} title="Progress" />}
				{mods && <span className="badge mod">{mods}</span>}
			</span>
			{inst.committed && <span className="flag quest">questing</span>}
			{inst.shadows.length > 0 && (
				<span className="shadows" title={`${inst.shadows.length} shadow card${inst.shadows.length > 1 ? 's' : ''}`}>
					{inst.shadows.map((_, k) => (
						<img key={k} src={ENC_BACK} alt="shadow" />
					))}
				</span>
			)}
			<span className="tile-name">{nameOf(g, inst.uid)}</span>
		</button>
	)
}
const SHORT: Record<string, string> = { will: 'WIL', atk: 'ATK', def: 'DEF', hp: 'HP', threat: 'THR' }
function summarizeMods(i: Inst) {
	const sum: Record<string, number> = {}
	for (const m of i.mods) sum[m.stat] = (sum[m.stat] ?? 0) + m.n
	return Object.entries(sum)
		.filter(([, v]) => v)
		.map(([k, v]) => `${v > 0 ? '+' : ''}${v} ${SHORT[k]}`)
		.join(' ')
}

/** Card in hand / in a list (not in play). */
export function HandCard({ id, onClick, selected, dim, note, side = 'A' }: { id: string; onClick?: () => void; selected?: boolean; dim?: boolean; note?: ReactNode; side?: 'A' | 'B' }) {
	const c: CardDef = card(id)
	return (
		<button className={`hand-card ${selected ? 'selected' : ''} ${dim ? 'dim' : ''} ${isLandscape(id, side) ? 'land' : ''}`} onClick={onClick} title={c.name} data-look={id}>
			<img src={cardImg(id, side)} alt={c.name} loading="lazy" draggable={false} />
			{note && <span className="hand-note">{note}</span>}
		</button>
	)
}

/** Icons are cut straight from the cards (public/icons) and the tokens from the DragnCards table, so they look like the game. */
export const ICON_BASE = `${import.meta.env.BASE_URL}icons/`
/** Printed card symbols: black glyphs from a card's stat scroll / title bar, and the sphere emblems. */
const GLYPH = new Set(['willpower', 'attack', 'defense', 'threat', 'unique'])
const SPHERE = new Set(['leadership', 'lore', 'spirit', 'tactics', 'baggins', 'fellowship'])
const TOKEN: Record<string, string> = { resource: 'token-resource', damage: 'token-damage', progress: 'token-progress', hitpoints: 'token-hitpoints', hp: 'token-hitpoints', engage: 'token-engagementcost', time: 'token-time' }
const ALIAS: Record<string, string> = { will: 'willpower', atk: 'attack', def: 'defense', sunny: 'willpower', res: 'resource' }
const iconFile = (k: string) => {
	const key = ALIAS[k.toLowerCase()] ?? k.toLowerCase()
	if (GLYPH.has(key)) return { key, file: key, cls: 'glyph' }
	if (SPHERE.has(key)) return { key, file: key, cls: 'sphere' }
	if (TOKEN[key]) return { key, file: TOKEN[key], cls: 'token' }
	return null
}
/** One game symbol, e.g. <Icon k="willpower" />, <Icon k="leadership" />, <Icon k="resource" />. */
export function Icon({ k, title }: { k: string; title?: string }) {
	const f = iconFile(k)
	if (!f) return null
	return <img className={`ic ic-${f.cls} ic-${f.key}`} src={`${ICON_BASE}${f.file}.png`} alt={f.key} title={title ?? f.key} draggable={false} />
}
/** A token on a card: the real token with its count on it (and “of” beside it). */
export function Token({ kind, n, of, title }: { kind: 'resource' | 'damage' | 'progress'; n: number; of?: number; title: string }) {
	return (
		<span className={`tok tok-${kind}`} title={title}>
			<img src={`${ICON_BASE}${TOKEN[kind]}.png`} alt="" draggable={false} />
			<b>{n}</b>
			{of != null && <small>/{of}</small>}
		</span>
	)
}
const iconHtml = (k: string) => {
	const f = iconFile(k)
	return f ? `<img class="ic ic-${f.cls} ic-${f.key}" src="${ICON_BASE}${f.file}.png" alt="${f.key}" title="${f.key}">` : null
}
/** Plain text (log lines) with [attack]-style symbols shown as icons. */
export function IconText({ text }: { text: string }) {
	const html = text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/\[(\w+)\]/g, (m, k) => iconHtml(k) ?? m)
	return <span dangerouslySetInnerHTML={{ __html: html }} />
}
export function RulesText({ text }: { text?: string }) {
	if (!text) return null
	const html = text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/&lt;(\/?)(b|i|em|strong)&gt;/g, '<$1$2>')
		.replace(/&lt;[^&]*&gt;/g, '')
		.replace(/\[(\w+)\]/g, (m, k) => iconHtml(k) ?? m)
		.replace(/\b(Action|Response|Forced|When Revealed|Travel|Shadow|Setup|Planning Action|Combat Action|Quest Action|Refresh Action):/g, '<b>$1:</b>')
		.replace(/\n/g, '<br/>')
	return <div className="rules" dangerouslySetInnerHTML={{ __html: html }} />
}
