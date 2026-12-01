import { describe, expect, test } from 'vitest';
import { CLOCK_LEEWAY_SECONDS, dailyClient, roomProperties, tokenProperties, VideoUnavailableError } from '@/lib/video/daily';
import { callProblem, cameraProblem, mediaProblem, ROOM_FAILED } from '@/lib/video/messages';
import { joinEarlyMinutes, opensPhrase, sessionWindow, windowState } from '@/lib/video/window';

const start = new Date('2026-11-02T10:00:00Z');
const end = new Date('2026-11-02T10:45:00Z');
const window = sessionWindow(start, end, 10);
const at = (iso: string) => new Date(iso);

describe('join window', () => {
  test.each([
    ['2026-11-02T09:49:59.999Z', 'early'],
    ['2026-11-02T09:50:00.000Z', 'open'],
    ['2026-11-02T10:20:00.000Z', 'open'],
    ['2026-11-02T11:00:00.000Z', 'open'],
    ['2026-11-02T11:00:00.001Z', 'closed'],
  ])('at %s the room is %s', (time, state) => {
    expect(windowState(window, at(time))).toBe(state);
  });

  test('is the same instant whatever timezone the time was written in', () => {
    const lagos = sessionWindow(at('2026-11-02T11:00:00+01:00'), at('2026-11-02T11:45:00+01:00'), 10);
    expect(lagos).toEqual(window);
  });

  test('works across midnight', () => {
    const late = sessionWindow(at('2026-11-02T23:30:00Z'), at('2026-11-03T00:15:00Z'), 10);
    expect(windowState(late, at('2026-11-03T00:05:00Z'))).toBe('open');
  });

  test.each([
    [undefined, 10],
    ['', 10],
    ['5', 5],
    [' 15 ', 15],
    ['0', 0],
    ['30', 30],
    ['31', 10],
    ['-5', 10],
    ['2.5', 10],
    ['soon', 10],
  ])('SESSION_JOIN_EARLY_MINUTES=%j opens the room %i minutes early', (value, minutes) => {
    expect(joinEarlyMinutes(value ?? '')).toBe(minutes);
  });

  test('is described in words', () => {
    expect(opensPhrase(10)).toBe('10 minutes before the start');
    expect(opensPhrase(1)).toBe('1 minute before the start');
    expect(opensPhrase(0)).toBe('at the start');
  });
});

describe('room and token settings', () => {
  test('the token and the room open and close together, with a minute for clock differences', () => {
    const room = roomProperties(window);
    const token = tokenProperties('r', 'Ada', false, window);
    expect(room.nbf).toBe(window.opensAt.getTime() / 1000 - CLOCK_LEEWAY_SECONDS);
    expect(room.exp).toBe(window.closesAt.getTime() / 1000);
    expect([token.nbf, token.exp]).toEqual([room.nbf, room.exp]);
  });

  test('the ids sent to Daily are only the two parts, never an account', () => {
    expect(tokenProperties('r', 'Ada', false, window).user_id).toBe('student');
    expect(tokenProperties('r', 'Kofi', true, window).user_id).toBe('mentor');
  });
});

/** A stand-in for Daily that answers with each reply in turn and records what was asked. */
function fakeDaily(replies: (Error | [status: number, body?: object])[]) {
  const asked: { method: string; path: string; body: Record<string, unknown> | null }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    asked.push({
      method: init.method ?? 'GET',
      path: String(url).replace('https://api.daily.co/v1', ''),
      body: init.body ? JSON.parse(String(init.body)) : null,
    });
    const reply = replies.shift();
    if (!reply) throw new Error('unexpected request');
    if (reply instanceof Error) throw reply;
    return new Response(JSON.stringify(reply[1] ?? {}), { status: reply[0] });
  }) as typeof fetch;
  return { client: dailyClient('secret-key', fetchImpl, 0), asked, left: replies };
}

const ROOM = { name: 'r', url: 'https://pathora.daily.co/r', config: roomProperties(window) };
const made = (asked: { method: string; path: string }[]) => asked.map((a) => `${a.method} ${a.path}`);

