// Phone-side companion page: watchlist editing, status, and on-screen gesture buttons for the mirror.
import type { App } from './app.ts'
import type { Api } from './api.ts'
import type { Input } from './ui/model.ts'
import type { PreviewDisplay } from './glasses/preview.ts'
import { pct } from '../shared/format.ts'

export function mountPhone(app: App, api: Api, mirror: PreviewDisplay) {
  const $ = (id: string) => document.getElementById(id)!
  const wrap = $('mirror-wrap')
  const canvas = $('glasses')
  const fitMirror = () => {
    canvas.style.transform = `scale(${wrap.clientWidth / 576})`
  }
  // A ResizeObserver also catches the width change when the page grows a scroll bar (no window resize event).
  new ResizeObserver(fitMirror).observe(wrap)
  fitMirror()

  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-in]')) {
    b.addEventListener('click', () => mirror.emit({ type: b.dataset.in as Input['type'] }))
  }

  const form = $('watch-form') as HTMLFormElement
  const ref = $('watch-ref') as HTMLInputElement
  const msg = $('watch-msg')
  form.addEventListener('submit', async e => {
    e.preventDefault()
    if (!ref.value.trim()) return
    msg.textContent = 'Adding…'
    try {
      const r = await api.watch(ref.value.trim())
      msg.textContent = r.market ? `Watching: ${r.market.question}` : `Could not add: ${r.error ?? 'unknown error'}`
      if (r.market) ref.value = ''
    } catch (err) {
      msg.textContent = `Could not add: ${(err as Error).message}`
    }
    await app.refresh()
  })

  const list = $('watch-list')
  const status = $('status')
  let lastKey = ''
  app.onChange = a => {
    const s = a.snap
    if (!s) return
    const key = JSON.stringify([s.markets.map(m => [m.id, m.price]), s.settings, s.telegram])
    if (key === lastKey) return
    lastKey = key
    list.replaceChildren(
      ...s.markets.map(m => {
        const li = document.createElement('li')
        const span = document.createElement('span')
        span.textContent = `${pct(m.price)} ${m.outcomes[0].label} · ${m.question}`
        span.title = m.question
        const del = document.createElement('button')
        del.textContent = 'Remove'
        del.addEventListener('click', async () => {
          await api.unwatch(m.id)
          await app.refresh()
        })
        li.append(span, del)
        return li
      }),
    )
    const tg = s.telegram.enabled ? (s.telegram.linked ? 'linked' : 'on, send /start to the bot') : 'off (set TELEGRAM_BOT_TOKEN on the server)'
    status.textContent = `Alert when a market moves ${s.settings.alertPoints} pts within ${s.settings.alertMinutes} min · default paper ticket $${s.settings.defaultUsd} · Telegram: ${tg}`
  }
}
