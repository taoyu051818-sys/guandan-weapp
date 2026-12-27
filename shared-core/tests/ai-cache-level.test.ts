import { describe, expect, it } from 'vitest';
import { createAIEngine } from '../src/ai';
import { createRuleMemoService } from '../src/ai/ruleMemo';
import { createDeck } from '../src/lib/deck';
import { getRuleProfile, resolvePlayForContext } from '../src/lib/rules';
import { PlayType, type Card, type Rank, type Suit } from '../src/types/game';

const ruleProfile = getRuleProfile('classic');
const create = () => createAIEngine({ seed: 3, ruleProfile });
const pick = (level: Rank, suit: Suit, ...ranks: Rank[]) => {
  const deck = createDeck(level);
  return ranks.map(rank => deck.find(card => card.rank === rank && card.suit === suit)!);
};
const straight = (level: Rank) => pick(level, 'spade', 2, 3, 4, 5, 6);
const hearts = (level: Rank) => [...pick(level, 'heart', 2, 7), ...pick(level, 'club', 4, 5, 6)];
const target = (level: Rank) => ({ type: PlayType.Single, cards: pick(level, 'club', 2), playerId: 'p1' as const });

describe('reusing one engine across levels', () => {
  it('removes the straight containing the new non-heart level card', () => {
    const engine = create();
    const whole = (level: Rank) => engine.generateAllPlays(straight(level)).some(play => play.length === 5);
    expect([whole(7), whole(2), whole(7)]).toEqual([true, false, true]);
  });

  it('moves the wildcard between physical hearts and agrees with cold candidates after restore', () => {
    const engine = create();
    const checkpoint = JSON.parse(JSON.stringify(engine.checkpoint()));
    for (const level of [2, 7, 5, 2] as const) {
      const hand = hearts(level);
      expect(engine.generateAllPlays(hand)).toEqual(create().generateAllPlays(hand));
      expect(engine.getPossiblePlays(hand, target(level))).toEqual(create().getPossiblePlays(hand, target(level)));
    }
    engine.restore(checkpoint);
    expect(engine.generateAllPlays(hearts(7))).toEqual(create().generateAllPlays(hearts(7)));
    expect(engine.getLastMetrics().cacheMissAllPlays).toBe(1);
    engine.generateAllPlays(hearts(7).reverse());
    expect(engine.getLastMetrics().cacheHitAllPlays).toBe(1);
    expect(engine.checkpoint()).toEqual(checkpoint);
  });

  it('reevaluates a previous play even when only the target changed strength', () => {
    const engine = create();
    const hand = pick(7, 'diamond', 3);
    const responses = (level: Rank) => engine.getPossiblePlays(hand, target(level)).length;
    expect([responses(7), responses(2), responses(7)]).toEqual([1, 0, 1]);
  });

  it('matches uncached resolution on both sides of a comparison', () => {
    const memo = createRuleMemoService({ metrics: create().getLastMetrics(), cacheLimit: 50, getRuleProfile: () => ruleProfile });
    const resolve = (hand: Card[], level: Rank) => {
      const last = target(level);
      expect(memo.resolvePlay(hand, last)).toEqual(resolvePlayForContext(hand, last, ruleProfile));
    };
    for (const level of [7, 2, 3, 7] as const) {
      const hand = pick(level, 'diamond', 3);
      resolve(hand, level);
      expect(memo.getPlayInfo(hand)?.maxValue).toBe(hand[0].value);
    }
  });
});
