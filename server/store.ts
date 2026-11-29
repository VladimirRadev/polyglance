// Tiny JSON-file persistence (atomic write: temp file + rename). The file holds paper data only.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Alert, Portfolio, Settings, TradeIntent, WatchedMarket } from '../shared/types.ts'
import { newPortfolio } from './paper.ts'

export type Persisted = {
  version: 1
  watchlist: WatchedMarket[]
  portfolio: Portfolio
  alerts: Alert[]
  intents: TradeIntent[]
  settings: Settings
  telegram: { chatId?: number; offset?: number }
}

export const DEFAULT_SETTINGS: Settings = { alertPoints: 5, alertMinutes: 15, defaultUsd: 10 }

export function emptyState(settings: Partial<Settings> = {}): Persisted {
  return {
    version: 1,
    watchlist: [],
    portfolio: newPortfolio(),
    alerts: [],
    intents: [],
    settings: { ...DEFAULT_SETTINGS, ...settings },
    telegram: {},
  }
}

export interface Store {
  load(): Persisted | null
  save(s: Persisted): void
}

export class FileStore implements Store {
  private readonly path: string
  constructor(path: string) {
    this.path = path
  }
  load(): Persisted | null {
    try {
      const s = JSON.parse(readFileSync(this.path, 'utf8')) as Persisted
      return s && s.version === 1 ? s : null
    } catch {
      return null
    }
  }
  save(s: Persisted): void {
    mkdirSync(dirname(this.path), { recursive: true })
    const tmp = `${this.path}.tmp`
    writeFileSync(tmp, JSON.stringify(s, null, 1), { mode: 0o600 })
    renameSync(tmp, this.path)
  }
}

export class MemoryStore implements Store {
  data: Persisted | null = null
  load() {
    return this.data ? structuredClone(this.data) : null
  }
  save(s: Persisted) {
    this.data = structuredClone(s)
  }
}
