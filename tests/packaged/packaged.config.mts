import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir: '.', testMatch: '*.pkg.ts', timeout: 1_200_000, workers: 2, fullyParallel: true, expect: { timeout: 300_000 }, reporter: 'list', outputDir: '../.tmp/packaged' });
