interface TextSlice {
  text: string;
  href?: string;
}

function unmatchedClosers(candidate: string) {
  const unmatched = new Set<number>();
  let parens = 0;
  let brackets = 0;

  for (let i = 0; i < candidate.length; i++) {
    const char = candidate.charAt(i);
    if (char === '(') {
      parens++;
    } else if (char === '[') {
      brackets++;
    } else if (char === ')') {
      if (parens > 0) {
        parens--;
      } else {
        unmatched.add(i);
      }
    } else if (char === ']') {
      if (brackets > 0) {
        brackets--;
      } else {
        unmatched.add(i);
      }
    }
  }
  return unmatched;
}

function trimUrl(candidate: string) {
  const unmatched = unmatchedClosers(candidate);
  let end = candidate.length;

  while (end > 0) {
    const char = candidate.charAt(end - 1);
    const strip = ')]'.includes(char) ? unmatched.has(end - 1) : '.,;:!?'.includes(char);
    if (!strip) {
      break;
    }
    end--;
  }
  return candidate.slice(0, end);
}

// Markdown link destinations: `](url)`, `]( url )` and `](<url>)`.
function isMarkdownDestination(text: string, start: number) {
  let before = text.slice(0, start);
  if (before.endsWith('<')) {
    before = before.slice(0, -1);
  }
  return before.trimEnd().endsWith('](');
}

export function splitHttpLinks(text: string): TextSlice[] {
  const slices: TextSlice[] = [];
  let cursor = 0;

  for (const match of text.matchAll(/https?:\/\/[^\s<>"]+/gi)) {
    const start = match.index;
    if (isMarkdownDestination(text, start)) {
      continue;
    }

    let candidate = match[0];
    // A single quote right before the address opens a quoted span: end the link at
    // the last quote so the closing one stays outside, but keep earlier apostrophes.
    if (text.charAt(start - 1) === "'") {
      const close = candidate.lastIndexOf("'");
      if (close > 0) {
        candidate = candidate.slice(0, close);
      }
    }

    const href = trimUrl(candidate);
    try {
      const { protocol } = new URL(href);
      if (protocol !== 'http:' && protocol !== 'https:') {
        continue;
      }
    } catch {
      continue;
    }

    if (start > cursor) {
      slices.push({ text: text.slice(cursor, start) });
    }
    slices.push({ text: href, href });
    cursor = start + href.length;
  }

  if (cursor < text.length || !slices.length) {
    slices.push({ text: text.slice(cursor) });
  }
  return slices;
}
