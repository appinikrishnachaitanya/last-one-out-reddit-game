import { rescueAssists } from '../../shared/daily.ts';
import type { Completion, Edition } from '../../shared/daily.ts';
import { LEADERBOARD_LIMIT } from '../../shared/leaderboard.ts';
import type { SeasonPeriod } from '../../shared/leaderboard.ts';
import type { CompletionStore } from './completions.ts';

export const dailyRankKey = (edition: Edition) =>
  `rank:day:v1:${edition.id}:${edition.puzzleId}:${edition.boardVersion}`;
const creditedKey = (edition: Edition) => `rank:credited:v1:${edition.id}`;
export const seasonKey = (period: SeasonPeriod, date: string) =>
  period === 'all' ? 'rank:all:v1' : `rank:week:v1:${weekStart(date)}`;

// Monday of the UTC week that contains the date, as YYYY-MM-DD.
export function weekStart(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  const offset = (day.getUTCDay() + 6) % 7;
  return new Date(day.getTime() - offset * 86_400_000)
    .toISOString()
    .slice(0, 10);
}
// Mirrors the S / A / B grade players already see.
export function rescuePoints(assists: number): number {
  return assists === 0 ? 3 : assists <= 2 ? 2 : 1;
}

export async function recordRanking(
  store: CompletionStore,
  edition: Edition,
  userId: string,
  record: Completion
): Promise<void> {
  if (record.unranked) return;
  const assists = rescueAssists(record.personalUndos, record.hintUsed === true);
  // Idempotent, so a retry after a lost response repairs a missing entry.
  await store.zAdd(dailyRankKey(edition), { member: userId, score: assists });
  // Season points only count on the day itself, so replaying old crossings can't farm them.
  if (record.completedAt.slice(0, 10) !== edition.date) return;
  if ((await store.hSetNX(creditedKey(edition), userId, 'credited')) !== 1)
    return;
  // Season sets store negative points so the lowest score is the leader, like the daily board.
  const points = rescuePoints(assists);
  await Promise.all([
    store.zIncrBy(seasonKey('week', edition.date), userId, -points),
    store.zIncrBy(seasonKey('all', edition.date), userId, -points),
  ]);
}

export type RankedRow = {
  place: number;
  username: string | null;
  you: boolean;
  score: number;
};
export type Ranking = {
  total: number;
  yourPlace: number | null;
  yourScore: number | null;
  leaders: RankedRow[];
};

export async function readRanking(
  store: CompletionStore,
  key: string,
  viewer: { userId?: string; username?: string },
  resolveUsername?: (userId: string) => Promise<string | undefined>
): Promise<Ranking> {
  const [total, top, viewerScore] = await Promise.all([
    store.zCard(key),
    store.zRange(key, 0, LEADERBOARD_LIMIT - 1, { by: 'rank' }),
    viewer.userId ? store.zScore(key, viewer.userId) : undefined,
  ]);
  let place = 0;
  const placed = top.map((row, index) => {
    if (top[index - 1]?.score !== row.score) place = index + 1;
    return { ...row, place };
  });
  let yourPlace: number | null = null;
  if (viewer.userId && viewerScore !== undefined) {
    const listed = placed.find((row) => row.member === viewer.userId);
    if (listed) yourPlace = listed.place;
    else {
      // Ties share a place: find where the first player with the same score sits.
      const [first] = await store.zRange(key, viewerScore, viewerScore, {
        by: 'score',
        limit: { offset: 0, count: 1 },
      });
      const rank = first ? await store.zRank(key, first.member) : undefined;
      yourPlace = rank === undefined ? null : rank + 1;
    }
  }
  const leaders = await Promise.all(
    placed.map(async (row) => {
      const you = row.member === viewer.userId;
      const username =
        you && viewer.username
          ? viewer.username
          : await resolveUsername?.(row.member).catch(() => undefined);
      return {
        place: row.place,
        username: username ?? null,
        you,
        score: row.score,
      };
    })
  );
  return {
    total,
    yourPlace,
    yourScore: yourPlace === null ? null : (viewerScore ?? null),
    leaders,
  };
}
