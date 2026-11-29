// Entry point. The phone page always shows a live mirror of the glasses display; when the page runs inside
// the Even Realities App (or the Even Hub simulator) the same pages are also sent to the G2 through the SDK.
import { Api } from './api.ts'
import { App } from './app.ts'
import { connectG2 } from './glasses/g2.ts'
import { PreviewDisplay } from './glasses/preview.ts'
import { tee, type GlassesPort } from './glasses/port.ts'
import { mountPhone } from './phone.ts'

const api = new Api(import.meta.env.VITE_API_BASE ?? '')
const mirror = new PreviewDisplay(document.getElementById('glasses')!)
const displays: GlassesPort[] = [mirror]

const g2 = await connectG2()
if (g2) displays.push(g2)
console.log(`PolyGlance: ${g2 ? 'G2 bridge connected' : 'no Even Hub bridge, phone mirror only'}`)

const app = new App(tee(...displays), api)
mountPhone(app, api, mirror)
void app.start()
