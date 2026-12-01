// Mongoose 9 renamed FilterQuery to QueryFilter.
import { isValidObjectId, type QueryFilter } from 'mongoose';
import dbConnect from '../connect';
import { Availability, Booking, MentorProfile } from '../models';
import type { IMentorProfile } from '../models/MentorProfile';
import { generateSlots, nextSlot, type BusyInterval } from '@/lib/booking/slots';
import type { Sector } from '@/lib/types';
import { DataError } from './errors';
import { containsText, splitPage, type PagePart } from './paging';
import { toMentorDTO, type MentorDTO, type SlotDTO } from './dto';

export type MentorSort = 'experience' | 'rating' | 'booked';

export interface ListMentorsOptions {
  sector?: Sector | 'All';
  query?: string;
  sort?: MentorSort;
  limit?: number;
  skip?: number;
  /** Unvetted mentors are hidden from students; the admin queue passes false. */
  vettedOnly?: boolean;
  /** Mentors from partner organisations before everyone else, each group in the chosen order. */
  partnersFirst?: boolean;
}

/** The most mentors one request can ask for. */
export const MAX_MENTOR_PAGE = 100;

// Each ends with _id, so equal mentors keep one order and pages never repeat or miss anyone.
const SORTS: Record<MentorSort, Record<string, 1 | -1>> = {
  experience: { experience: -1, _id: 1 },
  rating: { ratingAvg: -1, ratingCount: -1, _id: 1 },
  booked: { sessionCount: -1, _id: 1 },
};

export async function listMentors(
  options: ListMentorsOptions = {},
): Promise<{ mentors: MentorDTO[]; total: number }> {
  await dbConnect();

  const { sector, query, sort = 'experience', vettedOnly = true, partnersFirst = false } = options;
  const limit = Math.min(MAX_MENTOR_PAGE, Math.max(1, options.limit ?? 24));
  const skip = Math.max(0, options.skip ?? 0);

  const filter: QueryFilter<IMentorProfile> = {};
  if (vettedOnly) filter.vetted = true;
  if (sector && sector !== 'All') filter.sector = sector;

  // Part-words must match as someone types ("fin" finds "Finance"), which a
  // text index cannot do. The indexes narrow by approval and sector first;
  // the search then checks only those mentors.
  const contains = containsText(query);
  if (contains) {
    filter.$or = ['displayName', 'role', 'company', 'focus', 'tags'].map((field) => ({ [field]: contains }));
  }

  const find = (where: QueryFilter<IMentorProfile>, part: PagePart) =>
    part.limit === 0
      ? Promise.resolve([])
      : MentorProfile.find(where).sort(SORTS[sort]).skip(part.skip).limit(part.limit).lean();

  if (!partnersFirst) {
    const [docs, total] = await Promise.all([find(filter, { skip, limit }), MentorProfile.countDocuments(filter)]);
    return { mentors: await withNextSlots(docs.map(toMentorDTO)), total };
  }

  // Mentors saved before `source` existed have none, and are not partners.
  const partners = { ...filter, source: { $nin: ['pathora', null] } } as QueryFilter<IMentorProfile>;
  const others = { ...filter, source: { $in: ['pathora', null] } } as QueryFilter<IMentorProfile>;
  const [partnerTotal, otherTotal] = await Promise.all([
    MentorProfile.countDocuments(partners),
    MentorProfile.countDocuments(others),
  ]);
  const page = splitPage(skip, limit, partnerTotal);
  const groups = await Promise.all([find(partners, page.first), find(others, page.second)]);
  return { mentors: await withNextSlots(groups.flat().map(toMentorDTO)), total: partnerTotal + otherTotal };
}

export async function getMentor(mentorId: string): Promise<MentorDTO | null> {
  if (!isValidObjectId(mentorId)) throw new DataError('INVALID_ID', 'Malformed mentor id.');
  await dbConnect();

  const doc = await MentorProfile.findById(mentorId).lean();
  if (!doc) return null;
  const [mentor] = await withNextSlots([toMentorDTO(doc)]);
  return mentor;
}

/**
 * Approved mentors by id, in the order given, with their next open slot. Used
 * for the bridge, whose order is its ranking. A mentor suspended since being
 * surfaced is left out rather than shown to a student.
 */
export async function getMentorsByIds(ids: string[]): Promise<MentorDTO[]> {
  const valid = ids.filter((id) => isValidObjectId(id));
  if (valid.length === 0) return [];
  await dbConnect();

  const docs = await MentorProfile.find({ _id: { $in: valid }, vetted: true }).lean();
  const byId = new Map(docs.map((d) => [String(d._id), d]));
  const ordered = valid.map((id) => byId.get(id)).filter((d) => d !== undefined);
  return withNextSlots(ordered.map(toMentorDTO));
}

