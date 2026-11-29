// The seam between the app and a display: the Even Hub SDK on G2, or the browser preview / phone mirror.
import type { Input } from '../ui/model.ts'
import type { Page } from './page.ts'

export interface GlassesPort {
  show(page: Page): Promise<void>
  onInput(cb: (i: Input) => void): void
  exit(): Promise<void>
}

/** Fan out one page to several displays (glasses + phone mirror); inputs from any of them reach the app. */
export function tee(...ports: GlassesPort[]): GlassesPort {
  return {
    async show(page) {
      await Promise.all(ports.map(p => p.show(page).catch(e => console.warn('display error', e))))
    },
    onInput(cb) {
      for (const p of ports) p.onInput(cb)
    },
    async exit() {
      await Promise.all(ports.map(p => p.exit()))
    },
  }
}
