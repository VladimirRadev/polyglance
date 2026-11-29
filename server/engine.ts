// The backend core: watchlist, live price polling, move alerts, paper portfolio and trade intents.
// Every price comes from Polymarket's public read-only APIs; every trade is a paper trade.
import { randomBytes } from 'node:crypto'
import type {
  Alert,
  Fill,
  MarketView,
  OutcomeIndex,
  Sample,
  Settings,
  Snapshot,
  TradeIntent,
  TradeRequest,
  TradeResult,
  WatchedMarket,
} from '../shared/types.ts'
import { downsample } from '../shared/format.ts'
import { detectMove, mergeSamples, pushSample, type LastAlert } from './moves.ts'
import { buy, complement, sell, view } from './paper.ts'
import type { MarketMeta, Polymarket } from './polymarket.ts'
import { emptyState, type Persisted, type Store } from './store.ts'

export const MAX_WATCH = 12
const HISTORY_MS = 6 * 3600_000
const INTENT_TTL_MS = 5 * 60_000

export type EngineEvent =
  | { type: 'alert'; alert: Alert; market: WatchedMarket }
  | { type: 'fill'; fill: Fill; market: WatchedMarket | undefined; cashUsd: number }
  | { type: 'intent'; intent: TradeIntent; market: WatchedMarket }
  | { type: 'intent-resolved'; intent: TradeIntent; market: WatchedMarket | undefined }

export type EngineOptions = {
  pm: Pick<Polymarket, 'midpoints' | 'meta' | 'top' | 'history' | 'resolve' | 'trending'>
  store: Store
  now?: () => number
  settings?: Partial<Settings>
  /** Seed an empty watchlist with the most traded markets. */
  seedTrending?: number
  /** Links or slugs to seed an empty watchlist with (before trending). */
  seedRefs?: string[]
  log?: (msg: string) => void
}

export const newId = () => randomBytes(4).toString('hex')

export class Engine {
  state: Persisted
  private readonly pm: EngineOptions['pm']
  private readonly store: Store
  private readonly now: () => number
  private readonly log: (msg: string) => void
  private readonly seedTrending: number
  private readonly seedRefs: string[]
  private samples = new Map<string, Sample[]>()
  private meta = new Map<string, MarketMeta>()
  private lastAlert = new Map<string, LastAlert>()
  private listeners: ((e: EngineEvent) => void)[] = []
  private timer: ReturnType<typeof setInterval> | null = null
  private ticks = 0
  private ticking = false

  constructor(o: EngineOptions) {
    this.pm = o.pm
    this.store = o.store
    this.now = o.now ?? Date.now
    this.log = o.log ?? (() => {})
    this.seedTrending = o.seedTrending ?? 0
    this.seedRefs = o.seedRefs ?? []
    const loaded = o.store.load()
    this.state = loaded ?? emptyState(o.settings)
    if (loaded && o.settings) this.state.settings = { ...loaded.settings, ...o.settings }
  }

  on(fn: (e: EngineEvent) => void): () => void {
    this.listeners.push(fn)
    return () => {
      this.listeners = this.listeners.filter(l => l !== fn)
    }
  }

  private emit(e: EngineEvent) {
    for (const l of this.listeners) {
      try {
        l(e)
      } catch (err) {
        this.log(`listener error: ${(err as Error).message}`)
      }
    }
  }

  private persist() {
    this.store.save(this.state)
  }

  /** Persist state changed from outside (Telegram link and offset). */
  save() {
    this.persist()
  }

  market(id: string): WatchedMarket | undefined {
    return this.state.watchlist.find(m => m.id === id)
  }

  /** Find a watched market by list number (1-based), id, slug or a slug/URL fragment. */
  findMarket(ref: string): WatchedMarket | undefined {
    const r = ref.trim().toLowerCase()
    const n = Number(r)
    if (Number.isInteger(n) && n >= 1 && n <= this.state.watchlist.length) return this.state.watchlist[n - 1]
    return this.state.watchlist.find(
      m => m.id === r || m.slug === r || m.eventSlug === r || (r.length > 3 && r.includes(m.slug)),
    )
  }

