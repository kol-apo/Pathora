import { describe, expect, test } from 'vitest';
import { containsText, splitPage } from '@/lib/db/queries/paging';
import { rankCandidates, sharedInterests } from '@/lib/matching/similarity';

// The axes, in order: Technical, Analytical, Commercial, Creative, People.
describe('why this mentor', () => {
  test('names the two interests that add most to the match, strongest first', () => {
    expect(sharedInterests([0.9, 0.8, 0.1, 0, 0.6], [0.7, 0.9, 0.2, 0.1, 0.6])).toEqual(['Analytical', 'Technical']);
  });

  test('leaves out an interest only one of them has', () => {
    expect(sharedInterests([1, 0.1, 0, 0, 0], [0.8, 1, 0, 0, 0])).toEqual(['Technical']);
  });

  test('compares each person with themselves, so a quieter answer counts the same', () => {
    const mentor = [0.7, 0.9, 0.2, 0.1, 0.6];
    expect(sharedInterests([0.09, 0.08, 0.01, 0, 0.06], mentor)).toEqual(sharedInterests([0.9, 0.8, 0.1, 0, 0.6], mentor));
  });

  test('equal interests keep the order of the axes, so the reason never changes', () => {
    expect(sharedInterests([0.5, 0.5, 0.5, 0.5, 0.5], [1, 1, 1, 1, 1])).toEqual(['Technical', 'Analytical']);
  });

  test('claims nothing when nothing is shared or a vector is unusable', () => {
    expect(sharedInterests([1, 0, 0, 0, 0], [0, 1, 0, 0, 0])).toEqual([]);
    expect(sharedInterests([0, 0, 0, 0, 0], [1, 1, 1, 1, 1])).toEqual([]);
    expect(sharedInterests(undefined, [1, 1, 1, 1, 1])).toEqual([]);
    expect(sharedInterests([1, 1], [1, 1])).toEqual([]);
  });

  test('the ranking itself is unchanged: by similarity, ties by id, three mentors', () => {
    const same = [0.5, 0.5, 0, 0, 0];
    const ranked = rankCandidates([1, 1, 0, 0, 0], [
      { id: 'd', vector: [0, 0, 1, 0, 0] },
      { id: 'c', vector: same },
      { id: 'a', vector: same },
      { id: 'b', vector: same },
    ]);
    expect(ranked.map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('searching', () => {
  test('finds part of a word in any case', () => {
    expect(containsText(' fin ')!.test('Corporate Finance')).toBe(true);
  });

  test('treats special characters as plain text', () => {
    expect(containsText('C++ (dev)')!.test('Senior C++ (Dev)')).toBe(true);
    expect(containsText('.*')!.test('anything')).toBe(false);
  });

  test('an empty search is no search', () => {
    expect(containsText('   ')).toBeNull();
    expect(containsText(undefined)).toBeNull();
  });
});

describe('paging across two groups', () => {
  test('every size of page covers both groups in order, with no gap or repeat', () => {
    for (const [firstTotal, secondTotal] of [[0, 5], [5, 0], [4, 7], [9, 9]]) {
      const first = Array.from({ length: firstTotal }, (_, i) => `first ${i}`);
      const second = Array.from({ length: secondTotal }, (_, i) => `second ${i}`);
      for (let limit = 1; limit <= 12; limit++) {
        const seen: string[] = [];
        for (let skip = 0; skip < firstTotal + secondTotal; skip += limit) {
          const page = splitPage(skip, limit, firstTotal);
          expect(page.first.limit + page.second.limit).toBe(limit);
          seen.push(
            ...first.slice(page.first.skip, page.first.skip + page.first.limit),
            ...second.slice(page.second.skip, page.second.skip + page.second.limit),
          );
        }
        expect(seen).toEqual([...first, ...second]);
      }
    }
  });
});
