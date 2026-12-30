import {readFileSync} from 'node:fs';
import {afterEach, describe, expect, it} from 'vitest';
import {Qualifier, parseDate, putsMonthFirst, setDateFormat, yearText} from '../src/gedcom/date';
import {setLang} from '../src/i18n';
import {DEMO} from './fixture';

// A JSON list of dates and how each should read, for keeping several readers in step:
//   SAMPLE_DATES=dates.json npx vitest run test/date.spec.ts
const {SAMPLE_DATES} = process.env;

afterEach(() => {
  setLang('de');
  setDateFormat('dmy');
});

describe('date format', () => {
  it('knows which regions put the month first', () => {
    expect(['en-US', 'es-US', 'en-CA', 'en-PH'].filter(putsMonthFirst)).toHaveLength(4);
    expect(['en-GB', 'en-AU', 'nl-NL', 'de-DE', 'fr-CA', 'ja', '', 'nonsense!'].filter(putsMonthFirst)).toEqual([]);
  });

  it('changes dates that were already read', () => {
    setLang('en');
    const d = parseDate('7 NOV 1678');
    const range = parseDate('BET 1680 AND 29 JUN 1682');
    expect(d?.display).toBe('7 November 1678');
    setDateFormat('auto', 'en-US');
    expect(d?.display).toBe('November 7, 1678');
    expect(range?.display).toBe('between 1680 and June 29, 1682');
    expect(parseDate('NOV 1678')?.display).toBe('November 1678');
    setDateFormat('auto', 'en-GB');
    expect(d?.display).toBe('7 November 1678');
    setDateFormat('mdy', 'en-GB');
    expect(d?.display).toBe('November 7, 1678');
  });

  it('leaves German dates German unless asked', () => {
    setDateFormat('auto', 'en-US');
    expect(parseDate('7 NOV 1678')?.display).toBe('7. November 1678');
  });
});

