/**
 * Name search: folds umlauts and accents, matches every typed token against
 * names, other names, years and the xref.
 */

import {yearText} from '../gedcom/date';
import {t} from '../i18n';
import {Tree} from '../model';

export function fold(s: string): string {
  return s
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

export function searchPersons(tree: Tree, query: string, limit = 12): string[] {
  const tokens = fold(query).split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  const hits: [number, string][] = [];
  for (const p of tree.persons.values()) {
    const years = p.events.map((e) => (e.date ? yearText(e.date.year) : '')).join(' ');
    const hay = fold(`${p.name} ${p.otherNames.join(' ')} ${years} ${p.id}`);
    if (tokens.every((t) => hay.includes(t))) {
      const score = fold(p.name).startsWith(tokens[0]) ? 0 : 1;
      hits.push([score, p.id]);
    }
  }
  hits.sort((a, b) => a[0] - b[0] || (tree.persons.get(a[1])?.name ?? '').localeCompare(tree.persons.get(b[1])?.name ?? ''));
  return hits.slice(0, limit).map((h) => h[1]);
}

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** The second line of a result: life years, else the nearest family, so people of the same name can be told apart. */
export function hint(tree: Tree, id: string): string {
  const p = tree.persons.get(id);
  if (!p) return '';
  const year = (tags: string[]) => {
    const d = p.events.find((e) => tags.includes(e.tag) && e.date)?.date;
    const mark = d && ({abt: '~', est: '~', cal: '~', bef: 'before ', aft: 'after '} as Record<string, string>)[d.qualifier];
    return d ? `${mark ?? ''}${yearText(d.year)}` : '';
  };
  const b = year(['BIRT', 'CHR']);
  const d = year(['DEAT', 'BURI']);
  if (b && d) return t('tip.years', {a: b, b: d});
  if (b) return `b. ${b}`;
  if (d) return `d. ${d}`;
  const names = (ids: (string | undefined)[]) =>
    ids.filter((x): x is string => !!x && tree.persons.has(x)).map((x) => tree.persons.get(x)!.name).join(' and ');
  const families = (ids: string[]) => ids.map((f) => tree.families.get(f)).filter((f) => !!f);
  const parents = families(p.famc.map((c) => c.fam)).flatMap((f) => [f.husb, f.wife]);
  if (names(parents)) return `child of ${names(parents)}`;
  const own = families(p.fams);
  const partners = own.flatMap((f) => [f.husb, f.wife]).filter((x) => x !== id);
  if (names(partners)) return `married ${names(partners)}`;
  const children = own.flatMap((f) => f.children).slice(0, 2);
  return names(children) ? `parent of ${names(children)}` : 'no dates recorded';
}

export function installSearch(input: HTMLInputElement, list: HTMLElement, tree: () => Tree, pick: (id: string) => void) {
  let results: string[] = [];
  let active = 0;
  const render = () => {
    const t = tree();
    list.innerHTML = results
      .map((id, i) => {
        const p = t.persons.get(id);
        return `<li class="${i === active ? 'active' : ''}" data-id="${escape(id)}">${escape(p?.name ?? id)}<span class="hint">${escape(hint(t, id))}</span></li>`;
      })
      .join('');
    list.hidden = !results.length;
  };
  const choose = (id: string | undefined) => {
    if (!id) return;
    pick(id);
    input.value = '';
    results = [];
    render();
    input.blur();
  };
  input.addEventListener('input', () => {
    results = searchPersons(tree(), input.value, 30);
    active = 0;
    render();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') active = Math.min(results.length - 1, active + 1);
    else if (e.key === 'ArrowUp') active = Math.max(0, active - 1);
    else if (e.key === 'Enter') return choose(results[active]);
    else if (e.key === 'Escape') {
      input.value = '';
      results = [];
      input.blur();
    } else return;
    e.preventDefault();
    render();
    list.querySelector('li.active')?.scrollIntoView({block: 'nearest'});
  });
  list.addEventListener('mousedown', (e) => {
    const li = (e.target as HTMLElement).closest('li') as HTMLElement | null;
    if (li?.dataset.id) choose(li.dataset.id);
  });
  input.addEventListener('blur', () => setTimeout(() => (list.hidden = true), 150));
}
