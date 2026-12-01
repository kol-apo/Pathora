/**
 * When a session's video room can be joined. Pure functions, safe to import
 * anywhere; the setting itself is only read on the server.
 *
 *   SESSION_JOIN_EARLY_MINUTES   how early the room opens (default 10, at most 30)
 *
 * All times are instants in UTC. Only the screens turn them into local times.
 */

export const DEFAULT_JOIN_EARLY_MINUTES = 10;
/** Past this, a room would open while the mentor may still be in an earlier session. */
export const MAX_JOIN_EARLY_MINUTES = 30;

/** How long after the end the room stays open. */
export const CLOSES_AFTER_MS = 15 * 60_000;

/** The configured minutes. Anything but a whole number from 0 to 30 gives the default. */
export function joinEarlyMinutes(value: string | undefined = process.env.SESSION_JOIN_EARLY_MINUTES): number {
  const text = value?.trim();
  if (!text || !/^\d+$/.test(text)) return DEFAULT_JOIN_EARLY_MINUTES;
  const minutes = Number(text);
  return minutes <= MAX_JOIN_EARLY_MINUTES ? minutes : DEFAULT_JOIN_EARLY_MINUTES;
}

export interface SessionWindow {
  opensAt: Date;
  closesAt: Date;
}

export function sessionWindow(startsAt: Date, endsAt: Date, earlyMinutes = joinEarlyMinutes()): SessionWindow {
  return {
    opensAt: new Date(startsAt.getTime() - earlyMinutes * 60_000),
    closesAt: new Date(endsAt.getTime() + CLOSES_AFTER_MS),
  };
}

export type WindowState = 'early' | 'open' | 'closed';

/** Open from the first moment to the last, both included. */
export function windowState(window: SessionWindow, now: Date): WindowState {
  if (now < window.opensAt) return 'early';
  return now > window.closesAt ? 'closed' : 'open';
}

/** "10 minutes before the start", or "at the start" when early joining is off. */
export function opensPhrase(minutes: number): string {
  if (minutes === 0) return 'at the start';
  return `${minutes} minute${minutes === 1 ? '' : 's'} before the start`;
}
