/**
 * Reads the GEDCOM an address names. Only from the server that serves the page, unless the build allows other sites:
 *
 *   VITE_OTHER_SITES=true npm run build
 *
 * Another site then sees which site asks, but gets no cookies and no page address. It has to allow being read from
 * other pages, or the browser refuses.
 */

import {t} from '../i18n';

export const OTHER_SITES = import.meta.env.VITE_OTHER_SITES === 'true';

export interface Fetched {
  url: URL;
  /** From another site than the page. */
  outside: boolean;
  bytes: ArrayBuffer;
}

export async function fetchGed(ged: string, page: string = location.href, otherSites = OTHER_SITES): Promise<Fetched> {
  const url = new URL(ged, page);
  const outside = url.origin !== new URL(page).origin;
  if (outside && !(otherSites && /^https?:$/.test(url.protocol))) throw new Error(t('app.sameOrigin'));
  if (!outside) return {url, outside, bytes: await read(await fetch(url, {cache: 'no-store'}), url)};
  let res: Response;
  try {
    res = await fetch(url, {credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(30000)});
  } catch {
    throw new Error(t('app.otherSite', {host: url.host}));
  }
  return {url, outside, bytes: await read(res, url)};
}

async function read(res: Response, url: URL): Promise<ArrayBuffer> {
  if (!res.ok) throw new Error(`${url.pathname}: HTTP ${res.status}`);
  return res.arrayBuffer();
}