/**
 * Fill in `nextSlotAt` for a page of mentors.
 *
 * Uses the same slot rules as the booking flow, so "Available this week"
 * on a card can never disagree with what the picker then offers. Two queries
 * for the whole page — availability and bookings fetched with `$in` — rather
 * than two per mentor.
 */
async function withNextSlots(mentors: MentorDTO[], now = new Date()): Promise<MentorDTO[]> {
  if (mentors.length === 0) return mentors;
  const ids = mentors.map((m) => m.id);

  const [allRules, bookings] = await Promise.all([
    Availability.find({ mentor: { $in: ids } }).lean(),
    Booking.find({
      mentor: { $in: ids },
      active: true,
      // A day of slack so a session that began yesterday and runs past now
      // still counts as busy.
      endsAt: { $gte: new Date(now.getTime() - 86_400_000) },
    })
      .select('mentor startsAt endsAt')
      .lean(),
  ]);

  const rulesByMentor = new Map(allRules.map((r) => [String(r.mentor), r]));
  const busyByMentor = new Map<string, BusyInterval[]>();
  for (const b of bookings) {
    const key = String(b.mentor);
    const list = busyByMentor.get(key) ?? [];
    list.push({ startsAt: new Date(b.startsAt), endsAt: new Date(b.endsAt) });
    busyByMentor.set(key, list);
  }

  return mentors.map((m) => {
    const rules = rulesByMentor.get(m.id);
    if (!m.acceptingBookings || !rules) return { ...m, nextSlotAt: null };

    const first = nextSlot({
      rules,
      timeZone: m.timezone,
      now,
      busy: busyByMentor.get(m.id) ?? [],
    });
    return { ...m, nextSlotAt: first ? first.startsAt.toISOString() : null };
  });
}

/** Mentors in a sector, topped up from others so callers always get `count`. */
export async function featuredMentors(sector: Sector, count = 3): Promise<MentorDTO[]> {
  await dbConnect();

  const inSector = await MentorProfile.find({ vetted: true, sector })
    .sort(SORTS.rating)
    .limit(count)
    .lean();

  if (inSector.length >= count) return inSector.map(toMentorDTO);

  const topUp = await MentorProfile.find({
    vetted: true,
    sector: { $ne: sector },
    _id: { $nin: inSector.map((m) => m._id) },
  })
    .sort(SORTS.rating)
    .limit(count - inSector.length)
    .lean();

  return [...inSector, ...topUp].map(toMentorDTO);
}

/**
 * Active bookings that could clash with anything in `[from, to]`.
 *
 * Widened by a day either side so a session starting just outside the window
 * but overlapping into it is still counted as busy.
 */
export async function busyIntervalsFor(
  mentorId: string,
  from: Date,
  to: Date,
): Promise<BusyInterval[]> {
  const docs = await Booking.find({
    mentor: mentorId,
    active: true,
    startsAt: {
      $gte: new Date(from.getTime() - 86_400_000),
      $lte: new Date(to.getTime() + 86_400_000),
    },
  })
    .select('startsAt endsAt')
    .lean();

  return docs.map((b) => ({ startsAt: new Date(b.startsAt), endsAt: new Date(b.endsAt) }));
}

export interface SlotQuery {
  from?: Date;
  to?: Date;
  now?: Date;
}

/** Bookable slots for a mentor, with existing bookings already removed. */
export async function listAvailableSlots(
  mentorId: string,
  q: SlotQuery = {},
): Promise<SlotDTO[]> {
  if (!isValidObjectId(mentorId)) throw new DataError('INVALID_ID', 'Malformed mentor id.');
  await dbConnect();

  const mentor = await MentorProfile.findById(mentorId).lean();
  if (!mentor) throw new DataError('MENTOR_NOT_FOUND', 'No such mentor.');
  if (mentor.acceptingBookings === false) return [];

  const rules = await Availability.findOne({ mentor: mentorId }).lean();
  if (!rules) return [];

  const now = q.now ?? new Date();
  const from = q.from ?? now;
  const to = q.to ?? new Date(now.getTime() + rules.horizonDays * 86_400_000);

  const busy = await busyIntervalsFor(mentorId, from, to);

  const slots = generateSlots({
    rules,
    timeZone: mentor.timezone,
    now,
    from,
    to,
    busy,
  });

  return slots.map((s) => ({
    startsAt: s.startsAt.toISOString(),
    endsAt: s.endsAt.toISOString(),
  }));
}
