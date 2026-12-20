import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface MockLibrary {
  url: string;
  requests: string[];
  close: () => Promise<void>;
}

const CATALOG = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>urn:uuid:11111111-1111-4111-8111-111111111111</id>
    <title>Wikipedia</title>
    <language>eng</language>
    <name>wikipedia_en_all_maxi</name>
  </entry>
</feed>`;

const SEARCH = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>Search</title>
  <item>
    <title>Pont du Gard</title>
    <link>/content/wikipedia_en_all_maxi/A/Pont_du_Gard</link>
    <description>A Roman aqueduct bridge in southern France.</description>
    <book><title>Wikipedia</title></book>
  </item>
</channel></rss>`;

const ARTICLE = `<html><body>
<nav>Home</nav>
<h1>Pont du Gard</h1>
<p>The Pont du Gard is an ancient Roman aqueduct bridge that crosses the Gardon.</p>
</body></html>`;

/**
 * A kiwix-serve stand-in: the documented endpoints only (`/catalog/v2/entries`,
 * `/search` with `format=xml`, `/raw`), so the tests exercise the client the same
 * way a real instance would answer it.
 */
export async function startMockLibrary(): Promise<MockLibrary> {
  const requests: string[] = [];
  const sockets = new Set<import('node:net').Socket>();
  const server = http.createServer((request, response) => {
    const url = request.url ?? '/';
    requests.push(url);
    const xml = (body: string): void => {
      response.writeHead(200, { 'content-type': 'application/xml' });
      response.end(body);
    };
    if (url.startsWith('/catalog/v2/entries')) return xml(CATALOG);
    if (url.startsWith('/search')) return xml(SEARCH);
    if (url.startsWith('/raw/')) {
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end(ARTICLE);
      return;
    }
    response.writeHead(404);
    response.end();
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
