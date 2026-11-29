// Paper trading engine: pure functions over a Portfolio value. No real orders, no funds, no keys.
// Buys fill at the best ask of the chosen outcome's token, sells at the best bid (the real spread is paid),
// open positions are marked at the midpoint.
import type { Fill, OutcomeIndex, Portfolio, PortfolioView, Position, TradeSource } from '../shared/types.ts'

export const STARTING_USD = 1000
export const MAX_TICKET_USD = 100
export const MIN_TICKET_USD = 1

export function newPortfolio(startingUsd = STARTING_USD): Portfolio {
  return { startingUsd, cashUsd: startingUsd, realizedUsd: 0, positions: [], fills: [] }
}

export type BuyArgs = {
  marketId: string
  outcome: OutcomeIndex
  usd: number
  /** Fill price (best ask of the outcome token), probability in (0, 1). */
  price: number
  now: number
  source: TradeSource
  id: string
}

export type PaperResult<T> = { ok: true; portfolio: Portfolio; value: T } | { ok: false; error: string }

const round2 = (v: number) => Math.round(v * 100) / 100
const round4 = (v: number) => Math.round(v * 10_000) / 10_000

export function buy(p: Portfolio, a: BuyArgs): PaperResult<Fill> {
  if (!Number.isFinite(a.usd) || a.usd < MIN_TICKET_USD) return { ok: false, error: `Minimum ticket is $${MIN_TICKET_USD}` }
  if (a.usd > MAX_TICKET_USD) return { ok: false, error: `Paper ticket capped at $${MAX_TICKET_USD}` }
  if (!Number.isFinite(a.price) || a.price <= 0 || a.price >= 1) return { ok: false, error: 'No ask price in the book' }
  if (a.usd > p.cashUsd + 1e-9) return { ok: false, error: 'Not enough paper cash' }
  const usd = round2(a.usd)
  const shares = round4(usd / a.price)
  const fill: Fill = {
    id: a.id,
    kind: 'buy',
    marketId: a.marketId,
    outcome: a.outcome,
    shares,
    price: a.price,
    usd,
    at: a.now,
    source: a.source,
  }
  // Add to an existing position on the same market and outcome (average entry), else open a new one.
  const existing = p.positions.find(x => x.marketId === a.marketId && x.outcome === a.outcome)
  let positions: Position[]
  if (existing) {
    const merged: Position = {
      ...existing,
      shares: round4(existing.shares + shares),
      costUsd: round2(existing.costUsd + usd),
    }
    merged.entryPrice = round4(merged.costUsd / merged.shares)
    positions = p.positions.map(x => (x.id === existing.id ? merged : x))
  } else {
    positions = [
      ...p.positions,
      {
        id: a.id,
        marketId: a.marketId,
        outcome: a.outcome,
        shares,
        costUsd: usd,
        entryPrice: a.price,
        openedAt: a.now,
        source: a.source,
      },
    ]
  }
  return {
    ok: true,
    value: fill,
    portfolio: { ...p, cashUsd: round2(p.cashUsd - usd), positions, fills: [...p.fills, fill].slice(-200) },
  }
}

export function sell(
  p: Portfolio,
  positionId: string,
  bid: number,
  now: number,
  source: TradeSource,
  id: string,
): PaperResult<Fill> {
  const pos = p.positions.find(x => x.id === positionId)
  if (!pos) return { ok: false, error: 'Position not found' }
  if (!Number.isFinite(bid) || bid < 0 || bid > 1) return { ok: false, error: 'No bid price in the book' }
  const usd = round2(pos.shares * bid)
  const pnl = round2(usd - pos.costUsd)
  const fill: Fill = {
    id,
    kind: 'sell',
    marketId: pos.marketId,
    outcome: pos.outcome,
    shares: pos.shares,
    price: bid,
    usd,
    at: now,
    source,
    pnlUsd: pnl,
  }
  return {
    ok: true,
    value: fill,
    portfolio: {
      ...p,
      cashUsd: round2(p.cashUsd + usd),
      realizedUsd: round2(p.realizedUsd + pnl),
      positions: p.positions.filter(x => x.id !== positionId),
      fills: [...p.fills, fill].slice(-200),
    },
  }
}

/** Mark the portfolio. `markOf` returns the midpoint of an outcome, or null when unknown (then cost is used). */
export function view(p: Portfolio, markOf: (marketId: string, outcome: OutcomeIndex) => number | null): PortfolioView {
  let open = 0
  const positions = p.positions.map(pos => {
    const m = markOf(pos.marketId, pos.outcome)
    const valueUsd = m === null ? null : round2(pos.shares * m)
    const pnlUsd = valueUsd === null ? null : round2(valueUsd - pos.costUsd)
    open += valueUsd ?? pos.costUsd
    return {
      ...pos,
      markPrice: m,
      valueUsd,
      pnlUsd,
      pnlPct: pnlUsd === null || pos.costUsd === 0 ? null : pnlUsd / pos.costUsd,
    }
  })
  const equityUsd = round2(p.cashUsd + open)
  return {
    cashUsd: p.cashUsd,
    realizedUsd: p.realizedUsd,
    startingUsd: p.startingUsd,
    positions,
    equityUsd,
    pnlUsd: round2(equityUsd - p.startingUsd),
  }
}

/** Price of outcome 1 implied by outcome 0 (binary markets: the two sides sum to 1). */
export function complement(p: number | null): number | null {
  return p === null ? null : round4(1 - p)
}
