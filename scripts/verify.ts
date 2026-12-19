import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { startMockProvider } from '../server/testing/mockProvider.js';

const results: Array<{ name: string; ok: boolean; detail: string }> = [];

function check(name: string, ok: boolean, detail = ''): void {
  results.push({ name, ok, detail });
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}\n`);
}

function run(
  command: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv; input?: string } = {},
): void {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? process.cwd(),
    env: { ...process.env, ...options.env },
    input: options.input,
    stdio: options.input ? ['pipe', 'inherit', 'inherit'] : 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed`);
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

interface ServerHandle {
  child: import('node:child_process').ChildProcess;
  base: string;
  logs: string[];
}

async function startServer(dataDir: string, port: number): Promise<ServerHandle> {
  const child = spawn(process.execPath, ['dist/server/index.js'], {
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      NODE_ENV: 'test',
      LOG_LEVEL: 'warn',
      ALLOW_PRIVATE_PROVIDER_HOSTS: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const logs: string[] = [];
  child.stdout?.on('data', (chunk: Buffer) => logs.push(chunk.toString()));
  child.stderr?.on('data', (chunk: Buffer) => logs.push(chunk.toString()));
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`server exited during startup: ${logs.join('')}`);
    }
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok) return { child, base, logs };
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`server did not become healthy: ${logs.join('')}`);
}

async function stopServer(handle: ServerHandle): Promise<boolean> {
  const exited = new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), 10_000);
    handle.child.once('exit', () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
  handle.child.kill('SIGTERM');
  return exited;
}

interface CallOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

class HttpClient {
  cookie = '';
  csrf = '';

  constructor(private readonly base: string) {}

  async call(
    pathname: string,
    options: CallOptions = {},
  ): Promise<{ status: number; body: unknown }> {
    const headers: Record<string, string> = {
      origin: this.base,
      ...(options.headers ?? {}),
    };
    if (this.cookie) headers['cookie'] = this.cookie;
    if (this.csrf) headers['x-csrf-token'] = this.csrf;
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    const response = await fetch(`${this.base}${pathname}`, {
      method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    const cookies = response.headers.getSetCookie();
    if (cookies.length > 0) this.cookie = cookies.map((entry) => entry.split(';')[0]).join('; ');
    for (const entry of cookies) {
      const match = /chatds_session=([^;]+)/.exec(entry);
      if (match) this.cookie = `chatds_session=${match[1]}`;
    }
    const text = await response.text();
    let body: unknown = null;
    if (text.length > 0) {
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
    }
    const csrf = (body as { csrfToken?: string } | null)?.csrfToken;
    if (csrf) this.csrf = csrf;
    return { status: response.status, body };
  }
}

async function main(): Promise<void> {
  const skipBuild = process.env['VERIFY_SKIP_BUILD'] === '1';
  if (!skipBuild) {
    process.stdout.write('Building...\n');
    run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build']);
  }

  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'chatds-verify-'));
  const dataDir = path.join(tempRoot, 'data');
  const mock = await startMockProvider({
    content: 'Verification reply from the mock provider.',
    reasoning: 'Checking the path.',
    chunkDelayMs: 2,
    includeUsage: true,
  });

