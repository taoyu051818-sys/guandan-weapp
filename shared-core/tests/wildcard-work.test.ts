import { expect, it } from 'vitest'
import { getPlayInfos, getRuleProfile, WILDCARD_VALUES, type RuleProfile } from '../src/lib/rules'
import type { Card, PlayResolution, Suit } from '../src/types/game'

const card = (value: number, i: number): Card => ({
  id: 'mock-' + i, value, rank: 2, suit: value >= 16 ? 'joker' : 'club', isLevelCard: value === 15,
})
const wild = [0, 1].map(i => ({ ...card(15, i), id: 'w' + i, suit: 'heart' as Suit, isRedJoker: true }))

// Keep a deliberately slow oracle. The simulated hand contains no wildcards,
// so the production completion algorithm cannot also influence the reference.
function exhaustive (normal: Card[], n: number, profile: RuleProfile) {
  const out = new Map<string, PlayResolution>()
  const flush = normal.some(c => c.suit === 'club') && normal.every(c => c.suit !== 'diamond')
  const suits: Suit[] = flush ? ['club', 'spade'] : ['spade']
  for (const a of WILDCARD_VALUES) for (const b of n === 2 ? WILDCARD_VALUES : [0]) {
    const values = b ? [a, b] : [a]
    for (const suit of suits) {
      const simulated = values.map((value, i) => ({ ...card(value, i + 10), suit, isLevelCard: false }))
      const [info] = getPlayInfos([...normal, ...simulated], profile)
      if (!info) continue
      const key = info.type + info.maxValue
      if (!out.has(key)) out.set(key, { ...info, wildcardUsages: values.map((representedValue, i) => ({
        cardId: wild[i].id, representedValue, representedSuit: suit,
      })) })
    }
  }
  return Array.from(out.values())
}

it('preserves exhaustive wildcard interpretations, order, suits and physical ids', () => {
  const classic = getRuleProfile('classic')
  for (const profile of [classic, getRuleProfile('tournament'), { ...classic, enableTripleWithPair: false }]) {
    for (const values of [[3], [15], [17], [7, 7], [16, 16], [3, 4, 5], [14, 3, 5], [12, 13, 14],
      [2, 2, 2], [5, 5, 9], [5, 5, 16], [5, 16, 16], [3, 4, 5, 6], [3, 4, 5, 15], [3, 3, 4, 4],
      [6, 6, 6, 7], [6, 6, 8, 8], [12, 12, 13, 14, 14], [6, 6, 6, 7, 7], [4, 4, 4, 4, 4]]) {
      const normal = values.map(card)
      for (const n of [1, 2]) {
        expect(getPlayInfos([...normal, ...wild.slice(0, n)], profile)).toEqual(exhaustive(normal, n, profile))
      }
    }
  }
})

it('bounds work for a double-wild straight independent of machine speed', () => {
  let reads = 0
  const normal = [3, 4, 5].map((v, i) => ({ ...card(v, i), id: 'card' + i, rank: v as Card['rank'], get value () { reads++; return v } }))
  expect(getPlayInfos([...normal, ...wild], getRuleProfile('classic'))).toHaveLength(6)
  expect(reads).toBeLessThan(100)
})
