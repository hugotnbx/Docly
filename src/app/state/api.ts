import type { DoclyApi } from '../../../shared/contracts';
declare global { interface Window { docly: DoclyApi } }
/** The only bridge to the desktop side. The page itself has no file or network access. */
export const api: DoclyApi = window.docly;
/** The Android app, on phones and tablets. */
export const mobile = api.platform === 'android';
/** The layout for phones and small tablets, upright or sideways. Windows on a computer are never this small. The style sheets use the same numbers. */
export const compact = () => matchMedia('(max-width: 840px), (max-height: 480px)').matches;
export const device = mobile ? 'device' : 'computer';
