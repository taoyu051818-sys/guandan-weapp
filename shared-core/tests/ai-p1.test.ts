import { describe, expect, it } from 'vitest';
import { createAIEngine, createDeck, createGame, createMatchState, getRuleProfile, PlayType,
  rankHintMoves, transition, type Card, type PlayerId, type Rank, type MatchState } from '../src';
import { createSeededRandom } from '../src/ai/random';

const profile = getRuleProfile('classic');
const seats: PlayerId[] = ['p1', 'p2', 'p3', 'p4'];
const initial = (i: number) => {
  const level = ([2, 5, 9, 'Q', 'A'] as const)[i % 5];
  const leader = seats[i % 4];
  return createMatchState({
    ...createGame(level, leader, profile, createSeededRandom(10000 + i), i & 4 ? 'no-shuffle' : 'random'),
    levelTeam: 'teamA', teamLevels: { teamA: level, teamB: level }, dealerId: leader,
  });
};

const decide = (s: MatchState, seed = 0) => {
  const id = s.currentTurn, me = s.players[id];
  const engine = createAIEngine({ ruleProfile: profile, seed });
  const ctx = { currentLevel: s.currentLevel, ruleProfile: profile, teamLevels: s.teamLevels,
    roundMeta: null, publicHistory: s.playHistory, turnOrder: s.turnOrder, finishedPlayers: s.finishedPlayers };
  const pick = engine.makeDecision(me.hand, s.lastValidPlay, 'master', me.team, s.players, id, ctx);
  const trace = engine.getLastDecisionTrace().team!;
  return { pick, trace };
};

const response = (ranks: Rank[], count = 17) => {
  const s = initial(0), deck = createDeck(2);
  const take = (rank: Rank) => deck.splice(deck.findIndex(c => c.rank === rank), 1)[0];
  s.players.p1.hand = ranks.map(take);
  s.players.p2.hand = Array(count);
  s.players.p3.hand = Array(18);
  s.players.p4.hand = Array(17);
  s.lastValidPlay = { playerId: 'p4', cards: [take('K')], type: PlayType.Single };
  return s;
};

describe('voluntary passes against opponents', () => {
  const hand: Rank[] = ['A', 'A', 'A', 'A', 3, 4, 7, 7, 8, 10, 'Q'];
  it('can decline an expensive ordinary follow and leaves no split-bomb hint', () => {
    const s = response(hand);
    for (const seed of [0, 1, 7, 31]) expect(decide(s, seed).pick).toBeNull();
    expect(decide(s).trace.reason).toBe('preserve_bomb_follow');
    expect(rankHintMoves({ hand: s.players.p1.hand, lastPlay: s.lastValidPlay, ruleProfile: profile,
      protectedGroups: [] })).toEqual([]);
  });
  it('prefers an intact response and still contests immediate danger', () => {
    expect(decide(response([...hand, 2])).pick?.map(card => card.rank)).toEqual([2]);
    expect(decide(response(hand, 1)).pick).not.toBeNull();
    expect(decide(response(['A'])).pick?.length).toBe(1);
  });
  it('preserves four jacks when following a nine would cost a bomb for just one card', () => {
    const ranks: Rank[] = ['J', 'J', 'J', 'J', 9, 9, 9, 8, 8, 6, 6, 6, 6, 6, 5, 4, 4, 4, 4];
    const s = response(ranks, 13);
    s.lastValidPlay = { playerId: 'p4', cards: [createDeck(2).filter(c => c.rank === 9)[3]],
      type: PlayType.Single };
    expect(decide(s).pick).toBeNull();
  });
  it('contests a pair when long groups can provide control without losing a bomb to a split', () => {
    const ranks: Rank[] = ['K', 'K', 'K', 'K', 'K', 'K', 'K', 'Q', 'Q', 'Q', 'Q', 'Q', 'Q',
      'J', 9, 8, 8, 8, 8, 4, 4, 4, 4, 4, 4];
    const s = response(ranks, 14);
    s.lastValidPlay = { playerId: 'p4', cards: createDeck(2).filter(c => c.rank === 'J').slice(1, 3),
      type: PlayType.Pair };
    const { pick } = decide(s);
    if (!pick?.length) throw Error('passed despite multiple controls');
    const used = pick.filter(c => c.rank === pick[0].rank).length;
    const held = ranks.filter(rank => rank === pick[0].rank).length;
    expect(used === held || held - used >= 4).toBe(true);
  });
  it('allows a two-play exit with a bomb instead of breaking it for a single', () => {
    expect(decide(response(['A', 'A', 'A', 'A', 3])).pick?.length).toBe(4);
  });
});

