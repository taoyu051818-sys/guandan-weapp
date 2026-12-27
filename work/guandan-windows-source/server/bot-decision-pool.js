import { Worker } from 'node:worker_threads'

// One pool per WS process. Never create one worker per connection or table.
export const createBotDecisionPool = ({ size = 2, maxQueued = 64, timeoutMs = 10000 } = {}) => {
  const slots = new Set()
  const waiting = []
  let nextId = 0
  let closed = false

  const retire = (slot, error) => {
    if (!slots.delete(slot)) return
    clearTimeout(slot.timer)
    slot.job?.reject(error)
    void slot.worker.terminate()
    pump()
  }
  const spawn = () => {
    const worker = new Worker(new URL('./bot-decision-worker.js', import.meta.url))
    const slot = { worker }
    slots.add(slot)
    worker.on('error', error => retire(slot, error))
    worker.on('exit', () => retire(slot, new Error('AI worker stopped')))
    worker.on('message', response => {
      const job = slot.job
      if (!job || job.request.id !== response.id) return retire(slot, new Error('AI response id mismatch'))
      clearTimeout(slot.timer)
      slot.job = null
      if (response.error || !response.checkpoint) job.reject(new Error(response.error || 'Missing AI checkpoint'))
      else job.resolve(response)
      pump()
    })
    return slot
  }
  const pump = () => {
    while (!closed && waiting.length) {
      let slot = [...slots].find(s => !s.job)
      if (!slot && slots.size >= size) return
      const job = waiting.shift()
      try {
        slot ||= spawn()
        slot.job = job
        slot.timer = setTimeout(() => retire(slot, new Error('AI decision timed out')), timeoutMs)
        slot.worker.postMessage(job.request)
      } catch (error) {
        if (slot) retire(slot, error)
        else job.reject(error)
      }
    }
  }

  return {
    decide (policy, input) {
      return new Promise((resolve, reject) => {
        if (closed) throw new Error('AI pool closed')
        if (waiting.length >= maxQueued) throw Object.assign(new Error('AI queue unavailable'), { code: 'AI_QUEUE_FULL' })
        const request = policy.workerRequest(++nextId, input)
        waiting.push({ request, resolve, reject })
        pump()
      })
    },
    async dispose () {
      closed = true
      const error = new Error('AI pool closed')
      for (const job of waiting.splice(0)) job.reject(error)
      await Promise.all([...slots].map(slot => {
        slots.delete(slot)
        clearTimeout(slot.timer)
        slot.job?.reject(error)
        return slot.worker.terminate()
      }))
    },
  }
}
