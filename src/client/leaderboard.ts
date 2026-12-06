import type { DailyApi } from './daily-api';
import { parseLeaderboard, parseSeasonBoard } from '../shared/leaderboard';
import type { SeasonPeriod } from '../shared/leaderboard';

type Period = 'day' | SeasonPeriod;
type Row = {
  place: number;
  username: string | null;
  you: boolean;
  score: string;
};
type View = {
  total: number;
  yourPlace: number | null;
  yourScore: string;
  heading: string;
  rows: Row[];
};

const RULES: Record<Period, string[]> = {
  day: [
    'Fewest assists wins. Ties share a place.',
    'Each undo or restart +1 · Using a hint +1',
  ],
  week: [
    'Points for each daily rescued on its day.',
    'Clean 3 · 1–2 assists 2 · More 1',
  ],
  all: [
    'Every same-day rescue since the forest opened.',
    'Clean 3 · 1–2 assists 2 · More 1',
  ],
};

function score(assists: number): string {
  return assists === 0
    ? 'Clean'
    : `${assists.toLocaleString()} ${assists === 1 ? 'assist' : 'assists'}`;
}
const points = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'pt' : 'pts'}`;

function element(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing ${id}`);
  return node;
}

export class LeaderboardDialog {
  private dialog;
  private timer: number | undefined;
  private generation = 0;
  private loading = false;
  private lastBoard: string | undefined;
  private period: Period = 'day';
  private day = 0;

  constructor(private api: DailyApi) {
    const dialog = element('leaderboard');
    if (!(dialog instanceof HTMLDialogElement))
      throw new Error('Expected leaderboard dialog');
    this.dialog = dialog;
    dialog.addEventListener('close', () => {
      if (dialog.open) return;
      window.clearInterval(this.timer);
      this.generation++;
    });
    element('leaderboard-retry').addEventListener('click', () =>
      this.refresh()
    );
    for (const tab of dialog.querySelectorAll<HTMLButtonElement>(
      '.leaderboard-tabs button'
    ))
      tab.addEventListener('click', () => {
        const period = tab.dataset.period;
        if (period === 'day' || period === 'week' || period === 'all')
          this.show(period);
      });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) this.refresh();
    });
  }

  open(day: number): void {
    if (this.dialog.open) return;
    window.clearInterval(this.timer);
    this.day = day;
    this.dialog.showModal();
    this.show('day');
    this.timer = window.setInterval(() => {
      if (!document.hidden) this.refresh();
    }, 15000);
  }

  private show(period: Period): void {
    this.period = period;
    this.generation++;
    this.loading = false;
    this.lastBoard = undefined;
    for (const tab of this.dialog.querySelectorAll<HTMLButtonElement>(
      '.leaderboard-tabs button'
    ))
      tab.setAttribute('aria-pressed', String(tab.dataset.period === period));
    const [first, second] = RULES[period];
    const rule = element('leaderboard-rule');
    rule.replaceChildren(
      first ?? '',
      document.createElement('br'),
      second ?? ''
    );
    element('leaderboard-day').textContent = `Daily crossing · Day ${this.day}`;
    for (const id of ['place', 'rows', 'retry', 'live'])
      element(`leaderboard-${id}`).hidden = true;
    element('leaderboard-status').textContent = 'Loading rescues…';
    this.refresh();
  }

  close(): void {
    this.dialog.close();
  }

  refresh(): void {
    if (this.dialog.open && !this.loading) void this.load();
  }

  private async fetchView(): Promise<View> {
    if (this.period === 'day') {
      const board = parseLeaderboard(await this.api.request('leaderboard'));
      return {
        total: board.total,
        yourPlace: board.yourPlace,
        yourScore: board.yourAssists === null ? '' : score(board.yourAssists),
        heading: `Daily crossing · Day ${this.day}`,
        rows: board.leaders.map((row) => ({
          ...row,
          score: score(row.assists),
        })),
      };
    }
    const board = parseSeasonBoard(
      await this.api.request(`leaderboard/season?period=${this.period}`)
    );
    return {
      total: board.total,
      yourPlace: board.yourPlace,
      yourScore: board.yourPoints === null ? '' : points(board.yourPoints),
      heading: board.label,
      rows: board.leaders.map((row) => ({ ...row, score: points(row.points) })),
    };
  }

  private async load(): Promise<void> {
    const generation = this.generation;
    const isCurrent = () => this.dialog.open && this.generation === generation;
    this.loading = true;
    try {
      const view = await this.fetchView();
      if (!isCurrent()) return;
      const snapshot = JSON.stringify(view);
      if (snapshot !== this.lastBoard) {
        this.render(view);
        this.lastBoard = snapshot;
      }
      element('leaderboard-status').textContent = view.total
        ? ''
        : this.period === 'day'
          ? 'No rescues saved for this crossing yet.'
          : 'No points yet. Rescue today’s daily to get on the board.';
      element('leaderboard-live').hidden = false;
      element('leaderboard-retry').hidden = true;
    } catch {
      if (!isCurrent()) return;
      element('leaderboard-status').textContent = this.lastBoard
        ? 'Live updates are temporarily unavailable.'
        : 'Could not load the leaderboard.';
      element('leaderboard-live').hidden = true;
      element('leaderboard-retry').hidden = false;
    } finally {
      if (isCurrent()) this.loading = false;
    }
  }

  private render(view: View): void {
    element('leaderboard-day').textContent = view.heading;
    const place = element('leaderboard-place');
    const field = view.total === 1 ? 'rescuer' : 'rescuers';
    place.hidden = view.total === 0;
    element('leaderboard-position').textContent = view.yourPlace
      ? `Your place: #${view.yourPlace} of ${view.total.toLocaleString()}`
      : `${view.total.toLocaleString()} ${field} so far`;
    element('leaderboard-your-score').textContent = view.yourScore;
    const rows = element('leaderboard-rows');
    rows.hidden = view.total === 0;
    rows.replaceChildren(
      ...view.rows.map((leader) => {
        const row = document.createElement('li');
        if (leader.you) row.classList.add('leaderboard-you');
        const rank = document.createElement('span');
        rank.className = 'leaderboard-rank';
        if (leader.place === 1) rank.classList.add('leaderboard-first');
        rank.textContent = `#${leader.place}`;
        const name = document.createElement('span');
        name.className = 'leaderboard-name';
        name.textContent = leader.username ? `u/${leader.username}` : 'Rescuer';
        if (leader.you) {
          const label = document.createElement('span');
          label.className = 'leaderboard-you-label';
          label.textContent = 'You';
          name.append(label);
        }
        const value = document.createElement('span');
        value.className = 'leaderboard-score';
        value.textContent = leader.score;
        row.append(rank, name, value);
        return row;
      })
    );
  }
}
