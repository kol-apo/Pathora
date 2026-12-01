import type { Page } from '@playwright/test';
import { createBooking, createMentor, createStudent, db, expect, signIn, tag, test } from './helpers';

/**
 * The session room up to the call itself. Daily is switched off in these
 * tests, so joining reaches the server and fails: the case where people must
 * be told what happened, and be able to retry. The camera is a stand-in, the
 * same in every browser.
 */

async function setCamera(page: Page, errorName: string | null) {
  await page.addInitScript((name) => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: async () => {
          if (name) throw new DOMException('stand-in', name);
          return { getTracks: () => [] };
        },
      },
    });
  }, errorName);
}

async function booked(info: Parameters<typeof tag>[0], hoursFromNow: number, status: 'pending' | 'confirmed') {
  const t = tag(info);
  const mentor = await createMentor(`Sade Cole ${t.slice(-5)}`, `sade.${t}@example.com`);
  const student = await createStudent('Ada Obi', `ada.video.${t}@example.com`);
  return { student, bookingId: await createBooking(student.id, mentor.id, hoursFromNow, status) };
}

test('before the window, the room says when it opens, and the server refuses to open it', async ({ page }, info) => {
  const { student, bookingId } = await booked(info, 2, 'confirmed');
  await signIn(page, student.email, /\/dashboard/);
  await page.goto(`/session/${bookingId}`);
  await expect(page.getByText(/^Session opens at .*\d\d:\d\d, in /)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Not open yet' })).toBeDisabled();

  const res = await page.request.post(`/api/sessions/${bookingId}/join`);
  expect(res.status()).toBe(409);
  expect((await res.json()).code).toBe('SESSION_NOT_OPEN');
});

test('a blocked camera is explained, and a failed room can be retried', async ({ page }, info) => {
  const { student, bookingId } = await booked(info, 5 / 60, 'confirmed');
  await setCamera(page, 'NotAllowedError');
  await signIn(page, student.email, /\/dashboard/);
  await page.goto(`/session/${bookingId}`);

  await page.getByRole('button', { name: 'Join the call' }).click();
  await expect(page.getByText('Allow camera and microphone', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeEnabled();

  await page.getByRole('button', { name: 'Join without camera and microphone' }).click();
  await expect(page.getByText("Couldn't start the room. Please retry.")).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry' })).toBeEnabled();

  // A join that failed must not be recorded as one.
  expect(await (await db()).collection('videosessions').countDocuments({ booking: bookingId })).toBe(0);
});

test('with a working camera, joining goes straight to the room', async ({ page }, info) => {
  const { student, bookingId } = await booked(info, 5 / 60, 'confirmed');
  await setCamera(page, null);
  await signIn(page, student.email, /\/dashboard/);
  await page.goto(`/session/${bookingId}`);
  const asked = page.waitForRequest((r) => r.url().endsWith(`/api/sessions/${bookingId}/join`));
  await page.getByRole('button', { name: 'Join the call' }).click();
  await asked;
  await expect(page.getByRole('button', { name: 'Retry' })).toBeEnabled();
});

test('the waiting page opens by itself once the mentor confirms', async ({ page }, info) => {
  const { student, bookingId } = await booked(info, 5 / 60, 'pending');
  await signIn(page, student.email, /\/dashboard/);
  await page.goto(`/session/${bookingId}`);
  await expect(page.getByText(/has not confirmed this session yet/)).toBeVisible();
  await (await db()).collection('bookings').updateOne({ _id: bookingId }, { $set: { status: 'confirmed' } });
  await expect(page.getByRole('button', { name: 'Join the call' })).toBeEnabled({ timeout: 45_000 });
});
