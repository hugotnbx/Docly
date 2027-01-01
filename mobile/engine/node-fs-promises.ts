import { promises } from './memfs';
export const { constants, stat, access, mkdir, mkdtemp, readdir, rm, rmdir, readFile, writeFile, copyFile, rename, open } = promises;
