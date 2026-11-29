import { describe, expect, it } from 'vitest'
import { clampBytes, downsample, pct, pts, shortLabel, signedUsd, sparkline, usd, utf8Bytes } from '../shared/format.ts'

describe('format', () => {
  it('clamps by UTF-8 bytes without splitting characters', () => {
    expect(clampBytes('hello', 10)).toBe('hello')
    const s = clampBytes('▲▲▲▲▲▲▲▲', 10) // 3 bytes each
    expect(utf8Bytes(s)).toBeLessThanOrEqual(10)
    expect(s.endsWith('…')).toBe(true)
  })

  it('formats probabilities and point changes', () => {
    expect(pct(0.44)).toBe('44%')
    expect(pct(0.0015)).toBe('0.1%')
    expect(pct(0.998)).toBe('99.8%')
    expect(pct(0.9995)).toBe('99.9%')
    expect(pct(0.0004)).toBe('0.1%')
    expect(pct(null)).toBe('--%')
    expect(pts(0.032)).toBe('▲3.2')
    expect(pts(-0.14)).toBe('▼14')
    expect(pts(0)).toBe('─0.0')
  })

  it('formats money', () => {
    expect(usd(1004.2)).toBe('$1,004.20')
    expect(usd(-3.5)).toBe('-$3.50')
    expect(signedUsd(4.2)).toBe('+$4.20')
    expect(signedUsd(0.001)).toBe('$0.00')
  })

  it('draws a sparkline from block glyphs', () => {
    const s = sparkline([0, 0.5, 1])
    expect([...s]).toHaveLength(3)
    expect(s[0]).toBe('▁')
    expect(s[2]).toBe('█')
    expect(sparkline([0.5])).toBe('')
    expect(sparkline([0.5, 0.5, 0.5])).toBe('▁▁▁') // flat stays flat
    expect(sparkline([0.5, 0.501, 0.5])).toBe('▁▁▁') // 0.1-pt noise is not blown up
    expect(downsample([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 4)).toEqual([1, 4, 7, 10])
  })

  it('shortens questions for a glasses row', () => {
    expect(shortLabel('Will the Fed decrease interest rates by 25 bps after the December 2026 meeting?')).toMatch(/^Fed cut 25 bps/)
    expect(shortLabel('Kansas vs. Oklahoma State')).toBe('Kansas v Oklahoma State')
    expect(utf8Bytes(shortLabel('x'.repeat(100)))).toBeLessThanOrEqual(26)
  })
})

describe('shortLabel for sports questions', () => {
  it('drops dates and club suffixes', () => {
    expect(shortLabel('Will Liverpool FC win on 2026-11-29?')).toBe('Liverpool win')
    expect(shortLabel('Will Everton FC vs. Liverpool FC end in a draw?')).toBe('Everton v Liverpool draw')
    expect(shortLabel('Will FC Barcelona win on 2026-11-29?')).toBe('Barcelona win')
  })
  it('abbreviates crypto and months', () => {
    expect(shortLabel('Will the price of Bitcoin be above $58,000 on November 29?')).toBe('BTC above $58,000 Nov 29')
    expect(shortLabel('Will Ethereum dip to $1,500 in November?')).toBe('ETH dip to $1,500 Nov')
  })
})
