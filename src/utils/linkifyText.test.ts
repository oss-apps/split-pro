import { splitHttpLinks } from './linkifyText';

describe('splitHttpLinks', () => {
  it('links the Firefly transaction after the reference', () => {
    const href = 'https://firefly.example.com/transactions/show/1234';
    expect(splitHttpLinks(`Firefly III #1234: ${href}`)).toEqual([
      { text: 'Firefly III #1234: ' },
      { text: href, href },
    ]);
  });

  it.each(['.', ')', ').', ']).,;:!?'])('leaves trailing %s outside the link', (suffix) => {
    const href = 'https://ex.com/a';
    expect(splitHttpLinks(href + suffix)).toEqual([{ text: href, href }, { text: suffix }]);
  });

  it('keeps balanced parentheses inside the link', () => {
    const href = 'https://en.wikipedia.org/wiki/URL_(web)';
    expect(splitHttpLinks(`(${href})`)).toEqual([
      { text: '(' },
      { text: href, href },
      { text: ')' },
    ]);
  });

  it('strips only the unmatched trailing parenthesis', () => {
    const href = 'https://ex.com/(a)b)c(d)';
    expect(splitHttpLinks(`see ${href}`)).toEqual([{ text: 'see ' }, { text: href, href }]);
    expect(splitHttpLinks('https://ex.com/a(b)).')).toEqual([
      { text: 'https://ex.com/a(b)', href: 'https://ex.com/a(b)' },
      { text: ').' },
    ]);
  });

  it.each([
    ['<', '>'],
    ['"', '"'],
    ["'", "'"],
  ])('keeps %s and %s delimiters outside the link', (open, close) => {
    const href = 'https://ex.com/a';
    expect(splitHttpLinks(`${open}${href}${close}`)).toEqual([
      { text: open },
      { text: href, href },
      { text: close },
    ]);
  });

  it('ends a single-quoted link at the closing quote and keeps inner apostrophes', () => {
    expect(splitHttpLinks("see 'https://ex.com/a' now")).toEqual([
      { text: "see '" },
      { text: 'https://ex.com/a', href: 'https://ex.com/a' },
      { text: "' now" },
    ]);
    const inner = "https://ex.com/don't-panic";
    expect(splitHttpLinks(`'${inner}'.`)).toEqual([
      { text: "'" },
      { text: inner, href: inner },
      { text: "'." },
    ]);
    expect(splitHttpLinks(inner)).toEqual([{ text: inner, href: inner }]);
  });

  it('preserves two URLs, query parameters, a fragment and surrounding text', () => {
    const first = 'http://Example.com';
    const second = 'https://example.com/a?x=1&y=2#details';
    expect(splitHttpLinks(`${first}\n  and ${second}<end>`)).toEqual([
      { text: first, href: first },
      { text: '\n  and ' },
      { text: second, href: second },
      { text: '<end>' },
    ]);
  });

  it.each([
    'www.example.com',
    'ftp://example.com',
    // oxlint-disable-next-line no-script-url -- Negative fixture: javascript: addresses must stay plain text.
    'javascript:alert(1)',
    'No address here',
    'https://invalid:port',
    '[receipt](https://example.com)',
    '[receipt]( https://example.com )',
    '[receipt](<https://example.com/a>)',
  ])('keeps %s as plain text', (text) => {
    expect(splitHttpLinks(text)).toEqual([{ text }]);
  });
});
