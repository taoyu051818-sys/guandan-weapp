/** Run from the repository root with two separately built shared-core/dist
 * directories. Each JSON line is one independent deal played on both sides.
 * Use multiples of 104 deals to balance 13 levels, 4 leaders and 2 modes. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { publicPlayers } from './support/team-policy-benchmark.mjs'

const require = createRequire(import.meta.url)
const [basePath, candidatePath, offset, count] = process.argv.slice(2)
const start = Number(offset)
const pairs = Number(count)
assert.ok(basePath && candidatePath && Number.isSafeInteger(start) && start >= 0 &&
  Number.isSafeInteger(pairs) && pairs > 0 && start + pairs < 1_000_000,
'Usage: node scripts/compare-team-strategies.mjs BASE_DIST CANDIDATE_DIST START PAIRS')
const baseline = require(resolve(basePath))
const candidate = require(resolve(candidatePath))
const { createSeededRandom } = require(resolve(basePath, 'ai/random.js'))
const { isBombType } = require(resolve(basePath, 'ai/scoring.js'))
const { getPlayResourceDamage } = require(resolve(basePath, 'ai/resourceProtection.js'))
const levels = [2, 3, 4, 5, 6, 7, 8, 9, 10, 'J', 'Q', 'K', 'A']
const seats = ['p1', 'p2', 'p3', 'p4']
const ruleProfile = baseline.getRuleProfile('classic')
assert.deepEqual(ruleProfile, candidate.getRuleProfile('classic'))

function play (deal, team) {
  const { level, leader, mode, seed } = deal
  // Both legs use identical cards and the same independent RNG streams per
  // seat pair. Only the policies change sides. The baseline referees both.
  let state = baseline.createMatchState({
    ...baseline.createGame(level, leader, ruleProfile, createSeededRandom(seed), mode),
    levelTeam: 'teamA', dealerId: leader, teamLevels: { teamA: level, teamB: level },
  })
  const bots = Object.fromEntries(['teamA', 'teamB'].map((id, index) => [id,
    (id === team ? candidate : baseline).createAIEngine({ ruleProfile, seed: seed + (index + 1) * 1000000 }),
  ]))
  let actions = 0
  let earlyBombs = 0
  while (!baseline.isRoundOver(state)) {
    assert.ok(++actions < 600)
    const id = state.currentTurn
    const me = state.players[id]
    const engine = bots[me.team]
    const target = state.lastValidPlay
    const cards = engine.makeDecision(me.hand, target, 'master', me.team, publicPlayers(state.players, id), id, {
      currentLevel: level, teamLevels: state.teamLevels, roundMeta: null, ruleProfile,
      turnOrder: state.turnOrder, publicHistory: state.playHistory, finishedPlayers: state.finishedPlayers,
      roundId: state.roundId, revision: state.revision,
    }) || []
    const cardIds = cards.map(card => card.id)
    const record = engine.getLastDecisionTrace().team
    assert.deepEqual(record.selected, cardIds)
    if (me.team === team && !target && cards.length < me.hand.length &&
      isBombType(baseline.getPlayInfo(cards, ruleProfile).type) && record.candidates[0]?.turns > 1) {
      const urgent = Object.values(state.players).some(p =>
        p.team !== me.team && p.hand.length > 0 && p.hand.length <= 2)
      if (!urgent && engine.getPossiblePlays(me.hand, null).some(move =>
        !isBombType(baseline.getPlayInfo(move, ruleProfile).type) &&
        !getPlayResourceDamage(me.hand, move).bombSplits)) earlyBombs++
    }
    const env = { playerId: id, roundId: state.roundId, expectedRevision: state.revision }
    const next = baseline.transition(state, cards.length
      ? { ...env, type: 'PLAY_CARDS', cardIds }
      : { ...env, type: 'PASS' })
    assert.ok(next.ok, next.reason)
    state = next.state
  }
  const order = state.finishedPlayers.map(id => state.players[id].team)
  assert.ok(order.length >= 2)
  return { team, first: order[0], second: order[1], actions, earlyBombs }
}

for (let i = start; i < start + pairs; i++) {
  const deal = { level: levels[i % 13], leader: seats[i % 4], mode: i & 4 ? 'no-shuffle' : 'random', seed: 700000 + i }
  console.log(JSON.stringify({ ...deal, legs: [play(deal, 'teamA'), play(deal, 'teamB')] }))
}
