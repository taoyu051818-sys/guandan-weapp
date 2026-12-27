import { createBotDecisionPool } from './bot-decision-pool.js'
import { botTurnSignature, createBotPlan } from './bot-turn-pacing.js'
import { createRoomBotPolicy } from './master-bot-policy.js'
import { globalSeat, occupant } from './duplicate-room-model.js'
import { prepareDuplicateAutomaticPlay } from './duplicate-auto-policy.js'

// Dispatch only from a room's mutation queue, and return to that queue before
// applying a decision. Waiting for the worker never holds a queue or barrier.
export const createBotTurnJobs = ({
  rooms, botPolicyForRoom, enqueueServerOperation, now = Date.now, pool = createBotDecisionPool(),
}) => {
  const running = new Map()
  let stopped = false
  const submit = (key, signature, policy, input, deadline, clock, enqueue, complete) => {
    const startedAt = clock()
    const job = { signature, deadline }
    running.set(key, job)
    const finish = (result, saturated = false) => {
      if (stopped || running.get(key) !== job) return
      return enqueue(() => {
        if (stopped || running.get(key) !== job) return
        running.delete(key)
        const plan = result && createBotPlan(signature, result.decision || [], startedAt, result.elapsedMs, deadline)
        return complete(plan, result?.checkpoint, saturated)
      })
    }
    // A worker failure falls back to the original policy at its untouched
    // checkpoint. No worker ever mutates the live engine or room snapshot.
    void pool.decide(policy, input).then(finish, error => {
      if (stopped) return
      if (error.code === 'AI_QUEUE_FULL') {
        // Back off outside the mutation queue, then revalidate the turn.
        // Saturation must never route a burst of slow decisions to the WS thread.
        return new Promise(resolve => {
          job.retry = setTimeout(() => resolve(finish(null, true)), 100)
        })
      }
      console.warn('Bot worker fallback:', error.message)
      return finish(null)
    }).catch(error => {
      if (running.get(key) === job) running.delete(key)
      console.error('Bot result failed:', error.message)
    })
  }

  const deferAutomaticPlay = (room, playerId, resume) => {
    const state = room.state
    const signature = botTurnSignature(state, playerId)
    if (room.pendingBotPlay?.signature === signature || stopped) return false
    const key = 'room:' + room.roomId
    const { turnDeadlineAt: deadline, version } = room
    const prior = running.get(key)
    if (prior?.signature === signature && prior.deadline === deadline) return true
    const policy = botPolicyForRoom(room)
    const trustee = Boolean(room.trustees[playerId])
    submit(key, signature, policy, { state, playerId, teamLevels: room.teamLevels }, deadline, now,
      task => enqueueServerOperation(task, 'apply automatic play', room.roomId), (plan, checkpoint, saturated) => {
        if (rooms.get(room.roomId) !== room || room.turnDeadlineAt !== deadline ||
            room.deadlinePlayerId !== playerId || room.deadlineAction !== 'play' || room.matchEnded ||
            room.closingReason || room.state?.currentTurn !== playerId ||
            botTurnSignature(room.state, playerId) !== signature) return
        if (Boolean(room.trustees[playerId]) !== trustee) return
        if (saturated || room.version !== version) return resume(false)
        if (plan) {
          policy.restore(checkpoint)
          room.pendingBotPlay = plan
        }
        return resume(true)
      })
    return true
  }

  const deferDuplicate = (runtime, room, name, seed) => {
    const table = room.tables[name]
    const { state, deadlineAt: deadline } = table
    const playerId = state.currentTurn
    const signature = botTurnSignature(state, playerId)
    if (table.pendingBotPlay?.signature === signature || stopped) return false
    const key = 'duplicate:' + room.matchId + ':' + name
    const prior = running.get(key)
    if (prior?.signature === signature && prior.deadline === deadline) return true
    const policy = createRoomBotPolicy({ ruleProfile: state.ruleProfile, seed, checkpoint: table.aiCheckpoint })
    submit(key, signature, policy, { state, playerId }, deadline, runtime.now,
      task => runtime.serial(task), async (plan, checkpoint, saturated) => {
        const current = runtime.rooms.get(room.roomId)
        // A sibling table may have advanced. Merge into the latest snapshot
        // only if this table, its round and the automated seat still match.
        if (saturated || runtime.disposed || current?.phase !== 'playing' || current.matchId !== room.matchId ||
            current.version < room.version) return
        const live = current.tables[name]
        if (live.state.phase !== 'playing' || live.deadlineAt !== deadline || live.state.currentTurn !== playerId ||
            botTurnSignature(live.state, playerId) !== signature) return
        const member = occupant(current, globalSeat(name, playerId))
        if (!member || !(member.bot || member.trustee || !member.connectionId || runtime.now() >= deadline)) return
        const draft = structuredClone(current)
        const target = draft.tables[name]
        if (plan) {
          target.pendingBotPlay = plan
          target.aiCheckpoint = checkpoint
        } else prepareDuplicateAutomaticPlay(target, seed, runtime.now)
        await runtime.commit(draft)
      })
    return true
  }
  return {
    deferAutomaticPlay, deferDuplicate,
    async dispose () {
      stopped = true
      for (const job of running.values()) clearTimeout(job.retry)
      running.clear()
      await pool.dispose()
    },
  }
}
