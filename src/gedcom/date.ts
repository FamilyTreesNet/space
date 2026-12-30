import {Key, lang, t} from '../i18n';
import type {DateFormat} from '../settings';

/**
 * GEDCOM dates, as far as this tree uses them: exact days, month-years, bare
 * years, numeric dates as German exports write them (14.03.1989), dates typed by hand (Feb 23, 1946; April 21, 1941;
 * Nov. 1, 1977; 25 Mei 1865), the qualifiers ABT, EST, CAL, BEF, AFT, INT and the ranges BET … AND …, FROM … TO …,
 * 1883-1886 and 1646 or 1656. Years BC (0367 BC, 44 B.C.) are kept as negative numbers. Each parses to a layout year and a display string in the interface language.
 */

export type Qualifier =
  | 'exact'
  | 'abt'
  | 'est'
  | 'cal'
  | 'bef'
  | 'aft'
  | 'bet'
  | 'from'
  | 'to'
  | 'fromto';

export interface Point {
  year: number;
  month?: number;
  day?: number;
}

export interface GDate {
  raw: string;
  qualifier: Qualifier;
  start: Point;
  end?: Point;
  /** The year the layout uses: the point itself, a range's midpoint. */
  year: number;
  /** Fractional year for ordering events. */
  sort: number;
  /** Written out in the current language and date format, so it changes with them. */
  readonly display: string;
}

const MONTHS = [
  'JANUARY',
  'FEBRUARY',
  'MARCH',
  'APRIL',
  'MAY',
  'JUNE',
  'JULY',
  'AUGUST',
  'SEPTEMBER',
  'OCTOBER',
  'NOVEMBER',
  'DECEMBER',
];

/** Dutch and German month names that are not a start of the English one. */
const OTHER_MONTHS: Record<string, number> = {
  JANUARI: 1,
  FEBRUARI: 2,
  MRT: 3,
  MAART: 3,
  MRZ: 3,
  MÄRZ: 3,
  MEI: 5,
  MAI: 5,
  JUNI: 6,
  JULI: 7,
  AUGUSTUS: 8,
  OKT: 10,
  OKTOBER: 10,
  DEZ: 12,
  DEZEMBER: 12,
};

/** JAN, Jan., January, Sept: any start of an English month name of three letters or more. */
function monthOf(word: string): number | undefined {
  const w = word.replace(/\.$/, '');
  if (w.length >= 3) {
    const i = MONTHS.findIndex((name) => name.startsWith(w));
    if (i >= 0) return i + 1;
  }
  return OTHER_MONTHS[w];
}

function dayOf(word: string): number | undefined {
  if (!/^\d{1,2}$/.test(word)) return undefined;
  const day = Number(word);
  return day >= 1 && day <= 31 ? day : undefined;
}

function parsePoint(text: string): Point | undefined {
  // Some exports write German numeric dates: 14.03.1989, 03.1989.
  const dotted = /^(?:(\d{1,2})\.)?(\d{1,2})\.(\d{3,4})$/.exec(text.trim());
  if (dotted) {
    const day = dotted[1] ? Number(dotted[1]) : undefined;
    const month = Number(dotted[2]);
    if (month < 1 || month > 12 || (day !== undefined && (day < 1 || day > 31))) return undefined;
    return {year: Number(dotted[3]), month, day};
  }
  // "23 FEB 1946", and as people type them: "Feb 23, 1946", "Nov. 1, 1977", "Feb. 22,1999".
  const parts = text.trim().toUpperCase().replace(/,/g, ' ').split(/\s+/).filter(Boolean);
  if (!parts.length || parts.length > 3) return undefined;
  const yearText = parts.pop() as string;
  // Dual dating ("1700/01", "1456/1457") keeps the first year.
  const ym = /^(-?)(\d{3,4})(?:\/\d{1,4})?$/.exec(yearText);
  if (!ym) return undefined;
  const point: Point = {year: ym[1] ? -Number(ym[2]) : Number(ym[2])};
  if (parts.length === 1) {
    point.month = monthOf(parts[0]);
    if (!point.month) return undefined;
  } else if (parts.length === 2) {
    const [a, b] = parts;
    const dayFirst = dayOf(a) !== undefined && monthOf(b) !== undefined;
    point.day = dayFirst ? dayOf(a) : dayOf(b);
    point.month = dayFirst ? monthOf(b) : monthOf(a);
    if (!point.day || !point.month) return undefined;
  }
  return point;
}

/** "0367 BC", "44 B.C." and "591BCE" as -0367, -0044 and -0591, the way parsePoint reads them. */
function markBC(text: string): string {
  const marked = text.replace(/(\d+)\s*(?:B\.?\s?C\b\.?(?:\s?E\b\.?)?|BCE\b)/g, (_, year: string) => `-${year.padStart(4, '0')}`);
  // "683-680 BC" and "BET 0044 AND 0030 BC": the first year of a range is BC if the last one is.
  return marked.replace(/(?<![-\d])(\d{3,4})(\s*(?:-|–|\sOR\s|\sAND\s|\sTO\s)\s*-\d{4})$/, '-$1$2');
}

