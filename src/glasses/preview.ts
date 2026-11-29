// Browser preview of the 576 × 288 glasses canvas. Used as the phone-side mirror and for development
// without glasses: arrow keys = swipe, Enter = tap, Escape/Backspace = double-tap.
import type { Input } from '../ui/model.ts'
import type { Page } from './page.ts'
import type { GlassesPort } from './port.ts'

const LEVEL = ['#0d3b1e', '#1f7a3c', '#33b35a', '#4fe07a', '#7dff9e']

export class PreviewDisplay implements GlassesPort {
  private readonly root: HTMLElement
  private boxes = new Map<number, HTMLDivElement>()
  private layout = ''
  private listeners: ((i: Input) => void)[] = []

  constructor(root: HTMLElement, opts: { keyboard?: boolean } = {}) {
    this.root = root
    root.classList.add('g2-canvas')
    if (opts.keyboard !== false) {
      window.addEventListener('keydown', e => {
        if ((e.target as HTMLElement | null)?.closest('input, textarea, select')) return
        const map: Record<string, Input['type']> = {
          ArrowUp: 'up',
          ArrowDown: 'down',
          Enter: 'tap',
          ' ': 'tap',
          Escape: 'double',
          Backspace: 'double',
        }
        const t = map[e.key]
        if (!t) return
        e.preventDefault()
        this.emit({ type: t })
      })
    }
  }

  emit(i: Input) {
    for (const l of this.listeners) l(i)
  }

  onInput(cb: (i: Input) => void) {
    this.listeners.push(cb)
  }

  async show(page: Page) {
    if (page.layout !== this.layout) {
      this.root.replaceChildren()
      this.boxes.clear()
      for (const b of page.boxes) {
        const el = document.createElement('div')
        el.className = 'g2-box'
        Object.assign(el.style, {
          left: `${b.x}px`,
          top: `${b.y}px`,
          width: `${b.w}px`,
          height: `${b.h}px`,
          padding: `${b.padding ?? 0}px`,
          border: b.border ? `${b.border}px solid ${LEVEL[3]}` : 'none',
          borderRadius: `${(b.radius ?? 0) * 1.5}px`,
          color: LEVEL[b.brightness ?? 4],
        })
        this.root.appendChild(el)
        this.boxes.set(b.id, el)
      }
      this.layout = page.layout
    }
    for (const b of page.boxes) {
      const el = this.boxes.get(b.id)
      if (el && el.textContent !== b.content) el.textContent = b.content
    }
  }

  async exit() {
    this.root.replaceChildren()
    this.layout = ''
    const el = document.createElement('div')
    el.className = 'g2-box'
    el.style.cssText = 'left:0;top:120px;width:576px;text-align:center'
    el.textContent = 'PolyGlance closed'
    this.root.appendChild(el)
  }
}
