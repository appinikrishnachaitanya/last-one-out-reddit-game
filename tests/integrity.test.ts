import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { createApi, hintUsedKey } from '../src/server/app.ts';
import { MemoryStore } from '../src/server/core/memory-store.ts';
import {
  community,
  complete,
  completionKey,
} from '../src/server/core/completions.ts';
import { readCommunity } from '../src/server/core/community-board.ts';
import { EDITIONS, bindingFor } from '../src/server/core/schedule.ts';
import { boardById } from '../src/shared/boards.ts';
import { parseCompanion } from '../src/shared/companion.ts';
import { solve } from '../src/shared/engine.ts';

const day1 = EDITIONS[0]!;
const solution = solve(boardById(day1.puzzleId, day1.boardVersion))[0]!;
const clean = {
  editionId: day1.id,
  puzzleId: day1.puzzleId,
  boardVersion: day1.boardVersion,
  sequence: solution,
  personalUndos: 0,
  favorite: 'fox',
};

function fixture() {
  const store = new MemoryStore();
  const hints = new Map<string, number>();
  const api = new Hono().route(
    '/api',
    createApi({
      store,
      mode: 'reddit',
      now: () => new Date('2026-11-18T12:00:00Z'),
      getContext: async (c) => ({
        userId: c.req.header('x-account'),
        postId: 't3_daily',
      }),
      readPost: async () => bindingFor(day1),
      hintRefill: async (id, consume) => {
        const granted = consume && !hints.has(id);
        if (granted) hints.set(id, Date.now() + 900_000);
        return { granted, refillAt: hints.get(id) ?? 0 };
      },
    })
  );
  const call = (account: string, endpoint: string, body?: unknown) =>
    api.request(`/api/${endpoint}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'x-account': account, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  // Reports each move the way the client does, so the server sees the run.
  const play = async (account: string) => {
    for (let i = 0; i < solution.length; i++)
      await call(account, 'run', {
        before: solution.slice(0, i),
        animal: solution[i],
      });
  };
  return { store, call, play };
}

test('a hint charged by the server counts as an assist even if the client hides it', async () => {
  const { store, call, play } = fixture();
  await play('t2_hinter');
  await play('t2_honest');
  const hint = await (await call('t2_hinter', 'hint', {})).json();
  assert.equal(hint.granted, true);
  assert.equal(await store.hGet(hintUsedKey(day1), 't2_hinter'), '1');

  const saved = await (
    await call('t2_hinter', 'complete', { ...clean, hintUsed: false })
  ).json();
  assert.equal(saved.completion.hintUsed, true);

  await call('t2_honest', 'complete', clean);
  const board = await (await call('t2_honest', 'leaderboard')).json();
  assert.equal(board.yourPlace, 1);
  assert.deepEqual(
    board.leaders.map((row: { assists: number }) => row.assists),
    [0, 1]
  );
});

test('a player who never asked for a hint is not marked as hinted', async () => {
  const { call } = fixture();
  const saved = await (await call('t2_solo', 'complete', clean)).json();
  assert.equal(saved.completion.hintUsed, undefined);
});

test('one corrupt completion row does not break community totals', async () => {
  const store = new MemoryStore();
  await complete(store, day1, 't2_good', clean, new Date());
  await store.hSet(completionKey(day1), { t2_broken: '{"not":"a rescue"}' });
  const totals = await community(store, day1);
  assert.equal(totals.total, 1);
  assert.equal(totals.openings[solution[0]!], 1);
});

test('a corrupt shared board is refused instead of being reset', async () => {
  await assert.rejects(
    readCommunity(
      { get: async () => '{"home":"nope"}', commit: async () => false },
      't3_daily',
      day1
    ),
    /corrupt/
  );
});

test('companion profiles keep only the known fields', () => {
  assert.deepEqual(
    parseCompanion({
      animal: 'fox',
      scarf: 'moss',
      accessory: 'coat',
      padding: 'x'.repeat(10_000),
    }),
    { animal: 'fox', scarf: 'moss', accessory: 'coat' }
  );
  assert.equal(
    parseCompanion({ animal: 'owl', scarf: 'moss', accessory: 'coat' }),
    undefined
  );
  assert.equal(
    parseCompanion({ animal: 'fox', scarf: 'toString', accessory: 'none' }),
    undefined
  );
});

test('internal failures reach players as a generic message, not the raw error', async () => {
  const store = new MemoryStore();
  store.hGet = async () => {
    throw new Error('ECONNRESET redis-internal-host:6379');
  };
  const api = new Hono().route(
    '/api',
    createApi({
      store,
      mode: 'reddit',
      now: () => new Date('2026-11-18T12:00:00Z'),
      getContext: async () => ({ userId: 't2_x', postId: 't3_daily' }),
      readPost: async () => bindingFor(day1),
    })
  );
  const error = console.error;
  console.error = () => undefined;
  try {
    const init = await api.request('/api/init');
    assert.equal(init.status, 503);
    assert.equal(
      (await init.json()).error,
      'The daily could not load. Please retry.'
    );
    const saved = await api.request('/api/complete', {
      method: 'POST',
      body: JSON.stringify(clean),
    });
    assert.equal(saved.status, 503);
    assert.doesNotMatch((await saved.json()).error, /redis/);
  } finally {
    console.error = error;
  }
  // A player-facing rule still explains itself.
  const { call } = fixture();
  const wrong = await call('t2_y', 'complete', { ...clean, sequence: [] });
  assert.equal(wrong.status, 400);
  assert.match((await wrong.json()).error, /illegal, incomplete, or malformed/);
});
