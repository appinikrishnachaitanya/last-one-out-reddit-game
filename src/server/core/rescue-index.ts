import type { Edition } from '../../shared/daily.ts';
import { loadCompletion, rescueIndexKey } from './completions.ts';
import type { CompletionStore } from './completions.ts';
import { EDITIONS, editionById } from './schedule.ts';

// Rescues of the original editions were saved before the index existed. They are checked once.
const ORIGINALS_CHECKED = 'originals-checked:v1';

export async function indexRescue(
  store: CompletionStore,
  edition: Edition,
  userId: string
): Promise<void> {
  await store.hSetNX(rescueIndexKey(userId), edition.id, 'earned');
}

export async function rescuedEditions(
  store: CompletionStore,
  userId: string
): Promise<Edition[]> {
  const indexed = await store.hGetAll(rescueIndexKey(userId));
  const found = new Map<string, Edition>();
  for (const id of Object.keys(indexed)) {
    if (id === ORIGINALS_CHECKED) continue;
    try {
      found.set(id, editionById(id));
    } catch {
      /* Obsolete edition. */
    }
  }
  if (!indexed[ORIGINALS_CHECKED]) {
    await Promise.all(
      EDITIONS.filter((edition) => !found.has(edition.id)).map(
        async (edition) => {
          if (!(await loadCompletion(store, edition, userId))) return;
          found.set(edition.id, edition);
          await indexRescue(store, edition, userId);
        }
      )
    );
    await store.hSetNX(rescueIndexKey(userId), ORIGINALS_CHECKED, 'done');
  }
  return [...found.values()];
}
