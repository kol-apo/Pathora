import { isValidObjectId } from 'mongoose';
import dbConnect from '../connect';
import { Opportunity } from '../models';
import {
  classifySector,
  classifyType,
  extractDeadline,
  parseRss,
  shorten,
  stripLeadingDeadline,
} from '@/lib/opportunities/feeds';
import {
  FEED_SOURCES,
  MANUAL_SOURCES,
  OPPORTUNITY_SOURCES,
  OPPORTUNITY_TYPES,
  SOURCES,
  type OpportunitySource,
  type OpportunityType,
} from '@/lib/opportunities/sources';
import { SECTORS, type Sector } from '@/lib/types';
import { DataError } from './errors';
import { containsText, splitPage } from './paging';
import { toOpportunityDTO, type OpportunityDTO } from './dto';

/**
 * Opportunities: read from publishers' feeds, added by admins, listed for students.
 */

export interface RefreshReport {
  source: OpportunitySource;
  read: number;
  saved: number;
  skippedClosed: number;
  error?: string;
}

/** Who Pathora says it is when reading a feed, so publishers can see where requests come from. */
const USER_AGENT = 'PathoraBot/1.0 (career platform for African students; reads public RSS feeds)';

/**
 * Read every feed and store what is new. Listings already stored are updated
 * in place (matched by their link), so running this often never duplicates
 * anything. Listings whose deadline has passed are not stored. One feed
 * failing does not stop the others.
 *
 * Also removes listings with no real link: the sample data from before feeds
 * existed, which used "#" as a placeholder.
 */
