// Swipe right (“back”) to close the window on top: every `.drawer` and `.peek` closes when its backdrop is tapped,
// so a swipe taps it for you. Each open window also has a browser history entry, so the iPhone's own swipe from the
// left edge closes the window instead of leaving the game.

const layers = () => [...document.querySelectorAll<HTMLElement>('.drawer'), ...document.querySelectorAll<HTMLElement>('.peek')]
const top = () => layers().at(-1)

function watchSwipes() {
	let s: { layer: HTMLElement; box: HTMLElement; x: number; y: number; t: number; dx: number; on: boolean } | null = null
	const settle = () => {
		if (s?.on) {
			s.box.style.transition = 'transform 0.18s'
			s.box.style.transform = ''
		}
		s = null
	}
	/** Something under the finger that can itself still scroll that way, or needs the drag. */
	const taken = (el: Element, stop: Element) => {
		if (el.closest('input, textarea, select')) return true
		for (let e: Element | null = el; e && e !== stop; e = e.parentElement) if (e.scrollLeft > 0) return true
		return false
	}
	document.addEventListener('touchstart', (e) => {
		settle()
		const layer = top()
		const from = e.target as Element
		if (!layer || e.touches.length !== 1 || !layer.contains(from) || taken(from, layer)) return
		const p = e.touches[0]
		s = { layer, box: (layer.firstElementChild as HTMLElement) ?? layer, x: p.clientX, y: p.clientY, t: e.timeStamp, dx: 0, on: false }
	}, { passive: true })
	document.addEventListener('touchmove', (e) => {
		if (!s) return
		if (e.touches.length !== 1 || top() !== s.layer) return settle()
		const p = e.touches[0]
		const dx = p.clientX - s.x
		const dy = p.clientY - s.y
		if (!s.on) {
			if (Math.hypot(dx, dy) < 10) return
			// a scroll, or a swipe the other way
			if (dx < Math.abs(dy) * 1.5 || !e.cancelable) return void (s = null)
			s.on = true
			s.box.style.transition = 'none'
		}
		if (e.cancelable) e.preventDefault()
		s.dx = dx
		s.box.style.transform = `translateX(${Math.max(0, dx)}px)`
	}, { passive: false })
	document.addEventListener('touchend', (e) => {
		if (!s) return
		const { layer, dx, on, t } = s
		if (on && layer === top() && (dx > 90 || (dx > 40 && dx / (e.timeStamp - t) > 0.5))) {
			s = null
			layer.click()
		} else settle()
	})
	document.addEventListener('touchcancel', settle)
}

function watchBack() {
	const depthOf = (st: unknown) => (st as { windows?: number } | null)?.windows ?? 0
	let depth = 0
	/** We asked the browser to go back ourselves: wait for it before touching the history again. */
	let going = false
	const sync = () => {
		if (going) return
		const n = layers().length
		while (depth < n) history.pushState({ windows: ++depth }, '')
		if (depth > n) {
			going = true
			history.go(n - depth)
		}
	}
	history.replaceState({ windows: 0 }, '')
	window.addEventListener('popstate', (e) => {
		depth = depthOf(e.state)
		if (going) going = false
		else for (const l of layers().slice(depth).reverse()) l.click()
		window.setTimeout(sync, 0)
	})
	new MutationObserver(sync).observe(document.body, { childList: true, subtree: true })
}

export function installSwipeBack() {
	watchSwipes()
	watchBack()
}
