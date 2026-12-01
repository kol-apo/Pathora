/**
 * Live video through Daily (daily.co), using its REST API directly.
 *
 *   DAILY_API_KEY   from the Daily dashboard, Developers page. Server only.
 *
 * Each booking gets its own private room. Only someone holding a meeting
 * token can enter, and tokens are issued by Pathora, per person, after
 * checking they are the booking's student or mentor. The room is open only
 * during the session's window (lib/video/window.ts), then Daily removes
 * everyone. Recording is never enabled: no recording setting is sent, and
 * the consent form promises sessions are not recorded.
 */
import type { SessionWindow } from './window';

/** One room per booking, named from the booking id so it can always be found again. */
export const roomNameFor = (bookingId: string) => `pathora-${bookingId}`;

const seconds = (d: Date) => Math.floor(d.getTime() / 1000);

/**
 * Daily's clock and ours can differ by a few seconds. Daily is told to open
 * a minute sooner, so someone joining the moment the room opens is not
 * refused. Nobody gets in early: Pathora issues no token before the window.
 */
export const CLOCK_LEEWAY_SECONDS = 60;
const notBefore = (window: SessionWindow) => seconds(window.opensAt) - CLOCK_LEEWAY_SECONDS;

/**
 * The room's settings. A pure function, so the rules can be tested offline.
 *
 * Two people at most: tokens carry one of only two ids ("student" and
 * "mentor"), and Daily allows each id in once, removing the older connection
 * when someone rejoins. The limit of 4 leaves space for that swap, so a
 * person who refreshes is not told the room is full by their own old
 * connection.
 */
export function roomProperties(window: SessionWindow) {
  return {
    nbf: notBefore(window),
    exp: seconds(window.closesAt),
    eject_at_room_exp: true,
    enforce_unique_user_ids: true,
    max_participants: 4,
    enable_prejoin_ui: true,
    enable_knocking: false,
    enable_screenshare: true,
    enable_chat: true,
    lang: 'en',
  };
}

/** A meeting token's settings: who this person is, and when the token stops working. */
export function tokenProperties(roomName: string, userName: string, isMentor: boolean, window: SessionWindow) {
  return {
    room_name: roomName,
    user_name: userName,
    // Their part in this call, never an account id: Daily learns nothing new.
    user_id: isMentor ? 'mentor' : 'student',
    // The mentor hosts: Daily lets the owner manage the call.
    is_owner: isMentor,
    nbf: notBefore(window),
    exp: seconds(window.closesAt),
    eject_at_token_exp: true,
  };
}

/** Its message is for the server log, never for the person joining. */
export class VideoUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VideoUnavailableError';
  }
}

export interface DailyClient {
  ensureRoom(name: string, window: SessionWindow): Promise<{ name: string; url: string }>;
  createToken(roomName: string, userName: string, isMentor: boolean, window: SessionWindow): Promise<string>;
  /** Daily's own record of a room's calls: when each started and how long it ran. */
  meetings(roomName: string): Promise<{ startTime: Date; durationSeconds: number; participants: number }[]>;
  deleteRoom(name: string): Promise<void>;
}

/**
 * Each try may take this long, and each request gets two. The longest path
 * through a join is five requests, so it ends within the route's 60 seconds.
 */
const TRY_TIMEOUT_MS = 4_000;
const TRIES = 2;

interface DailyResponse {
  ok: boolean;
  status: number;
  body: Record<string, unknown>;
}

/** What went wrong, for the log: the status, and Daily's own explanation. */
function explain(action: string, res: DailyResponse): VideoUnavailableError {
  const hint =
    res.status === 401 || res.status === 403
      ? 'check DAILY_API_KEY, and that the Daily account is active'
      : res.status === 429
        ? 'rate limited'
        : '';
  const details = [res.body.error, res.body.info, hint].filter((d) => typeof d === 'string' && d).join('; ');
  return new VideoUnavailableError(
    `Daily could not ${action} (HTTP ${res.status}${details ? `: ${details.slice(0, 300)}` : ''}).`,
  );
}

