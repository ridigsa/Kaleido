import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

export default [
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: globals.node,
    },
    rules: {
      // Express needs four parameters to treat a function as error middleware,
      // so an unused one is named with a leading underscore instead.
      'no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    // The API writes through the structured logger, so every line is JSON
    // with a request id. Scripts and tests print for people and may use console.
    files: ['src/**/*.js'],
    ignores: ['src/**/*.test.js'],
    rules: { 'no-console': 'error' },
  },
  // Last, so formatting is left to Prettier.
  prettier,
];
