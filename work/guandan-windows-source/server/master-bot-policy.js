import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { createAIEngine, createAIWorkerRequest, getRuleProfile, ruleProfileKey } = require('../../../shared-core/dist')

export const MASTER_BOT_DIFFICULTY = 'master'

const seats = ['p1', 'p2', 'p3', 'p4']

export const roundMetaForAI = value => {
  if (value == null) return null
  if (typeof value !== 'object' || typeof value.fromTribute !== 'boolean' || typeof value.isAntiTribute !== 'boolean') {
    throw new Error('机器人局次上下文无效')
  }
  return { fromTribute: value.fromTribute, isAntiTribute: value.isAntiTribute }
}

const validateTable = (state, playerId) => {
  if (!seats.includes(playerId)) throw new Error('机器人席位无效')
  const player = state?.players?.[playerId]
  if (!player || !Array.isArray(player.hand)) throw new Error('机器人席位状态缺失')
  const order = state.turnOrder
  if (!Array.isArray(order) || order.length !== seats.length || new Set(order).size !== seats.length || !order.every(id => seats.includes(id))) {
    throw new Error('牌桌轮次顺序无效')
  }
  const teams = order.map(id => state.players?.[id]?.team)
  if (!teams.every(team => ['teamA', 'teamB'].includes(team)) || teams[0] !== teams[2] || teams[1] !== teams[3] || teams[0] === teams[1]) {
    throw new Error('牌桌队伍数据无效')
  }
  return { player, expectedTeam: player.team }
}

export const createRoomBotPolicy = ({
  ruleProfile = getRuleProfile('classic'),
  seed = Math.floor(Math.random() * 0x1_0000_0000),
  checkpoint,
} = {}) => {
  const engine = createAIEngine({ ruleProfile, seed })
  if (checkpoint) engine.restore(checkpoint)

  const decisionInput = ({ state, teamLevels, playerId }) => {
    if (!state?.ruleProfile || ruleProfileKey(state.ruleProfile) !== ruleProfileKey(engine.ruleProfile)) {
      throw new Error('机器人规则配置与牌局不一致')
    }
    const { player, expectedTeam } = validateTable(state, playerId)
    const currentLevel = state.currentLevel
    // Keep opponent faces outside the policy boundary, including legacy helpers.
    const publicPlayers = Object.fromEntries(seats.map(seat => [seat, {
      id: seat, name: '', isAI: state.players[seat].isAI, team: state.players[seat].team,
      hand: seat === playerId ? player.hand : new Array(state.players[seat].hand.length),
    }]))
    return {
      hand: player.hand, lastPlay: state.lastValidPlay, difficulty: MASTER_BOT_DIFFICULTY,
      myTeam: expectedTeam, players: publicPlayers, myPlayerId: playerId,
      aiContext: {
        currentLevel,
        teamLevels: teamLevels || state.teamLevels || { teamA: currentLevel, teamB: currentLevel },
        roundMeta: roundMetaForAI(state.roundMeta),
        turnOrder: state.turnOrder,
        publicHistory: state.playHistory ?? state.playArea,
        finishedPlayers: state.finishedPlayers,
        roundId: state.roundId,
        revision: state.revision,
        ruleProfile: engine.ruleProfile,
      },
    }
  }
  const chooseCards = input => {
    const { hand, lastPlay, difficulty, myTeam, players, myPlayerId, aiContext } = decisionInput(input)
    return engine.makeDecision(hand, lastPlay, difficulty, myTeam, players, myPlayerId, aiContext)
  }

  return Object.freeze({
    ruleProfile: engine.ruleProfile,
    chooseCards,
    workerRequest: (id, input) => createAIWorkerRequest(id, decisionInput(input), { seed }, engine.checkpoint()),
    checkpoint: () => engine.checkpoint(),
    restore: value => engine.restore(value),
    reset: () => engine.reset(),
    getLastMetrics: () => engine.getLastMetrics(),
    getLastDecisionTrace: () => engine.getLastDecisionTrace(),
  })
}
