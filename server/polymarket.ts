// Read-only client for Polymarket's public APIs. No API key, no account, no orders.
//   Gamma (market metadata):  https://gamma-api.polymarket.com
//   CLOB  (prices, books):    https://clob.polymarket.com
import type { Outcome, Sample, WatchedMarket } from '../shared/types.ts'
import { shortLabel, utf8Bytes } from '../shared/format.ts'

export const GAMMA = 'https://gamma-api.polymarket.com'
export const CLOB = 'https://clob.polymarket.com'

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>

export type MarketRef = { eventSlug?: string; marketSlug?: string; slug?: string }

const SLUG = /^[a-z0-9][a-z0-9-]{1,200}$/

/**
 * Accepts a Polymarket URL or a bare slug:
 *   https://polymarket.com/event/<event>            → { eventSlug }
 *   https://polymarket.com/event/<event>/<market>   → { eventSlug, marketSlug }
 *   https://polymarket.com/market/<market>          → { marketSlug }
 *   https://polymarket.com/sports/.../<slug>, <slug> → { slug } (tried as market, then event)
 */
export function parseMarketRef(input: string): MarketRef | null {
  const raw = input.trim()
  if (!raw) return null
  let path: string[]
  if (/^https?:\/\//i.test(raw) || /^(www\.)?polymarket\.com\//i.test(raw)) {
    let u: URL
    try {
      u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`)
    } catch {
      return null
    }
    if (!/(^|\.)polymarket\.com$/i.test(u.hostname)) return null
    path = u.pathname.split('/').filter(Boolean).map(s => decodeURIComponent(s).toLowerCase())
  } else {
    path = [raw.toLowerCase()]
  }
  const ok = (s?: string) => (s && SLUG.test(s) ? s : undefined)
  const i = path.indexOf('event')
  if (i >= 0 && ok(path[i + 1])) {
    return { eventSlug: path[i + 1], marketSlug: ok(path[i + 2]) }
  }
  const j = path.indexOf('market')
  if (j >= 0 && ok(path[j + 1])) return { marketSlug: path[j + 1] }
  const last = ok(path[path.length - 1])
  return last ? { slug: last } : null
}

type GammaMarket = {
  id: string
  question: string
  slug: string
  outcomes: string
  clobTokenIds: string
  endDate?: string
  active?: boolean
  closed?: boolean
  volume24hr?: number
  bestBid?: number
  bestAsk?: number
  lastTradePrice?: number
  oneHourPriceChange?: number | null
  oneDayPriceChange?: number | null
  groupItemTitle?: string
  acceptingOrders?: boolean
  events?: { slug?: string }[]
}

export function toWatched(m: GammaMarket, now: number, eventSlug?: string): WatchedMarket | null {
  let labels: unknown
  let tokens: unknown
  try {
    labels = JSON.parse(m.outcomes)
    tokens = JSON.parse(m.clobTokenIds)
  } catch {
    return null
  }
  if (!Array.isArray(labels) || !Array.isArray(tokens) || labels.length !== 2 || tokens.length !== 2) return null
  const outcomes = [0, 1].map(i => ({ label: String(labels[i]), tokenId: String(tokens[i]) })) as [Outcome, Outcome]
  return {
    id: String(m.id),
    slug: m.slug,
    eventSlug: eventSlug ?? m.events?.[0]?.slug,
    question: m.question,
    short: label(m),
    outcomes,
    endDate: m.endDate,
    addedAt: now,
  }
}

/** Row label: the shortened question, or the group title (e.g. a candidate name) when the question is too long. */
function label(m: GammaMarket): string {
  const full = shortLabel(m.question, 500)
  const g = m.groupItemTitle ?? ''
  if (utf8Bytes(full) > 26 && g.length > 2 && /[a-z]{3}/i.test(g)) return shortLabel(g)
  return shortLabel(m.question)
}

export type MarketMeta = {
  id: string
  closed: boolean
  bestBid: number | null
  bestAsk: number | null
  change1h: number | null
  change24h: number | null
}

export class Polymarket {
  private readonly fetchFn: FetchFn
  private readonly timeoutMs: number
  constructor(fetchFn: FetchFn = fetch, timeoutMs = 10_000) {
    this.fetchFn = fetchFn
    this.timeoutMs = timeoutMs
  }

  private async json<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await this.fetchFn(url, {
      ...init,
      headers: { accept: 'application/json', ...(init?.body ? { 'content-type': 'application/json' } : {}) },
      signal: AbortSignal.timeout(this.timeoutMs),
    })
    if (!res.ok) throw new Error(`Polymarket HTTP ${res.status} for ${new URL(url).pathname}`)
    return (await res.json()) as T
  }

  /** Resolve a URL/slug to one watchable binary market. Events with several markets pick the most traded open one. */
  async resolve(input: string, now = Date.now()): Promise<WatchedMarket> {
    const ref = parseMarketRef(input)
    if (!ref) throw new Error('Not a Polymarket link or slug')
    const marketSlug = ref.marketSlug ?? ref.slug
    if (marketSlug) {
      const ms = await this.json<GammaMarket[]>(`${GAMMA}/markets?slug=${encodeURIComponent(marketSlug)}`)
      const w = ms[0] && toWatched(ms[0], now, ref.eventSlug)
      if (w) return w
    }
    const eventSlug = ref.eventSlug ?? ref.slug
    if (eventSlug) {
      const evs = await this.json<{ slug: string; markets?: GammaMarket[] }[]>(
        `${GAMMA}/events?slug=${encodeURIComponent(eventSlug)}`,
      )
      const ev = evs[0]
      const open = (ev?.markets ?? []).filter(m => m.active !== false && !m.closed)
      // Sports events carry hundreds of side markets (spreads, props); the game market shares the event slug.
      const main = open.find(m => m.slug === ev?.slug)
      const best = main ?? open.sort((a, b) => (b.volume24hr ?? 0) - (a.volume24hr ?? 0))[0]
      const w = best && toWatched(best, now, ev.slug)
      if (w) return w
    }
    throw new Error('No open market found for that link')
  }

  /** Metadata refresh for many markets at once (closed flag, 1h/24h change, best bid/ask of outcome 0). */
  async meta(ids: string[]): Promise<Map<string, MarketMeta>> {
    const out = new Map<string, MarketMeta>()
    if (ids.length === 0) return out
    const q = ids.map(id => `id=${encodeURIComponent(id)}`).join('&')
    const ms = await this.json<GammaMarket[]>(`${GAMMA}/markets?${q}&limit=${ids.length}`)
    for (const m of ms) {
      out.set(String(m.id), {
        id: String(m.id),
        closed: Boolean(m.closed),
        bestBid: num(m.bestBid),
        bestAsk: num(m.bestAsk),
        change1h: num(m.oneHourPriceChange),
        change24h: num(m.oneDayPriceChange),
      })
    }
    return out
  }

  /** Live midpoints for many tokens in one request. */
  async midpoints(tokenIds: string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>()
    if (tokenIds.length === 0) return out
    const body = JSON.stringify(tokenIds.map(token_id => ({ token_id })))
    const r = await this.json<Record<string, string>>(`${CLOB}/midpoints`, { method: 'POST', body })
    for (const [k, v] of Object.entries(r)) {
      const p = Number(v)
      if (Number.isFinite(p)) out.set(k, p)
    }
    return out
  }

  /** Best bid / best ask of one token, from its order book. */
  async top(tokenId: string): Promise<{ bid: number | null; ask: number | null }> {
    const b = await this.json<{ bids?: { price: string }[]; asks?: { price: string }[] }>(
      `${CLOB}/book?token_id=${encodeURIComponent(tokenId)}`,
    )
    return bestOf(b)
  }

  /** Price history of one token (seconds → ms), used to backfill alerts and sparklines at start. */
  async history(tokenId: string, interval: '1h' | '6h' | '1d' = '1d', fidelityMin = 1): Promise<Sample[]> {
    const r = await this.json<{ history?: { t: number; p: number }[] }>(
      `${CLOB}/prices-history?market=${encodeURIComponent(tokenId)}&interval=${interval}&fidelity=${fidelityMin}`,
    )
    return (r.history ?? []).filter(s => Number.isFinite(s.p)).map(s => ({ t: s.t * 1000, p: s.p }))
  }

  /** Most traded open markets right now, used to seed an empty watchlist. */
  async trending(limit = 5, now = Date.now()): Promise<WatchedMarket[]> {
    const ms = await this.json<GammaMarket[]>(
      `${GAMMA}/markets?active=true&closed=false&order=volume24hr&ascending=false&limit=${limit * 3}`,
    )
    const out: WatchedMarket[] = []
    for (const m of ms) {
      if (m.acceptingOrders === false) continue
      const last = m.lastTradePrice ?? 0.5
      if (last < 0.03 || last > 0.97) continue // effectively decided: nothing to glance at
      if (m.endDate && Date.parse(m.endDate) < now) continue
      const w = toWatched(m, now)
      if (w && !out.some(o => o.id === w.id)) out.push(w)
      if (out.length >= limit) break
    }
    return out
  }
}

export function bestOf(b: { bids?: { price: string }[]; asks?: { price: string }[] }): {
  bid: number | null
  ask: number | null
} {
  const bids = (b.bids ?? []).map(x => Number(x.price)).filter(Number.isFinite)
  const asks = (b.asks ?? []).map(x => Number(x.price)).filter(Number.isFinite)
  return { bid: bids.length ? Math.max(...bids) : null, ask: asks.length ? Math.min(...asks) : null }
}

function num(v: unknown): number | null {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}
