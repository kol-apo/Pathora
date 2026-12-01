import type { Types } from 'mongoose';
import { BRIDGE_SIZE, isValidVector } from '@/lib/matching/similarity';
import { SECTORS, type Sector } from '@/lib/types';
import {
  AnalyticsEvent,
  Availability,
  Booking,
  BridgeRecommendation,
  DiscoveryResult,
  MentorProfile,
  PasswordReset,
  StudentProfile,
  User,
  VideoSession,
} from './models';
import { bridgeEligible } from './queries/bridge';
import { refreshMentorRating } from './queries/feedback';

/**
 * Finding and removing test accounts. Used by scripts/remove-test-data.ts.
 *
 * What counts as a test account:
 *   - any address ending in @pathora.test, which the seed and the database
 *     checks use. ".test" is reserved, so nobody can own such an address;
 *   - any address named one by one by the person running the script.
 * Accounts at example.com are listed for review, never removed on their own.
 * JointHub mentors (partners.pathora.invalid) are never test accounts.
 *
 * Real people's records are study evidence and are never deleted. A test
 * mentor that a real student booked, or was recommended, is suspended: hidden
 * from students, with those records left as they are.
 */

const TEST_EMAIL = /@pathora\.test$/i;
const REVIEW_EMAIL = /@example\.(com|org|net)$/i;
const PROTECTED_EMAIL = /@partners\.pathora\.invalid$/i;

type Id = Types.ObjectId;

export interface TestAccount {
  id: Id;
  email: string;
  role: string;
}

export interface TestMentor extends TestAccount {
  mentorId: Id;
  name: string;
  sector: Sector;
  status: string;
  /** Records that belong to real students and point to this mentor. */
  realBookings: number;
  realRecommendations: number;
  /** Real students' sessions that have not ended yet and need a decision. */
  upcomingRealBookings: number;
}

export interface RemovalPlan {
  /** Accounts that will be deleted, with the records only they made. */
  deleteUsers: TestAccount[];
  deleteMentors: TestMentor[];
  suspendMentors: TestMentor[];
  /** Test admins kept because a remaining mentor's approval names them. */
  keptAdmins: TestAccount[];
  /** Named with --also, but not found or not allowed. */
  notRemovable: { email: string; reason: string }[];
  review: TestAccount[];
  ids: {
    users: Id[];
    mentors: Id[];
    studentProfiles: Id[];
    availability: Id[];
    results: Id[];
    recommendations: Id[];
    bookings: Id[];
    videoSessions: Id[];
    events: Id[];
    passwordResets: Id[];
  };
  /** Mentors the bridge could match in each sector, before and after. */
  coverage: { sector: Sector; before: number; after: number }[];
}

const idsOf = (docs: { _id: unknown }[]) => docs.map((d) => d._id as Id);

/** Sectors where this removal would take the bridge below three mentors. */
export const brokenSectors = (plan: RemovalPlan): Sector[] =>
  plan.coverage.filter((c) => c.before >= BRIDGE_SIZE && c.after < BRIDGE_SIZE).map((c) => c.sector);

