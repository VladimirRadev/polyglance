import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Engine } from '../server/engine.ts'
import { createApi } from '../server/http.ts'
import { MemoryStore } from '../server/store.ts'
import type { Server } from 'node:http'
import { market } from './helpers.ts'

let server: Server
let base = ''
const engine = new Engine({
  pm: {
    midpoints: async () => new Map([['t1y', 0.5]]),
    meta: async () => new Map(),
    top: async () => ({ bid: 0.49, ask: 0.51 }),
    history: async () => [],
    resolve: async (ref: string) => {
      if (ref !== 'slug-1') throw new Error('No open market found for that link')
      return market('1')
    },
    trending: async () => [],
  },
  store: new MemoryStore(),
})

beforeAll(async () => {
  server = createApi(engine)
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => server.close())

const post = (p: string, body?: unknown) =>
  fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })

describe('HTTP API', () => {
  it('answers CORS preflight and health', async () => {
    const pre = await fetch(base + '/api/trade', { method: 'OPTIONS' })
    expect(pre.status).toBe(204)
    expect(pre.headers.get('access-control-allow-origin')).toBe('*')
    expect(await (await fetch(base + '/api/health')).json()).toEqual({ ok: true })
  })

  it('watches a market, trades on paper and closes', async () => {
    expect((await post('/api/watch', { ref: 'nope' })).status).toBe(400)
    const w = await (await post('/api/watch', { ref: 'slug-1' })).json()
    expect(w.market.id).toBe('1')
    await engine.tick()
    const snap = await (await fetch(base + '/api/snapshot')).json()
    expect(snap.markets[0].price).toBe(0.5)
    const t = await (await post('/api/trade', { marketId: '1', outcome: 0, usd: 10 })).json()
    expect(t).toMatchObject({ ok: true, fill: { price: 0.51, source: 'glasses' } })
    const c = await (await post('/api/close', { positionId: t.fill.id })).json()
    expect(c.ok).toBe(true)
  })

  it('validates input', async () => {
    expect((await post('/api/trade', { marketId: '1', outcome: 2, usd: 10 })).status).toBe(400)
    expect((await post('/api/trade', { marketId: '1', outcome: 0, usd: 1e6 })).status).toBe(400)
    expect((await fetch(base + '/api/nope')).status).toBe(404)
    const big = await fetch(base + '/api/watch', { method: 'POST', body: 'x'.repeat(20_000) })
    expect(big.status).toBe(500)
  })
})
