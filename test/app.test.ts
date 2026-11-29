import { describe, expect, it } from 'vitest'
import { App, type AppApi } from '../src/app.ts'
import type { Page } from '../src/glasses/page.ts'
import type { GlassesPort } from '../src/glasses/port.ts'
import type { Input } from '../src/ui/model.ts'
import type { Snapshot, TradeResult } from '../shared/types.ts'
import { snapshot } from './helpers.ts'

class FakeDisplay implements GlassesPort {
  pages: Page[] = []
  cb: (i: Input) => void = () => {}
  exits = 0
  async show(p: Page) {
    this.pages.push(p)
  }
  onInput(cb: (i: Input) => void) {
    this.cb = cb
  }
  async exit() {
    this.exits++
  }
  body() {
    return this.pages.at(-1)!.boxes[1].content
  }
}

describe('App controller', () => {
  it('runs the glance → tap → confirm → paper fill loop against the API', async () => {
    let snap: Snapshot = snapshot()
    const trades: unknown[] = []
    const api: AppApi = {
      snapshot: async () => snap,
      trade: async t => {
        trades.push(t)
        return { ok: true, cashUsd: 990, fill: { id: 'f', kind: 'buy', marketId: t.marketId, outcome: t.outcome, shares: 22.22, price: 0.45, usd: t.usd, at: 1, source: t.source } } satisfies TradeResult
      },
      close: async () => ({ ok: false, error: 'x' }),
      ack: async () => ({ ok: true }),
      reject: async () => ({ ok: true }),
    }
    const d = new FakeDisplay()
    const app = new App(d, api, () => snap.now)
    await app.refresh()
    expect(d.body()).toContain('Market 1')
    await app.input({ type: 'tap' })
    expect(d.body()).toContain('Paper buy Yes $10')
    await app.input({ type: 'tap' })
    expect(d.body()).toContain('CONFIRM PAPER TRADE')
    await app.input({ type: 'tap' })
    expect(trades).toEqual([{ marketId: '1', outcome: 0, usd: 10, source: 'glasses', intentId: undefined }])
    expect(d.body()).toContain('FILLED (paper)')
    expect(d.body()).toContain('Bought Yes $10.00 at 45.0%')

    // unchanged snapshots do not re-send identical pages to the glasses
    const n = d.pages.length
    await app.refresh()
    expect(d.pages.length).toBe(n)

    // double-tap on home → host exit dialog
    snap = { ...snap }
    await app.input({ type: 'tap' })
    await app.input({ type: 'double' })
    await app.input({ type: 'double' })
    expect(d.exits).toBe(1)
    const shown = d.pages.length
    await app.refresh() // nothing is drawn while the host exit dialog is up
    expect(d.pages.length).toBe(shown)
    await app.input({ type: 'tap' }) // the user stayed: the page comes back unchanged
    expect(d.pages.length).toBe(shown + 1)
    expect(d.body()).toContain('Market 1')
  })
})
