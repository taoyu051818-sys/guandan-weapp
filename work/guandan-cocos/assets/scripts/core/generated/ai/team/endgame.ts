import { createDeck } from '../../lib/deck';
import { createMatchState, transition, type MatchState } from '../../lib/engine';
import { structuralLegalMoves } from '../../lib/legalMoves';
import { PlayType, type Card, type PlayAction, type Player, type PlayerId } from '../../types/game';
import { faceKey } from './belief';
import type { TeamObservation } from './types';

const maxCards = 10;
const maxNodes = 1600;
const maxEdges = 6000;

/** Only a closed public deck identifies the final opponent's hand. Never use
 * the server's private player objects, even to check a reconstruction. */
function publicDuel(view: TeamObservation): MatchState | null {
  if (!view.historyComplete || view.finishedPlayers.length !== 2 || view.hand.length >= maxCards) return null;
  const active = view.seats.filter(s => s.count > 0);
  const other = active.find(s => s.id !== view.self);
  if (active.length !== 2 || !other || other.team === view.team || other.count + view.hand.length > maxCards
    || !active.some(s => s.id === view.self && s.count === view.hand.length && s.team === view.team)
    || new Set(view.finishedPlayers).size !== 2
    || !view.finishedPlayers.every(id => view.seats.some(s => s.id === id && s.count === 0))) return null;

  const counts = new Map(view.seats.map(s => [s.id, s.count]));
  const deck = createDeck(view.level);
  const seen = new Set<string>();
  const consume = (card: Card) => {
    if (seen.has(card.id)) return false;
    seen.add(card.id);
    const index = deck.findIndex(c => faceKey(c) === faceKey(card));
    if (index < 0) return false;
    deck.splice(index, 1);
    return true;
  };
  if (!view.hand.every(consume)) return null;
  let latest: PlayAction | null = null;
  const passed: PlayerId[] = [];
  for (const action of view.history) {
    if (action.type === PlayType.Pass) {
      if (action.cards.length) return null;
      passed.push(action.playerId);
    } else {
      if (!action.cards.length || !action.cards.every(consume)) return null;
      counts.set(action.playerId, (counts.get(action.playerId) ?? 0) + action.cards.length);
      latest = action;
      passed.length = 0;
    }
  }
  if (deck.length !== other.count || Array.from(counts.values()).some(n => n !== 27)) return null;
  const lastCards = latest?.cards ?? [];
  const target = view.lastPlay;
  if (target && (!latest || target.playerId !== latest.playerId || target.type !== latest.type
    || target.cards.length !== latest.cards.length || !target.cards.every(c => lastCards.some(v => v.id === c.id))
    || passed.includes(view.self))) return null;

  const players = {} as Record<PlayerId, Player>;
  for (const seat of view.seats) {
    const hand = seat.id === view.self ? view.hand : seat.id === other.id ? deck : [];
    players[seat.id] = { id: seat.id, team: seat.team, hand, name: '', isAI: true, role: 'normal' };
  }
  const state = createMatchState({ players, ruleProfile: view.profile, turnOrder: [...view.order],
    currentLevel: view.level, levelTeam: view.team, dealerId: view.self, teamLevels: { teamA: view.level, teamB: view.level } });
  state.finishedPlayers = [...view.finishedPlayers];
  state.lastValidPlay = target;
  state.trick = { winningPlay: target, passedPlayerIds: target ? passed : [] };
  return state;
}

/** Return a restriction only when some first moves force third and others
 * lose it. If the deterministic work limit is hit, discard the entire search. */
export function solvePublicDuel(view: TeamObservation, roots: Card[][]) {
  const start = publicDuel(view);
  if (!start) return null;
  const memo = new Map<string, boolean>();
  const moves = new Map<string, Card[][]>();
  let nodes = 0, edges = 0;

  const next = (s: MatchState, play: Card[]) => {
    const env = { playerId: s.currentTurn, roundId: s.roundId, expectedRevision: s.revision };
    const result = transition(s, play.length
      ? { ...env, type: 'PLAY_CARDS', cardIds: play.map(c => c.id) }
      : { ...env, type: 'PASS' });
    return result.ok ? result.state : null;
  };
  const handsKey = (s: MatchState, id: PlayerId) => s.players[id].hand.map(c => c.id);
  const win = (s: MatchState): boolean | undefined => {
    if (s.finishedPlayers.length === 3) return s.finishedPlayers[2] === view.self;
    const id = s.currentTurn, t = s.lastValidPlay;
    const key = JSON.stringify([id, s.turnOrder.map(q => handsKey(s, q)), t?.playerId, t?.type,
      t?.resolution?.maxValue, t?.cards.length, s.trick.passedPlayerIds]);
    if (memo.has(key)) return memo.get(key);
    if (++nodes > maxNodes) return undefined;
    const handKey = JSON.stringify([id, handsKey(s, id)]);
    let plays = moves.get(handKey);
    if (!plays) {
      plays = structuralLegalMoves(s.players[id].hand, view.profile).sort((a, b) => b.length - a.length);
      moves.set(handKey, plays);
    }
    const ownTurn = id === view.self;
    for (const play of t ? [...plays, []] : plays) {
      if (++edges > maxEdges) return undefined;
      const child = next(s, play);
      if (!child) continue; // A legal lead need not beat the current trick.
      const outcome = win(child);
      if (outcome === undefined) return undefined;
      if (outcome === ownTurn) {
        memo.set(key, ownTurn);
        return ownTurn;
      }
    }
    memo.set(key, !ownTurn);
    return !ownTurn;
  };

  const options = start.lastValidPlay ? [...roots, []] : roots;
  const winners: Card[][] = [];
  for (const play of options) {
    const child = next(start, play);
    if (!child) return null;
    const outcome = win(child);
    if (outcome === undefined) return null;
    if (outcome) winners.push(play);
  }
  if (!winners.length || winners.length === options.length) return null;
  return { plays: winners.filter(a => a.length).sort((a, b) => b.length - a.length), nodes };
}
