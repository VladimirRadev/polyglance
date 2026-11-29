// Client for the PolyGlance backend. Same origin by default (Vite proxies /api in dev);
// set VITE_API_BASE for a hosted backend and whitelist that origin in app.json.
import type { OutcomeIndex, Snapshot, TradeResult, TradeSource, WatchedMarket } from '../shared/types.ts'

export class Api {
  private readonly base: string
  constructor(base = '') {
    this.base = base.replace(/\/$/, '')
  }

  private async req<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${this.base}${path}`, {
      ...init,
      headers: init?.body ? { 'content-type': 'application/json' } : undefined,
    })
    const j = (await res.json().catch(() => ({}))) as T & { error?: string }
    if (!res.ok && !(j && typeof j === 'object' && 'ok' in j)) throw new Error(j.error ?? `HTTP ${res.status}`)
    return j
  }

  snapshot() {
    return this.req<Snapshot>('/api/snapshot')
  }
  trade(t: { marketId: string; outcome: OutcomeIndex; usd: number; source: TradeSource; intentId?: string }) {
    return this.req<TradeResult>('/api/trade', { method: 'POST', body: JSON.stringify(t) })
  }
  close(positionId: string) {
    return this.req<TradeResult>('/api/close', { method: 'POST', body: JSON.stringify({ positionId }) })
  }
  ack(alertId: string) {
    return this.req<{ ok: boolean }>(`/api/alerts/${encodeURIComponent(alertId)}/ack`, { method: 'POST' })
  }
  reject(intentId: string) {
    return this.req<{ ok: boolean }>(`/api/intents/${encodeURIComponent(intentId)}/reject`, { method: 'POST' })
  }
  watch(ref: string) {
    return this.req<{ ok?: boolean; market?: WatchedMarket; error?: string }>('/api/watch', {
      method: 'POST',
      body: JSON.stringify({ ref }),
    })
  }
  unwatch(id: string) {
    return this.req<{ ok: boolean }>(`/api/watch/${encodeURIComponent(id)}`, { method: 'DELETE' })
  }
  settings(s: { alertPoints?: number; alertMinutes?: number; defaultUsd?: number }) {
    return this.req('/api/settings', { method: 'POST', body: JSON.stringify(s) })
  }
}
