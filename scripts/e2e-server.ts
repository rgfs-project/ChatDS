import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadConfig } from '../server/config.js';
import { createLogger } from '../server/logger.js';
import { createRuntime } from '../server/runtime.js';
import { startMockProvider } from '../server/testing/mockProvider.js';
import { startMockLibrary } from '../server/testing/mockLibrary.js';
import { Paths } from '../server/storage/paths.js';
import { UserStore } from '../server/storage/users.js';

const PORT = Number(process.env['E2E_PORT'] ?? 4310);
const DATA_DIR = path.resolve(process.env['E2E_DATA_DIR'] ?? '.e2e-data');
const USERNAME = 'e2e-admin';
const PASSWORD = 'e2e-password-123';

async function main(): Promise<void> {
  await fs.rm(DATA_DIR, { recursive: true, force: true });
  await fs.mkdir(path.join(DATA_DIR, '_system'), { recursive: true });

  const mock = await startMockProvider({
    content:
      'E2E_MARKER The mock provider answers with a deterministic reply that streams in small pieces so a browser can observe it.',
    reasoning: 'Considering the question carefully before answering.',
    chunkDelayMs: 40,
    includeUsage: true,
    models: ['mock-model', 'mock-vision'],
    toolCalls: [{ name: 'kiwix_search', arguments: '{"query":"aqueduct"}' }],
    toolCallsTrigger: 'USE_LIBRARY',
    contextLength: 32_768,
  });

  await fs.writeFile(
    path.join(DATA_DIR, '_system', 'providers.json'),
    `${JSON.stringify(
      {
        version: 1,
        providers: [
          {
            id: 'mock',
            name: 'Mock provider',
            kind: 'openai-compatible',
            baseUrl: mock.url,
            apiKey: null,
            timeoutMs: 20_000,
            contextTokens: 8192,
            capabilities: { vision: true, reasoning: true },
          },
        ],
      },
      null,
      2,
    )}\n`,
  );

  const config = loadConfig({
    ...process.env,
    PORT: String(PORT),
    DATA_DIR,
    NODE_ENV: 'test',
    LOG_LEVEL: process.env['LOG_LEVEL'] ?? 'warn',
    ALLOW_PRIVATE_PROVIDER_HOSTS: 'true',
    // Test-only: the suite signs in once per test. Rate limits have their own
    // tests; keeping them on here would just throttle the runner.
    RATE_LIMIT_ENABLED: 'false',
  });

  const logger = createLogger({ level: config.logLevel });
  const paths = new Paths(config.dataDir);
  const users = new UserStore(paths, logger, config);
  await users.init();
  if (!(await users.findByUsername(USERNAME))) {
    await users.create({ username: USERNAME, password: PASSWORD, role: 'admin' });
  }

  const runtime = await createRuntime(config, logger);
  /* The offline library is a second local server, so the library tools are
     exercised end to end rather than stubbed. */
  const library = await startMockLibrary();
  await runtime.ctx.settings.update({ kiwix: { baseUrl: library.url, books: [] } });
  const server = http.createServer(runtime.app);
  await new Promise<void>((resolve) => server.listen(PORT, '127.0.0.1', resolve));
  process.stdout.write(`e2e server ready on http://127.0.0.1:${PORT}\n`);

  const shutdown = (): void => {
    void runtime.close();
    void mock.close();
    void library.close();
    server.closeAllConnections?.();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exit(1);
});