/** A year as people write it. The axis has a year 0, which there never was: it stands for the start of the era. */
export function yearText(year: number): string {
  if (year < 0) return t('date.bc', {year: -year});
  return year === 0 ? t('date.ad', {year: 1}) : String(year);
}

function sortOf(p: Point): number {
  return p.year + ((p.month ?? 7) - 1) / 12 + ((p.day ?? 15) - 1) / 372;
}

/** Whether people with this browser language put the month first: the US, and places that write dates its way. */
export function putsMonthFirst(language: string): boolean {
  if (/-US\b/i.test(language)) return true;
  try {
    const parts = new Intl.DateTimeFormat(language, {year: 'numeric', month: 'short', day: 'numeric'}).formatToParts(0);
    return parts.map((p) => p.type).filter((type) => type !== 'literal').join() === 'month,day,year';
  } catch {
    return false;
  }
}

let monthFirst = false;

export function setDateFormat(format: DateFormat, language = globalThis.navigator?.language ?? '') {
  monthFirst = format === 'mdy' || (format === 'auto' && lang() === 'en' && putsMonthFirst(language));
}

export function formatPoint(p: Point): string {
  const month = p.month ? t(`month.${p.month}` as Key) : '';
  const year = yearText(p.year);
  if (p.day && p.month) return t(monthFirst ? 'date.monthFirst' : 'date.day', {day: p.day, month, year});
  if (p.month) return t('date.month', {month, year});
  return year;
}

/** GEDCOM's qualifiers, and the words people type for them ("after 1853"). */
const QUALIFIERS: Record<string, Qualifier> = {
  ABT: 'abt',
  ABOUT: 'abt',
  EST: 'est',
  CAL: 'cal',
  BEF: 'bef',
  BEFORE: 'bef',
  AFT: 'aft',
  AFTER: 'aft',
  TO: 'to',
  INT: 'exact',
};

export function parseDate(raw: string | undefined): GDate | undefined {
  if (!raw) return undefined;
  // Notes in brackets, "(approx)" or "[1 Oct 1853]", are not part of the date.
  const note = /[([](.*)[)\]]/.exec(raw)?.[1] ?? '';
  const text = raw.trim().replace(/[([].*[)\]]/, '').trim();
  const up = markBC(text.toUpperCase());
  // "INT 860 B.C. (860 BC or before)": the latest it can be.
  const orBefore = /\bOR (?:BEFORE|EARLIER)\b/i.test(note);
  const make = (qualifier: Qualifier, start: Point, end?: Point): GDate => {
    const year = end ? Math.round((start.year + end.year) / 2) : start.year;
    const sort = end ? (sortOf(start) + sortOf(end)) / 2 : sortOf(start);
    return {raw, qualifier, start, end, year, sort, get display() { return orBefore ? t('date.orBefore', {d: formatPoint(start)}) : display(qualifier, start, end); }};
  };

  let m = /^BET\s+(.+?)\s+AND\s+(.+)$/.exec(up);
  if (m) {
    const a = parsePoint(m[1]);
    const b = parsePoint(m[2]);
    return a && b ? make('bet', a, b) : undefined;
  }
  m = /^FROM\s+(.+?)(?:\s+TO\s+(.+))?$/.exec(up);
  if (m) {
    const a = parsePoint(m[1]);
    const b = m[2] ? parsePoint(m[2]) : undefined;
    if (!a) return undefined;
    return b ? make('fromto', a, b) : make('from', a);
  }
  m = /^(ABT|ABOUT|EST|CAL|BEF|BEFORE|AFT|AFTER|TO|INT)\.?\s+(.+)$/.exec(up);
  if (m) {
    const p = parsePoint(m[2]);
    if (!p) return undefined;
    return make(orBefore ? 'bef' : QUALIFIERS[m[1]], p);
  }
  const p = parsePoint(up);
  // A note such as "1900 (approx)" or "April 1995 (?)" makes the date approximate.
  if (p) return make(/APPROX|\?/i.test(note) ? 'abt' : 'exact', p);
  // "1883-1886" and "1646 or 1656" read as ranges.
  m = /^(.+?)\s*(?:-|–|\sOR\s)\s*(.+)$/.exec(up);
  if (m) {
    const a = parsePoint(m[1]);
    const b = parsePoint(m[2]);
    if (a && b) return make('bet', a, b);
  }
  return undefined;
}

function display(q: Qualifier, a: Point, b?: Point): string {
  const d = formatPoint(a);
  switch (q) {
    case 'bet':
    case 'fromto':
      return t(`date.${q}`, {a: d, b: formatPoint(b as Point)});
    case 'exact':
      return d;
    default:
      return t(`date.${q}`, {d});
  }
}

export function isApproximate(d: GDate): boolean {
  return d.qualifier !== 'exact';
}
