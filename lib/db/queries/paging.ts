/** Small pure helpers for searching and paging lists in the database. */

/**
 * A pattern matching the words anywhere, in any case, as the person typed
 * them. Special characters are escaped, so a search can never act as a
 * pattern of its own. Null when there is nothing to search for.
 */
export function containsText(text: string | undefined): RegExp | null {
  const trimmed = text?.trim();
  return trimmed ? new RegExp(trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null;
}

export interface PagePart {
  skip: number;
  limit: number;
}

/**
 * Some lists are two ordered groups shown one after the other: partner
 * mentors then the rest, dated opportunities then undated. This splits one
 * page between them, given the size of the first group. A limit of 0 means
 * nothing is needed from that group (MongoDB would read 0 as "no limit", so
 * callers must skip that query).
 */
export function splitPage(skip: number, limit: number, firstTotal: number): { first: PagePart; second: PagePart } {
  const fromFirst = Math.min(limit, Math.max(0, firstTotal - skip));
  return {
    first: { skip, limit: fromFirst },
    second: { skip: Math.max(0, skip - firstTotal), limit: limit - fromFirst },
  };
}
