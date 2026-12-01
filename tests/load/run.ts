/**
 * Load test: 200 students at once, on this computer only.
 *
 *   npm run test:load                    200 students, 15 seconds a route
 *   npm run test:load -- --quick         the same, 8 seconds a route
 *   npm run test:load -- --skip-build    reuse the last build (.next-e2e)
 *
 * Starts an in-memory MongoDB with the sample data, a production build of the
 * app on port 3078, and 200 signed-in student accounts, then removes it all.
 * There is deliberately no way to give it an address, so it can never be
 * aimed at the live site, and every outside service is off (tests/safeEnv.ts).
 *
 *   Reads     200 connections, each a different student, on the main routes
 *   Booking   200 students ask for the same time: exactly one may get it
 *             200 students ask for times spread out: every one must succeed
 *
 * It fails on any error, timeout or wrong booking, not on speed: the app, the
 * database and all 200 students share this computer, so times here are not
 * the live site's. Results are saved to tests/load/results/.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import autocannon from 'autocannon';
import { MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { encode } from 'next-auth/jwt';
import { OUTSIDE_SERVICES_OFF } from '../safeEnv';

const STUDENTS = 200;
const PORT = 3078;
const BASE = `http://127.0.0.1:${PORT}`;
const COOKIE = 'authjs.session-token';
const DIST = '.next-e2e';
/**
 * For this script's own requests. The server closes idle connections after a
 * few seconds, so reusing one from before a long step can fail. The 200
 * students' read connections are not affected: autocannon keeps them open.
 */
const FRESH = { connection: 'close' };
const KNOWN = ['--quick', '--skip-build'];

interface ReadResult {
  route: string;
  requests: number;
  perSecond: number;
  p50: number;
  p97_5: number;
  p99: number;
  max: number;
  failed: number;
}

interface BookingResult {
  test: string;
  booked: number;
  refused: number;
  otherErrors: number;
  p50: number;
  max: number;
  passed: boolean;
}

function start(args: string[], env: NodeJS.ProcessEnv, quiet = false): ChildProcess {
  return spawn(process.execPath, args, { env, stdio: quiet ? ['ignore', 'ignore', 'inherit'] : 'inherit' });
}

const finished = (child: ChildProcess) =>
  new Promise<void>((resolve, reject) => {
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`A step failed (exit code ${code}).`))));
  });

