import type { IncomingMessage } from 'node:http';
import { LIMITS } from '../../shared/api.js';
import { AppError } from '../errors.js';
import type { Logger } from '../logger.js';
import { openValidated } from '../net/openValidated.js';
import type { UrlPolicy } from '../providers/ssrf.js';
import {
  articleParagraphs,
  parseCatalogFeed,
  parseSearchFeed,
  type SearchHit,
} from './kiwixFeed.js';
import { failed, stringArgument, type ChatTool, type ToolOutcome } from './types.js';

const REQUEST_TIMEOUT_MS = 15_000;
const MAX_FEED_BYTES = 4 * 1024 * 1024;
const CATALOG_TTL_MS = 5 * 60 * 1000;
const SNIPPET_CHARS = 200;

export interface KiwixLocation {
  baseUrl: string;
  books: string[];
}

/**
 * A kiwix-serve instance over HTTP.
 *
 * Search and content are the two public endpoints, so this speaks the documented
 * API rather than scraping the viewer: `/search?...&format=xml` for hits,
 * `/raw/<book>/content/<path>` for the article itself. Requests go through the
 * same validated, pinned socket as provider calls.
 */
export class KiwixClient {
  private catalogCache: {
    at: number;
    books: Array<{ name: string; language: string | null }>;
  } | null = null;

  constructor(
    private readonly location: KiwixLocation,
    private readonly policy: UrlPolicy,
    private readonly logger: Logger,
    private readonly resolver?: Parameters<typeof openValidated>[3],
    private readonly now: () => number = () => Date.now(),
  ) {}

  private url(path: string): string {
    return `${this.location.baseUrl.replace(/\/+$/, '')}${path}`;
  }

  private async get(path: string, signal?: AbortSignal): Promise<{ status: number; body: string }> {
    const { response, cancel } = await openValidated(
      this.url(path),
      this.policy,
      {
        method: 'GET',
        headers: { accept: '*/*', 'user-agent': 'ChatDS/1.0' },
        signal,
        timeoutMs: REQUEST_TIMEOUT_MS,
        unavailableMessage: 'The library is unreachable',
        timeoutMessage: 'The library timed out',
        cancelledError: () => new AppError('INTERNAL', 'The library request was cancelled'),
      },
      this.resolver,
    );
    try {
      return { status: response.statusCode ?? 0, body: await readCapped(response) };
    } finally {
      cancel();
    }
  }

  /** The books in the library, remembered for a few minutes: they change rarely. */
  async catalog(signal?: AbortSignal): Promise<Array<{ name: string; language: string | null }>> {
    if (this.catalogCache && this.now() - this.catalogCache.at < CATALOG_TTL_MS) {
      return this.catalogCache.books;
    }
    const { status, body } = await this.get('/catalog/v2/entries?count=-1', signal);
    if (status !== 200) {
      throw new AppError('PROVIDER_UNAVAILABLE', 'The library did not return its catalog');
    }
    const books = parseCatalogFeed(body).map((book) => ({
      name: book.name,
      language: book.language,
    }));
    this.catalogCache = { at: this.now(), books };
    return books;
  }

  /** The books one search runs over: the configured ones, else the busiest language. */
  private async searchScope(
    signal?: AbortSignal,
  ): Promise<{ books: string[]; language: string | null }> {
    if (this.location.books.length > 0) {
      return { books: this.location.books, language: null };
    }
    const catalog = await this.catalog(signal);
    if (catalog.length === 0) {
      throw new AppError('PROVIDER_UNAVAILABLE', 'The library has no books');
    }
    const byLanguage = new Map<string, string[]>();
    for (const book of catalog) {
      const language = book.language ?? 'unknown';
      const list = byLanguage.get(language) ?? [];
      list.push(book.name);
      byLanguage.set(language, list);
    }
    const [language, names] = [...byLanguage.entries()].sort(
      (a, b) => b[1].length - a[1].length,
    )[0] as [string, string[]];
    return { books: names.slice(0, LIMITS.kiwixBooks), language };
  }

  async search(query: string, limit: number, signal?: AbortSignal): Promise<SearchHit[]> {
    const scope = await this.searchScope(signal);
    const params = new URLSearchParams({ pattern: query, format: 'xml' });
    params.set('pageLength', String(Math.min(Math.max(limit, 1), 20)));
    if (scope.language) {
      params.set('books.filter.lang', scope.language);
    } else {
      for (const book of scope.books) params.append('books.name', book);
    }
    const { status, body } = await this.get(`/search?${params.toString()}`, signal);
    if (status === 400) {
      throw new AppError('VALIDATION', 'The library refused that search');
    }
    if (status !== 200) {
      throw new AppError('PROVIDER_UNAVAILABLE', 'The library could not answer that search');
    }
    return parseSearchFeed(body).slice(0, limit);
  }

