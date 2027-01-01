/** Stands in for the log file of the desktop version: Android keeps the system log. */
export const log = (level: string, message: string, detail?: unknown): void => window.DoclyNative.log(`${level} ${message} ${detail instanceof Error ? detail.stack : detail === undefined ? '' : JSON.stringify(detail)}`);
