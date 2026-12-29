import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { canPlay, dealGameCards, getRuleProfile, PlayType, rankHintMoves, type PlayAction } from '../src'
import { createSeededRandom } from '../src/ai/random'

// Preserve the pre-change (ffb0490) physical candidates and damage independently
// of ranking. The ordered digest also covers the canonical hand planner's order.
const fixtures = [
  ['random', 'lead', 450, '9d62bff72c989563ef1956fdea9017a0cac401e0a9212d237fd3008cfd7bccee',
    'c5cb51c9f717a307a351b351139b8dc40ebc0faf8aae70e9e93b9e78187f3c6b'],
  ['random', 'locked', 888, '4752fa421483fdb855f5a9d65c75dcaf79e13b751af930da70af5be80ba54da1',
    '63307735ac4c70f0e4db6498138c1216aa7af2cbb7c83866e3db56a585c8f0a2'],
  ['random', 'follow', 5, 'ea80bc58423c7e68a4ab98b9ddc865d98e2edcbcd2fb61542121d0b64cc564e3',
    '0f5f3c434f3123911eb292d41953062f94d2d5fef0b02aa6e26ba1313d671bca'],
  ['random', 'locked-follow', 6, '6d6b5114c34e1e60173557e3042f2b0366e370315c0ebbdead46536e9b930fca',
    '37a5fe57a502e158159654190516e25bbdf7d8352ef038fa50c115c005c8902b'],
  ['no-shuffle', 'lead', 40, '922bf839d497834ffffbf4061e6ec96aa477a9bde035ea80745ad2f2ba22f5b8',
    '4f59a1f4bef32eecf600ab1469822cf45a85f43f85871248d940454f2e7299c0'],
  ['no-shuffle', 'locked', 51, '4b63a25c8dc0640cb2f8a9b52a400c4b15e2ea8ae637b57e6ded8d8f8781c4d1',
    '8776b44c6edae3d4c2a306e2198d2aa23dd334cca4172cef43e17fec36fb9606'],
  ['no-shuffle', 'follow', 7, 'f740d1c26aaad5bfcb6e395d6cc0104e12107cab0a99598eb9fd7d9643f58b8c',
    'cddb3c5cf4ef661246d6e9f4c7c387ef2f2fbdac50933491cafa49b234248350'],
  ['no-shuffle', 'locked-follow', 8, '0e004284580f13717eecd6a21906fc24ebce2020ccf59b3eedbbd81658035d43',
    '427e77889e9fa84757ea4e677d0926f2177bf86861b780244f8e60b61c819fe6'],
] as const

for (const [mode, test, count, digest, unorderedDigest] of fixtures) {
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
    const candidates = moves.map(({ cards, damage: { score: _position, ...damage } }) =>
      JSON.stringify([cards.map(c => c.id), damage])).sort()
    expect(createHash('sha256').update(JSON.stringify(candidates)).digest('hex')).toBe(unorderedDigest)
    const ordered = moves.map(({ cards, damage }) => [cards.map(c => c.id), damage])
    expect(createHash('sha256').update(JSON.stringify(ordered)).digest('hex')).toBe(digest)
  })
}
