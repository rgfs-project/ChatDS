/**
 * Reading kiwix-serve's answer formats: the search feed is OPDS/RSS XML, the
 * articles are ZIM entries served as HTML. Both arrive as untrusted text, so
 * everything here treats its input as bytes to be parsed, never as markup to be
 * trusted.
 */

export interface SearchHit {
  title: string;
  book: string;
  path: string;
  snippet: string;
}

export interface CatalogBook {
  name: string;
  title: string;
  language: string | null;
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  rsquo: '’',
  lsquo: '‘',
  ldquo: '“',
  rdquo: '”',
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    return ENTITIES[body] ?? match;
  });
}

/**
 * Tags out, entities decoded, whitespace collapsed: one line of readable text.
 * Entities are decoded before the tags are stripped, because a feed escapes its
 * snippets (`&lt;b&gt;`) and the tags those become are not part of the text.
 */
export function toPlainText(html: string): string {
  return decodeEntities(decodeEntities(html).replace(/<[^>]*>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The readable paragraphs of an article: scripts, styles and the navigation
 * chrome are dropped, block tags become line breaks, and each paragraph is
 * clipped so one runaway page cannot swallow the whole context budget.
 */
export function articleParagraphs(html: string, maxParagraphChars = 1200): string[] {
  const withoutChrome = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(nav|footer|header|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  const withBreaks = withoutChrome
    .replace(/<\/(p|div|li|tr|h[1-6]|section|blockquote|pre)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n');
  const paragraphs: string[] = [];
  for (const line of withBreaks.split('\n')) {
    const text = toPlainText(line);
    if (text.length === 0) continue;
    paragraphs.push(
      text.length > maxParagraphChars ? `${text.slice(0, maxParagraphChars)}…` : text,
    );
  }
  return paragraphs;
}

function element(source: string, tag: string): string | null {
  const match = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i').exec(source);
  return match ? (match[1] as string) : null;
}

/**
 * The `<link>` of a search result is `/<prefix>/<book>/<path>`; the book is the
 * first segment and everything after it is the article's path inside the ZIM.
 */
export function splitContentLink(href: string): { book: string; path: string } | null {
  let value = href;
  const absolute = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/]+(\/[^?#]*)?/.exec(value);
  if (absolute) value = absolute[1] ?? '/';
  const queryIndex = value.indexOf('?');
  if (queryIndex !== -1) value = value.slice(0, queryIndex);
  const hashIndex = value.indexOf('#');
  if (hashIndex !== -1) value = value.slice(0, hashIndex);
  const segments = value.split('/').filter((segment) => segment.length > 0);
  /* kiwix-serve spells the same entry three ways: /content/<book>/<path>,
     /raw/<book>/content/<path>, and the viewer's own /<book>/<path>. */
  if (segments[0] === 'raw') segments.shift();
  else if (segments[0] === 'content') segments.shift();
  const book = segments.shift();
  if (!book) return null;
  if (segments[0] === 'content') segments.shift();
  if (segments.length === 0) return null;
  return { book: decodeURIComponent(book), path: segments.map(decodeURIComponent).join('/') };
}

export function parseSearchFeed(xml: string): SearchHit[] {
  const hits: SearchHit[] = [];
  const items = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? [];
  for (const item of items) {
    const link = element(item, 'link');
    if (!link) continue;
    const target = splitContentLink(decodeEntities(link.trim()));
    if (!target) continue;
    const title = element(item, 'title');
    const description = element(item, 'description');
    hits.push({
      title: title ? toPlainText(title) : target.path,
      book: target.book,
      path: target.path,
      snippet: description ? toPlainText(description) : '',
    });
  }
  return hits;
}

export function parseCatalogFeed(xml: string): CatalogBook[] {
  const books: CatalogBook[] = [];
  const entries = xml.match(/<entry\b[\s\S]*?<\/entry>/gi) ?? [];
  for (const entry of entries) {
    const name = element(entry, 'name');
    if (!name) continue;
    const title = element(entry, 'title');
    const language = element(entry, 'language');
    books.push({
      name: toPlainText(name),
      title: title ? toPlainText(title) : toPlainText(name),
      language: language ? toPlainText(language) || null : null,
    });
  }
  return books;
}