describe('stable partitions', () => {
  it.each([0, 1, 2, 6, 12])('keeps decisions invariant under hand permutation, deal %i', i => {
    const s = initial(i), actor = s.players[s.currentTurn], before = actor.hand.slice();
    const a = decide(s, 50000 + i);
    expect(actor.hand).toEqual(before);
    for (const cards of [before.slice().reverse(), [...before.slice(9), ...before.slice(0, 9)]]) {
      actor.hand = cards;
      const b = decide(s, 50000 + i);
      expect(b.trace.strength).toEqual(a.trace.strength);
      expect(b.trace.selected).toEqual(a.trace.selected);
      expect(b.trace.candidates).toEqual(a.trace.candidates);
    }
  });
});

// Frozen self-play positions. Each token lists the deck serials of one action.
// Replaying through the rule engine preserves pass order, contact and public history.
const deals: Array<[number, string, string[]]> = [
  // ♦J ♥4 ♣4 ♣2 ♠2 vs ♥5 ♣5
  [9, '14.68.81.6.19 24.78.37.12.25 - - 79.92.105.18.31 - - - 69 54 - - - 4.43.97.5.59.44 10.90.49.65.91.50 - - - 58.17.30.1.40 72.85.98.13.106 7.100.46.101.47 89.102.26.8.21 - - 64.36.80.76.35 - - 60.32.86.45.99 - - - 94 11 53 108 - - - 88 38 67 - - - 107 - - - 83 52 - - - 41 23 104 - - 51 - - - 56.15.82.33.87 63.22.48.61.74 - - - 62.75.34.16.42 - - - 2.28.95 - - 3.57.96 - - - 39.93 - - - 66 - - - 9 77 - - 20 - 73 -', ['2', '4']],
  // ♦10 ♣7 ♠6 vs ♥9 ♠9 ♦8
  [56, '54 - - - 106 4 - - - 1.68.28.71.70.17 24.78.12.105.67.93 - - - 85 108 - - - 72.31.44.55.27 66.25.38.59.98 - - - 91 79 52 107 - - - 16.96 30.97 - - - 60 92 43 53 - - - 6 10 80 - - 84 - - - 89 39 - - 58 - - - 18 35 90 26 2.56.15.69.41.95 - - - 13 64.23.103.49 - - - 102 14.81.40.94 11.65.37.104.50 - - - 61.20.74.77.36 3.57.29.42 - - - 82 51 - 19.73.32.45.99 - - 83 9 - - 8.75.88 - 63.22.76 7.33.87.100 - 34.101.47 -', ['6', '7']],
  // ♠Q ♥5 ♥5 ♥3 ♥3 vs ♥7 ♣7 ♠2 ♦2
  [58, '8.101.35.48.36.78 - - - 31.85.60.19.61.100 - - 20.87.75.24.22.76 - - 34.88.89.102.77.103 - - - 38.92.51.90.49 - - 26.80.39.62.47 - - - 7.46 - - 91.104 - - - 16.83.42.13.106 5.44.98.10.64 - - 12.25.79.2.41 55.68.81.94 - - - 29 93 50 54 - - 58.30.84.43 - - - 59 107 108 56.28.82.95 6.32.45.99 - - - 14.27 - - 4.97 3.57.70.96 - - - 65 - - 53 - - - 33 52 - - 37 - - - 18 23 105 67 - - 72 21 63 - - 74 - - 9 - 66 -', ['3', '5']],
  // ♦J ♠10 ♦10 ♣6 vs ♠K ♦9 ♠9 ♣6
  [86, '60.19 24.104 108.54 - - - 22.35.89.10.77 65.17.71.20.74 25.79.38.9.102 39.93.106.78.50 - - - 12 53 - - - 37.91 30.43 - - 5.59.18.72.44.98 - - - 61.87 75.34 105.51 26.52 6.73.32.86.99 1.55.14.68.27.81.40.94 2.56.15.69.28.82.41.95 3.57.16.70.29.83.42.96 - - - 11 8.21.88.101 4.58.84.97 - - 45 64 13 - 7.33.100.46 23.36.90.103 - - 67.80 - - 76 - 92 107 -', ['6', 'J']],
  // ♦J ♥J ♠10 vs ♠J ♦9
  [144, '108 - - - 13 54 - - - 27.81.28.41.57.70 86.99.33.80.88.101 61.7.21.75.22.35 64.103.11.65.12.51 - - - 1.68 20.46 107.53 - - - 71 6 79 26 - - - 30.84.97.67.39 72.44.98.82.95 24.78.50.93.106 - - 25.38.92.16.96 55.14.40.94 - - - 15.69 60.32 23.36 76.89.102.48 - - - 52 - - - 104 105 - - - 34 63 66 - - - 37 - - - 19.73.45.59.31 - - 74.87.100.62.8 - - - 2.56.29.83.4.58 - - 3.42.17.43.18.85 - - - 90 91 - - 5', ['J']],
  // ♥K ♦J ♦J vs ♣J ♣J ♠3 ♣3 ♥2 ♠2 ♦2
  [161, '32 53 108 - - - 57.42 20.46 64.23 38.51 80.106 - - 58.97 - - - 27 28 91 54 - - - 107 - - - 4 - - - 93 84 - - - 15 52 - - - 7 105 - - 30 - - - 65.78.37.85.44 13.67.26.72.31 - - 43.17.71.10.77 - - 9.76.102.48 - - - 96 62 39 - - 1.68.81.40 - - 61.74.87.100 - - 63.22.35.89 - - - 33 66 - - 3.16.70.29.83 - - - 8 73.86.45.99 - - - 21.75.101.5.59 - - - 6.60.19.24.50 - - 34.88.47.12.92 2.69.41.95 - - 25 - - 11.104 - - 18.98', ['J,J']],
  // ♥J ♦8 ♣7 vs ♥9 ♥8 ♥8 ♦7 ♥6 ♦5 ♣5
  [208, '13.67.106.92.51 - - - 68.27 80.52 65.91 - - - 14.81.40.31.98 12.79.105.76.35 - - - 3.96.71.30.5.72 60.73.61.100.8.34 - - - 97 22 104 53 108 - - - 44 66 26 50 57.70.83.42 4.59.6.7.62 - - - 16 58 88 48 49 39 54 - - - 1.94 11.24 2.56.15.69 64.77.36.90.103 - - - 95 93 - - - 19.87.101.89.10 - - - 28.82.41.78 - - - 55 17 - 37 - - 29 25 - 107 - - 45 38 - - 85.86.33.47.63 - - 9.102 - - 21 -', ['7', '8']],
  // ♥8 ♣8 ♣5 ♣4 vs ♣6 ♦6 ♥5
  [234, '19.86.99.74.100.46 65.24.104.12.66.92 - - - 28.82.41.72.44 60.73.80.70.96 25.105.51.90.26 - - - 95 102 103 107 - - - 55.68.40.2.56.15 58.71.97.5.59.18 23.77.49.11.91.50 - - - 14 32 108 - - - 31 37 54 - - - 67 - - 53 - - - 69 21 63 39 1.27.81.94 3.57.16.29.42 62.8.34.88.47 - - - 4.30 79.38 93.52 - - 22.76.35.48 - - - 7 - - 13 - - - 106 - - - 9.89 10.36 - - - 101 - - - 64 - - - 78 - - - 75 - - 43 87 - - 61 - - 6.45 -', ['4', '5', '8']],
];
const replay = (i: number, actions: string) => {
  let s = initial(i);
  for (const token of actions.split(' ')) {
    const env = { playerId: s.currentTurn, roundId: s.roundId, expectedRevision: s.revision };
    const next = transition(s, token === '-' ? { ...env, type: 'PASS' }
      : { ...env, type: 'PLAY_CARDS', cardIds: token.split('.').map(serial => 'card-' + serial) });
    if (!next.ok) throw Error(next.reason);
    s = next.state;
  }
  for (const id of s.turnOrder) if (id !== s.currentTurn) {
    s.players[id].hand = new Proxy(new Array<Card>(s.players[id].hand.length), {
      get(target, key) {
        if (key !== 'length') throw Error('read hidden hand');
        return target.length;
      },
    });
  }
  return s;
};

