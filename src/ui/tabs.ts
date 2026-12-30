/**
 * Tabs to the other pages of the site this one is part of, a dropdown of that site's family files, and its menu. Off unless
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

type Part = {refresh(): void; /** Lights the tab that opens the photos in the menu. */ showPhotos?(on: boolean): void};
/** The menu under the top bar: the site's, or this viewer's own (menu.ts). */
export type SiteMenu = {toggle(section?: string): void; hide(): void; refresh(): void};
/** ged: the file's path on this server, its full address on another site, or null for one opened from disk. person: the xref of who is selected. name: what to call the file. */
export type Shown = {ged: string | null; person: string | null; name: string | null};
export type Picked = {ged: string; person: string | null};
type SiteModule = {
  fillTabs(box: HTMLElement, options: {here: string; open: () => Shown; photos?: () => void}): Part;
  /** Optional: a site may have tabs only. Null when it has no files to offer. */
  fillFiles?(box: HTMLElement, options: {open: () => Shown; load: (picked: Picked) => void; otherSites: boolean}): Promise<Part | null>;
  /** Optional: fills `box` with the site's menu, closed. `choose` gets the xref of someone picked in it. `onChange` says that a section opened, or that the menu closed (null). */
  fillMenu?(box: HTMLElement, options: {open: () => Shown; choose: (person: string) => void; onChange: (section: string | null, hadFocus?: boolean) => void}): Promise<SiteMenu>;
};

let loading: Promise<SiteModule | null> | undefined;
const loadModule = () => (loading ??= findModule());
async function findModule(): Promise<SiteModule | null> {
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
  photos: () => void,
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
    add('tabs', () => site.fillTabs(boxes.tabs, {here: 'space', open, ...(site.fillMenu ? {photos} : {})})),
    add('files', () => site.fillFiles?.(boxes.files, {open, load, otherSites: OTHER_SITES})),
  ]);
}

/** The site's menu in `box`, or null if it has none, or it can't be loaded. */
export async function siteMenu(...options: Parameters<NonNullable<SiteModule['fillMenu']>>): Promise<SiteMenu | null> {
  try {
    return (await (await loadModule())?.fillMenu?.(...options)) ?? null;
  } catch (err) {
    console.warn('The menu of this site could not be loaded:', err);
    return null;
  }
}
