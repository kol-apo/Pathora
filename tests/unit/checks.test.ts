import { describe, expect, test } from 'vitest';
import { runChecks, type CheckResult } from '../../scripts/verify';

/**
 * Every check in scripts/verify.ts, each reported as its own Vitest test.
 * The same code runs here and in `npm run verify`, so the two always agree.
 */
const results = await runChecks();

const groups = new Map<string, CheckResult[]>();
for (const r of results) groups.set(r.group, [...(groups.get(r.group) ?? []), r]);

test('every check was collected', () => {
  expect(results.length).toBeGreaterThanOrEqual(344);
});

for (const [group, checks] of groups) {
  describe(group, () => {
    for (const check of checks) {
      test(check.label, () => {
        expect(check.passed, check.detail ?? check.label).toBe(true);
      });
    }
  });
}
