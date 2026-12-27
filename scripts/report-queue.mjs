import { readFileSync } from 'node:fs'
import { DeliveryControl, validateQuarantine } from '../work/guandan-windows-source/server/platform/delivery-control.js'
import { JsonGameResultOutboxStore } from '../work/guandan-windows-source/server/platform/game-result-outbox-store.js'
import { JsonSpectatorOutboxStore } from '../work/guandan-windows-source/server/platform/spectator-outbox-store.js'

// Offline maintenance only. The status path performs no writes, makes no
// network requests and never prints the original payload or credentials.
const [action, kind, filePath, eventId, flag] = process.argv.slice(2)
const Store = kind === 'result' ? JsonGameResultOutboxStore : JsonSpectatorOutboxStore
if (!['result', 'spectator'].includes(kind) || !filePath || !['status', 'resume'].includes(action) ||
    (action === 'resume' && (!eventId || flag !== '--writer-stopped'))) {
  throw new Error('report-queue.mjs status|resume spectator|result FILE [EVENT_ID --writer-stopped]')
}
const snapshot = JSON.parse(readFileSync(filePath, 'utf8'))
if (snapshot.schemaVersion !== 1 || !Array.isArray(snapshot.events)) throw new Error('无法识别发件箱')
const quarantine = validateQuarantine(kind, snapshot.quarantine ?? [], snapshot.events)
const outbox = action === 'resume' ? new Store({ filePath }) : { pending: () => snapshot.events, quarantine }
const control = new DeliveryControl(kind, outbox)
if (action === 'resume') control.release(eventId)
console.log(JSON.stringify(control.status(), null, 2))
