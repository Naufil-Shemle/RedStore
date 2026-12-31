import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['**/node_modules/**', '**/dist/**', 'legacy/**', '**/playwright-report/**', '**/test-results/**'] },
  js.configs.recommended,
  { files: ['**/*.{js,jsx}'], languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } }, globals: globals.node },
    rules: { 'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^(React|[A-Z])' }] } },
  { files: ['frontend/**/*.{js,jsx}'], languageOptions: { globals: globals.browser } }
];
