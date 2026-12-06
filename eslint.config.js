import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import globals from 'globals';

/**
 * Flat ESLint configuration.
 *
 * Type-aware rules (not just syntax) are enabled so correctness issues such as
 * floating promises, misused promises in JSX handlers and unnecessary
 * assertions are caught statically rather than in review. React hooks and
 * accessibility rules apply to the client only.
 */
export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'coverage/**',
      'data/**',
      // Generated at runtime by wrangler, Playwright and the e2e server.
      '.wrangler/**',
      '.e2e/**',
      'test-results/**',
      'playwright-report/**',
    ],
  },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, ...tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
      globals: {
        ...globals.browser,
        ...globals.node,
        Bun: 'readonly',
      },
    },
    plugins: {
      'react-hooks': reactHooks,
      'jsx-a11y': jsxA11y,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      ...jsxA11y.flatConfigs.recommended.rules,
      // Numbers interpolated into messages are always intentional here.
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports' }],
      eqeqeq: ['error', 'smart'],
    },
  },
  {
    files: ['tests/**/*.{ts,tsx}'],
    rules: {
      // Test assertions intentionally use non-null assertions for brevity.
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
);
