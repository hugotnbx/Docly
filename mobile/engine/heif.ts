// LGPL component: it stays a separate file in the app, so it can be replaced.
declare function importScripts(...urls: string[]): void;
declare const libheif: () => unknown;
importScripts('libheif.js');
export = libheif();
