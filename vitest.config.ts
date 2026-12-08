import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'core',
          root: 'packages/core',
          include: ['test/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'pipeline',
          root: 'apps/pipeline',
          include: ['test/**/*.test.ts'],
          testTimeout: 30000,
        },
      },
      {
        test: {
          name: 'video',
          root: 'apps/video',
          include: ['test/**/*.test.ts'],
        },
      },
    ],
  },
});
