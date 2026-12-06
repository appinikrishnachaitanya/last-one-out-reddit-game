import { isAnimalId } from './engine.ts';
import type { AnimalId } from './engine.ts';

export type CommunityMove = {
  number: number;
  username: string;
  animal: AnimalId;
  outcome: 'home' | 'stranded' | 'rescued';
  stranded?: AnimalId;
};
export type CommunityVotes = {
  version: number;
  tally: Partial<Record<AnimalId, number>>;
  own?: AnimalId;
};
export type CommunityBoard = {
  channel: string;
  home: AnimalId[];
  moveNumber: number;
  attempts: number;
  successfulRescues: number;
  log: CommunityMove[];
  contributors: string[];
  lastRescue: string[];
  replayAvailable?: boolean;
  votes?: CommunityVotes;
  voteOutcome?: 'chosen' | 'different';
  canMove: boolean;
  signedIn: boolean;
};

export function leadingAnimals(tally: CommunityVotes['tally']): AnimalId[] {
  const candidates = Object.entries(tally).flatMap(
    ([animal, count]): [AnimalId, number][] =>
      isAnimalId(animal) && typeof count === 'number' ? [[animal, count]] : []
  );
  const highest = Math.max(0, ...candidates.map(([, count]) => count));
  return highest > 0
    ? candidates
        .filter(([, count]) => count === highest)
        .map(([animal]) => animal)
    : [];
}

const count = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const animals = (value: unknown): value is AnimalId[] =>
  Array.isArray(value) && value.every(isAnimalId);
const names = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((name) => typeof name === 'string');
const outcomes = ['home', 'stranded', 'rescued'] as const;

function parseMove(value: unknown): CommunityMove | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const row: Record<string, unknown> = { ...value };
  const outcome = outcomes.find((option) => option === row.outcome);
  if (
    !count(row.number) ||
    typeof row.username !== 'string' ||
    !isAnimalId(row.animal) ||
    !outcome ||
    (row.stranded !== undefined && !isAnimalId(row.stranded))
  )
    return undefined;
  return {
    number: row.number,
    username: row.username,
    animal: row.animal,
    outcome,
    ...(isAnimalId(row.stranded) ? { stranded: row.stranded } : {}),
  };
}

function parseVotes(value: unknown): CommunityVotes | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const votes: Record<string, unknown> = { ...value };
  if (!count(votes.version) || !votes.tally || typeof votes.tally !== 'object')
    return undefined;
  const tally: CommunityVotes['tally'] = {};
  for (const [animal, n] of Object.entries(votes.tally))
    if (isAnimalId(animal) && count(n)) tally[animal] = n;
  return {
    version: votes.version,
    tally,
    ...(isAnimalId(votes.own) ? { own: votes.own } : {}),
  };
}

// Validates the shared board the server sends before the client draws it.
export function parseCommunityBoard(value: unknown): CommunityBoard {
  if (!value || typeof value !== 'object')
    throw new Error('The shared board could not load.');
  const board: Record<string, unknown> = { ...value };
  const log = Array.isArray(board.log) ? board.log.map(parseMove) : undefined;
  if (
    typeof board.channel !== 'string' ||
    !animals(board.home) ||
    !count(board.moveNumber) ||
    !count(board.attempts) ||
    !count(board.successfulRescues) ||
    !log ||
    !log.every((move) => move !== undefined) ||
    !names(board.contributors) ||
    !names(board.lastRescue) ||
    typeof board.canMove !== 'boolean' ||
    typeof board.signedIn !== 'boolean'
  )
    throw new Error('The shared board could not load.');
  const votes = parseVotes(board.votes);
  return {
    channel: board.channel,
    home: board.home,
    moveNumber: board.moveNumber,
    attempts: board.attempts,
    successfulRescues: board.successfulRescues,
    log: log.flatMap((move) => (move ? [move] : [])),
    contributors: board.contributors,
    lastRescue: board.lastRescue,
    ...(board.replayAvailable === true ? { replayAvailable: true } : {}),
    ...(votes ? { votes } : {}),
    ...(board.voteOutcome === 'chosen' || board.voteOutcome === 'different'
      ? { voteOutcome: board.voteOutcome }
      : {}),
    canMove: board.canMove,
    signedIn: board.signedIn,
  };
}
