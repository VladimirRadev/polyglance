// Move detection: "outcome 0 moved at least N points within the last M minutes".
import type { Sample } from '../shared/types.ts'

export type Move = { fromPrice: number; toPrice: number; deltaPts: number; fromT: number }

export type LastAlert = { at: number; price: number }

/**
 * Returns the largest move inside the window that reaches the threshold, or null.
 * Cool-down: after an alert, the same market alerts again inside the window only when the price has
 * moved another full threshold away from the price of that alert (a continuing move), never for the same move.
 */
export function detectMove(
  samples: Sample[],
  now: number,
  windowMs: number,
  thresholdPts: number,
  last?: LastAlert,
): Move | null {
  if (samples.length < 2) return null
  const cur = samples[samples.length - 1]
  if (now - cur.t > windowMs) return null // stale feed: do not alert on old data
  let best: Sample | null = null
  for (const s of samples) {
    if (s.t < now - windowMs || s.t >= cur.t) continue
    if (!best || Math.abs(cur.p - s.p) > Math.abs(cur.p - best.p)) best = s
  }
  if (!best) return null
  const deltaPts = (cur.p - best.p) * 100
  if (Math.abs(deltaPts) + 1e-9 < thresholdPts) return null
  if (last && now - last.at < windowMs && Math.abs(cur.p - last.price) * 100 + 1e-9 < thresholdPts) return null
  return { fromPrice: best.p, toPrice: cur.p, deltaPts: Math.round(deltaPts * 10) / 10, fromT: best.t }
}

/** Append a sample (sorted by time), drop samples older than maxAgeMs and keep at most maxLen. */
export function pushSample(samples: Sample[], s: Sample, maxAgeMs: number, maxLen = 2000): Sample[] {
  const out = samples.filter(x => x.t >= s.t - maxAgeMs && x.t !== s.t)
  let i = out.length
  while (i > 0 && out[i - 1].t > s.t) i--
  out.splice(i, 0, s)
  return out.length > maxLen ? out.slice(out.length - maxLen) : out
}

/** Merge a backfilled history into the live series. */
export function mergeSamples(a: Sample[], b: Sample[], maxAgeMs: number, now: number): Sample[] {
  const byT = new Map<number, number>()
  for (const s of [...a, ...b]) if (s.t >= now - maxAgeMs) byT.set(s.t, s.p)
  return [...byT.entries()].sort((x, y) => x[0] - y[0]).map(([t, p]) => ({ t, p }))
}
