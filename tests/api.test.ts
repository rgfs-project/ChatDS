import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Response } from 'express';
import {
  createHarness,
  createConversation,
  waitForGeneration,
  type Harness,
  type TestClient,
} from './support/harness.js';

async function loginAsAdmin(harness: Harness): Promise<{ client: TestClient; id: string }> {
  const admin = await harness.createUser({ username: 'admin', role: 'admin' });
  const client = harness.client();
  const response = await client.login(admin.username, admin.password);
  expect(response.status).toBe(200);
  return { client, id: admin.id };
}

class FakeStream {
  statusCode = 200;
  headers = new Map<string, unknown>();
  chunks: string[] = [];
  writableEnded = false;

  status(code: number) {
    this.statusCode = code;
    return this;
  }

  setHeader(name: string, value: unknown) {
    this.headers.set(name.toLowerCase(), value);
  }

  flushHeaders() {}

  write(chunk: string) {
    if (this.writableEnded) return false;
    this.chunks.push(chunk);
    return true;
  }

  end() {
    this.writableEnded = true;
  }

  on() {
    return this;
  }

  events(): Array<{ id: number; data: Record<string, unknown> }> {
    const events: Array<{ id: number; data: Record<string, unknown> }> = [];
    for (const chunk of this.chunks.join('').split('\n\n')) {
      const idLine = chunk.split('\n').find((line) => line.startsWith('id: '));
      const dataLine = chunk.split('\n').find((line) => line.startsWith('data: '));
      if (!idLine || !dataLine) continue;
      events.push({
        id: Number(idLine.slice(4)),
        data: JSON.parse(dataLine.slice(6)) as Record<string, unknown>,
      });
    }
    return events;
  }
}

