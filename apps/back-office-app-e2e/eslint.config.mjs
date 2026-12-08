import playwright from 'eslint-plugin-playwright';

import baseConfig from '../../eslint.config.mjs';

export default [
  playwright.configs['flat/recommended'],
  ...baseConfig,
  {
    files: ['**/*.ts', '**/*.js'],
    // The specs' un-sessioned test object is `baseTest` from
    // `@entifix/testing-e2e`, not `@playwright/test` — it carries the
    // reused-dev-server guard. The plugin recognises a test block by its import
    // source, so it has to be told, or every `expect` inside one reads as
    // standalone.
    settings: { playwright: { globalAliases: { test: ['base'] } } },
    rules: {
      // The accessibility gate's assertions live in `@r10c/a11y`-style
      // helpers, which the rule cannot see into.
      'playwright/expect-expect': [
        'warn',
        { assertFunctionPatterns: ['^expectAccessible'] },
      ],
      // A live spec skips when the lab holds no record to act on; an
      // unconditional skip is still refused.
      'playwright/no-skipped-test': ['warn', { allowConditional: true }],
    },
  },
  {
    ignores: ['**/out-tsc/**'],
  },
];
