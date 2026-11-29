// Small JSON API for the glasses app (node:http, no framework). CORS is open because the Even Hub WebView
// calls this server from its own origin; the server holds only paper data and public market data.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { OutcomeIndex, TradeSource } from '../shared/types.ts'
import type { Engine } from './engine.ts'

export type Status = () => { enabled: boolean; linked: boolean }

export function createApi(engine: Engine, telegram: Status = () => ({ enabled: false, linked: false })) {
  return createServer((req, res) => {
    handle(engine, telegram, req, res).catch(err => send(res, 500, { error: (err as Error).message }))
  })
}

const MAX_BODY = 16 * 1024

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0
  const chunks: Buffer[] = []
  for await (const c of req) {
    size += (c as Buffer).length
    if (size > MAX_BODY) throw new Error('Body too large')
    chunks.push(c as Buffer)
  }
  if (!chunks.length) return {}
  const v = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
}

function send(res: ServerResponse, code: number, data: unknown) {
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...cors,
  })
  res.end(JSON.stringify(data))
}

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
  'access-control-allow-headers': 'content-type',
  'access-control-max-age': '86400',
}

const SOURCES: TradeSource[] = ['glasses', 'telegram', 'alert']

async function handle(engine: Engine, telegram: Status, req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://local')
  const p = url.pathname
  const m = req.method ?? 'GET'
  if (m === 'OPTIONS') {
    res.writeHead(204, cors)
    return res.end()
  }
  if (m === 'GET' && p === '/api/health') return send(res, 200, { ok: true })
  if (m === 'GET' && p === '/api/snapshot') return send(res, 200, engine.snapshot(telegram()))

  if (m === 'POST' && p === '/api/watch') {
    const b = await body(req)
    if (typeof b.ref !== 'string') return send(res, 400, { error: 'ref required' })
    try {
      return send(res, 200, { ok: true, market: await engine.watch(b.ref) })
    } catch (e) {
      return send(res, 400, { error: (e as Error).message })
    }
  }
  const unwatch = p.match(/^\/api\/watch\/([\w-]{1,80})$/)
  if (m === 'DELETE' && unwatch) return send(res, 200, { ok: engine.unwatch(unwatch[1]) })

  if (m === 'POST' && p === '/api/trade') {
    const b = await body(req)
    const outcome = b.outcome === 1 ? 1 : b.outcome === 0 ? 0 : null
    const source = SOURCES.includes(b.source as TradeSource) ? (b.source as TradeSource) : 'glasses'
    if (typeof b.marketId !== 'string' || outcome === null || typeof b.usd !== 'number')
      return send(res, 400, { error: 'marketId, outcome, usd required' })
    const r = await engine.trade({
      marketId: b.marketId,
      outcome: outcome as OutcomeIndex,
      usd: b.usd,
      source,
      intentId: typeof b.intentId === 'string' ? b.intentId : undefined,
    })
    return send(res, r.ok ? 200 : 400, r)
  }
  if (m === 'POST' && p === '/api/close') {
    const b = await body(req)
    if (typeof b.positionId !== 'string') return send(res, 400, { error: 'positionId required' })
    const r = await engine.close(b.positionId)
    return send(res, r.ok ? 200 : 400, r)
  }
  const rej = p.match(/^\/api\/intents\/([\w-]{1,40})\/reject$/)
  if (m === 'POST' && rej) return send(res, 200, { ok: engine.resolveIntent(rej[1], 'rejected') })
  const ack = p.match(/^\/api\/alerts\/([\w-]{1,40})\/ack$/)
  if (m === 'POST' && ack) return send(res, 200, { ok: engine.ackAlert(ack[1]) })
  if (m === 'POST' && p === '/api/settings') {
    const b = await body(req)
    const pick = (k: string) => (typeof b[k] === 'number' ? (b[k] as number) : undefined)
    return send(res, 200, engine.setSettings({ alertPoints: pick('alertPoints'), alertMinutes: pick('alertMinutes'), defaultUsd: pick('defaultUsd') }))
  }
  return send(res, 404, { error: 'not found' })
}