describe('two active opponents with complete public history', () => {
  it.each(deals)('secures third place on deal %i', (i, log, winning) => {
    const s = replay(i, log), id = s.currentTurn, me = s.players[id];
    const { pick, trace } = decide(s);
    expect(winning).toContain(pick?.map(c => c.rank).join(','));
    expect(trace.reason).toBe('endgame_forced_win');
    const hints = rankHintMoves({ hand: me.hand, lastPlay: s.lastValidPlay, ruleProfile: profile,
      protectedGroups: [], observation: { self: id, team: me.team, order: s.turnOrder, level: s.currentLevel,
        seats: s.turnOrder.map(q => ({ id: q, team: s.players[q].team, count: s.players[q].hand.length })),
        history: s.playHistory, historyComplete: true, finishedPlayers: s.finishedPlayers } });
    expect(hints[0].cards).toEqual(pick);
    for (const hint of hints) expect(winning).toContain(hint.cards.map(c => c.rank).join(','));
  });

  it('falls back on truncated or duplicated public cards', () => {
    const [i, log] = deals[0], s = replay(i, log);
    const plays = s.playHistory.filter(a => a.cards.length > 0);
    plays[1].cards[0] = plays[0].cards[0];
    expect(decide(s).trace.reason).not.toMatch(/^endgame_/);
    s.playHistory = [];
    expect(decide(s).trace.reason).not.toMatch(/^endgame_/);
  });
});

