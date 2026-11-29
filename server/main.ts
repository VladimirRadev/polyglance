// PolyGlance backend entry point.  Run: npm run server   (Node ≥ 22.18 runs the TypeScript directly)
//
// Environment (all optional):
//   PORT=8787            HTTP port for the glasses app
//   POLL_MS=10000        price polling interval
//   ALERT_POINTS=5       alert threshold in percentage points…
//   ALERT_MINUTES=15     …within this many minutes
//   DATA_FILE=data/state.json
//   SEED_MARKETS=a,b     Polymarket links/slugs to seed an empty watchlist with
//   SEED_TRENDING=5      otherwise: seed with this many of the most traded live markets
//   TELEGRAM_BOT_TOKEN   enables the Telegram bot (or ~/.config/heads-up-2026/telegram.json {"token": "..."})
//   TELEGRAM_CHAT_ID     lock the bot to one chat (otherwise the first /start links it)
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Engine } from './engine.ts'
import { createApi } from './http.ts'
import { Polymarket } from './polymarket.ts'
import { FileStore } from './store.ts'
import { TelegramBot, tgApi } from './telegram.ts'

const env = process.env
const num = (v: string | undefined) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined)
const log = (m: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`)

function telegramConfig(): { token?: string; chatId?: number } {
  if (env.TELEGRAM_BOT_TOKEN) return { token: env.TELEGRAM_BOT_TOKEN, chatId: num(env.TELEGRAM_CHAT_ID) }
  try {
    const j = JSON.parse(readFileSync(join(homedir(), '.config', 'heads-up-2026', 'telegram.json'), 'utf8'))
    return { token: typeof j.token === 'string' ? j.token : undefined, chatId: num(env.TELEGRAM_CHAT_ID) ?? num(String(j.chatId ?? '')) }
  } catch {
    return {}
  }
}

const engine = new Engine({
  pm: new Polymarket(),
  store: new FileStore(env.DATA_FILE ?? 'data/state.json'),
  settings: Object.fromEntries(
    Object.entries({ alertPoints: num(env.ALERT_POINTS), alertMinutes: num(env.ALERT_MINUTES) }).filter(([, v]) => v !== undefined),
  ),
  seedTrending: num(env.SEED_TRENDING) ?? 5,
  seedRefs: (env.SEED_MARKETS ?? '').split(',').map(s => s.trim()).filter(Boolean),
  log,
})

const tg = telegramConfig()
const bot = tg.token ? new TelegramBot({ api: tgApi(tg.token), engine, chatId: tg.chatId, log }) : null

const port = num(env.PORT) ?? 8787
createApi(engine, () => bot?.status() ?? { enabled: false, linked: false }).listen(port, () => {
  log(`PolyGlance API on http://localhost:${port}  (telegram: ${bot ? 'on' : 'off'})`)
})

await engine.start(num(env.POLL_MS) ?? 10_000)
log(`watching ${engine.state.watchlist.length} markets; alerts at ${engine.state.settings.alertPoints} pts / ${engine.state.settings.alertMinutes} min`)
if (bot) void bot.run()

for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, () => {
    engine.stop()
    bot?.stop()
    engine.save()
    process.exit(0)
  })
