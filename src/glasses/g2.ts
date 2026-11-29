// Even Hub SDK adapter: renders Pages on the G2 and turns touchpad / R1 ring events into app gestures.
// First page → createStartUpPageContainer; same layout → textContainerUpgrade of the changed boxes only
// (flicker-free); new layout → rebuildPageContainer. Calls are serialized; the SDK is never called concurrently.
import {
  CreateStartUpPageContainer,
  RebuildPageContainer,
  TextContainerProperty,
  TextContainerUpgrade,
  waitForEvenAppBridge,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk'
import type { Input } from '../ui/model.ts'
import { toInput, type HubEvent } from './input.ts'
import type { Page, TextBox } from './page.ts'
import type { GlassesPort } from './port.ts'

/** Resolves to a G2 display inside the Even Realities App or the simulator, or null in a plain browser. */
export async function connectG2(timeoutMs = 3000): Promise<GlassesPort | null> {
  const bridge = await Promise.race([
    waitForEvenAppBridge(),
    new Promise<null>(r => setTimeout(() => r(null), timeoutMs)),
  ])
  return bridge ? new G2Display(bridge) : null
}

function prop(b: TextBox): TextContainerProperty {
  return new TextContainerProperty({
    xPosition: b.x,
    yPosition: b.y,
    width: b.w,
    height: b.h,
    borderWidth: b.border ?? 0,
    borderColor: 13,
    borderRadius: b.radius ?? 0,
    paddingLength: b.padding ?? 0,
    containerID: b.id,
    containerName: b.name,
    content: b.content,
    textColor: b.brightness ?? 4,
    isEventCapture: b.capture ? 1 : 0,
  })
}

export class G2Display implements GlassesPort {
  private readonly bridge: EvenAppBridge
  private layout = ''
  private shown = new Map<number, string>()
  private queue: Promise<void> = Promise.resolve()

  constructor(bridge: EvenAppBridge) {
    this.bridge = bridge
  }

  onInput(cb: (i: Input) => void) {
    this.bridge.onEvenHubEvent(ev => {
      const i = toInput(ev as HubEvent)
      if (i) cb(i)
    })
  }

  show(page: Page): Promise<void> {
    this.queue = this.queue
      .then(() => this.apply(page))
      .catch(e => console.warn('G2 render failed:', e instanceof Error ? e.message : String(e)))
    return this.queue
  }

  private async apply(page: Page) {
    const textObject = page.boxes.map(prop)
    if (!this.layout) {
      const r = await this.bridge.createStartUpPageContainer(
        new CreateStartUpPageContainer({ containerTotalNum: textObject.length, textObject }),
      )
      // A reloaded page (dev reload, host restore) finds a startup page already present: rebuild it instead.
      if (r !== 0) {
        const ok = await this.bridge.rebuildPageContainer(new RebuildPageContainer({ containerTotalNum: textObject.length, textObject }))
        if (!ok) throw new Error(`createStartUpPageContainer returned ${r} and rebuild failed`)
      }
    } else if (this.layout !== page.layout) {
      const ok = await this.bridge.rebuildPageContainer(new RebuildPageContainer({ containerTotalNum: textObject.length, textObject }))
      if (!ok) throw new Error('rebuildPageContainer failed')
    } else {
      for (const b of page.boxes) {
        if (this.shown.get(b.id) === b.content) continue
        await this.bridge.textContainerUpgrade(
          new TextContainerUpgrade({ containerID: b.id, containerName: b.name, content: b.content }),
        )
        this.shown.set(b.id, b.content)
      }
      return
    }
    this.layout = page.layout
    this.shown = new Map(page.boxes.map(b => [b.id, b.content]))
  }

  async exit() {
    // Mode 1 = the system exit-confirmation dialog (required on the root page).
    await this.bridge.shutDownPageContainer(1)
    this.layout = '' // a later show() creates the page again
  }
}
