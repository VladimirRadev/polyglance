import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { MarketView, Snapshot, WatchedMarket } from '../shared/types.ts'
import { newPortfolio, view } from '../server/paper.ts'

export const fixture = (name: string) => JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8'))

export function market(id: string, over: Partial<WatchedMarket> = {}): WatchedMarket {
  return {
    id,
    slug: `slug-${id}`,
    question: `Will market ${id} resolve Yes?`,
    short: `Market ${id}`,
    outcomes: [
      { label: 'Yes', tokenId: `t${id}y` },
      { label: 'No', tokenId: `t${id}n` },
    ],
    addedAt: 0,
    ...over,
  }
}

export function marketView(id: string, price: number, over: Partial<MarketView> = {}): MarketView {
  return {
    ...market(id),
    price,
    bid: price - 0.01,
    ask: price + 0.01,
    change1h: 0.02,
    change24h: -0.05,
    spark: [0.4, 0.42, 0.45, price],
    closed: false,
    updatedAt: 1_000,
    ...over,
  }
}

export function snapshot(over: Partial<Snapshot> = {}): Snapshot {
  return {
    now: 1_000_000,
    markets: [marketView('1', 0.44), marketView('2', 0.7, { outcomes: [{ label: 'Kansas', tokenId: 'k' }, { label: 'Oklahoma State', tokenId: 'o' }] })],
    portfolio: view(newPortfolio(), () => null),
    alerts: [],
    intents: [],
    settings: { alertPoints: 5, alertMinutes: 15, defaultUsd: 10 },
    telegram: { enabled: false, linked: false },
    ...over,
  }
}

/** A fetch stand-in that answers by URL substring. */
export function fakeFetch(routes: [RegExp, (url: string, init?: RequestInit) => unknown][]) {
  const calls: string[] = []
  const fn = async (url: string, init?: RequestInit) => {
    calls.push(url)
    for (const [re, h] of routes) {
      if (re.test(url)) {
        const body = h(url, init)
        return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
      }
    }
    return new Response('{"error":"no route"}', { status: 404 })
  }
  return { fn, calls }
}
