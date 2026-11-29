// Renders the UI state into a glasses Page (header / card / hint). Pure: same input → same text.
import type { MarketView, OutcomeIndex, Snapshot } from '../../shared/types.ts'
import { clampBytes, clock, pct, pts, signedPct, signedUsd, sparkline, usd } from '../../shared/format.ts'
import { frame, type Page } from '../glasses/page.ts'
import { alertSides, marketOf, positionOf, type Draft, type Screen, type Ui } from './model.ts'

export const VISIBLE_ROWS = 7
const CUR = '▶ '
const PAD = '    '
const STALE_MS = 45_000

const row = (selected: boolean, text: string) => `${selected ? CUR : PAD}${text}`

/** Rows visible around the cursor (the list scrolls when it is longer than the card). */
export function windowRows<T>(items: T[], cursor: number, size = VISIBLE_ROWS): { start: number; items: T[] } {
  if (items.length <= size) return { start: 0, items }
  const start = Math.max(0, Math.min(cursor - Math.floor(size / 2), items.length - size))
  return { start, items: items.slice(start, start + size) }
}

export function homeRow(m: MarketView): string {
  return `${pct(m.price).padStart(4)}  ${pts(m.change1h)}  ${clampBytes(m.short, 26)}`
}

/** Estimated fill price for a buy of `outcome` (best ask; for outcome 1 the mirror of outcome 0's bid). */
export function estPrice(m: MarketView, outcome: OutcomeIndex): number | null {
  if (outcome === 0) return m.ask ?? m.price
  if (m.bid !== null) return 1 - m.bid
  return m.price === null ? null : 1 - m.price
}

function header(title: string, snap: Snapshot, now: number): string {
  const live = now - snap.now < STALE_MS ? '●' : '○ offline'
  return `${title}   ${live} ${clock(snap.now)}`
}

export function render(ui: Ui, snap: Snapshot | null, now: number): Page {
  if (!snap) return frame('POLYGLANCE', 'Connecting to the PolyGlance server…', 'Polymarket odds · paper trading only')
  const s = ui.screen
  switch (s.kind) {
    case 'home':
      return homePage(s, snap, now)
    case 'market':
      return marketPage(s, snap, now)
    case 'alert':
      return alertPage(s, snap, now)
    case 'confirm':
      return confirmPage(s.draft, snap, now)
    case 'portfolio':
      return portfolioPage(s, snap, now)
    case 'close':
      return closePage(s.positionId, snap, now)
    case 'busy':
      return frame(header('POLYGLANCE', snap, now), s.text, 'Paper trade · live Polymarket price')
    case 'toast':
      return frame(header('POLYGLANCE', snap, now), [s.title, ...s.lines].join('\n'), 'Tap to continue')
  }
}

function homePage(s: Extract<Screen, { kind: 'home' }>, snap: Snapshot, now: number): Page {
  const pf = snap.portfolio
  const rows = [
    ...snap.markets.map(homeRow),
    `Paper portfolio  ${usd(pf.equityUsd)}  ${signedUsd(pf.pnlUsd)}`,
  ]
  const w = windowRows(rows, s.cursor)
  const body = snap.markets.length
    ? w.items.map((r, i) => row(w.start + i === s.cursor, r)).join('\n')
    : 'No markets yet.\nAdd one on the phone page or in Telegram:\n/watch <polymarket link>\n\n' + row(true, rows[0])
  const more = rows.length > VISIBLE_ROWS ? `  ${s.cursor + 1}/${rows.length}` : ''
  return frame(
    header(`POLYGLANCE · ${snap.markets.length} markets${more}`, snap, now),
    body,
    'Tap open · Swipe move · Double-tap exit',
  )
}

function marketPage(s: Extract<Screen, { kind: 'market' }>, snap: Snapshot, now: number): Page {
  const m = marketOf(snap, s.marketId)
  if (!m) return frame(header('POLYGLANCE', snap, now), 'Market removed.', 'Double-tap back')
  const usdT = snap.settings.defaultUsd
  const spark = sparkline(m.spark, 24)
  const lines = [
    clampBytes(m.question, 92),
    `${m.outcomes[0].label} ${pct(m.price)}   1h ${pts(m.change1h)}   24h ${pts(m.change24h)}`,
    spark ? `${spark}  60 min` : 'collecting prices…',
    row(s.cursor === 0, `Paper buy ${clampBytes(m.outcomes[0].label, 18)} $${usdT}  ~${pct(estPrice(m, 0))}`),
    row(s.cursor === 1, `Paper buy ${clampBytes(m.outcomes[1].label, 18)} $${usdT}  ~${pct(estPrice(m, 1))}`),
    row(s.cursor === 2, 'Back'),
  ]
  return frame(header(m.closed ? 'MARKET CLOSED' : 'MARKET', snap, now), lines.join('\n'), 'Tap select · Swipe move · Double-tap back')
}

