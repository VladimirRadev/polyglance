// Glasses UI as a pure state machine: (ui, input, snapshot) → (ui, effects). No SDK, no DOM, no network.
// Gestures: tap = select / confirm, swipe up/down = move the ▶ cursor (or change the amount on a confirm
// card), double-tap = back (exit dialog on the home screen).
import type { Alert, MarketView, OutcomeIndex, PositionView, Snapshot, TradeResult } from '../../shared/types.ts'

export type Input = { type: 'tap' } | { type: 'double' } | { type: 'up' } | { type: 'down' }

export type Draft = {
  marketId: string
  outcome: OutcomeIndex
  usd: number
  intentId?: string
  origin: 'market' | 'alert' | 'telegram'
}

export type Screen =
  | { kind: 'home'; cursor: number }
  | { kind: 'market'; marketId: string; cursor: number }
  | { kind: 'alert'; alert: Alert; cursor: number }
  | { kind: 'confirm'; draft: Draft; back: Screen }
  | { kind: 'portfolio'; cursor: number }
  | { kind: 'close'; positionId: string; back: Screen }
  | { kind: 'busy'; text: string; back: Screen }
  | { kind: 'toast'; title: string; lines: string[]; until: number; back: Screen }

export type Ui = { screen: Screen; seenAlerts: string[]; seenIntents: string[] }

export type Effect =
  | { type: 'trade'; draft: Draft }
  | { type: 'close'; positionId: string }
  | { type: 'ack'; alertId: string }
  | { type: 'reject'; intentId: string }
  | { type: 'exit' }

export type Step = { ui: Ui; effects: Effect[] }

export const TICKETS = [5, 10, 25, 50, 100]
export const TOAST_MS = 3500

export function initialUi(): Ui {
  return { screen: { kind: 'home', cursor: 0 }, seenAlerts: [], seenIntents: [] }
}

const wrap = (i: number, n: number) => (n <= 0 ? 0 : ((i % n) + n) % n)

export function marketOf(snap: Snapshot, id: string): MarketView | undefined {
  return snap.markets.find(m => m.id === id)
}

/** Number of selectable rows on a screen. */
export function rowCount(s: Screen, snap: Snapshot): number {
  switch (s.kind) {
    case 'home':
      return snap.markets.length + 1 // + "Portfolio"
    case 'market':
      return 3 // buy outcome 0, buy outcome 1, back
    case 'alert':
      return 4 // buy with the move, buy against, open market, dismiss
    case 'portfolio':
      return snap.portfolio.positions.length + 1 // + "Back"
    default:
      return 0
  }
}

/** On an alert the first (default) action buys the side the market is moving to. */
export function alertSides(a: Alert): [OutcomeIndex, OutcomeIndex] {
  return a.deltaPts >= 0 ? [0, 1] : [1, 0]
}

function defaultUsd(snap: Snapshot): number {
  const d = snap.settings.defaultUsd
  return TICKETS.includes(d) ? d : 10
}

const home = (cursor = 0): Screen => ({ kind: 'home', cursor })

function homeAt(snap: Snapshot, marketId: string): Screen {
  const i = snap.markets.findIndex(m => m.id === marketId)
  return home(i < 0 ? 0 : i)
}

export function update(ui: Ui, input: Input, snap: Snapshot): Step {
  const s = ui.screen
  const keep = (screen: Screen, effects: Effect[] = []): Step => ({ ui: { ...ui, screen }, effects })

  // Cursor movement is shared by every list-like screen.
  if ((input.type === 'up' || input.type === 'down') && 'cursor' in s) {
    const n = rowCount(s, snap)
    return keep({ ...s, cursor: wrap(s.cursor + (input.type === 'up' ? -1 : 1), n) } as Screen)
  }

  switch (s.kind) {
    case 'home': {
      if (input.type === 'double') return keep(s, [{ type: 'exit' }])
      if (input.type !== 'tap') return keep(s)
      const m = snap.markets[s.cursor]
      if (m) return keep({ kind: 'market', marketId: m.id, cursor: 0 })
      return keep({ kind: 'portfolio', cursor: 0 })
    }
    case 'market': {
      const m = marketOf(snap, s.marketId)
      if (!m || input.type === 'double') return keep(homeAt(snap, s.marketId))
      if (input.type !== 'tap') return keep(s)
      if (s.cursor === 2) return keep(homeAt(snap, s.marketId))
      const draft: Draft = { marketId: m.id, outcome: s.cursor as OutcomeIndex, usd: defaultUsd(snap), origin: 'market' }
      return keep({ kind: 'confirm', draft, back: s })
    }
    case 'alert': {
      const a = s.alert
      const ack: Effect = { type: 'ack', alertId: a.id }
      if (input.type === 'double') return keep(homeAt(snap, a.marketId), [ack])
      if (input.type !== 'tap') return keep(s)
      if (!marketOf(snap, a.marketId)) return keep(home(), [ack])
      const sides = alertSides(a)
      if (s.cursor <= 1) {
        const draft: Draft = { marketId: a.marketId, outcome: sides[s.cursor], usd: defaultUsd(snap), origin: 'alert' }
        return keep({ kind: 'confirm', draft, back: homeAt(snap, a.marketId) }, [ack])
      }
      if (s.cursor === 2) return keep({ kind: 'market', marketId: a.marketId, cursor: 0 }, [ack])
      return keep(homeAt(snap, a.marketId), [ack])
    }
    case 'confirm': {
      const d = s.draft
      if (input.type === 'double') {
        return keep(s.back, d.intentId ? [{ type: 'reject', intentId: d.intentId }] : [])
      }
      if (input.type === 'up' || input.type === 'down') {
        const i = TICKETS.indexOf(d.usd)
        const j = Math.max(0, Math.min(TICKETS.length - 1, (i < 0 ? 1 : i) + (input.type === 'up' ? 1 : -1)))
        return keep({ ...s, draft: { ...d, usd: TICKETS[j] } })
      }
      return keep({ kind: 'busy', text: 'Placing paper trade…', back: s.back }, [{ type: 'trade', draft: d }])
    }
    case 'portfolio': {
      if (input.type === 'double') return keep(home(snap.markets.length))
      if (input.type !== 'tap') return keep(s)
      const p = snap.portfolio.positions[s.cursor]
      if (!p) return keep(home(snap.markets.length))
      return keep({ kind: 'close', positionId: p.id, back: s })
    }
    case 'close': {
      if (input.type === 'double') return keep(s.back)
      if (input.type !== 'tap') return keep(s)
      return keep({ kind: 'busy', text: 'Closing paper position…', back: { kind: 'portfolio', cursor: 0 } }, [
        { type: 'close', positionId: s.positionId },
      ])
    }
    case 'busy':
      return keep(s)
    case 'toast':
      if (input.type === 'tap' || input.type === 'double') return keep(s.back)
      return keep(s)
  }
}

