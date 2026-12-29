import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      reporter: ['text', 'html'],
      // Business logic must stay above 90%; main.ts is exercised by the process-crash test,
      // which runs in a child process and is therefore reported here as uncovered.
      thresholds: { statements: 90, branches: 90, functions: 90, lines: 90 },
    },
  },
});
