import { defineConfig } from '@playwright/test';
// One device, so one test at a time. Needs a running emulator and dist/android/debug.apk.
export default defineConfig({ testDir: '.', testMatch: '*.android.ts', timeout: 300_000, workers: 1, expect: { timeout: 40_000 }, reporter: 'list', outputDir: '../.tmp/playwright-android' });
