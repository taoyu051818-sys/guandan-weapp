import type { Card, PlayResolution } from '../../types/game';
import { isBombType } from '../scoring';
import type { RouteEstimate } from './types';

/** A long low combination often needs a free lead. Count every card, including
 * the pair in a full house. Aces, level cards and jokers can buy later entries. */
export const cardEconomy = (
  cards: readonly Card[], info: PlayResolution, remainingTurns: number, following: boolean, partnerCards: number,
): number => {
  if (isBombType(info.type)) {
    // Bomb strength increases by 1,000 per size, with flushes between five
    // and six. Keep the stronger option unless it buys a one-play exit.
    return remainingTurns > 1 ? -0.06 * info.maxValue : 0;
  }
  if (following) return -9 * cards.reduce((sum, card) => sum + Math.max(0, card.value - 13), 0);
  if (remainingTurns <= 1 || partnerCards === 1) return 0;

  let value = cards.length >= 5 ? 48 : 0;
  for (const card of cards) {
    value += card.value < 14 ? (14 - card.value) * 4 : -(card.value - 13) * 14;
    if (card.isRedJoker) value -= 35;
  }
  return value - 18 * Math.max(0, info.maxValue - 11);
};

type Reply = {
  info: PlayResolution;
  turns: number;
  splitsBomb: boolean;
};

/** Count disjoint controls from the planned partition. Overlapping variants
 * of a single four-of-a-kind must not make it look expendable. */
export const assessContest = (whole: RouteEstimate, holderCount: number, targetSize: number) => {
  const reserve = whole.types.filter(isBombType).length >= 2;
  const closing = holderCount <= 6;
  return {
    // Keep the only bomb on a long route unless the holder is approaching
    // the finish. A short bystander alone is not a reason to spend it.
    canWait: (choices: readonly Reply[]) =>
      !reserve && !closing && choices.every(choice => choice.turns > 2),
    // Intact bombs may compete with ordinary replies on the same score scale.
    // Preserve the option to pass if a lone card would cost us a natural bomb.
    promote: (choice: Reply, mustSplit: boolean) =>
      !choice.splitsBomb && isBombType(choice.info.type) && (choice.turns === 1
        || (reserve && mustSplit && targetSize > 1)
        || (closing && choice.turns <= 2 && choice.turns < whole.turns)),
  };
};

/** A one-play tail matters only if we are likely to get another turn
 * before an opponent finishes. This is a heuristic, not a forced win. */
export const canClose = (choice: Reply & { control: number; enemyFinish: number }): boolean =>
  choice.turns === 1 && !choice.splitsBomb && choice.control > 0.75 && choice.enemyFinish < 0.03;
