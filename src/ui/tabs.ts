/**
 * Tabs to the other pages of the site this one is part of, and a dropdown of that site's family files. Off unless
 * the build names a module that draws them, an address on the same server:
 *
 *   VITE_TABS_MODULE=/tree/js/tabs.js npm run build
 *
 * It's loaded while the page runs, not bundled, so the site can change its tabs without a new build here.
 * With VITE_OTHER_SITES (see gedcom/fetch.ts) the module is also told that files from other sites can be opened here.
 * The module knows the site's addresses. It asks `open` what is on screen, and gives `load` the file picked.
 */

import {OTHER_SITES} from '../gedcom/fetch';

const SOURCE: string | undefined = import.meta.env.VITE_TABS_MODULE || undefined;

type Part = {refresh(): void};
/** ged: the file's path on this server, its full address on another site, or null for one opened from disk. person: the xref of who is selected. name: what to call the file. */
export type Shown = {ged: string | null; person: string | null; name: string | null};
export type Picked = {ged: string; person: string | null};
type SiteModule = {
  fillTabs(box: HTMLElement, options: {here: string; open: () => Shown}): Part;
  /** Optional: a site may have tabs only. Null when it has no files to offer. */
  fillFiles?(box: HTMLElement, options: {open: () => Shown; load: (picked: Picked) => void; otherSites: boolean}): Promise<Part | null>;
};

async function loadModule(): Promise<SiteModule | null> {
  if (!SOURCE) return null;
  try {
    const url = new URL(SOURCE, location.href);
    if (url.origin !== location.origin) return null;
    return (await import(/* @vite-ignore */ url.href)) as SiteModule;
  } catch {
    return null; // not there, or offline: the page works without it
  }
}

/** Fills the empty boxes with what the site has. Each part comes through `made` when it is ready. */
export async function installSite(
  boxes: {tabs: HTMLElement; files: HTMLElement},
  open: () => Shown,
  load: (picked: Picked) => void,
  made: (part: Part, name: 'tabs' | 'files') => void,
): Promise<void> {
  const site = await loadModule();
  if (!site) return;
  const add = async (name: 'tabs' | 'files', fill: () => Part | null | undefined | Promise<Part | null>) => {
    try {
      const part = await fill();
      if (!part) return;
      boxes[name].hidden = false;
      made(part, name);
    } catch {
      // One part failing leaves the other, and the page, as they are.
    }
  };
  await Promise.all([
    add('tabs', () => site.fillTabs(boxes.tabs, {here: 'space', open})),
    add('files', () => site.fillFiles?.(boxes.files, {open, load, otherSites: OTHER_SITES})),
  ]);
}
