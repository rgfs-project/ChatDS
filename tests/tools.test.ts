import http from 'node:http';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { silentLogger } from '../server/logger.js';
import {
  articleParagraphs,
  decodeEntities,
  parseCatalogFeed,
  parseSearchFeed,
  splitContentLink,
} from '../server/tools/kiwixFeed.js';
import { KiwixClient, kiwixTools } from '../server/tools/kiwix.js';
import { Toolbox } from '../server/tools/types.js';
import {
  createHarness,
  createConversation,
  waitForGeneration,
  type Harness,
} from './support/harness.js';

const SEARCH_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>Search: aqueduct</title>
  <item>
    <title>Pont du Gard</title>
    <link>http://library.local:8080/content/wikipedia_en_all_maxi/A/Pont_du_Gard</link>
    <description>A Roman &lt;b&gt;aqueduct&lt;/b&gt; bridge in southern France...</description>
    <book><title>Wikipedia</title></book>
  </item>
  <item>
    <title>Aqueduct of Segovia</title>
    <link>http://library.local:8080/content/wikipedia_en_all_maxi/A/Aqueduct_of_Segovia</link>
    <description>Built by the Romans...</description>
  </item>
</channel></rss>`;

const CATALOG_XML = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>urn:uuid:11111111-1111-4111-8111-111111111111</id>
    <title>Wikipedia</title>
    <language>eng</language>
    <name>wikipedia_en_all_maxi</name>
  </entry>
  <entry>
    <id>urn:uuid:22222222-2222-4222-8222-222222222222</id>
    <title>Wiktionary</title>
    <language>eng</language>
    <name>wiktionary_en_all</name>
  </entry>
  <entry>
    <id>urn:uuid:33333333-3333-4333-8333-333333333333</id>
    <title>Wikipédia</title>
    <language>fra</language>
    <name>wikipedia_fr_all</name>
  </entry>
</feed>`;

const ARTICLE_HTML = `<html><head><style>.x{color:red}</style><script>evil()</script></head>
<body><nav>Home | Random</nav>
<h1>Pont du Gard</h1>
<p>The Pont du Gard is an ancient Roman <b>aqueduct</b> bridge.</p>
<p>It crosses the river Gardon.</p>
<footer>Licence</footer></body></html>`;

describe('kiwix answer formats', () => {
  it('reads the search feed into titles, paths and snippets', () => {
    const hits = parseSearchFeed(SEARCH_XML);
    expect(hits).toHaveLength(2);
    expect(hits[0]).toEqual({
      title: 'Pont du Gard',
      book: 'wikipedia_en_all_maxi',
      path: 'A/Pont_du_Gard',
      snippet: 'A Roman aqueduct bridge in southern France...',
    });
  });

  it('reads the OPDS catalog into book names and languages', () => {
    expect(parseCatalogFeed(CATALOG_XML)).toEqual([
      { name: 'wikipedia_en_all_maxi', title: 'Wikipedia', language: 'eng' },
      { name: 'wiktionary_en_all', title: 'Wiktionary', language: 'eng' },
      { name: 'wikipedia_fr_all', title: 'Wikipédia', language: 'fra' },
    ]);
  });

  it('splits a content link into a book and an article path', () => {
    expect(splitContentLink('/content/wikipedia_en_all_maxi/A/Pont_du_Gard')).toEqual({
      book: 'wikipedia_en_all_maxi',
      path: 'A/Pont_du_Gard',
    });
    expect(splitContentLink('/raw/book/content/A/Two%20Words')).toEqual({
      book: 'book',
      path: 'A/Two Words',
    });
    expect(splitContentLink('/content/only-a-book')).toBeNull();
  });

  it('turns an article into readable paragraphs without chrome', () => {
    const paragraphs = articleParagraphs(ARTICLE_HTML);
    expect(paragraphs).toEqual([
      'Pont du Gard',
      'The Pont du Gard is an ancient Roman aqueduct bridge.',
      'It crosses the river Gardon.',
    ]);
  });

  it('decodes the entities a feed actually uses', () => {
    expect(decodeEntities('a &amp; b &lt;c&gt; &#8212; &#x41;')).toBe('a & b <c> — A');
  });
});

