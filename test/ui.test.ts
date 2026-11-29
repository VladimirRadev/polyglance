import { describe, expect, it } from 'vitest'
import type { Alert, Snapshot, TradeIntent } from '../shared/types.ts'
import { utf8Bytes } from '../shared/format.ts'
import { validate } from '../src/glasses/page.ts'
import { initialUi, onResult, onSnapshot, primeSeen, update, type Input, type Ui } from '../src/ui/model.ts'
import { render, windowRows } from '../src/ui/view.ts'
import { marketView, snapshot } from './helpers.ts'

const tap: Input = { type: 'tap' }
const dbl: Input = { type: 'double' }
const up: Input = { type: 'up' }
const down: Input = { type: 'down' }

function run(ui: Ui, snap: Snapshot, ...inputs: Input[]) {
  const effects = []
  for (const i of inputs) {
    const s = update(ui, i, snap)
    ui = s.ui
    effects.push(...s.effects)
  }
  return { ui, effects }
}

const alert = (over: Partial<Alert> = {}): Alert => ({
  id: 'a1',
  marketId: '2',
  fromPrice: 0.62,
  toPrice: 0.7,
  deltaPts: 8,
  windowMin: 15,
  at: 999_000,
  acked: false,
  ...over,
})

describe('glasses UI model', () => {
  const snap = snapshot()

  it('home → market → confirm → trade is tap, tap, tap', () => {
    const r = run(initialUi(), snap, tap, tap, tap)
    expect(r.effects).toEqual([{ type: 'trade', draft: { marketId: '1', outcome: 0, usd: 10, origin: 'market' } }])
    expect(r.ui.screen.kind).toBe('busy')
  })

  it('swipes move the cursor (wrapping) and pick the other side', () => {
    const r = run(initialUi(), snap, down, tap, down, tap)
    expect(r.ui.screen).toMatchObject({ kind: 'confirm', draft: { marketId: '2', outcome: 1 } })
    expect(run(initialUi(), snap, up).ui.screen).toEqual({ kind: 'home', cursor: 2 }) // wraps to "Portfolio"
  })

  it('swipes on a confirm card change the ticket size; double-tap cancels', () => {
    let r = run(initialUi(), snap, tap, tap, up, up)
    expect(r.ui.screen).toMatchObject({ kind: 'confirm', draft: { usd: 50 } })
    r = run(r.ui, snap, down, down, down, down)
    expect(r.ui.screen).toMatchObject({ kind: 'confirm', draft: { usd: 5 } })
    r = run(r.ui, snap, dbl)
    expect(r.ui.screen).toMatchObject({ kind: 'market', marketId: '1' })
    expect(r.effects).toEqual([])
  })

  it('double-tap on home asks the host to exit', () => {
    expect(run(initialUi(), snap, dbl).effects).toEqual([{ type: 'exit' }])
  })

  it('a new alert pops up and its default action follows the move', () => {
    const s = snapshot({ alerts: [alert()] })
    let ui = onSnapshot(initialUi(), s, 1_000_000)
    expect(ui.screen.kind).toBe('alert')
    const r = run(ui, s, tap)
    expect(r.effects).toContainEqual({ type: 'ack', alertId: 'a1' })
    expect(r.ui.screen).toMatchObject({ kind: 'confirm', draft: { marketId: '2', outcome: 0, origin: 'alert' } })
    // a falling market defaults to the other side
    const down8 = snapshot({ alerts: [alert({ id: 'a2', deltaPts: -8 })] })
    ui = onSnapshot(initialUi(), down8, 1_000_000)
    expect(run(ui, down8, tap).ui.screen).toMatchObject({ kind: 'confirm', draft: { outcome: 1 } })
    // the same alert does not pop twice
    const back = run(ui, down8, dbl).ui
    expect(onSnapshot(back, down8, 1_000_000).screen.kind).toBe('home')
  })

  it('alerts never interrupt a confirm card', () => {
    const r = run(initialUi(), snap, tap, tap)
    const ui = onSnapshot(r.ui, snapshot({ alerts: [alert()] }), 1_000_000)
    expect(ui.screen.kind).toBe('confirm')
  })

  it('a Telegram request opens a confirm card; double-tap rejects it', () => {
    const intent: TradeIntent = { id: 'i1', marketId: '2', outcome: 1, usd: 25, source: 'telegram', createdAt: 1, status: 'pending' }
    const s = snapshot({ intents: [intent] })
    const ui = onSnapshot(initialUi(), s, 1_000_000)
    expect(ui.screen).toMatchObject({ kind: 'confirm', draft: { intentId: 'i1', usd: 25, outcome: 1, origin: 'telegram' } })
    expect(run(ui, s, tap).effects).toEqual([{ type: 'trade', draft: expect.objectContaining({ intentId: 'i1' }) }])
    const r = run(ui, s, dbl)
    expect(r.effects).toEqual([{ type: 'reject', intentId: 'i1' }])
    expect(r.ui.screen.kind).toBe('home')
    // the request expires elsewhere → the card closes itself
    const gone = onSnapshot(ui, snapshot(), 1_000_000)
    expect(gone.screen).toMatchObject({ kind: 'toast', title: 'REQUEST CLOSED' })
  })

  it('shows a toast after a fill and returns on tap or timeout', () => {
    const busy = run(initialUi(), snap, tap, tap, tap).ui
    const done = onResult(busy, { ok: true, cashUsd: 990, fill: { id: 'f', kind: 'buy', marketId: '1', outcome: 0, shares: 22.2, price: 0.45, usd: 10, at: 1, source: 'glasses' } }, snap, 0)
    expect(done.screen).toMatchObject({ kind: 'toast', title: 'FILLED (paper)' })
    expect(run(done, snap, tap).ui.screen).toMatchObject({ kind: 'market', marketId: '1' })
    expect(onSnapshot(done, snap, 10_000).screen).toMatchObject({ kind: 'market' })
    const fail = onResult(busy, { ok: false, error: 'No ask price in the book' }, snap, 0)
    expect(fail.screen).toMatchObject({ kind: 'toast', title: 'NOT FILLED', lines: ['No ask price in the book'] })
  })

  it('portfolio → close position → close effect', () => {
    const pf = { ...snap.portfolio, positions: [{ id: 'p1', marketId: '1', outcome: 0 as const, shares: 20, costUsd: 10, entryPrice: 0.5, openedAt: 1, source: 'glasses' as const, markPrice: 0.6, valueUsd: 12, pnlUsd: 2, pnlPct: 0.2 }] }
    const s = snapshot({ portfolio: pf })
    const r = run(initialUi(), s, up, tap, tap, tap)
    expect(r.effects).toEqual([{ type: 'close', positionId: 'p1' }])
  })

  it('only the newest open alert pops at start-up', () => {
    const s = snapshot({ alerts: [alert({ id: 'old' }), alert({ id: 'new' })] })
    const ui = onSnapshot(primeSeen(initialUi(), s), s, 1_000_000)
    expect(ui.screen).toMatchObject({ kind: 'alert', alert: { id: 'new' } })
  })
})

