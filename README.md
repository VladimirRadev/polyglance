# PolyGlance

**Polymarket at a glance on Even Realities G2 smart glasses.** Live odds for the markets you follow, an alert card
when one of them moves, and one-tap **paper** trades confirmed on the glasses. An optional Telegram bot adds markets
from a chat and sends trade ideas to the glasses for a tap.

Heads Up hackathon (Even Realities × TVM Ventures × Daos Hub), **track 02 Crypto & DeFi (Polymarket)**. The Telegram
bot is optional: it is built and unit-tested, but not shown in the demo (it needs your own bot token).

**Demo video (2:08):** https://youtu.be/JCLHbQx5pg8 · **Code:** https://github.com/VladimirRadev/polyglance

![Home: watchlist with live odds and 1-hour move](docs/screens/home.png)

| Market card | Move alert (real, in play) | Confirm (one tap) |
|---|---|---|
| ![market](docs/screens/market.png) | ![alert](docs/screens/alert.png) | ![confirm](docs/screens/confirm.png) |

| Filled | Paper portfolio |
|---|---|
| ![filled](docs/screens/filled.png) | ![portfolio](docs/screens/portfolio.png) |

All screenshots are the G2 framebuffer of the official Even Hub simulator 0.9.5, running this app against live
Polymarket data on 29 Nov 2026. The alert is real: Liverpool scored against Everton and "Liverpool win" jumped from 55%
to 77% (+22 points within the 15-minute window).

## The problem, and who it is for

People who follow prediction markets (sports in play, crypto price brackets, elections, Fed decisions) check their
phone dozens of times a day to see whether the odds moved. During a match, a meeting or a walk, that means pulling
out the phone, unlocking it and opening a site. PolyGlance puts the one number that matters (the probability) and
the one event that matters (a sudden move) in the corner of your eye, and lets you act on it with a tap, without
touching the phone.

It is for Polymarket followers and traders who want to practise reacting to moves: every trade is a **paper trade**
filled at the live order-book price, so you learn whether your reflexes make money before any real money is involved.

## What it does on the glasses

- **Glance:** the home card lists up to 12 markets: probability, 1-hour move in points (▲/▼) and a short name. A
  header shows a live/offline dot and the time; the last row is your paper equity and P&L.
- **Market card:** the full question, price, 1-hour and 24-hour move, a 60-minute sparkline drawn with block glyphs,
  and two actions: paper buy either side with the default ticket.
- **Move alerts:** when a watched market moves at least *N* points within *M* minutes (default 5 points in 15
  minutes), an alert card pops up: `▲ MOVE +6.0 pts in 15 min · Yes 41% → 47%`. The first, pre-selected action
  buys the side the market is moving to, so reacting is **tap, tap**.
- **One-tap paper trading with a confirm step:** tap an action → a confirm card shows side, amount, expected price,
  shares and payout → tap confirms. Swipe on the confirm card changes the ticket ($5 / $10 / $25 / $50 / $100).
  Double-tap cancels.
- **Paper portfolio:** equity, P&L and cash; each position shows cost → value and %; tap a position to close it at
  the live best bid.
- **Telegram hand-off (optional):** `/paper yes 10 2` in the chat, or the button under an alert message, does **not**
  trade: it puts a "FROM TELEGRAM · CONFIRM PAPER TRADE" card on the glasses, and only a tap there fills it. The
  chat then gets the fill.

### Gestures (G2 temple touchpad or R1 ring)

| Gesture | Effect |
|---|---|
| Swipe up / down | move the ▶ cursor (on a confirm card: change the amount) |
| Tap | open / select / confirm |
| Double-tap | back; on the home card it asks the system to exit (`shutDownPageContainer(1)`, the exit dialog) |

## How it works

