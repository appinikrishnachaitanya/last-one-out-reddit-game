// An error written for players. Its message is safe to show; any other error gets a generic reply.
export class PlayerError extends Error {}

export function playerMessage(error: unknown, fallback: string): string {
  if (error instanceof PlayerError) return error.message;
  console.error(error);
  return fallback;
}
