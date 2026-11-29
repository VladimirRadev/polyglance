// Types shared by the backend (server/) and the glasses app (src/).
// Prices are probabilities in [0, 1]; "points" (pts) are percentage points.

export type OutcomeIndex = 0 | 1

export type Outcome = {
  label: string
  tokenId: string
}

/** A Polymarket binary market the user watches. */
export type WatchedMarket = {
  id: string
  slug: string
  eventSlug?: string
  question: string
  /** Short label that fits a glasses row (≤ 26 bytes). */
  short: string
  outcomes: [Outcome, Outcome]
  endDate?: string
  addedAt: number
}

/** One price sample of outcome 0 (the "YES" side). */
export type Sample = { t: number; p: number }

export type MarketView = WatchedMarket & {
  /** Midpoint price of outcome 0, null until the first poll. */
  price: number | null
  bid: number | null
  ask: number | null
  /** Change of outcome 0 over the last hour / day, in probability units. */
  change1h: number | null
  change24h: number | null
  /** Recent midpoints, oldest first (for the sparkline). */
  spark: number[]
  closed: boolean
  updatedAt: number | null
}

export type TradeSource = 'glasses' | 'telegram' | 'alert'

export type Position = {
  id: string
  marketId: string
  outcome: OutcomeIndex
  shares: number
  costUsd: number
  entryPrice: number
  openedAt: number
  source: TradeSource
}

export type Fill = {
  id: string
  kind: 'buy' | 'sell'
  marketId: string
  outcome: OutcomeIndex
  shares: number
  price: number
  usd: number
  at: number
  source: TradeSource
  /** Realized P&L, only on sells. */
  pnlUsd?: number
}

export type Portfolio = {
  startingUsd: number
  cashUsd: number
  realizedUsd: number
  positions: Position[]
  fills: Fill[]
}

export type PositionView = Position & {
  markPrice: number | null
  valueUsd: number | null
  pnlUsd: number | null
  pnlPct: number | null
}

export type PortfolioView = {
  cashUsd: number
  realizedUsd: number
  startingUsd: number
  positions: PositionView[]
  /** Cash + marked value of open positions. */
  equityUsd: number
  /** equity − starting balance. */
  pnlUsd: number
}

export type Alert = {
  id: string
  marketId: string
  fromPrice: number
  toPrice: number
  /** Signed move in points (toPrice − fromPrice) × 100. */
  deltaPts: number
  windowMin: number
  at: number
  acked: boolean
}

export type IntentStatus = 'pending' | 'confirmed' | 'rejected' | 'expired'

/** A trade proposed outside the glasses (e.g. Telegram) that waits for a tap on the glasses. */
export type TradeIntent = {
  id: string
  marketId: string
  outcome: OutcomeIndex
  usd: number
  source: 'telegram'
  createdAt: number
  status: IntentStatus
}

export type Settings = {
  /** Alert when outcome 0 moves at least this many points… */
  alertPoints: number
  /** …within this many minutes. */
  alertMinutes: number
  /** Default paper ticket in USD. */
  defaultUsd: number
}

export type Snapshot = {
  now: number
  markets: MarketView[]
  portfolio: PortfolioView
  alerts: Alert[]
  intents: TradeIntent[]
  settings: Settings
  telegram: { enabled: boolean; linked: boolean }
}

export type TradeRequest = {
  marketId: string
  outcome: OutcomeIndex
  usd: number
  source: TradeSource
  intentId?: string
}

export type TradeResult =
  | { ok: true; fill: Fill; cashUsd: number }
  | { ok: false; error: string }
