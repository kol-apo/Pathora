import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { type Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach } from 'vitest';
import dbConnect from '@/lib/db/connect';
import * as models from '@/lib/db/models';
import type { Sector } from '@/lib/types';
import { OUTSIDE_SERVICES_OFF } from '../safeEnv';

/** Give each test an empty in-memory database with every index, removed afterwards. */
export function setUpDatabase() {
  let server: MongoMemoryServer;
  beforeAll(async () => {
    server = await MongoMemoryServer.create();
    // Set here, over anything in the shell, before the first connection.
    Object.assign(process.env, OUTSIDE_SERVICES_OFF, { MONGODB_URI: server.getUri('pathora_integration') });
    await dbConnect();
    if (mongoose.connection.host !== '127.0.0.1') throw new Error('Refusing to test against a real database.');
    void models;
    await Promise.all(mongoose.modelNames().map((name) => mongoose.model(name).createIndexes()));
  });
  beforeEach(async () => {
    await Promise.all(mongoose.modelNames().map((name) => mongoose.model(name).deleteMany({})));
  });
  afterAll(async () => {
    await mongoose.disconnect();
    await server?.stop();
  });
}

export const user = (email: string, role: 'student' | 'mentor' | 'admin' = 'student') =>
  models.User.create({ name: email.split('@')[0], email, role });

/** An approved mentor taking bookings, open 09:00 to 17:00 UTC every day. */
export async function mentor(
  email: string,
  approvedBy: Types.ObjectId,
  fields: Record<string, unknown> & { sector?: Sector } = {},
) {
  const account = await user(email, 'mentor');
  const profile = await models.MentorProfile.create({
    user: account._id,
    displayName: account.name,
    initials: 'TM',
    role: 'Analyst',
    company: 'Company',
    sector: 'Technology',
    bio: 'A mentor for the tests.',
    timezone: 'UTC',
    experience: 5,
    status: 'approved',
    approvedBy,
    approvedAt: new Date(),
    profileVector: [0.9, 0.5, 0.2, 0.1, 0.3],
    ...fields,
  });
  await models.Availability.create({
    mentor: profile._id,
    weekly: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, startMinute: 540, endMinute: 1020 })),
    leadTimeHours: 1,
  });
  return { account, profile };
}
