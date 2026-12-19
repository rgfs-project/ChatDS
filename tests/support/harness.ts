import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import type { SuperAgentTest } from 'supertest';
import type { Express } from 'express';
import { loadConfig, type Config } from '../../server/config.js';
import { createLogger } from '../../server/logger.js';
import { createRuntime, type Runtime } from '../../server/runtime.js';
import {
  startMockProvider,
  type MockProvider,
  type MockProviderOptions,
} from '../../server/testing/mockProvider.js';

export interface HarnessOptions {
  provider?: MockProviderOptions;
  env?: Record<string, string>;
}

export interface TestClient {
  agent: SuperAgentTest;
  csrf: string;
  origin: string;
  session: () => Promise<request.Response>;
  login: (username: string, password: string) => Promise<request.Response>;
  get: (url: string) => request.Test;
  post: (url: string, body?: unknown) => request.Test;
  patch: (url: string, body?: unknown) => request.Test;
  delete: (url: string, body?: unknown) => request.Test;
}

export interface Harness {
  runtime: Runtime;
  app: Express;
  config: Config;
  mock: MockProvider;
  dataDir: string;
  client: () => TestClient;
  createUser: (input: {
    username: string;
    password?: string;
    role?: 'user' | 'admin';
  }) => Promise<{ id: string; username: string; password: string; role: 'user' | 'admin' }>;
  close: () => Promise<void>;
}

export async function createHarness(options: HarnessOptions = {}): Promise<Harness> {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'chatds-test-'));
  const mock = await startMockProvider({
    content: 'A deterministic mock answer.',
    reasoning: 'Thinking about it.',
    chunkDelayMs: 0,
    includeUsage: true,
    ...options.provider,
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
            timeoutMs: 10_000,
            contextTokens: 4096,
            capabilities: { vision: false, reasoning: true },
          },
        ],
      },
      null,
      2,
    )}\n`,
  );

  const config = loadConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'error',
    DATA_DIR: dataDir,
    ALLOW_PRIVATE_PROVIDER_HOSTS: 'true',
    SESSION_ABSOLUTE_TTL: '3600000',
    SESSION_IDLE_TTL: '1800000',
    RATE_LIMIT_ENABLED: 'true',
    GENERATION_RETENTION_MS: '60000',
    ...options.env,
  });
  const logger = createLogger({ level: 'error', sink: () => {} });
  const runtime = await createRuntime(config, logger);

  const client = (): TestClient => makeClient(runtime.app, config);

  const createUser = async (input: {
    username: string;
    password?: string;
    role?: 'user' | 'admin';
  }) => {
    const password = input.password ?? 'test-password-123';
    const user = await runtime.ctx.users.create({
      username: input.username,
      password,
      role: input.role ?? 'user',
    });
    return { id: user.id, username: user.username, password, role: user.role };
  };

  return {
    runtime,
    app: runtime.app,
    config,
    mock,
    dataDir,
    client,
    createUser,
    close: async () => {
      await runtime.close();
      await mock.close();
      await fs.rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    },
  };
}

export function makeClient(app: Express, config: Config): TestClient {
  const agent = request.agent(app) as unknown as SuperAgentTest;
  const host = `127.0.0.1:${config.port || 3000}`;
  const origin = `http://${host}`;
  const state = { csrf: '' };

  const withHeaders = (test: request.Test): request.Test =>
    test.set('Host', host).set('Origin', origin).set('x-csrf-token', state.csrf);

  const client: TestClient = {
    agent,
    get csrf() {
      return state.csrf;
    },
    set csrf(value: string) {
      state.csrf = value;
    },
    origin,
    session: async () => {
      const response = await agent.get('/api/auth/session').set('Host', host).set('Origin', origin);
      if (response.body?.csrfToken) state.csrf = response.body.csrfToken as string;
      return response;
    },
    login: async (username, password) => {
      await client.session();
      const response = await agent
        .post('/api/auth/login')
        .set('Host', host)
        .set('Origin', origin)
        .send({ username, password });
      if (response.body?.csrfToken) state.csrf = response.body.csrfToken as string;
      return response;
    },
    get: (url) => withHeaders(agent.get(url)),
    post: (url, body) => withHeaders(agent.post(url).send(body ?? {})),
    patch: (url, body) => withHeaders(agent.patch(url).send(body ?? {})),
    delete: (url, body) => withHeaders(agent.delete(url).send(body ?? {})),
  };
  return client;
}

export async function createConversation(client: TestClient): Promise<{ id: string }> {
  const response = await client.post('/api/conversations', {});
  if (response.status !== 201) throw new Error(`create conversation failed: ${response.status}`);
  return response.body as { id: string };
}

export async function waitForGeneration(
  client: TestClient,
  generationId: string,
  timeoutMs = 10_000,
): Promise<{ state: string; content: string; reasoning: string; status: string | null }> {
  const deadline = Date.now() + timeoutMs;
  let last: { state: string; content: string; reasoning: string; status: string | null } = {
    state: 'pending',
    content: '',
    reasoning: '',
    status: null,
  };
  while (Date.now() < deadline) {
    const response = await client.get(`/api/generations/${generationId}`);
    last = response.body as typeof last;
    if (!['pending', 'streaming'].includes(last.state)) return last;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return last;
}

export function newId(): string {
  return randomUUID();
}
