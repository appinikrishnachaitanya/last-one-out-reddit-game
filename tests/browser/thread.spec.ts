import { expect, test } from '@playwright/test';

// Reddit-mode server in the test process, so the replay, verified undos and season tabs run end to end.
test('a finished rescue replays the thread and the leaderboard has season tabs', async ({
  page,
}) => {
  const { createApi } = await import('../../src/server/app.ts');
  const { MemoryStore } = await import('../../src/server/core/memory-store.ts');
  const { complete } = await import('../../src/server/core/completions.ts');
  const { bindingFor, EDITIONS } =
    await import('../../src/server/core/schedule.ts');
  const { Hono } = await import('hono');
  const edition = EDITIONS[0]!;
  const store = new MemoryStore();
  const now = new Date(`${edition.date}T12:00:00.000Z`);
  const sequence = ['fox', 'rabbit', 'turtle', 'badger'];
  await complete(
    store,
    edition,
    't2_rival',
    {
      editionId: edition.id,
      puzzleId: edition.puzzleId,
      boardVersion: edition.boardVersion,
      sequence,
      personalUndos: 0,
      favorite: 'fox',
    },
    now
  );
  const app = new Hono().route(
    '/api',
    createApi({
      mode: 'reddit',
      store,
      now: () => now,
      getContext: async (c) => ({
        userId: c.req.header('x-account') ?? 't2_me',
        username: 'FernKeeper',
        postId: 't3_test',
      }),
      readPost: async () => bindingFor(edition),
      resolveUsername: async () => 'RivalKeeper',
    })
  );
  // Other players' openings: three tried Turtle first and were stranded, two opened with Fox.
  for (const [account, opening, strands] of [
    ['t2_a', 'turtle', true],
    ['t2_b', 'turtle', true],
    ['t2_c', 'turtle', true],
    ['t2_d', 'fox', false],
    ['t2_e', 'fox', false],
  ] as const) {
    const attemptId = crypto.randomUUID();
    const post = (body: unknown) =>
      app.request('/api/attempt', {
        method: 'POST',
        headers: { 'x-account': account },
        body: JSON.stringify(body),
      });
    await post({ event: 'firstMove', animal: opening, before: [], attemptId });
    if (strands)
      await post({
        event: 'firstMistake',
        animal: opening,
        before: [],
        attemptId,
      });
  }
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const response = await app.request(`${url.pathname}${url.search}`, {
      method: req.method(),
      body: req.postData() ?? undefined,
    });
    await route.fulfill({
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: await response.text(),
    });
  });
  await page.setViewportSize({ width: 390, height: 720 });
  await page.goto('http://127.0.0.1:5175/game.html');
  await expect(page.locator('canvas')).toBeVisible();
  const send = async (animal: string) => {
    await page
      .locator('.animal-picker')
      .evaluate((el) => el.setAttribute('open', ''));
    await page.locator(`[data-animal=${animal}]`).click();
    await page.locator('#send').click();
    await expect(page.locator('#restart')).toBeEnabled();
  };
  // Undo once, then solve. The saved result must carry the undo.
  await send('fox');
  await page.locator('#undo').click();
  for (const animal of sequence) await send(animal);
  await expect(page.locator('#result')).toBeVisible();
  const watch = page.getByRole('button', { name: /Watch the thread/ });
  await expect(watch).toHaveText('Watch the thread · 6 tries');
  await page.screenshot({ path: 'artifacts/features/01-result.png' });

  await watch.click();
  await expect(page.locator('#result')).toBeHidden();
  await expect(page.locator('#feedback')).toContainText(
    '50% of tries opened with Turtle. 100% of those stranded'
  );
  await page.waitForTimeout(2500);
  await page.screenshot({ path: 'artifacts/features/02-thread-replay.png' });
  await page.getByRole('button', { name: 'View result' }).click();
  await expect(page.locator('#result')).toBeVisible();

  await page.getByRole('button', { name: 'Leaderboard', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Leaderboard' });
  await expect(dialog.getByText('Your place: #2 of 2')).toBeVisible();
  await expect(dialog.locator('#leaderboard-your-score')).toHaveText(
    '1 assist'
  );
  await dialog.getByRole('button', { name: 'This week' }).click();
  await expect(dialog.locator('#leaderboard-day')).toHaveText('Week of Nov 16');
  await expect(dialog.locator('#leaderboard-your-score')).toHaveText('2 pts');
  await expect(dialog.getByRole('listitem')).toHaveCount(2);
  await page.screenshot({ path: 'artifacts/features/03-week-board.png' });
  await dialog.getByRole('button', { name: 'All time' }).click();
  await expect(dialog.locator('#leaderboard-day')).toHaveText('All time');
});