export async function refreshOpportunities(
  options: { fetchImpl?: typeof fetch; now?: Date; timeoutMs?: number } = {},
): Promise<RefreshReport[]> {
  const { fetchImpl = fetch, now = new Date(), timeoutMs = 20_000 } = options;
  await dbConnect();
  await Opportunity.deleteMany({ url: { $not: /^https?:\/\// } });
  await Opportunity.syncIndexes();

  const reports: RefreshReport[] = [];
  for (const source of FEED_SOURCES) {
    const report: RefreshReport = { source, read: 0, saved: 0, skippedClosed: 0 };
    reports.push(report);
    try {
      const res = await fetchImpl(SOURCES[source].feed!, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/rss+xml, application/xml;q=0.9' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const items = parseRss(await res.text());
      report.read = items.length;

      for (const item of items) {
        const deadline = extractDeadline(item.summary);
        if (deadline && deadline < now) {
          report.skippedClosed++;
          continue;
        }
        await Opportunity.updateOne(
          { url: item.url },
          {
            $set: {
              title: shorten(item.title, 290),
              type: classifyType(item.title, item.categories),
              sector: classifySector(`${item.title} ${item.summary}`),
              description: shorten(stripLeadingDeadline(item.summary), 600),
              deadline,
              source,
              publishedAt: item.publishedAt ?? undefined,
            },
            // A listing an admin has hidden stays hidden on later refreshes.
            $setOnInsert: { url: item.url, organisation: '', published: true },
          },
          { upsert: true, runValidators: true },
        );
        report.saved++;
      }
    } catch (err) {
      report.error = (err as Error).message.slice(0, 200);
    }
  }
  return reports;
}

export interface OpportunityFilter {
  type?: OpportunityType;
  sector?: Sector;
  limit?: number;
  now?: Date;
}

export interface OpportunityPageFilter extends OpportunityFilter {
  /** Words to find in the title, the summary or the source's name. */
  query?: string;
  skip?: number;
}

/** The most listings the API gives in one request. */
export const MAX_OPPORTUNITY_PAGE = 50;

/**
 * Open listings for students: deadline not passed (or none stated), closing
 * soonest first, then the newest. With a sector, listings open to any sector
 * are included too.
 */
export async function listOpportunities(filter: OpportunityFilter = {}): Promise<OpportunityDTO[]> {
  return (await listOpportunityPage({ limit: 200, ...filter })).opportunities;
}

/**
 * One page of that list, filtered, searched, ordered and counted by the
 * database. It is two groups, one after the other: listings with a deadline,
 * soonest first, then those without, newest first.
 */
export async function listOpportunityPage(
  filter: OpportunityPageFilter = {},
): Promise<{ opportunities: OpportunityDTO[]; total: number }> {
  const { type, sector, query, now = new Date() } = filter;
  const limit = Math.max(1, filter.limit ?? 20);
  const skip = Math.max(0, filter.skip ?? 0);
  await dbConnect();

  const match: Record<string, unknown> = { published: true };
  if (type) match.type = type;
  if (sector) match.sector = { $in: [sector, null] };
  const contains = containsText(query);
  if (contains) {
    // Listings hold a source's code, so find which names match first.
    const sources = OPPORTUNITY_SOURCES.filter((s) => contains.test(SOURCES[s].name));
    match.$or = [{ title: contains }, { description: contains }, { source: { $in: sources } }];
  }
  const dated = { ...match, deadline: { $gte: now } };
  const undated = { ...match, deadline: null };

  const [datedTotal, undatedTotal] = await Promise.all([
    Opportunity.countDocuments(dated),
    Opportunity.countDocuments(undated),
  ]);
  const page = splitPage(skip, limit, datedTotal);
  const [first, second] = await Promise.all([
    page.first.limit === 0
      ? []
      : Opportunity.find(dated)
          .sort({ deadline: 1, _id: 1 })
          .skip(page.first.skip)
          .limit(page.first.limit)
          .lean(),
    page.second.limit === 0
      ? []
      : Opportunity.aggregate([
          { $match: undated },
          { $addFields: { postedAt: { $ifNull: ['$publishedAt', '$createdAt'] } } },
          { $sort: { postedAt: -1, _id: 1 } },
          { $skip: page.second.skip },
          { $limit: page.second.limit },
        ]),
  ]);
  return { opportunities: [...first, ...second].map(toOpportunityDTO), total: datedTotal + undatedTotal };
}

/** The types that have open listings, most common first, for the filter buttons. */
export async function openOpportunityTypes(now = new Date()): Promise<OpportunityType[]> {
  await dbConnect();
  const counts = await Opportunity.aggregate<{ _id: OpportunityType }>([
    { $match: { published: true, $or: [{ deadline: null }, { deadline: { $gte: now } }] } },
    { $group: { _id: '$type', count: { $sum: 1 } } },
    { $sort: { count: -1, _id: 1 } },
  ]);
  return counts.map((c) => c._id);
}

export interface NewOpportunity {
  title: string;
  organisation?: string;
  type: OpportunityType;
  sector: Sector | null;
  description?: string;
  url: string;
  deadline: Date | null;
  source: OpportunitySource;
}

/** An admin adds a listing by hand, e.g. from ALU SPD. */
export async function addOpportunity(input: NewOpportunity): Promise<OpportunityDTO> {
  if (!MANUAL_SOURCES.includes(input.source)) {
    throw new DataError('INVALID_OPPORTUNITY', 'Listings from that source are read from its feed.');
  }
  if (!OPPORTUNITY_TYPES.includes(input.type) || (input.sector && !SECTORS.includes(input.sector))) {
    throw new DataError('INVALID_OPPORTUNITY', 'Unknown type or sector.');
  }
  if (!/^https?:\/\/\S+$/.test(input.url)) {
    throw new DataError('INVALID_OPPORTUNITY', 'The link must start with http:// or https://.');
  }
  await dbConnect();
  if (await Opportunity.exists({ url: input.url })) {
    throw new DataError('INVALID_OPPORTUNITY', 'That link is already listed.');
  }
  const doc = await Opportunity.create({ ...input, published: true, publishedAt: new Date() });
  return toOpportunityDTO(doc.toObject());
}

/**
 * An admin takes a listing down. Hidden rather than deleted, so a feed
 * listing does not reappear the next time the feeds are read.
 */
export async function hideOpportunity(id: string): Promise<void> {
  if (!isValidObjectId(id)) throw new DataError('INVALID_ID', 'Malformed id.');
  await dbConnect();
  const res = await Opportunity.updateOne({ _id: id }, { $set: { published: false } });
  if (res.matchedCount === 0) throw new DataError('INVALID_ID', 'No such opportunity.');
}

/** When the feeds were last read, from the newest stored feed listing. */
export async function lastFeedUpdate(): Promise<string | null> {
  await dbConnect();
  const newest = await Opportunity.findOne({ source: { $in: FEED_SOURCES } })
    .sort({ updatedAt: -1 })
    .select('updatedAt')
    .lean();
  return newest ? new Date(newest.updatedAt).toISOString() : null;
}
