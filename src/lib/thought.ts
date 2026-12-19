/**
 * Label used for a completed reasoning block.
 *
 * The UI only knows the duration while a generation is observed live; a
 * reloaded conversation has no duration in the wire DTO, so callers pass null
 * and render the shorter "Thought" label instead.
 */
export function thoughtLabel(durationMs: number): string {
  const seconds = Math.max(1, Math.round(durationMs / 1000));
  return `Thought for ${seconds}s`;
}

export function thinkingDuration(
  startedAt: string,
  endedAt: string | null,
  now = Date.now(),
): number {
  const start = new Date(startedAt).getTime();
  if (!Number.isFinite(start)) return 0;
  const end = endedAt ? new Date(endedAt).getTime() : now;
  if (!Number.isFinite(end)) return 0;
  return Math.max(0, end - start);
}