function alertPage(s: Extract<Screen, { kind: 'alert' }>, snap: Snapshot, now: number): Page {
  const a = s.alert
  const m = marketOf(snap, a.marketId)
  if (!m) return frame(header('ALERT', snap, now), 'Market removed.', 'Double-tap back')
  const [first, second] = alertSides(a)
  const usdT = snap.settings.defaultUsd
  const lines = [
    `${a.deltaPts >= 0 ? '▲' : '▼'} MOVE ${a.deltaPts >= 0 ? '+' : ''}${a.deltaPts.toFixed(1)} pts in ${a.windowMin} min`,
    clampBytes(m.question, 60),
    `${m.outcomes[0].label} ${pct(a.fromPrice)} → ${pct(a.toPrice)}   now ${pct(m.price)}`,
    row(s.cursor === 0, `Paper buy ${clampBytes(m.outcomes[first].label, 18)} $${usdT}`),
    row(s.cursor === 1, `Paper buy ${clampBytes(m.outcomes[second].label, 18)} $${usdT}`),
    row(s.cursor === 2, 'Open market'),
    row(s.cursor === 3, 'Dismiss'),
  ]
  return frame(header('ALERT', snap, now), lines.join('\n'), 'Tap select · Swipe move · Double-tap dismiss')
}

function confirmPage(d: Draft, snap: Snapshot, now: number): Page {
  const m = marketOf(snap, d.marketId)
  if (!m) return frame(header('CONFIRM', snap, now), 'Market removed.', 'Double-tap back')
  const label = m.outcomes[d.outcome].label
  const price = estPrice(m, d.outcome)
  const shares = price ? d.usd / price : null
  const from = d.origin === 'telegram' ? 'FROM TELEGRAM · ' : ''
  const lines = [
    `${from}CONFIRM PAPER TRADE`,
    `Buy ${clampBytes(label, 24)}   ${usd(d.usd)}`,
    clampBytes(m.question, 60),
    price && shares
      ? `at ~${pct(price)} · ≈${shares.toFixed(1)} shares · pays ${usd(shares)} if ${clampBytes(label, 14)}`
      : 'price loading…',
    '',
    '▶ TAP TO CONFIRM',
  ]
  return frame(header('CONFIRM', snap, now), lines.join('\n'), 'Tap confirm · Swipe amount · Double-tap cancel')
}

function portfolioPage(s: Extract<Screen, { kind: 'portfolio' }>, snap: Snapshot, now: number): Page {
  const pf = snap.portfolio
  const rows = [
    ...pf.positions.map(p => {
      const m = marketOf(snap, p.marketId)
      const label = m ? `${clampBytes(m.outcomes[p.outcome].label, 10)} · ${clampBytes(m.short, 16)}` : p.marketId
      const val = p.valueUsd === null ? '?' : usd(p.valueUsd)
      return `${label}  ${usd(p.costUsd)}→${val} ${signedPct(p.pnlPct)}`
    }),
    'Back',
  ]
  const w = windowRows(rows, s.cursor, VISIBLE_ROWS - 1)
  const top = `Equity ${usd(pf.equityUsd)}  P&L ${signedUsd(pf.pnlUsd)}  Cash ${usd(pf.cashUsd)}`
  const body = [top, ...w.items.map((r, i) => row(w.start + i === s.cursor, r))].join('\n')
  return frame(header('PAPER PORTFOLIO', snap, now), body, 'Tap close position · Double-tap back')
}

function closePage(positionId: string, snap: Snapshot, now: number): Page {
  const p = positionOf(snap, positionId)
  const m = p ? marketOf(snap, p.marketId) : undefined
  if (!p) return frame(header('CLOSE', snap, now), 'Position already closed.', 'Double-tap back')
  const label = m ? m.outcomes[p.outcome].label : '?'
  const lines = [
    'CLOSE PAPER POSITION',
    `${clampBytes(label, 20)} · ${clampBytes(m?.question ?? '', 44)}`,
    `${p.shares.toFixed(2)} shares · cost ${usd(p.costUsd)}`,
    p.valueUsd === null ? 'price loading…' : `now ≈ ${usd(p.valueUsd)} (${signedUsd(p.pnlUsd ?? 0)}) · sells at best bid`,
    '',
    '▶ TAP TO CLOSE',
  ]
  return frame(header('CLOSE', snap, now), lines.join('\n'), 'Tap close · Double-tap cancel')
}
