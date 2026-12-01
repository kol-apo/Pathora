import { NextResponse } from 'next/server';
import { z } from 'zod';
import { auth } from '@/auth';
import { listOpportunityPage, MAX_OPPORTUNITY_PAGE } from '@/lib/db/queries/opportunities';
import { OPPORTUNITY_TYPES } from '@/lib/opportunities/sources';
import { SECTORS } from '@/lib/types';

export const dynamic = 'force-dynamic';

const QuerySchema = z.object({
  type: z.enum(OPPORTUNITY_TYPES).optional(),
  /** Also includes listings open to every sector. */
  sector: z.enum(SECTORS as [string, ...string[]]).optional(),
  q: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_OPPORTUNITY_PAGE).optional(),
  skip: z.coerce.number().int().min(0).max(10_000).optional(),
});

/** GET /api/opportunities — one page of open listings, filtered and searched by the database. */
export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });

  const parsed = QuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid query.' }, { status: 400 });

  try {
    const { q, sector, ...rest } = parsed.data;
    return NextResponse.json(await listOpportunityPage({ ...rest, query: q, sector: sector as never }));
  } catch (err) {
    console.error('[opportunities] list failed:', err);
    return NextResponse.json({ error: 'Could not load opportunities.' }, { status: 500 });
  }
}