describe('parseDate', () => {
  it.each([
    ['14 MAR 1989', 1989, 'exact', '14. März 1989', '14 March 1989'],
    ['MAR 1720', 1720, 'exact', 'März 1720', 'March 1720'],
    ['1750', 1750, 'exact', '1750', '1750'],
    ['ABT 1750', 1750, 'abt', 'um 1750', 'about 1750'],
    ['EST 1700', 1700, 'est', 'geschätzt 1700', 'estimated 1700'],
    ['BEF 1800', 1800, 'bef', 'vor 1800', 'before 1800'],
    ['INT 860 B.C. (860 BC or before)', -860, 'bef', '860 v. Chr. oder früher', '860 BC or before'],
    ['BEF 12 FEB 1800', 1800, 'bef', 'vor 12. Februar 1800', 'before 12 February 1800'],
    ['AFT 1650', 1650, 'aft', 'nach 1650', 'after 1650'],
    ['BET 1740 AND 1746', 1743, 'bet', 'zwischen 1740 und 1746', 'between 1740 and 1746'],
    ['FROM JUL 1916', 1916, 'from', 'ab Juli 1916', 'from July 1916'],
    ['FROM 1951 TO 1953', 1952, 'fromto', 'von 1951 bis 1953', 'from 1951 to 1953'],
    ['1700/01', 1700, 'exact', '1700', '1700'],
    ['28 Jan 1456/1457', 1456, 'exact', '28. Januar 1456', '28 January 1456'],
    ['14.03.1989', 1989, 'exact', '14. März 1989', '14 March 1989'],
    ['03.1961', 1961, 'exact', 'März 1961', 'March 1961'],
    ['Feb 23, 1946', 1946, 'exact', '23. Februar 1946', '23 February 1946'],
    ['Jan 5, 1942', 1942, 'exact', '5. Januar 1942', '5 January 1942'],
    ['April 21, 1941', 1941, 'exact', '21. April 1941', '21 April 1941'],
    ['Nov. 1, 1977', 1977, 'exact', '1. November 1977', '1 November 1977'],
    ['Nov 10, 1914', 1914, 'exact', '10. November 1914', '10 November 1914'],
    ['Sept. 12 1960', 1960, 'exact', '12. September 1960', '12 September 1960'],
    ['Feb. 22,1999', 1999, 'exact', '22. Februar 1999', '22 February 1999'],
    ['23 May 1946', 1946, 'exact', '23. Mai 1946', '23 May 1946'],
    ['3 July 1900', 1900, 'exact', '3. Juli 1900', '3 July 1900'],
    ['5 Feb. 1880', 1880, 'exact', '5. Februar 1880', '5 February 1880'],
    ['October 1932', 1932, 'exact', 'Oktober 1932', 'October 1932'],
    ['25 Mei 1865', 1865, 'exact', '25. Mai 1865', '25 May 1865'],
    ['ABT Feb 23, 1946', 1946, 'abt', 'um 23. Februar 1946', 'about 23 February 1946'],
    ['Abt 1750', 1750, 'abt', 'um 1750', 'about 1750'],
    ['AFT 12 May 1800', 1800, 'aft', 'nach 12. Mai 1800', 'after 12 May 1800'],
    ['BET Jan 5, 1940 AND Feb 23, 1946', 1943, 'bet', 'zwischen 5. Januar 1940 und 23. Februar 1946', 'between 5 January 1940 and 23 February 1946'],
    ['1900 (approx)', 1900, 'abt', 'um 1900', 'about 1900'],
    ['April 1995 (?)', 1995, 'abt', 'um April 1995', 'about April 1995'],
    ['Apr 1, 1990 (or 1991)', 1990, 'exact', '1. April 1990', '1 April 1990'],
    ['abt 1652/53 (1646 or 1656)', 1652, 'abt', 'um 1652', 'about 1652'],
    ['after 1853', 1853, 'aft', 'nach 1853', 'after 1853'],
    ['About 1900', 1900, 'abt', 'um 1900', 'about 1900'],
    ['8 Feb 1853  [1 Oct 1853]', 1853, 'exact', '8. Februar 1853', '8 February 1853'],
    ['13 Mar 1885 (or 13 Aug 1887?)', 1885, 'abt', 'um 13. März 1885', 'about 13 March 1885'],
    ['1883-1886', 1885, 'bet', 'zwischen 1883 und 1886', 'between 1883 and 1886'],
    ['1646 or 1656', 1651, 'bet', 'zwischen 1646 und 1656', 'between 1646 and 1656'],
    ['0367 BC', -367, 'exact', '367 v. Chr.', '367 BC'],
    ['44 B.C.', -44, 'exact', '44 v. Chr.', '44 BC'],
    ['ABT 591BCE', -591, 'abt', 'um 591 v. Chr.', 'about 591 BC'],
    ['15 MAR 44 BC', -44, 'exact', '15. März 44 v. Chr.', '15 March 44 BC'],
    ['BET 367 BC AND 360 BC', -363, 'bet', 'zwischen 367 v. Chr. und 360 v. Chr.', 'between 367 BC and 360 BC'],
    ['0683-0680 BC', -681, 'bet', 'zwischen 683 v. Chr. und 680 v. Chr.', 'between 683 BC and 680 BC'],
    ['FROM 27 BC TO 0014', -6, 'fromto', 'von 27 v. Chr. bis 14', 'from 27 BC to 14'],
  ])('%s', (raw, year, qualifier, de, en) => {
    setLang('de');
    const d = parseDate(raw);
    expect(d?.year).toBe(year);
    expect(d?.qualifier).toBe(qualifier);
    expect(d?.display).toBe(de);
    setLang('en');
    expect(parseDate(raw)?.display).toBe(en);
  });

  it('rejects what it cannot read', () => {
    expect(parseDate('')).toBeUndefined();
    expect(parseDate('sometime')).toBeUndefined();
    expect(parseDate('32 JAN 1900')).toBeUndefined();
    expect(parseDate('14.13.1989')).toBeUndefined();
    expect(parseDate('January 1')).toBeUndefined();
    expect(parseDate('23 Sep')).toBeUndefined();
    expect(parseDate('Feb 32, 1946')).toBeUndefined();
    expect(parseDate('Fe 23, 1946')).toBeUndefined();
    expect(parseDate('sometime in 1946')).toBeUndefined();
    expect(parseDate('ABT sometime')).toBeUndefined();
    expect(parseDate('1946-sometime')).toBeUndefined();
  });

  it('reads the day, month and year of hand-typed dates', () => {
    expect(parseDate('Feb 23, 1946')?.start).toEqual({year: 1946, month: 2, day: 23});
    expect(parseDate('23 FEB 1946')?.sort).toBe(parseDate('Feb 23, 1946')?.sort);
  });

  it('puts years BC in order, and names the start of the era on the axis', () => {
    const [born, later, after] = ['0367 BC', 'NOV 0367 BC', '0283 BC'].map((raw) => parseDate(raw)?.sort as number);
    expect(born).toBeLessThan(later);
    expect(later).toBeLessThan(after);
    setLang('en');
    expect([-100, 0, 100].map(yearText)).toEqual(['100 BC', '1 AD', '100']);
  });

  it('reads every DATE in the demo', () => {
    const unread = DEMO.split(/\r?\n/)
      .map((l) => /^\s*\d+ DATE (.+)$/.exec(l)?.[1])
      .filter((v): v is string => !!v)
      .filter((v) => !parseDate(v));
    expect(unread).toEqual([]);
  });

  const KIND: Record<Qualifier, string | undefined> = {
    exact: undefined,
    abt: 'about',
    est: 'about',
    cal: 'about',
    bef: 'before',
    aft: 'after',
    to: 'before',
    bet: 'between',
    fromto: 'between',
    from: 'from',
  };
  it.skipIf(!SAMPLE_DATES)('reads the dates in SAMPLE_DATES', () => {
    const samples = JSON.parse(readFileSync(SAMPLE_DATES as string, 'utf8'));
    for (const s of samples) {
      const d = parseDate(s.date);
      if (s.year === null) {
        expect(d, s.date).toBeUndefined();
        continue;
      }
      const {year, month, day} = d?.start ?? {};
      expect({date: s.date, year, month, day, qualifier: d && KIND[d.qualifier], to: d?.end}).toEqual({
        date: s.date,
        year: s.year,
        month: s.month,
        day: s.day,
        qualifier: s.qualifier,
        to: s.to,
      });
    }
  });
});
