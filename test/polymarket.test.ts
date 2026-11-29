import { describe, expect, it } from 'vitest'
import { bestOf, parseMarketRef, Polymarket } from '../server/polymarket.ts'
import { fakeFetch, fixture } from './helpers.ts'

describe('parseMarketRef', () => {
  it('reads event, market and sports links and bare slugs', () => {
    expect(parseMarketRef('https://polymarket.com/event/fed-decision-in-december')).toEqual({ eventSlug: 'fed-decision-in-december', marketSlug: undefined })
    expect(parseMarketRef('https://polymarket.com/event/fed/will-the-fed-cut?tid=1')).toEqual({ eventSlug: 'fed', marketSlug: 'will-the-fed-cut' })
    expect(parseMarketRef('polymarket.com/market/some-market')).toEqual({ marketSlug: 'some-market' })
    expect(parseMarketRef('https://polymarket.com/sports/nba/games/nba-bkn-cha-2026-11-28')).toEqual({ slug: 'nba-bkn-cha-2026-11-28' })
    expect(parseMarketRef('cfb-kan-okst-2026-11-28')).toEqual({ slug: 'cfb-kan-okst-2026-11-28' })
  })

  it('rejects other hosts and junk', () => {
    expect(parseMarketRef('https://evil.example.com/event/x')).toBeNull()
    expect(parseMarketRef('')).toBeNull()
    expect(parseMarketRef('../../etc/passwd')).toBeNull()
    expect(parseMarketRef('a b c')).toBeNull()
  })
})

describe('Polymarket client (recorded fixtures)', () => {
  const gammaMarket = fixture('gamma-market-by-slug.json')
  const gammaEvent = fixture('gamma-event-by-slug.json')
  const sports = fixture('gamma-sports-market.json')

  it('resolves a market slug to a binary market with both token ids', async () => {
    const f = fakeFetch([[/\/markets\?slug=/, () => gammaMarket]])
    const m = await new Polymarket(f.fn).resolve('will-the-fed-decrease-interest-rates-by-25-bps-after-the-december-2026-meeting-20260729232808634', 5)
    expect(m.id).toBe('3215006')
    expect(m.outcomes.map(o => o.label)).toEqual(['Yes', 'No'])
    expect(m.outcomes[0].tokenId).toMatch(/^\d{20,}$/)
    expect(m.addedAt).toBe(5)
  })

  it('resolves an event link to its most traded open market', async () => {
    const f = fakeFetch([
      [/\/markets\?slug=/, () => []],
      [/\/events\?slug=/, () => gammaEvent],
    ])
    const m = await new Polymarket(f.fn).resolve('https://polymarket.com/event/fed-decision-in-december-20260729232808632')
    const open = gammaEvent[0].markets.filter((x: { closed: boolean }) => !x.closed)
    const top = open.sort((a: { volume24hr: number }, b: { volume24hr: number }) => b.volume24hr - a.volume24hr)[0]
    expect(m.id).toBe(top.id)
    expect(m.eventSlug).toBe('fed-decision-in-december-20260729232808632')
  })

  it('keeps non Yes/No outcome labels (sports)', async () => {
    const f = fakeFetch([[/\/markets\?slug=/, () => sports]])
    const m = await new Polymarket(f.fn).resolve('cfb-kan-okst-2026-11-28')
    expect(m.outcomes.map(o => o.label)).toEqual(['Kansas', 'Oklahoma State'])
    expect(m.short).toBe('Kansas v Oklahoma State')
  })

  it('fails clearly when nothing matches', async () => {
    const f = fakeFetch([
      [/\/markets\?slug=/, () => []],
      [/\/events\?slug=/, () => []],
    ])
    await expect(new Polymarket(f.fn).resolve('nope-nope')).rejects.toThrow('No open market')
  })

  it('reads midpoints, book tops and history', async () => {
    const f = fakeFetch([
      [/\/midpoints/, () => fixture('clob-midpoints.json')],
      [/\/book\?/, () => fixture('clob-book.json')],
      [/\/prices-history/, () => fixture('clob-history.json')],
    ])
    const pm = new Polymarket(f.fn)
    const mids = await pm.midpoints(['77367448845023382525249480243608609306658725883285195065573683809293972009019'])
    expect(mids.get('77367448845023382525249480243608609306658725883285195065573683809293972009019')).toBeCloseTo(0.0015)
    const top = await pm.top('x')
    expect(top.bid).toBeLessThan(top.ask!)
    const h = await pm.history('x')
    expect(h.length).toBeGreaterThan(10)
    expect(h[0].t).toBeGreaterThan(1e12) // converted to ms
  })

  it('picks best bid/ask regardless of book order', () => {
    expect(bestOf({ bids: [{ price: '0.40' }, { price: '0.43' }], asks: [{ price: '0.50' }, { price: '0.44' }] })).toEqual({ bid: 0.43, ask: 0.44 })
    expect(bestOf({})).toEqual({ bid: null, ask: null })
  })
})
