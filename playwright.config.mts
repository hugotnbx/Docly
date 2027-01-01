import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir: 'tests/e2e', testMatch: '*.e2e.ts', timeout: 240_000, workers: 3, expect: { timeout: 40_000 }, fullyParallel: false, reporter: 'list', outputDir: 'tests/.tmp/playwright' });
