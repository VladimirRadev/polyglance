// Wires the pure UI model to a display and to the backend: polls snapshots, routes gestures, runs effects.
import type { Snapshot, TradeResult } from '../shared/types.ts'
import type { Api } from './api.ts'
import type { Page } from './glasses/page.ts'
import type { GlassesPort } from './glasses/port.ts'
import { initialUi, onResult, onSnapshot, primeSeen, update, type Effect, type Input, type Ui } from './ui/model.ts'
import { render } from './ui/view.ts'

export type AppApi = Pick<Api, 'snapshot' | 'trade' | 'close' | 'ack' | 'reject'>

export class App {
  ui: Ui = initialUi()
  snap: Snapshot | null = null
  private readonly display: GlassesPort
  private readonly api: AppApi
  private readonly now: () => number
  private lastPage = ''
  private timer: ReturnType<typeof setInterval> | null = null
  private exited = false
  /** Called after every render (the phone page uses it to refresh its panel). */
  onChange: (app: App) => void = () => {}

  constructor(display: GlassesPort, api: AppApi, now: () => number = Date.now) {
    this.display = display
    this.api = api
    this.now = now
    display.onInput(i => void this.input(i))
  }

  async start(pollMs = 2000) {
    await this.paint()
    await this.refresh()
    this.timer = setInterval(() => void this.refresh(), pollMs)
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  async refresh() {
    try {
      const snap = await this.api.snapshot()
      if (!this.snap) this.ui = primeSeen(this.ui, snap)
      this.snap = snap
    } catch {
      // keep the last snapshot; the header turns "offline" once it is stale
    }
    if (this.snap) this.ui = onSnapshot(this.ui, this.snap, this.now())
    await this.paint()
  }

  async input(i: Input) {
    if (!this.snap) return
    if (this.exited) {
      // The user stayed (cancelled the exit dialog) or reopened: any gesture brings the page back.
      this.exited = false
      this.lastPage = ''
      await this.paint()
      return
    }
    const step = update(this.ui, i, this.snap)
    this.ui = step.ui
    await this.paint()
    for (const e of step.effects) await this.run(e)
  }

  private async run(e: Effect) {
    if (!this.snap) return
    switch (e.type) {
      case 'trade': {
        const d = e.draft
        const r = await this.api
          .trade({
            marketId: d.marketId,
            outcome: d.outcome,
            usd: d.usd,
            source: d.origin === 'market' ? 'glasses' : d.origin,
            intentId: d.intentId,
          })
          .catch((err: Error): TradeResult => ({ ok: false, error: err.message }))
        await this.afterTrade(r)
        return
      }
      case 'close': {
        const r = await this.api.close(e.positionId).catch((err: Error): TradeResult => ({ ok: false, error: err.message }))
        await this.afterTrade(r)
        return
      }
      case 'ack':
        await this.api.ack(e.alertId).catch(() => {})
        return
      case 'reject':
        await this.api.reject(e.intentId).catch(() => {})
        return
      case 'exit':
        this.exited = true
        await this.display.exit()
        return
    }
  }

  private async afterTrade(r: TradeResult) {
    if (!this.snap) return
    try {
      this.snap = await this.api.snapshot()
    } catch {
      /* keep */
    }
    this.ui = onResult(this.ui, r, this.snap, this.now())
    await this.paint()
  }

  page(): Page {
    return render(this.ui, this.snap, this.now())
  }

  private async paint() {
    if (this.exited) return
    const page = this.page()
    const key = JSON.stringify(page)
    if (key !== this.lastPage) {
      this.lastPage = key
      await this.display.show(page)
    }
    this.onChange(this)
  }
}