  async start(pollMs: number) {
    if (this.state.watchlist.length === 0 && this.seedRefs.length > 0) {
      for (const ref of this.seedRefs) {
        try {
          const m = await this.pm.resolve(ref, this.now())
          if (!this.state.watchlist.some(x => x.id === m.id)) this.state.watchlist.push(m)
        } catch (e) {
          this.log(`seed ${ref}: ${(e as Error).message}`)
        }
      }
      this.persist()
    }
    if (this.state.watchlist.length === 0 && this.seedTrending > 0) {
      try {
        this.state.watchlist = await this.pm.trending(this.seedTrending, this.now())
        this.persist()
        this.log(`seeded watchlist with ${this.state.watchlist.length} trending markets`)
      } catch (e) {
        this.log(`seed failed: ${(e as Error).message}`)
      }
    }
    await Promise.all(this.state.watchlist.map(m => this.backfill(m)))
    await this.tick()
    this.timer = setInterval(() => void this.tick(), pollMs)
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private async backfill(m: WatchedMarket) {
    try {
      const h = await this.pm.history(m.outcomes[0].tokenId, '1d', 1)
      const now = this.now()
      this.samples.set(m.id, mergeSamples(this.samples.get(m.id) ?? [], h, HISTORY_MS, now))
    } catch (e) {
      this.log(`history ${m.slug}: ${(e as Error).message}`)
    }
  }

  /** One polling round: live midpoints for every watched market, metadata every 6th round, then alerts. */
  async tick(): Promise<void> {
    if (this.ticking) return
    this.ticking = true
    try {
      const wl = this.state.watchlist
      if (wl.length === 0) return
      if (this.ticks % 6 === 0) {
        try {
          this.meta = await this.pm.meta(wl.map(m => m.id))
        } catch (e) {
          this.log(`meta: ${(e as Error).message}`)
        }
      }
      this.ticks++
      const mids = await this.midpoints(wl.map(m => m.outcomes[0].tokenId))
      const now = this.now()
      for (const m of wl) {
        const p = mids.get(m.outcomes[0].tokenId)
        if (p === undefined) continue
        this.samples.set(m.id, pushSample(this.samples.get(m.id) ?? [], { t: now, p }, HISTORY_MS))
      }
      this.checkAlerts(now)
      this.expireIntents(now)
    } catch (e) {
      this.log(`tick: ${(e as Error).message}`)
    } finally {
      this.ticking = false
    }
  }

  /** Price a newly added market at once, without waiting for the next polling round. */
  private async pollOne(m: WatchedMarket) {
    try {
      const p = (await this.pm.midpoints([m.outcomes[0].tokenId])).get(m.outcomes[0].tokenId)
      if (p !== undefined) this.samples.set(m.id, pushSample(this.samples.get(m.id) ?? [], { t: this.now(), p }, HISTORY_MS))
    } catch (e) {
      this.log(`price ${m.slug}: ${(e as Error).message}`)
    }
  }

  /** One batch request; if the batch fails (e.g. one book was just cleared at kick-off), ask token by token. */
  private async midpoints(tokens: string[]): Promise<Map<string, number>> {
    try {
      return await this.pm.midpoints(tokens)
    } catch (e) {
      this.log(`midpoints batch: ${(e as Error).message}; retrying one by one`)
      const out = new Map<string, number>()
      for (const t of tokens) {
        try {
          for (const [k, v] of await this.pm.midpoints([t])) out.set(k, v)
        } catch {
          // this market has no price right now; skip it this round
        }
      }
      return out
    }
  }

  private checkAlerts(now: number) {
    const { alertPoints, alertMinutes } = this.state.settings
    for (const m of this.state.watchlist) {
      if (this.meta.get(m.id)?.closed) continue
      const mv = detectMove(this.samples.get(m.id) ?? [], now, alertMinutes * 60_000, alertPoints, this.lastAlert.get(m.id))
      if (!mv) continue
      const alert: Alert = {
        id: newId(),
        marketId: m.id,
        fromPrice: mv.fromPrice,
        toPrice: mv.toPrice,
        deltaPts: mv.deltaPts,
        windowMin: alertMinutes,
        at: now,
        acked: false,
      }
      this.lastAlert.set(m.id, { at: now, price: mv.toPrice })
      // Only the newest alert per market stays active; older ones are superseded.
      this.state.alerts = [...this.state.alerts.map(a => (a.marketId === m.id ? { ...a, acked: true } : a)), alert].slice(-50)
      this.persist()
      this.log(`alert ${m.short} ${mv.deltaPts > 0 ? '+' : ''}${mv.deltaPts} pts`)
      this.emit({ type: 'alert', alert, market: m })
    }
  }

  private expireIntents(now: number) {
    let changed = false
    this.state.intents = this.state.intents.map(i => {
      if (i.status === 'pending' && now - i.createdAt > INTENT_TTL_MS) {
        changed = true
        const out: TradeIntent = { ...i, status: 'expired' }
        this.emit({ type: 'intent-resolved', intent: out, market: this.market(i.marketId) })
        return out
      }
      return i
    })
    if (changed) this.persist()
  }

  mid(marketId: string, outcome: OutcomeIndex): number | null {
    const s = this.samples.get(marketId)
    const p0 = s && s.length ? s[s.length - 1].p : null
    return outcome === 0 ? p0 : complement(p0)
  }

  marketView(m: WatchedMarket, now: number): MarketView {
    const s = this.samples.get(m.id) ?? []
    const cur = s.length ? s[s.length - 1] : null
    const meta = this.meta.get(m.id)
    const hourAgo = nearest(s, now - 3600_000)
    const change1h =
      cur && hourAgo && Math.abs(hourAgo.t - (now - 3600_000)) < 10 * 60_000 ? cur.p - hourAgo.p : (meta?.change1h ?? null)
    const recent = s.filter(x => x.t >= now - 60 * 60_000).map(x => x.p)
    return {
      ...m,
      price: cur ? cur.p : null,
      bid: meta?.bestBid ?? null,
      ask: meta?.bestAsk ?? null,
      change1h,
      change24h: meta?.change24h ?? null,
      spark: downsample(recent, 24),
      closed: meta?.closed ?? false,
      updatedAt: cur ? cur.t : null,
    }
  }

  snapshot(telegram = { enabled: false, linked: false }): Snapshot {
    const now = this.now()
    return {
      now,
      markets: this.state.watchlist.map(m => this.marketView(m, now)),
      portfolio: view(this.state.portfolio, (id, o) => this.mid(id, o)),
      alerts: this.state.alerts.filter(a => !a.acked && now - a.at < 30 * 60_000),
      intents: this.state.intents.filter(i => i.status === 'pending'),
      settings: this.state.settings,
      telegram,
    }
  }

  async watch(ref: string): Promise<WatchedMarket> {
    const m = await this.pm.resolve(ref, this.now())
    const dup = this.state.watchlist.find(x => x.id === m.id)
    if (dup) return dup
    if (this.state.watchlist.length >= MAX_WATCH) throw new Error(`Watchlist is full (${MAX_WATCH})`)
    this.state.watchlist = [...this.state.watchlist, m]
    this.persist()
    await this.backfill(m)
    await this.pollOne(m)
    return m
  }

  unwatch(id: string): boolean {
    const before = this.state.watchlist.length
    this.state.watchlist = this.state.watchlist.filter(m => m.id !== id)
    this.state.alerts = this.state.alerts.map(a => (a.marketId === id ? { ...a, acked: true } : a))
    this.samples.delete(id)
    this.persist()
    return this.state.watchlist.length < before
  }

  /** Paper buy at the live best ask of the chosen outcome. */
  async trade(req: TradeRequest): Promise<TradeResult> {
    const m = this.market(req.marketId)
    if (!m) return { ok: false, error: 'Market is not on the watchlist' }
    if (req.outcome !== 0 && req.outcome !== 1) return { ok: false, error: 'Bad outcome' }
    if (req.intentId) {
      const it = this.state.intents.find(i => i.id === req.intentId)
      if (!it || it.status !== 'pending') return { ok: false, error: 'This request is no longer pending' }
    }
    let ask: number | null
    try {
      ask = (await this.pm.top(m.outcomes[req.outcome].tokenId)).ask
    } catch (e) {
      return { ok: false, error: `Price unavailable: ${(e as Error).message}` }
    }
    if (ask === null) return { ok: false, error: 'No ask price in the book' }
    const r = buy(this.state.portfolio, {
      marketId: m.id,
      outcome: req.outcome,
      usd: req.usd,
      price: ask,
      now: this.now(),
      source: req.source,
      id: newId(),
    })
    if (!r.ok) return r
    this.state.portfolio = r.portfolio
    if (req.intentId) this.resolveIntent(req.intentId, 'confirmed')
    this.persist()
    this.emit({ type: 'fill', fill: r.value, market: m, cashUsd: r.portfolio.cashUsd })
    return { ok: true, fill: r.value, cashUsd: r.portfolio.cashUsd }
  }

  /** Close a paper position at the live best bid. */
  async close(positionId: string, source: Fill['source'] = 'glasses'): Promise<TradeResult> {
    const pos = this.state.portfolio.positions.find(p => p.id === positionId)
    if (!pos) return { ok: false, error: 'Position not found' }
    const m = this.market(pos.marketId)
    let bid: number | null = null
    try {
      if (m) bid = (await this.pm.top(m.outcomes[pos.outcome].tokenId)).bid
    } catch (e) {
      return { ok: false, error: `Price unavailable: ${(e as Error).message}` }
    }
    if (bid === null) return { ok: false, error: 'No bid price in the book' }
    const r = sell(this.state.portfolio, positionId, bid, this.now(), source, newId())
    if (!r.ok) return r
    this.state.portfolio = r.portfolio
    this.persist()
    this.emit({ type: 'fill', fill: r.value, market: m, cashUsd: r.portfolio.cashUsd })
    return { ok: true, fill: r.value, cashUsd: r.portfolio.cashUsd }
  }

  /** A trade proposed outside the glasses; it waits for a tap on the glasses. */
  propose(marketId: string, outcome: OutcomeIndex, usd: number): TradeIntent {
    const m = this.market(marketId)
    if (!m) throw new Error('Market is not on the watchlist')
    // One pending request at a time keeps the glasses flow unambiguous.
    for (const i of this.state.intents) if (i.status === 'pending') this.resolveIntent(i.id, 'expired')
    const intent: TradeIntent = { id: newId(), marketId, outcome, usd, source: 'telegram', createdAt: this.now(), status: 'pending' }
    this.state.intents = [...this.state.intents, intent].slice(-50)
    this.persist()
    this.emit({ type: 'intent', intent, market: m })
    return intent
  }

  resolveIntent(id: string, status: 'confirmed' | 'rejected' | 'expired'): boolean {
    const it = this.state.intents.find(i => i.id === id)
    if (!it || it.status !== 'pending') return false
    const out: TradeIntent = { ...it, status }
    this.state.intents = this.state.intents.map(i => (i.id === id ? out : i))
    this.persist()
    this.emit({ type: 'intent-resolved', intent: out, market: this.market(it.marketId) })
    return true
  }

  ackAlert(id: string): boolean {
    const a = this.state.alerts.find(x => x.id === id)
    if (!a) return false
    this.state.alerts = this.state.alerts.map(x => (x.id === id ? { ...x, acked: true } : x))
    this.persist()
    return true
  }

  setSettings(s: Partial<Settings>) {
    const n = { ...this.state.settings }
    if (s.alertPoints !== undefined && s.alertPoints >= 0.5 && s.alertPoints <= 50) n.alertPoints = s.alertPoints
    if (s.alertMinutes !== undefined && s.alertMinutes >= 1 && s.alertMinutes <= 240) n.alertMinutes = s.alertMinutes
    if (s.defaultUsd !== undefined && s.defaultUsd >= 1 && s.defaultUsd <= 100) n.defaultUsd = s.defaultUsd
    this.state.settings = n
    this.persist()
    return n
  }

  /** Test/replay hook: feed a sample directly. */
  ingest(marketId: string, s: Sample) {
    this.samples.set(marketId, pushSample(this.samples.get(marketId) ?? [], s, HISTORY_MS))
    this.checkAlerts(s.t)
  }
}

function nearest(s: Sample[], t: number): Sample | null {
  let best: Sample | null = null
  for (const x of s) if (!best || Math.abs(x.t - t) < Math.abs(best.t - t)) best = x
  return best
}
