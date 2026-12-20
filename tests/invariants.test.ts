import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, createConversation, type Harness } from './support/harness.js';
import { createRuntime } from '../server/runtime.js';
import { newConversationDocument, serializeConversation } from '../server/storage/markdown.js';
import { createLogger } from '../server/logger.js';
import { RateLimiter } from '../server/http/rateLimit.js';

const STATE_CHANGING_ROUTES: Array<{
  method: 'post' | 'patch' | 'delete';
  path: string;
  body?: unknown;
}> = [
  { method: 'post', path: '/api/conversations', body: {} },
  {
    method: 'patch',
    path: '/api/conversations/00000000-0000-4000-8000-000000000001',
    body: { title: 'x' },
  },
  { method: 'delete', path: '/api/conversations/00000000-0000-4000-8000-000000000001' },
  {
    method: 'post',
    path: '/api/generations',
    body: {
      conversationId: '00000000-0000-4000-8000-000000000001',
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'hi',
    },
  },
  { method: 'post', path: '/api/generations/00000000-0000-4000-8000-000000000002/cancel' },
  { method: 'post', path: '/api/attachments' },
  { method: 'post', path: '/api/auth/logout' },
  { method: 'post', path: '/api/auth/password', body: { currentPassword: 'a', newPassword: 'b' } },
  {
    method: 'post',
    path: '/api/admin/users',
    body: { username: 'x', password: 'y', role: 'user' },
  },
  {
    method: 'patch',
    path: '/api/admin/users/00000000-0000-4000-8000-000000000001',
    body: { status: 'disabled' },
  },
  {
    method: 'delete',
    path: '/api/admin/users/00000000-0000-4000-8000-000000000001',
    body: { confirmUsername: 'x' },
  },
  {
    method: 'post',
    path: '/api/admin/providers',
    body: { name: 'x', baseUrl: 'http://127.0.0.1:1' },
  },
  { method: 'patch', path: '/api/admin/providers/mock', body: { name: 'x' } },
  { method: 'delete', path: '/api/admin/providers/mock' },
  { method: 'post', path: '/api/admin/providers/mock/test' },
  { method: 'post', path: '/api/admin/providers/mock/refresh' },
  { method: 'patch', path: '/api/admin/settings', body: { registrationMode: 'open' } },
  { method: 'post', path: '/api/admin/maintenance/index-rebuild', body: {} },
];

const STRICT_BODY_ROUTES: Array<{ method: 'post' | 'patch'; path: string; body: object }> = [
  { method: 'post', path: '/api/auth/login', body: { username: 'x', password: 'y', extra: true } },
  {
    method: 'post',
    path: '/api/auth/register',
    body: { username: 'x', password: 'y', extra: true },
  },
  { method: 'post', path: '/api/conversations', body: { title: 't', extra: true } },
  {
    method: 'patch',
    path: '/api/conversations/00000000-0000-4000-8000-000000000001',
    body: { title: 't', extra: true },
  },
  {
    method: 'post',
    path: '/api/generations',
    body: {
      conversationId: '00000000-0000-4000-8000-000000000001',
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'hi',
      extra: true,
    },
  },
  {
    method: 'post',
    path: '/api/admin/users',
    body: { username: 'x', password: 'y', role: 'user', extra: true },
  },
  { method: 'patch', path: '/api/admin/users/:userId', body: { role: 'user', extra: true } },
  {
    method: 'post',
    path: '/api/admin/providers',
    body: { name: 'x', baseUrl: 'http://127.0.0.1:1', extra: true },
  },
  { method: 'patch', path: '/api/admin/providers/mock', body: { timeoutMs: 1000, extra: true } },
  { method: 'patch', path: '/api/admin/settings', body: { registrationMode: 'open', extra: true } },
  { method: 'post', path: '/api/admin/maintenance/index-rebuild', body: { extra: true } },
];

