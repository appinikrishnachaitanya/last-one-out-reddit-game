import { PlayerError } from './errors.ts';
import {
  rescueIdentity,
  verifyRecovery,
} from '../../shared/rescue-identity.ts';
import { validElapsed } from '../../shared/daily.ts';
import { boardById } from '../../shared/boards.ts';
import { recordRanking } from './ranking.ts';
import {
  initialState,
  trace,
  isAnimalId,
  validateSolution,
} from '../../shared/engine.ts';
import { isObject, parseCompletion } from '../../shared/daily.ts';
import type { AnimalId } from '../../shared/engine.ts';
import type { Completion, Community, Edition } from '../../shared/daily.ts';
export type CompletionStore = {
  hSetNX(key: string, field: string, value: string): Promise<number>;
  hGet(key: string, field: string): Promise<string | undefined>;
  hGetAll(key: string): Promise<Record<string, string>>;
  zAdd(key: string, ...members: RankedMember[]): Promise<number>;
  zIncrBy(key: string, member: string, value: number): Promise<number>;
  zCard(key: string): Promise<number>;
  zScore(key: string, member: string): Promise<number | undefined>;
  zRank(key: string, member: string): Promise<number | undefined>;
  zRange(
    key: string,
    start: number,
    stop: number,
    options?: {
      by: 'score' | 'rank';
      limit?: { offset: number; count: number };
    }
  ): Promise<RankedMember[]>;
};
export type RankedMember = { member: string; score: number };
// One hash per player lists every edition they rescued, so profile screens read it once.
export const rescueIndexKey = (userId: string) => `rescue-cards:v1:${userId}`;
export const completionKey = (edition: Edition) =>
  `rescues:v1:${edition.id}:${edition.puzzleId}:${edition.boardVersion}`;
export async function loadCompletion(
  store: CompletionStore,
  edition: Edition,
  userId: string
): Promise<Completion | null> {
  const raw = await store.hGet(completionKey(edition), userId);
  return raw ? parseCompletion(JSON.parse(raw), edition) : null;
}
export async function community(
  store: CompletionStore,
  edition: Edition
): Promise<Community> {
  const rows = await store.hGetAll(completionKey(edition));
  const openings: Community['openings'] = {};
  const traps: NonNullable<Community['traps']> = {};
  let total = 0;
  for (const raw of Object.values(rows)) {
    let record: Completion;
    try {
      record = parseCompletion(JSON.parse(raw), edition);
    } catch {
      // One unreadable row must not break the results screen for every player.
      continue;
    }
    total++;
    if (record.openingTrap)
      traps[record.openingTrap] = (traps[record.openingTrap] ?? 0) + 1;
    openings[record.opening] = (openings[record.opening] ?? 0) + 1;
  }
  return { total, openings, ...(Object.keys(traps).length ? { traps } : {}) };
}
export async function complete(
  store: CompletionStore,
  edition: Edition,
  userId: string,
  input: unknown,
  now: Date,
  firstMove?: AnimalId,
  options: { unranked?: boolean } = {}
): Promise<{
  validated: true;
  firstCompletion: boolean;
  completion: Completion;
  community: Community;
}> {
  if (!userId) throw new PlayerError('Sign in to Reddit to save your rescue');
  if (
    !isObject(input) ||
    input.editionId !== edition.id ||
    input.puzzleId !== edition.puzzleId ||
    input.boardVersion !== edition.boardVersion
  )
    throw new PlayerError(
      'Wrong edition or board version. Reopen this daily post.'
    );
  if (
    !validateSolution(
      boardById(edition.puzzleId, edition.boardVersion),
      input.sequence
    )
  )
    throw new PlayerError(
      'The rescue sequence is illegal, incomplete, or malformed'
    );
  if (
    typeof input.personalUndos !== 'number' ||
    !Number.isSafeInteger(input.personalUndos) ||
    input.personalUndos < 0 ||
    input.personalUndos > 1_000_000 ||
    (input.elapsedSeconds !== undefined &&
      !validElapsed(input.elapsedSeconds)) ||
    !isAnimalId(input.favorite)
  )
    throw new PlayerError('Invalid personal result');
  const opening = input.sequence[0];
  if (!opening) throw new PlayerError('Missing opening');
  const board = boardById(edition.puzzleId, edition.boardVersion);
  const trap = input.openingTrap;
  const verifiedTrap =
    input.personalUndos > 0 &&
    isAnimalId(trap) &&
    trace(board, initialState(), trap).legal &&
    board.animals.some(
      ({ id }) =>
        id !== trap &&
        trace(board, initialState(), id).legal &&
        trace(board, { home: [trap] }, id).obstacle?.kind === 'bridge'
    );
  const recovered =
    verifiedTrap || verifyRecovery(board, input.recovery, input.personalUndos);
  const record: Completion = {
    ...(recovered ? { recovered: true } : {}),
    identity: rescueIdentity(board, input.sequence, { recovered }),
    editionId: edition.id,
    puzzleId: edition.puzzleId,
    boardVersion: edition.boardVersion,
    sequence: [...input.sequence],
    opening,
    ...(firstMove ? { firstMove } : {}),
    ...(verifiedTrap ? { openingTrap: trap } : {}),
    personalUndos: input.personalUndos,
    ...(input.hintUsed === true ? { hintUsed: true } : {}),
    ...(validElapsed(input.elapsedSeconds)
      ? { elapsedSeconds: input.elapsedSeconds }
      : {}),
    ...(options.unranked ? { unranked: true } : {}),
    favorite: input.favorite,
    completedAt: now.toISOString(),
  };
  // One atomic record is also the community contribution. No separate increment can double-count or get lost.
  const firstCompletion =
    (await store.hSetNX(
      completionKey(edition),
      userId,
      JSON.stringify(record)
    )) === 1;
  const saved = await loadCompletion(store, edition, userId);
  if (!saved) throw new PlayerError('Rescue was not confirmed. Please retry.');
  // The rescue is already saved. Index and ranking hiccups must not turn it into an error.
  await store
    .hSetNX(rescueIndexKey(userId), edition.id, 'earned')
    .catch(() => undefined);
  await recordRanking(store, edition, userId, saved).catch(() => undefined);
  return {
    validated: true,
    firstCompletion,
    completion: saved,
    community: await community(store, edition),
  };
}
