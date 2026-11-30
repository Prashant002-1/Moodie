/**
 * What a person agrees to when they join, and what the server asks of the apps that talk to it.
 * The words of the terms, and the age, are the owner's to decide; these are the settings they decide through.
 */
import { Request } from 'express';
import { clientOf } from '../analytics/events';

/** Changes when the terms change. Stored with each account, so it is known which words a person agreed to. */
export const TERMS_VERSION = '2026-11-30';
/** The youngest a person may be to join. MINIMUM_AGE overrides it; never lower than 13. */
export const minimumAge = () => Math.max(13, Math.floor(Number(process.env.MINIMUM_AGE) || 16));

/** Dotted numbers compared part by part: 1.10 is newer than 1.9. Anything that is not a number counts as 0. */
export function olderThan(version: string, minimum: string) {
  const parts = (text: string) => text.split(/[.+-]/).slice(0, 4).map(part => Number.parseInt(part, 10) || 0);
  const a = parts(version), b = parts(minimum);
  for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] ?? 0) - (b[i] ?? 0); if (d !== 0) return d < 0; }
  return false;
}

/**
 * What stands between this request and the API, if anything.
 * - MAINTENANCE_MESSAGE: the server is being worked on; every app shows this in place of an error.
 * - MINIMUM_IOS_VERSION: an iPhone app older than this is told to update. An app that is on phones cannot be
 *   recalled, so this is the only way to retire a version the server can no longer serve correctly.
 */
export function gateFor(req: Request): { status: 503 | 426; code: 'maintenance' | 'update_required'; error: string; minimum?: string } | null {
  const maintenance = process.env.MAINTENANCE_MESSAGE?.trim();
  if (maintenance) return { status: 503, code: 'maintenance', error: maintenance.slice(0, 300) };
  const minimum = process.env.MINIMUM_IOS_VERSION?.trim(), client = clientOf(req);
  if (minimum && client.platform === 'ios' && client.version && olderThan(client.version, minimum)) {
    return { status: 426, code: 'update_required', minimum, error: 'This version of Moodie is no longer supported. Update it to keep going.' };
  }
  return null;
}