describe('creating the room', () => {
  test('a missing key is reported before anything is sent', () => {
    expect(() => dailyClient('')).toThrow(/DAILY_API_KEY is not set/);
  });

  test('the first person to join creates a private room', async () => {
    const { client, asked } = fakeDaily([[404], [200, ROOM]]);
    await expect(client.ensureRoom('r', window)).resolves.toEqual({ name: 'r', url: ROOM.url });
    expect(made(asked)).toEqual(['GET /rooms/r', 'POST /rooms']);
    expect(asked[1].body).toMatchObject({ name: 'r', privacy: 'private', properties: roomProperties(window) });
  });

  test('the second person uses the same room unchanged', async () => {
    const { client, asked } = fakeDaily([[200, ROOM]]);
    await client.ensureRoom('r', window);
    expect(made(asked)).toEqual(['GET /rooms/r']);
  });

  test('a room with old times is brought up to date', async () => {
    const old = { ...ROOM, config: { ...ROOM.config, exp: 1 } };
    const { client, asked } = fakeDaily([[200, old], [200, ROOM]]);
    await client.ensureRoom('r', window);
    expect(made(asked)).toEqual(['GET /rooms/r', 'POST /rooms/r']);
    expect(asked[1].body).toEqual({ privacy: 'private', properties: roomProperties(window) });
  });

  test('when both people join at once, the one who loses the race uses the other’s room', async () => {
    const { client, asked } = fakeDaily([[404], [400, { error: 'invalid-request-error' }], [200, ROOM]]);
    await expect(client.ensureRoom('r', window)).resolves.toMatchObject({ url: ROOM.url });
    expect(made(asked)).toEqual(['GET /rooms/r', 'POST /rooms', 'GET /rooms/r']);
  });

  test('a refused setting reports Daily’s own explanation', async () => {
    const refused = { error: 'invalid-request-error', info: 'unknown property' };
    const { client } = fakeDaily([[404], [400, refused], [404]]);
    await expect(client.ensureRoom('r', window)).rejects.toThrow(/create the room \(HTTP 400: .*unknown property/);
  });

  test('a bad key is not mistaken for a missing room, and is never put in the message', async () => {
    const { client, asked } = fakeDaily([[401, { error: 'authentication-error' }]]);
    const err = await client.ensureRoom('r', window).catch((e: Error) => e);
    expect(err).toBeInstanceOf(VideoUnavailableError);
    expect((err as Error).message).toMatch(/check DAILY_API_KEY/);
    expect((err as Error).message).not.toContain('secret-key');
    expect(asked).toHaveLength(1);
  });

  test.each([[429], [500], [503]])('HTTP %i is tried again', async (status) => {
    const { client, left } = fakeDaily([[status], [200, ROOM]]);
    await expect(client.ensureRoom('r', window)).resolves.toMatchObject({ url: ROOM.url });
    expect(left).toHaveLength(0);
  });

  test('a timeout is tried again, then reported', async () => {
    const timeout = () => new DOMException('too slow', 'TimeoutError');
    const { client, asked } = fakeDaily([timeout(), timeout()]);
    await expect(client.ensureRoom('r', window)).rejects.toThrow(/could not be reached \(TimeoutError\)/);
    expect(asked).toHaveLength(2);
  });
});

describe('issuing a token', () => {
  test('it is for one room and one person', async () => {
    const { client, asked } = fakeDaily([[200, { token: 'abc' }]]);
    await expect(client.createToken('r', 'Ada', false, window)).resolves.toBe('abc');
    expect(asked[0].body).toEqual({ properties: tokenProperties('r', 'Ada', false, window) });
  });

  test('a refusal or an empty reply is reported', async () => {
    await expect(fakeDaily([[400, { info: 'bad' }]]).client.createToken('r', 'A', false, window)).rejects.toThrow(/HTTP 400: bad/);
    await expect(fakeDaily([[200]]).client.createToken('r', 'A', false, window)).rejects.toThrow(/no meeting token/);
  });
});

describe('what people are told', () => {
  test('a blocked camera says what to allow, from the browser or from Daily', () => {
    expect(mediaProblem('NotAllowedError').title).toBe('Allow camera and microphone');
    expect(cameraProblem('permissions')).toEqual(mediaProblem('NotAllowedError'));
  });

  test('other camera problems have their own message', () => {
    const titles = ['NotAllowedError', 'NotFoundError', 'NotReadableError', 'Unsupported', 'Other'].map((n) => mediaProblem(n).title);
    expect(new Set(titles).size).toBe(5);
    expect(cameraProblem('mic-in-use')).toEqual(mediaProblem('NotReadableError'));
    expect(cameraProblem(undefined)).toEqual(mediaProblem(undefined));
  });

  test('call problems are explained, and an unknown one offers a retry', () => {
    expect(callProblem('meeting-full')).toMatch(/full/);
    expect(callProblem('ejected')).toMatch(/another tab or device/);
    expect(callProblem('exp-token')).toMatch(/finished/);
    expect(callProblem('connection-error')).toMatch(/internet/);
    expect(callProblem('something-new')).toBe(ROOM_FAILED);
  });
});
