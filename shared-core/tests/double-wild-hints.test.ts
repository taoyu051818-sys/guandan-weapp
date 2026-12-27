import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { canPlay, dealGameCards, getRuleProfile, PlayType, rankHintMoves, type PlayAction } from '../src'
import { createSeededRandom } from '../src/ai/random'

// Generated with 949004a. Hash the ordered physical ids and damage for every
// move, not just the top suggestion. Keep policy changes explicit in review.
const fixtures = [
  ['random', 'lead', 450, '48e0e4279639d9fc92c239e4b3b808d65f6ebdd991cec2eb42ddd39376dcad97'],
  ['random', 'locked', 888, '75f33d6ee40a958041e77c559bd6be540874c9e7417a369cc4ac67f6a96250b8'],
  ['random', 'follow', 5, '97acd51f5ebf11d7b888d1c781972d89837e12aad7566b5761a67801f54e4e58'],
  ['random', 'locked-follow', 6, 'd3ed76289f5319c174a30c564d6e811cfdef4df6e1a12cc798bc69136c860e67'],
  ['no-shuffle', 'lead', 40, '1d29897cf9086ce1000b76088d7dfc715839cf7f1193c6b794f68e5dc582b48e'],
  ['no-shuffle', 'locked', 51, 'eac294c5ee8cc815e94dd75d308f685c54b14a2335f752eca754b8dbe33a76a9'],
  ['no-shuffle', 'follow', 7, 'f740d1c26aaad5bfcb6e395d6cc0104e12107cab0a99598eb9fd7d9643f58b8c'],
  ['no-shuffle', 'locked-follow', 8, '0e004284580f13717eecd6a21906fc24ebce2020ccf59b3eedbbd81658035d43'],
] as const

for (const [mode, test, count, digest] of fixtures) {
  it('preserves double-wild hints for ' + mode + ' ' + test, () => {
    const seed = 2
    const ruleProfile = getRuleProfile('classic')
    const { p1: hand, p4 } = dealGameCards(2, mode, createSeededRandom(seed))
    expect(hand.filter(c => c.isRedJoker)).toHaveLength(2)
    const lastPlay: PlayAction | null = test.includes('follow')
      ? { playerId: 'p4', cards: [p4.find(c => !c.isLevelCard && c.value < 10)!], type: PlayType.Single } : null
    const cardIds = hand.filter(c => !c.isRedJoker).slice(2, 4).map(c => c.id)
    const protectedGroups = test.includes('locked') ? [{ kind: 'locked' as const, id: 'group1', cardIds }] : []
    const moves = rankHintMoves({ hand, ruleProfile, seed, lastPlay, protectedGroups })
    expect(moves).toHaveLength(count)
    expect(moves.every(m => canPlay([...m.cards], lastPlay, ruleProfile))).toBe(true)
    if (protectedGroups.length) expect(moves.some(m => m.cards.filter(c => cardIds.includes(c.id)).length === 1)).toBe(false)
    const ordered = moves.map(({ cards, damage }) => [cards.map(c => c.id), damage])
    expect(createHash('sha256').update(JSON.stringify(ordered)).digest('hex')).toBe(digest)
  })
}