describe('API conventions', () => {
  let harness: Harness;

  beforeEach(async () => {
    harness = await createHarness();
  });

  afterEach(async () => {
    await harness.close();
  });

  it('GET /api/health returns status and version only', async () => {
    const response = await harness.client().get('/api/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok', version: expect.any(String) });
    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toContain(harness.dataDir);
    expect(serialized).not.toContain('secret');
  });

  it('INV-01: unknown routes use the canonical error contract', async () => {
    const response = await harness.client().get('/api/nope');
    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      error: { code: 'NOT_FOUND', message: expect.any(String) },
    });
  });

  it('INV-01: oversized JSON bodies become PAYLOAD_TOO_LARGE', async () => {
    const response = await harness
      .client()
      .post('/api/auth/login')
      .set('Host', '127.0.0.1:3000')
      .set('Origin', 'http://127.0.0.1:3000')
      .set('content-type', 'application/json')
      .send(`{"username":"${'a'.repeat(2_000_000)}","password":"x"}`);
    expect(response.status).toBe(413);
    expect(response.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('INV-02: unknown fields are rejected', async () => {
    const { client } = await loginAsAdmin(harness);
    const response = await client.post('/api/conversations', { title: 'ok', extra: true });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION');
  });

  it('INV-01: malformed JSON returns VALIDATION without internals', async () => {
    const response = await harness
      .client()
      .post('/api/auth/login')
      .set('Host', '127.0.0.1:3000')
      .set('Origin', 'http://127.0.0.1:3000')
      .set('content-type', 'application/json')
      .send('{not json');
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION');
    expect(JSON.stringify(response.body)).not.toContain('at position');
  });

  it('enforces auth on every protected area', async () => {
    const client = harness.client();
    for (const path of [
      '/api/conversations',
      '/api/models',
      '/api/providers',
      '/api/attachments',
      '/api/admin/users',
    ]) {
      const response = await client.get(path);
      expect(response.status, path).toBe(401);
      expect(response.body.error.code).toBe('UNAUTHENTICATED');
    }
  });
});

describe('authentication', () => {
  let harness: Harness;

  beforeEach(async () => {
    harness = await createHarness();
  });

  afterEach(async () => {
    await harness.close();
  });

  it('logs in, exposes a CSRF token, and logs out', async () => {
    const user = await harness.createUser({ username: 'alice' });
    const client = harness.client();
    const session = await client.session();
    expect(session.body).toMatchObject({ authenticated: false, csrfToken: null });
    const login = await client.login(user.username, user.password);
    expect(login.status).toBe(200);
    expect(login.body.authenticated).toBe(true);
    expect(login.body.user.username).toBe('alice');
    expect(typeof login.body.csrfToken).toBe('string');
    expect(JSON.stringify(login.body)).not.toContain('passwordHash');
    const logout = await client.post('/api/auth/logout');
    expect(logout.status).toBe(204);
    expect((await client.session()).body.authenticated).toBe(false);
  });

  it('rejects wrong credentials without revealing which part failed', async () => {
    const user = await harness.createUser({ username: 'alice' });
    const client = harness.client();
    const wrongPassword = await client.login(user.username, 'not-the-password');
    expect(wrongPassword.status).toBe(401);
    expect(wrongPassword.body.error.message).toBe('Invalid username or password');
    const unknown = await client.login('nobody', 'whatever-password');
    expect(unknown.status).toBe(401);
    expect(unknown.body.error.message).toBe('Invalid username or password');
  });

  it('INV-16: state-changing requests require a valid CSRF token', async () => {
    const user = await harness.createUser({ username: 'alice' });
    const client = harness.client();
    await client.login(user.username, user.password);
    const withoutToken = await client.agent
      .post('/api/conversations')
      .set('Host', '127.0.0.1:3000')
      .set('Origin', client.origin)
      .send({});
    expect(withoutToken.status).toBe(403);
    expect(withoutToken.body.error.code).toBe('CSRF_INVALID');
    const wrongToken = await client.agent
      .post('/api/conversations')
      .set('Host', '127.0.0.1:3000')
      .set('Origin', client.origin)
      .set('x-csrf-token', 'deadbeef')
      .send({});
    expect(wrongToken.status).toBe(403);
    expect(wrongToken.body.error.code).toBe('CSRF_INVALID');
  });

  it('requires a same-origin request to log in', async () => {
    const user = await harness.createUser({ username: 'alice' });
    const client = harness.client();
    const response = await client.agent
      .post('/api/auth/login')
      .set('Host', '127.0.0.1:3000')
      .set('Origin', 'https://evil.example')
      .send({ username: user.username, password: user.password });
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('CSRF_INVALID');
  });

  it('registration is closed by default and can be opened', async () => {
    const client = harness.client();
    const closed = await client.agent
      .post('/api/auth/register')
      .set('Host', '127.0.0.1:3000')
      .set('Origin', client.origin)
      .send({ username: 'newbie', password: 'newbie-password-1' });
    expect(closed.status).toBe(403);
    expect(closed.body.error.code).toBe('REGISTRATION_CLOSED');

    await harness.runtime.ctx.settings.update({ registrationMode: 'open' });
    const open = await client.agent
      .post('/api/auth/register')
      .set('Host', '127.0.0.1:3000')
      .set('Origin', client.origin)
      .send({ username: 'newbie', password: 'newbie-password-1' });
    expect(open.status).toBe(201);
    expect(open.body.authenticated).toBe(true);
  });

  it('INV-17: disabling a user revokes their sessions immediately', async () => {
    const user = await harness.createUser({ username: 'alice' });
    const admin = await loginAsAdmin(harness);
    const client = harness.client();
    await client.login(user.username, user.password);
    expect((await client.get('/api/conversations')).status).toBe(200);
    const disable = await admin.client.patch(`/api/admin/users/${user.id}`, { status: 'disabled' });
    expect(disable.status).toBe(200);
    expect((await client.get('/api/conversations')).status).toBe(401);
  });

  it('INV-15: cross-user resources return 404', async () => {
    const alice = await harness.createUser({ username: 'alice' });
    const bob = await harness.createUser({ username: 'bob' });
    const aliceClient = harness.client();
    await aliceClient.login(alice.username, alice.password);
    const conversation = await createConversation(aliceClient);
    const start = await aliceClient.post('/api/generations', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'hello',
    });
    expect(start.status).toBe(202);

    const bobClient = harness.client();
    await bobClient.login(bob.username, bob.password);
    for (const path of [
      `/api/conversations/${conversation.id}`,
      `/api/generations/${start.body.generationId}`,
    ]) {
      const response = await bobClient.get(path);
      expect(response.status, path).toBe(404);
    }
    const patch = await bobClient.patch(`/api/conversations/${conversation.id}`, {
      title: 'stolen',
    });
    expect(patch.status).toBe(404);
    const remove = await bobClient.delete(`/api/conversations/${conversation.id}`);
    expect(remove.status).toBe(404);
    const cancel = await bobClient.post(`/api/generations/${start.body.generationId}/cancel`);
    expect(cancel.status).toBe(404);
  });

  it('INV-29: login is rate limited with Retry-After', async () => {
    await harness.createUser({ username: 'alice' });
    const client = harness.client();
    let response = await client.login('alice', 'wrong-password-1');
    for (let attempt = 0; attempt < 5; attempt += 1) {
      response = await client.login('alice', 'wrong-password-1');
    }
    expect(response.status).toBe(429);
    expect(response.body.error.code).toBe('RATE_LIMITED');
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
  });
});