interface FakeLibrary {
  url: string;
  requests: string[];
  close: () => Promise<void>;
  searchStatus?: number;
}

async function startFakeLibrary(): Promise<FakeLibrary> {
  const requests: string[] = [];
  const state: FakeLibrary = {
    url: '',
    requests,
    close: async () => {},
  };
  const server = http.createServer((request, response) => {
    const url = request.url ?? '/';
    requests.push(url);
    if (url.startsWith('/catalog/v2/entries')) {
      response.writeHead(200, { 'content-type': 'application/xml' });
      response.end(CATALOG_XML);
      return;
    }
    if (url.startsWith('/search')) {
      response.writeHead(state.searchStatus ?? 200, { 'content-type': 'application/xml' });
      response.end(SEARCH_XML);
      return;
    }
    if (url.startsWith('/raw/')) {
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end(ARTICLE_HTML);
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  state.url = `http://127.0.0.1:${address.port}`;
  state.close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return state;
}

const policy = { allowPrivate: true, allowlist: [] };
const logger = silentLogger;

describe('kiwix tools', () => {
  it('searches the busiest language and reads the article it found', async () => {
    const library = await startFakeLibrary();
    try {
      const client = new KiwixClient({ baseUrl: library.url, books: [] }, policy, logger);
      const hits = await client.search('aqueduct', 5);
      expect(hits.map((hit) => hit.title)).toEqual(['Pont du Gard', 'Aqueduct of Segovia']);
      expect(library.requests[0]).toBe('/catalog/v2/entries?count=-1');
      expect(library.requests[1]).toContain('/search?pattern=aqueduct');
      expect(library.requests[1]).toContain('format=xml');
      expect(library.requests[1]).toContain('books.filter.lang=eng');

      const toolbox = new Toolbox(kiwixTools(client));
      const search = await toolbox.run('kiwix_search', JSON.stringify({ query: 'aqueduct' }), {
        userId: 'u',
        conversationId: 'c',
        signal: new AbortController().signal,
      });
      expect(search.status).toBe('ok');
      expect(search.label).toBe('Searched the library for “aqueduct”');
      expect(JSON.parse(search.result).results[0].path).toBe('A/Pont_du_Gard');

      const read = await toolbox.run('kiwix_read', JSON.stringify({ path: 'A/Pont_du_Gard' }), {
        userId: 'u',
        conversationId: 'c',
        signal: new AbortController().signal,
      });
      expect(read.status).toBe('ok');
      expect(read.label).toBe('Read “Pont du Gard”');
      expect(JSON.parse(read.result).text).toContain('ancient Roman aqueduct bridge');
      expect(library.requests.at(-1)).toBe('/raw/wikipedia_en_all_maxi/content/A/Pont_du_Gard');
    } finally {
      await library.close();
    }
  });

  it('answers an unknown tool and a failed search with an error result', async () => {
    const library = await startFakeLibrary();
    library.searchStatus = 500;
    try {
      const toolbox = new Toolbox(
        kiwixTools(
          new KiwixClient(
            { baseUrl: library.url, books: ['wikipedia_en_all_maxi'] },
            policy,
            logger,
          ),
        ),
      );
      const unknown = await toolbox.run('web_search', '{}', {
        userId: 'u',
        conversationId: 'c',
        signal: new AbortController().signal,
      });
      expect(unknown.status).toBe('error');
      expect(JSON.parse(unknown.result).error).toContain('no tool called web_search');

      const failedSearch = await toolbox.run(
        'kiwix_search',
        JSON.stringify({ query: 'aqueduct' }),
        { userId: 'u', conversationId: 'c', signal: new AbortController().signal },
      );
      expect(failedSearch.status).toBe('error');
      expect(JSON.parse(failedSearch.result).error).toContain('library');
    } finally {
      await library.close();
    }
  });
});

describe('a reply that uses the library', () => {
  let harness: Harness;
  let library: FakeLibrary;

  afterEach(async () => {
    await harness?.close();
    await library?.close();
  });

  it('records the lookup in the snapshot, the transcript and the Markdown', async () => {
    library = await startFakeLibrary();
    harness = await createHarness({
      provider: {
        content: 'The Pont du Gard is a Roman aqueduct bridge.',
        chunkDelayMs: 0,
        toolCalls: [{ name: 'kiwix_search', arguments: '{"query":"aqueduct"}' }],
      },
    });
    const admin = await harness.createUser({ username: 'admin', role: 'admin' });
    const client = harness.client();
    await client.login(admin.username, admin.password);
    const saved = await client.patch('/api/admin/settings', {
      kiwix: { baseUrl: library.url, books: [] },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.kiwix).toEqual({ baseUrl: library.url, books: [] });

    const conversation = await createConversation(client);
    const start = await client.post('/api/generations', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'Tell me about the Pont du Gard',
    });
    expect(start.status).toBe(202);

    const finished = await waitForGeneration(client, start.body.generationId);
    expect(finished.state).toBe('completed');
    expect(finished.content).toContain('Roman aqueduct bridge');
    expect((finished as { tools?: unknown[] }).tools).toEqual([
      { name: 'kiwix_search', label: 'Searched the library for “aqueduct”', status: 'ok' },
    ]);

    const loaded = await client.get(`/api/conversations/${conversation.id}`);
    expect(loaded.status).toBe(200);
    const assistant = loaded.body.messages.find(
      (message: { role: string }) => message.role === 'assistant',
    );
    expect(assistant.tools).toEqual([
      { name: 'kiwix_search', label: 'Searched the library for “aqueduct”', status: 'ok' },
    ]);

    const markdown = await fs.readFile(
      harness.runtime.ctx.paths.conversationFile(admin.id, conversation.id),
      'utf8',
    );
    expect(markdown).toContain('formatVersion: 2');
    expect(markdown).toContain('cc:tool');
    expect(markdown).toContain('name=kiwix_search status=ok');

    const request = harness.mock.requests.at(-1)?.body as {
      tools?: Array<{ function: { name: string } }>;
      messages: Array<{ role: string }>;
    };
    expect(request.tools?.map((tool) => tool.function.name)).toEqual([
      'kiwix_search',
      'kiwix_read',
    ]);
    expect(request.messages.some((message) => message.role === 'tool')).toBe(true);
    expect(library.requests.some((url) => url.startsWith('/search?pattern=aqueduct'))).toBe(true);
  });
});

describe('the library connection test', () => {
  let harness: Harness;
  let library: FakeLibrary;

  afterEach(async () => {
    await harness?.close();
    await library?.close();
  });

  it('reports the books an admin would search, and refuses a non-admin', async () => {
    library = await startFakeLibrary();
    harness = await createHarness();
    const admin = await harness.createUser({ username: 'admin', role: 'admin' });
    const member = await harness.createUser({ username: 'member' });
    const adminClient = harness.client();
    await adminClient.login(admin.username, admin.password);
    const memberClient = harness.client();
    await memberClient.login(member.username, member.password);

    const denied = await memberClient.post('/api/admin/kiwix/test', { baseUrl: library.url });
    expect(denied.status).toBe(403);

    const ok = await adminClient.post('/api/admin/kiwix/test', { baseUrl: library.url });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({
      ok: true,
      books: ['wikipedia_en_all_maxi', 'wiktionary_en_all', 'wikipedia_fr_all'],
      language: 'eng',
      error: null,
    });

    const unreachable = await adminClient.post('/api/admin/kiwix/test', {
      baseUrl: 'http://127.0.0.1:9/',
    });
    expect(unreachable.status).toBe(200);
    expect(unreachable.body.ok).toBe(false);
    expect(unreachable.body.error).toBeTruthy();
  });
});
