import qrcode from 'qrcode-generator'
import { useMemo, useState } from 'react'

/** A QR code as one SVG path: always dark on white, with the 4-square quiet edge scanners need. */
export function QrCode({ text }: { text: string }) {
	const { n, d } = useMemo(() => {
		const q = qrcode(0, 'M')
		q.addData(text)
		q.make()
		const n = q.getModuleCount()
		let d = ''
		for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`
		return { n: n + 8, d }
	}, [text])
	return (
		<svg className="qr" viewBox={`0 0 ${n} ${n}`} role="img" aria-label="QR code to join the game" shapeRendering="crispEdges">
			<rect width={n} height={n} fill="#fff" />
			<path d={d} fill="#000" />
		</svg>
	)
}

/** The two ways to invite: scan the QR code, or send the link. Used in the lobby and the game's ☰ menu. */
export function InviteBox({ link, title }: { link: string; title?: string }) {
	const [copied, setCopied] = useState(false)
	const canShare = typeof navigator !== 'undefined' && !!navigator.share
	return (
		<div className="invite-box">
			<div>
				<h4>Friend next to you?</h4>
				<p className="sub">They point their phone's camera at this code.</p>
				<QrCode text={link} />
			</div>
			<div>
				<h4>Friend somewhere else?</h4>
				<p className="sub">Send them the invite link.</p>
				<div className="invite-link">{link}</div>
				<div className="btns">
					{canShare && (
						<button className="primary" onClick={() => navigator.share({ title: 'Play The Lord of the Rings LCG with me', text: title ? `Join my game: ${title}` : 'Join my game', url: link }).catch(() => {})}>
							📤 Send invite
						</button>
					)}
					<button className={canShare ? '' : 'primary'} onClick={() => navigator.clipboard?.writeText(link).then(() => setCopied(true), () => {})}>
						{copied ? '✓ Copied' : '📋 Copy the link'}
					</button>
				</div>
			</div>
		</div>
	)
}
