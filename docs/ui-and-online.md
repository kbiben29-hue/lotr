# UI and online play

- `src/ui/` — `Board.tsx` (table: quest row with encounter deck / quest / active location / staging area /
  victory display, player mats with engaged enemies, heroes, allies; fanned hand with drag to play; prompts in
  `.tray`, collapsible; card tools in the viewer; tapping your character opens its bubble with Quest / Attack /
  Defend (or Take the damage) then its abilities — `bubbleActions()`, each greyed with the reason when it can't be done now; these only
  pick — the commit / attack / defend / undefended prompts in the tray also show the choices as cards (`row()` in `PromptPanel`), and
  nothing happens until Confirm), `Screens.tsx` (home, box → quest → mode, players and decks,
  RingsDB import / browse / file upload, play style), `Online.tsx` (“Play with a friend” screen, lobby, join screen), `Invite.tsx` (QR code and invite link,
  in the lobby and the ☰ menu),
  `Card.tsx`, `motion.ts`, `look.ts`, `styles.css`. `src/store.ts`: saved games (with `style`, `online`) and decks.
- `src/ui/swipe.ts` — swipe right, or the phone's own back swipe, closes the top window. It works on any `.drawer` / `.peek`
  whose backdrop closes it on click; a new full-size window should be one of those.
- `src/net/` — online play like Afterlife: `transport.ts` (PeerJS from a CDN; `?net=local` = BroadcastChannel
  between tabs for testing), `online.ts` (messages; host is the referee and sends the whole Game after every
  move; `intentPlayer()` decides whose move an intent is; card tools are for anyone). Host = seat 0, guest = seat 1.
  `data.ts` `parseDeckFile()` reads .o8d / text / JSON deck files.
  PeerJS can fire a connection's `open` twice: `hostGame` reports each connection once (else the host hangs up on the
  friend). The guest reconnects by itself (up to 4 times) if the host doesn't answer its hello within 4 s.
