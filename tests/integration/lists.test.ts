import type mongoose from 'mongoose';
import { describe, expect, test } from 'vitest';
import { MentorProfile, Opportunity } from '@/lib/db/models';
import { listMentors } from '@/lib/db/queries/mentors';
import { listOpportunities, listOpportunityPage, openOpportunityTypes } from '@/lib/db/queries/opportunities';
import { mentor, setUpDatabase, user } from './database';

setUpDatabase();

const names = (list: { displayName: string }[]) => list.map((m) => m.displayName);

describe('mentors', () => {
  async function fill() {
    const admin = await user('boss@school.edu', 'admin');
    const add = (name: string, fields: object) =>
      mentor(`${name.toLowerCase()}@work.org`, admin._id, { displayName: name, ...fields });
    await add('Ann', { sector: 'Finance', experience: 3, ratingAvg: 5, ratingCount: 1 });
    await add('Ben', { sector: 'Technology', experience: 9, role: 'Corporate Financier', sessionCount: 7 });
    await add('Cat', { sector: 'Finance', experience: 9, company: 'C++ (Lagos)' });
    await add('Dan', { sector: 'Creative', experience: 1, source: 'jointhub', acceptingBookings: false });
    await add('Eve', { sector: 'Finance', experience: 2, source: 'jointhub', tags: ['FinTech'] });
    await add('Hidden', { status: 'suspended', experience: 30 });
    // Saved before the source field existed: not a partner.
    await MentorProfile.collection.updateOne({ displayName: 'Ben' }, { $unset: { source: '' } });
  }

  test('only approved mentors are listed, and the total counts every page', async () => {
    await fill();
    const { mentors, total } = await listMentors({ limit: 2 });
    expect(mentors).toHaveLength(2);
    expect(total).toBe(5);
  });

  test('a sector, a part-word search and both together', async () => {
    await fill();
    const find = async (o: object) => names((await listMentors(o)).mentors).sort();
    expect(await find({ sector: 'Finance' })).toEqual(['Ann', 'Cat', 'Eve']);
    expect(await find({ query: 'fin' })).toEqual(['Ben', 'Eve']);
    expect(await find({ sector: 'Finance', query: 'FIN' })).toEqual(['Eve']);
    expect(await find({ query: 'C++ (' })).toEqual(['Cat']);
    expect(await find({ query: '.*' })).toEqual([]);
  });

  test('partners come first, and one-at-a-time pages give the same order with nobody missed', async () => {
    await fill();
    for (const sort of ['experience', 'rating', 'booked'] as const) {
      const all = names((await listMentors({ sort, partnersFirst: true })).mentors);
      expect(all.slice(0, 2).sort()).toEqual(['Dan', 'Eve']);
      const paged: string[] = [];
      for (let skip = 0; skip < 5; skip++) {
        const page = await listMentors({ sort, partnersFirst: true, skip, limit: 1 });
        expect(page.total).toBe(5);
        paged.push(...names(page.mentors));
      }
      expect(paged).toEqual(all);
      expect(new Set(paged).size).toBe(5);
    }
  });

  test('each sort is used, and other lists are not reordered for partners', async () => {
    await fill();
    const top = async (sort: 'rating' | 'booked') => names((await listMentors({ sort })).mentors)[0];
    expect(await top('rating')).toBe('Ann');
    expect(await top('booked')).toBe('Ben');
    expect(names((await listMentors({})).mentors).slice(0, 2).sort()).toEqual(['Ben', 'Cat']);
  });

  test('a mentor sees their next open time, and no list reveals an interest vector', async () => {
    await fill();
    const { mentors } = await listMentors({ sector: 'Finance' });
    expect(mentors[0].nextSlotAt).toBeTruthy();
    expect(JSON.stringify(mentors)).not.toContain('profileVector');
  });
});

