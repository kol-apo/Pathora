import { ObjectId } from 'mongodb';
import { createStudent, db, expect, signIn, tag, test } from './helpers';

/**
 * Career discovery: Pathy's six questions, the reviewing screen, the result,
 * and the bridge to three mentors. Uses the offline matcher, not a live model.
 */
test('six answers lead to a result and three matched mentors', async ({ page }, info) => {
  const s = await createStudent('Ngozi Eze', `ngozi.${tag(info)}@example.com`);
  await signIn(page, s.email, /\/dashboard/);

  await page.getByRole('link', { name: 'Speak with Pathy' }).first().click();
  await page.waitForURL(/\/discover/);
  const reply = (text: string) => page.getByRole('button', { name: text, exact: true }).click();
  await reply('I know what I want but need guidance on how to get there');
  await page.getByRole('checkbox', { name: /Technology, systems/ }).click();
  await page.getByRole('checkbox', { name: /Building and creating/ }).click();
  await reply('Continue');
  await reply('I like building things people actually use');
  await reply("Figuring out why something isn't working");
  await reply('Creating things that exist in the world');
  await page.getByLabel('What you are studying').fill('Computer Science');
  await page.getByRole('button', { name: 'Send' }).click();

  // The reviewing screen always shows before the result.
  await expect(page.getByText('Pathy is reviewing your answers')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Speak with Pathy' })).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole('log', { name: 'Conversation with Pathy' })).toBeVisible();

  // The bridge: exactly three mentors, each with a reason, a time and one-tap booking.
  await page.goto('/dashboard');
  const matches = page.locator('#matches');
  const bookButtons = matches.getByRole('button', { name: /^Book this slot/ });
  await expect(bookButtons).toHaveCount(3);
  await expect(matches.getByText('Why this mentor')).toHaveCount(3);
  await expect(matches.getByText('Next available slot')).toHaveCount(3);

  // The time goes while the student is deciding: nothing is booked, and the next is offered.
  const d = await db();
  const result = await d.collection('discoveryresults').findOne({ student: s.id });
  const top = await d.collection('bridgerecommendations').findOne({ discoveryResult: result!._id, rank: 1 });
  const { slots } = await (await page.request.get(`/api/mentors/${top!.mentor}/slots`)).json();
  const start = new Date(slots[0].startsAt);
  const taken = await d.collection('bookings').insertOne({
    student: new ObjectId(),
    mentor: top!.mentor,
    topic: 'Got there first',
    startsAt: start,
    endsAt: new Date(start.getTime() + 45 * 60_000),
    status: 'pending',
    active: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await bookButtons.first().click();
  await expect(matches.getByText(/That time has just gone/)).toBeVisible();
  expect(await d.collection('bookings').countDocuments({ student: s.id })).toBe(0);

  // One tap books the new time through the bridge, without counting as a profile view.
  await bookButtons.first().click();
  await expect(matches.getByText('Session requested')).toBeVisible();
  const made = await d.collection('bookings').find({ student: s.id }).toArray();
  expect(made).toHaveLength(1);
  expect(made[0].viaBridge).toBe(true);
  const after = await d.collection('bridgerecommendations').findOne({ _id: top!._id });
  expect(after!.bookedAt).toBeTruthy();
  expect(after!.viewedAt).toBeUndefined();

  // Coming back, the card shows the session instead of offering another.
  await page.goto(`/discover/results/${result!._id}`);
  await expect(page.getByText('You have a session together')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Book this slot/ })).toHaveCount(2);

  // Leave the sample mentor free for the next browser.
  await d.collection('bookings').deleteMany({ _id: { $in: [taken.insertedId, made[0]._id] } });
});
