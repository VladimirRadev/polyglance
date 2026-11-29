import { describe, expect, it } from 'vitest'
import { detectMove, mergeSamples, pushSample } from '../server/moves.ts'
import { buy, MAX_TICKET_USD, newPortfolio, sell, view } from '../server/paper.ts'

const MIN = 60_000

describe('detectMove', () => {
  const series = (ps: number[], stepMs = MIN) => ps.map((p, i) => ({ t: i * stepMs, p }))

  it('fires when the price moves at least N points inside the window', () => {
    const s = series([0.4, 0.41, 0.43, 0.46])
    const m = detectMove(s, 3 * MIN, 15 * MIN, 5)
    expect(m).toMatchObject({ fromPrice: 0.4, toPrice: 0.46, deltaPts: 6 })
  })

  it('stays quiet below the threshold or outside the window', () => {
    expect(detectMove(series([0.4, 0.42, 0.44]), 2 * MIN, 15 * MIN, 5)).toBeNull()
    // the big move happened 20 minutes ago, the window is 15
    const s = [{ t: 0, p: 0.3 }, { t: 20 * MIN, p: 0.4 }, { t: 21 * MIN, p: 0.41 }]
    expect(detectMove(s, 21 * MIN, 15 * MIN, 5)).toBeNull()
  })

  it('reports drops with a negative sign', () => {
    expect(detectMove(series([0.6, 0.52]), MIN, 15 * MIN, 5)?.deltaPts).toBe(-8)
  })

  it('does not repeat the same move, but alerts a continuing one', () => {
    const s = series([0.4, 0.46])
    const last = { at: MIN, price: 0.46 }
    expect(detectMove(s, MIN, 15 * MIN, 5, last)).toBeNull()
    const s2 = [...s, { t: 2 * MIN, p: 0.52 }]
    expect(detectMove(s2, 2 * MIN, 15 * MIN, 5, last)?.toPrice).toBe(0.52)
  })

  it('ignores a stale feed', () => {
    expect(detectMove(series([0.4, 0.5]), 60 * MIN, 15 * MIN, 5)).toBeNull()
  })

  it('keeps samples sorted, de-duplicated and trimmed', () => {
    let s = pushSample([], { t: 10, p: 1 }, 100)
    s = pushSample(s, { t: 5, p: 2 }, 100)
    s = pushSample(s, { t: 10, p: 3 }, 100)
    expect(s).toEqual([{ t: 5, p: 2 }, { t: 10, p: 3 }])
    expect(pushSample(s, { t: 500, p: 4 }, 100)).toEqual([{ t: 500, p: 4 }])
    expect(mergeSamples([{ t: 1, p: 1 }], [{ t: 2, p: 2 }, { t: 1, p: 9 }], 100, 50)).toEqual([{ t: 1, p: 9 }, { t: 2, p: 2 }])
  })
})

describe('paper engine', () => {
  const base = { marketId: 'm', outcome: 0 as const, now: 1, source: 'glasses' as const }

  it('buys at the ask and debits paper cash', () => {
    const r = buy(newPortfolio(), { ...base, usd: 10, price: 0.4, id: 'a' })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.shares).toBe(25)
    expect(r.portfolio.cashUsd).toBe(990)
    expect(r.portfolio.positions).toHaveLength(1)
  })

  it('enforces ticket limits, cash and a valid price', () => {
    expect(buy(newPortfolio(), { ...base, usd: MAX_TICKET_USD + 1, price: 0.5, id: 'a' }).ok).toBe(false)
    expect(buy(newPortfolio(), { ...base, usd: 0.5, price: 0.5, id: 'a' }).ok).toBe(false)
    expect(buy(newPortfolio(5), { ...base, usd: 10, price: 0.5, id: 'a' }).ok).toBe(false)
    expect(buy(newPortfolio(), { ...base, usd: 10, price: 1, id: 'a' }).ok).toBe(false)
    expect(buy(newPortfolio(), { ...base, usd: 10, price: NaN, id: 'a' }).ok).toBe(false)
  })

  it('averages into an existing position', () => {
    const a = buy(newPortfolio(), { ...base, usd: 10, price: 0.5, id: 'a' })
    if (!a.ok) throw new Error()
    const b = buy(a.portfolio, { ...base, usd: 10, price: 0.25, id: 'b' })
    if (!b.ok) throw new Error()
    expect(b.portfolio.positions).toHaveLength(1)
    expect(b.portfolio.positions[0].shares).toBe(60)
    expect(b.portfolio.positions[0].entryPrice).toBeCloseTo(20 / 60, 4)
  })

  it('sells at the bid and books realized P&L', () => {
    const a = buy(newPortfolio(), { ...base, usd: 10, price: 0.4, id: 'a' })
    if (!a.ok) throw new Error()
    const s = sell(a.portfolio, 'a', 0.5, 2, 'glasses', 's')
    if (!s.ok) throw new Error()
    expect(s.value.usd).toBe(12.5)
    expect(s.value.pnlUsd).toBe(2.5)
    expect(s.portfolio.cashUsd).toBe(1002.5)
    expect(s.portfolio.realizedUsd).toBe(2.5)
    expect(s.portfolio.positions).toHaveLength(0)
    expect(sell(s.portfolio, 'a', 0.5, 3, 'glasses', 'x').ok).toBe(false)
  })

  it('marks open positions at the midpoint', () => {
    const a = buy(newPortfolio(), { ...base, usd: 10, price: 0.4, id: 'a' })
    if (!a.ok) throw new Error()
    const v = view(a.portfolio, () => 0.48)
    expect(v.positions[0].valueUsd).toBe(12)
    expect(v.positions[0].pnlUsd).toBe(2)
    expect(v.equityUsd).toBe(1002)
    expect(v.pnlUsd).toBe(2)
    // unknown mark: cost basis is used for equity
    expect(view(a.portfolio, () => null).equityUsd).toBe(1000)
  })
})
