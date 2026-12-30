/**
 * The menu that opens under the top bar when the page's name is clicked, and moves everything below it down: a row of
 * section titles with the open section's panel under them, across the whole page.
 *
 * A surrounding site's module (tabs.ts) may bring its own, with that site's pages and photos. Without one, or if it
 * can't be loaded, there is a small menu of this viewer's own: what it is, the file on screen, its photos and the controls.
 */

import {t, type Key} from '../i18n';
import type {Media, Tree} from '../model';
import {yearText} from '../gedcom/date';
import type {SiteMenu} from './tabs';

export type Section = 'about' | 'file' | 'photos' | 'controls';
const SECTIONS: Section[] = ['about', 'file', 'photos', 'controls'];
const HOME = 'github.com/micro23xd/gedcom-3d';

/** What the menu says about the tree on screen. */
export type Facts = {name: string; persons: number; families: number; first: number | null; last: number | null; photos: Media[]};

export function factsOf(name: string, tree: Tree): Facts {
  const years = [...tree.persons.values()]
    .map((p) => p.events.find((e) => e.tag === 'BIRT')?.date?.year)
    .filter((y): y is number => y !== undefined);
  return {
    name,
    persons: tree.persons.size,
    families: tree.families.size,
    first: years.length ? years.reduce((a, b) => Math.min(a, b)) : null,
    last: years.length ? years.reduce((a, b) => Math.max(a, b)) : null,
    photos: [...tree.media.values()].filter((m) => m.url && /\.(jpe?g|png|webp|gif)$/i.test(m.url)),
  };
}

type OnChange = (section: string | null, hadFocus?: boolean) => void;

/** This viewer's own menu, for when no site brings one. */
export function ownMenu(box: HTMLElement, facts: () => Facts | null, onChange: OnChange): SiteMenu {
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') =>
    Object.assign(document.createElement(tag), {className, textContent: text});
  const titles = make('div', 'titles');
  titles.setAttribute('role', 'tablist');
  const shut = make('button', 'close', '×');
  shut.type = 'button';
  shut.title = t('panel.close');
  shut.addEventListener('click', () => hide());
  const row = make('div', 'row');
  row.append(titles, shut);
  const panel = make('div', 'text');
  panel.id = 'menu-text';
  panel.setAttribute('role', 'tabpanel');
  const inside = make('div', 'own-menu');
  inside.hidden = true;
  inside.append(row, panel);
  box.replaceChildren(inside);

  let section: Section | null = null;
  const tabs = SECTIONS.map((name) => {
    const tab = make('button', '', t(`menu.${name}` as Key));
    tab.type = 'button';
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', panel.id);
    tab.addEventListener('click', () => (section === name ? hide() : show(name))); // the open one closes the menu
    return tab;
  });
  titles.append(...tabs);
  // Keys pressed here aren't for travelling through time, except "/", which goes to the search field.
  inside.addEventListener('keydown', (e) => {
    const step = {ArrowRight: 1, ArrowLeft: -1}[e.key];
    if (e.key === 'Escape') hide();
    else if (step && section && titles.contains(e.target as Node)) {
      const next = (SECTIONS.indexOf(section) + step + SECTIONS.length) % SECTIONS.length;
      show(SECTIONS[next]);
      tabs[next].focus();
      e.preventDefault();
    }
    if (e.key !== '/') e.stopPropagation();
  });

  function fill(name: Section) {
    const now = facts();
    const parts: HTMLElement[] = [];
    if (name === 'about') {
      parts.push(make('p', '', t('menu.aboutText')), make('p', '', t('menu.privacy')));
      const link = make('a', '', HOME);
      link.href = `https://${HOME}`;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      parts.push(link);
    } else if (name === 'controls') {
      for (const key of ['help.mouse', 'help.time', 'help.click', 'help.keys', 'help.open'] as Key[]) {
        const line = make('p');
        line.innerHTML = t(key);
        parts.push(line);
      }
    } else if (!now) parts.push(make('p', '', t('menu.noFile')));
    else if (name === 'file') {
      parts.push(make('h2', '', now.name), make('p', '', t('menu.counts', {persons: now.persons.toLocaleString(), families: now.families.toLocaleString()})));
      if (now.first !== null && now.last !== null) parts.push(make('p', '', t('menu.born', {first: yearText(now.first), last: yearText(now.last)})));
    } else if (!now.photos.length) parts.push(make('p', '', t('menu.noPhotos')));
    else {
      const wall = make('div', 'wall');
      for (const photo of now.photos) {
        const link = make('a');
        link.href = photo.url as string;
        link.target = '_blank';
        link.rel = 'noopener';
        link.title = photo.title ?? '';
        link.append(Object.assign(make('img'), {src: photo.url, alt: photo.title ?? '', loading: 'lazy'}));
        wall.append(link);
      }
      parts.push(wall);
    }
    panel.replaceChildren(...parts);
  }

  function show(name: Section) {
    section = name;
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(SECTIONS[i] === name));
      tab.tabIndex = SECTIONS[i] === name ? 0 : -1;
    });
    fill(name);
    panel.scrollTop = 0;
    inside.hidden = false;
    onChange(name);
  }
  function hide() {
    if (!section) return;
    const had = inside.contains(document.activeElement);
    section = null;
    inside.hidden = true;
    onChange(null, had);
  }
  return {
    toggle: () => (section ? hide() : show(SECTIONS[0])),
    hide,
    refresh: () => {
      if (section) fill(section);
    },
  };
}
