import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir: '.', testMatch: '*.mobile.ts', timeout: 300_000, workers: 4, fullyParallel: true, expect: { timeout: 40_000 }, reporter: 'list', outputDir: '../.tmp/playwright-mobile' });
