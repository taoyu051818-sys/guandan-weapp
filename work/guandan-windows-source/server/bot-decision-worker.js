import { parentPort } from 'node:worker_threads'
import { createRequire } from 'node:module'
const { createAIWorkerRuntime } = createRequire(import.meta.url)('../../../shared-core/dist')

parentPort.on('message', request => {
  const started = performance.now()
  // Every decision carries a complete RNG checkpoint. Never reuse an
  // engine's transient caches across two rooms, even with identical seeds.
  const result = createAIWorkerRuntime().handle(request)
  parentPort.postMessage({ ...result, elapsedMs: performance.now() - started })
})
