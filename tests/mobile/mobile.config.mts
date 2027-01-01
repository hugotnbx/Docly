import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir: '.', testMatch: '*.mobile.ts', timeout: 120_000, workers: 4, fullyParallel: true, expect: { timeout: 10_000 }, reporter: 'list', outputDir: '../.tmp/playwright-mobile' });
