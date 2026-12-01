/**
 * Remove test accounts and the records only they made.
 *
 *   npm run remove-test-data                       show what would change (the default)
 *   npm run remove-test-data -- --confirm          do it
 *
 * Options:
 *   --dry-run                        the default; wins over --confirm if both are given
 *   --also a@b.com,c@d.com           also treat these accounts as test accounts
 *   --accept-bridge-gap              go ahead even if a sector drops below three mentors
 *
 * Works on the database in MONGODB_URI. Before changing anything it saves the
 * documents it will delete or change to data/backups/, which git ignores.
 * That file holds personal data: keep it private, and delete it when it is no
 * longer needed. What counts as test data is explained in lib/db/testData.ts.
 */
import './env';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import mongoose, { mongo } from 'mongoose';
import dbConnect from '../lib/db/connect';
import { isProductionDatabase } from '../lib/db/production';
import {
  applyTestDataRemoval,
  backupFor,
  brokenSectors,
  planTestDataRemoval,
  type RemovalPlan,
  type TestMentor,
} from '../lib/db/testData';

const KNOWN = ['--dry-run', '--confirm', '--also', '--accept-bridge-gap'];

function readOptions(args: string[]) {
  const also: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (!KNOWN.includes(args[i])) throw new Error(`Unknown option "${args[i]}". Nothing was changed.`);
    if (args[i] === '--also') {
      const value = args[++i];
      if (!value || value.startsWith('--')) throw new Error('--also needs one or more email addresses.');
      also.push(...value.split(','));
    }
  }
  return {
    also,
    confirm: args.includes('--confirm') && !args.includes('--dry-run'),
    acceptGap: args.includes('--accept-bridge-gap'),
  };
}

function list(title: string, lines: string[]) {
  console.log(`\n${title} (${lines.length})`);
  for (const line of lines) console.log(`  ${line}`);
}

const mentorLine = (m: TestMentor) =>
  `${m.name} <${m.email}>, ${m.sector}` +
  (m.realBookings + m.realRecommendations > 0
    ? `: ${m.realBookings} booking(s) and ${m.realRecommendations} recommendation(s) from real students are kept`
    : '') +
  (m.upcomingRealBookings > 0 ? `. ${m.upcomingRealBookings} UPCOMING: contact the student(s)` : '') +
  (m.status === 'suspended' ? ' (already suspended)' : '');

function show(plan: RemovalPlan) {
  list('Accounts to delete', plan.deleteUsers.map((u) => `${u.email} (${u.role})`));
  list('Mentor profiles to delete: no real student has used them', plan.deleteMentors.map(mentorLine));
  list('Mentors to suspend, not delete: real students have used them', plan.suspendMentors.map(mentorLine));
  list('Test admins kept: a remaining mentor was approved by them', plan.keptAdmins.map((u) => u.email));

  console.log('\nRecords to delete, all made by test accounts');
  for (const [name, ids] of Object.entries(plan.ids)) {
    if (name !== 'users' && name !== 'mentors') console.log(`  ${name.padEnd(16)} ${ids.length}`);
  }

  if (plan.notRemovable.length) {
    list('Named with --also, but left alone', plan.notRemovable.map((n) => `${n.email}: ${n.reason}`));
  }
  if (plan.review.length) {
    list('Not touched. Review these, and add any test ones with --also', plan.review.map((u) => `${u.email} (${u.role})`));
  }

  console.log('\nMentors the bridge can match (it needs 3 in a sector)');
  for (const c of plan.coverage) {
    console.log(`  ${c.sector.padEnd(18)} now ${c.before}, after ${c.after}${c.after < 3 ? '   <- no bridge in this sector' : ''}`);
  }
}

async function main() {
  const options = readOptions(process.argv.slice(2));
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is not set. Add it to .env.local.');

  await dbConnect();
  console.log(`Database: ${mongoose.connection.name}${isProductionDatabase(uri) ? ' (PRODUCTION)' : ''}`);
  console.log(options.confirm ? 'Mode: FOR REAL' : 'Mode: dry run, nothing will be changed');

  const plan = await planTestDataRemoval({ also: options.also });
  show(plan);

  if (!options.confirm) {
    console.log('\nDry run only. Nothing was changed. To go ahead, run the same command with --confirm.');
    return;
  }

  const broken = brokenSectors(plan);
  if (broken.length > 0 && !options.acceptGap) {
    throw new Error(
      `This would leave the bridge without three mentors in: ${broken.join(', ')}. Students there would get no matches. ` +
        'Approve more mentors who take bookings first, or add --accept-bridge-gap. Nothing was changed.',
    );
  }

  const folder = path.join('data', 'backups');
  await mkdir(folder, { recursive: true });
  const file = path.join(folder, `test-data-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  // EJSON keeps ids and dates exact, so the backup can be restored. "wx" never overwrites a file.
  const contents = mongo.BSON.EJSON.stringify(await backupFor(plan), undefined, 2);
  await writeFile(file, contents, { flag: 'wx', mode: 0o600 });
  console.log(`\nBackup saved to ${file}. It holds personal data: keep it private.`);

  const { keptAfterRecheck } = await applyTestDataRemoval(plan);
  if (keptAfterRecheck.length) {
    list('Suspended instead of deleted: a real student reached them just now', keptAfterRecheck.map(mentorLine));
  }
  console.log('\nDone. Run the command again without --confirm to check what is left.');
}

main()
  .catch((err) => {
    console.error(`\n${(err as Error).message}`);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
