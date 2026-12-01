import { createStudent, db, expect, signIn, tag, test } from './helpers';

/** Mentors and Opportunities: the database searches, filters and pages; the screens work as before. */

test('mentors: part-word search, sector, show more and no matches', async ({ page }, info) => {
  const s = await createStudent('Zuri Ndlovu', `zuri.${tag(info)}@example.com`);
  await signIn(page, s.email, /\/dashboard/);
  await page.goto('/explore');
  const cards = page.locator('article');
  const search = page.getByLabel('Search mentors');

  // The first page only, then more are added to it.
  await expect(cards).toHaveCount(6);
  const first = await cards.first().getByRole('heading').textContent();
  await page.getByRole('button', { name: /^Show \d+ more mentors?$/ }).click();
  await expect.poll(() => cards.count()).toBeGreaterThanOrEqual(12);
  await expect(cards.first().getByRole('heading')).toHaveText(first!);

  // Part of a name finds the mentor, and the search reaches the server.
  const asked = page.waitForRequest((r) => r.url().includes('/api/mentors') && r.url().includes('q=wanj'));
  await search.fill('wanj');
  await asked;
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Wanjiru Kamau');
  await expect(page.getByText('1 mentor', { exact: true })).toBeVisible();

  // A sector she is not in: nothing, with a way back.
  await page.getByRole('group', { name: 'Filter by sector' }).getByRole('button', { name: 'Creative' }).click();
  await expect(page.getByText('No mentors match that')).toBeVisible();
  await page.getByRole('button', { name: 'Browse all mentors' }).click();
  await expect(cards).toHaveCount(6);
});

test('opportunities: filters, search and show more', async ({ page }, info) => {
  const t = tag(info);
  const d = await db();
  await d.collection('opportunities').insertMany(
    Array.from({ length: 25 }, (_, i) => ({
      title: `${t} listing ${String(i).padStart(2, '0')}`,
      organisation: '',
      type: i < 3 ? 'Grant' : 'Job',
      sector: null,
      description: i === 24 ? 'Only this one mentions beekeeping' : '',
      url: `https://example.org/${t}/${i}`,
      deadline: new Date(Date.now() + (i + 1) * 86_400_000),
      source: 'pathora',
      published: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    })),
  );
  try {
    const s = await createStudent('Kwesi Boateng', `kwesi.${t}@example.com`);
    await signIn(page, s.email, /\/dashboard/);
    await page.goto('/opportunities');
    const listed = page.getByText(new RegExp(`${t} listing`));
    const search = page.getByLabel('Search opportunities');

    await expect(listed).toHaveCount(20);
    await page.getByRole('button', { name: 'Show more' }).click();
    await expect(listed).toHaveCount(25);
    await expect(listed.first()).toHaveText(new RegExp('listing 00'));

    await page.getByRole('group', { name: 'Filter by type' }).getByRole('button', { name: 'Grant' }).click();
    await expect(listed).toHaveCount(3);
    await page.getByRole('group', { name: 'Filter by type' }).getByRole('button', { name: 'All' }).click();
    await expect(listed).toHaveCount(20);

    await search.fill('beekeep');
    await expect(listed).toHaveCount(1);
    await search.fill('nothing like this');
    await expect(page.getByText('Nothing matches those filters.')).toBeVisible();
  } finally {
    await d.collection('opportunities').deleteMany({ url: { $regex: `/${t}/` } });
  }
});

test('opportunities are only listed for people who are signed in', async ({ request }) => {
  expect((await request.get('/api/opportunities')).status()).toBe(401);
});
