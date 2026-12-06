import { isObject } from './daily.ts';

export const LEADERBOARD_LIMIT = 10;

type LeaderboardRow = {
  place: number;
  username: string | null;
  you: boolean;
  assists: number;
};

export type Leaderboard = {
  total: number;
  yourPlace: number | null;
  yourAssists: number | null;
  leaders: LeaderboardRow[];
};

export function parseLeaderboard(value: unknown): Leaderboard {
  const validPlace = (place: unknown): place is number =>
    typeof place === 'number' && Number.isSafeInteger(place) && place > 0;
  const validAssists = (assists: unknown): assists is number =>
    typeof assists === 'number' &&
    Number.isSafeInteger(assists) &&
    assists >= 0;
  if (
    !isObject(value) ||
    typeof value.total !== 'number' ||
    !Number.isSafeInteger(value.total) ||
    value.total < 0 ||
    (value.yourPlace !== null &&
      (!validPlace(value.yourPlace) || value.yourPlace > value.total)) ||
    (value.yourAssists !== null && !validAssists(value.yourAssists)) ||
    (value.yourPlace === null) !== (value.yourAssists === null) ||
    !Array.isArray(value.leaders) ||
    value.leaders.length !== Math.min(value.total, LEADERBOARD_LIMIT)
  )
    throw new Error('Invalid leaderboard response');
  const total = value.total;
  const leaders = value.leaders.map((row: unknown) => {
    if (
      !isObject(row) ||
      !validPlace(row.place) ||
      row.place > total ||
      (row.username !== null && typeof row.username !== 'string') ||
      typeof row.you !== 'boolean' ||
      !validAssists(row.assists)
    )
      throw new Error('Invalid leaderboard row');
    return {
      place: row.place,
      username: row.username,
      you: row.you,
      assists: row.assists,
    };
  });
  return {
    total,
    yourPlace: value.yourPlace,
    yourAssists: value.yourAssists,
    leaders,
  };
}

export type SeasonPeriod = 'week' | 'all';
export const isSeasonPeriod = (value: unknown): value is SeasonPeriod =>
  value === 'week' || value === 'all';

type SeasonRow = {
  place: number;
  username: string | null;
  you: boolean;
  points: number;
};
export type SeasonBoard = {
  period: SeasonPeriod;
  label: string;
  total: number;
  yourPlace: number | null;
  yourPoints: number | null;
  leaders: SeasonRow[];
};

export function parseSeasonBoard(value: unknown): SeasonBoard {
  const count = (n: unknown): n is number =>
    typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  if (
    !isObject(value) ||
    !isSeasonPeriod(value.period) ||
    typeof value.label !== 'string' ||
    !count(value.total) ||
    (value.yourPlace !== null && !count(value.yourPlace)) ||
    (value.yourPoints !== null && !count(value.yourPoints)) ||
    !Array.isArray(value.leaders) ||
    value.leaders.length > LEADERBOARD_LIMIT
  )
    throw new Error('Invalid season leaderboard');
  const leaders = value.leaders.map((row: unknown) => {
    if (
      !isObject(row) ||
      !count(row.place) ||
      (row.username !== null && typeof row.username !== 'string') ||
      typeof row.you !== 'boolean' ||
      !count(row.points)
    )
      throw new Error('Invalid season row');
    return {
      place: row.place,
      username: row.username,
      you: row.you,
      points: row.points,
    };
  });
  return {
    period: value.period,
    label: value.label,
    total: value.total,
    yourPlace: value.yourPlace,
    yourPoints: value.yourPoints,
    leaders,
  };
}
