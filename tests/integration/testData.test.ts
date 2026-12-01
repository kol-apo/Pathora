import type { Types } from 'mongoose';
import { describe, expect, test } from 'vitest';
import {
  AnalyticsEvent,
  Availability,
  Booking,
  BridgeRecommendation,
  DiscoveryResult,
  MentorProfile,
  StudentProfile,
  User,
  VideoSession,
} from '@/lib/db/models';
import { applyTestDataRemoval, backupFor, brokenSectors, planTestDataRemoval } from '@/lib/db/testData';
import { mentor, setUpDatabase, user } from './database';

setUpDatabase();

let hour = 0;
/** A booking at its own time, so no two ever clash. Negative days are in the past. */
function booking(student: Types.ObjectId, mentorId: Types.ObjectId, days: number, fields: object = {}) {
  const startsAt = new Date(Date.now() + days * 86_400_000 + ++hour * 2 * 3_600_000);
  return Booking.create({
    student,
    mentor: mentorId,
    topic: 'Topic',
    startsAt,
    endsAt: new Date(startsAt.getTime() + 45 * 60_000),
    status: 'confirmed',
    ...fields,
  });
}

const result = (student: Types.ObjectId | null) =>
  DiscoveryResult.create({
    student,
    answers: { status: 0, interests: [0], environment: 0, strength: 0, vision: 0 },
    primary: { title: 'T', sector: 'Technology', description: 'D', why: 'W', africanMarket: 'A' },
    provider: 'mock',
    model: 'offline',
    promptVersion: 'test',
    studentVector: [0.9, 0.5, 0.2, 0.1, 0.3],
  });

const recommend = (discoveryResult: Types.ObjectId, mentorId: Types.ObjectId) =>
  BridgeRecommendation.create({ discoveryResult, mentor: mentorId, rank: 1, similarity: 0.9 });

/** One of everything: real and test people, alone and connected. */
async function world() {
  const realAdmin = await user('boss@school.edu', 'admin');
  const seedAdmin = await user('admin@pathora.test', 'admin');
  const unused = await mentor('unused@pathora.test', seedAdmin._id);
  const booked = await mentor('booked@pathora.test', seedAdmin._id);
  const matched = await mentor('matched@pathora.test', seedAdmin._id);
  const partner = await mentor('jane@partners.pathora.invalid', seedAdmin._id, { acceptingBookings: false, source: 'jointhub' });
  const real = await mentor('real.mentor@work.org', realAdmin._id, { sessionCount: 4, ratingAvg: 3, ratingCount: 2 });

  const testStudent = await user('demo@pathora.test');
  const realStudent = await user('ada@school.edu');
  await StudentProfile.create({ user: testStudent._id, initials: 'DS', participantCode: 'P-TEST' });
  await StudentProfile.create({
    user: realStudent._id,
    initials: 'AO',
    participantCode: 'P-REAL',
    savedMentors: [unused.profile._id, real.profile._id],
  });
  await AnalyticsEvent.create([
    { participantCode: 'P-TEST', eventType: 'discovery_completed' },
    { participantCode: 'P-REAL', eventType: 'discovery_completed' },
  ]);

  const testResult = await result(testStudent._id);
  const realResult = await result(realStudent._id);
  await recommend(testResult._id, unused.profile._id);
  const realRec = await recommend(realResult._id, matched.profile._id);

  const realBooking = await booking(realStudent._id, booked.profile._id, 3);
  const testBooking = await booking(testStudent._id, real.profile._id, -3, {
    status: 'completed',
    rating: { score: 1 },
  });
  await booking(realStudent._id, real.profile._id, -5, { status: 'completed', rating: { score: 5 } });
  const video = { roomName: 'r', roomUrl: 'https://x', roomExpiresAt: new Date() };
  await VideoSession.create([
    { booking: testBooking._id, ...video },
    { booking: realBooking._id, ...video },
  ]);
  return { seedAdmin, unused, booked, matched, partner, real, testStudent, realStudent, testResult, realResult, realRec, realBooking, testBooking };
}

const emails = (list: { email: string }[]) => list.map((x) => x.email).sort();
const everything = async () =>
  JSON.stringify(
    await Promise.all(
      [User, MentorProfile, StudentProfile, Availability, Booking, DiscoveryResult, BridgeRecommendation, VideoSession, AnalyticsEvent].map(
        (m) => m.collection.find({}).sort({ _id: 1 }).toArray(),
      ),
    ),
  );

