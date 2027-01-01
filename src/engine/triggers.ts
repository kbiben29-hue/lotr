// Reads "After an enemy engages you" / "At the end of the quest phase" into a trigger, and checks it against what
// just happened (an Ev). engine.ts calls `collect()` / `fire()` with every Ev; tools/todo.ts asks `triggersOf()`
// which wordings are understood.
import { card, type Side } from '../data/data'
import { isTrait } from './constants'
import { isCardName } from './constants'
import { filterOf, type Filter } from './dsl'
import type { Ability } from './text'

export type TimeOf = 'round' | 'resource' | 'planning' | 'quest' | 'staging' | 'travel' | 'encounter' | 'combat' | 'refresh'
export type Ev =
	| { k: 'time'; at: 'start' | 'end'; of: TimeOf }
	| { k: 'commit'; uid: number }
	| { k: 'commitDone'; player: number | null }
	/** An encounter card just revealed, while its effects can still be cancelled (Frodo). */
	| { k: 'justRevealed'; uid?: number; id: string; player: number }
	/** 'questDone': after the quest resolves, whoever won. */
	| { k: 'questOk' | 'questFail' | 'questDone' }
	/** A character that was committed when the quest resolved. */
	| { k: 'quested'; uid: number; ok: boolean }
	| { k: 'progress'; uid: number; quest: boolean; was?: number; now?: number }
	/** A riddle without a match / a burgle attempt that failed. */
	| { k: 'riddleFail' }
	| { k: 'burgleFail' }
	| { k: 'travel'; uid: number }
	/** An attachment (uid) has just been attached to `host`. */
	| { k: 'attached'; uid: number; host: number; /** The player who played it from hand. */ hand?: number }
	| { k: 'active'; uid: number }
	| { k: 'explored'; uid: number; active: boolean; vp?: number }
	| { k: 'stageDone'; uid: number }
	| { k: 'stageNew'; uid: number; n: number }
	| { k: 'timeTick' | 'timeUp'; uid: number }
	| { k: 'enter' | 'staged' | 'control'; uid: number }
	/** `to`: where it goes (not set when a card only turns over). */
	| { k: 'leaves'; uid: number; to?: string; effect?: boolean; had?: { id: string; owner: number }[] }
	/** `bare`: the traits of the character an attachment was played on, if it had none before. */
	| { k: 'played'; uid?: number; id: string; player: number; bare?: string[] }
	| { k: 'revealed'; uid?: number; id: string; player: number }
	/** A card with surge (printed or gained) is about to bring another. */
	| { k: 'surged'; player: number }
	/** `card`: by a player card's effect. */
	| { k: 'drawn'; player: number; card?: boolean; res?: boolean }
	/** `player`: whoever controlled the character. */
	/** `foeOf`: the player a destroyed enemy was engaged with. */
	| { k: 'destroyed'; uid: number; by: number[]; player?: number; foeOf?: number; /** The enemy whose attack it was defending. */ foe?: number }
	/** A character defended this attack and is still there afterwards. */
	| { k: 'stood'; uid: number; player: number; foe: number }
	| { k: 'damaged'; uid: number; by: number[]; undefended?: boolean; /** By an attack, not an effect. */ attack?: boolean; was?: number; now?: number; /** A location with as much damage as its quest points (City Wall). */ full?: boolean }
	| { k: 'healed' | 'ready' | 'exhaust'; uid: number; player?: number }
	/** A card effect has given this character resources. */
	| { k: 'gained'; uid: number }
	| { k: 'engaged'; uid: number; player: number; optional?: boolean }
	/** An attack by an enemy or a character: before it resolves, and after. */
	| { k: 'attacks'; uid: number; after: boolean; player: number; foe?: number; defenders?: number[] }
	| { k: 'attacker' | 'defender'; uid: number; foe: number }
	/** A character that attacked by itself, and the damage the enemy didn't need. */
	| { k: 'alone'; uid: number; excess: number; player: number }
	/** Attackers were declared against this enemy (once, however many). */
	| { k: 'attacked'; uid: number; player: number }
	/** A location sank: as many mire tokens as its Mire X. */
	| { k: 'mired'; uid: number }
	| { k: 'undefended'; uid: number; player: number }
	/** A character defended this attack and took no damage from it. */
	| { k: 'defended'; uid: number; player: number; foe: number }
	/** A Trap card (uid) has been attached to an enemy. */
	| { k: 'trapped'; uid: number }
	| { k: 'shadowDealt' | 'shadowNone'; uid: number; riddle?: boolean; burgle?: boolean }
	/** The shadow card just turned up has a Wizardry effect. */
	| { k: 'shadowWizard'; uid: number; id: string; player: number }
	/** A Hide test was made. */
	| { k: 'hide'; player: number; ok: boolean }
	/** A Fortitude test was made (Mount Doom). */
	| { k: 'fort'; player: number; ok: boolean }
	/** A [baggins] resource was spent or discarded (one event each). */
	| { k: 'baggins' }
	| { k: 'handDiscard'; player: number; ids: string[] }
	| { k: 'unquest'; uid: number }
	| { k: 'threatUp' | 'threatDown'; player: number; doomed?: boolean; event?: boolean; /** By how much, and whether an encounter card did it. */ n?: number; enc?: boolean }
	/** A "When Revealed" effect (or a shadow effect) was cancelled. */
	| { k: 'canceled'; id: string; shadow?: boolean; /** Who cancelled it. */ player?: number }
	| { k: 'victory'; uid: number }
	/** About to resolve: a "When Revealed" effect / a shadow effect (for cancels). */
	| { k: 'wr'; id: string; uid?: number; player: number }
	| { k: 'atkRaised'; uid: number; player: number; defender: number | null }
	| { k: 'shadowFx'; id: string; foe: number; player: number; defender: number | null }
