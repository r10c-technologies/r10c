import { defineEntifixTest } from '../../vitest.shared.mjs';

export default defineEntifixTest({
  name: '@r10c/bundle-budget',
  root: import.meta.dirname,
  // `check.ts` is the CLI around `budget.ts`: it reads files and exits. What
  // guards it is CI running it against every storefront build.
  coverageExclude: ['src/check.ts'],
});