describe('conversations and generations', () => {
  let harness: Harness;
  let client: TestClient;
  let userId: string;

  beforeEach(async () => {
    harness = await createHarness({
      provider: { content: 'One two three four five.', chunkDelayMs: 5 },
    });
    const admin = await loginAsAdmin(harness);
    client = admin.client;
    userId = admin.id;
  });

  afterEach(async () => {
    await harness.close();
  });

  it('creates, renames, lists, and deletes conversations', async () => {
    const created = await client.post('/api/conversations', {});
    expect(created.status).toBe(201);
    expect(created.body.title).toBe('New conversation');
    expect(created.body.malformed).toBe(false);
    const id = created.body.id as string;

    const renamed = await client.patch(`/api/conversations/${id}`, { title: 'Renamed' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.title).toBe('Renamed');

    const listed = await client.get('/api/conversations');
    expect(listed.body.conversations).toHaveLength(1);

    const removed = await client.delete(`/api/conversations/${id}`);
    expect(removed.status).toBe(204);
    expect((await client.get(`/api/conversations/${id}`)).status).toBe(404);
    expect((await client.get('/api/conversations')).body.conversations).toHaveLength(0);
  });

  it('rejects client-supplied timestamps', async () => {
    const created = await client.post('/api/conversations', {
      title: 'T',
      createdAt: '2020-01-01T00:00:00.000Z',
    });
    expect(created.status).toBe(400);
    expect(created.body.error.code).toBe('VALIDATION');
  });

  it('INV-08/INV-07: user message is durable before 202 and the reply is written once', async () => {
    const conversation = await createConversation(client);
    const start = await client.post('/api/generations', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'What is durable?',
    });
    expect(start.status).toBe(202);
    const { readFile } = await import('node:fs/promises');
    const path = await import('node:path');
    const markdown = await readFile(
      path.join(harness.dataDir, userId, 'chats', `${conversation.id}.md`),
      'utf8',
    );
    expect(markdown).toContain('What is durable?');

    const terminal = await waitForGeneration(client, start.body.generationId);
    expect(terminal.state).toBe('completed');
    expect(terminal.status).toBe('complete');
    const after = await readFile(
      path.join(harness.dataDir, userId, 'chats', `${conversation.id}.md`),
      'utf8',
    );
    const assistantBlocks = after.match(/<!-- cc:assistant /g) ?? [];
    expect(assistantBlocks).toHaveLength(1);
    expect(after).toContain('One two three four five.');
    const dto = await client.get(`/api/conversations/${conversation.id}`);
    expect(dto.body.messages.at(-1).status).toBe('complete');
    expect(dto.body.activeGenerationId).toBe(null);
  });

  it('regenerate answers the last prompt again and replaces the previous reply', async () => {
    harness.mock.setOptions({ content: 'first answer', chunkDelayMs: 0 });
    const conversation = await createConversation(client);
    const start = await client.post('/api/generations', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'Question one',
    });
    await waitForGeneration(client, start.body.generationId);

    harness.mock.setOptions({ content: 'second answer', chunkDelayMs: 0 });
    const again = await client.post('/api/generations/regenerate', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
    });
    expect(again.status).toBe(202);
    expect(again.body.userMessageId).toBe(start.body.userMessageId);
    await waitForGeneration(client, again.body.generationId);

    const dto = await client.get(`/api/conversations/${conversation.id}`);
    const contents: string[] = dto.body.messages
      .filter((message: { role: string }) => message.role !== 'system')
      .map((message: { content: string }) => message.content);
    expect(contents.filter((content) => content.includes('Question one'))).toHaveLength(1);
    expect(contents.some((content) => content.includes('second answer'))).toBe(true);
    expect(contents.some((content) => content.includes('first answer'))).toBe(false);
    expect(dto.body.messages.at(-1).role).toBe('assistant');
  });

  it('edit-last rewrites the last prompt and answers the edited version', async () => {
    const conversation = await createConversation(client);
    harness.mock.setOptions({ content: 'answer', chunkDelayMs: 0 });
    const start = await client.post('/api/generations', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'Original question',
    });
    await waitForGeneration(client, start.body.generationId);

    const edited = await client.post('/api/generations/edit-last', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'Edited question',
    });
    expect(edited.status).toBe(202);
    expect(edited.body.userMessageId).toBe(start.body.userMessageId);
    await waitForGeneration(client, edited.body.generationId);

    const dto = await client.get(`/api/conversations/${conversation.id}`);
    const contents: string[] = dto.body.messages
      .filter((message: { role: string }) => message.role !== 'system')
      .map((message: { content: string }) => message.content);
    expect(contents.some((content) => content.includes('Edited question'))).toBe(true);
    expect(contents.some((content) => content.includes('Original question'))).toBe(false);
    expect(contents.filter((content) => content.trim() === 'answer')).toHaveLength(1);

    const lastRequest = harness.mock.requests
      .filter((entry) => entry.path.includes('/chat/completions'))
      .at(-1);
    const body = JSON.stringify(lastRequest?.body);
    expect(body).toContain('Edited question');
    expect(body).not.toContain('Original question');
  });

  it('regenerate needs a message to rewind to', async () => {
    const conversation = await createConversation(client);
    const response = await client.post('/api/generations/regenerate', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
    });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('CONFLICT');
  });

  it('regenerate rejects unknown fields and edit-last rejects empty content', async () => {
    const conversation = await createConversation(client);
    const extra = await client.post('/api/generations/regenerate', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'not allowed',
    });
    expect(extra.status).toBe(400);
    expect(extra.body.error.code).toBe('VALIDATION');
    const empty = await client.post('/api/generations/edit-last', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: '   ',
    });
    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe('VALIDATION');
  });

  it('auto-titles from the first user message after the first reply', async () => {
    const conversation = await createConversation(client);
    const start = await client.post('/api/generations', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'Summarise the plan for tomorrow morning please',
    });
    await waitForGeneration(client, start.body.generationId);
    const dto = await client.get(`/api/conversations/${conversation.id}`);
    expect(dto.body.title).toBe('Summarise the plan for tomorrow morning please');
  });

  it('INV-04: reasoning is separated from content and never sent back', async () => {
    harness.mock.setOptions({
      reasoning: 'secret reasoning words',
      content: 'Answer.',
      chunkDelayMs: 0,
    });
    const conversation = await createConversation(client);
    const start = await client.post('/api/generations', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'Question',
    });
    const terminal = await waitForGeneration(client, start.body.generationId);
    expect(terminal.reasoning).toContain('secret reasoning');
    expect(terminal.content).not.toContain('secret reasoning');
    const dto = await client.get(`/api/conversations/${conversation.id}`);
    expect(dto.body.messages.at(-1).reasoning).toContain('secret reasoning');

    const followUp = await client.post('/api/generations', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'Follow up',
    });
    await waitForGeneration(client, followUp.body.generationId);
    const lastRequest = harness.mock.requests
      .filter((entry) => entry.path.includes('/chat/completions'))
      .at(-1);
    const body = JSON.stringify(lastRequest?.body);
    expect(body).not.toContain('secret reasoning');
  });

  it('INV-13: only one non-terminal generation per conversation', async () => {
    harness.mock.setOptions({ content: 'slow answer', chunkDelayMs: 50 });
    const conversation = await createConversation(client);
    const first = await client.post('/api/generations', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'first',
    });
    expect(first.status).toBe(202);
    const second = await client.post('/api/generations', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'second',
    });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('GENERATION_IN_PROGRESS');
    const dto = await client.get(`/api/conversations/${conversation.id}`);
    expect(
      dto.body.messages.filter((message: { content: string }) => message.content === 'second'),
    ).toHaveLength(0);
  });

  it('INV-13: a concurrent start is refused while one reply is being admitted', async () => {
    harness.mock.setOptions({ content: 'slow answer', chunkDelayMs: 50 });
    const conversation = await createConversation(client);
    const body = {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'at the same time',
    };
    const started = await Promise.all([
      client.post('/api/generations', body),
      client.post('/api/generations', body),
    ]);
    expect(started.map((response) => response.status).sort()).toEqual([202, 409]);
    const refused = started.find((response) => response.status === 409);
    expect(refused?.body.error.code).toBe('GENERATION_IN_PROGRESS');
    const dto = await client.get(`/api/conversations/${conversation.id}`);
    expect(
      dto.body.messages.filter(
        (message: { content: string }) => message.content === 'at the same time',
      ),
    ).toHaveLength(1);
  });

  it('cancel writes exactly one cancelled assistant message', async () => {
    harness.mock.setOptions({ content: 'word '.repeat(200), chunkDelayMs: 20 });
    const conversation = await createConversation(client);
    const start = await client.post('/api/generations', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'cancel me',
    });
    await new Promise((resolve) => setTimeout(resolve, 60));
    const cancelled = await client.post(`/api/generations/${start.body.generationId}/cancel`);
    expect(cancelled.body.state).toBe('cancelled');
    const { readFile } = await import('node:fs/promises');
    const path = await import('node:path');
    const markdown = await readFile(
      path.join(harness.dataDir, userId, 'chats', `${conversation.id}.md`),
      'utf8',
    );
    expect(markdown.match(/<!-- cc:assistant /g)).toHaveLength(1);
    expect(markdown).toContain('status=cancelled');
  });

  it('maps provider failures to a normalized terminal failure without upstream bodies', async () => {
    harness.mock.setOptions({ failStatus: 500, failBody: 'SECRET UPSTREAM BODY' });
    const conversation = await createConversation(client);
    const start = await client.post('/api/generations', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'fail please',
    });
    const terminal = await waitForGeneration(client, start.body.generationId);
    expect(terminal.state).toBe('failed');
    expect(JSON.stringify(terminal)).not.toContain('SECRET UPSTREAM BODY');
    const dto = await client.get(`/api/conversations/${conversation.id}`);
    expect(dto.body.messages.at(-1).status).toBe('failed');
  });

  it('rejects unknown providers and models', async () => {
    const conversation = await createConversation(client);
    const unknownModel = await client.post('/api/generations', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'nope',
      content: 'hi',
    });
    expect(unknownModel.status).toBe(400);
    expect(unknownModel.body.error.code).toBe('MODEL_NOT_FOUND');
    const unknownProvider = await client.post('/api/generations', {
      conversationId: conversation.id,
      providerId: 'missing',
      modelId: 'mock-model',
      content: 'hi',
    });
    expect(unknownProvider.status).toBe(400);
    expect(unknownProvider.body.error.code).toBe('PROVIDER_NOT_FOUND');
  });

  it('rejects an oversized prompt before calling the provider', async () => {
    const small = await createHarness({
      env: { DEFAULT_CONTEXT_TOKENS: '128', MAX_OUTPUT_TOKENS: '64' },
      provider: { contextLength: 128 },
    });
    try {
      const admin = await loginAsAdmin(small);
      const conversation = await createConversation(admin.client);
      const before = small.mock.requests.filter((entry) =>
        entry.path.includes('/chat/completions'),
      ).length;
      const start = await admin.client.post('/api/generations', {
        conversationId: conversation.id,
        providerId: 'mock',
        modelId: 'mock-model',
        content: 'word '.repeat(400),
      });
      expect(start.status).toBe(422);
      expect(start.body.error.code).toBe('CONTEXT_TOO_LARGE');
      expect(
        small.mock.requests.filter((entry) => entry.path.includes('/chat/completions')).length,
      ).toBe(before);
    } finally {
      await small.close();
    }
  });

  it('deleting a conversation discards a late assistant write', async () => {
    harness.mock.setOptions({ content: 'late answer', chunkDelayMs: 40 });
    const conversation = await createConversation(client);
    const start = await client.post('/api/generations', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'will be deleted',
    });
    await client.delete(`/api/conversations/${conversation.id}`);
    const terminal = await waitForGeneration(client, start.body.generationId);
    expect(['completed', 'cancelled']).toContain(terminal.state);
    expect((await client.get(`/api/conversations/${conversation.id}`)).status).toBe(404);
    const { access } = await import('node:fs/promises');
    const path = await import('node:path');
    let exists = true;
    try {
      await access(path.join(harness.dataDir, userId, 'chats', `${conversation.id}.md`));
    } catch {
      exists = false;
    }
    expect(exists).toBe(false);
  });

  it('INV-20: SSE replays from Last-Event-ID and resyncs an unknown id', async () => {
    harness.mock.setOptions({ content: 'alpha beta gamma', chunkDelayMs: 0 });
    const conversation = await createConversation(client);
    const start = await client.post('/api/generations', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'stream me',
    });
    const generationId = start.body.generationId as string;
    await waitForGeneration(client, generationId);

    const full = new FakeStream();
    await harness.runtime.ctx.generations.subscribe(
      userId,
      generationId,
      null,
      full as unknown as Response,
    );
    const events = full.events();
    expect(events[0]?.data.type).toBe('snapshot');
    expect(full.headers.get('content-type')).toBe('text/event-stream');
    expect(full.headers.get('cache-control')).toContain('no-cache');
    expect(full.headers.get('x-accel-buffering')).toBe('no');
    expect(full.writableEnded).toBe(true);

    const latest = events.at(-1)?.id ?? 0;
    const replay = new FakeStream();
    await harness.runtime.ctx.generations.subscribe(
      userId,
      generationId,
      Math.max(0, latest - 1),
      replay as unknown as Response,
    );
    expect(replay.events().some((event) => event.data.type === 'terminal')).toBe(true);

    const resync = new FakeStream();
    await harness.runtime.ctx.generations.subscribe(
      userId,
      generationId,
      latest + 25,
      resync as unknown as Response,
    );
    expect(resync.events()[0]?.data.type).toBe('resync');
  });

  it('INV-06: closing a stream does not cancel the generation', async () => {
    harness.mock.setOptions({ content: 'words '.repeat(50), chunkDelayMs: 10 });
    const conversation = await createConversation(client);
    const start = await client.post('/api/generations', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'keep going',
    });
    const stream = new FakeStream();
    await harness.runtime.ctx.generations.subscribe(
      userId,
      start.body.generationId,
      null,
      stream as unknown as Response,
    );
    stream.end();
    const terminal = await waitForGeneration(client, start.body.generationId);
    expect(terminal.state).toBe('completed');
  });

  it('rejects malformed conversation ids and unknown conversations', async () => {
    expect((await client.get('/api/conversations/not-a-uuid')).status).toBe(404);
    expect(
      (await client.get('/api/conversations/00000000-0000-4000-8000-000000000000')).status,
    ).toBe(404);
  });
});
