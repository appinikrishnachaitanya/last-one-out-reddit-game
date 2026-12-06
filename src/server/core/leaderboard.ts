import { parseCompletion } from '../../shared/daily.ts';
import type { Edition } from '../../shared/daily.ts';
import type { Leaderboard } from '../../shared/leaderboard.ts';
import { completionKey } from './completions.ts';
import type { CompletionStore } from './completions.ts';
import { dailyRankKey, readRanking, recordRanking } from './ranking.ts';

const backfillKey = 'rank:backfilled:v1';

// Rescues saved before the ranked set existed are copied in once, so old dailies keep their boards.
async function backfill(store: CompletionStore, edition: Edition) {
  const field = dailyRankKey(edition);
  if (await store.hGet(backfillKey, field)) return;
  const saved = await store.hGetAll(completionKey(edition));
  for (const [userId, raw] of Object.entries(saved)) {
    try {
      const record = parseCompletion(JSON.parse(raw), edition);
      // Only the daily place is restored. Season points were never awarded for these.
      if (!record.unranked)
        await store.zAdd(dailyRankKey(edition), {
          member: userId,
          score: record.personalUndos + Number(record.hintUsed === true),
        });
    } catch {
      // Skip an unreadable record without losing the rest of the board.
    }
  }
  await store.hSetNX(backfillKey, field, 'done');
}

export { recordRanking };

export async function readLeaderboard(
  store: CompletionStore,
  edition: Edition,
  viewer: { userId?: string; username?: string },
  resolveUsername?: (userId: string) => Promise<string | undefined>
): Promise<Leaderboard> {
  await backfill(store, edition);
  const ranking = await readRanking(
    store,
    dailyRankKey(edition),
    viewer,
    resolveUsername
  );
  return {
    total: ranking.total,
    yourPlace: ranking.yourPlace,
    yourAssists: ranking.yourScore,
    leaders: ranking.leaders.map(({ score, ...row }) => ({
      ...row,
      assists: score,
    })),
  };
}