```
 G2 glasses  ◀─BLE─▶  Even Realities App (phone)                       PolyGlance server (Node, this repo)
                      └─ WebView: this web app (Vite + TS)   ── /api ──▶  ├─ Polymarket client (read-only, no key)
                         ├─ UI state machine (pure)                       │    Gamma API: market metadata
                         ├─ page renderer → 3 text containers             │    CLOB API:  midpoints, order books, history
                         ├─ Even Hub SDK adapter (G2)                     ├─ move detector (N pts in M min)
                         └─ phone mirror + watchlist editor               ├─ paper engine (fills at best ask / bid)
                                                                          ├─ JSON-file state (data/state.json)
                                                                          └─ Telegram bot (optional, long polling)
```

- **Why a server:** Polymarket's APIs send no CORS headers, and the Even Hub docs say external calls must go
  through your own server and be whitelisted in `app.json`. The server also keeps polling and detecting moves while
  the glasses app is closed, and owns the paper portfolio and the Telegram bot.
- **Live data:** every 10 s (configurable) one `POST /midpoints` to the CLOB for all watched markets; Gamma
  metadata (closed flag, 24 h change, best bid/ask) every 6th round; on start and on every new market the last day of
  price history is loaded, so alerts and sparklines work immediately.
- **Fills:** a paper buy reads the order book of the chosen outcome token at that moment and fills at the best ask; a
  close fills at the best bid, so the real spread is paid. Positions are marked at the midpoint.
- **Display:** every screen uses the same three text containers (header, card, hint). The SDK adapter calls
  `createStartUpPageContainer` once and then only `textContainerUpgrade` for the boxes whose text changed, which the
  docs describe as faster and flicker-free; live prices never trigger a page rebuild. Content is clamped to the
  container byte limits; only glyphs from the Even Hub design guidelines are used (▲▼▶●▁…█).
- **Input:** touchpad and ring events from `onEvenHubEvent` are mapped in `src/glasses/input.ts` (a tap arrives as an
  envelope without `eventType`, because protobuf drops `CLICK_EVENT = 0`; this case is unit-tested).
- **Tested logic:** the UI is a pure state machine (`src/ui/model.ts`) and a pure renderer (`src/ui/view.ts`); the
  server modules take injected fetch/clock functions. 66 unit tests (vitest), including recorded Polymarket
  responses and a check that every screen fits the G2 container limits.

## Run it (simulator)