/** Work out everything that would change. Reads only. */
export async function planTestDataRemoval(
  options: { also?: string[]; now?: Date } = {},
): Promise<RemovalPlan> {
  const now = options.now ?? new Date();
  const also = [...new Set((options.also ?? []).map((e) => e.trim().toLowerCase()).filter(Boolean))];

  const candidates = await User.find({ $or: [{ email: TEST_EMAIL }, { email: { $in: also } }] })
    .select('email role')
    .sort({ email: 1 })
    .lean();
  const notRemovable: RemovalPlan['notRemovable'] = [];
  const testUsers = candidates.filter((u) => {
    if (PROTECTED_EMAIL.test(u.email)) {
      notRemovable.push({ email: u.email, reason: 'a partner mentor, not a test account' });
      return false;
    }
    if (u.role === 'admin' && !TEST_EMAIL.test(u.email)) {
      notRemovable.push({ email: u.email, reason: 'an admin account' });
      return false;
    }
    return true;
  });
  for (const email of also) {
    if (!candidates.some((u) => u.email === email)) notRemovable.push({ email, reason: 'no such account' });
  }
  const asAccount = (u: { _id: unknown; email: string; role: string }): TestAccount => ({
    id: u._id as Id,
    email: u.email,
    role: u.role,
  });
  const testUserIds = idsOf(testUsers);

  // Everything the test accounts made as students.
  const [profiles, results, studentBookings] = await Promise.all([
    StudentProfile.find({ user: { $in: testUserIds } }).select('participantCode').lean(),
    DiscoveryResult.find({ student: { $in: testUserIds } }).select('_id').lean(),
    Booking.find({ student: { $in: testUserIds } }).select('_id').lean(),
  ]);
  const resultIds = idsOf(results);
  const bookingIds = idsOf(studentBookings);

  // A test mentor with any record from a real student is suspended, not deleted.
  const userById = new Map(testUsers.map((u) => [String(u._id), u]));
  const mentorDocs = await MentorProfile.find({ user: { $in: testUserIds } })
    .select('user displayName sector status')
    .lean();
  const deleteMentors: TestMentor[] = [];
  const suspendMentors: TestMentor[] = [];
  for (const m of mentorDocs) {
    const fromReal = { mentor: m._id, student: { $nin: testUserIds } };
    const [realBookings, upcomingRealBookings, realRecommendations] = await Promise.all([
      Booking.countDocuments(fromReal),
      Booking.countDocuments({ ...fromReal, status: { $in: ['pending', 'confirmed'] }, endsAt: { $gte: now } }),
      // Not from a test result: a result with no known owner counts as real.
      BridgeRecommendation.countDocuments({ mentor: m._id, discoveryResult: { $nin: resultIds } }),
    ]);
    const mentor: TestMentor = {
      ...asAccount(userById.get(String(m.user))!),
      mentorId: m._id,
      name: m.displayName,
      sector: m.sector,
      status: m.status,
      realBookings,
      realRecommendations,
      upcomingRealBookings,
    };
    (realBookings + realRecommendations > 0 ? suspendMentors : deleteMentors).push(mentor);
  }

  const deleteMentorIds = deleteMentors.map((m) => m.mentorId);
  const suspendedUsers = new Set(suspendMentors.map((m) => String(m.id)));

  // Approvals must still name someone, so a test admin who approved a mentor that stays, stays.
  const keptAdmins: TestAccount[] = [];
  const deleteUsers: TestAccount[] = [];
  for (const u of testUsers) {
    if (suspendedUsers.has(String(u._id))) continue;
    const stillNamed =
      u.role === 'admin' &&
      (await MentorProfile.exists({ approvedBy: u._id, _id: { $nin: deleteMentorIds } })) !== null;
    (stillNamed ? keptAdmins : deleteUsers).push(asAccount(u));
  }
  const deleteUserIds = deleteUsers.map((u) => u.id);

  const codes = profiles.map((p) => p.participantCode).filter((c): c is string => !!c);
  const [availability, recommendations, videoSessions, events, passwordResets, review] = await Promise.all([
    Availability.find({ mentor: { $in: deleteMentorIds } }).select('_id').lean(),
    BridgeRecommendation.find({ discoveryResult: { $in: resultIds } }).select('_id').lean(),
    VideoSession.find({ booking: { $in: bookingIds } }).select('_id').lean(),
    AnalyticsEvent.find({ participantCode: { $in: codes } }).select('_id').lean(),
    PasswordReset.find({ user: { $in: testUserIds } }).select('_id').lean(),
    User.find({ email: REVIEW_EMAIL, _id: { $nin: testUserIds } }).select('email role').sort({ email: 1 }).lean(),
  ]);

  const goneFromBridge = new Set([...deleteMentors, ...suspendMentors].map((m) => String(m.mentorId)));
  const coverage = await Promise.all(
    SECTORS.map(async (sector) => {
      const found = await MentorProfile.find(bridgeEligible(sector)).select('profileVector').lean();
      const usable = found.filter((m) => isValidVector(m.profileVector));
      return {
        sector,
        before: usable.length,
        after: usable.filter((m) => !goneFromBridge.has(String(m._id))).length,
      };
    }),
  );

  return {
    deleteUsers,
    deleteMentors,
    suspendMentors,
    keptAdmins,
    notRemovable,
    review: review.map(asAccount),
    ids: {
      users: deleteUserIds,
      mentors: deleteMentorIds,
      studentProfiles: idsOf(profiles),
      availability: idsOf(availability),
      results: resultIds,
      recommendations: idsOf(recommendations),
      bookings: bookingIds,
      videoSessions: idsOf(videoSessions),
      events: idsOf(events),
      passwordResets: idsOf(passwordResets),
    },
    coverage,
  };
}

