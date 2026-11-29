/**
 * Holding a share of people back from what Moodie plans on its own, to learn whether planning helps.
 *
 * Opens say a notification was noticed, not that it did any good. The honest measure is whether people
 * who get planned notifications use Moodie on more days than people who do not. NOTIFICATION_HOLDOUT_PERCENT
 * sets the share held back; it is 0 unless set, because with few people the comparison says nothing.
 * Held-back people still get everything another person sends them and every reminder they set.
 */
export const holdoutPercent = () => Math.min(50, Math.max(0, Number(process.env.NOTIFICATION_HOLDOUT_PERCENT) || 0));
/** The same people every time: decided from the account's number, which nothing else depends on. */
export const inHoldout = (userId: number) => ((Math.imul(userId, 2654435761) >>> 0) % 100) < holdoutPercent();
