import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { createApi } from '../src/server/app.ts';
import { MemoryStore } from '../src/server/core/memory-store.ts';
import { complete, completionKey } from '../src/server/core/completions.ts';
import { strandedBy } from '../src/server/core/attempts.ts';
import { rescuePoints, weekStart } from '../src/server/core/ranking.ts';
import { EDITIONS, bindingFor } from '../src/server/core/schedule.ts';
import { boardById } from '../src/shared/boards.ts';
import { initialState, move, solve, trace } from '../src/shared/engine.ts';
import type { Edition } from '../src/shared/daily.ts';

const [day1, day2, day3] = [EDITIONS[0]!, EDITIONS[1]!, EDITIONS[2]!];
const board = (edition: Edition) =>
  boardById(edition.puzzleId, edition.boardVersion);
const solution = (edition: Edition) => solve(board(edition))[0]!;
const payload = (edition: Edition, personalUndos = 0) => ({
  editionId: edition.id,
  puzzleId: edition.puzzleId,
  boardVersion: edition.boardVersion,
  sequence: solution(edition),
  personalUndos,
  favorite: 'fox',
});
const posts: Record<string, Edition> = {
  t3_one: day1,
  t3_two: day2,
  t3_three: day3,
};

function fixture(today: Edition, store = new MemoryStore()) {
  const api = new Hono().route(
    '/api',
    createApi({
      store,
      mode: 'reddit',
      now: () => new Date(`${today.date}T12:00:00Z`),
      getContext: async (c) => ({
        userId: c.req.header('x-account'),
        username: c.req.header('x-account')?.replace('t2_', ''),
        postId: c.req.header('x-post') ?? 't3_one',
      }),
      readPost: async (post) => bindingFor(posts[post] ?? day1),
      resolveUsername: async (id) => id.replace('t2_', ''),
    })
  );
  const call = (
    account: string,
    endpoint: string,
    body?: unknown,
    post = 't3_one'
  ) =>
    api.request(`/api/${endpoint}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'x-account': account,
        'x-post': post,
        'content-type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const report = (account: string, before: string[], animal: string) =>
    call(account, 'run', { before, animal });
  const play = async (account: string, edition = day1) => {
    const order = solution(edition);
    for (let i = 0; i < order.length; i++)
      await report(account, order.slice(0, i), order[i]!);
  };
  return { store, call, report, play };
}

test('Undo and Restart are counted by the server, and a smaller claim cannot hide them', async () => {
  const f = fixture(day1);
  const [a, b] = solution(day1);
  // Undo once: the second report is played from the board before the first move.
  await f.report('t2_undo', [], a!);
  await f.play('t2_undo');
  const undo = await (
    await f.call('t2_undo', 'complete', payload(day1, 0))
  ).json();
  assert.equal(undo.completion.personalUndos, 1);
  assert.equal(undo.completion.unranked, undefined);

  // Restart after two moves takes both back.
  await f.report('t2_restart', [], a!);
  await f.report('t2_restart', [a!], b!);
  await f.play('t2_restart');
  const restart = await (
    await f.call('t2_restart', 'complete', payload(day1, 0))
  ).json();
  assert.equal(restart.completion.personalUndos, 2);

  // A larger honest claim is kept.
  await f.play('t2_honest');
  const honest = await (
    await f.call('t2_honest', 'complete', payload(day1, 4))
  ).json();
  assert.equal(honest.completion.personalUndos, 4);
});

test('a rescue the server never saw is saved but kept off the leaderboards', async () => {
  const f = fixture(day1);
  const saved = await f.call('t2_ghost', 'complete', payload(day1));
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).completion.unranked, true);
  await f.play('t2_seen');
  await f.call('t2_seen', 'complete', payload(day1));
  const daily = await (await f.call('t2_ghost', 'leaderboard')).json();
  assert.equal(daily.total, 1);
  assert.equal(daily.yourPlace, null);
  const week = await (
    await f.call('t2_ghost', 'leaderboard/season?period=week')
  ).json();
  assert.equal(week.total, 1);
});

test('rescues saved before the ranked board existed are backfilled once', async () => {
  const legacy = new MemoryStore();
  for (const [id, undos] of [
    ['t2_a', 2],
    ['t2_b', 0],
  ] as const)
    await complete(legacy, day1, id, payload(day1, undos), new Date());
  const store = new MemoryStore();
  store.hashes.set(
    completionKey(day1),
    new Map(legacy.hashes.get(completionKey(day1)))
  );
  const f = fixture(day1, store);
  const board = await (await f.call('t2_a', 'leaderboard')).json();
  assert.equal(board.total, 2);
  assert.equal(board.yourPlace, 2);
  assert.deepEqual(
    board.leaders.map((row: { username: string }) => row.username),
    ['b', 'a']
  );
});

test('weekly and all-time boards add points for same-day rescues only', async () => {
  assert.equal(weekStart('2026-11-18'), '2026-11-16');
  assert.equal(weekStart('2026-11-16'), '2026-11-16');
  assert.deepEqual([0, 1, 2, 3, 9].map(rescuePoints), [3, 2, 2, 1, 1]);

  const store = new MemoryStore();
  await complete(
    store,
    day1,
    't2_star',
    payload(day1, 0),
    new Date(`${day1.date}T09:00:00Z`)
  );
  await complete(
    store,
    day2,
    't2_star',
    payload(day2, 1),
    new Date(`${day2.date}T09:00:00Z`)
  );
  await complete(
    store,
    day1,
    't2_late',
    payload(day1, 0),
    new Date(`${day3.date}T09:00:00Z`)
  );
  await complete(
    store,
    day2,
    't2_late',
    payload(day2, 0),
    new Date(`${day2.date}T09:00:00Z`)
  );
  // A retry of the same save must not add points twice.
  await complete(
    store,
    day2,
    't2_late',
    payload(day2, 0),
    new Date(`${day2.date}T10:00:00Z`)
  );

  const f = fixture(day2, store);
  const week = await (
    await f.call('t2_late', 'leaderboard/season?period=week')
  ).json();
  assert.equal(week.label, 'Week of Nov 16');
  assert.equal(week.yourPlace, 2);
  assert.equal(week.yourPoints, 3);
  assert.deepEqual(
    week.leaders.map((row: { username: string; points: number }) => [
      row.username,
      row.points,
    ]),
    [
      ['star', 5],
      ['late', 3],
    ]
  );
  const all = await (
    await f.call('t2_star', 'leaderboard/season?period=all')
  ).json();
  assert.equal(all.label, 'All time');
  assert.equal(all.yourPlace, 1);
  assert.equal(
    (await f.call('t2_star', 'leaderboard/season?period=month')).status,
    404
  );
});

test('the daily warns about a streak that today would extend', async () => {
  const store = new MemoryStore();
  await complete(store, day1, 't2_keeper', payload(day1), new Date());
  await complete(store, day2, 't2_keeper', payload(day2), new Date());
  const f = fixture(day3, store);
  const init = await (
    await f.call('t2_keeper', 'init', undefined, 't3_three')
  ).json();
  assert.equal(init.streakAtRisk, 2);
  const fresh = await (
    await f.call('t2_new', 'init', undefined, 't3_three')
  ).json();
  assert.equal(fresh.streakAtRisk, undefined);
  // Not shown once today's rescue is saved, or on an old post.
  await complete(store, day3, 't2_keeper', payload(day3), new Date());
  const done = await (
    await f.call('t2_keeper', 'init', undefined, 't3_three')
  ).json();
  assert.equal(done.streakAtRisk, undefined);
  const old = await (
    await f.call('t2_keeper', 'init', undefined, 't3_two')
  ).json();
  assert.equal(old.streakAtRisk, undefined);
});

test('the thread replay joins each opening with the stranding it caused', async () => {
  const f = fixture(day1);
  const start = initialState();
  const trap = board(day1).animals.find(
    ({ id }) =>
      trace(board(day1), start, id).legal &&
      strandedBy(board(day1), start, move(board(day1), start, id), id)
  );
  assert.ok(trap, 'Day 1 should have a trap opening');
  const clean = solution(day1)[0]!;
  const attempt = async (
    account: string,
    opening: string,
    strands: boolean
  ) => {
    const attemptId = crypto.randomUUID();
    await f.call(account, 'attempt', {
      event: 'firstMove',
      animal: opening,
      before: [],
      attemptId,
    });
    if (strands)
      await f.call(account, 'attempt', {
        event: 'firstMistake',
        animal: opening,
        before: [],
        attemptId,
      });
  };
  await attempt('t2_a', trap.id, true);
  await attempt('t2_a', clean, false);
  await attempt('t2_b', trap.id, true);
  await attempt('t2_c', clean, false);

  assert.equal((await f.call('t2_a', 'thread')).status, 403);
  await f.play('t2_a');
  await f.call('t2_a', 'complete', payload(day1, 1));
  const thread = await (await f.call('t2_a', 'thread')).json();
  assert.equal(thread.attempts, 4);
  assert.equal(thread.rescues, 1);
  const victim = strandedBy(
    board(day1),
    start,
    move(board(day1), start, trap.id),
    trap.id
  )!;
  const openings = Object.fromEntries(
    thread.openings.map((row: { animal: string }) => [row.animal, row])
  );
  assert.deepEqual(openings[trap.id], {
    animal: trap.id,
    attempts: 2,
    stranded: 2,
    victims: { [victim]: 2 },
  });
  assert.deepEqual(openings[clean], {
    animal: clean,
    attempts: 2,
    stranded: 0,
    victims: {},
  });
});

test('move reports reject illegal boards and stop once the rescue is saved', async () => {
  const f = fixture(day1);
  assert.equal((await f.report('t2_x', ['owl'], 'fox')).status, 400);
  const blocked = board(day1).animals.find(
    ({ id }) => !trace(board(day1), initialState(), id).legal
  );
  if (blocked)
    assert.equal((await f.report('t2_x', [], blocked.id)).status, 400);
  await f.play('t2_x');
  await f.call('t2_x', 'complete', payload(day1));
  const after = await (await f.report('t2_x', [], solution(day1)[0]!)).json();
  assert.equal(after.recorded, false);
});

test('the thread headline names the popular opening and its cost', async () => {
  const { threadHeadline, parseThread } =
    await import('../src/shared/thread.ts');
  assert.equal(
    threadHeadline({ attempts: 0, rescues: 0, openings: [] }),
    'You’re one of the first rescuers here. Your opening leads the thread.'
  );
  assert.equal(
    threadHeadline({
      attempts: 10,
      rescues: 4,
      openings: [
        { animal: 'turtle', attempts: 6, stranded: 3, victims: { rabbit: 3 } },
        { animal: 'fox', attempts: 4, stranded: 0, victims: {} },
      ],
    }),
    '60% of tries opened with Turtle. 50% of those stranded Rabbit.'
  );
  assert.equal(
    threadHeadline({
      attempts: 2,
      rescues: 2,
      openings: [{ animal: 'fox', attempts: 2, stranded: 0, victims: {} }],
    }),
    '100% of tries opened with Fox, and none of them stranded anyone.'
  );
  assert.throws(() =>
    parseThread({
      attempts: 1,
      rescues: 0,
      openings: [{ animal: 'owl', attempts: 1, stranded: 0, victims: {} }],
    })
  );
});

test('profile screens read the rescue index and pick up older original rescues once', async () => {
  const { rescueIndexKey } = await import('../src/server/core/completions.ts');
  const legacy = new MemoryStore();
  await complete(legacy, day1, 't2_old', payload(day1), new Date());
  // A rescue saved before the index existed: present in the edition, missing from the index.
  const store = new MemoryStore();
  store.hashes.set(
    completionKey(day1),
    new Map(legacy.hashes.get(completionKey(day1)))
  );
  const f = fixture(day3, store);
  const first = await (await f.call('t2_old', 'companion')).json();
  assert.equal(first.rescues, 1);
  assert.equal(await store.hGet(rescueIndexKey('t2_old'), day1.id), 'earned');
  // A new save is indexed directly.
  await complete(store, day2, 't2_old', payload(day2), new Date());
  const crossings = await (await f.call('t2_old', 'crossings')).json();
  assert.deepEqual(
    crossings.cards.map((card: { day: number }) => card.day).sort(),
    [1, 2]
  );
  assert.equal((await (await f.call('t2_old', 'companion')).json()).rescues, 2);
});
