// Formatting helpers sized for the G2 display (576 × 288, one proportional font).
// Only glyphs listed in the Even Hub design guidelines are used: ▲ ▼ ━ ─ ▁▂▃▄▅▆▇█ ● ○.

const encoder = new TextEncoder()

export function utf8Bytes(s: string): number {
  return encoder.encode(s).length
}

/** Cut a string so that it fits in maxBytes of UTF-8, adding "…" when cut. Never splits a code point. */
export function clampBytes(s: string, maxBytes: number): string {
  if (utf8Bytes(s) <= maxBytes) return s
  const ell = '…'
  const budget = maxBytes - utf8Bytes(ell)
  let out = ''
  let used = 0
  for (const ch of s) {
    const b = utf8Bytes(ch)
    if (used + b > budget) break
    out += ch
    used += b
  }
  return out.trimEnd() + ell
}

/** Probability → "44%" (one decimal below 1% and above 99%, so tails stay readable). */
export function pct(p: number | null | undefined): string {
  if (p === null || p === undefined || !Number.isFinite(p)) return '--%'
  const v = p * 100
  // Tails keep one decimal and never round to a misleading 0% / 100%.
  if (v > 0 && v < 1) return `${Math.max(0.1, Math.floor(v * 10) / 10).toFixed(1)}%`
  if (v > 99 && v < 100) return `${Math.min(99.9, Math.floor(v * 10) / 10).toFixed(1)}%`
  return `${Math.round(v)}%`
}

/** Change in probability units → "▲3.2" / "▼0.5" / "─0.0" (points). */
export function pts(delta: number | null | undefined): string {
  if (delta === null || delta === undefined || !Number.isFinite(delta)) return '  ─ '
  const v = delta * 100
  const a = Math.abs(v)
  const s = a >= 10 ? a.toFixed(0) : a.toFixed(1)
  if (s === '0.0' || s === '0') return '─0.0'
  return `${v > 0 ? '▲' : '▼'}${s}`
}

export function usd(v: number): string {
  const sign = v < 0 ? '-' : ''
  const a = Math.abs(v)
  const [i, d] = a.toFixed(2).split('.')
  return `${sign}$${i.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${d}`
}

export function signedUsd(v: number): string {
  if (Math.abs(v) < 0.005) return '$0.00'
  return v > 0 ? `+${usd(v)}` : usd(v)
}

export function signedPct(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return ''
  const s = Math.abs(v * 100) >= 10 ? (v * 100).toFixed(0) : (v * 100).toFixed(1)
  return v > 0 ? `+${s}%` : `${s}%`
}

const BARS = '▁▂▃▄▅▆▇█'

/**
 * Text sparkline of the last `width` values. The vertical scale covers at least `minSpan` (3 points by default),
 * so noise of a few tenths of a point stays a flat line instead of being blown up to full height.
 */
export function sparkline(values: number[], width = 24, minSpan = 0.03): string {
  const v = values.slice(-width)
  if (v.length < 2) return ''
  const lo = Math.min(...v)
  const span = Math.max(Math.max(...v) - lo, minSpan)
  return v.map(x => BARS[Math.min(7, Math.floor(((x - lo) / span) * 7.999))]).join('')
}

/** Down-sample to at most n points by taking evenly spaced samples (keeps first and last). */
export function downsample(values: number[], n: number): number[] {
  if (values.length <= n) return values.slice()
  const out: number[] = []
  for (let i = 0; i < n; i++) out.push(values[Math.round((i * (values.length - 1)) / (n - 1))])
  return out
}

const DROP = /^(will|is|are|does|do|did|has|have|can|could|should)\s+/i

/** Turn a market question into a short row label: "Will the Fed cut…?" → "Fed cut…". */
export function shortLabel(question: string, maxBytes = 26): string {
  let s = question.trim().replace(/\?$/, '')
  s = s.replace(DROP, '').replace(/^the\s+/i, '')
  s = s.replace(/\s+on \d{4}-\d{2}-\d{2}\b/i, '').replace(/\s+FC\b/g, '').replace(/^FC\s+/, '')
  s = s.replace(/\bBitcoin\b/gi, 'BTC').replace(/\bEthereum\b/gi, 'ETH').replace(/\bSolana\b/gi, 'SOL')
  s = s.replace(/\bprice of (\w+) be\b/i, '$1')
  s = s.replace(/\b(?:on |in )?(January|February|March|April|May|June|July|August|September|October|November|December)\b/g, (_, mo: string) => mo.slice(0, 3))
  s = s.replace(/\s+vs\.?\s+/i, ' v ').replace(/\s+end in a draw$/i, ' draw')
  s = s.replace(/\bpresidential election\b/i, 'election')
  s = s.replace(/\bdecrease interest rates by\b/i, 'cut')
  s = s.replace(/\bincrease interest rates by\b/i, 'hike')
  s = s.replace(/\s+/g, ' ')
  return clampBytes(s, maxBytes)
}

/** Sofia-agnostic HH:MM in the device's local time. */
export function clock(ms: number): string {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function ago(ms: number, now: number): string {
  const s = Math.max(0, Math.round((now - ms) / 1000))
  if (s < 60) return `${s}s ago`
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  return `${Math.round(m / 60)} h ago`
}