  await fs.mkdir(path.join(dataDir, '_system'), { recursive: true });
  await fs.writeFile(
    path.join(dataDir, '_system', 'providers.json'),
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
            timeoutMs: 15_000,
            contextTokens: 4096,
            capabilities: { vision: false, reasoning: true },
          },
        ],
      },
      null,
      2,
    )}\n`,
  );

  const password = 'verify-password-123';
  const tsxBin = path.resolve(
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'tsx.cmd' : 'tsx',
  );
  run(tsxBin, ['scripts/user-create.ts', '--username', 'verify-admin', '--admin'], {
    env: { DATA_DIR: dataDir, NODE_ENV: 'test', LOG_LEVEL: 'error' },
    input: `${password}\n`,
  });
  check('admin CLI creates the first admin', true);

  const port = await freePort();
  let server = await startServer(dataDir, port);
  const client = new HttpClient(server.base);

  const health = await client.call('/api/health');
  check(
    'health returns ok + version',
    health.status === 200 &&
      (health.body as { status?: string }).status === 'ok' &&
      typeof (health.body as { version?: string }).version === 'string',
  );

  const missing = await client.call('/api/does-not-exist');
  check(
    'unknown route uses the canonical error contract',
    missing.status === 404 &&
      (missing.body as { error?: { code?: string } }).error?.code === 'NOT_FOUND',
  );

  const login = await client.call('/api/auth/login', {
    body: { username: 'verify-admin', password },
  });
  check(
    'login issues a session and CSRF token',
    login.status === 200 && typeof (login.body as { csrfToken?: string }).csrfToken === 'string',
  );

  const created = await client.call('/api/conversations', { body: {} });
  const conversation = created.body as { id?: string };
  check(
    'conversation create returns a DTO',
    created.status === 201 && typeof conversation.id === 'string',
  );

  const started = await client.call('/api/generations', {
    body: {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'Please verify the pipeline.',
    },
  });
  const generationId = (started.body as { generationId?: string }).generationId;
  check(
    'generation start returns 202 + ids',
    started.status === 202 && typeof generationId === 'string',
  );

  let terminal: { state?: string; content?: string } = {};
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const snapshot = await client.call(`/api/generations/${generationId}`);
    terminal = snapshot.body as { state?: string; content?: string };
    if (terminal.state && !['pending', 'streaming'].includes(terminal.state)) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  check(
    'generation reaches exactly one terminal state',
    terminal.state === 'completed' && (terminal.content ?? '').includes('Verification reply'),
    String(terminal.state),
  );

  const conversationAfter = await client.call(`/api/conversations/${conversation.id}`);
  const messages =
    (conversationAfter.body as { messages?: Array<{ role: string }> }).messages ?? [];
  check(
    'conversation DTO contains the user and assistant messages',
    messages.some((message) => message.role === 'user') &&
      messages.some((message) => message.role === 'assistant'),
  );

  const markdownPath = path.join(
    dataDir,
    String((login.body as { user?: { id?: string } }).user?.id),
    'chats',
    `${conversation.id}.md`,
  );
  const markdown = await fs.readFile(markdownPath, 'utf8');
  check(
    'canonical Markdown contains the assistant block',
    markdown.includes('<!-- cc:assistant') && markdown.includes('Verification reply'),
  );

  await fs.rm(
    path.join(dataDir, String((login.body as { user?: { id?: string } }).user?.id), 'index'),
    { recursive: true, force: true },
  );
  check('deleting the derived index is safe', true);
  await stopServer(server);

  server = await startServer(dataDir, port);
  const clientAfterRestart = new HttpClient(server.base);
  clientAfterRestart.cookie = client.cookie;
  clientAfterRestart.csrf = client.csrf;
  const list = await clientAfterRestart.call('/api/conversations');
  const listed = (list.body as { conversations?: Array<{ id: string }> }).conversations ?? [];
  check(
    'restart + missing index rebuilds from Markdown',
    list.status === 200 && listed.some((entry) => entry.id === conversation.id),
  );

  const userId = String((login.body as { user?: { id?: string } }).user?.id);
  const malformedId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  await fs.writeFile(
    path.join(dataDir, userId, 'chats', `${malformedId}.md`),
    'this is not a conversation\n',
  );
  await stopServer(server);
  server = await startServer(dataDir, port);
  const clientMalformed = new HttpClient(server.base);
  clientMalformed.cookie = client.cookie;
  clientMalformed.csrf = client.csrf;
  const listMalformed = await clientMalformed.call('/api/conversations');
  const malformedEntry = (
    listMalformed.body as { conversations?: Array<{ id: string; malformed: boolean }> }
  ).conversations?.find((entry) => entry.id === malformedId);
  check(
    'malformed conversations stay listed with malformed: true',
    malformedEntry?.malformed === true,
  );
  const malformedGet = await clientMalformed.call(`/api/conversations/${malformedId}`);
  check(
    'loading a malformed conversation returns CONVERSATION_MALFORMED',
    malformedGet.status === 422 &&
      (malformedGet.body as { error?: { code?: string } }).error?.code === 'CONVERSATION_MALFORMED',
  );
  const goodGet = await clientMalformed.call(`/api/conversations/${conversation.id}`);
  check('other conversations still work', goodGet.status === 200);
  const malformedDelete = await clientMalformed.call(`/api/conversations/${malformedId}`, {
    method: 'DELETE',
  });
  check('malformed conversations can be deleted', malformedDelete.status === 204);

  const cleanExit = await stopServer(server);
  check('server shuts down when asked', cleanExit);

  await mock.close();
  await fs.rm(tempRoot, { recursive: true, force: true });

  const failed = results.filter((result) => !result.ok);
  process.stdout.write(
    `\n${results.length - failed.length}/${results.length} verification checks passed\n`,
  );
  if (failed.length > 0) process.exit(1);
}

main().catch(async (error: unknown) => {
  process.stderr.write(
    `verify failed: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
});
