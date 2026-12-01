import { describe, expect, test } from 'vitest';
import {
  databaseAddresses,
  fingerprint,
  isProductionDatabase,
  PRODUCTION_FINGERPRINTS,
  refusalReason,
} from '@/lib/db/production';

/** Made-up addresses only: these tests never read or use a real connection string. */
const known = [fingerprint('ab12cd.mongodb.net')];
const refusal = (MONGODB_URI?: string, NODE_ENV?: string) => refusalReason({ MONGODB_URI, NODE_ENV }, known);

describe('the production guard', () => {
  test.each([
    ['the usual form', 'mongodb+srv://u:p@cluster0.ab12cd.mongodb.net/pathora?retryWrites=true'],
    ['another database on it', 'mongodb+srv://u:p@cluster0.ab12cd.mongodb.net/something-else'],
    ['no database name', 'mongodb+srv://u:p@cluster0.ab12cd.mongodb.net?w=majority'],
    ['capital letters', 'MONGODB+SRV://u:p@Cluster0.AB12CD.mongodb.net/pathora'],
    [
      'the long form with every host',
      'mongodb://u:p@cluster0-shard-00-00.ab12cd.mongodb.net:27017,cluster0-shard-00-01.ab12cd.mongodb.net:27017/pathora',
    ],
    ['no user or password', 'mongodb+srv://cluster0.ab12cd.mongodb.net/pathora'],
    ['an @ in the password', 'mongodb+srv://u:p@ss@cluster0.ab12cd.mongodb.net/pathora'],
  ])('recognises production: %s', (_, uri) => {
    expect(isProductionDatabase(uri, known)).toBe(true);
    expect(refusal(uri)).toMatch(/production database/);
  });

  test.each([
    ['a local database', 'mongodb://localhost:27017/pathora'],
    ['a test database', 'mongodb://127.0.0.1:51234/pathora_e2e'],
    ["a moderator's own Atlas project", 'mongodb+srv://u:p@cluster0.zz99yy.mongodb.net/pathora'],
  ])('allows %s', (_, uri) => {
    expect(refusal(uri)).toBeNull();
  });

  test('refuses whenever NODE_ENV is production, even for a local database', () => {
    expect(refusal('mongodb://localhost:27017/pathora', 'production')).toMatch(/NODE_ENV/);
  });

  test('something that is not a connection string has no address', () => {
    expect(databaseAddresses('not a database')).toEqual([]);
    expect(refusal(undefined)).toBeNull();
  });

  test('a real fingerprint is set, not a placeholder', () => {
    expect(PRODUCTION_FINGERPRINTS.length).toBeGreaterThan(0);
    for (const f of PRODUCTION_FINGERPRINTS) expect(f).toMatch(/^[0-9a-f]{64}$/);
  });
});
