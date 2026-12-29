import {afterEach, describe, expect, it, vi} from 'vitest';
import {fetchGed} from '../src/gedcom/fetch';
import {setLang} from '../src/i18n';
import {buildTree} from '../src/model';

const PAGE = 'https://trees.example/space/index.html';
const OUTSIDE = 'https://files.example/royalty/Ptolemaic+Dynasty.ged';

function answer(reply: () => Promise<Response>) {
  const asked = vi.fn((_url: URL, _options?: RequestInit) => reply());
  vi.stubGlobal('fetch', asked);
  return asked;
}

afterEach(() => {
  vi.unstubAllGlobals();
  setLang('de');
});

describe('fetchGed', () => {
  it('reads a file on the same server', async () => {
    const asked = answer(async () => new Response('0 HEAD'));
    const got = await fetchGed('/data/tree.ged', PAGE, false);
    expect([got.url.href, got.outside]).toEqual(['https://trees.example/data/tree.ged', false]);
    expect(asked).toHaveBeenCalledOnce();
  });

  it('asks no other site unless the build allows it', async () => {
    const asked = answer(async () => new Response('0 HEAD'));
    await expect(fetchGed(OUTSIDE, PAGE)).rejects.toThrow();
    await expect(fetchGed('data:text/plain,0 HEAD', PAGE, true)).rejects.toThrow();
    expect(asked).not.toHaveBeenCalled();
  });

  it('tells another site nothing about the visitor or the page', async () => {
    const asked = answer(async () => new Response('0 HEAD'));
    const got = await fetchGed(OUTSIDE, PAGE, true);
    expect([got.url.href, got.outside]).toEqual([OUTSIDE, true]);
    expect(asked.mock.calls[0][1]).toMatchObject({credentials: 'omit', referrerPolicy: 'no-referrer'});
  });

  it('says which site a file could not be read from', async () => {
    setLang('en');
    answer(async () => Promise.reject(new TypeError('Failed to fetch')));
    await expect(fetchGed(OUTSIDE, PAGE, true)).rejects.toThrow(/files\.example/);
    answer(async () => new Response('', {status: 404}));
    await expect(fetchGed(OUTSIDE, PAGE, true)).rejects.toThrow(/404/);
  });
});

describe('a file from another site', () => {
  const ged = (file: string, more = '') => `0 HEAD\n0 I1 INDI\n0 @I1@ INDI\n1 NAME A /B/\n${more}1 OBJE\n2 FILE ${file}\n0 TRLR\n`;

  it('has no media, whatever they are linked by', () => {
    for (const file of ['photo.jpg', '../photo.jpg', 'https://files.example/photo.jpg', 'https://trees.example/photo.jpg', 'C:\\photo.jpg', 'file:///photo.jpg']) {
      expect([...buildTree(ged(file), null).media.values()].map((m) => m.url), file).toEqual(['']);
    }
  });

  it('reads "B.C." kept in the place of a date', () => {
    const birth = buildTree(ged('x', '1 BIRT\n2 DATE 0367\n2 PLAC B.C.\n1 DEAT\n2 DATE 0283 BC\n2 PLAC Alexandria\n'), null).persons.get('I1')?.events;
    expect(birth?.map((e) => [e.date?.year, e.place])).toEqual([[-367, undefined], [-283, 'Alexandria']]);
  });
});
