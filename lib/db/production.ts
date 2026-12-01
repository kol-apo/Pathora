import { createHash } from 'node:crypto';

/**
 * Keeps sample and test data out of the production database.
 *
 * Production is recognised by a fingerprint (SHA-256) of its Atlas project
 * address, so the address itself is not in the repository. All clusters in
 * one Atlas project share that address, whichever form the connection string
 * takes, so the whole project counts as production.
 *
 * To update it after moving database: `npm run db-fingerprint`.
 */
export const PRODUCTION_FINGERPRINTS = ['1f611bfe8bd7758a995cc021569aef42566ea6476c9965d44ed412ea57cc8ee3'];

/**
 * The part of each host that identifies where the database lives:
 * "cluster0.ab12cd.mongodb.net" and "cluster0-shard-00-01.ab12cd.mongodb.net"
 * are both "ab12cd.mongodb.net". Other hosts are kept whole.
 */
export function databaseAddresses(uri: string): string[] {
  const match = /^mongodb(?:\+srv)?:\/\/([^/?]+)/i.exec(uri.trim());
  if (!match) return [];
  const hosts = match[1].slice(match[1].lastIndexOf('@') + 1).split(',');
  const addresses = hosts.map((host) => {
    const name = host.trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
    return name.endsWith('.mongodb.net') ? name.split('.').slice(-3).join('.') : name;
  });
  return [...new Set(addresses)];
}

export const fingerprint = (address: string) => createHash('sha256').update(address).digest('hex');

export function isProductionDatabase(uri: string, known: string[] = PRODUCTION_FINGERPRINTS): boolean {
  return databaseAddresses(uri).some((address) => known.includes(fingerprint(address)));
}

/** Why a script that writes sample or test data must not run, or null when it may. */
export function refusalReason(
  env: Record<string, string | undefined> = process.env,
  known: string[] = PRODUCTION_FINGERPRINTS,
): string | null {
  if (env.NODE_ENV === 'production') return 'NODE_ENV is "production"';
  if (env.MONGODB_URI && isProductionDatabase(env.MONGODB_URI, known)) {
    return 'MONGODB_URI points to the production database';
  }
  return null;
}

/** Call before connecting. There is deliberately no way to switch this off. */
export function refuseOnProduction(what: string): void {
  const reason = refusalReason();
  if (!reason) return;
  console.error(`Refused: ${reason}, and ${what}.`);
  console.error('Use a local or separate development database. Nothing was changed.');
  process.exit(1);
}
