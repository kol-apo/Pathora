/**
 * Print the fingerprint of the database in MONGODB_URI, for
 * PRODUCTION_FINGERPRINTS in lib/db/production.ts.
 *
 *   npm run db-fingerprint
 *
 * Does not connect, and never prints the address, user or password.
 */
import './env';
import { databaseAddresses, fingerprint, isProductionDatabase } from '../lib/db/production';

const uri = process.env.MONGODB_URI;
const addresses = uri ? databaseAddresses(uri) : [];
if (!uri || addresses.length === 0) {
  console.error('MONGODB_URI is not set, or is not a MongoDB connection string.');
  process.exit(1);
}
for (const address of addresses) console.log(fingerprint(address));
console.log(
  isProductionDatabase(uri)
    ? 'This database is already protected as production.'
    : 'This database is NOT protected. If it is production, add the line above to PRODUCTION_FINGERPRINTS.',
);
