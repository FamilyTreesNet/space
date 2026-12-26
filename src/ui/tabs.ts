/**
 * Tabs to the other pages of the site this one is part of. Off unless the build names a module that draws them,
 * an address on the same server:
 *
 *   VITE_TABS_MODULE=/tree/js/tabs.js npm run build
 *
 * It's loaded while the page runs, not bundled, so the site can change its tabs without a new build here.
 */

const SOURCE: string | undefined = import.meta.env.VITE_TABS_MODULE || undefined;

type Tabs = {refresh(): void};
type TabsModule = {fillTabs(box: HTMLElement, options: {here: string; link: (view: string) => string | null}): Tabs};

export async function installTabs(box: HTMLElement, link: (view: string) => string | null): Promise<Tabs | null> {
  if (!SOURCE) return null;
  try {
    const url = new URL(SOURCE, location.href);
    if (url.origin !== location.origin) return null;
    const module = (await import(/* @vite-ignore */ url.href)) as TabsModule;
    const tabs = module.fillTabs(box, {here: 'space', link});
    box.hidden = false;
    return tabs;
  } catch {
    return null; // not there, or offline: the page works without them
  }
}