describe('glasses pages', () => {
  const pf = { ...snapshot().portfolio, positions: [{ id: 'p1', marketId: '2', outcome: 1 as const, shares: 20, costUsd: 10, entryPrice: 0.5, openedAt: 1, source: 'glasses' as const, markPrice: 0.6, valueUsd: 12, pnlUsd: 2, pnlPct: 0.2 }] }
  const many = snapshot({ markets: Array.from({ length: 12 }, (_, i) => marketView(String(i + 1), 0.1 + i * 0.07)), portfolio: pf })
  const s = snapshot({ portfolio: pf })
  const screens: Ui['screen'][] = [
    { kind: 'home', cursor: 0 },
    { kind: 'home', cursor: 11 },
    { kind: 'market', marketId: '2', cursor: 1 },
    { kind: 'alert', alert: alert(), cursor: 0 },
    { kind: 'confirm', draft: { marketId: '2', outcome: 1, usd: 25, origin: 'telegram', intentId: 'x' }, back: { kind: 'home', cursor: 0 } },
    { kind: 'portfolio', cursor: 0 },
    { kind: 'close', positionId: 'p1', back: { kind: 'portfolio', cursor: 0 } },
    { kind: 'busy', text: 'Placing paper trade…', back: { kind: 'home', cursor: 0 } },
    { kind: 'toast', title: 'FILLED (paper)', lines: ['a', 'b'], until: 0, back: { kind: 'home', cursor: 0 } },
  ]

  it('every screen respects the G2 container limits', () => {
    for (const sc of screens) {
      for (const sn of [s, many]) {
        const page = render({ ...initialUi(), screen: sc }, sn, sn.now)
        expect(validate(page), sc.kind).toEqual([])
        expect(page.layout).toBe('frame-v1') // one layout ⇒ in-place updates, no rebuild flicker
        for (const line of page.boxes[1].content.split('\n')) expect(utf8Bytes(line), line).toBeLessThan(100)
      }
    }
    expect(validate(render(initialUi(), null, 0))).toEqual([])
  })

  it('home shows odds, 1h move and the cursor; long lists scroll', () => {
    const page = render(initialUi(), s, s.now)
    const body = page.boxes[1].content.split('\n')
    expect(body[0]).toBe('▶  44%  ▲2.0  Market 1')
    expect(body.at(-1)).toMatch(/Paper portfolio\s+\$1,000\.00/)
    const long = render({ ...initialUi(), screen: { kind: 'home', cursor: 11 } }, many, many.now)
    expect(long.boxes[1].content.split('\n')).toHaveLength(6)
    expect(long.boxes[1].content).toContain('▶')
    expect(windowRows([1, 2, 3, 4, 5, 6, 7, 8], 7, 6)).toEqual({ start: 2, items: [3, 4, 5, 6, 7, 8] })
  })

  it('confirm card states side, amount, price and payout', () => {
    const page = render({ ...initialUi(), screen: screens[4] }, s, s.now)
    const body = page.boxes[1].content
    expect(body).toContain('FROM TELEGRAM · CONFIRM PAPER TRADE')
    expect(body).toContain('Buy Oklahoma State   $25.00')
    expect(body).toMatch(/at ~31% · ≈\d+\.\d shares · pays \$\d+\.\d\d if/)
  })

  it('header flags a stale feed', () => {
    const page = render(initialUi(), s, s.now + 60_000)
    expect(page.boxes[0].content).toContain('offline')
  })
})