/** Result of a trade/close effect → a short toast, then back to where the user came from. */
export function onResult(ui: Ui, r: TradeResult, snap: Snapshot, now: number): Ui {
  const back = ui.screen.kind === 'busy' ? ui.screen.back : ui.screen
  if (!r.ok) {
    return { ...ui, screen: { kind: 'toast', title: 'NOT FILLED', lines: [r.error], until: now + TOAST_MS, back } }
  }
  const f = r.fill
  const m = marketOf(snap, f.marketId)
  const label = m ? m.outcomes[f.outcome].label : 'position'
  const lines =
    f.kind === 'buy'
      ? [`Bought ${label} ${money(f.usd)} at ${(f.price * 100).toFixed(1)}%`, `${f.shares.toFixed(2)} shares · cash ${money(r.cashUsd)}`]
      : [
          `Sold ${label} ${f.shares.toFixed(2)} sh at ${(f.price * 100).toFixed(1)}%`,
          `P&L ${(f.pnlUsd ?? 0) >= 0 ? '+' : ''}${money(f.pnlUsd ?? 0)} · cash ${money(r.cashUsd)}`,
        ]
  return { ...ui, screen: { kind: 'toast', title: 'FILLED (paper)', lines, until: now + TOAST_MS, back } }
}

const money = (v: number) => `${v < 0 ? '-' : ''}$${Math.abs(v).toFixed(2)}`

/** New snapshot from the backend: pop Telegram requests and new move alerts, drop stale screens. */
export function onSnapshot(ui: Ui, snap: Snapshot, now: number): Ui {
  let next = ui
  let s = ui.screen
  if (s.kind === 'toast' && now >= s.until) s = s.back
  const blocking = s.kind === 'confirm' || s.kind === 'busy' || s.kind === 'close'

  // A confirm for a Telegram request that is no longer pending (expired, rejected in chat) closes itself.
  const intentId = s.kind === 'confirm' ? s.draft.intentId : undefined
  if (s.kind === 'confirm' && intentId && !snap.intents.some(i => i.id === intentId)) {
    const back: Screen = s.back
    s = { kind: 'toast', title: 'REQUEST CLOSED', lines: ['The Telegram request expired.'], until: now + TOAST_MS, back }
  }

  const intent = snap.intents.find(i => !ui.seenIntents.includes(i.id))
  if (intent) {
    next = { ...next, seenIntents: [...next.seenIntents, intent.id].slice(-50) }
    if (!blocking && marketOf(snap, intent.marketId)) {
      s = {
        kind: 'confirm',
        draft: { marketId: intent.marketId, outcome: intent.outcome, usd: intent.usd, intentId: intent.id, origin: 'telegram' },
        back: s.kind === 'toast' ? s.back : s,
      }
    }
  }

  const alert = snap.alerts.find(a => !a.acked && !ui.seenAlerts.includes(a.id))
  if (alert) {
    next = { ...next, seenAlerts: [...next.seenAlerts, alert.id].slice(-100) }
    const free = s.kind === 'home' || s.kind === 'market' || s.kind === 'portfolio' || s.kind === 'toast'
    if (free && marketOf(snap, alert.marketId)) s = { kind: 'alert', alert, cursor: 0 }
  }

  // Screens that point at removed data fall back home.
  if (s.kind === 'market' && !marketOf(snap, s.marketId)) s = home()
  const closing = s.kind === 'close' ? s.positionId : undefined
  if (closing && !snap.portfolio.positions.some(p => p.id === closing)) s = { kind: 'portfolio', cursor: 0 }
  if ('cursor' in s) {
    const n = rowCount(s, snap)
    if (s.cursor >= n) s = { ...s, cursor: Math.max(0, n - 1) } as Screen
  }
  return { ...next, screen: s }
}

/** At start-up only the newest open alert may pop; older ones count as seen. */
export function primeSeen(ui: Ui, snap: Snapshot): Ui {
  return { ...ui, seenAlerts: snap.alerts.map(a => a.id).slice(0, -1) }
}

export function positionOf(snap: Snapshot, id: string): PositionView | undefined {
  return snap.portfolio.positions.find(p => p.id === id)
}
