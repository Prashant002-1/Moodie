/**
 * Writes a request does not wait for: noting when someone was last here, counting the day.
 * They are tracked so that shutting down, and a test clearing the tables, can wait for them to finish
 * instead of cutting them off halfway. A failure in one never reaches the request that started it.
 */
const pending = new Set<Promise<unknown>>();
export function inBackground(work: Promise<unknown>) {
  const tracked: Promise<unknown> = work.catch(() => undefined).finally(() => pending.delete(tracked));
  pending.add(tracked);
}
/** Resolves once everything started so far has finished. */
export const settled = async () => { while (pending.size) await Promise.all([...pending]); };