/** Full copies of every document the plan deletes or changes, by collection. */
export async function backupFor(plan: RemovalPlan): Promise<Record<string, unknown[]>> {
  const { ids } = plan;
  const suspended = plan.suspendMentors.map((m) => m.mentorId);
  const affected = await Booking.distinct('mentor', { _id: { $in: ids.bookings } });
  const read = (model: { collection: { find: (f: object) => { toArray: () => Promise<unknown[]> } } }, filter: object) =>
    model.collection.find(filter).toArray();
  return {
    users: await read(User, { _id: { $in: ids.users } }),
    mentorprofiles: await read(MentorProfile, { _id: { $in: [...ids.mentors, ...suspended, ...affected] } }),
    studentprofiles: await read(StudentProfile, {
      $or: [{ _id: { $in: ids.studentProfiles } }, { savedMentors: { $in: ids.mentors } }],
    }),
    availabilities: await read(Availability, { _id: { $in: ids.availability } }),
    discoveryresults: await read(DiscoveryResult, { _id: { $in: ids.results } }),
    bridgerecommendations: await read(BridgeRecommendation, { _id: { $in: ids.recommendations } }),
    bookings: await read(Booking, { _id: { $in: ids.bookings } }),
    videosessions: await read(VideoSession, { _id: { $in: ids.videoSessions } }),
    analyticsevents: await read(AnalyticsEvent, { _id: { $in: ids.events } }),
    passwordresets: await read(PasswordReset, { _id: { $in: ids.passwordResets } }),
  };
}

/**
 * Carry out a plan. Only the exact documents in it are deleted. Every test
 * mentor is suspended first, so nobody can book one part-way through, and one
 * that a real student reached since the plan was made stays suspended.
 * Safe to run again if it is interrupted.
 */
export async function applyTestDataRemoval(plan: RemovalPlan): Promise<{ keptAfterRecheck: TestMentor[] }> {
  const { ids } = plan;
  const allMentors = [...plan.deleteMentors, ...plan.suspendMentors];
  await MentorProfile.updateMany(
    { _id: { $in: allMentors.map((m) => m.mentorId) } },
    { $set: { status: 'suspended', acceptingBookings: false } },
  );

  const keptAfterRecheck: TestMentor[] = [];
  for (const m of plan.deleteMentors) {
    const reached =
      (await Booking.exists({ mentor: m.mentorId, _id: { $nin: ids.bookings } })) ??
      (await BridgeRecommendation.exists({ mentor: m.mentorId, discoveryResult: { $nin: ids.results } }));
    if (reached) keptAfterRecheck.push(m);
  }
  const kept = new Set(keptAfterRecheck.flatMap((m) => [String(m.id), String(m.mentorId)]));
  // A mentor kept at the last moment still needs the admin who approved them.
  if (keptAfterRecheck.length > 0) {
    for (const u of plan.deleteUsers) if (u.role === 'admin') kept.add(String(u.id));
  }
  const mentors = ids.mentors.filter((id) => !kept.has(String(id)));
  const users = ids.users.filter((id) => !kept.has(String(id)));

  // Real mentors whose numbers include a test student's sessions.
  const touched = await Booking.find({ _id: { $in: ids.bookings }, mentor: { $nin: mentors } })
    .select('mentor status rating')
    .lean();

  // Records first, then what they point to, so an interrupted run leaves nothing dangling.
  await VideoSession.deleteMany({ _id: { $in: ids.videoSessions } });
  await BridgeRecommendation.deleteMany({ _id: { $in: ids.recommendations } });
  await Booking.deleteMany({ _id: { $in: ids.bookings } });
  await DiscoveryResult.deleteMany({ _id: { $in: ids.results } });
  await AnalyticsEvent.deleteMany({ _id: { $in: ids.events } });
  await StudentProfile.deleteMany({ _id: { $in: ids.studentProfiles } });
  await PasswordReset.deleteMany({ _id: { $in: ids.passwordResets } });
  await StudentProfile.updateMany({ savedMentors: { $in: mentors } }, { $pull: { savedMentors: { $in: mentors } } });
  await Availability.deleteMany({ mentor: { $in: mentors } });
  await MentorProfile.deleteMany({ _id: { $in: mentors } });
  await User.deleteMany({ _id: { $in: users } });

  for (const b of touched) {
    if (b.status === 'completed') {
      await MentorProfile.updateOne({ _id: b.mentor, sessionCount: { $gt: 0 } }, { $inc: { sessionCount: -1 } });
    }
  }
  for (const id of new Set(touched.filter((b) => b.rating).map((b) => String(b.mentor)))) {
    await refreshMentorRating(id);
  }
  return { keptAfterRecheck };
}