Requirements: Node.js ≥ 22.18 (the server runs its TypeScript directly with Node's type stripping).

```bash
npm install            # SDK + simulator + Vite/Vitest; no install scripts are needed (npm install --ignore-scripts works)
npm run server         # PolyGlance API on http://localhost:8787 (seeds 5 live trending markets on first run)
npm run dev            # the glasses web app on http://localhost:5173 (proxies /api to the server)
npm run simulate       # Even Hub simulator pointed at http://localhost:5173
```

Open http://localhost:5173 in a normal browser to see the phone page: a live mirror of the glasses display, gesture
buttons (and arrow keys / Enter / Escape), and the watchlist editor (paste any `polymarket.com` event or market link).

On real glasses: run the server somewhere reachable over HTTPS, build with `VITE_API_BASE=https://your-server npm run
build`, add that origin to the `network` whitelist in `app.json`, and load the app with the Even Hub CLI
(`@evenrealities/evenhub-cli`: `evenhub qr --url http://<your-ip>:5173` during development). I tested only in the
simulator; I have no G2 hardware.

Notes for WSL users: the Linux simulator needs WebKitGTK (`libwebkit2gtk-4.1`); the Windows build
(`@evenrealities/sim-win32-x64`) runs fine against the dev server at `http://<wsl-ip>:5173`.

### Configuration (environment variables of `npm run server`)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 8787 | API port |
| `POLL_MS` | 10000 | price polling interval |
| `ALERT_POINTS`, `ALERT_MINUTES` | 5, 15 | alert when a market moves this many points within this many minutes |
| `SEED_MARKETS` | – | comma-separated Polymarket links or slugs for an empty watchlist |
| `SEED_TRENDING` | 5 | otherwise seed with this many of the most traded live markets |
| `DATA_FILE` | `data/state.json` | where the watchlist and paper portfolio are stored |
| `TELEGRAM_BOT_TOKEN` | – | enables the Telegram bot (or `~/.config/heads-up-2026/telegram.json` `{"token": "..."}`) |
| `TELEGRAM_CHAT_ID` | – | lock the bot to one chat; otherwise the first chat that sends `/start` is linked |

The demo video used `POLL_MS=5000 ALERT_POINTS=3 ALERT_MINUTES=10` and a watchlist of that day's Premier League
and LaLiga games plus two crypto price markets, so that real in-game moves showed up during recording.

### Telegram bot (optional)

Create a bot with @BotFather, set `TELEGRAM_BOT_TOKEN`, start the server, send `/start`. Without a token the app runs
fully and the bot code stays idle.

| Command | Effect |
|---|---|
| `/list` | watchlist with live odds and 1-hour move |
| `/watch <link or slug>` / `/unwatch <number or slug>` | edit the watchlist (it updates on the glasses) |
| `/paper <yes/no/outcome> <usd> <number or slug>` | send a paper trade to the glasses; it fills only after a tap there |
| `/portfolio` | paper positions and P&L |
| `/alerts <points> <minutes>` | change the alert threshold |

Alerts are mirrored to the chat with two buttons ("Paper Yes $10 → glasses", "Paper No $10 → glasses").

## Safety

- **Paper trading only.** No wallet, no private key, no signing, no order is ever sent to Polymarket. The only
  Polymarket endpoints used are public read-only `GET`/`POST` price queries (`/markets`, `/events`, `/midpoints`,
  `/book`, `/prices-history`). No user funds are held. Not financial advice.
- **Guard rails even on paper:** $1–$100 per ticket, $1,000 starting paper balance, a confirm step for every trade,
  Telegram requests expire after 5 minutes and are never filled without a tap on the glasses.
- **No secrets in the repo.** The Telegram token is read from the environment or a local file at runtime and never
  logged (a unit test checks that error messages do not contain it). The bot answers one linked chat only.
- **Data:** the watchlist and paper portfolio live in a local JSON file (written with mode 0600). Nothing is sent
  anywhere except the Polymarket price queries and, if enabled, Telegram messages to your own chat.

## What existed before 23 November 2026

Nothing of PolyGlance. The repository starts from the official `minimal` template of
[even-realities/evenhub-templates](https://github.com/even-realities/evenhub-templates) (MIT, first commit, unchanged),
and everything else was written during the build week (on 29 November 2026), as the commit history shows. Libraries:
the Even Hub SDK and simulator, Vite, TypeScript, Vitest. Built with an AI coding assistant (Claude).

## Feature requests for the Even Hub APIs

1. A way to raise a short notification on the glasses while another app is in the foreground (move alerts are only
   visible while PolyGlance is open).
2. In-place item updates for list containers (live prices in a native list currently need a full page rebuild).
3. A firmware-managed cursor ("selected row") for text containers, so moving a ▶ marker does not need a text
   update round trip over Bluetooth.
4. An automation API call in the simulator that evaluates JavaScript in the WebView, for end-to-end tests.
5. In simulator 0.9.5 the glasses framebuffer goes blank on `shutDownPageContainer(1)`; showing the
   exit-confirmation dialog there would let developers test the root-page exit flow.

## Repository map

```
server/   polymarket.ts (read-only client) · engine.ts (polling, alerts, paper, intents) · moves.ts · paper.ts
          http.ts (API) · telegram.ts (optional bot) · store.ts · main.ts
src/      ui/model.ts (state machine) · ui/view.ts (pages) · glasses/g2.ts (SDK adapter) · glasses/input.ts
          glasses/page.ts (layout + limits) · glasses/preview.ts (phone mirror) · app.ts · phone.ts · main.ts
shared/   types.ts · format.ts
test/     66 vitest tests with recorded Polymarket fixtures
```

## License

MIT © 2026 Vladimir Radev. See [LICENSE](LICENSE).