async function waitForApp(app: ChildProcess) {
  for (let i = 0; i < 120; i++) {
    if (app.exitCode !== null) throw new Error(`The app stopped while starting. Is port ${PORT} already in use?`);
    const up = await fetch(`${BASE}/signin`, { signal: AbortSignal.timeout(2_000) }).then((r) => r.ok, () => false);
    if (up) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('The app did not start within a minute.');
}

/** 200 students who have consented, each with their own signed session cookie. */
async function createStudents(uri: string, secret: string): Promise<string[]> {
  const client = await MongoClient.connect(uri);
  try {
    const now = new Date();
    const users = Array.from({ length: STUDENTS }, (_, i) => ({
      _id: new ObjectId(),
      name: `Load Student ${i}`,
      email: `load.${i}@pathora.test`,
      role: 'student',
      createdAt: now,
      updatedAt: now,
    }));
    await client.db().collection('users').insertMany(users);
    await client.db().collection('studentprofiles').insertMany(
      users.map((u, i) => ({
        user: u._id,
        initials: 'LS',
        participantCode: `L-${i}`,
        consentVersion: 'load',
        consentedAt: now,
        savedMentors: [],
        savedOpportunities: [],
        createdAt: now,
        updatedAt: now,
      })),
    );
    return Promise.all(
      users.map(async (u) => {
        const token = { sub: String(u._id), uid: String(u._id), role: 'student', name: u.name, email: u.email, signedInAt: Date.now() };
        return `${COOKIE}=${await encode({ token, secret, salt: COOKIE })}`;
      }),
    );
  } finally {
    await client.close();
  }
}

/**
 * Wait until the app has worked through requests left over from the last
 * step, so one route's load is never counted against the next.
 */
async function settle() {
  for (let quick = 0, tries = 0; quick < 3 && tries < 120; tries++) {
    const began = performance.now();
    const res = await fetch(`${BASE}/api/auth/csrf`, { headers: FRESH, signal: AbortSignal.timeout(60_000) });
    await res.arrayBuffer();
    quick = performance.now() - began < 250 ? quick + 1 : 0;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

async function read(route: string, cookies: string[], seconds: number): Promise<ReadResult> {
  await settle();
  // One request first: an expired or wrong cookie would otherwise test the sign-in page.
  const check = await fetch(`${BASE}${route}`, { headers: { ...FRESH, cookie: cookies[0] }, redirect: 'manual' });
  if (check.status !== 200) throw new Error(`${route} answered ${check.status}, not 200.`);
  await check.arrayBuffer();
  console.log(`Reading ${route}`);

  let next = 0;
  const r = await autocannon({
    url: `${BASE}${route}`,
    connections: STUDENTS,
    duration: seconds,
    timeout: 30,
    setupClient: (client) => client.setHeaders({ cookie: cookies[next++ % cookies.length] }),
  });
  return {
    route,
    requests: r.requests.total,
    perSecond: Math.round(r.requests.average),
    p50: r.latency.p50,
    p97_5: r.latency.p97_5,
    p99: r.latency.p99,
    max: r.latency.max,
    // Errors include timeouts. Redirects count as failures too.
    failed: r.errors + r.non2xx,
  };
}

async function bookAll(
  test: string,
  cookies: string[],
  choose: (i: number) => { mentorId: string; startsAt: string },
  expectBooked: number,
): Promise<BookingResult> {
  const outcomes = await Promise.all(
    cookies.map(async (cookie, i) => {
      const began = performance.now();
      const status = await fetch(`${BASE}/api/bookings`, {
        method: 'POST',
        headers: { ...FRESH, cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...choose(i), topic: 'Load test' }),
        signal: AbortSignal.timeout(60_000),
      }).then(
        async (res) => {
          await res.arrayBuffer();
          return res.status;
        },
        () => 0,
      );
      return { status, ms: performance.now() - began };
    }),
  );
  const count = (status: number) => outcomes.filter((o) => o.status === status).length;
  const times = outcomes.map((o) => o.ms).sort((a, b) => a - b);
  const booked = count(201);
  const refused = count(409);
  const otherErrors = outcomes.length - booked - refused;
  return {
    test,
    booked,
    refused,
    otherErrors,
    p50: Math.round(times[Math.floor(times.length / 2)]),
    max: Math.round(times[times.length - 1]),
    passed: otherErrors === 0 && booked === expectBooked,
  };
}

function report(reads: ReadResult[], bookings: BookingResult[], seconds: number, passed: boolean): string {
  return [
    '# Load test',
    '',
    `${new Date().toISOString()}: ${passed ? '**passed**' : '**FAILED**'}. ${STUDENTS} students at once, ${seconds} seconds a route.`,
    '',
    `Machine: ${os.cpus()[0]?.model.trim()} (${os.cpus().length} threads), ${Math.round(os.totalmem() / 2 ** 30)} GB, Node ${process.version}, ${os.platform()}.`,
    'The app (one production process), an in-memory MongoDB and all the students ran on this machine, with outside services off. These times are not the live site’s.',
    '',
    '## Reads',
    '',
    '| Route | Requests | Per second | Median ms | 97.5% ms | 99% ms | Slowest ms | Failed |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...reads.map((r) => `| \`${r.route.replace(/[0-9a-f]{24}/, ':id')}\` | ${r.requests} | ${r.perSecond} | ${r.p50} | ${r.p97_5} | ${r.p99} | ${r.max} | ${r.failed} |`),
    '',
    '## Booking',
    '',
    '| Test | Booked | Refused (time taken) | Other errors | Median ms | Slowest ms | Result |',
    '| --- | ---: | ---: | ---: | ---: | ---: | --- |',
    ...bookings.map((b) => `| ${b.test} | ${b.booked} | ${b.refused} | ${b.otherErrors} | ${b.p50} | ${b.max} | ${b.passed ? 'pass' : 'FAIL'} |`),
    '',
  ].join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  const unknown = args.find((a) => !KNOWN.includes(a));
  if (unknown) throw new Error(`Unknown option "${unknown}". This test only runs on this computer.`);
  const seconds = args.includes('--quick') ? 8 : 15;

  const mongo = await MongoMemoryServer.create();
  let app: ChildProcess | null = null;
  const stop = () => app?.kill();
  process.once('exit', stop);
  process.once('SIGINT', () => process.exit(130));

  try {
    const uri = mongo.getUri('pathora_load');
    const secret = randomBytes(32).toString('base64');
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ...OUTSIDE_SERVICES_OFF,
      MONGODB_URI: uri,
      AUTH_SECRET: secret,
      AUTH_TRUST_HOST: 'true',
      AUTH_URL: BASE,
      APP_URL: BASE,
      CRON_SECRET: '',
      NEXT_DIST_DIR: DIST,
    };
    const next = path.join('node_modules', 'next', 'dist', 'bin', 'next');
    const tsx = path.join('node_modules', 'tsx', 'dist', 'cli.mjs');

    await finished(start([tsx, path.join('scripts', 'seed.ts')], env, true));
    const cookies = await createStudents(uri, secret);
    if (!args.includes('--skip-build') || !existsSync(path.join(DIST, 'BUILD_ID'))) {
      console.log('Building the app...');
      await finished(start([next, 'build'], env, true));
    }
    app = start([next, 'start', '-p', String(PORT), '-H', '127.0.0.1'], env, true);
    await waitForApp(app);

    const json = async (route: string) =>
      (await fetch(`${BASE}${route}`, { headers: { ...FRESH, cookie: cookies[0] } })).json();
    const { mentors } = (await json('/api/mentors?limit=50')) as { mentors: { id: string }[] };

    const reads: ReadResult[] = [];
    for (const route of [
      '/api/mentors?sort=experience&partners=first&limit=6',
      '/api/mentors?q=fin&sector=Finance&limit=6',
      `/api/mentors/${mentors[0].id}`,
      `/api/mentors/${mentors[0].id}/slots`,
      '/api/opportunities?limit=20',
      '/dashboard',
      '/explore',
      '/sessions',
    ]) {
      reads.push(await read(route, cookies, seconds));
      if (app.exitCode !== null) throw new Error(`The app stopped during ${route}.`);
    }

    // Times at least a session and its break apart, so none of them overlap.
    const spread: { mentorId: string; startsAt: string }[] = [];
    for (const mentor of mentors) {
      const { slots } = (await json(`/api/mentors/${mentor.id}/slots`)) as { slots: { startsAt: string }[] };
      let last = -Infinity;
      for (const slot of slots) {
        const at = Date.parse(slot.startsAt);
        if (at - last < 60 * 60_000) continue;
        spread.push({ mentorId: mentor.id, startsAt: slot.startsAt });
        last = at;
      }
    }
    if (spread.length < STUDENTS + 1) throw new Error(`Only ${spread.length} separate times are open; ${STUDENTS + 1} are needed.`);

    console.log('Booking...');
    await settle();
    const bookings = [
      await bookAll('Everyone wants the same time', cookies, () => spread[0], 1),
      await bookAll('Everyone wants a different time', cookies, (i) => spread[i + 1], STUDENTS),
    ];

    const passed = reads.every((r) => r.failed === 0 && r.requests > 0) && bookings.every((b) => b.passed);
    const markdown = report(reads, bookings, seconds, passed);
    const folder = path.join('tests', 'load', 'results');
    await mkdir(folder, { recursive: true });
    const name = path.join(folder, new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-'));
    await writeFile(`${name}.md`, markdown);
    await writeFile(`${name}.json`, `${JSON.stringify({ students: STUDENTS, seconds, passed, reads, bookings }, null, 2)}\n`);
    console.log(`\n${markdown}\nSaved to ${name}.md and .json`);
    process.exitCode = passed ? 0 : 1;
  } finally {
    stop();
    await mongo.stop();
  }
}

main().catch((err) => {
  const cause = (err as Error).cause as Error | undefined;
  console.error((err as Error).message, cause ? `(${cause.message})` : '');
  process.exit(1);
});
