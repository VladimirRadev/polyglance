import { describe, expect, it } from 'vitest'
import { Engine } from '../server/engine.ts'
import { MemoryStore } from '../server/store.ts'
import { parseCommand, parseOutcome, TelegramBot, tgApi, type TgApi } from '../server/telegram.ts'
import { market } from './helpers.ts'

function setup(opts: { chatId?: number } = {}) {
  const ms = [market('1'), market('2', { slug: 'kan', outcomes: [{ label: 'Kansas', tokenId: 'k' }, { label: 'Oklahoma State', tokenId: 'o' }] })]
  const pm = {
    midpoints: async () => new Map([['t1y', 0.4], ['k', 0.6]]),
    meta: async () => new Map(),
    top: async () => ({ bid: 0.39, ask: 0.41 }),
    history: async () => [],
    resolve: async (ref: string) => {
      const m = ms.find(x => x.slug === ref)
      if (!m) throw new Error('No open market found for that link')
      return m
    },
    trending: async () => [],
  }
  const engine = new Engine({ pm, store: new MemoryStore(), now: () => 1_000 })
  const sent: { method: string; params: Record<string, unknown> }[] = []
  const api: TgApi = {
    async call<T>(method: string, params: Record<string, unknown> = {}) {
      sent.push({ method, params })
      return [] as T
    },
  }
  const bot = new TelegramBot({ api, engine, chatId: opts.chatId })
  const say = (chat: number, text: string, id = 1) => bot.handleUpdate({ update_id: id, message: { chat: { id: chat }, text } })
  return { engine, bot, sent, say }
}

describe('telegram parsing', () => {
  it('parses commands with bot mentions and arguments', () => {
    expect(parseCommand('/watch@PolyGlanceBot https://polymarket.com/event/x')).toEqual({ cmd: 'watch', args: ['https://polymarket.com/event/x'] })
    expect(parseCommand('/paper yes 10 2')).toEqual({ cmd: 'paper', args: ['yes', '10', '2'] })
    expect(parseCommand('hello')).toBeNull()
  })

  it('maps yes/no and outcome name prefixes', () => {
    const yn = market('1')
    const sports = market('2', { outcomes: [{ label: 'Kansas', tokenId: 'k' }, { label: 'Oklahoma State', tokenId: 'o' }] })
    expect(parseOutcome('yes', yn)).toBe(0)
    expect(parseOutcome('NO', yn)).toBe(1)
    expect(parseOutcome('okla', sports)).toBe(1)
    expect(parseOutcome('kan', sports)).toBe(0)
    expect(parseOutcome('yes', sports)).toBeNull()
  })
})

describe('TelegramBot', () => {
  it('links the first chat that sends /start and refuses other chats', async () => {
    const { bot, sent, say, engine } = setup()
    await say(5, '/list')
    expect(sent.at(-1)?.params).toMatchObject({ chat_id: 5, text: 'Send /start to link this chat to PolyGlance.' })
    await say(42, '/start')
    expect(bot.chatId).toBe(42)
    expect(engine.state.telegram.chatId).toBe(42)
    await say(99, '/portfolio')
    expect(sent.at(-1)?.params).toMatchObject({ chat_id: 99, text: expect.stringContaining('linked to another chat') })
  })

  it('watches, lists and unwatches markets', async () => {
    const { sent, say, engine } = setup({ chatId: 7 })
    await say(7, '/watch kan')
    expect(engine.state.watchlist.map(m => m.slug)).toEqual(['kan'])
    await engine.tick()
    await say(7, '/list')
    expect(String(sent.at(-1)?.params.text)).toContain('Kansas 60%')
    await say(7, '/unwatch 1')
    expect(engine.state.watchlist).toHaveLength(0)
  })

  it('/paper sends a trade request to the glasses instead of trading', async () => {
    const { sent, say, engine } = setup({ chatId: 7 })
    await engine.watch('kan')
    await say(7, '/paper okla 25 kan')
    const intents = engine.snapshot().intents
    expect(intents).toHaveLength(1)
    expect(intents[0]).toMatchObject({ marketId: '2', outcome: 1, usd: 25, status: 'pending' })
    expect(engine.state.portfolio.positions).toHaveLength(0) // nothing filled until the tap
    expect(String(sent.at(-1)?.params.text)).toContain('Tap on the glasses to confirm')
  })

  it('validates /paper input', async () => {
    const { sent, say, engine } = setup({ chatId: 7 })
    await engine.watch('kan')
    await say(7, '/paper yes 10 kan')
    expect(String(sent.at(-1)?.params.text)).toContain('Outcome must be Kansas or Oklahoma State')
    await say(7, '/paper kan 500 kan')
    expect(String(sent.at(-1)?.params.text)).toContain('between $1 and $100')
  })

  it('mirrors alerts with inline buttons that send a request to the glasses', async () => {
    const { sent, engine, bot } = setup({ chatId: 7 })
    await engine.watch('slug-1')
    engine.ingest('1', { t: 0, p: 0.4 })
    engine.ingest('1', { t: 60_000, p: 0.47 })
    await new Promise(r => setTimeout(r, 0))
    const msg = sent.find(s => String(s.params.text).startsWith('Move alert'))
    expect(msg).toBeTruthy()
    const kb = (msg!.params.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard[0]
    expect(kb.map(b => b.callback_data)).toEqual(['p:1:0:10', 'p:1:1:10'])
    await bot.handleUpdate({ update_id: 2, callback_query: { id: 'q', data: 'p:1:0:10', message: { chat: { id: 7 } } } })
    expect(engine.snapshot().intents[0]).toMatchObject({ marketId: '1', outcome: 0, usd: 10 })
    // callbacks from another chat are ignored
    await bot.handleUpdate({ update_id: 3, callback_query: { id: 'q2', data: 'p:1:1:10', message: { chat: { id: 8 } } } })
    expect(engine.snapshot().intents[0].outcome).toBe(0)
  })

  it('reports fills confirmed on the glasses back to the chat', async () => {
    const { sent, engine } = setup({ chatId: 7 })
    await engine.watch('kan')
    await engine.trade({ marketId: '2', outcome: 0, usd: 10, source: 'glasses' })
    await new Promise(r => setTimeout(r, 0))
    expect(String(sent.at(-1)?.params.text)).toMatch(/^Paper bought Kansas \$10\.00 at 41%/)
  })

  it('never puts the bot token into error messages', async () => {
    const token = '123456:SECRET-TOKEN'
    const failing = async () => {
      throw new TypeError(`fetch failed for https://api.telegram.org/bot${token}/getUpdates`)
    }
    const api = tgApi(token, failing)
    const err = await api.call('getUpdates').catch((e: Error) => e)
    expect((err as Error).message).not.toContain('SECRET')
    const bad = tgApi(token, async () => new Response(JSON.stringify({ ok: false, description: 'Unauthorized' }), { status: 401 }))
    const err2 = await bad.call('getMe').catch((e: Error) => e)
    expect((err2 as Error).message).toBe('telegram getMe: 401 Unauthorized')
  })
})
