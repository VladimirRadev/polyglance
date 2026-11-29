import { describe, expect, it } from 'vitest'
import { toInput } from '../src/glasses/input.ts'

// Envelopes as logged by the Even Hub simulator 0.9.5 (automation API "down" and "click").
describe('Even Hub event → gesture', () => {
  it('maps swipes on the text container', () => {
    expect(toInput({ textEvent: { eventType: 2 } })).toEqual({ type: 'down' })
    expect(toInput({ textEvent: { eventType: 1 } })).toEqual({ type: 'up' })
  })
  it('reads a tap from an envelope without eventType (protobuf drops CLICK = 0)', () => {
    expect(toInput({ sysEvent: {} })).toEqual({ type: 'tap' })
    expect(toInput({ textEvent: { eventType: 0 } })).toEqual({ type: 'tap' })
  })
  it('double-tap wins wherever it arrives', () => {
    expect(toInput({ sysEvent: { eventType: 3 } })).toEqual({ type: 'double' })
    expect(toInput({ textEvent: { eventType: 3 }, sysEvent: {} })).toEqual({ type: 'double' })
  })
  it('ignores lifecycle and sensor events', () => {
    expect(toInput({ sysEvent: { eventType: 4 } })).toBeNull() // foreground enter
    expect(toInput({ sysEvent: { eventType: 8 } })).toBeNull() // IMU
    expect(toInput({})).toBeNull()
  })
})
