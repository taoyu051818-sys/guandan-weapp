import { describe, expect, it } from 'vitest';
import { canPlay, createAIEngine, createDeck, getPlayInfo, getRuleProfile, PlayType,
  type Card, type Player, type PlayerId, type Rank } from '../src';
import { canClose } from '../src/ai/team/tactics';

const profile = getRuleProfile('classic');
const seats: PlayerId[] = ['p1', 'p2', 'p3', 'p4'];
const choose = (ranks: Rank[], target: Rank[], other = 17, holder = 17, seed = 0) => {
  const deck = createDeck(2);
  const take = (rank: Rank) => {
    const index = deck.findIndex(card => card.rank === rank);
    if (index === -1) throw Error('invalid test hand');
    return deck.splice(index, 1)[0];
  };
  const hand = ranks.map(take);
  const cards = target.map(take);
  const last = cards.length ? { playerId: 'p4' as const, cards, type: getPlayInfo(cards, profile)!.type } : null;
  const counts = [hand.length, other, 18, holder];
  const players = Object.fromEntries(seats.map((id, i) => [id, {
    id, name: id, team: i % 2 ? 'teamB' : 'teamA', role: 'normal', isAI: true,
    hand: i ? new Array<Card>(counts[i]) : hand,
  }])) as Record<PlayerId, Player>;
  const bot = createAIEngine({ ruleProfile: profile, seed });
  const pick = bot.makeDecision(hand, last, 'master', 'teamA', players, 'p1', {
    currentLevel: 2, teamLevels: { teamA: 2, teamB: 2 }, ruleProfile: profile,
    roundMeta: null, turnOrder: seats, publicHistory: [], finishedPlayers: [],
  });
  if (pick) expect(canPlay(pick, last, profile)).toBe(true);
  return pick?.map(card => card.rank) ?? [];
};

describe('retaining entries and contesting the lead', () => {
  const oneBomb: Rank[] = [6, 6, 6, 6, 3, 8, 'Q'];
  it('sheds the lower attachment of a full house and keeps the two kings', () => {
    const play = choose([3, 3, 3, 4, 4, 'K', 'K', 'Small', 'Big'], []);
    expect(play.sort()).toEqual([3, 3, 3, 4, 4]);
  });
  it('does not burn the only bomb when an uninvolved opponent goes from 11 cards to 10', () => {
    for (const count of [11, 10]) expect(choose(oneBomb, ['Big'], count, 15)).toEqual([]);
  });
  it('still contests the holder’s short tail and a one-card emergency', () => {
    expect(choose(oneBomb, ['Big'], 17, 4)).toEqual([6, 6, 6, 6]);
    expect(choose(oneBomb, ['Big'], 1, 17)).toEqual([6, 6, 6, 6]);
  });
  it('spends the weaker of two independent bombs and leaves the six-card bomb intact', () => {
    const hand: Rank[] = [3, 3, 3, 3, 6, 6, 6, 6, 6, 6, 7, 9, 10];
    for (const seed of [0, 1, 7, 31]) {
      expect(choose(hand, ['Big'], 17, 16, seed)).toEqual([3, 3, 3, 3]);
    }
  });
  it('does not count multiple ways of playing one long bomb as independent reserves', () => {
    expect(choose([6, 6, 6, 6, 6, 6, 3, 8, 'Q'], ['Big'])).toEqual([]);
  });
  it('requires a safe entry, an intact reply and a one-play tail for closing priority', () => {
    const line = { turns: 1, info: { type: PlayType.Single, maxValue: 16 }, splitsBomb: false,
      control: 0.95, enemyFinish: 0.01 };
    expect(canClose(line)).toBe(true);
    for (const risk of [{ control: 0.5 }, { enemyFinish: 0.2 }, { splitsBomb: true }, { turns: 2 }]) {
      expect(canClose({ ...line, ...risk })).toBe(false);
    }
  });
});
