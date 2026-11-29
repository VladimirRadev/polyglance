// Optional Telegram bot (long polling, Bot API). Runs only when a bot token is configured.
// One chat is linked (TELEGRAM_CHAT_ID, or the first chat that sends /start); every other chat is refused.
// The token is never logged: errors carry the method name only.
import type { OutcomeIndex, WatchedMarket } from '../shared/types.ts'
import { pct, pts, signedUsd, usd } from '../shared/format.ts'
import type { Engine, EngineEvent } from './engine.ts'
import type { FetchFn } from './polymarket.ts'

export type TgApi = { call<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T> }

export function tgApi(token: string, fetchFn: FetchFn = fetch, timeoutMs = 40_000): TgApi {
  return {
    async call<T>(method: string, params: Record<string, unknown> = {}) {
      let res: Response
      try {
        res = await fetchFn(`https://api.telegram.org/bot${token}/${method}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(params),
          signal: AbortSignal.timeout(timeoutMs),
        })
      } catch (e) {
        throw new Error(`telegram ${method}: ${(e as Error).name}`)
      }
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string }
      if (!j.ok) throw new Error(`telegram ${method}: ${res.status} ${j.description ?? ''}`.trim())
      return j.result as T
    },
  }
}

export function parseCommand(text: string): { cmd: string; args: string[] } | null {
  const m = text.trim().match(/^\/([a-z_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/i)
  if (!m) return null
  return { cmd: m[1].toLowerCase(), args: (m[2] ?? '').split(/\s+/).filter(Boolean) }
}

/** "yes"/"no" for Yes/No markets, otherwise a prefix of the outcome label ("kansas"). */
export function parseOutcome(word: string, m: WatchedMarket): OutcomeIndex | null {
  const w = word.toLowerCase()
  const labels = m.outcomes.map(o => o.label.toLowerCase())
  if (labels[0] === 'yes' && (w === 'yes' || w === 'y')) return 0
  if (labels[1] === 'no' && (w === 'no' || w === 'n')) return 1
  for (const i of [0, 1] as const) if (w.length >= 2 && labels[i].startsWith(w)) return i
  return null
}

export type TgUpdate = {
  update_id: number
  message?: { chat: { id: number; type?: string }; text?: string }
  callback_query?: { id: string; data?: string; message?: { chat: { id: number } } }
}

const HELP = [
  'PolyGlance: Polymarket at a glance on Even G2 smart glasses. Paper trading only, read-only market data.',
  '',
  '/list: watchlist with live odds',
  '/watch <polymarket link or slug>: add a market',
  '/unwatch <number or slug>: remove a market',
  '/paper <yes|no|outcome> <usd> <number or slug>: send a paper trade to the glasses for one-tap confirm',
  '/portfolio: paper positions and P&L',
  '/alerts <points> <minutes>: alert threshold (now: {pts} pts in {min} min)',
].join('\n')

export class TelegramBot {
  private readonly api: TgApi
  private readonly engine: Engine
  private readonly fixedChatId: number | undefined
  private readonly log: (m: string) => void
  private running = false

  constructor(o: { api: TgApi; engine: Engine; chatId?: number; log?: (m: string) => void }) {
    this.api = o.api
    this.engine = o.engine
    this.fixedChatId = o.chatId
    this.log = o.log ?? (() => {})
    o.engine.on(e => void this.onEngine(e).catch(err => this.log((err as Error).message)))
  }

  get chatId(): number | undefined {
    return this.fixedChatId ?? this.engine.state.telegram.chatId
  }

  status() {
    return { enabled: true, linked: this.chatId !== undefined }
  }

  private send(text: string, extra: Record<string, unknown> = {}) {
    const chat_id = this.chatId
    if (chat_id === undefined) return Promise.resolve()
    return this.api.call('sendMessage', { chat_id, text, disable_web_page_preview: true, ...extra })
  }

  /** Long-polling loop. */
  async run() {
    this.running = true
    let backoff = 1000
    while (this.running) {
      try {
        const offset = (this.engine.state.telegram.offset ?? 0) + 1
        const ups = await this.api.call<TgUpdate[]>('getUpdates', {
          offset,
          timeout: 25,
          allowed_updates: ['message', 'callback_query'],
        })
        for (const u of ups) {
          this.engine.state.telegram.offset = u.update_id
          await this.handleUpdate(u).catch(err => this.log((err as Error).message))
        }
        if (ups.length) this.engine.save()
        backoff = 1000
      } catch (e) {
        this.log((e as Error).message)
        await new Promise(r => setTimeout(r, backoff))
        backoff = Math.min(backoff * 2, 30_000)
      }
    }
  }

  stop() {
    this.running = false
  }

  async handleUpdate(u: TgUpdate) {
    if (u.callback_query) return this.handleCallback(u.callback_query)
    const msg = u.message
    if (!msg?.text) return
    const chat = msg.chat.id
    const c = parseCommand(msg.text)
    if (this.chatId === undefined && c?.cmd === 'start') {
      this.engine.state.telegram.chatId = chat
      this.engine.save()
      this.log('telegram chat linked')
    }
    if (this.chatId !== chat) {
      const text = this.chatId === undefined ? 'Send /start to link this chat to PolyGlance.' : 'This PolyGlance bot is linked to another chat.'
      await this.api.call('sendMessage', { chat_id: chat, text })
      return
    }
    const reply = c ? await this.command(c.cmd, c.args) : { text: 'Send /help for commands.' }
    await this.send(reply.text, reply.extra)
  }

  async command(cmd: string, args: string[]): Promise<{ text: string; extra?: Record<string, unknown> }> {
    const e = this.engine
    const s = e.state.settings
    switch (cmd) {
      case 'start':
      case 'help':
        return { text: HELP.replace('{pts}', String(s.alertPoints)).replace('{min}', String(s.alertMinutes)) }
      case 'list':
      case 'watchlist': {
        const snap = e.snapshot()
        if (!snap.markets.length) return { text: 'Watchlist is empty. Add one with /watch <polymarket link>.' }
        const lines = snap.markets.map(
          (m, i) => `${i + 1}. ${m.question}\n   ${m.outcomes[0].label} ${pct(m.price)} (1h ${pts(m.change1h)})`,
        )
        return { text: lines.join('\n') }
      }
      case 'watch': {
        if (!args[0]) return { text: 'Usage: /watch <polymarket link or slug>' }
        try {
          const m = await e.watch(args.join(' '))
          return { text: `Watching: ${m.question}\nIt is on your glasses now.` }
        } catch (err) {
          return { text: `Could not add: ${(err as Error).message}` }
        }
      }
      case 'unwatch': {
        const m = args[0] ? e.findMarket(args[0]) : undefined
        if (!m) return { text: 'Usage: /unwatch <number from /list or slug>' }
        e.unwatch(m.id)
        return { text: `Removed: ${m.question}` }
      }
      case 'portfolio':
      case 'pnl':
        return { text: this.portfolioText() }
      case 'paper':
      case 'buy': {
        // /paper yes 10 <ref>   (order of amount and outcome is flexible)
        const amt = args.find(a => /^\$?\d+(\.\d+)?$/.test(a))
        const rest = args.filter(a => a !== amt)
        const ref = rest.length >= 2 ? rest.slice(1).join(' ') : undefined
        const m = ref ? e.findMarket(ref) : e.state.watchlist.length === 1 ? e.state.watchlist[0] : undefined
        if (!m || !rest[0]) return { text: 'Usage: /paper <yes|no|outcome> <usd> <number from /list or slug>' }
        const outcome = parseOutcome(rest[0], m)
        if (outcome === null)
          return { text: `Outcome must be ${m.outcomes[0].label} or ${m.outcomes[1].label} for: ${m.question}` }
        const usdAmt = amt ? Number(amt.replace('$', '')) : s.defaultUsd
        if (!(usdAmt >= 1 && usdAmt <= 100)) return { text: 'Paper ticket must be between $1 and $100.' }
        e.propose(m.id, outcome, usdAmt)
        return {
          text: `Sent to your glasses: paper buy ${m.outcomes[outcome].label} ${usd(usdAmt)} on "${m.question}".\nTap on the glasses to confirm, double-tap to reject. Expires in 5 min.`,
        }
      }
      case 'alerts': {
        const p = Number(args[0])
        const mi = Number(args[1])
        if (!args[0]) return { text: `Alerts fire on a move of ${s.alertPoints} pts within ${s.alertMinutes} min.` }
        const n = e.setSettings({ alertPoints: p, alertMinutes: Number.isFinite(mi) ? mi : undefined })
        return { text: `Alerts now fire on a move of ${n.alertPoints} pts within ${n.alertMinutes} min.` }
      }
      default:
        return { text: 'Unknown command. Send /help.' }
    }
  }

  private async handleCallback(q: NonNullable<TgUpdate['callback_query']>) {
    if (q.message?.chat.id !== this.chatId) return
    const m = q.data?.match(/^p:([\w-]{1,40}):([01]):(\d{1,3})$/)
    let text = 'Expired'
    if (m && this.engine.market(m[1])) {
      const usdAmt = Number(m[3])
      this.engine.propose(m[1], Number(m[2]) as OutcomeIndex, usdAmt)
      text = 'Sent to glasses: tap to confirm'
    }
    await this.api.call('answerCallbackQuery', { callback_query_id: q.id, text })
  }

  portfolioText(): string {
    const snap = this.engine.snapshot()
    const pf = snap.portfolio
    const lines = [`Paper equity ${usd(pf.equityUsd)} (${signedUsd(pf.pnlUsd)}), cash ${usd(pf.cashUsd)}`]
    for (const p of pf.positions) {
      const m = this.engine.market(p.marketId)
      lines.push(
        `• ${m ? m.outcomes[p.outcome].label : '?'} on ${m?.question ?? p.marketId}: cost ${usd(p.costUsd)}, now ${p.valueUsd === null ? '?' : usd(p.valueUsd)} (${p.pnlUsd === null ? '?' : signedUsd(p.pnlUsd)})`,
      )
    }
    if (!pf.positions.length) lines.push('No open paper positions.')
    return lines.join('\n')
  }

  private async onEngine(ev: EngineEvent) {
    if (this.chatId === undefined) return
    const usdDefault = this.engine.state.settings.defaultUsd
    if (ev.type === 'alert') {
      const a = ev.alert
      const m = ev.market
      await this.send(
        `Move alert: ${m.question}\n${m.outcomes[0].label} ${pct(a.fromPrice)} → ${pct(a.toPrice)} (${pts(a.deltaPts / 100)} pts in ${a.windowMin} min)`,
        {
          reply_markup: {
            inline_keyboard: [
              [0, 1].map(o => ({
                text: `Paper ${m.outcomes[o].label} $${usdDefault} → glasses`,
                callback_data: `p:${m.id}:${o}:${usdDefault}`,
              })),
            ],
          },
        },
      )
    } else if (ev.type === 'fill') {
      const f = ev.fill
      const label = ev.market ? ev.market.outcomes[f.outcome].label : '?'
      const verb = f.kind === 'buy' ? 'Paper bought' : 'Paper sold'
      const pnl = f.kind === 'sell' && f.pnlUsd !== undefined ? `, P&L ${signedUsd(f.pnlUsd)}` : ''
      await this.send(
        `${verb} ${label} ${usd(f.usd)} at ${pct(f.price)} (${f.shares.toFixed(2)} shares${pnl}) on ${ev.market?.question ?? ''}.\nConfirmed on the glasses (${f.source}). Paper cash ${usd(ev.cashUsd)}.`,
      )
    } else if (ev.type === 'intent-resolved' && ev.intent.status !== 'confirmed') {
      await this.send(`Glasses: paper trade ${ev.intent.status} (${ev.market?.question ?? ''}).`)
    }
  }
}
