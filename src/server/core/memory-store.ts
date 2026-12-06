// Local demo/test adapter only. Production always injects Devvit Redis.
export class MemoryStore {
  hashes = new Map<string, Map<string, string>>();
  changed: () => void = () => {};
  async hGet(key: string, field: string): Promise<string | undefined> {
    return this.hashes.get(key)?.get(field);
  }
  async hGetAll(key: string): Promise<Record<string, string>> {
    return Object.fromEntries(this.hashes.get(key) ?? []);
  }
  async hSetNX(key: string, field: string, value: string): Promise<number> {
    const hash = this.hashes.get(key) ?? new Map<string, string>();
    this.hashes.set(key, hash);
    if (hash.has(field)) return 0;
    hash.set(field, value);
    this.changed();
    return 1;
  }
  async hSet(key: string, values: Record<string, string>): Promise<number> {
    const hash = this.hashes.get(key) ?? new Map<string, string>();
    this.hashes.set(key, hash);
    let added = 0;
    for (const [field, value] of Object.entries(values)) {
      if (!hash.has(field)) added++;
      hash.set(field, value);
    }
    this.changed();
    return added;
  }
  sortedSets = new Map<string, Map<string, number>>();
  private ordered(key: string): { member: string; score: number }[] {
    return [...(this.sortedSets.get(key) ?? [])]
      .map(([member, score]) => ({ member, score }))
      .sort(
        (a, b) =>
          a.score - b.score ||
          (a.member < b.member ? -1 : a.member > b.member ? 1 : 0)
      );
  }
  async zAdd(
    key: string,
    ...members: { member: string; score: number }[]
  ): Promise<number> {
    const set = this.sortedSets.get(key) ?? new Map<string, number>();
    this.sortedSets.set(key, set);
    let added = 0;
    for (const { member, score } of members) {
      if (!set.has(member)) added++;
      set.set(member, score);
    }
    this.changed();
    return added;
  }
  async zIncrBy(key: string, member: string, value: number): Promise<number> {
    const set = this.sortedSets.get(key) ?? new Map<string, number>();
    this.sortedSets.set(key, set);
    const score = (set.get(member) ?? 0) + value;
    set.set(member, score);
    this.changed();
    return score;
  }
  async zCard(key: string): Promise<number> {
    return this.sortedSets.get(key)?.size ?? 0;
  }
  async zScore(key: string, member: string): Promise<number | undefined> {
    return this.sortedSets.get(key)?.get(member);
  }
  async zRank(key: string, member: string): Promise<number | undefined> {
    const index = this.ordered(key).findIndex((row) => row.member === member);
    return index < 0 ? undefined : index;
  }
  async zRange(
    key: string,
    start: number | string,
    stop: number | string,
    options?: {
      by: 'score' | 'lex' | 'rank';
      limit?: { offset: number; count: number };
    }
  ): Promise<{ member: string; score: number }[]> {
    const rows = this.ordered(key);
    if (options?.by === 'score') {
      const matching = rows.filter(
        ({ score }) => score >= Number(start) && score <= Number(stop)
      );
      const offset = options.limit?.offset ?? 0;
      return matching.slice(
        offset,
        options.limit ? offset + options.limit.count : undefined
      );
    }
    const from = Number(start);
    const to = Number(stop);
    return rows.slice(from, to < 0 ? rows.length + to + 1 : to + 1);
  }
}
