// SDK-independent description of one glasses page. Adapters (Even Hub SDK, browser preview) render it.
import { clampBytes } from '../../shared/format.ts'

export const CANVAS = { width: 576, height: 288 }
/** Simulator/firmware limit for one text container. */
export const MAX_TEXT_BYTES = 999

export type TextBox = {
  id: number
  name: string
  x: number
  y: number
  w: number
  h: number
  content: string
  /** 0 (dim) … 4 (brightest). */
  brightness?: 0 | 1 | 2 | 3 | 4
  border?: number
  radius?: number
  padding?: number
  capture?: boolean
}

export type Page = {
  /** Same layout key ⇒ adapters update text in place (no rebuild, no flicker). */
  layout: string
  boxes: TextBox[]
}

/** One fixed layout for every screen: a header line, the main card (input target), a hint line. */
export function frame(header: string, body: string, hint: string): Page {
  return {
    layout: 'frame-v1',
    boxes: [
      { id: 1, name: 'hdr', x: 0, y: 0, w: 576, h: 38, padding: 2, brightness: 3, content: fit(header) },
      { id: 2, name: 'body', x: 0, y: 38, w: 576, h: 214, padding: 8, border: 1, radius: 6, capture: true, content: fit(body) },
      { id: 3, name: 'hint', x: 0, y: 252, w: 576, h: 36, padding: 2, brightness: 2, content: fit(hint) },
    ],
  }
}

export function fit(s: string): string {
  return clampBytes(s, MAX_TEXT_BYTES)
}

/** Checks the documented display limits; returns a list of problems (empty = valid). */
export function validate(p: Page): string[] {
  const errs: string[] = []
  if (p.boxes.length < 1 || p.boxes.length > 8) errs.push(`text containers: ${p.boxes.length} (1..8)`)
  if (p.boxes.filter(b => b.capture).length !== 1) errs.push('exactly one container must capture input')
  const ids = new Set<number>()
  for (const b of p.boxes) {
    if (ids.has(b.id)) errs.push(`duplicate id ${b.id}`)
    ids.add(b.id)
    if (b.name.length > 16) errs.push(`name too long: ${b.name}`)
    if (b.x < 0 || b.y < 0 || b.x + b.w > CANVAS.width || b.y + b.h > CANVAS.height) errs.push(`${b.name} outside canvas`)
    if (new TextEncoder().encode(b.content).length > MAX_TEXT_BYTES) errs.push(`${b.name} over ${MAX_TEXT_BYTES} bytes`)
  }
  return errs
}