describe('planning', () => {
  test('changes nothing', async () => {
    await world();
    const before = await everything();
    await backupFor(await planTestDataRemoval());
    expect(await everything()).toBe(before);
  });

  test('sorts test accounts by whether real students used them', async () => {
    const w = await world();
    const plan = await planTestDataRemoval();
    expect(emails(plan.deleteMentors)).toEqual(['unused@pathora.test']);
    expect(emails(plan.suspendMentors)).toEqual(['booked@pathora.test', 'matched@pathora.test']);
    expect(emails(plan.deleteUsers)).toEqual(['demo@pathora.test', 'unused@pathora.test']);
    expect(emails(plan.keptAdmins)).toEqual(['admin@pathora.test']);
    expect(plan.suspendMentors.find((m) => m.email === w.booked.account.email)).toMatchObject({
      realBookings: 1,
      upcomingRealBookings: 1,
    });
  });

  test('a recommendation on a result with no known owner counts as real', async () => {
    const admin = await user('admin@pathora.test', 'admin');
    const m = await mentor('anon@pathora.test', admin._id);
    await recommend((await result(null))._id, m.profile._id);
    expect(emails((await planTestDataRemoval()).suspendMentors)).toEqual(['anon@pathora.test']);
  });

  test('example.com is only listed for review; look-alike addresses are left alone', async () => {
    await user('someone@example.com');
    await user('me@notpathora.test');
    await user('me@pathora.test.org');
    const plan = await planTestDataRemoval();
    expect(plan.deleteUsers).toEqual([]);
    expect(emails(plan.review)).toEqual(['someone@example.com']);
  });

  test('--also adds a named account, but never a real admin, a partner or a wrong address', async () => {
    await world();
    await user('mine@gmail.com');
    const also = ['Mine@Gmail.com', 'boss@school.edu', 'jane@partners.pathora.invalid', 'typo@nowhere.org'];
    const plan = await planTestDataRemoval({ also });
    expect(emails(plan.deleteUsers)).toContain('mine@gmail.com');
    expect(emails(plan.notRemovable)).toEqual(['boss@school.edu', 'jane@partners.pathora.invalid', 'typo@nowhere.org']);
  });

  test('a sector that would lose its bridge is reported', async () => {
    const admin = await user('admin@pathora.test', 'admin');
    for (const n of [1, 2, 3]) await mentor(`m${n}@pathora.test`, admin._id);
    const plan = await planTestDataRemoval();
    expect(plan.coverage.find((c) => c.sector === 'Technology')).toMatchObject({ before: 3, after: 0 });
    expect(brokenSectors(plan)).toEqual(['Technology']);
  });
});

describe('removing', () => {
  test('test-only records go; everything belonging to real people stays', async () => {
    const w = await world();
    const plan = await planTestDataRemoval();
    const backup = await backupFor(plan);
    await applyTestDataRemoval(plan);

    // Gone.
    expect(await User.countDocuments({ email: { $in: ['demo@pathora.test', 'unused@pathora.test'] } })).toBe(0);
    expect(await MentorProfile.exists({ _id: w.unused.profile._id })).toBeNull();
    expect(await Availability.exists({ mentor: w.unused.profile._id })).toBeNull();
    expect(await DiscoveryResult.exists({ _id: w.testResult._id })).toBeNull();
    expect(await Booking.exists({ _id: w.testBooking._id })).toBeNull();
    expect(await AnalyticsEvent.distinct('participantCode')).toEqual(['P-REAL']);
    expect(await VideoSession.distinct('booking')).toEqual([w.realBooking._id]);

    // Kept: real records, and the suspended mentors they point to.
    expect(await Booking.exists({ _id: w.realBooking._id })).not.toBeNull();
    expect(await BridgeRecommendation.exists({ _id: w.realRec._id })).not.toBeNull();
    expect(await DiscoveryResult.exists({ _id: w.realResult._id })).not.toBeNull();
    for (const m of [w.booked, w.matched]) {
      expect(await MentorProfile.findById(m.profile._id).lean()).toMatchObject({
        status: 'suspended',
        vetted: false,
        acceptingBookings: false,
      });
      expect(await User.exists({ _id: m.account._id })).not.toBeNull();
    }
    expect(await MentorProfile.findById(w.partner.profile._id).lean()).toMatchObject({ status: 'approved', vetted: true });
    expect(await User.exists({ _id: w.seedAdmin._id })).not.toBeNull();

    // A real student's saved list no longer points to a deleted mentor.
    const profile = await StudentProfile.findOne({ user: w.realStudent._id }).lean();
    expect(profile?.savedMentors.map(String)).toEqual([String(w.real.profile._id)]);

    // A real mentor's numbers no longer include the test student.
    expect(await MentorProfile.findById(w.real.profile._id).lean()).toMatchObject({
      sessionCount: 3,
      ratingAvg: 5,
      ratingCount: 1,
    });

    // The backup has what was deleted or changed.
    expect(backup.users).toHaveLength(2);
    expect(backup.bookings).toHaveLength(1);
    expect(backup.studentprofiles).toHaveLength(2);
    expect(backup.mentorprofiles).toHaveLength(4);
  });

  test('running it again changes nothing more', async () => {
    await world();
    await applyTestDataRemoval(await planTestDataRemoval());
    const plan = await planTestDataRemoval();
    expect(plan.deleteUsers).toEqual([]);
    expect(plan.deleteMentors).toEqual([]);
    expect(plan.suspendMentors.every((m) => m.status === 'suspended')).toBe(true);
    expect(plan.ids.bookings).toEqual([]);
  });

  test('a mentor a real student books after the plan was made is kept, with their approver', async () => {
    const admin = await user('admin@pathora.test', 'admin');
    const m = await mentor('late@pathora.test', admin._id);
    const ada = await user('ada@school.edu');
    const plan = await planTestDataRemoval();
    expect(emails(plan.deleteUsers)).toEqual(['admin@pathora.test', 'late@pathora.test']);

    const made = await booking(ada._id, m.profile._id, 2);
    const { keptAfterRecheck } = await applyTestDataRemoval(plan);
    expect(emails(keptAfterRecheck)).toEqual(['late@pathora.test']);
    expect(await MentorProfile.findById(m.profile._id).lean()).toMatchObject({ status: 'suspended' });
    expect(await User.countDocuments({ _id: { $in: [m.account._id, admin._id] } })).toBe(2);
    expect(await Availability.exists({ mentor: m.profile._id })).not.toBeNull();
    expect(await Booking.exists({ _id: made._id })).not.toBeNull();
  });
});
