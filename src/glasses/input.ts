// Maps one Even Hub event envelope to an app gesture. Kept free of SDK imports so it is unit-tested.
// Values follow OsEventTypeList: CLICK 0, SCROLL_TOP 1, SCROLL_BOTTOM 2, DOUBLE_CLICK 3.
import type { Input } from '../ui/model.ts'

type Envelope = { eventType?: number | null } | undefined | null
export type HubEvent = { sysEvent?: Envelope; textEvent?: Envelope; listEvent?: Envelope }

const CLICK = 0
const SCROLL_TOP = 1
const SCROLL_BOTTOM = 2
const DOUBLE = 3

// CLICK is 0 and protobuf drops zero values, so a tap arrives as an envelope without eventType.
// The default must be applied per envelope, never to a missing envelope.
function typeOf(e: Envelope): number | null {
  if (!e) return null
  return e.eventType ?? CLICK
}

export function toInput(ev: HubEvent): Input | null {
  const types = [typeOf(ev.sysEvent), typeOf(ev.textEvent), typeOf(ev.listEvent)]
  if (types.includes(DOUBLE)) return { type: 'double' }
  if (types.includes(SCROLL_TOP)) return { type: 'up' }
  if (types.includes(SCROLL_BOTTOM)) return { type: 'down' }
  if (types.includes(CLICK)) return { type: 'tap' }
  return null
}
