interface TextSlice {
  text: string;
  href?: string;
}

function trimUrl(candidate: string) {
  let extraParens = candidate.split(')').length - candidate.split('(').length;
  let extraBrackets = candidate.split(']').length - candidate.split('[').length;
  let end = candidate.length;

  while (end > 0) {
    const char = candidate.charAt(end - 1);
    if (char === ')' && extraParens > 0) {
      extraParens--;
    } else if (char === ']' && extraBrackets > 0) {
      extraBrackets--;
    } else if (!'.,;:!?'.includes(char)) {
      break;
    }
    end--;
  }
  return candidate.slice(0, end);
}

export function splitHttpLinks(text: string): TextSlice[] {
  const slices: TextSlice[] = [];
  let cursor = 0;

  for (const match of text.matchAll(/https?:\/\/[^\s<]+/gi)) {
    const start = match.index;
    // Leave Markdown link destinations as plain text.
    if (text.endsWith('](', start)) {
      continue;
    }

    const href = trimUrl(match[0]);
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