describe('opportunities', () => {
  const now = new Date('2026-06-01T00:00:00Z');
  const day = (n: number) => new Date(now.getTime() + n * 86_400_000);

  async function fill() {
    const add = (title: string, fields: object) =>
      Opportunity.create({ title, url: `https://x.org/${title}`, type: 'Job', sector: null, source: 'pathora', ...fields });
    await add('late', { deadline: day(20), sector: 'Finance' });
    await add('soon', { deadline: day(2), type: 'Grant', description: 'For FinTech founders' });
    await add('closed', { deadline: day(-1) });
    await add('older', { publishedAt: day(-9), sector: 'Technology' });
    await add('newer', { publishedAt: day(-1), source: 'alu-spd' });
    await add('hidden', { deadline: day(5), published: false });
    // Never given a publishing date, so when it was saved is used instead.
    const undated = await add('middle', {});
    await Opportunity.collection.updateOne({ _id: undated._id }, { $set: { createdAt: day(-5) } });
  }
  const ORDER = ['soon', 'late', 'newer', 'middle', 'older'];
  const titles = (list: { title: string }[]) => list.map((o) => o.title);

  test('open listings only: soonest deadline first, then the newest without one', async () => {
    await fill();
    const { opportunities, total } = await listOpportunityPage({ now });
    expect(titles(opportunities)).toEqual(ORDER);
    expect(total).toBe(5);
    expect(titles(await listOpportunities({ now, limit: 3 }))).toEqual(ORDER.slice(0, 3));
  });

  test('every page size gives the same order with nothing missed', async () => {
    await fill();
    for (let limit = 1; limit <= 6; limit++) {
      const seen: string[] = [];
      for (let skip = 0; skip < 5; skip += limit) {
        seen.push(...titles((await listOpportunityPage({ now, skip, limit })).opportunities));
      }
      expect(seen).toEqual(ORDER);
    }
    expect(await listOpportunityPage({ now, skip: 50 })).toEqual({ opportunities: [], total: 5 });
  });

  test('type, sector (with those open to all), words and a source name', async () => {
    await fill();
    const find = async (o: object) => titles((await listOpportunityPage({ now, ...o })).opportunities);
    expect(await find({ type: 'Grant' })).toEqual(['soon']);
    expect(await find({ sector: 'Finance' })).toEqual(['soon', 'late', 'newer', 'middle']);
    expect(await find({ query: 'fintech' })).toEqual(['soon']);
    expect(await find({ query: 'alu spd' })).toEqual(['newer']);
    expect(await find({ query: '(' })).toEqual([]);
  });

  test('the type buttons show only types with open listings, most common first', async () => {
    await fill();
    expect(await openOpportunityTypes(now)).toEqual(['Job', 'Grant']);
  });
});

describe('indexes', () => {
  interface Stage {
    stage: string;
    inputStage?: Stage;
    inputStages?: Stage[];
  }
  const stages = (s: Stage): string[] => [
    s.stage,
    ...(s.inputStage ? stages(s.inputStage) : []),
    ...(s.inputStages ?? []).flatMap(stages),
  ];
  const plan = async (model: mongoose.Model<never>, filter: object, sort: Record<string, 1 | -1>) => {
    const explained = await model.collection.find(filter).sort(sort).explain('queryPlanner');
    return stages(explained.queryPlanner.winningPlan);
  };

  const orders: Record<string, 1 | -1>[] = [
    { experience: -1, _id: 1 },
    { ratingAvg: -1, ratingCount: -1, _id: 1 },
    { sessionCount: -1, _id: 1 },
  ];

  test('each mentor order uses an index, with no scan of everyone and no sorting in memory', async () => {
    for (const filter of [{ vetted: true }, { vetted: true, sector: 'Finance' }]) {
      for (const sort of orders) {
        const used = await plan(MentorProfile as never, filter, sort);
        expect(used).toContain('IXSCAN');
        expect(used).not.toContain('COLLSCAN');
        expect(used).not.toContain('SORT');
      }
    }
  });

  test('so do opportunities with a deadline, with and without a type', async () => {
    for (const extra of [{}, { type: 'Job' }]) {
      const filter = { published: true, ...extra, deadline: { $gte: new Date() } };
      const used = await plan(Opportunity as never, filter, { deadline: 1, _id: 1 });
      expect(used).toContain('IXSCAN');
      expect(used).not.toContain('SORT');
    }
  });
});