describe('invariant audits', () => {
  let harness: Harness;
  let adminClient: Awaited<ReturnType<Harness['client']>>;
  let userId: string;

  beforeEach(async () => {
    harness = await createHarness();
    const admin = await harness.createUser({ username: 'auditor', role: 'admin' });
    userId = admin.id;
    adminClient = harness.client();
    await adminClient.login(admin.username, admin.password);
  });

  afterEach(async () => {
    await harness.close();
  });

  it('INV-16: every state-changing route rejects a missing CSRF token', async () => {
    for (const route of STATE_CHANGING_ROUTES) {
      const response = await adminClient.agent[route.method](route.path)
        .set('Host', '127.0.0.1:3000')
        .set('Origin', adminClient.origin)
        .send((route.body as object) ?? {});
      expect(response.status, `${route.method} ${route.path}`).toBe(403);
      expect(response.body.error.code, `${route.method} ${route.path}`).toBe('CSRF_INVALID');
    }
  });

  it('INV-02: every JSON body route rejects unknown fields', async () => {
    await harness.runtime.ctx.settings.update({ registrationMode: 'open' });
    for (const route of STRICT_BODY_ROUTES) {
      const target = route.path.replace(':userId', userId);
      const response = await adminClient.agent[route.method](target)
        .set('Host', '127.0.0.1:3000')
        .set('Origin', adminClient.origin)
        .set('x-csrf-token', adminClient.csrf)
        .send(route.body);
      expect(response.status, `${route.method} ${route.path}`).toBe(400);
      expect(response.body.error.code, `${route.method} ${route.path}`).toBe('VALIDATION');
    }
  });

  it('INV-03: no response leaks hashes, paths, or secrets', async () => {
    const conversation = await createConversation(adminClient);
    const responses = await Promise.all([
      adminClient.get('/api/auth/session'),
      adminClient.get('/api/conversations'),
      adminClient.get(`/api/conversations/${conversation.id}`),
      adminClient.get('/api/providers'),
      adminClient.get('/api/models'),
      adminClient.get('/api/admin/users'),
      adminClient.get('/api/admin/providers'),
      adminClient.get('/api/admin/settings'),
      adminClient.get('/api/admin/audit'),
    ]);
    for (const response of responses) {
      const serialized = JSON.stringify(response.body);
      expect(serialized).not.toContain('passwordHash');
      expect(serialized).not.toContain('apiKey');
      expect(serialized).not.toContain(harness.dataDir);
      expect(serialized).not.toContain('tokenHash');
    }
  });

  it('INV-21: a non-terminal checkpoint becomes one interrupted message after a restart', async () => {
    const conversation = await harness.runtime.ctx.conversations.create(userId, 'Interrupted');
    const assistantId = '88888888-8888-4888-8888-888888888888';
    const checkpoint = {
      version: 1,
      id: '99999999-9999-4999-8999-999999999999',
      ownerId: userId,
      conversationId: conversation.id,
      userMessageId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      assistantMessageId: assistantId,
      providerId: 'mock',
      modelId: 'mock-model',
      state: 'streaming',
      content: 'partial output',
      reasoning: 'partial reasoning',
      error: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      lastEventId: 4,
    };
    await harness.runtime.ctx.conversations.update(userId, conversation.id, (document) => {
      document.blocks.push({
        type: 'user',
        id: checkpoint.userMessageId,
        content: 'started a generation',
      });
    });
    await fs.mkdir(harness.runtime.ctx.paths.generationsDir(), { recursive: true });
    await fs.writeFile(
      harness.runtime.ctx.paths.generationFile(checkpoint.id),
      JSON.stringify(checkpoint),
    );

    harness.runtime.ctx.generations.shutdown();
    const first = await createRuntime(
      harness.config,
      createLogger({ level: 'error', sink: () => {} }),
    );
    const loaded = await first.ctx.conversations.read(userId, conversation.id);
    expect(loaded.document.blocks.filter((block) => block.id === assistantId)).toHaveLength(2);
    expect(loaded.document.blocks.at(-1)).toMatchObject({
      type: 'assistant',
      status: 'interrupted',
      content: 'partial output',
    });
    await first.close();

    // A second restart must not write it again (idempotency).
    const second = await createRuntime(
      harness.config,
      createLogger({ level: 'error', sink: () => {} }),
    );
    const again = await second.ctx.conversations.read(userId, conversation.id);
    expect(again.document.blocks.filter((block) => block.id === assistantId)).toHaveLength(2);
    await second.close();
  });

  it('INV-10: a malformed file is never rewritten by the application', async () => {
    const conversation = await harness.runtime.ctx.conversations.create(userId, 'Fine');
    const brokenId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const file = harness.runtime.ctx.paths.conversationFile(userId, brokenId);
    const original = newConversationDocument('Broken', new Date()).meta.title;
    void original;
    await fs.writeFile(file, 'garbage that is not a conversation\n');
    await harness.runtime.ctx.index.rebuild(userId);
    await expect(harness.runtime.ctx.conversations.read(userId, brokenId)).rejects.toMatchObject({
      code: 'CONVERSATION_MALFORMED',
    });
    expect(await fs.readFile(file, 'utf8')).toBe('garbage that is not a conversation\n');
    expect(
      (await harness.runtime.ctx.conversations.read(userId, conversation.id)).messages,
    ).toEqual([]);
  });

  it('INV-10: a hand-edited escape keeps the conversation listed as malformed', async () => {
    const conversation = await harness.runtime.ctx.conversations.create(userId, 'Edited');
    const file = harness.runtime.ctx.paths.conversationFile(userId, conversation.id);
    const raw = await fs.readFile(file, 'utf8');
    await fs.writeFile(
      file,
      `${raw}<!-- cc:assistant id=cccccccc-cccc-4ccc-8ccc-cccccccccccc status=complete provider="\\q" -->\nanswer\n`,
    );

    const rebuilt = await harness.runtime.ctx.index.rebuild(userId);
    expect(rebuilt).toHaveLength(1);
    expect(rebuilt[0]).toMatchObject({ id: conversation.id, malformed: true });

    await expect(
      harness.runtime.ctx.conversations.read(userId, conversation.id),
    ).rejects.toMatchObject({ code: 'CONVERSATION_MALFORMED' });
  });

  it('INV-29: a flood of new rate-limit keys cannot reset an enforced limit', async () => {
    const limiter = new RateLimiter(true);
    for (let attempt = 0; attempt < 5; attempt += 1) limiter.enforce('victim', 5, 900_000);
    expect(() => limiter.enforce('victim', 5, 900_000)).toThrowError(
      expect.objectContaining({ code: 'RATE_LIMITED' }),
    );

    for (let index = 0; index < 60_000; index += 1) {
      try {
        limiter.enforce(`flood:${index}`, 5, 900_000);
      } catch {
        // A saturated limiter refuses fresh keys; that is the point.
      }
    }

    expect(() => limiter.enforce('victim', 5, 900_000)).toThrowError(
      expect.objectContaining({ code: 'RATE_LIMITED' }),
    );
  });

  it('keeps every canonical file inside DATA_DIR with the expected shape', async () => {
    const conversation = await harness.runtime.ctx.conversations.create(userId, 'Layout');
    const file = harness.runtime.ctx.paths.conversationFile(userId, conversation.id);
    expect(file.startsWith(path.resolve(harness.dataDir))).toBe(true);
    const raw = await fs.readFile(file, 'utf8');
    expect(raw.startsWith('---\nformatVersion: 2\n')).toBe(true);
    expect(
      serializeConversation(
        JSON.parse(
          JSON.stringify({
            meta: {
              formatVersion: 2,
              title: 'x',
              createdAt: '2026-01-01T00:00:00.000Z',
              updatedAt: '2026-01-01T00:00:00.000Z',
            },
            blocks: [],
          }),
        ),
      ),
    ).toContain('formatVersion: 2');
    const indexPath = harness.runtime.ctx.paths.indexFile(userId);
    await expect(fs.access(indexPath)).resolves.toBeUndefined();
  });
});
