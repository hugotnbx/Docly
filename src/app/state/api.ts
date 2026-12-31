import type { DoclyApi } from '../../../shared/contracts';
declare global { interface Window { docly: DoclyApi } }
/** The only bridge to the desktop side. The page itself has no file or network access. */
export const api: DoclyApi = window.docly;