export type EvKind = Ev['k']

/** Who a trigger is about. */
type Who = 'self' | 'attached' | 'active' | 'any' | Filter
type Player = 'you' | 'any' | 'first' | 'other'
export interface Trig {
	k: EvKind
	who?: Who
	/** Leaving play counts only if it goes to a discard pile. */
	discarded?: boolean
	effect?: boolean
	/** A location worth no victory points (A Watchful Peace). */
	noVp?: boolean
	/** Played by another player (Renewed Friendship). */
	other?: boolean
	by?: Who
	foe?: Who
	/** Valour of the North: the enemy has an attachment. */
	foeAtt?: boolean
	p?: Player
	/** Before the defender is chosen, though the card says "after" (Anchor Watch). */
	declared?: boolean
	at?: 'start' | 'end'
	of?: TimeOf
	after?: boolean
	active?: boolean
	optional?: boolean
	/** The attachment went onto this. */
	host?: Who
	/** Printed hit points of at least this. */
	hp?: number
	ok?: boolean
	undefended?: boolean
	attack?: boolean
	n?: number
	quest?: boolean
	/** Damage equal to its quest points. */
	full?: boolean
	doomed?: boolean
	/** Hobbit Pipe: only by an event card. */
	event?: boolean
	/** The destroyed enemy was engaged with another player. */
	away?: boolean
	/** Derufin: only an enemy that was engaged with someone. */
	engaged?: boolean
	/** The attachment's character had this trait and no other attachment. */
	bare?: string
	/** Only during this phase. */
	phase?: string
	/** "an enemy with an engagement cost higher than your threat". */
	above?: boolean
	/** "dealt a shadow card with a riddle / a burgle effect". */
	riddle?: boolean
	burgle?: boolean
	/** "an encounter card effect is canceled": shadow effects too. */
	anyFx?: boolean
	/** "raised by an encounter card effect". */
	enc?: boolean
	/** Cards drawn by a player card's effect. */
	card?: boolean
	/** Drawn at the beginning of the resource phase. */
	res?: boolean
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const PLAYER = "(you|the players?|a player|any player|each player|the first player|the engaged player|engaged player|another player|the player who controls ~|the player engaged with ~)"
const playerOf = (s: string): Player => (/^(you|the engaged player|engaged player|the player who|the player engaged)/.test(s) ? 'you' : /first/.test(s) ? 'first' : /another/.test(s) ? 'other' : 'any')

function whoOf(s0: string): Who | null {
	const s = s0.trim().replace(/^the (?=attached|active)/, '')
	if (/^(~|it|he|she|here|this card|this enemy|this location|this character|this hero|this ally|this stage|this quest|this quest card|this objective|this side quest)$/.test(s)) return 'self'
	if (/^attached (?:[\w-]+ )?(hero|character|ally|enemy|location|quest|objective|card)$/.test(s)) return 'attached'
	if (/^(active location|your active location)$/.test(s)) return 'active'
	if (/^(a|any|an encounter) card$/.test(s)) return 'any'
	if (!/^(a|an|any|another|each|your|1)\s/.test(s)) return isCardName(s) ? { type: 'card', name: s } : null
	const t = s.replace(/^(any|your)\s/, 'a ').replace(/^1\s/, 'a ')
	const multi = /^an? (enemy|location) or an? (enemy|location)$/.exec(t)
	if (multi) return null
	const f = filterOf(t.replace(/ (enemy|location|treachery|objective) card$/, ' $1'), { name: '', players: 1 })
	return f
}
type Make = (m: RegExpExecArray) => (Trig | null)[] | null
const W = (s: string) => whoOf(s) as Who
/** [wording, triggers]: every subject must be readable, or the whole wording counts as not understood. */
const T: [RegExp, Make][] = [
	[/^(?:at )?the (beginning|start|end) of (?:(?:the|each|every|any) )?(round|resource phase|planning phase|quest phase|staging step|travel phase|encounter phase|combat phase|refresh phase)(?: \((?:before|after)[^)]*\))?$/, (m) => [{ k: 'time', at: m[1] === 'end' ? 'end' : 'start', of: m[2].split(' ')[0] as TimeOf }]],
	// questing
	[/^(.+?) (?:exhausts to )?commits? to (?:a|the) quest(?: here)?$/, (m) => [{ k: 'commit', who: W(m[1]) }]],
	[/^(?:the )?(?:characters (?:are|have been) committed to (?:the )?quest|committing characters to (?:the|a) quest(?: here)?|the players (?:have )?commit(?:ted)? characters to the quest)$/, () => [{ k: 'commitDone', p: 'first' }]],
	[/^(you|a player|the first player) commits? (?:any number of )?characters to (?:the|a) quest$/, (m) => [{ k: 'commitDone', p: playerOf(m[1]) }]],
	[/^(?:(?:(?:the )?players|you) quest|questing) (un)?successfully(?: here| at this stage| this phase)?$/, (m) => [{ k: m[1] ? 'questFail' : 'questOk' }]],
	[/^resolving the quest$/, () => [{ k: 'questDone' }]],
	[/^(.+?) quests (un)?successfully$/, (m) => [{ k: 'quested', who: W(m[1]), ok: !m[2] }]],
	[/^resolving a quest to which (.+?) was committed$/, (m) => [{ k: 'quested', who: W(m[1]) }]],
	[/^placing (?:any (?:number|amount) of |1 or more )?progress(?: tokens?)?(?: on)? (.+?)(?: (?:from|as the result of) questing successfully)?$/, (m) => [{ k: 'progress', who: W(m[1]), quest: /questing/.test(m[0]) || undefined }]],
	// Shagrat
	[/^progress is placed on the (?:current )?quest$/, () => [{ k: 'progress', who: { type: 'quest' } }]],
	[/^(?:any (?:number|amount) of |at least 1 |1 or more )?progress(?: tokens?)? (?:is|are) placed on (.+)$/, (m) => [{ k: 'progress', who: W(m[1]) }]],
	[/^(?:the (\d+)(?:st|nd|rd|th) progress(?: token)? is placed on (.+)|placing the (\d+)(?:st|nd|rd|th) progress(?: token)?(?: on)? (.+))$/, (m) => [{ k: 'progress', who: W(m[2] ?? m[4]), n: Number(m[1] ?? m[3]) }]],
	[/^the (\d+)(?:st|nd|rd|th) progress(?: token)? is placed here$/, (m) => [{ k: 'progress', who: 'self', n: Number(m[1]) }]],
	[/^the first player answers a riddle and fails to find at least 1 match$/, () => [{ k: 'riddleFail' }]],
	[/^(?:the first player makes an unsuccessful burgle attempt|a player fails a burgle attempt)$/, () => [{ k: 'burgleFail' }]],
	// locations
	[/^~ has damage equal to its quest points$/, () => [{ k: 'damaged', who: 'self', full: true }]],
	[/^(?:the players explore |exploring )(.+?)( as the active location)?$/, (m) => [{ k: 'explored', who: W(m[1]), active: !!m[2] || undefined }]],
	[/^(.+?) (?:is|are) explored( as the active location)?$/, (m) => [{ k: 'explored', who: W(m[1]), active: !!m[2] || undefined }]],
	[/^a location worth no victory points leaves play as an explored location$/, () => [{ k: 'explored', who: W('a location'), noVp: true }]],
	[/^a shadow card increases an enemy's \[attack\](?: by any amount)?$/, () => [{ k: 'atkRaised' }]],
	[/^another player plays an attachment on (a hero you control)$/, (m) => [{ k: 'attached', who: W('an attachment'), host: W(m[1]), other: true }]],
	[/^(.+?) leaves play as an explored location$/, (m) => [{ k: 'explored', who: W(m[1]) }]],
	[/^(?:(?:you|the players?|a player|any player) travels? (?:to )?|travell?ing to )(.+)$/, (m) => [{ k: 'travel', who: W(m[1]) }]],
	[/^(.+?) becomes (?:the|your) active location$/, (m) => [{ k: 'active', who: W(m[1]) }]],
	[/^placing progress (?:from|as the result of) questing successfully$/, () => [{ k: 'progress', quest: true }]],
	// quest stages and time
	// Sword of Númenor
	[/^(.+?) participates in an attack that destroys an enemy with (\d+) or more printed hit points$/, (m) => [{ k: 'destroyed', by: W(m[1]), who: W('an enemy'), hp: Number(m[2]) }]],
	// Staff of Lebethron
	[/^(.+?) exhausts to defend an attack from an enemy with engagement cost higher than your threat$/, (m) => [{ k: 'defender', who: W(m[1]), above: true }]],
	// Last Stand, Valour of the North
	[/^(.+?) is destroyed while defending against an enemy attack$/, (m) => [{ k: 'destroyed', who: W(m[1]), foe: W('an enemy') }]],
	[/^(.+?) is declared as an attacker or defender against an enemy with an attachment$/, (m) => [{ k: 'attacker', who: W(m[1]), foeAtt: true }, { k: 'defender', who: W(m[1]), foeAtt: true }]],
	// (on an enemy: destroyed)
	[/^~ is defeated$/, () => [{ k: 'stageDone', who: 'self' }, { k: 'destroyed', who: 'self' }]],
	[/^(.+?) is discarded by the mire keyword$/, (m) => [{ k: 'mired', who: W(m[1]) }]],
	[new RegExp(`^${PLAYER} declares? any number of attackers against (.+)$`), (m) => [{ k: 'attacked', p: playerOf(m[1]), who: W(m[2]) }]],
	// The Long Defeat, The Road Goes Ever On
	[/^attached quest(?: card| stage)? is (?:defeated|completed)$/, () => [{ k: 'stageDone', who: 'attached' }]],
	[/^(~|this stage|this quest|this quest card|this side quest) is (?:defeated|completed)$|^(?:the players defeat|you defeat|defeating) (this stage|this quest)$/, () => [{ k: 'stageDone', who: 'self' }]],
	[/^(?:quest )?stage (\d+)[ab]? is revealed$|^(?:the )?players advance to (?:quest )?stage (\d+)[ab]?$/, (m) => [{ k: 'stageNew', n: Number(m[1] ?? m[2]) }]],
	[/^(?:this stage is revealed|(~|this quest|this stage) (?:becomes|is chosen as) the current quest)$/, () => [{ k: 'stageNew', who: 'self' }]],
	[/^the players advance to a (?:new )?quest stage$/, () => [{ k: 'stageNew' }]],
	[/^the last time (?:counter|token) is removed from (.+)$/, (m) => [{ k: 'timeUp', who: W(m[1]) }]],
	[/^(?:any number of time counters are|a time counter is) removed from the current quest$/, () => [{ k: 'timeTick', quest: true }]],
	[/^(?:any number of time counters are|a time counter is) removed from (.+)$/, (m) => [{ k: 'timeTick', who: W(m[1]) }]],
	// combat
	[/^you attack and (?:destroy|defeat) (.+)$/, (m) => [{ k: 'destroyed', by: W('a character you control'), who: W(m[1]) }]],
	[/^(.+?) attacks and (?:destroys|defeats) an enemy engaged with another player$/, (m) => [{ k: 'destroyed', by: W(m[1]), who: W('an enemy'), away: true }]],
	[/^(.+?) attacks? (?:and|or) (?:destroys?|defeats?) (.+)$/, (m) => [{ k: 'destroyed', by: W(m[1]), who: W(m[2]) }]],
	[/^(.+?) participates in an attack which destroys an enemy engaged with a player$/, (m) => [{ k: 'destroyed', by: W(m[1]), who: W('an enemy'), engaged: true }]],
	[/^(.+?) participates in an attack that (?:destroys|defeats) (.+)$/, (m) => [{ k: 'destroyed', by: W(m[1]), who: W(m[2]) }]],
	[/^(.+?) destroys (.+)$/, (m) => (/^(you|a player)$/.test(m[1]) ? [{ k: 'destroyed', who: W(m[2]) }] : [{ k: 'destroyed', by: W(m[1]), who: W(m[2]) }])],
	[/^(?:defeating|destroying|you destroy|you defeat) (.+)$/, (m) => [{ k: 'destroyed', who: W(m[1]) }]],
	[/^(.+?) (?:is|are) (?:destroyed|defeated)$/, (m) => [{ k: 'destroyed', who: W(m[1]) }]],
	[/^(.+?) (?:attacks and )?(?:damages|deals (?:any amount of )?damage to) (.+)$/, (m) => [{ k: 'damaged', by: W(m[1]), who: W(m[2]) }]],
	[/^an attack damages (.+?)(?: but does not destroy it)?$/, (m) => [{ k: 'damaged', who: W(m[1]) }]],
	[/^an undefended attack damages (.+)$/, (m) => [{ k: 'damaged', who: W(m[1]), undefended: true }]],
	[/^(.+?) (?:takes|suffers|is dealt) (?:any (?:amount|number) of |1 or more )?damage( from an undefended attack)?(?: as (?:the|a) result of an attack)?$/, (m) => [{ k: 'damaged', who: W(m[1]), undefended: !!m[2] || undefined }]],
	[/^(.+?) is (?:damaged|assigned any amount of damage)$/, (m) => [{ k: 'damaged', who: W(m[1]) }]],
	[/^(?:any amount of )?damage is placed on (.+)$/, (m) => [{ k: 'damaged', who: W(m[1]) }]],
	[/^placing the (\d+)(?:st|nd|rd|th) damage(?: token)? here$/, (m) => [{ k: 'damaged', who: 'self', n: Number(m[1]) }]],
	[/^(.+?) gains (?:any number of )?resources from a card effect$/, (m) => [{ k: 'gained', who: W(m[1]) }]],
	[/^(.+?) is healed(?: by .+)?$/, (m) => [{ k: 'healed', who: W(m[1]) }]],
	[/^(.+?) (?:attacks|makes an attack)(?: (?:against )?(?:you|a player))?$/, (m) => [{ k: 'attacks', who: W(m[1]) }]],
	[/^a dwarf deals x damage to an enemy during combat$/, () => [{ k: 'damaged', by: W('a Dwarf character'), who: W('an enemy'), attack: true }]],
	[/^(attached (?:character|hero)) attacks an enemy$/, (m) => [{ k: 'attacker', who: W(m[1]) }]],
	[/^(attached enemy) resolves (?:its|an) attack$/, (m) => [{ k: 'attacks', who: W(m[1]) }]],
	[/^another character would be assigned any amount of damage$/, () => [{ k: 'damaged', who: W('a character') }]],
	[/^a shadow effect is triggered during combat$/, () => [{ k: 'shadowFx' }]],
	[/^(an enemy) is declared as an attacker against you$/, (m) => [{ k: 'attacks', who: W(m[1]), p: 'you', declared: true }]],
	[/^(.+?) is (?:declared an as|declared as an|declared an) attacker(?: against (.+))?$/, (m) => [{ k: 'attacker', who: W(m[1]), ...(m[2] ? { foe: W(m[2]) } : {}) }]],
	[/^(.+?) attacks alone$/, (m) => [{ k: 'alone', who: W(m[1]) }]],
	[/^(.+?) declares an attack$/, (m) => [{ k: 'attacker', who: W(m[1]) }]],
	[/^(.+?) is declared as a defender(?: against (.+))?$/, (m) => [{ k: 'defender', who: W(m[1]), ...(m[2] ? { foe: W(m[2]) } : {}) }]],
	[/^(.+?) is declared as an attacker or(?: a)? defender(?: against (.+))?$/, (m) => [{ k: 'attacker', who: W(m[1]), ...(m[2] ? { foe: W(m[2]) } : {}) }, { k: 'defender', who: W(m[1]), ...(m[2] ? { foe: W(m[2]) } : {}) }]],
	// Terrible to Behold, Taste it Again!
	[/^you declare (.+?) as a defender against an attack made by an engaged enemy$/, (m) => [{ k: 'defender', who: W(`${m[1]} you control`) }]],
	[/^(.+?) defends an attack made by an enemy with (?:an )?engagement cost higher than your threat$/, (m) => [{ k: 'stood', who: W(m[1]), above: true }]],
	// Winged Guardian, Vassal of the Windlord
	[/^an attack in which (.+?) defends resolves$/, (m) => [{ k: 'stood', who: W(m[1]) }]],
	[/^an attack in which (.+?) attacked resolves$/, (m) => [{ k: 'attacks', who: W(m[1]) }]],
	[/^you declare (.+?) as a defender$/, (m) => [{ k: 'defender', who: W(m[1]) }]],
	[/^(.+?) attacks or defends$/, (m) => [{ k: 'attacks', who: W(m[1]) }, { k: 'defender', who: W(m[1]) }]],
	[/^(.+?) defends (?:an|against an) attack and takes no damage(?: while defending that attack)?$/, (m) => [{ k: 'defended', who: W(m[1]) }]],
	[/^a trap (?:card )?you control is attached to an enemy$/, () => [{ k: 'trapped', who: { type: 'attachment', trait: 'Trap', ctl: 'you' } }]],
	[/^(.+?) defends$/, (m) => [{ k: 'defender', who: W(m[1]) }]],
	[/^(.+?) (?:defends|exhausts to defend) (?:against )?an (?:enemy )?attack$/, (m) => [{ k: 'defender', who: W(m[1]) }]],
	[/^(.+?) defends against (.+)$/, (m) => [{ k: 'defender', who: W(m[1]), foe: W(m[2]) }]],
	[/^(.+?) is attacked$/, (m) => [{ k: 'attacker', foe: W(m[1]) }]],
	[/^the player who controls ~ lets an attack go undefended$/, () => [{ k: 'undefended', p: 'you' }]],
	[/^(.+?) is dealt (?:a|any) shadow cards?( with no (?:shadow )?effect)?$/, (m) => [{ k: m[2] ? 'shadowNone' : 'shadowDealt', who: W(m[1]) }]],
	[/^(.+?) is dealt a shadow card with a riddle$/, (m) => [{ k: 'shadowDealt', who: W(m[1]), riddle: true }]],
	[/^(.+?) is dealt a shadow card with a burgle effect$/, (m) => [{ k: 'shadowDealt', who: W(m[1]), burgle: true }]],
	[/^(.+?) is dealt a shadow card with (?:the wizardry keyword|a wizardry effect)$/, (m) => [{ k: 'shadowWizard', who: W(m[1]) }]],
	[/^any amount of damage is healed from (.+)$/, (m) => [{ k: 'healed', who: W(m[1]) }]],
	[/^drawing cards at the beginning of the resource phase$/, () => [{ k: 'drawn', p: 'you', res: true }]],
	[new RegExp(`^${PLAYER} draws? any number of cards from a player card effect$`), (m) => [{ k: 'drawn', p: playerOf(m[1]), card: true }]],
	[/^each time an? \[baggins\] resource is spent or discarded$/, () => [{ k: 'baggins' }]],
	[/^(a player|you|engaged player|the engaged player|the first player) (fails a|makes a successful|passes a) hide test$/, (m) => [{ k: 'hide', p: playerOf(m[1]), ok: !/fails/.test(m[2]) }]],
	// Dwarven Shield
	[/^(.+?) takes damage from an enemy attack$/, (m) => [{ k: 'damaged', who: W(m[1]), by: W('an enemy'), attack: true }]],
	// Dúnedain Remedy: played onto them, or moved there
	[/^~ is attached to an? (?:hero|character|ally)$/, () => [{ k: 'attached', who: 'self' }]],
	// Rune-master
	[/^(an? \w+ attachment) is attached to (an? (?:hero|character|ally))$/, (m) => [{ k: 'attached', who: W(m[1]), host: W(m[2]) }]],
	// Lord of Morthond
	[/^you play a \[(\w+)\], \[(\w+)\], or \[(\w+)\] ally$/, (m) => m.slice(1, 4).map((x) => ({ k: 'played', p: 'you', who: { type: 'ally', sphere: x[0].toUpperCase() + x.slice(1) } }))],
	[/^(.+?) takes damage from an attack made by (.+)$/, (m) => [{ k: 'damaged', who: W(m[1]), by: W(m[2]) }]],
	// engagement
	[/^you engage (.+?) with an? (?:engagement cost higher|higher engagement cost) than your threat$/, (m) => [{ k: 'engaged', p: 'you', who: W(m[1]), above: true }]],
	[new RegExp(`^${PLAYER} (optionally )?engaged? (.+)$`), (m) => [{ k: 'engaged', p: playerOf(m[1]), who: W(m[3]), optional: !!m[2] || undefined }]],
	[new RegExp(`^${PLAYER} (optionally )?engages? (.+)$`), (m) => [{ k: 'engaged', p: playerOf(m[1]), who: W(m[3]), optional: !!m[2] || undefined }]],
	[/^(.+?) (?:optionally )?engages (you|a player|any player|the first player|another player)(?: from the staging area)?$/, (m) => [{ k: 'engaged', who: W(m[1]), p: playerOf(m[2]) }]],
	[/^engaging (.+)$/, (m) => [{ k: 'engaged', who: W(m[1]) }]],
	[/^(.+?) is (optionally )?engaged$/, (m) => [{ k: 'engaged', who: W(m[1]), optional: !!m[2] || undefined }]],
	// coming and going
	[/^you play a card with the doomed keyword$/, () => [{ k: 'played', p: 'you', who: 'any', doomed: true }]],
	[/^you play an attachment on an? (\w+) character without an attachment$/, (m) => [{ k: 'played', p: 'you', who: 'any', bare: m[1] }]],
	[new RegExp(`^${PLAYER} plays? (.+?)(?: from (?:you|your|his|their|the) hand)?(?: during the planning phase)?$`), (m) => [{ k: 'played', p: playerOf(m[1]), who: W(m[2]) }]],
	[/^(.+?) is played$/, (m) => [{ k: 'played', who: W(m[1]) }]],
	[/^(.+?) changes control$/, (m) => [{ k: 'control', who: W(m[1]) }]],
	[/^(.+?) enters or leaves play$/, (m) => [{ k: 'enter', who: W(m[1]) }, { k: 'leaves', who: W(m[1]) }]],
	[/^(.+?) enters (?:play|your play area)(?: under your control)?$/, (m) => [{ k: 'enter', who: W(m[1]) }]],
	[/^(.+?) (?:enters|is added to|is revealed and added to) the staging area$/, (m) => [{ k: 'staged', who: W(m[1]) }]],
	[/^(.+?) leaves play$/, (m) => [{ k: 'leaves', who: W(m[1]) }]],
	[/^(.+?) is discarded from play by a card effect$/, (m) => [{ k: 'leaves', who: W(m[1]), discarded: true, effect: true }]],
	[/^(.+?) is discarded from play$/, (m) => [{ k: 'leaves', who: W(m[1]), discarded: true }]],
	[/^an encounter card with surge is revealed$/, () => [{ k: 'surged' }]],
	[/^(.+?) is revealed(?: from (?:the top of )?the encounter deck)?$/, (m) => [{ k: 'revealed', who: W(m[1]) }]],
	[new RegExp(`^${PLAYER} draws? (?:any number of cards|1 or more cards|a card|cards?)$`), (m) => [{ k: 'drawn', p: playerOf(m[1]) }]],
	[/^(.+?) is added to the victory display$/, (m) => [{ k: 'victory', who: W(m[1]) }]],
	[/^(.+?) (?:readies|is readied)$/, (m) => [{ k: 'ready', who: W(m[1]) }]],
	[/^(.+?) (?:exhausts|is exhausted)$/, (m) => [{ k: 'exhaust', who: W(m[1]) }]],
	[/^(a player|you|the first player) (fails|passes|fail|pass) a fortitude test$/, (m) => [{ k: 'fort', p: playerOf(m[1]), ok: /^pass/.test(m[2]) }]],
	// The Mouth of Sauron
	[/^a player cancels a 'when revealed' effect$/, () => [{ k: 'canceled', who: 'any' }]],
	[/^an encounter card effect is cancel+ed$/, () => [{ k: 'canceled', anyFx: true }]],
	[/^(?:the |a )?'when revealed' effects?(?: of (a|an) (treachery|enemy|location))? is cancel+ed$/, (m) => [{ k: 'canceled', who: m[2] ? ({ type: m[2] } as Filter) : 'any' }]],
	[new RegExp(`^${PLAYER} raises? (?:your|his|their) threat from the doomed keyword$`), (m) => [{ k: 'threatUp', p: playerOf(m[1]), doomed: true }]],
	[new RegExp(`^${PLAYER} raises? (?:your|his|their) threat(?: by any amount)?$`), (m) => [{ k: 'threatUp', p: playerOf(m[1]) }]],
	[/^your threat is raised by an encounter card effect$/, () => [{ k: 'threatUp', p: 'you', enc: true }]],
	[/^1 or more cards are discarded from your hand$/, () => [{ k: 'handDiscard', p: 'you' }]],
	[/^a card effect adds any number of resources to the resource pool of a hero you control$/, () => [{ k: 'gained', who: W('a hero you control') }]],
	[/^a card is discarded from your hand$/, () => [{ k: 'handDiscard', p: 'you' }]],
	[/^(.+?) is removed from the quest$/, (m) => [{ k: 'unquest', who: W(m[1]) }]],
	[/^your threat is reduced by an event card effect$/, () => [{ k: 'threatDown', p: 'you', event: true }]],
	[new RegExp(`^${PLAYER} (?:reduces?|lowers?) (?:your|his|their) threat$`), (m) => [{ k: 'threatDown', p: playerOf(m[1]) }]],
]

const bare = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’`]/g, "'")
const memo = new WeakMap<object, Trig[] | null>()
/** The moments an ability waits for (null = the wording isn't understood). `name` = the card's own name. */
export function triggersOf(a: Pick<Ability, 'timing' | 'body' | 'kind'>, name: string): Trig[] | null {
	const hit = memo.get(a)
	if (hit !== undefined) return hit
	const out = read(a, name)
	memo.set(a, out)
	return out
}
function read(a: Pick<Ability, 'timing' | 'body' | 'kind'>, name: string): Trig[] | null {
	if (!a.timing) {
		const b = a.body
		if (a.kind === 'response' && /^cancel (?:the )?"?'?when revealed'?"? effects? of (?:a|an|that|the) (?:encounter |treachery )?card/i.test(b)) return [{ k: 'wr', who: /treachery/i.test(b.slice(0, 70)) ? { type: 'treachery' } : 'any' }]
		if (a.kind === 'response' && /^cancel the .when revealed. effects? of an enemy just revealed/i.test(b)) return [{ k: 'wr', who: { type: 'enemy' } }]
		if (a.kind === 'response' && /^cancel the effect of an encounter card just revealed/i.test(b)) return [{ k: 'justRevealed' }]
		if (a.kind === 'response' && /^cancel (?:a|the) shadow effect/i.test(b)) return [{ k: 'shadowFx' }]
		if (a.kind === 'response' && /^cancel (?:up to )?\d+ (?:point of )?damage just dealt to a character/i.test(b)) return [{ k: 'damaged', who: W('a character') }]
		if (a.kind === 'response' && /^cancel up to 2 damage just dealt to a hero you control/i.test(b)) return [{ k: 'damaged', who: W('a hero you control') }]
		if (a.kind === 'response' && /^cancel X damage just dealt to a hero/i.test(b)) return [{ k: 'damaged', who: W('a hero') }]
		if (a.kind === 'response' && /^cancel up to 2 points of damage just dealt to a Gondor character/i.test(b)) return [{ k: 'damaged', who: W('a Gondor character') }]
		if (a.kind === 'response' && /^cancel X damage just dealt to attached hero/i.test(b)) return [{ k: 'damaged', who: W('attached hero') }]
		if (a.kind === 'response' && /^(?:prevent|cancel) 1 point of damage just dealt to attached character/i.test(b)) return [{ k: 'damaged', who: W('attached character') }]
		return null
	}
	const first = bare(name).split(/[ ,]/)[0]
	let t = a.timing.toLowerCase().replace(/\s+/g, ' ').replace(/ +$/, '').replace(/\battach hero\b/, 'attached hero')
	const nm = bare(name)
	t = bare(t).split(nm).join('~')
	// "After Aragorn commits…" on "Aragorn, son of…", "After Beorn…"
	if (!t.includes('~') && first.length > 3 && !isTrait(first) && !/^(the|this|after|when|captain|guard|old|great|black|dark|lord|orc|goblin|wild|king)$/i.test(first)) t = t.replace(new RegExp(`\\b${esc(first.toLowerCase())}\\b`, 'g'), '~')
	const when = /^when\b/.test(t)
	t = t.replace(/^(after|when)\s+/, '').replace(/^the ~/, '~').replace(/\bthe ~/g, '~')
	// "… during the quest phase"
	let phase: string | undefined
	const ph = / during the (resource|planning|quest|staging|travel|encounter|combat|refresh) (?:phase|step)$/.exec(t)
	if (ph) {
		phase = ph[1]
		t = t.slice(0, ph.index)
	}
	for (const [re, make] of T) {
		const m = re.exec(t)
		if (!m) continue
		const out = make(m)
		if (!out || out.some((x) => !x || x.who === null || x.by === null || x.foe === null)) continue
		return (out as Trig[]).map((x) => ({ ...x, ...(x.k === 'defender' && /^declare him as an attacker against that enemy/i.test(a.body) ? { k: 'stood' as const } : {}), ...(x.k === 'attacks' ? { after: !when && !x.declared } : {}), ...(phase ? { phase } : {}) }))
	}
	return null
}

/** What the matcher needs to know about the table (given by engine.ts). */
export interface Look {
	matches: (uid: number, f: Filter, you: number) => boolean
	attachedTo: (uid: number) => number | null
	active: () => number[]
	quest: () => number | null
	first: () => number
	phase: () => string
	/** Engagement cost of an enemy, threat of a player. */
	eng: (uid: number) => number
	/** Printed hit points. */
	hp: (uid: number) => number
	threat: (p: number) => number
	/** The card (uid) is still in play. */
	has: (uid: number) => boolean
	/** How many attachments are on it. */
	atts: (uid: number) => number
}
const typeFits = (c: Side, f: Filter) => {
	if (f.trait && !f.trait.split('|').some((x) => (c.traits ?? '').split('.').some((y) => y.trim() === x))) return false
	if (f.unique && !c.unique) return false
	const t = c.type
	switch (f.type) {
		case 'ally':
			return /Ally/.test(t)
		case 'hero':
			return /Hero/.test(t)
		case 'character':
			return /Ally|Hero/.test(t)
		case 'enemy':
			return /Enemy/.test(t)
		case 'location':
			return t === 'Location'
		case 'attachment':
			return t === 'Attachment'
		case 'treachery':
			return t === 'Treachery'
		case 'objective':
			return /Objective/.test(t)
		case 'event':
			return t === 'Event'
		default:
			return true
	}
}
export function trigMatches(x: Trig, ev: Ev, self: number | null, you: number, L: Look): boolean {
	if (x.k !== ev.k) return false
	if (x.phase && L.phase() !== x.phase && !(x.phase === 'quest' && L.phase() === 'staging')) return false
	const is = (w: Who | undefined, uid: number | undefined, id?: string): boolean => {
		if (w === undefined || w === 'any') return true
		if (w === 'self') return uid != null && uid === self
		if (w === 'attached') return uid != null && self != null && L.attachedTo(self) === uid
		if (w === 'active') return uid != null && L.active().includes(uid)
		if (uid != null && L.has(uid)) return L.matches(uid, w, you) && !(w.other && uid === self)
		// not on the table (a treachery, an event): only what's printed, nobody's "you control"
		return id != null && !w.zone && typeFits(card(id), w)
	}
	const uid = 'uid' in ev ? ev.uid : undefined
	const id = 'id' in ev ? ev.id : undefined
	if (!is(x.who, uid, id)) return false
	if (x.by !== undefined && !('by' in ev && ev.by.some((b) => is(x.by, b)))) return false
	if (x.host !== undefined && !('host' in ev && is(x.host, ev.host))) return false
	if (x.foe !== undefined && !('foe' in ev && is(x.foe, ev.foe))) return false
	if (x.foeAtt && !('foe' in ev && ev.foe != null && L.atts(ev.foe) > 0)) return false
	if (x.p && x.p !== 'any') {
		const p = 'player' in ev ? ev.player : null
		if (x.p === 'first') {
			if (p != null && p !== L.first()) return false
		} else if (x.p === 'you' ? p !== you : p === you) return false
	}
	switch (ev.k) {
		case 'leaves':
			return (!x.discarded || ev.to === 'discard') && (!x.effect || !!ev.effect)
		case 'time':
			return x.at === ev.at && x.of === ev.of
		case 'explored':
			return (!x.active || ev.active) && (!x.noVp || !ev.vp)
		case 'attached':
			return !x.other || (ev.hand !== undefined && ev.hand !== you)
		case 'quested':
			return x.ok === undefined || x.ok === ev.ok
		case 'progress':
			return (!x.quest || ev.quest) && (x.n === undefined || ((ev.was ?? 0) < x.n && (ev.now ?? 0) >= x.n))
		case 'stageNew':
			return x.n === undefined || x.n === ev.n
		case 'timeTick':
			return !x.quest || ev.uid === L.quest()
		case 'damaged':
			return (!x.undefended || !!ev.undefended) && (!x.attack || !!ev.attack) && (!x.full || !!ev.full) && (x.n === undefined || ((ev.was ?? 0) < x.n && (ev.now ?? 0) >= x.n))
		case 'fort':
		case 'hide':
			return x.ok === undefined || x.ok === ev.ok
		case 'shadowDealt':
			return (!x.riddle || !!ev.riddle) && (!x.burgle || !!ev.burgle)
		case 'engaged':
			return (!x.optional || !!ev.optional) && (!x.above || L.eng(ev.uid) > L.threat(you))
		case 'stood':
		case 'defender':
			return !x.above || L.eng(ev.foe) > L.threat(you)
		case 'drawn':
			return (!x.card || !!ev.card) && (!x.res || !!ev.res)
		case 'played':
			return (!x.doomed || /\bDoomed \d/i.test(`${card(ev.id).kw ?? ''} ${card(ev.id).text ?? ''}`)) && (!x.bare || !!ev.bare?.some((t) => t.toLowerCase() === x.bare!.toLowerCase()))
		case 'destroyed':
			if (x.hp && L.hp(ev.uid) < x.hp) return false
			return (!x.engaged || ev.foeOf !== undefined) && (!x.away || (ev.foeOf !== undefined && ev.foeOf !== you))
		case 'threatDown':
			return !x.event || !!ev.event
		case 'threatUp':
			return (!x.doomed || !!ev.doomed) && (!x.enc || !!ev.enc)
		case 'canceled':
			return !!x.anyFx || !ev.shadow
		case 'attacks':
			return x.after === ev.after
		default:
			return true
	}
}
