import { boardById } from '../../shared/boards.ts';
import { isObject } from '../../shared/daily.ts';
import type { Edition } from '../../shared/daily.ts';
import { isAnimalId, move, replay } from '../../shared/engine.ts';
import type { AnimalId } from '../../shared/engine.ts';

// The server's own view of a player's solo run. Every reported move carries the board it was played on,
// so any step the player took back (Undo or Restart) shows up as a shorter or different history.
export type RunStore = {
  hGet(key: string, field: string): Promise<string | undefined>;
  hSet(key: string, values: Record<string, string>): Promise<number>;
};
type Run = { home: AnimalId[]; takeBacks: number };
export const runKey = (edition: Edition) =>
  `run:v1:${edition.id}:${edition.puzzleId}:${edition.boardVersion}`;

function parseRun(raw: string | undefined): Run | undefined {
  if (!raw) return undefined;
  const value: unknown = JSON.parse(raw);
  if (
    !isObject(value) ||
    !Array.isArray(value.home) ||
    !value.home.every(isAnimalId) ||
    typeof value.takeBacks !== 'number' ||
    !Number.isSafeInteger(value.takeBacks) ||
    value.takeBacks < 0
  )
    return undefined;
  return { home: value.home, takeBacks: value.takeBacks };
}
function sharedPrefix(a: readonly AnimalId[], b: readonly AnimalId[]) {
  let length = 0;
  while (length < a.length && length < b.length && a[length] === b[length])
    length++;
  return length;
}
const takenBack = (home: readonly AnimalId[], next: readonly AnimalId[]) =>
  home.length - sharedPrefix(home, next);

export async function recordRunMove(
  store: RunStore,
  edition: Edition,
  userId: string,
  input: unknown
): Promise<void> {
  if (
    !isObject(input) ||
    !isAnimalId(input.animal) ||
    !Array.isArray(input.before) ||
    !input.before.every(isAnimalId)
  )
    throw new Error('Invalid move report.');
  const board = boardById(edition.puzzleId, edition.boardVersion);
  if (input.before.length >= board.animals.length)
    throw new Error('Invalid move history.');
  // Throws on an illegal history or move, so only real board states are recorded.
  move(board, replay(board, input.before), input.animal);
  const key = runKey(edition);
  const current = parseRun(await store.hGet(key, userId)) ?? {
    home: [],
    takeBacks: 0,
  };
  const run: Run = {
    home: [...input.before, input.animal],
    takeBacks: current.takeBacks + takenBack(current.home, input.before),
  };
  await store.hSet(key, { [userId]: JSON.stringify(run) });
}

// Undefined means the server never saw this run, so the result can't be verified.
export async function verifiedTakeBacks(
  store: RunStore,
  edition: Edition,
  userId: string,
  sequence: readonly AnimalId[]
): Promise<number | undefined> {
  const run = parseRun(await store.hGet(runKey(edition), userId));
  return run ? run.takeBacks + takenBack(run.home, sequence) : undefined;
}
