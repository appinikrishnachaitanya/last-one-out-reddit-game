import { isObject } from './daily.ts';
import { isAnimalId, titleCase } from './engine.ts';
import type { AnimalId } from './engine.ts';

export type ThreadOpening = {
  animal: AnimalId;
  attempts: number;
  stranded: number;
  victims: Partial<Record<AnimalId, number>>;
};
export type ThreadSummary = {
  attempts: number;
  rescues: number;
  openings: ThreadOpening[];
};

const count = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export function parseThread(value: unknown): ThreadSummary {
  if (
    !isObject(value) ||
    !count(value.attempts) ||
    !count(value.rescues) ||
    !Array.isArray(value.openings)
  )
    throw new Error('Invalid thread summary');
  const openings = value.openings.map((row: unknown): ThreadOpening => {
    if (
      !isObject(row) ||
      !isAnimalId(row.animal) ||
      !count(row.attempts) ||
      !count(row.stranded) ||
      row.stranded > row.attempts ||
      !isObject(row.victims)
    )
      throw new Error('Invalid thread opening');
    const victims: ThreadOpening['victims'] = {};
    for (const [animal, n] of Object.entries(row.victims))
      if (isAnimalId(animal) && count(n)) victims[animal] = n;
    return {
      animal: row.animal,
      attempts: row.attempts,
      stranded: row.stranded,
      victims,
    };
  });
  return { attempts: value.attempts, rescues: value.rescues, openings };
}

export const percent = (part: number, whole: number) =>
  whole ? Math.round((part / whole) * 100) : 0;

export function topVictim(opening: ThreadOpening): AnimalId | undefined {
  let best: AnimalId | undefined;
  for (const [animal, n] of Object.entries(opening.victims))
    if (isAnimalId(animal) && n > (best ? (opening.victims[best] ?? 0) : 0))
      best = animal;
  return best;
}

// One sentence for the thread: where most people started, and what that cost them.
export function threadHeadline(summary: ThreadSummary): string {
  const [top] = summary.openings;
  if (!top || summary.attempts === 0)
    return 'You’re one of the first rescuers here. Your opening leads the thread.';
  const share = percent(top.attempts, summary.attempts);
  const lead = `${share}% of tries opened with ${titleCase(top.animal)}`;
  const victim = topVictim(top);
  if (!victim || top.stranded === 0)
    return `${lead}, and none of them stranded anyone.`;
  const stranded = percent(top.stranded, top.attempts);
  return `${lead}. ${stranded}% of those stranded ${titleCase(victim)}.`;
}