it('passes a finished partner’s jack to receive the lead when overtaking would lose third', () => {
  const s = initial(0), deck = createDeck(2);
  const take = (suit: Card['suit'], rank: Rank) =>
    deck.splice(deck.findIndex(c => c.rank === rank && c.suit === suit), 1)[0];
  s.players.p1.hand = [take('club', 9), take('diamond', 6), take('spade', 7),
    take('spade', 3), take('heart', 3), take('spade', 2)];
  // The only unseen cards are a jack and a three. The opponent's hand
  // passed into the policy contains no identities.
  take('spade', 'J');
  take('club', 3);
  s.players.p2.hand = Array(2);
  s.players.p3.hand = [];
  s.players.p4.hand = [];
  s.finishedPlayers = ['p4', 'p3'];
  s.lastValidPlay = { playerId: 'p3', cards: [take('spade', 'J')], type: PlayType.Single };
  for (const playerId of seats) {
    const count = 27 - s.players[playerId].hand.length - Number(playerId === 'p3');
    for (const card of deck.splice(0, count)) {
      s.playHistory.push({ playerId, type: PlayType.Single, cards: [card] });
    }
  }
  s.playHistory.push(s.lastValidPlay);
  const result = decide(s);
  expect(result.pick).toBeNull();
  expect(result.trace.reason).toBe('endgame_forced_pass');
});
