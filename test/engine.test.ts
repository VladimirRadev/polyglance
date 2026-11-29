import { describe, expect, it } from 'vitest'
import { Engine, type EngineEvent } from '../server/engine.ts'
import { MemoryStore } from '../server/store.ts'
import type { Sample, WatchedMarket } from '../shared/types.ts'
import { market } from './helpers.ts'

function fakePm(markets: WatchedMarket[]) {
  const prices = new Map<string, number>(markets.map(m => [m.outcomes[0].tokenId, 0.4]))
  const pm = {
    prices,
    book: { bid: 0.39 as number | null, ask: 0.41 as number | null },
    history: async (): Promise<Sample[]> => [],
    midpoints: async (ids: string[]) => new Map(ids.filter(i => prices.has(i)).map(i => [i, prices.get(i)!])),
    meta: async () => new Map(),
    top: async () => pm.book,
    resolve: async (ref: string) => {
      const m = markets.find(x => x.slug === ref)
      if (!m) throw new Error('No open market found for that link')
      return m
    },
    trending: async () => markets.slice(0, 1),
  }
  return pm
}

function setup(n = 2) {
  const ms = Array.from({ length: n }, (_, i) => market(String(i + 1)))
  const pm = fakePm(ms)
  let t = 1_000_000
  const store = new MemoryStore()
  const engine = new Engine({ pm, store, now: () => t, seedTrending: 1 })
  const events: EngineEvent[] = []
  engine.on(e => events.push(e))
  return { engine, pm, store, events, ms, advance: (ms: number) => (t += ms), now: () => t }
}

describe('Engine', () => {
  it('seeds an empty watchlist and persists it', async () => {
    const { engine, store } = setup()
    await engine.start(1e9)
    engine.stop()
    expect(engine.state.watchlist).toHaveLength(1)
    expect(store.data?.watchlist).toHaveLength(1)
  })

  it('polls prices and raises one alert per move', async () => {
    const { engine, pm, events, advance } = setup()
    await engine.watch('slug-1')
    await engine.tick()
    advance(60_000)
    pm.prices.set('t1y', 0.47)
    await engine.tick()
    const alerts = events.filter(e => e.type === 'alert')
    expect(alerts).toHaveLength(1)
    expect(engine.snapshot().alerts[0]).toMatchObject({ deltaPts: 7, fromPrice: 0.4, toPrice: 0.47 })
    advance(60_000)
    await engine.tick() // same price, no repeat
    expect(events.filter(e => e.type === 'alert')).toHaveLength(1)
    expect(engine.snapshot().markets[0].price).toBe(0.47)
  })

  it('keeps polling the other markets when one price is unavailable', async () => {
    const { engine, pm } = setup()
    await engine.watch('slug-1')
    await engine.watch('slug-2')
    const orig = pm.midpoints
    pm.midpoints = async (ids: string[]) => {
      if (ids.includes('t2y')) throw new Error('Polymarket HTTP 400 for /midpoints')
      return orig(ids)
    }
    pm.prices.set('t1y', 0.45)
    await engine.tick()
    const snap = engine.snapshot()
    expect(snap.markets.find(m => m.id === '1')?.price).toBe(0.45) // still polled
    expect(snap.markets.find(m => m.id === '2')?.price).toBe(0.4) // last known price kept
  })

  it('paper buys at the live ask and sells at the live bid', async () => {
    const { engine, pm, events } = setup()
    await engine.watch('slug-1')
    const r = await engine.trade({ marketId: '1', outcome: 0, usd: 10, source: 'glasses' })
    expect(r.ok && r.fill.price).toBe(0.41)
    expect(engine.state.portfolio.cashUsd).toBe(990)
    pm.book = { bid: 0.5, ask: 0.52 }
    const pos = engine.state.portfolio.positions[0]
    const c = await engine.close(pos.id)
    expect(c.ok && c.fill.pnlUsd).toBeCloseTo(10 / 0.41 * 0.5 - 10, 1)
    expect(events.filter(e => e.type === 'fill')).toHaveLength(2)
  })

  it('refuses trades on unknown markets or with no ask', async () => {
    const { engine, pm } = setup()
    expect((await engine.trade({ marketId: 'x', outcome: 0, usd: 10, source: 'glasses' })).ok).toBe(false)
    await engine.watch('slug-1')
    pm.book = { bid: null, ask: null }
    const r = await engine.trade({ marketId: '1', outcome: 0, usd: 10, source: 'glasses' })
    expect(r).toEqual({ ok: false, error: 'No ask price in the book' })
  })

  it('confirms a Telegram intent only once and expires stale ones', async () => {
    const { engine, events, advance } = setup()
    await engine.watch('slug-1')
    const it1 = engine.propose('1', 1, 25)
    expect(engine.snapshot().intents).toHaveLength(1)
    const r = await engine.trade({ marketId: '1', outcome: 1, usd: 25, source: 'telegram', intentId: it1.id })
    expect(r.ok).toBe(true)
    const again = await engine.trade({ marketId: '1', outcome: 1, usd: 25, source: 'telegram', intentId: it1.id })
    expect(again.ok).toBe(false)
    const it2 = engine.propose('1', 0, 10)
    advance(6 * 60_000)
    await engine.tick()
    expect(engine.state.intents.find(i => i.id === it2.id)?.status).toBe('expired')
    expect(events.some(e => e.type === 'intent-resolved' && e.intent.status === 'expired')).toBe(true)
  })

  it('a new intent replaces the pending one', async () => {
    const { engine } = setup()
    await engine.watch('slug-1')
    const a = engine.propose('1', 0, 10)
    engine.propose('1', 1, 10)
    expect(engine.state.intents.find(i => i.id === a.id)?.status).toBe('expired')
    expect(engine.snapshot().intents).toHaveLength(1)
  })

  it('finds markets by list number or slug, and unwatches', async () => {
    const { engine } = setup()
    await engine.watch('slug-1')
    await engine.watch('slug-2')
    expect(engine.findMarket('2')?.id).toBe('2')
    expect(engine.findMarket('slug-1')?.id).toBe('1')
    expect(engine.unwatch('1')).toBe(true)
    expect(engine.state.watchlist.map(m => m.id)).toEqual(['2'])
  })

  it('bounds settings', () => {
    const { engine } = setup()
    expect(engine.setSettings({ alertPoints: 0, alertMinutes: 5, defaultUsd: 1000 })).toEqual({ alertPoints: 5, alertMinutes: 5, defaultUsd: 10 })
  })
})
