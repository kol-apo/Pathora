/**
 * Check that Daily accepts Pathora's key and its room and token settings.
 *
 *   npm run check-video
 *
 * Creates one private test room that expires within minutes, finds it again,
 * issues both passes, then deletes the room. Uses no database and never
 * prints the key or a pass. It proves the server side of video works with the
 * key in .env.local; it cannot test a camera, or the settings on Vercel.
 */
import './env';
import { randomUUID } from 'node:crypto';
import { dailyClient } from '../lib/video/daily';

async function main() {
  const client = dailyClient();
  const name = `pathora-check-${randomUUID().slice(0, 8)}`;
  const opensAt = new Date();
  const closesIn = (minutes: number) => ({ opensAt, closesAt: new Date(opensAt.getTime() + minutes * 60_000) });
  try {
    await client.ensureRoom(name, closesIn(5));
    console.log('PASS  a private room can be created');
    await client.ensureRoom(name, closesIn(6));
    console.log('PASS  the room is found again and its closing time updated');
    await client.createToken(name, 'Student', false, closesIn(6));
    await client.createToken(name, 'Mentor', true, closesIn(6));
    console.log('PASS  student and mentor passes can be issued');
  } finally {
    await client
      .deleteRoom(name)
      .then(() => console.log('The test room was removed.'))
      .catch(() => console.warn('The test room could not be removed now; it expires by itself in a few minutes.'));
  }
}

main().catch((err) => {
  console.error(`FAIL  ${(err as Error).message}`);
  process.exit(1);
});
