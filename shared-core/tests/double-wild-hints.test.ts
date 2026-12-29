import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { canPlay, dealGameCards, getRuleProfile, PlayType, rankHintMoves, type PlayAction } from '../src'
import { createSeededRandom } from '../src/ai/random'

// Preserve the pre-change (ffb0490) physical candidates and damage independently
// of ranking. The ordered digest also covers the tactical ranking of these same options.
const fixtures = [
  ['random', 'lead', 450, 'b06a02c4ee3a4a641c544527add0df468608abb59cdd296fe93ae39cc02fe0a0',
    'c5cb51c9f717a307a351b351139b8dc40ebc0faf8aae70e9e93b9e78187f3c6b'],
  ['random', 'locked', 888, '247a6b41de875b2fd75bdda6a4cef5cc9eb95cbbab059ef353f9601474aaa7a6',
    '63307735ac4c70f0e4db6498138c1216aa7af2cbb7c83866e3db56a585c8f0a2'],
  ['random', 'follow', 5, 'ea80bc58423c7e68a4ab98b9ddc865d98e2edcbcd2fb61542121d0b64cc564e3',
    '0f5f3c434f3123911eb292d41953062f94d2d5fef0b02aa6e26ba1313d671bca'],
  ['random', 'locked-follow', 6, '6d6b5114c34e1e60173557e3042f2b0366e370315c0ebbdead46536e9b930fca',
    '37a5fe57a502e158159654190516e25bbdf7d8352ef038fa50c115c005c8902b'],
  ['no-shuffle', 'lead', 40, 'eab75e23bde74c511e887b43d5387b56652cc93c48910057d2c87328f8dfddfa',
    '4f59a1f4bef32eecf600ab1469822cf45a85f43f85871248d940454f2e7299c0'],
  ['no-shuffle', 'locked', 51, '4a2601501b5ca1cafc88e2b416686f0eade272c1285ee43bc63d9f81099f20d7',
    '8776b44c6edae3d4c2a306e2198d2aa23dd334cca4172cef43e17fec36fb9606'],
  ['no-shuffle', 'follow', 7, '8eb4bf9f16401f52101e090efa5a05a751e975de71a94860869df0b821c97192',
    'cddb3c5cf4ef661246d6e9f4c7c387ef2f2fbdac50933491cafa49b234248350'],
  ['no-shuffle', 'locked-follow', 8, '7d9020ff3628214fdbbf6b4aaabeb840d7153e1f25156c95f2412876ed0a097e',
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