function roomUrl(res: DailyResponse): string {
  if (typeof res.body.url !== 'string') throw new VideoUnavailableError('Daily did not give the room an address.');
  return res.body.url;
}

/** The real client. `fetchImpl` and `retryDelayMs` are injectable so tests can stand in for Daily. */
export function dailyClient(
  apiKey = process.env.DAILY_API_KEY?.trim(),
  fetchImpl: typeof fetch = fetch,
  retryDelayMs = 400,
): DailyClient {
  if (!apiKey) throw new VideoUnavailableError('DAILY_API_KEY is not set.');

  /**
   * One request, tried again after a timeout, a network error, a rate limit
   * or a Daily outage. Every request here is safe to repeat: room names are
   * unique, and an unused token gives nobody else access.
   */
  const call = async (path: string, init: RequestInit = {}): Promise<DailyResponse> => {
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await fetchImpl(`https://api.daily.co/v1${path}`, {
          ...init,
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(TRY_TIMEOUT_MS),
        });
        if (attempt >= TRIES || (res.status !== 429 && res.status < 500)) {
          const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
          return { ok: res.ok, status: res.status, body: body ?? {} };
        }
      } catch (err) {
        if (attempt >= TRIES) {
          throw new VideoUnavailableError(`Daily could not be reached (${(err as Error).name}).`);
        }
      }
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    }
  };

  /** Use a room that already exists, first bringing its settings up to date. */
  const reuseRoom = async (name: string, room: DailyResponse, window: SessionWindow) => {
    const wanted = roomProperties(window);
    const config = (room.body.config ?? {}) as Record<string, unknown>;
    const upToDate = (['nbf', 'exp', 'max_participants', 'enforce_unique_user_ids'] as const).every(
      (key) => config[key] === wanted[key],
    );
    if (!upToDate) {
      const updated = await call(`/rooms/${name}`, {
        method: 'POST',
        body: JSON.stringify({ privacy: 'private', properties: wanted }),
      });
      if (!updated.ok) throw explain('update the room', updated);
    }
    return { name, url: roomUrl(room) };
  };

  return {
    async ensureRoom(name, window) {
      const existing = await call(`/rooms/${name}`);
      if (existing.ok) return reuseRoom(name, existing, window);
      // Only "not found" means there is no room: a bad key or an outage must not look like one.
      if (existing.status !== 404) throw explain('look up the room', existing);

      const created = await call('/rooms', {
        method: 'POST',
        body: JSON.stringify({ name, privacy: 'private', properties: roomProperties(window) }),
      });
      if (created.ok) return { name, url: roomUrl(created) };

      // The other person may have created it between our two requests.
      if (created.status === 400 || created.status === 409) {
        const again = await call(`/rooms/${name}`);
        if (again.ok) return reuseRoom(name, again, window);
      }
      throw explain('create the room', created);
    },

    async createToken(roomName, userName, isMentor, window) {
      const res = await call('/meeting-tokens', {
        method: 'POST',
        body: JSON.stringify({ properties: tokenProperties(roomName, userName, isMentor, window) }),
      });
      if (!res.ok) throw explain('issue a meeting token', res);
      if (typeof res.body.token !== 'string') throw new VideoUnavailableError('Daily sent no meeting token.');
      return res.body.token;
    },

    async meetings(roomName) {
      const res = await call(`/meetings?room=${encodeURIComponent(roomName)}`);
      if (!res.ok || !Array.isArray(res.body.data)) return [];
      return (res.body.data as { start_time?: number; duration?: number; max_participants?: number; participants?: unknown[] }[])
        .filter((m) => typeof m.start_time === 'number')
        .map((m) => ({
          startTime: new Date(m.start_time! * 1000),
          durationSeconds: Math.max(0, Math.round(m.duration ?? 0)),
          participants: m.max_participants ?? (Array.isArray(m.participants) ? m.participants.length : 0),
        }));
    },

    async deleteRoom(name) {
      const res = await call(`/rooms/${name}`, { method: 'DELETE' });
      if (!res.ok && res.status !== 404) throw explain('delete the room', res);
    },
  };
}
