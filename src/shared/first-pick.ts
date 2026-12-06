import { isObject } from './daily.ts';
import { isAnimalId } from './engine.ts';
import type { AnimalId } from './engine.ts';

// Carries the animal tapped in the feed card into the expanded game.
export const FIRST_PICK_KEY = 'loo-first-pick';

export function readFirstPick(
  raw: string | null,
  editionId: string
): AnimalId | undefined {
  if (!raw) return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    return isObject(value) &&
      value.editionId === editionId &&
      isAnimalId(value.animal)
      ? value.animal
      : undefined;
  } catch {
    return undefined;
  }
}
