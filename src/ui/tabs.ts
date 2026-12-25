/**
 * The family tree's tabs (Centered, Tree, Time, Photos, Space), when this page is served beside the family
 * tree at /tree/. Its tabs.js draws them. When that file isn't on this site, the browser remembers so, and later
 * visits don't look for it again; add ?tabs to the address to look once more.
 */

const SOURCE = '/tree/js/tabs.js';
const MISSING = 'space.tabsMissing';

type Tabs = {refresh(): void};
type TabsModule = {fillTabs(box: HTMLElement, options: {here: string; link: (view: string) => string | null}): Tabs};

export async function installTabs(box: HTMLElement, link: (view: string) => string | null): Promise<Tabs | null> {
  if (new URLSearchParams(location.search).has('tabs')) localStorage.removeItem(MISSING);
  if (localStorage.getItem(MISSING)) return null;
  try {
    const head = await fetch(SOURCE, {method: 'HEAD', cache: 'no-cache'});
    const type = head.headers.get('content-type') ?? '';
    if (!head.ok || !/javascript/.test(type)) {
      if (head.status === 404 || head.ok) localStorage.setItem(MISSING, String(Date.now()));
      return null;
    }
    const module = (await import(/* @vite-ignore */ SOURCE)) as TabsModule;
    box.hidden = false;
    return module.fillTabs(box, {here: 'space', link});
  } catch {
    return null; // offline or a server error: try again next time
  }
}