  async article(book: string, path: string, signal?: AbortSignal): Promise<string> {
    const encodedPath = path
      .split('/')
      .map((segment) => encodeURIComponent(segment))
      .join('/');
    const { status, body } = await this.get(
      `/raw/${encodeURIComponent(book)}/content/${encodedPath}`,
      signal,
    );
    if (status !== 200) {
      throw new AppError('NOT_FOUND', 'That article is not in the library');
    }
    return articleParagraphs(body).join('\n');
  }

  /** What an admin's "test" button needs: can this instance be reached, and what is in it. */
  async status(signal?: AbortSignal): Promise<{ books: string[]; language: string | null }> {
    this.catalogCache = null;
    const catalog = await this.catalog(signal);
    const languages = new Map<string, number>();
    for (const book of catalog) {
      const language = book.language ?? 'unknown';
      languages.set(language, (languages.get(language) ?? 0) + 1);
    }
    const language = [...languages.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    if (catalog.length === 0) this.logger.warn('kiwix library reported no books');
    return { books: catalog.map((book) => book.name), language };
  }
}

function readCapped(response: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    response.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_FEED_BYTES) {
        response.destroy();
        reject(new AppError('PROVIDER_ERROR', 'The library response was too large'));
        return;
      }
      chunks.push(chunk);
    });
    response.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    response.on('error', () =>
      reject(new AppError('PROVIDER_UNAVAILABLE', 'The library connection failed')),
    );
  });
}

/**
 * The two library tools, as the model sees them: search for article titles, then
 * read one. Paths are remembered from the last search so a model that passes the
 * title instead of the path still lands on the right article.
 */
export function kiwixTools(client: KiwixClient): ChatTool[] {
  const seen = new Map<string, { book: string; title: string }>();

  const search: ChatTool = {
    name: 'kiwix_search',
    description:
      'Search the offline library (such as Wikipedia on a kiwix-serve instance) for articles. Returns article titles, the book and path to read them, and a short snippet.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'A few keywords, not a question.' },
      },
      required: ['query'],
    },
    async run(args, context): Promise<ToolOutcome> {
      const query = stringArgument(args, 'query');
      const label = `Searched the library for “${query}”`;
      if (query.length === 0) return failed('The query is empty.', 'Searched the library');
      let hits: SearchHit[];
      try {
        hits = await client.search(query, 5, context.signal);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'The search failed';
        return failed(message, label);
      }
      for (const hit of hits) {
        const target = { book: hit.book, title: hit.title };
        seen.set(`${hit.book}/${hit.path}`, target);
        seen.set(hit.path.toLowerCase(), target);
        seen.set(hit.title.toLowerCase(), target);
      }
      const results = hits.map((hit) => ({
        title: hit.title,
        book: hit.book,
        path: hit.path,
        snippet: hit.snippet.slice(0, SNIPPET_CHARS),
      }));
      return {
        result: JSON.stringify(
          results.length > 0
            ? { results }
            : { results: [], note: 'Nothing found. Try other keywords.' },
        ),
        label,
        status: 'ok',
      };
    },
  };

  const read: ChatTool = {
    name: 'kiwix_read',
    description:
      'Read an article from the offline library by the path kiwix_search returned. Returns its text, so you can quote and summarise it.',
    parameters: {
      type: 'object',
      properties: {
        book: { type: 'string', description: 'The book name kiwix_search returned.' },
        path: { type: 'string', description: 'The article path kiwix_search returned.' },
      },
      required: ['path'],
    },
    async run(args, context): Promise<ToolOutcome> {
      const path = stringArgument(args, 'path');
      const bookArgument = stringArgument(args, 'book');
      const known = seen.get(`${bookArgument}/${path}`) ?? seen.get(path.toLowerCase());
      const book = bookArgument.length > 0 ? bookArgument : known?.book;
      const title = known?.title ?? path;
      const label = `Read “${title}”`;
      if (path.length === 0) return failed('There is no path to read.', 'Read an article');
      if (!book) {
        return failed('Give the book name and path that kiwix_search returned.', label);
      }
      try {
        const text = await client.article(book, path, context.signal);
        if (text.length === 0) return failed('That article has no readable text.', label);
        const clipped =
          text.length > LIMITS.toolResultMax ? `${text.slice(0, LIMITS.toolResultMax)}…` : text;
        return { result: JSON.stringify({ title, text: clipped }), label, status: 'ok' };
      } catch (error) {
        const message = error instanceof Error ? error.message : 'The article could not be read';
        return failed(message, label);
      }
    },
  };

  return [search, read];
}
