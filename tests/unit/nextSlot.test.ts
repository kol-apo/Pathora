import { expect, test } from 'vitest';
import { generateSlots, nextSlot, type AvailabilityRules, type GenerateSlotsInput } from '@/lib/booking/slots';

const everyDay = (startMinute: number, endMinute: number) =>
  [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, startMinute, endMinute }));

const rules = (fields: Partial<AvailabilityRules> = {}): AvailabilityRules => ({
  weekly: everyDay(540, 1020),
  exceptions: [],
  sessionMinutes: 45,
  bufferMinutes: 15,
  leadTimeHours: 1,
  horizonDays: 30,
  ...fields,
});

const same = (input: GenerateSlotsInput) => expect(nextSlot(input)).toEqual(generateSlots(input)[0] ?? null);

test('is always the first slot of the full list, at any time of day, in any zone, across clock changes', () => {
  // Clocks change in New York on 14 March 2027, in London on 28 March 2027,
  // and at midnight in Cairo on 30 April 2027. They never change in Lagos.
  const zones = ['Africa/Lagos', 'Africa/Cairo', 'Europe/London', 'America/New_York', 'Pacific/Kiritimati'];
  const starts = ['2027-03-12T00:00:00Z', '2027-03-26T00:00:00Z', '2027-04-28T00:00:00Z', '2027-10-28T00:00:00Z'];
  const hours = [everyDay(540, 1020), everyDay(0, 60), everyDay(1380, 1440), everyDay(0, 1440), [{ dayOfWeek: 0, startMinute: 60, endMinute: 240 }]];
  for (const timeZone of zones) {
    for (const start of starts) {
      for (const weekly of hours) {
        for (let h = 0; h < 96; h += 7) {
          const now = new Date(Date.parse(start) + h * 3_600_000);
          same({ rules: rules({ weekly, horizonDays: 10 }), timeZone, now });
        }
      }
    }
  }
});

test('skips days that are full, blocked or too soon', () => {
  const now = new Date('2027-01-04T08:00:00Z');
  const busy = [0, 1, 2].map((d) => ({
    startsAt: new Date(now.getTime() + d * 86_400_000),
    endsAt: new Date(now.getTime() + d * 86_400_000 + 12 * 3_600_000),
  }));
  const input = {
    rules: rules({ exceptions: [{ date: '2027-01-07', blocked: true, windows: [] }] }),
    timeZone: 'UTC',
    now,
    busy,
  };
  expect(nextSlot(input)?.startsAt.toISOString()).toBe('2027-01-08T09:00:00.000Z');
  same(input);
  same({ ...input, rules: rules({ leadTimeHours: 24 * 14 }) });
});

test('is null when there is nothing to book', () => {
  const input = { timeZone: 'UTC', now: new Date('2027-01-04T08:00:00Z') };
  expect(nextSlot({ ...input, rules: rules({ weekly: [] }) })).toBeNull();
  expect(nextSlot({ ...input, rules: rules({ leadTimeHours: 9999 }) })).toBeNull();
});
