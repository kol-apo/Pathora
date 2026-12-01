/**
 * Build any index the app needs that the database does not have yet.
 *
 *   npm run create-indexes
 *
 * Only adds: it never drops an index and never changes a document, so it is
 * the safe way to update production, where `npm run seed` refuses to run.
 */
import './env';
import mongoose from 'mongoose';
import dbConnect from '../lib/db/connect';
import * as models from '../lib/db/models';

async function main() {
  if (!process.env.MONGODB_URI) {
    console.error('MONGODB_URI is not set. Add it to .env.local.');
    process.exit(1);
  }
  await dbConnect();
  // Loading the barrel above is what registers every model.
  void models;
  for (const name of mongoose.modelNames().sort()) {
    await mongoose.model(name).createIndexes();
    console.log(`indexes ready: ${name}`);
  }
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
